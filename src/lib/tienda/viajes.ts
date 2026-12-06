// Viajes de reparto: un cadete sale con uno o varios pedidos y la app los
// ordena por calles (orden_ruta) para minimizar el recorrido. Sin 'use server':
// lo usan las acciones del panel (/tienda/pedidos) y de la app del cadete.

import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'crypto';
import { cambiarEstadoPedido } from './pedidos-core';
import { optimizarParadas, type Punto } from './rutas';

type Res = { ok: true; orden: string[] } | { ok: false; mensaje: string };

async function puntoDeSalida(admin: SupabaseClient, cadeteId: string, desdeCadete: boolean): Promise<Punto> {
  if (desdeCadete) {
    const { data: pos } = await admin.from('cadetes_posicion').select('lat, lng, actualizado_at').eq('equipo_id', cadeteId).maybeSingle();
    if (pos && Date.now() - new Date(pos.actualizado_at).getTime() < 10 * 60 * 1000) return { lat: Number(pos.lat), lng: Number(pos.lng) };
  }
  const { data: cfg } = await admin.from('tienda_config').select('lat, lng').eq('id', 1).single();
  return { lat: Number(cfg?.lat), lng: Number(cfg?.lng) };
}

/**
 * Asigna los pedidos al cadete, calcula el orden óptimo y los despacha (los
 * que estaban "listo" pasan a "en_camino"). Si el cadete ya tenía pedidos en
 * camino, se suman al mismo viaje y se reordena todo lo pendiente.
 */
export async function armarViaje(
  admin: SupabaseClient,
  cadeteId: string,
  pedidoIds: string[],
  opts: { despachar: boolean; detalle?: string } = { despachar: true }
): Promise<Res> {
  const ids = Array.from(new Set(pedidoIds)).slice(0, 12);
  if (ids.length === 0) return { ok: false, mensaje: 'Elegí al menos un pedido' };

  const { data: cad } = await admin.from('equipo').select('id, rol, activo').eq('id', cadeteId).maybeSingle();
  if (!cad || cad.rol !== 'cadete' || !cad.activo) return { ok: false, mensaje: 'Ese cadete no está activo' };

  const { data: nuevos } = await admin
    .from('tienda_pedidos')
    .select('id, estado, tipo_entrega, lat, lng, cadete_id')
    .in('id', ids);
  for (const p of nuevos || []) {
    if (p.tipo_entrega !== 'delivery') return { ok: false, mensaje: 'Solo los pedidos de delivery salen con cadete' };
    if (!['listo', 'en_camino', 'preparando'].includes(p.estado)) return { ok: false, mensaje: 'Hay pedidos que no están listos para salir' };
    if (p.cadete_id && p.cadete_id !== cadeteId && p.estado === 'en_camino') return { ok: false, mensaje: 'Un pedido ya está en camino con otro cadete' };
  }

  // Lo que el cadete ya lleva en camino se suma al viaje
  const { data: enCamino } = await admin
    .from('tienda_pedidos')
    .select('id, lat, lng, ruta_lote')
    .eq('cadete_id', cadeteId)
    .eq('estado', 'en_camino');
  const lote = (enCamino || []).find((p) => p.ruta_lote)?.ruta_lote ?? randomUUID();
  const todos = new Map<string, { id: string; lat: number | null; lng: number | null }>();
  for (const p of [...(enCamino || []), ...(nuevos || [])]) todos.set(p.id, p);

  const ordenados = await ordenar(admin, cadeteId, Array.from(todos.values()), (enCamino || []).length > 0);

  // Asignación + orden (antes de cambiar estado: el despacho exige cadete)
  for (let i = 0; i < ordenados.length; i++) {
    await admin
      .from('tienda_pedidos')
      .update({ cadete_id: cadeteId, uber: false, uber_costo: null, ruta_lote: lote, orden_ruta: i + 1, updated_at: new Date().toISOString() })
      .eq('id', ordenados[i]);
  }

  if (opts.despachar) {
    for (const p of nuevos || []) {
      if (p.estado === 'listo') {
        const r = await cambiarEstadoPedido(admin, p.id, 'en_camino', { cadeteId, detalle: opts.detalle });
        if (!r.ok) return { ok: false, mensaje: r.mensaje };
      }
    }
  }
  return { ok: true, orden: ordenados };
}

async function ordenar(
  admin: SupabaseClient,
  cadeteId: string,
  pedidos: { id: string; lat: number | null; lng: number | null }[],
  desdeCadete: boolean
): Promise<string[]> {
  const conUbicacion = pedidos.filter((p) => p.lat != null && p.lng != null);
  const sinUbicacion = pedidos.filter((p) => p.lat == null || p.lng == null);
  if (conUbicacion.length <= 1) return [...conUbicacion, ...sinUbicacion].map((p) => p.id);
  const inicio = await puntoDeSalida(admin, cadeteId, desdeCadete);
  const orden = await optimizarParadas(
    inicio,
    conUbicacion.map((p) => ({ lat: Number(p.lat), lng: Number(p.lng) }))
  );
  return [...orden.map((i) => conUbicacion[i].id), ...sinUbicacion.map((p) => p.id)];
}

/**
 * Reordena lo que le queda al cadete desde donde está ahora (después de cada
 * entrega, o si el cadete pide "recalcular"). Deja orden_ruta 1..N.
 */
export async function reordenarPendientes(admin: SupabaseClient, cadeteId: string): Promise<void> {
  const { data: pend } = await admin
    .from('tienda_pedidos')
    .select('id, lat, lng, orden_ruta')
    .eq('cadete_id', cadeteId)
    .eq('estado', 'en_camino')
    .order('orden_ruta', { ascending: true, nullsFirst: false });
  if (!pend || pend.length === 0) return;
  const ids = pend.length === 1 ? [pend[0].id] : await ordenar(admin, cadeteId, pend, true);
  for (let i = 0; i < ids.length; i++) {
    await admin.from('tienda_pedidos').update({ orden_ruta: i + 1 }).eq('id', ids[i]);
  }
}

export type ParadaViaje = {
  id: string;
  numero: number;
  codigo: string;
  orden_ruta: number | null;
  estado: string;
  cliente_nombre: string;
  direccion: string | null;
  lat: number | null;
  lng: number | null;
};

/** Paradas activas del cadete en orden de visita. */
export async function paradasDelCadete(admin: SupabaseClient, cadeteId: string): Promise<ParadaViaje[]> {
  const { data } = await admin
    .from('tienda_pedidos')
    .select('id, numero, codigo, orden_ruta, estado, cliente_nombre, direccion, lat, lng')
    .eq('cadete_id', cadeteId)
    .eq('estado', 'en_camino')
    .order('orden_ruta', { ascending: true, nullsFirst: false })
    .order('salio_at', { ascending: true });
  return (data || []).map((p: any) => ({ ...p, lat: p.lat == null ? null : Number(p.lat), lng: p.lng == null ? null : Number(p.lng) }));
}
