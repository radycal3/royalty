'use server';

// Simulador de cadete (solo admin): mueve la posición de un cadete por la
// ruta real de su viaje para probar el seguimiento en vivo sin salir a la calle.

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { paradasDelCadete, type ParadaViaje } from '@/lib/tienda/viajes';

async function exigirAdmin() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
}

export type CadeteSim = { id: string; nombre: string; paradas: ParadaViaje[] };

export async function obtenerCadetesConViaje(): Promise<{ cadetes: CadeteSim[]; local: { lat: number; lng: number } }> {
  await exigirAdmin();
  const admin = createAdminClient();
  const [{ data: cads }, { data: cfg }] = await Promise.all([
    admin.from('equipo').select('id, nombre').eq('rol', 'cadete').eq('activo', true).order('nombre'),
    admin.from('tienda_config').select('lat, lng').eq('id', 1).single(),
  ]);
  const cadetes: CadeteSim[] = [];
  for (const c of cads || []) {
    const paradas = await paradasDelCadete(admin, c.id);
    if (paradas.length) cadetes.push({ id: c.id, nombre: c.nombre, paradas });
  }
  return { cadetes, local: { lat: Number(cfg?.lat), lng: Number(cfg?.lng) } };
}

export async function moverCadete(cadeteId: string, lat: number, lng: number, rumbo: number | null): Promise<void> {
  await exigirAdmin();
  if (![lat, lng].every(Number.isFinite)) return;
  await createAdminClient()
    .from('cadetes_posicion')
    .upsert(
      { equipo_id: cadeteId, lat, lng, rumbo, velocidad: 6, precision_m: 5, actualizado_at: new Date().toISOString() },
      { onConflict: 'equipo_id' }
    );
}
