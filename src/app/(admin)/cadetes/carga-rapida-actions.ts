'use server';

// ─── Cadetes: carga rápida (pegar texto / dictar) ─────────────────────────
//
// El cliente interpreta "Gustavo 10, Adrián 5…" y asocia cada nombre a un
// cadete existente (o propone crearlo). Acá solo:
//   · listamos TODOS los cadetes (activos e inactivos) para asociar, y
//   · al aplicar, reactivamos los inactivos asociados y damos de alta los
//     nombres nuevos con rol 'cadete'.
// Los viajes NO se guardan acá: van a la grilla y se guardan con
// "Guardar semana" (mismo flujo y mismas reglas de pago/Royals).

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

export type CadeteRef = { id: string; nombre: string; activo: boolean };

export type PedidoCadete = { equipoId: string } | { nombreNuevo: string };

export type ResultadoPreparar =
  | { ok: true; ids: string[]; creados: string[]; reactivados: string[] }
  | { ok: false; mensaje: string };

async function exigirAdmin() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
}

function normalizar(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

export async function listarTodosLosCadetes(): Promise<CadeteRef[]> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data, error } = await admin.from('equipo').select('id, nombre, activo').eq('rol', 'cadete').order('nombre');
  if (error) throw new Error(error.message);
  return (data || []).map((c: any) => ({ id: c.id, nombre: c.nombre, activo: !!c.activo }));
}

// Devuelve un id por cada pedido, en el mismo orden.
export async function prepararCadetes(pedidos: PedidoCadete[]): Promise<ResultadoPreparar> {
  await exigirAdmin();
  const admin = createAdminClient();

  const { data: equipo, error } = await admin.from('equipo').select('id, nombre, rol, activo');
  if (error) return { ok: false, mensaje: error.message };
  const porId = new Map((equipo || []).map((e: any) => [e.id as string, e]));
  const porNombre = new Map((equipo || []).map((e: any) => [normalizar(e.nombre), e]));

  const ids: string[] = [];
  const creados: string[] = [];
  const reactivar = new Set<string>();
  const reactivados: string[] = [];

  for (const p of pedidos) {
    if ('equipoId' in p) {
      const e = porId.get(p.equipoId);
      if (!e || e.rol !== 'cadete') return { ok: false, mensaje: 'Un cadete elegido ya no existe. Recargá la página.' };
      if (!e.activo && !reactivar.has(e.id)) {
        reactivar.add(e.id);
        reactivados.push(e.nombre);
      }
      ids.push(e.id);
      continue;
    }

    const nombre = p.nombreNuevo.trim().replace(/\s+/g, ' ');
    if (!nombre) return { ok: false, mensaje: 'Hay un nombre vacío.' };
    const existente = porNombre.get(normalizar(nombre));
    if (existente) {
      // Ya existe (p. ej. se creó en esta misma carga, o difiere solo en tildes).
      if (existente.rol !== 'cadete') {
        return { ok: false, mensaje: `"${existente.nombre}" ya está en Equipo con otro rol. Usá otro nombre (ej. con apellido).` };
      }
      if (!existente.activo && !reactivar.has(existente.id)) {
        reactivar.add(existente.id);
        reactivados.push(existente.nombre);
      }
      ids.push(existente.id);
      continue;
    }

    const { data: nuevo, error: errIns } = await admin
      .from('equipo')
      .insert({ nombre, rol: 'cadete' })
      .select('id, nombre, rol, activo')
      .single();
    if (errIns || !nuevo) {
      return { ok: false, mensaje: errIns?.code === '23505' ? `Ya existe alguien llamado "${nombre}" en Equipo.` : errIns?.message || 'No se pudo crear el cadete.' };
    }
    porId.set(nuevo.id, nuevo);
    porNombre.set(normalizar(nuevo.nombre), nuevo);
    creados.push(nuevo.nombre);
    ids.push(nuevo.id);
  }

  if (reactivar.size) {
    const { error: errUpd } = await admin.from('equipo').update({ activo: true }).in('id', [...reactivar]);
    if (errUpd) return { ok: false, mensaje: errUpd.message };
  }

  return { ok: true, ids, creados, reactivados };
}
