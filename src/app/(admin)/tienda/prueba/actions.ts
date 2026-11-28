'use server';

// Día de prueba: link secreto de la tienda + "Cadete de prueba" para recorrer
// el circuito completo con pedidos ficticios. Todo lo creado queda marcado
// es_prueba y se borra con un botón.

import { randomBytes } from 'crypto';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

async function exigirAdmin() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
}

const token = (n = 24) => {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  return Array.from(randomBytes(n), (b) => abc[b % abc.length]).join('');
};

export type EstadoPrueba = {
  activa: boolean;
  tokenTienda: string | null;
  tokenRapida: string | null;
  cadete: { id: string; nombre: string; token: string } | null;
  pedidos: { total: number; porEstado: Record<string, number> };
};

export async function obtenerPrueba(): Promise<EstadoPrueba> {
  await exigirAdmin();
  const admin = createAdminClient();
  const [{ data: cfg }, { data: cad }, { data: peds }] = await Promise.all([
    admin.from('tienda_config').select('*').eq('id', 1).single(),
    admin.from('equipo').select('id, nombre, acceso_token').eq('es_prueba', true).maybeSingle(),
    admin.from('tienda_pedidos').select('estado').eq('es_prueba', true),
  ]);
  const porEstado: Record<string, number> = {};
  for (const p of peds || []) porEstado[p.estado] = (porEstado[p.estado] || 0) + 1;
  return {
    activa: !!cfg?.prueba_token,
    tokenTienda: cfg?.prueba_token ?? null,
    tokenRapida: (cfg as any)?.prueba_rapida_token ?? null,
    cadete: cad?.acceso_token ? { id: cad.id, nombre: cad.nombre, token: cad.acceso_token } : null,
    pedidos: { total: (peds || []).length, porEstado },
  };
}

export async function activarPrueba(): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data: cfg } = await admin.from('tienda_config').select('prueba_token').eq('id', 1).single();
  if (!cfg?.prueba_token) {
    const { error } = await admin.from('tienda_config').update({ prueba_token: token(24) }).eq('id', 1);
    if (error) return { ok: false, mensaje: error.message };
  }
  const { data: cad } = await admin.from('equipo').select('id, acceso_token').eq('es_prueba', true).maybeSingle();
  if (!cad) {
    const { error } = await admin
      .from('equipo')
      .insert({ nombre: 'Cadete de prueba', rol: 'cadete', activo: true, es_prueba: true, acceso_token: token(24) });
    if (error) return { ok: false, mensaje: error.message };
  } else if (!cad.acceso_token) {
    await admin.from('equipo').update({ acceso_token: token(24), activo: true }).eq('id', cad.id);
  }
  return { ok: true };
}

/** Borra TODO lo del día de prueba y desactiva el link secreto. */
export async function borrarPrueba(): Promise<{ ok: true; borrados: number } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data: peds } = await admin.from('tienda_pedidos').select('id, importacion_id').eq('es_prueba', true);
  const ids = (peds || []).map((p) => p.id);
  const { data: cad } = await admin.from('equipo').select('id').eq('es_prueba', true).maybeSingle();

  if (ids.length) {
    // Movimientos de caja ligados a pedidos de prueba (si se cobraron)
    const { error: eCaja } = await admin.from('caja_movimientos').delete().in('pedido_id', ids);
    if (eCaja) return { ok: false, mensaje: `No se pudieron borrar cobros de prueba: ${eCaja.message}. Si quedaron en una caja ya cerrada, no se pueden borrar.` };
    // Efectivo de prueba recibido del cadete por viaje (pedidos_ref)
    const { error: eRef } = await admin.from('caja_movimientos').delete().overlaps('pedidos_ref', ids);
    if (eRef) return { ok: false, mensaje: `No se pudo borrar el efectivo de prueba recibido: ${eRef.message}. Si quedó en una caja ya cerrada, no se puede borrar.` };
    const imps = (peds || []).map((p) => p.importacion_id).filter(Boolean) as string[];
    if (imps.length) await admin.from('importaciones').delete().in('id', imps);
    const { error } = await admin.from('tienda_pedidos').delete().in('id', ids);
    if (error) return { ok: false, mensaje: error.message };
  }
  if (cad) {
    await admin.from('cadetes_posicion').delete().eq('equipo_id', cad.id);
    await admin.from('cadetes_rendiciones').delete().eq('equipo_id', cad.id);
    const { error } = await admin.from('equipo').delete().eq('id', cad.id);
    if (error) await admin.from('equipo').update({ activo: false, acceso_token: null }).eq('id', cad.id);
  }
  await admin.from('tienda_config').update({ prueba_token: null }).eq('id', 1);
  return { ok: true, borrados: ids.length };
}
