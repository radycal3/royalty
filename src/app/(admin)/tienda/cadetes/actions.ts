'use server';

// Cadetes de la tienda online: links de acceso a su app, mapa en vivo y la
// rendición de efectivo de cada noche.
//
// Pago de la noche = max(base mínima, viajes × valor del viaje), con los
// valores vigentes en Configuración (mismo cálculo que la grilla semanal de
// Cadetes). Lo cobrado en efectivo sale de los pedidos entregados por ese
// cadete con medio de pago efectivo.

import { randomBytes } from 'crypto';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import type { DatosCadetesTienda, FilaRendicion, PosicionCadete } from './tipos';

async function exigirAdmin(): Promise<string> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  // Admin y tomador de pedidos (este módulo es parte de la operación de la noche)
  if (yo?.rol !== 'admin' && yo?.rol !== 'tomador') throw new Error('No autorizado');
  return auth.user.id;
}

type Admin = ReturnType<typeof createAdminClient>;

const FECHA = /^\d{4}-\d{2}-\d{2}$/;

async function tarifa(admin: Admin) {
  const { data } = await admin
    .from('configuracion')
    .select('clave, valor')
    .in('clave', ['cadete_base_minima', 'cadete_valor_viaje', 'cadete_viajes_por_royal']);
  const m = new Map((data || []).map((c: any) => [c.clave, Number(c.valor) || 0]));
  return {
    base: m.get('cadete_base_minima') || 0,
    valorViaje: m.get('cadete_valor_viaje') || 0,
    viajesPorRoyal: m.get('cadete_viajes_por_royal') || 10,
  };
}

async function leerPosiciones(admin: Admin): Promise<PosicionCadete[]> {
  const desde = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const [pos, viaje] = await Promise.all([
    admin.from('cadetes_posicion').select('equipo_id, lat, lng, actualizado_at, equipo(nombre)').gte('actualizado_at', desde),
    admin.from('tienda_pedidos').select('cadete_id').eq('estado', 'en_camino'),
  ]);
  const enViaje = new Set((viaje.data || []).map((p: any) => p.cadete_id));
  return (pos.data || []).map((p: any) => ({
    equipo_id: p.equipo_id,
    nombre: p.equipo?.nombre ?? 'Cadete',
    lat: Number(p.lat),
    lng: Number(p.lng),
    actualizado_at: p.actualizado_at,
    en_viaje: enViaje.has(p.equipo_id),
  }));
}

async function calcularRendicion(admin: Admin, fecha: string, t: Awaited<ReturnType<typeof tarifa>>): Promise<FilaRendicion[]> {
  const [peds, rends] = await Promise.all([
    admin
      .from('tienda_pedidos')
      .select('cadete_id, estado, viajes, total, medio_pago, efectivo_recibido, efectivo_recibido_at, equipo:cadete_id(nombre)')
      .eq('fecha_operativa', fecha)
      .or('estado.eq.entregado,and(estado.eq.cancelado,cuenta_viaje.eq.true)')
      .eq('tipo_entrega', 'delivery')
      .not('cadete_id', 'is', null),
    admin.from('cadetes_rendiciones').select('equipo_id, rendido, nota').eq('fecha', fecha),
  ]);
  if (peds.error) throw new Error(peds.error.message);
  const rend = new Map((rends.data || []).map((r: any) => [r.equipo_id, { rendido: Number(r.rendido), nota: r.nota }]));
  const acc = new Map<string, { nombre: string; entregas: number; viajes: number; efectivo: number; entregado: number }>();
  for (const p of peds.data || []) {
    const a = acc.get(p.cadete_id) || { nombre: (p as any).equipo?.nombre ?? 'Cadete', entregas: 0, viajes: 0, efectivo: 0, entregado: 0 };
    a.entregas += 1;
    a.viajes += Number(p.viajes || 0);
    // Cancelado con viaje contado: suma el viaje, no hay plata que rendir
    if ((p as any).estado === 'cancelado') {
      acc.set(p.cadete_id, a);
      continue;
    }
    if (p.medio_pago === 'efectivo') a.efectivo += Number(p.total || 0);
    if (p.medio_pago === 'efectivo' && (p as any).efectivo_recibido_at) a.entregado += Number((p as any).efectivo_recibido ?? p.total ?? 0);
    acc.set(p.cadete_id, a);
  }
  return Array.from(acc.entries())
    .map(([equipo_id, a]) => {
      const pago = Math.max(t.base, a.viajes * t.valorViaje);
      return {
        equipo_id,
        nombre: a.nombre,
        entregas: a.entregas,
        viajes: a.viajes,
        pago,
        royals: t.viajesPorRoyal > 0 && a.viajes >= t.viajesPorRoyal ? 1 : 0, // máx. 1 por noche
        efectivo: a.efectivo,
        entregado: a.entregado,
        saldo: a.efectivo - a.entregado - pago,
        rendicion: rend.get(equipo_id) ?? null,
      };
    })
    .sort((x, y) => x.nombre.localeCompare(y.nombre));
}

export async function obtenerCadetesTienda(fecha: string): Promise<DatosCadetesTienda> {
  await exigirAdmin();
  if (!FECHA.test(fecha)) throw new Error('Fecha inválida');
  const admin = createAdminClient();
  const t = await tarifa(admin);
  const [cfg, cad, posiciones, rendicion] = await Promise.all([
    admin.from('tienda_config').select('lat, lng').eq('id', 1).single(),
    admin.from('equipo').select('id, nombre, telefono, activo, acceso_token').eq('rol', 'cadete').order('nombre'),
    leerPosiciones(admin),
    calcularRendicion(admin, fecha, t),
  ]);
  if (cad.error) throw new Error(cad.error.message);
  return {
    fecha,
    local: { lat: Number(cfg.data?.lat ?? -32.9223317), lng: Number(cfg.data?.lng ?? -60.668591) },
    cadetes: (cad.data || []).filter((c: any) => c.activo || c.acceso_token),
    posiciones,
    rendicion,
    tarifa: t,
  };
}

export async function obtenerPosiciones(): Promise<PosicionCadete[]> {
  await exigirAdmin();
  return leerPosiciones(createAdminClient());
}

function nuevoToken(): string {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(randomBytes(24), (b) => abc[b % abc.length]).join('');
}

export async function generarAcceso(equipoId: string): Promise<{ ok: true; token: string } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data: c } = await admin.from('equipo').select('id, rol').eq('id', equipoId).single();
  if (!c || c.rol !== 'cadete') return { ok: false, mensaje: 'Solo los cadetes tienen acceso a la app de entregas' };
  const token = nuevoToken();
  const { error } = await admin.from('equipo').update({ acceso_token: token }).eq('id', equipoId);
  return error ? { ok: false, mensaje: error.message } : { ok: true, token };
}

export async function revocarAcceso(equipoId: string): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  const { error } = await createAdminClient().from('equipo').update({ acceso_token: null }).eq('id', equipoId);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}

export async function guardarRendicion(input: {
  equipoId: string;
  fecha: string;
  rendido: number;
  nota: string | null;
}): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  const userId = await exigirAdmin();
  if (!FECHA.test(input.fecha)) return { ok: false, mensaje: 'Fecha inválida' };
  const rendido = Number(input.rendido);
  // Negativo = el local le paga al cadete (lo ya entregado por viaje supera lo que le queda)
  if (!Number.isFinite(rendido) || Math.abs(rendido) > 1e8) return { ok: false, mensaje: 'Revisá el monto rendido' };
  const admin = createAdminClient();
  // Efectivo y pago se recalculan acá: no se confía en lo que muestra el navegador
  const filas = await calcularRendicion(admin, input.fecha, await tarifa(admin));
  const f = filas.find((x) => x.equipo_id === input.equipoId);
  if (!f) return { ok: false, mensaje: 'Ese cadete no tiene entregas esa noche' };
  const { error } = await admin.from('cadetes_rendiciones').upsert(
    {
      equipo_id: input.equipoId,
      fecha: input.fecha,
      efectivo_cobrado: f.efectivo,
      pago_cadete: f.pago,
      rendido,
      nota: (input.nota || '').trim().slice(0, 200) || null,
      registrado_por: userId,
    },
    { onConflict: 'equipo_id,fecha' }
  );
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}
