'use server';

// Datos públicos del seguimiento. El acceso es por el código del pedido
// (10 caracteres aleatorios). Solo se expone lo que el cliente necesita:
// nunca el teléfono del cadete ni datos de otros clientes.

import { createAdminClient } from '@/lib/supabase/admin';
import { cancelarNuevosVencidos } from '@/lib/tienda/limpieza';
import { distanciaKm } from '@/lib/tienda/calculo';
import { estadoSellos } from '@/lib/tienda/sellos';
import type { EstadoPedido, OpcionCongelada } from '@/lib/tienda/tipos';

export type Seguimiento = {
  numero: number;
  estado: EstadoPedido;
  tipo_entrega: 'delivery' | 'retiro';
  creado_at: string;
  aceptado_at: string | null;
  listo_at: string | null;
  salio_at: string | null;
  entregado_at: string | null;
  cancelado_at: string | null;
  cancelado_motivo: string | null;
  cliente_nombre: string;
  direccion: string | null;
  items: { nombre: string; cantidad: number; opciones: string[]; nota: string | null; total: number; es_premio?: boolean }[];
  subtotal: number;
  descuento: number;
  envio: number;
  total: number;
  cupon: string | null;
  medio_pago: 'efectivo' | 'transferencia' | 'mercadopago';
  pagado: boolean;
  // Confirmación por WhatsApp (el local marcha el pedido con ese OK)
  requiere_confirmacion: boolean;
  confirmado_at: string | null;
  es_prueba: boolean;
  // Datos para armar el mensaje de confirmación (solo del propio pedido)
  transferencia_datos: { alias: string | null; cbu: string | null; titular: string | null };
  paga_con: number | null;
  transferencia: { alias: string | null; cbu: string | null; titular: string | null } | null;
  local: { nombre: string; lat: number; lng: number; whatsapp: string; direccion: string };
  destino: { lat: number; lng: number } | null;
  estimado_at: string;          // hora estimada de entrega/listo
  cadete: {
    nombre: string;
    lat: number;
    lng: number;
    rumbo: number | null;        // grados (0 = norte), si el GPS lo informa
    actualizado_at: string;
    /** gps = última posición real del cadete · local = todavía no mandó GPS en este viaje (sale del local) */
    origen: 'gps' | 'local';
    km_restantes: number;        // en línea recta (respaldo si no hay ruta)
    minutos: number;             // estimación de respaldo (sin ruta por calles)
  } | null;
  // Viaje del cadete (solo en camino). Las otras paradas van SOLO como
  // coordenadas redondeadas (~100 m) para dibujar la ruta y calcular la demora:
  // nunca nombre, dirección ni teléfono de otros clientes.
  viaje: {
    orden: number | null;        // posición de este pedido en el recorrido
    antes: number;               // entregas que el cadete hace antes de esta
    previas: { lat: number; lng: number }[]; // paradas anteriores, en orden
  } | null;
  // Club Royalty: tarjeta de sellos de este cliente (solo conteos)
  club: {
    meta: number;
    sellos: number;
    enCamino: number;
    premioDisponible: boolean;
    premioEnCurso: boolean;
    esPremio: boolean; // este pedido trae el regalo
  } | null;
};

export async function obtenerSeguimiento(codigo: string): Promise<Seguimiento | null> {
  if (!/^[A-Z0-9]{10}$/.test(codigo || '')) return null;
  const admin = createAdminClient();
  await cancelarNuevosVencidos(admin);

  const { data: p } = await admin
    .from('tienda_pedidos')
    .select(
      'id, numero, estado, tipo_entrega, created_at, aceptado_at, listo_at, salio_at, entregado_at, cancelado_at, cancelado_motivo, cliente_nombre, direccion, lat, lng, subtotal, descuento, descuento_promos, envio, total, cupon_codigo, medio_pago, pagado, paga_con, cadete_id, orden_ruta, confirmado_at, es_prueba, cliente_telefono, premio_sello'
    )
    .eq('codigo', codigo)
    .maybeSingle();
  if (!p) return null;

  const [{ data: items }, { data: cfg }] = await Promise.all([
    admin.from('tienda_pedido_items').select('nombre, cantidad, opciones, nota, total, es_premio').eq('pedido_id', p.id),
    admin
      .from('tienda_config')
      .select('nombre, lat, lng, whatsapp, direccion, demora_min, transferencia_alias, transferencia_cbu, transferencia_titular, requiere_confirmacion')
      .eq('id', 1)
      .single(),
  ]);

  const local = {
    nombre: cfg?.nombre || 'Royalty Burgers',
    lat: Number(cfg?.lat),
    lng: Number(cfg?.lng),
    whatsapp: cfg?.whatsapp || '',
    direccion: cfg?.direccion || '',
  };
  const destino = p.lat != null && p.lng != null ? { lat: Number(p.lat), lng: Number(p.lng) } : null;

  let cadete: Seguimiento['cadete'] = null;
  let viaje: Seguimiento['viaje'] = null;
  if (p.estado === 'en_camino' && p.cadete_id) {
    const [{ data: pos }, { data: eq }, { data: otros }] = await Promise.all([
      admin.from('cadetes_posicion').select('lat, lng, rumbo, actualizado_at').eq('equipo_id', p.cadete_id).maybeSingle(),
      admin.from('equipo').select('nombre').eq('id', p.cadete_id).maybeSingle(),
      admin
        .from('tienda_pedidos')
        .select('id, lat, lng, orden_ruta')
        .eq('cadete_id', p.cadete_id)
        .eq('estado', 'en_camino')
        .neq('id', p.id),
    ]);

    // Paradas anteriores a esta en el recorrido (si no hay orden, ninguna)
    const miOrden: number | null = p.orden_ruta ?? null;
    const redondeo = (x: unknown) => Math.round(Number(x) * 1000) / 1000;
    const previas =
      miOrden == null
        ? []
        : (otros || [])
            .filter((o: any) => o.orden_ruta != null && o.orden_ruta < miOrden && o.lat != null && o.lng != null)
            .sort((a: any, b: any) => a.orden_ruta - b.orden_ruta)
            .map((o: any) => ({ lat: redondeo(o.lat), lng: redondeo(o.lng) }));
    viaje = { orden: miOrden, antes: previas.length, previas };

    // Punto de partida para mostrar la moto: el último GPS de ESTE viaje; si el
    // cadete no abrió la app (o está en Google Maps desde que salió), el local a
    // la hora en que salió. El navegador del cliente avanza la moto por la ruta
    // a velocidad de moto hasta que llegue un GPS nuevo: nunca queda congelada.
    const salioT = p.salio_at ? new Date(p.salio_at).getTime() : null;
    const posT = pos ? new Date(pos.actualizado_at).getTime() : 0;
    const gpsDelViaje = !!pos && Date.now() - posT < 90 * 60 * 1000 && (salioT == null || posT >= salioT - 3 * 60 * 1000);
    const base = gpsDelViaje
      ? { lat: Number(pos!.lat), lng: Number(pos!.lng), t: pos!.actualizado_at as string, origen: 'gps' as const }
      : salioT != null && cfg?.lat != null && cfg?.lng != null
        ? { lat: Number(cfg.lat), lng: Number(cfg.lng), t: p.salio_at as string, origen: 'local' as const }
        : null;
    if (base) {
      const c = { lat: base.lat, lng: base.lng };
      // Respaldo en línea recta pasando por las paradas previas
      let km = 0;
      let desde = c;
      for (const q of [...previas, ...(destino ? [destino] : [])]) {
        km += distanciaKm(desde, q);
        desde = q;
      }
      cadete = {
        nombre: (eq?.nombre || 'Tu cadete').replace(/^Prueba\s*·\s*/, '').split(' ')[0],
        ...c,
        rumbo: base.origen === 'gps' && pos!.rumbo != null && Number.isFinite(Number(pos!.rumbo)) ? Number(pos!.rumbo) : null,
        actualizado_at: base.t,
        origen: base.origen,
        km_restantes: Math.round(km * 10) / 10,
        // 22 km/h promedio en ciudad + 2 min por cada entrega (previas + la propia)
        minutos: Math.max(1, Math.round((km / 22) * 60 + 2 * (previas.length + 1))),
      };
    }
  }

  let club: Seguimiento['club'] = null;
  if (p.estado !== 'cancelado') {
    try {
      const sc = await estadoSellos(admin, String(p.cliente_telefono), { prueba: !!p.es_prueba });
      if (sc?.activo) {
        const { meta, sellos, enCamino, premioDisponible, premioEnCurso } = sc;
        club = { meta, sellos, enCamino, premioDisponible, premioEnCurso, esPremio: !!p.premio_sello };
      }
    } catch {
      /* los sellos son un extra: si fallan, el seguimiento sigue */
    }
  }

  const demora = Number(cfg?.demora_min || 35);
  const estimado = new Date(new Date(p.created_at).getTime() + demora * 60000).toISOString();

  return {
    numero: p.numero,
    estado: p.estado,
    tipo_entrega: p.tipo_entrega,
    creado_at: p.created_at,
    aceptado_at: p.aceptado_at,
    listo_at: p.listo_at,
    salio_at: p.salio_at,
    entregado_at: p.entregado_at,
    cancelado_at: p.cancelado_at,
    cancelado_motivo: p.cancelado_motivo,
    cliente_nombre: (p.cliente_nombre || '').split(' ')[0],
    direccion: p.direccion,
    items: (items || []).map((it: any) => ({
      nombre: it.nombre,
      cantidad: it.cantidad,
      opciones: ((it.opciones || []) as OpcionCongelada[]).map((o) => (o.cantidad > 1 ? `${o.cantidad}× ${o.nombre}` : o.nombre)),
      nota: it.nota,
      total: Number(it.total),
      es_premio: !!it.es_premio,
    })),
    subtotal: Number(p.subtotal),
    // cupón + promociones automáticas
    descuento: Number(p.descuento || 0) + Number(p.descuento_promos || 0),
    envio: Number(p.envio || 0),
    total: Number(p.total),
    cupon: p.cupon_codigo,
    medio_pago: p.medio_pago,
    pagado: p.pagado,
    requiere_confirmacion: cfg?.requiere_confirmacion !== false,
    confirmado_at: p.confirmado_at ?? null,
    es_prueba: !!p.es_prueba,
    transferencia_datos: { alias: cfg?.transferencia_alias ?? null, cbu: cfg?.transferencia_cbu ?? null, titular: cfg?.transferencia_titular ?? null },
    paga_con: p.paga_con != null ? Number(p.paga_con) : null,
    transferencia:
      p.medio_pago === 'transferencia' && !p.pagado && p.estado !== 'cancelado'
        ? { alias: cfg?.transferencia_alias ?? null, cbu: cfg?.transferencia_cbu ?? null, titular: cfg?.transferencia_titular ?? null }
        : null,
    local,
    destino,
    estimado_at: estimado,
    cadete,
    viaje,
    club,
  };
}

/**
 * El cliente tocó "Confirmar por WhatsApp". Se registra la primera vez (no se
 * puede verificar que el mensaje se haya enviado, pero es la señal que usa el
 * local para marchar el pedido; desde el panel también se puede confirmar).
 */
export async function marcarConfirmacionWhatsapp(codigo: string): Promise<{ ok: boolean }> {
  if (!/^[A-Z0-9]{10}$/.test(codigo || '')) return { ok: false };
  const admin = createAdminClient();
  const { data: p } = await admin.from('tienda_pedidos').select('id, estado, confirmado_at').eq('codigo', codigo).maybeSingle();
  if (!p || p.estado === 'cancelado') return { ok: false };
  if (p.confirmado_at) return { ok: true };
  const { error } = await admin
    .from('tienda_pedidos')
    .update({ confirmado_at: new Date().toISOString(), confirmado_por: 'whatsapp' })
    .eq('id', p.id)
    .is('confirmado_at', null);
  if (!error) await admin.from('tienda_pedido_eventos').insert({ pedido_id: p.id, estado: 'confirmado', detalle: 'whatsapp' });
  return { ok: !error };
}
