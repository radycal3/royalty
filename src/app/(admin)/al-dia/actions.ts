'use server';

// ─── Ponerse al día ─────────────────────────────────────────────────────────
// Pantalla para cuando se acumulan semanas sin cargar. No inventa reglas
// nuevas: cada acción reutiliza la lógica de su módulo original
//   - Meta Ads   → importarMetaAds (gastos/actions-meta-ads)
//   - Cierre     → obtenerKpisRango + ranking + desglose + cerrarPeriodo,
//                  exactamente lo que hace el botón "Cerrar semana" del dashboard
//   - Gastos     → mismo insert que crearGasto, fechado el viernes de la semana
// Lo único propio de este módulo es el tablero (qué falta en cada semana) y
// la carga de gastos fijos de varias semanas en una sola grilla.

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { programarMesaSemanal } from '@/lib/mesa/semanal';
import { buildRangoSemana } from '@/lib/dashboard/rangos';
import { importarMetaAds } from '../gastos/actions-meta-ads';
import { obtenerKpisRango, obtenerRankingProductos, obtenerGastosDesglose } from '../dashboard/actions';
import { cerrarPeriodo, validarCierre } from '../evolucion/actions';
import type { MetaAdsSemana } from '@/lib/utils/meta-ads-parser';
import type { DestinoCampana } from '@/lib/tienda/canales';

// ─── Types ─────────────────────────────────────────────────────────────────

import { CATEGORIAS_LOTE, type CategoriaLote } from './tipos';

export type SemanaEstado = {
  viernes: string;
  label: string;
  cerrada: boolean;
  enCurso: boolean;           // el domingo todavía no terminó → no se puede cerrar
  pedidos: number;
  jornadasCadetes: number;
  viajes: number;
  gastos: Record<string, number>; // categoria → total ARS
  metaAds: { gastoUsd: number; gastoArs: number } | null;
  consumos: number;
};

export type TableroAlDia = {
  semanas: SemanaEstado[];    // de la más vieja a la más nueva
  pendientes: number;         // semanas sin cerrar ya terminadas
  ultimaCerrada: string | null;
  sugerenciaGastos: Partial<Record<CategoriaLote, number>>; // montos de la última semana con datos
  categoriasUsadas: CategoriaLote[];
  tipoCambioSugerido: number | null;
  audienciasConocidas: Record<string, 'caliente' | 'fría'>;
};

// ─── Helpers ───────────────────────────────────────────────────────────────

function hoyArgentina(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function sumarDias(fecha: string, dias: number): string {
  const d = new Date(fecha + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

function viernesDeFecha(fecha: string): string {
  const d = new Date(fecha + 'T12:00:00Z');
  return sumarDias(fecha, -((d.getUTCDay() - 5 + 7) % 7));
}

function esViernes(fecha: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(fecha) && new Date(fecha + 'T12:00:00Z').getUTCDay() === 5;
}

function rangoDe(viernes: string) {
  return buildRangoSemana(new Date(viernes + 'T12:00:00'));
}

async function exigirAdmin(): Promise<string> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
  return auth.user.id;
}

// Semanas cerradas dentro de una lista de viernes.
async function semanasCerradas(admin: ReturnType<typeof createAdminClient>, viernes: string[]): Promise<Set<string>> {
  if (viernes.length === 0) return new Set();
  const { data, error } = await admin.from('periodos').select('desde').eq('tipo', 'semana').in('desde', viernes);
  if (error) throw new Error(error.message);
  return new Set((data || []).map((p: any) => p.desde as string));
}

// ─── Tablero ───────────────────────────────────────────────────────────────
// Muestra desde la última semana cerrada (como referencia) hasta la actual.
// Si hay huecos sin cerrar más atrás (hasta 16 semanas), arranca desde ahí.

export async function obtenerTableroAlDia(): Promise<TableroAlDia> {
  await exigirAdmin();
  const admin = createAdminClient();

  const hoy = hoyArgentina();
  const viernesHoy = viernesDeFecha(hoy);
  const limite = sumarDias(viernesHoy, -7 * 16);

  const { data: cerradasData, error: errCerr } = await admin
    .from('periodos')
    .select('desde')
    .eq('tipo', 'semana')
    .gte('desde', limite)
    .order('desde', { ascending: true });
  if (errCerr) throw new Error(errCerr.message);
  const cerradas = new Set((cerradasData || []).map((p: any) => p.desde as string));
  const ultimaCerrada = cerradasData && cerradasData.length ? cerradasData[cerradasData.length - 1].desde : null;

  // Primer hueco: la semana más vieja con pedidos que no está cerrada.
  // (Una semana sin pedidos, por ejemplo vacaciones, no cuenta como hueco.)
  let inicio = ultimaCerrada ?? sumarDias(viernesHoy, -7 * 7);
  const { data: fechasPedidos } = await admin
    .from('pedidos')
    .select('fecha')
    .gte('fecha', limite)
    .lt('fecha', inicio);
  const huecos = Array.from(new Set((fechasPedidos || []).map((p: any) => viernesDeFecha(p.fecha))))
    .filter((v) => !cerradas.has(v))
    .sort();
  if (huecos.length && huecos[0] < inicio) inicio = huecos[0];

  const viernesList: string[] = [];
  for (let v = inicio; v <= viernesHoy; v = sumarDias(v, 7)) viernesList.push(v);
  const desde = viernesList[0];
  const hasta = sumarDias(viernesHoy, 6);

  const [importacionesRes, pedidosRes, jornadasRes, gastosRes, metaRes, consumoRes, ultMetaRes, audRes] = await Promise.all([
    admin.from('importaciones').select('id').eq('estado', 'activa'),
    admin.from('pedidos').select('fecha, importacion_id').gte('fecha', desde).lte('fecha', hasta),
    admin.from('cadetes_jornadas').select('fecha, viajes_realizados').gte('fecha', desde).lte('fecha', hasta),
    admin.from('gastos_operativos').select('fecha, categoria, monto').gte('fecha', desde).lte('fecha', hasta),
    admin.from('meta_ads_importaciones').select('periodo_desde, gasto_usd, gasto_ars').gte('periodo_desde', desde),
    admin.from('consumo_interno').select('fecha').eq('origen', 'manual').gte('fecha', desde).lte('fecha', hasta),
    admin.from('meta_ads_importaciones').select('tipo_cambio').order('periodo_desde', { ascending: false }).limit(1),
    admin.from('meta_ads_detalle').select('nombre_conjunto, tipo_audiencia, periodo_desde').order('periodo_desde', { ascending: false }).limit(500),
  ]);

  for (const r of [importacionesRes, pedidosRes, jornadasRes, gastosRes, metaRes, consumoRes]) {
    if (r.error) throw new Error(r.error.message);
  }

  const activas = new Set((importacionesRes.data || []).map((i: any) => i.id));
  const semanas = new Map<string, SemanaEstado>();
  for (const v of viernesList) {
    semanas.set(v, {
      viernes: v,
      label: rangoDe(v).label,
      cerrada: cerradas.has(v),
      enCurso: sumarDias(v, 2) >= hoy, // el domingo todavía no terminó
      pedidos: 0,
      jornadasCadetes: 0,
      viajes: 0,
      gastos: {},
      metaAds: null,
      consumos: 0,
    });
  }
  const de = (fecha: string) => semanas.get(viernesDeFecha(fecha));

  for (const p of pedidosRes.data || []) {
    if (!activas.has((p as any).importacion_id)) continue;
    const s = de(p.fecha);
    if (!s) continue;
    s.pedidos += 1;
  }
  for (const j of jornadasRes.data || []) {
    const s = de(j.fecha);
    if (!s) continue;
    s.jornadasCadetes += 1;
    s.viajes += Number(j.viajes_realizados) || 0;
  }
  for (const g of gastosRes.data || []) {
    const s = de(g.fecha);
    if (!s) continue;
    s.gastos[g.categoria] = (s.gastos[g.categoria] || 0) + Number(g.monto);
  }
  for (const m of metaRes.data || []) {
    const s = semanas.get(m.periodo_desde);
    if (s) s.metaAds = { gastoUsd: Number(m.gasto_usd), gastoArs: Number(m.gasto_ars) };
  }
  for (const c of consumoRes.data || []) {
    const s = de(c.fecha);
    if (s) s.consumos += 1;
  }

  // Sugerencias de gastos fijos: montos de la semana más reciente que tenga
  // sueldos cargados (normalmente la última cerrada). Se buscan hasta 8
  // semanas atrás del inicio para cubrir el caso de que ninguna del tablero
  // tenga datos.
  const { data: histGastos } = await admin
    .from('gastos_operativos')
    .select('fecha, categoria, monto')
    .in('categoria', CATEGORIAS_LOTE.map((c) => c.key))
    .gte('fecha', sumarDias(desde, -7 * 8))
    .lte('fecha', hasta)
    .order('fecha', { ascending: false });

  const porSemana = new Map<string, Partial<Record<CategoriaLote, number>>>();
  const usadas = new Set<CategoriaLote>(['sueldos']);
  for (const g of histGastos || []) {
    const v = viernesDeFecha(g.fecha);
    const m = porSemana.get(v) ?? {};
    const cat = g.categoria as CategoriaLote;
    m[cat] = (m[cat] || 0) + Number(g.monto);
    porSemana.set(v, m);
    usadas.add(cat);
  }
  let sugerenciaGastos: Partial<Record<CategoriaLote, number>> = {};
  for (const v of Array.from(porSemana.keys()).sort().reverse()) {
    const m = porSemana.get(v)!;
    if (m.sueldos) {
      // Solo se sugieren sueldos: el resto son gastos esporádicos (lluvia,
      // viajes puntuales) que no tiene sentido repetir.
      sugerenciaGastos = { sueldos: m.sueldos };
      break;
    }
  }

  const audienciasConocidas: Record<string, 'caliente' | 'fría'> = {};
  for (const d of audRes.data || []) {
    if (!(d.nombre_conjunto in audienciasConocidas)) {
      audienciasConocidas[d.nombre_conjunto] = d.tipo_audiencia as 'caliente' | 'fría';
    }
  }

  const lista = viernesList.map((v) => semanas.get(v)!);
  return {
    semanas: lista,
    pendientes: lista.filter((s) => !s.cerrada && !s.enCurso).length,
    ultimaCerrada,
    sugerenciaGastos,
    categoriasUsadas: CATEGORIAS_LOTE.map((c) => c.key).filter((k) => usadas.has(k)),
    tipoCambioSugerido: ultMetaRes.data?.[0] ? Number(ultMetaRes.data[0].tipo_cambio) : null,
    audienciasConocidas,
  };
}

// ─── Gastos fijos en lote ──────────────────────────────────────────────────
// Cada fila = un gasto nuevo, fechado el viernes de su semana (igual que la
// carga manual por defecto). No pisa ni edita gastos existentes: para eso
// está la pantalla de Gastos.

export type GastoLote = { viernes: string; categoria: CategoriaLote; monto: number };

export async function guardarGastosLote(
  filas: GastoLote[]
): Promise<{ ok: true; creados: number } | { ok: false; mensaje: string }> {
  const userId = await exigirAdmin();
  const admin = createAdminClient();

  const validas = filas.filter((f) => f.monto > 0);
  if (validas.length === 0) return { ok: false, mensaje: 'No hay montos para guardar.' };

  for (const f of validas) {
    if (!esViernes(f.viernes)) return { ok: false, mensaje: `Semana inválida: ${f.viernes}` };
    if (!CATEGORIAS_LOTE.some((c) => c.key === f.categoria)) return { ok: false, mensaje: `Categoría inválida: ${f.categoria}` };
    if (!Number.isFinite(f.monto) || f.monto > 1e10) return { ok: false, mensaje: 'Hay un monto inválido.' };
  }

  const cerradas = await semanasCerradas(admin, Array.from(new Set(validas.map((f) => f.viernes))));
  const bloqueada = validas.find((f) => cerradas.has(f.viernes));
  if (bloqueada) {
    return { ok: false, mensaje: `La semana ${rangoDe(bloqueada.viernes).label} ya está cerrada; sus gastos no se pueden modificar.` };
  }

  const tipoDe = new Map(CATEGORIAS_LOTE.map((c) => [c.key, c.tipo]));
  const { error } = await admin.from('gastos_operativos').insert(
    validas.map((f) => ({
      fecha: f.viernes,
      categoria: f.categoria,
      tipo: tipoDe.get(f.categoria)!,
      monto: Math.round(f.monto * 100) / 100,
      nota: 'Carga en lote (Ponerse al día)',
      registrado_por: userId,
    }))
  );
  if (error) return { ok: false, mensaje: error.message };
  return { ok: true, creados: validas.length };
}

// ─── Meta Ads en lote ──────────────────────────────────────────────────────
// Un CSV con desglose diario, ya repartido por semana en el cliente con
// parseMetaAdsCsvPorSemana. Cada semana se importa con importarMetaAds, que
// reemplaza la importación previa de esa semana si existía.

export type MetaSemanaLote = { semana: MetaAdsSemana; tipoCambio: number };

export async function importarMetaAdsLote(input: {
  semanas: MetaSemanaLote[];
  nombreArchivo: string | null;
  tipoAudienciaMap: Record<string, 'caliente' | 'fría'>;
  destinoMap: Record<string, DestinoCampana>;
}): Promise<{ resultados: { viernes: string; ok: boolean; mensaje: string }[] }> {
  await exigirAdmin();
  const admin = createAdminClient();

  const cerradas = await semanasCerradas(admin, input.semanas.map((s) => s.semana.viernes));
  const resultados: { viernes: string; ok: boolean; mensaje: string }[] = [];

  for (const { semana, tipoCambio } of input.semanas) {
    const v = semana.viernes;
    if (!esViernes(v)) {
      resultados.push({ viernes: v, ok: false, mensaje: 'Semana inválida' });
      continue;
    }
    if (cerradas.has(v)) {
      resultados.push({ viernes: v, ok: false, mensaje: 'Semana cerrada: no se modifica' });
      continue;
    }
    const r = await importarMetaAds({
      periodoDesde: v,
      periodoHasta: sumarDias(v, 2), // mismo criterio que la pantalla de Gastos (domingo)
      gastoUsd: semana.parse.gastoUsd,
      tipoCambio,
      alcance: semana.parse.alcance,
      impresiones: semana.parse.impresiones,
      clics: semana.parse.clics,
      resultados: semana.parse.resultados,
      nombreArchivo: input.nombreArchivo,
      tipoAudienciaMap: input.tipoAudienciaMap,
      destinoMap: input.destinoMap,
      filas: semana.parse.filas,
    });
    resultados.push(
      'error' in r
        ? { viernes: v, ok: false, mensaje: r.error }
        : { viernes: v, ok: true, mensaje: `$${Math.round(r.gastoArs).toLocaleString('es-AR')}` }
    );
  }

  return { resultados };
}

// ─── Cierre en lote ────────────────────────────────────────────────────────

export type PreviewCierre = {
  viernes: string;
  label: string;
  yaCerrada: boolean;
  pedidos: number;
  ventas: number;
  beneficioNeto: number;
  margenNeto: number;
  advertencias: string[];
};

export async function previsualizarCierres(viernes: string[]): Promise<PreviewCierre[]> {
  await exigirAdmin();
  const out: PreviewCierre[] = [];
  for (const v of [...viernes].sort()) {
    if (!esViernes(v)) continue;
    const rango = rangoDe(v);
    const kpis = await obtenerKpisRango(rango);
    const val = await validarCierre(rango, kpis.actual);
    out.push({
      viernes: v,
      label: rango.label,
      yaCerrada: val.yaCerrada,
      pedidos: kpis.actual.pedidos,
      ventas: kpis.actual.ventas,
      beneficioNeto: kpis.actual.beneficioNeto,
      margenNeto: kpis.actual.margenNeto,
      advertencias: val.advertencias.map((a) => a.mensaje),
    });
  }
  return out;
}

// Cierra de la más vieja a la más nueva. Cada cierre es independiente: si una
// falla, las demás siguen y se informa cuál falló. Se recalculan los KPIs en
// el momento (no se confía en el preview del cliente) con las mismas
// funciones que usa el dashboard, así el snapshot es idéntico al que se
// obtendría cerrando a mano desde el dashboard.
export async function cerrarSemanasLote(
  viernes: string[]
): Promise<{ resultados: { viernes: string; label: string; ok: boolean; mensaje: string }[] }> {
  await exigirAdmin();
  const hoy = hoyArgentina();
  const resultados: { viernes: string; label: string; ok: boolean; mensaje: string }[] = [];

  for (const v of Array.from(new Set(viernes)).sort()) {
    if (!esViernes(v)) {
      resultados.push({ viernes: v, label: v, ok: false, mensaje: 'Semana inválida' });
      continue;
    }
    const rango = rangoDe(v);
    if (sumarDias(v, 2) >= hoy) {
      resultados.push({ viernes: v, label: rango.label, ok: false, mensaje: 'La semana todavía no terminó' });
      continue;
    }
    try {
      const [kpis, ranking, gastos] = await Promise.all([
        obtenerKpisRango(rango),
        obtenerRankingProductos(rango.desde, rango.hasta),
        obtenerGastosDesglose(rango.desde, rango.hasta),
      ]);
      const r = await cerrarPeriodo(rango, kpis.actual, ranking, gastos);
      resultados.push({ viernes: v, label: rango.label, ok: r.ok, mensaje: r.ok ? 'Cerrada' : r.mensaje });
    } catch (e) {
      resultados.push({ viernes: v, label: rango.label, ok: false, mensaje: e instanceof Error ? e.message : 'Error al cerrar' });
    }
  }

  // La mesa de socios se reúne sola con la última semana cerrada (si está activado)
  if (resultados.some((r) => r.ok)) await programarMesaSemanal(null);

  return { resultados };
}
