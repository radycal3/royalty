'use server';

// App del cadete. Sin sesión: el acceso es el link personal con token
// (equipo.acceso_token). Cada acción vuelve a validar el token.

import { createAdminClient } from '@/lib/supabase/admin';
import { cambiarEstadoPedido } from '@/lib/tienda/pedidos-core';
import { armarViaje, reordenarPendientes } from '@/lib/tienda/viajes';
import { cargarConfig } from '@/lib/tienda/datos';
import { fechaOperativa } from '@/lib/tienda/calculo';

type Admin = ReturnType<typeof createAdminClient>;

async function cadeteDeToken(admin: Admin, token: string): Promise<{ id: string; nombre: string; es_prueba: boolean } | null> {
  if (typeof token !== 'string' || token.length < 16 || token.length > 128) return null;
  const { data } = await admin
    .from('equipo')
    .select('id, nombre, rol, activo, es_prueba')
    .eq('acceso_token', token)
    .maybeSingle();
  if (!data || data.rol !== 'cadete' || !data.activo) return null;
  return { id: data.id, nombre: data.nombre, es_prueba: !!data.es_prueba };
}

export type PedidoCadete = {
  id: string;
  numero: number;
  estado: 'listo' | 'en_camino';
  cliente_nombre: string;
  cliente_telefono: string;
  direccion: string | null;
  referencia: string | null;
  lat: number | null;
  lng: number | null;
  zona_nombre: string | null;
  distancia_km: number | null; // km de la ruta más rápida (lo que define el precio)
  pago_viajes: number;         // viajes × valor del viaje: lo que gana el cadete por este pedido
  viajes: number;
  total: number;
  medio_pago: 'efectivo' | 'transferencia' | 'mercadopago';
  paga_con: number | null;
  pagado: boolean;
  nota: string | null;
  unidades: number;
  salio_at: string | null;
  orden_ruta: number | null;
};

export type NocheCadete = {
  entregas: number;
  viajes: number;
  pagoEstimado: number;
  baseMinima: number;
  valorViaje: number;
  royals: number;
  viajesPorRoyal: number;
  efectivoCobrado: number;
  entregado: number; // efectivo que ya dejó en el local durante la noche
  saldo: number; // efectivo − entregado − pago: >0 rinde al local, <0 el local le paga
  /** terminó un recorrido y todavía no avisó que volvió al local */
  volviendo: boolean;
  detalle: { numero: number; km: number | null; viajes: number; pago: number; hora: string | null }[]; // reporte de viajes de la noche
};

export type EstadoCadete =
  | { ok: false; mensaje: string }
  | {
      ok: true;
      cadete: { id: string; nombre: string };
      mios: PedidoCadete[];
      disponibles: PedidoCadete[];
      noche: NocheCadete;
      local: { lat: number; lng: number; direccion: string; whatsapp: string };
    };

const num = (v: unknown) => (v == null ? 0 : Number(v));
const numN = (v: unknown) => (v == null ? null : Number(v));

function mapear(p: any, unidades: number, valorViaje = 0): PedidoCadete {
  return {
    id: p.id,
    numero: p.numero,
    estado: p.estado,
    cliente_nombre: p.cliente_nombre,
    cliente_telefono: p.cliente_telefono,
    direccion: p.direccion,
    referencia: p.referencia,
    lat: numN(p.lat),
    lng: numN(p.lng),
    zona_nombre: p.zona_nombre,
    distancia_km: p.distancia_km == null ? null : Number(p.distancia_km),
    pago_viajes: num(p.viajes) * valorViaje,
    viajes: num(p.viajes),
    total: num(p.total),
    medio_pago: p.medio_pago,
    paga_con: numN(p.paga_con),
    pagado: p.pagado,
    nota: p.nota,
    unidades,
    salio_at: p.salio_at,
    orden_ruta: p.orden_ruta ?? null,
  };
}

const SELECT =
  'id, numero, estado, cliente_nombre, cliente_telefono, direccion, referencia, lat, lng, zona_nombre, distancia_km, viajes, total, medio_pago, paga_con, pagado, nota, salio_at, cadete_id, orden_ruta';

export async function obtenerEstadoCadete(token: string): Promise<EstadoCadete> {
  const admin = createAdminClient();
  const cadete = await cadeteDeToken(admin, token);
  if (!cadete) return { ok: false, mensaje: 'Este link no es válido o fue desactivado. Pedile uno nuevo al encargado.' };

  const hoy = fechaOperativa();
  const [mios, libres, entregados, cfgRes, config] = await Promise.all([
    admin
      .from('tienda_pedidos')
      .select(SELECT)
      .eq('cadete_id', cadete.id)
      .in('estado', ['listo', 'en_camino'])
      .order('orden_ruta', { ascending: true, nullsFirst: false })
      .order('created_at'),
    admin
      .from('tienda_pedidos')
      .select(SELECT)
      .eq('tipo_entrega', 'delivery')
      .eq('estado', 'listo')
      .is('cadete_id', null)
      // Los cadetes de prueba solo ven pedidos de prueba, y los reales solo reales
      .eq('es_prueba', cadete.es_prueba)
      .order('created_at'),
    admin
      .from('tienda_pedidos')
      .select('numero, estado, viajes, total, medio_pago, distancia_km, entregado_at, cancelado_at, efectivo_recibido, efectivo_recibido_at')
      .eq('cadete_id', cadete.id)
      .or('estado.eq.entregado,and(estado.eq.cancelado,cuenta_viaje.eq.true)')
      .eq('fecha_operativa', hoy),
    admin.from('configuracion').select('clave, valor').in('clave', ['cadete_base_minima', 'cadete_valor_viaje', 'cadete_viajes_por_royal']),
    cargarConfig(admin),
  ]);

  const todos = [...(mios.data || []), ...(libres.data || [])] as any[];
  const unidades = new Map<string, number>();
  if (todos.length) {
    const { data: items } = await admin
      .from('tienda_pedido_items')
      .select('pedido_id, cantidad')
      .in(
        'pedido_id',
        todos.map((p) => p.id)
      );
    for (const it of items || []) unidades.set(it.pedido_id, (unidades.get(it.pedido_id) || 0) + it.cantidad);
  }

  const cfg = new Map((cfgRes.data || []).map((c: any) => [c.clave, Number(c.valor)]));
  const baseMinima = cfg.get('cadete_base_minima') || 0;
  const valorViaje = cfg.get('cadete_valor_viaje') || 0;
  const viajesPorRoyal = cfg.get('cadete_viajes_por_royal') || 10;
  // Los cancelados con viaje contado suman viajes y pago, pero no plata a rendir
  const ent = ((entregados.data || []) as any[]).map((p) => (p.estado === 'cancelado' ? { ...p, medio_pago: 'anulado', entregado_at: p.entregado_at || p.cancelado_at } : p));
  const viajes = ent.reduce((a, p) => a + num(p.viajes), 0);
  const efectivo = ent.filter((p) => p.medio_pago === 'efectivo').reduce((a, p) => a + num(p.total), 0);
  const entregado = ent
    .filter((p) => p.medio_pago === 'efectivo' && p.efectivo_recibido_at)
    .reduce((a, p) => a + num(p.efectivo_recibido ?? p.total), 0);
  const pago = ent.length ? Math.max(baseMinima, viajes * valorViaje) : 0;
  const ultimaEntrega = ent.reduce<string | null>((a, p) => (p.entregado_at && (!a || p.entregado_at > a) ? p.entregado_at : a), null);
  const { data: yo } = await admin.from('equipo').select('en_local_at').eq('id', cadete.id).maybeSingle();
  const enLocalAt: string | null = yo?.en_local_at ?? null;

  return {
    ok: true,
    cadete,
    mios: (mios.data || []).map((p: any) => mapear(p, unidades.get(p.id) || 0, valorViaje)),
    disponibles: (libres.data || []).map((p: any) => mapear(p, unidades.get(p.id) || 0, valorViaje)),
    noche: {
      entregas: ent.length,
      viajes,
      pagoEstimado: pago,
      baseMinima,
      valorViaje,
      royals: viajesPorRoyal > 0 && viajes >= viajesPorRoyal ? 1 : 0, // máx. 1 por noche
      viajesPorRoyal,
      efectivoCobrado: efectivo,
      entregado,
      saldo: efectivo - entregado - pago,
      volviendo: !!ultimaEntrega && !(mios.data || []).some((p: any) => p.estado === 'en_camino') && !(enLocalAt && enLocalAt >= ultimaEntrega),
      detalle: ent
        .map((p) => ({ numero: p.numero, km: p.distancia_km == null ? null : Number(p.distancia_km), viajes: num(p.viajes), pago: num(p.viajes) * valorViaje, hora: p.entregado_at }))
        .sort((a, b) => String(a.hora).localeCompare(String(b.hora))),
    },
    local: { lat: config.lat, lng: config.lng, direccion: config.direccion, whatsapp: config.whatsapp },
  };
}

type Res = { ok: true } | { ok: false; mensaje: string };

async function marcarEnLocal(admin: Admin, cadeteId: string) {
  await admin.from('equipo').update({ en_local_at: new Date().toISOString() }).eq('id', cadeteId);
}

/** Un toque al volver: el panel sabe que está disponible para el próximo viaje. */
export async function llegueAlLocal(token: string): Promise<Res> {
  const admin = createAdminClient();
  const cadete = await cadeteDeToken(admin, token);
  if (!cadete) return { ok: false, mensaje: 'Link inválido' };
  const { error } = await admin.from('equipo').update({ en_local_at: new Date().toISOString() }).eq('id', cadete.id);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}

async function pedidoDelCadete(admin: Admin, token: string, pedidoId: string) {
  const cadete = await cadeteDeToken(admin, token);
  if (!cadete) return { cadete: null, pedido: null };
  const { data } = await admin.from('tienda_pedidos').select('id, estado, cadete_id, tipo_entrega').eq('id', pedidoId).maybeSingle();
  return { cadete, pedido: data };
}

export async function tomarPedido(token: string, pedidoId: string): Promise<Res> {
  const admin = createAdminClient();
  const { cadete, pedido } = await pedidoDelCadete(admin, token, pedidoId);
  if (!cadete) return { ok: false, mensaje: 'Link inválido' };
  if (!pedido || pedido.tipo_entrega !== 'delivery' || pedido.estado !== 'listo') return { ok: false, mensaje: 'Ese pedido ya no está disponible' };
  if (pedido.cadete_id && pedido.cadete_id !== cadete.id) return { ok: false, mensaje: 'Ese pedido ya lo tomó otro cadete' };
  // Condición en el update: si otro cadete lo tomó en el mismo instante, no se pisa
  const { data, error } = await admin
    .from('tienda_pedidos')
    .update({ cadete_id: cadete.id, updated_at: new Date().toISOString() })
    .eq('id', pedidoId)
    .eq('estado', 'listo')
    .is('cadete_id', null)
    .select('id');
  if (error) return { ok: false, mensaje: error.message };
  if (!data?.length) return { ok: false, mensaje: 'Ese pedido ya lo tomó otro cadete' };
  await admin.from('tienda_pedido_eventos').insert({ pedido_id: pedidoId, estado: 'cadete', detalle: `Lo tomó ${cadete.nombre}` });
  await marcarEnLocal(admin, cadete.id); // si toma un pedido, está en el local
  return { ok: true };
}

export async function salirConPedido(token: string, pedidoId: string): Promise<Res> {
  const admin = createAdminClient();
  const { cadete, pedido } = await pedidoDelCadete(admin, token, pedidoId);
  if (!cadete) return { ok: false, mensaje: 'Link inválido' };
  if (!pedido || pedido.cadete_id !== cadete.id) return { ok: false, mensaje: 'Ese pedido no está asignado a vos' };
  if (pedido.estado !== 'listo') return { ok: false, mensaje: 'Ese pedido ya salió o no está listo' };
  // Pasa por el viaje: si ya llevás otros, se suma y se reordena el recorrido
  const r = await armarViaje(admin, cadete.id, [pedidoId], { despachar: true, detalle: `Salió ${cadete.nombre}` });
  return r.ok ? { ok: true } : r;
}

/**
 * Sale con varios pedidos a la vez: los propios que estén listos y los libres
 * que elija. Los libres se reservan primero de forma atómica (si otro cadete
 * tomó alguno en el mismo instante, se avisa y no sale con ese).
 */
export async function salirConVarios(token: string, pedidoIds: string[]): Promise<Res & { tomados?: number }> {
  const admin = createAdminClient();
  const cadete = await cadeteDeToken(admin, token);
  if (!cadete) return { ok: false, mensaje: 'Link inválido' };
  const ids = Array.from(new Set((Array.isArray(pedidoIds) ? pedidoIds : []).filter((x) => typeof x === 'string'))).slice(0, 12);
  if (ids.length === 0) return { ok: false, mensaje: 'Elegí al menos un pedido' };

  const { data: pedidos } = await admin.from('tienda_pedidos').select('id, numero, estado, cadete_id, tipo_entrega').in('id', ids);
  const validos: string[] = [];
  const perdidos: number[] = [];
  for (const p of pedidos || []) {
    if (p.tipo_entrega !== 'delivery' || p.estado !== 'listo') {
      perdidos.push(p.numero);
      continue;
    }
    if (p.cadete_id === cadete.id) {
      validos.push(p.id);
      continue;
    }
    if (p.cadete_id) {
      perdidos.push(p.numero);
      continue;
    }
    // Libre: reserva atómica
    const { data: tomado } = await admin
      .from('tienda_pedidos')
      .update({ cadete_id: cadete.id, updated_at: new Date().toISOString() })
      .eq('id', p.id)
      .eq('estado', 'listo')
      .is('cadete_id', null)
      .select('id');
    if (tomado?.length) validos.push(p.id);
    else perdidos.push(p.numero);
  }
  if (validos.length === 0) return { ok: false, mensaje: 'Esos pedidos ya no están disponibles' };
  await marcarEnLocal(admin, cadete.id); // sale desde el local

  const r = await armarViaje(admin, cadete.id, validos, { despachar: true, detalle: `Salió ${cadete.nombre}` });
  if (!r.ok) return r;
  if (perdidos.length) {
    return { ok: false, mensaje: `Saliste con ${validos.length}. No se pudo con ${perdidos.map((n) => `#${n}`).join(', ')} (lo tomó otro o ya no está listo).` };
  }
  return { ok: true, tomados: validos.length };
}

/** Reordena las paradas pendientes desde donde está el cadete ahora. */
export async function recalcularRuta(token: string): Promise<Res> {
  const admin = createAdminClient();
  const cadete = await cadeteDeToken(admin, token);
  if (!cadete) return { ok: false, mensaje: 'Link inválido' };
  try {
    await reordenarPendientes(admin, cadete.id);
    return { ok: true };
  } catch {
    return { ok: false, mensaje: 'No se pudo recalcular. Probá de nuevo en un momento.' };
  }
}

export async function marcarEntregado(token: string, pedidoId: string): Promise<Res> {
  const admin = createAdminClient();
  const { cadete, pedido } = await pedidoDelCadete(admin, token, pedidoId);
  if (!cadete) return { ok: false, mensaje: 'Link inválido' };
  if (!pedido || pedido.cadete_id !== cadete.id) return { ok: false, mensaje: 'Ese pedido no está asignado a vos' };
  if (pedido.estado !== 'en_camino') return { ok: false, mensaje: 'Primero marcá que saliste con el pedido' };
  return cambiarEstadoPedido(admin, pedidoId, 'entregado', { detalle: `Entregó ${cadete.nombre}` });
}

export async function reportarPosicion(
  token: string,
  lat: number,
  lng: number,
  precision: number | null,
  rumbo: number | null,
  velocidad: number | null
): Promise<Res> {
  if (![lat, lng].every((x) => typeof x === 'number' && Number.isFinite(x))) return { ok: false, mensaje: 'Posición inválida' };
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return { ok: false, mensaje: 'Posición inválida' };
  const admin = createAdminClient();
  const cadete = await cadeteDeToken(admin, token);
  if (!cadete) return { ok: false, mensaje: 'Link inválido' };
  const fin = (x: number | null) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
  const { error } = await admin.from('cadetes_posicion').upsert(
    {
      equipo_id: cadete.id,
      lat,
      lng,
      precision_m: fin(precision),
      rumbo: fin(rumbo),
      velocidad: fin(velocidad),
      actualizado_at: new Date().toISOString(),
    },
    { onConflict: 'equipo_id' }
  );
  if (error) return { ok: false, mensaje: error.message };
  return { ok: true };
}
