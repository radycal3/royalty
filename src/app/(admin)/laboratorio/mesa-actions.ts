'use server';

import { headers } from 'next/headers';
import { after } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { agregarNota, hoyArgentina } from '@/lib/laboratorio/conocimiento';
import { ASIENTOS_DEFECTO, ASIENTOS_POR_ID, ASIENTOS_REVISION, type AsientoId } from '@/lib/mesa/asientos';
import { MODELO_ECONOMICO, costoUsd, crearSesion, dispararSiguiente, type Propuesta, type Uso } from '@/lib/mesa/motor';
import { MODELO_MESA } from '@/lib/mesa/prompts';

async function exigirAdmin(): Promise<string> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
  return auth.user.id;
}

async function origenActual(): Promise<string> {
  const h = await headers();
  const host = h.get('x-forwarded-host') || h.get('host') || 'www.royaltyburgers.club';
  const proto = h.get('x-forwarded-proto') || (host.startsWith('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}

function arrancar(origen: string, sesionId: string, token: string) {
  after(() => dispararSiguiente(origen, sesionId, token));
}

// ─── Tipos para la pantalla ───────────────────────────────────────────────

export type IntervencionVista = {
  id: string;
  orden: number;
  paso: number;
  fase: string;
  asiento: string;
  dirigidoA: string | null;
  contenido: string;
  datos: any;
  estado: string;
  herramientas: string[];
  updatedAt: string;
};

export type PropuestaVista = Propuesta & { estado?: 'aprobada' | 'descartada'; decisionId?: string };

export type SesionVista = {
  id: string;
  tipo: 'decision' | 'semanal' | 'revision';
  tema: string;
  titulo: string;
  asientos: string[];
  estado: 'en_curso' | 'terminada' | 'error' | 'cancelada';
  plan: string[];
  pasoIdx: number;
  corriendo: boolean;
  latidoAt: string | null;
  errorPaso: string | null;
  modeloEspecialistas: string;
  topeUsd: number;
  propuestas: { version: number; items: PropuestaVista[] } | null;
  createdAt: string;
  updatedAt: string;
  costoUsd: number;
  intervenciones: IntervencionVista[];
};

export type SesionResumen = {
  id: string;
  tipo: 'decision' | 'semanal' | 'revision';
  titulo: string;
  estado: string;
  createdAt: string;
  visto: boolean;
  costoUsd: number;
  propuestas: number;
  aprobadas: number;
};

export type DecisionMesa = {
  id: string;
  area: string;
  decision: string;
  metrica: string | null;
  fechaDecision: string | null;
  fechaRevision: string | null;
  impactoEstimado: number | null;
  resultado: string | null;
  estado: string;
  sesionId: string | null;
};

function sumarUsos(usos: (Uso | null)[]): number {
  // Cada intervención con el precio de SU modelo (Opus o Sonnet)
  const t = usos.reduce((a, u) => a + (u ? costoUsd(u) : 0), 0);
  return Math.round(t * 100) / 100;
}

async function configMesa(admin: ReturnType<typeof createAdminClient>): Promise<{ tope: number; modelo: string }> {
  const { data } = await admin.from('configuracion').select('clave, valor').in('clave', ['mesa_tope_usd', 'mesa_modelo_especialistas']);
  const m = new Map((data || []).map((c: any) => [c.clave, c.valor]));
  const tope = parseFloat(m.get('mesa_tope_usd') ?? '2');
  return { tope: Number.isFinite(tope) ? tope : 2, modelo: m.get('mesa_modelo_especialistas') === MODELO_ECONOMICO ? MODELO_ECONOMICO : MODELO_MESA };
}

async function guardarClave(admin: ReturnType<typeof createAdminClient>, clave: string, valor: string, descripcion: string) {
  const { data } = await admin.from('configuracion').update({ valor }).eq('clave', clave).select('id');
  if (!data?.length) await admin.from('configuracion').insert({ clave, valor, descripcion });
}

// ─── Convocar ─────────────────────────────────────────────────────────────

export async function convocarMesa(input: {
  tema: string;
  asientos?: string[];
  eleccionAuto?: boolean;
  modelo?: 'opus' | 'sonnet';
}): Promise<{ id: string } | { error: string }> {
  const userId = await exigirAdmin();
  if (!process.env.ANTHROPIC_API_KEY) return { error: 'Falta configurar ANTHROPIC_API_KEY.' };
  const tema = (input.tema || '').trim();
  if (tema.length < 8) return { error: 'Contale a la mesa qué quieren decidir (una o dos frases).' };
  const asientos = (input.asientos?.length ? input.asientos : ASIENTOS_DEFECTO).filter((a) => ASIENTOS_POR_ID[a] && a !== 'presidente') as AsientoId[];
  if (asientos.length < 3) return { error: 'Elegí al menos 3 integrantes.' };
  try {
    const admin = createAdminClient();
    const cfg = await configMesa(admin);
    const modelo = input.modelo === 'sonnet' ? MODELO_ECONOMICO : MODELO_MESA;
    // Se recuerda la elección: la usa la reunión automática semanal.
    if (modelo !== cfg.modelo) await guardarClave(admin, 'mesa_modelo_especialistas', modelo, 'Modelo de los especialistas de la mesa');
    const { id, token } = await crearSesion(admin, {
      tipo: 'decision',
      tema,
      asientos,
      userId,
      modeloEspecialistas: modelo,
      eleccionAuto: input.eleccionAuto ?? true,
      topeUsd: cfg.tope,
    });
    arrancar(await origenActual(), id, token);
    return { id };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'No se pudo convocar la mesa' };
  }
}

export async function convocarRevision(ids?: string[]): Promise<{ id: string } | { error: string }> {
  const userId = await exigirAdmin();
  const admin = createAdminClient();
  const pendientes = await leerParaRevisar(admin);
  const elegidas = ids?.length ? pendientes.filter((d) => ids.includes(d.id)) : pendientes;
  if (!elegidas.length) return { error: 'No hay decisiones para revisar.' };
  const tema =
    'SESIÓN DE REVISIÓN DE RESULTADOS. Evalúen si estas decisiones de la mesa funcionaron, con los datos de antes y después (usen antes_y_despues desde la fecha de cada decisión y la métrica indicada):\n' +
    elegidas
      .map(
        (d) =>
          `- [id ${d.id}] Decidido el ${d.fechaDecision ?? '?'} · ${d.area}: ${d.decision}. Métrica: ${d.metrica ?? 'sin definir'}.` +
          (d.impactoEstimado != null ? ` Impacto estimado: $${Math.round(d.impactoEstimado)}/semana.` : '')
      )
      .join('\n');
  try {
    const cfg = await configMesa(admin);
    const { id, token } = await crearSesion(admin, {
      tipo: 'revision',
      tema,
      asientos: ASIENTOS_REVISION,
      userId,
      decisionesRevisadas: elegidas.map((d) => d.id),
      modeloEspecialistas: cfg.modelo,
      eleccionAuto: true,
      topeUsd: cfg.tope,
    });
    arrancar(await origenActual(), id, token);
    return { id };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'No se pudo convocar la revisión' };
  }
}

// ─── Leer ─────────────────────────────────────────────────────────────────

export async function obtenerSesionMesa(id: string): Promise<SesionVista | { error: string }> {
  await exigirAdmin();
  const admin = createAdminClient();
  const [{ data: s }, { data: interv }, { data: decs }] = await Promise.all([
    admin
      .from('mesa_sesiones')
      .select('id, tipo, tema, titulo, asientos, estado, plan, paso_idx, corriendo, latido_at, error, propuestas, created_at, updated_at, visto, modelo_especialistas, tope_usd')
      .eq('id', id)
      .maybeSingle(),
    admin.from('mesa_intervenciones').select('*').eq('sesion_id', id).order('orden', { ascending: true }).order('created_at', { ascending: true }),
    admin.from('decisiones_laboratorio').select('id, recomendacion').eq('sesion_id', id),
  ]);
  if (!s) return { error: 'Sesión no encontrada' };
  if (!s.visto && s.estado !== 'en_curso') await admin.from('mesa_sesiones').update({ visto: true }).eq('id', id);
  const filas = (interv || []) as any[];
  return {
    id: s.id,
    tipo: s.tipo,
    tema: s.tema,
    titulo: s.titulo,
    asientos: s.asientos,
    estado: s.estado,
    plan: s.plan,
    pasoIdx: s.paso_idx,
    corriendo: s.corriendo,
    latidoAt: s.latido_at,
    errorPaso: s.error,
    modeloEspecialistas: s.modelo_especialistas,
    topeUsd: Number(s.tope_usd),
    propuestas: s.propuestas
      ? {
          version: s.propuestas.version,
          items: (s.propuestas.items || []).map((p: PropuestaVista) => ({
            ...p,
            decisionId: p.decisionId ?? (decs || []).find((d: any) => d.recomendacion?.startsWith(p.titulo))?.id,
          })),
        }
      : null,
    createdAt: s.created_at,
    updatedAt: s.updated_at,
    costoUsd: sumarUsos(filas.map((f) => f.uso)),
    intervenciones: filas.filter((f) => f.fase !== 'sistema').map((f) => ({
      id: f.id,
      orden: f.orden,
      paso: f.paso,
      fase: f.fase,
      asiento: f.asiento,
      dirigidoA: f.dirigido_a,
      contenido: f.contenido,
      datos: f.datos,
      estado: f.estado,
      herramientas: f.herramientas || [],
      updatedAt: f.updated_at,
    })),
  };
}

export async function listarSesionesMesa(): Promise<SesionResumen[]> {
  await exigirAdmin();
  const admin = createAdminClient();
  const [{ data: ses }, { data: usos }, { data: decs }] = await Promise.all([
    admin.from('mesa_sesiones').select('id, tipo, titulo, estado, created_at, visto, propuestas').order('created_at', { ascending: false }).limit(60),
    admin.from('mesa_intervenciones').select('sesion_id, uso').not('uso', 'is', null),
    admin.from('decisiones_laboratorio').select('sesion_id').not('sesion_id', 'is', null),
  ]);
  const porSesion = new Map<string, Uso[]>();
  for (const u of (usos || []) as any[]) porSesion.set(u.sesion_id, [...(porSesion.get(u.sesion_id) || []), u.uso]);
  return ((ses || []) as any[]).map((s) => ({
    id: s.id,
    tipo: s.tipo,
    titulo: s.titulo,
    estado: s.estado,
    createdAt: s.created_at,
    visto: s.visto,
    costoUsd: sumarUsos(porSesion.get(s.id) || []),
    propuestas: s.propuestas?.items?.length ?? 0,
    aprobadas: (decs || []).filter((d: any) => d.sesion_id === s.id).length,
  }));
}

// ─── Intervenir ───────────────────────────────────────────────────────────

/** Inserta pasos en el plan: antes de las próximas propuestas si la sesión sigue, o al final. */
function insertarEnPlan(plan: string[], pasoIdx: number, corriendo: boolean, nuevos: string[], antesDeCierre: boolean): { plan: string[]; idx: number } {
  const desde = corriendo ? pasoIdx + 1 : pasoIdx;
  if (antesDeCierre) {
    const cierre = plan.findIndex((p, i) => i >= desde && (p === 'propuestas' || p === 'evaluacion'));
    if (cierre >= 0) return { plan: [...plan.slice(0, cierre), ...nuevos, ...plan.slice(cierre)], idx: cierre };
    return { plan: [...plan, ...nuevos, 'propuestas', 'votacion', 'veredicto'], idx: plan.length };
  }
  const pos = Math.max(desde, Math.min(plan.length, desde));
  return { plan: [...plan.slice(0, pos), ...nuevos, ...plan.slice(pos)], idx: pos };
}

export async function hablarALaMesa(input: { sesionId: string; texto: string; a: string }): Promise<{ ok: true } | { error: string }> {
  await exigirAdmin();
  const texto = (input.texto || '').trim().slice(0, 3000);
  if (!texto) return { error: 'Escribí algo para la mesa.' };
  const admin = createAdminClient();
  const { data: s } = await admin.from('mesa_sesiones').select('id, plan, paso_idx, corriendo, estado, asientos, run_token, tipo').eq('id', input.sesionId).single();
  if (!s) return { error: 'Sesión no encontrada' };
  if (s.estado === 'cancelada') return { error: 'La sesión está cancelada.' };
  const aMesa = input.a === 'mesa';
  if (!aMesa && !s.asientos.includes(input.a)) return { error: 'Ese integrante no está en esta mesa.' };
  const corriendo = s.estado === 'en_curso' && s.corriendo;
  const paso_idx = s.estado === 'en_curso' ? s.paso_idx : s.plan.length;

  // Primero se guarda el mensaje (con un paso provisorio), después se arma el plan.
  const { data: fila, error } = await admin
    .from('mesa_intervenciones')
    .insert({ sesion_id: s.id, orden: 0, paso: 0, fase: 'lucas', asiento: 'lucas', dirigido_a: aMesa ? 'mesa' : input.a, contenido: texto, estado: 'listo' })
    .select('id')
    .single();
  if (error || !fila) return { error: error?.message || 'No se pudo guardar' };

  const r = aMesa
    ? insertarEnPlan(s.plan, paso_idx, corriendo, ['replica'], s.tipo !== 'revision')
    : insertarEnPlan(s.plan, paso_idx, corriendo, [`respuesta:${input.a}:${fila.id}`], false);
  await admin.from('mesa_intervenciones').update({ paso: r.idx, orden: r.idx * 100 - 1 }).eq('id', fila.id);
  await admin
    .from('mesa_sesiones')
    .update({ plan: r.plan, estado: 'en_curso', error: null, ...(s.estado === 'en_curso' ? {} : { paso_idx }) })
    .eq('id', s.id);
  if (!corriendo) arrancar(await origenActual(), s.id, s.run_token);
  return { ok: true };
}

export async function otraRondaDeDebate(sesionId: string): Promise<{ ok: true } | { error: string }> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data: s } = await admin.from('mesa_sesiones').select('id, plan, paso_idx, corriendo, estado, run_token, tipo').eq('id', sesionId).single();
  if (!s) return { error: 'Sesión no encontrada' };
  if (s.tipo === 'revision') return { error: 'En una revisión no hay otra ronda.' };
  const corriendo = s.estado === 'en_curso' && s.corriendo;
  const paso_idx = s.estado === 'en_curso' ? s.paso_idx : s.plan.length;
  const r = insertarEnPlan(s.plan, paso_idx, corriendo, ['debate'], true);
  await admin
    .from('mesa_sesiones')
    .update({ plan: r.plan, estado: 'en_curso', error: null, ...(s.estado === 'en_curso' ? {} : { paso_idx }) })
    .eq('id', s.id);
  if (!corriendo) arrancar(await origenActual(), s.id, s.run_token);
  return { ok: true };
}

/** Reintenta desde el paso que falló. */
export async function reintentarSesion(sesionId: string): Promise<{ ok: true } | { error: string }> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data: s } = await admin.from('mesa_sesiones').select('id, estado, paso_idx, run_token').eq('id', sesionId).single();
  if (!s) return { error: 'Sesión no encontrada' };
  // Borra lo que quedó a medias del paso que falló
  await admin.from('mesa_intervenciones').delete().eq('sesion_id', s.id).eq('paso', s.paso_idx).neq('fase', 'lucas');
  await admin.from('mesa_sesiones').update({ estado: 'en_curso', corriendo: false, error: null }).eq('id', s.id);
  arrancar(await origenActual(), s.id, s.run_token);
  return { ok: true };
}

export async function cancelarSesion(sesionId: string) {
  await exigirAdmin();
  const admin = createAdminClient();
  await admin.from('mesa_sesiones').update({ estado: 'cancelada', corriendo: false }).eq('id', sesionId);
  return { ok: true };
}

export async function eliminarSesion(sesionId: string) {
  await exigirAdmin();
  const admin = createAdminClient();
  const { error } = await admin.from('mesa_sesiones').delete().eq('id', sesionId);
  if (error) return { error: error.message };
  return { ok: true };
}

// ─── Decidir ──────────────────────────────────────────────────────────────

function sumarSemanas(fecha: string, semanas: number): string {
  const d = new Date(fecha + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + semanas * 7);
  return d.toISOString().slice(0, 10);
}

export async function aprobarPropuesta(input: { sesionId: string; propuestaId: string; nota?: string }): Promise<{ ok: true } | { error: string }> {
  const userId = await exigirAdmin();
  const admin = createAdminClient();
  const { data: s } = await admin.from('mesa_sesiones').select('id, propuestas, contexto').eq('id', input.sesionId).single();
  const items: PropuestaVista[] = s?.propuestas?.items ?? [];
  const p = items.find((x) => x.id === input.propuestaId);
  if (!s || !p) return { error: 'Propuesta no encontrada' };
  if (p.estado === 'aprobada') return { ok: true };
  const hoy = hoyArgentina();
  const revision = sumarSemanas(hoy, p.revisarEnSemanas || 2);
  const per = (s.contexto as any)?.periodoA?.rango ?? null;
  const justificacion = [
    p.porQue,
    p.calculo ? `Cálculo: ${p.calculo}` : '',
    p.riesgo ? `Riesgo: ${p.riesgo}` : '',
    p.experimento ? `Experimento: ${p.experimento.semanas} semana(s), ${p.experimento.comparacion}. Funciona si: ${p.experimento.exito}` : '',
    input.nota ? `Nota de Lucas: ${input.nota}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const { data: dec, error } = await admin
    .from('decisiones_laboratorio')
    .insert({
      periodo_desde: per?.desde ?? hoy,
      periodo_hasta: per?.hasta ?? hoy,
      area: p.area || 'General',
      recomendacion: `${p.titulo}: ${p.accion}`,
      justificacion,
      decision_tomada: `${p.titulo}${input.nota ? ` (${input.nota})` : ''}`,
      fecha_decision: hoy,
      estado: 'decidida',
      registrado_por: userId,
      sesion_id: s.id,
      metrica: p.metrica,
      fecha_revision: revision,
      impacto_estimado: p.impactoSemanal,
      origen: 'mesa',
    })
    .select('id')
    .single();
  if (error || !dec) return { error: error?.message || 'No se pudo guardar la decisión' };
  const nuevos = items.map((x) => (x.id === p.id ? { ...x, estado: 'aprobada' as const, decisionId: dec.id } : x));
  await admin.from('mesa_sesiones').update({ propuestas: { ...s.propuestas, items: nuevos } }).eq('id', s.id);
  await agregarNota(
    admin,
    `Decisión de la mesa (${hoy}): ${p.titulo}. ${p.accion}`.slice(0, 420) + ` Métrica: ${p.metrica}. Revisar el ${revision}.`,
    'asesor'
  );
  return { ok: true };
}

export async function descartarPropuesta(input: { sesionId: string; propuestaId: string }): Promise<{ ok: true } | { error: string }> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data: s } = await admin.from('mesa_sesiones').select('id, propuestas').eq('id', input.sesionId).single();
  const items: PropuestaVista[] = s?.propuestas?.items ?? [];
  if (!s || !items.some((x) => x.id === input.propuestaId)) return { error: 'Propuesta no encontrada' };
  const nuevos = items.map((x) => (x.id === input.propuestaId && x.estado !== 'aprobada' ? { ...x, estado: 'descartada' as const } : x));
  await admin.from('mesa_sesiones').update({ propuestas: { ...s.propuestas, items: nuevos } }).eq('id', s.id);
  return { ok: true };
}

// ─── Seguimiento ──────────────────────────────────────────────────────────

async function leerParaRevisar(admin: ReturnType<typeof createAdminClient>): Promise<DecisionMesa[]> {
  const { data } = await admin
    .from('decisiones_laboratorio')
    .select('id, area, decision_tomada, recomendacion, metrica, fecha_decision, fecha_revision, impacto_estimado, resultado, estado, sesion_id')
    .eq('origen', 'mesa')
    .eq('estado', 'decidida')
    .lte('fecha_revision', hoyArgentina())
    .order('fecha_revision', { ascending: true });
  return (data || []).map(mapDecision);
}

function mapDecision(d: any): DecisionMesa {
  return {
    id: d.id,
    area: d.area,
    decision: d.decision_tomada || d.recomendacion,
    metrica: d.metrica,
    fechaDecision: d.fecha_decision,
    fechaRevision: d.fecha_revision,
    impactoEstimado: d.impacto_estimado != null ? Number(d.impacto_estimado) : null,
    resultado: d.resultado,
    estado: d.estado,
    sesionId: d.sesion_id,
  };
}

export async function obtenerSeguimientoMesa(): Promise<{
  paraRevisar: DecisionMesa[];
  enCurso: DecisionMesa[];
  evaluadas: DecisionMesa[];
  autoSemanal: boolean;
  topeUsd: number;
  modelo: 'opus' | 'sonnet';
}> {
  await exigirAdmin();
  const admin = createAdminClient();
  const [{ data }, { data: cfg }] = await Promise.all([
    admin
      .from('decisiones_laboratorio')
      .select('id, area, decision_tomada, recomendacion, metrica, fecha_decision, fecha_revision, impacto_estimado, resultado, estado, sesion_id')
      .eq('origen', 'mesa')
      .order('created_at', { ascending: false })
      .limit(40),
    admin.from('configuracion').select('valor').eq('clave', 'mesa_auto_semanal').maybeSingle(),
  ]);
  const todas = (data || []).map(mapDecision);
  const hoy = hoyArgentina();
  const mc = await configMesa(admin);
  return {
    topeUsd: mc.tope,
    modelo: mc.modelo === MODELO_ECONOMICO ? 'sonnet' : 'opus',
    paraRevisar: todas.filter((d) => d.estado === 'decidida' && d.fechaRevision != null && d.fechaRevision <= hoy),
    enCurso: todas.filter((d) => d.estado === 'decidida' && (d.fechaRevision == null || d.fechaRevision > hoy)),
    evaluadas: todas.filter((d) => d.estado === 'evaluada'),
    autoSemanal: cfg?.valor !== 'false',
  };
}

export async function guardarTopeMesa(usd: number) {
  await exigirAdmin();
  const n = Math.round(Math.min(20, Math.max(0.5, Number(usd) || 2)) * 100) / 100;
  await guardarClave(createAdminClient(), 'mesa_tope_usd', String(n), 'Tope de gasto en dólares por sesión de la mesa de socios');
  return { ok: true, tope: n };
}

export async function guardarAutoSemanal(activo: boolean) {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data } = await admin.from('configuracion').update({ valor: activo ? 'true' : 'false' }).eq('clave', 'mesa_auto_semanal').select('id');
  if (!data?.length) {
    await admin.from('configuracion').insert({ clave: 'mesa_auto_semanal', valor: activo ? 'true' : 'false', descripcion: 'La mesa de socios se reúne sola al cerrar cada semana' });
  }
  return { ok: true };
}
