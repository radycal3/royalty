'use server';

// Zonas de delivery de la tienda: círculos con centro en el local.

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import type { DatosEnvios, ZonaAdmin } from './tipos';

async function exigirAdmin(): Promise<string> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
  return auth.user.id;
}

export async function obtenerEnvios(): Promise<DatosEnvios> {
  await exigirAdmin();
  const admin = createAdminClient();
  const [cfg, zonas] = await Promise.all([
    admin.from('tienda_config').select('lat, lng, direccion, delivery_habilitado').eq('id', 1).single(),
    admin.from('tienda_zonas').select('*').order('radio_km'),
  ]);
  if (cfg.error) throw new Error(cfg.error.message);
  if (zonas.error) throw new Error(zonas.error.message);
  return {
    local: { lat: Number(cfg.data.lat), lng: Number(cfg.data.lng), direccion: cfg.data.direccion },
    deliveryHabilitado: cfg.data.delivery_habilitado,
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

export async function guardarZona(z: Omit<ZonaAdmin, 'id'> & { id?: string }): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  const nombre = (z.nombre || '').trim().slice(0, 40);
  if (!nombre) return { ok: false, mensaje: 'La zona necesita un nombre' };
  const radio = Number(z.radio_km);
  if (!Number.isFinite(radio) || radio <= 0 || radio > 50) return { ok: false, mensaje: 'El radio tiene que estar entre 0,1 y 50 km' };
  const costo = Number(z.costo);
  if (!Number.isFinite(costo) || costo < 0) return { ok: false, mensaje: 'Revisá el costo del envío' };
  const viajes = Math.floor(Number(z.viajes));
  if (!Number.isFinite(viajes) || viajes < 0 || viajes > 20) return { ok: false, mensaje: 'Los viajes tienen que ser un número entre 0 y 20' };
  const fila = {
    nombre,
    radio_km: Math.round(radio * 100) / 100,
    costo,
    minimo: Math.max(0, Number(z.minimo) || 0),
    envio_gratis_desde: z.envio_gratis_desde && z.envio_gratis_desde > 0 ? Number(z.envio_gratis_desde) : null,
    viajes,
    activa: !!z.activa,
  };
  const admin = createAdminClient();
  const { error } = z.id ? await admin.from('tienda_zonas').update(fila).eq('id', z.id) : await admin.from('tienda_zonas').insert(fila);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}

export async function eliminarZona(id: string): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  // Los pedidos guardan nombre/viajes de la zona congelados: borrar es seguro.
  const { error } = await createAdminClient().from('tienda_zonas').delete().eq('id', id);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}
