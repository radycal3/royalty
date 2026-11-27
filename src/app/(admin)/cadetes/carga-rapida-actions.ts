'use server';

// ─── Cadetes: carga rápida (pegar texto / dictar) ─────────────────────────
//
// El cliente interpreta "Gustavo 10, Adrián 5…" y asocia cada nombre a un
// cadete existente (o propone crearlo). Acá solo:
//   · listamos TODOS los cadetes (activos e inactivos) para asociar, y
//   · al aplicar, reactivamos los inactivos asociados y damos de alta los
//     nombres nuevos con rol 'cadete'.
// Si todo cae en la semana que está en pantalla, los viajes van a la grilla
// y se guardan con "Guardar semana". Si la carga abarca otras semanas (se
// dijeron fechas), guardarPorFechas guarda semana por semana con el MISMO
// guardarSemanaCadetes de la grilla (mismas reglas de pago, Royals y cierre).

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { guardarSemanaCadetes } from './actions';
import { nocheDeFecha, sumarDias, viernesDe } from '@/lib/cadetes/carga-rapida';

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

// ─── Varias semanas (carga por fechas) ────────────────────────────────────

export type EstadoFechas = {
  existentes: { equipoId: string; fecha: string; viajes: number }[];
  semanasCerradas: string[]; // viernes
};

export async function leerEstadoFechas(fechas: string[]): Promise<EstadoFechas> {
  await exigirAdmin();
  const validas = [...new Set(fechas.filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f)))];
  if (!validas.length) return { existentes: [], semanasCerradas: [] };
  const admin = createAdminClient();
  const viernes = [...new Set(validas.filter((f) => nocheDeFecha(f) != null).map(viernesDe))];
  const [{ data: jornadas, error }, { data: cierres }] = await Promise.all([
    admin.from('cadetes_jornadas').select('equipo_id, fecha, viajes_realizados').in('fecha', validas),
    viernes.length
      ? admin.from('periodos').select('desde').eq('tipo', 'semana').in('desde', viernes)
      : Promise.resolve({ data: [] as { desde: string }[] }),
  ]);
  if (error) throw new Error(error.message);
  return {
    existentes: (jornadas || []).map((j: any) => ({ equipoId: j.equipo_id, fecha: j.fecha, viajes: j.viajes_realizados })),
    semanasCerradas: (cierres || []).map((c: any) => c.desde),
  };
}

export type ItemFecha = { equipoId: string; fecha: string; viajes: number };

export type ResultadoSemana = { viernes: string; ok: boolean; mensaje: string; cargas: number };

// Lo dicho REEMPLAZA el valor de ese cadete en esa noche; las otras noches
// de ese cadete en la semana y los demás cadetes quedan como estaban.
export async function guardarPorFechas(items: ItemFecha[]): Promise<ResultadoSemana[]> {
  await exigirAdmin();
  const admin = createAdminClient();

  const porSemana = new Map<string, ItemFecha[]>();
  for (const it of items) {
    if (nocheDeFecha(it.fecha) == null) continue;
    const v = viernesDe(it.fecha);
    porSemana.set(v, [...(porSemana.get(v) || []), it]);
  }

  const resultados: ResultadoSemana[] = [];
  for (const [viernes, lista] of [...porSemana].sort(([a], [b]) => a.localeCompare(b))) {
    const noches = [viernes, sumarDias(viernes, 1), sumarDias(viernes, 2)];
    const ids = [...new Set(lista.map((x) => x.equipoId))];
    const { data: ex, error } = await admin
      .from('cadetes_jornadas')
      .select('equipo_id, fecha, viajes_realizados')
      .in('equipo_id', ids)
      .gte('fecha', noches[0])
      .lte('fecha', noches[2]);
    if (error) {
      resultados.push({ viernes, ok: false, mensaje: error.message, cargas: 0 });
      continue;
    }
    const filas = new Map<string, [number | null, number | null, number | null]>();
    for (const id of ids) filas.set(id, [null, null, null]);
    for (const j of (ex || []) as any[]) {
      const idx = noches.indexOf(j.fecha);
      if (idx >= 0) filas.get(j.equipo_id)![idx] = j.viajes_realizados;
    }
    for (const it of lista) filas.get(it.equipoId)![noches.indexOf(it.fecha)] = it.viajes;

    const res = await guardarSemanaCadetes(
      viernes,
      [...filas].map(([equipoId, viajes]) => ({ equipoId, viajes }))
    );
    resultados.push(
      res.ok
        ? {
            viernes,
            ok: true,
            cargas: lista.length,
            mensaje: [
              res.insertadas && `${res.insertadas} nuevas`,
              res.actualizadas && `${res.actualizadas} corregidas`,
              res.eliminadas && `${res.eliminadas} borradas`,
              res.royalsSemana && `${res.royalsSemana} Royals`,
            ]
              .filter(Boolean)
              .join(', ') || 'sin cambios',
          }
        : { viernes, ok: false, mensaje: res.mensaje, cargas: 0 }
    );
  }
  return resultados;
}
