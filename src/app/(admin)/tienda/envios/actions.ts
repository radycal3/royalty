'use server';

// Envíos por distancia de ruta: tramos "hasta X km" con el precio al cliente y
// los viajes que cobra el cadete. Se guardan en tienda_zonas (radio_km = hasta).

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { cotizarEnvio } from '@/lib/tienda/envio';
import { SIN_LIMITE, type DatosEnvios, type PruebaEnvio, type TramoInput } from './tipos';

async function exigirAdmin(): Promise<string> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
  return auth.user.id;
}

function nombreTramo(desde: number, hasta: number | null): string {
  const f = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });
  return hasta == null ? `Más de ${f(desde)} km` : `Hasta ${f(hasta)} km`;
}

async function valorViaje(admin: ReturnType<typeof createAdminClient>): Promise<number> {
  const { data } = await admin.from('configuracion').select('valor').eq('clave', 'cadete_valor_viaje').maybeSingle();
  return Number(data?.valor || 0);
}

export async function obtenerEnvios(): Promise<DatosEnvios> {
  await exigirAdmin();
  const admin = createAdminClient();
  const [cfg, zonas, vv] = await Promise.all([
    admin.from('tienda_config').select('lat, lng, direccion, delivery_habilitado, envio_modo, envio_max_km').eq('id', 1).single(),
    admin.from('tienda_zonas').select('*').eq('activa', true).order('radio_km'),
    valorViaje(admin),
  ]);
  if (cfg.error) throw new Error(cfg.error.message);
  if (zonas.error) throw new Error(zonas.error.message);
  return {
    local: { lat: Number(cfg.data.lat), lng: Number(cfg.data.lng), direccion: cfg.data.direccion },
    deliveryHabilitado: cfg.data.delivery_habilitado,
    modo: cfg.data.envio_modo === 'radio' ? 'radio' : 'ruta',
    maxKm: cfg.data.envio_max_km == null ? null : Number(cfg.data.envio_max_km),
    valorViaje: vv,
    googleActivo: !!process.env.GOOGLE_MAPS_API_KEY,
    zonas: (zonas.data || []).map((z: any) => ({
      id: z.id,
      nombre: z.nombre,
      radio_km: Number(z.radio_km),
      costo: Number(z.costo),
      minimo: Number(z.minimo || 0),
      envio_gratis_desde: z.envio_gratis_desde == null ? null : Number(z.envio_gratis_desde),
      viajes: Number(z.viajes),
      activa: z.activa,
    })),
  };
}

/**
 * Guarda TODA la tabla de tramos de una vez (reemplaza la anterior). Los
 * pedidos guardan tramo, km y viajes congelados: cambiar la tabla no altera
 * pedidos ya hechos.
 */
export async function guardarTramos(input: {
  tramos: TramoInput[];
  modo: 'ruta' | 'radio';
  maxKm: number | null;
  valorViaje: number;
}): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  const tramos = [...(input.tramos || [])];
  if (tramos.length === 0) return { ok: false, mensaje: 'Cargá al menos un tramo' };
  if (tramos.length > 12) return { ok: false, mensaje: 'Máximo 12 tramos' };
  if (tramos.filter((t) => t.hasta == null).length > 1) return { ok: false, mensaje: 'Solo el último tramo puede ser "sin límite"' };
  tramos.sort((a, b) => (a.hasta ?? Infinity) - (b.hasta ?? Infinity));

  let anterior = 0;
  const filas = [];
  for (const t of tramos) {
    const hasta = t.hasta == null ? null : Math.round(Number(t.hasta) * 100) / 100;
    if (hasta != null && (!Number.isFinite(hasta) || hasta <= anterior || hasta > 100)) {
      return { ok: false, mensaje: 'Las distancias tienen que ir de menor a mayor, sin repetirse (máx. 100 km)' };
    }
    const costo = Math.round(Number(t.costo));
    if (!Number.isFinite(costo) || costo < 0) return { ok: false, mensaje: 'Revisá el precio de cada tramo' };
    const viajes = Math.floor(Number(t.viajes));
    if (!Number.isFinite(viajes) || viajes < 0 || viajes > 20) return { ok: false, mensaje: 'Los viajes tienen que ser entre 0 y 20' };
    filas.push({
      nombre: nombreTramo(anterior, hasta),
      radio_km: hasta ?? SIN_LIMITE,
      costo,
      viajes,
      minimo: Math.max(0, Math.round(Number(t.minimo) || 0)),
      envio_gratis_desde: t.envio_gratis_desde && t.envio_gratis_desde > 0 ? Math.round(t.envio_gratis_desde) : null,
      activa: true,
    });
    if (hasta != null) anterior = hasta;
  }

  const vv = Math.round(Number(input.valorViaje));
  if (!Number.isFinite(vv) || vv < 0) return { ok: false, mensaje: 'Revisá el valor del viaje del cadete' };
  const maxKm = input.maxKm && input.maxKm > 0 ? Math.round(input.maxKm * 100) / 100 : null;

  const admin = createAdminClient();
  // Insertar primero y borrar después: si algo falla nunca queda la tabla vacía
  const { data: viejas } = await admin.from('tienda_zonas').select('id');
  const { error: e2 } = await admin.from('tienda_zonas').insert(filas);
  if (e2) return { ok: false, mensaje: e2.message };
  if (viejas?.length) await admin.from('tienda_zonas').delete().in('id', viejas.map((v: any) => v.id));
  const { error: e3 } = await admin
    .from('tienda_config')
    .update({ envio_modo: input.modo === 'radio' ? 'radio' : 'ruta', envio_max_km: maxKm, updated_at: new Date().toISOString() })
    .eq('id', 1);
  if (e3) return { ok: false, mensaje: e3.message };
  const { error: e4 } = await admin.from('configuracion').update({ valor: String(vv) }).eq('clave', 'cadete_valor_viaje');
  if (e4) return { ok: false, mensaje: e4.message };
  return { ok: true };
}

/** Mide una dirección de prueba con exactamente la misma lógica que el checkout. */
export async function probarEnvio(lat: number, lng: number): Promise<PruebaEnvio> {
  await exigirAdmin();
  const admin = createAdminClient();
  const c = await cotizarEnvio(admin, { lat, lng });
  if (!c.ok) return { ok: false, mensaje: c.mensaje, km: c.km, fuente: c.fuente };
  const vv = await valorViaje(admin);
  return {
    ok: true,
    km: c.km,
    minutos: c.minutos,
    fuente: c.fuente,
    tramo: c.zona.nombre,
    costo: c.zona.costo,
    viajes: c.zona.viajes,
    pagoCadete: c.zona.viajes * vv,
  };
}

// ─── Mapa de tarifas por ruta real ────────────────────────────────────────
// Mide por calles (OSRM table) una grilla de puntos alrededor del local y
// devuelve cuántos km de ruta hay hasta cada uno. El panel los pinta con el
// color del tramo: así se ve dónde la línea recta (círculos) cobra de menos.

export type PuntoTarifa = { lat: number; lng: number; km: number };

export async function calcularMapaTarifas(radioKm = 10, pasoKm = 0.6): Promise<{ ok: true; puntos: PuntoTarifa[] } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data: cfg } = await admin.from('tienda_config').select('lat, lng').eq('id', 1).single();
  const o = { lat: Number(cfg?.lat), lng: Number(cfg?.lng) };
  const dLat = pasoKm / 111.32;
  const dLng = pasoKm / (111.32 * Math.cos((o.lat * Math.PI) / 180));
  const n = Math.ceil(radioKm / pasoKm);
  const grilla: { lat: number; lng: number }[] = [];
  for (let i = -n; i <= n; i++) {
    for (let j = -n; j <= n; j++) {
      const p = { lat: o.lat + i * dLat, lng: o.lng + j * dLng };
      const km = Math.hypot(i * pasoKm, j * pasoKm);
      if (km <= radioKm && km > 0) grilla.push(p);
    }
  }
  const puntos: PuntoTarifa[] = [];
  const LOTE = 90; // el servidor público de OSRM acepta ~100 coordenadas por pedido
  for (let k = 0; k < grilla.length; k += LOTE) {
    const lote = grilla.slice(k, k + LOTE);
    const coords = [o, ...lote].map((p) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`).join(';');
    try {
      const r = await fetch(`https://router.project-osrm.org/table/v1/driving/${coords}?sources=0&annotations=distance`, {
        headers: { Accept: 'application/json' },
      });
      const j = await r.json();
      if (j?.code !== 'Ok') continue;
      lote.forEach((p, idx) => {
        const dist = j.distances?.[0]?.[idx + 1];
        const snap = j.destinations?.[idx + 1]?.distance ?? 0;
        // Puntos en el río o lejos de cualquier calle: se omiten
        if (dist == null || snap > 250) return;
        puntos.push({ lat: p.lat, lng: p.lng, km: Math.round((dist / 1000) * 100) / 100 });
      });
    } catch {
      /* lote perdido: el mapa queda con menos puntos */
    }
  }
  if (!puntos.length) return { ok: false, mensaje: 'No se pudo medir ahora (el servicio de rutas no respondió). Probá en un rato.' };
  return { ok: true, puntos };
}
