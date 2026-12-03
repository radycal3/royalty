// Motor de la mesa de socios. Una sesión es un PLAN de pasos (encuadre,
// análisis, debate, propuestas, votación, veredicto…). Cada paso corre en su
// propia invocación del servidor (/api/mesa/avanzar) y, al terminar, dispara el
// siguiente: así la sesión sigue aunque Lucas cierre la pantalla, y ningún paso
// supera el límite de tiempo de Vercel. Los integrantes de un mismo paso hablan
// en paralelo; el texto se va guardando mientras se escribe (la pantalla lo
// muestra en vivo).
//
// Sin 'use server': lo usan el route handler y las server actions, que ya
// verificaron admin (o el token de la sesión).

import type { SupabaseClient } from '@supabase/supabase-js';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { randomBytes } from 'crypto';
import { construirAnalisisCompleto } from '@/lib/analisis/analisis-negocio';
import type { AnalisisCompleto, ScopeAnalisis } from '@/lib/analisis/tipos';
import { agregarNota, hoyArgentina, leerFicha, leerMemoria } from '@/lib/laboratorio/conocimiento';
import { ASIENTOS_POR_ID, PRESIDENTE, nombreCorto, type AsientoId } from './asientos';
import { TOOLS_MESA, TOOLS_MESA_CON_WEB, ejecutarHerramientaMesa } from './herramientas';
import {
  MESA_BASE,
  MODELO_MESA,
  MODELO_MESA_FALLBACK,
  bloqueSesion,
  INSTR_ENCUADRE,
  INSTR_ANALISIS,
  INSTR_DEBATE,
  INSTR_REPLICA,
  INSTR_RESPUESTA,
  INSTR_PROPUESTAS,
  INSTR_VOTO,
  INSTR_VEREDICTO,
  INSTR_EVALUACION,
} from './prompts';

// ─── Tipos ────────────────────────────────────────────────────────────────

export type TipoSesion = 'decision' | 'semanal' | 'revision';
export type EstadoSesion = 'en_curso' | 'terminada' | 'error' | 'cancelada';

export type Uso = { input: number; cacheEscritura: number; cacheLectura: number; output: number; busquedas: number; modelo?: string };

export type Propuesta = {
  id: string;
  titulo: string;
  accion: string;
  porQue: string;
  impactoSemanal: number | null;
  calculo: string;
  inversion: string;
  riesgo: string;
  esExperimento: boolean;
  experimento: { semanas: number; comparacion: string; exito: string } | null;
  metrica: string;
  revisarEnSemanas: number;
  area: string;
  apoyos: string[];
  objeciones: { asiento: string; objecion: string }[];
};

export type Voto = { propuestaId: string; voto: 'a_favor' | 'con_condiciones' | 'en_contra'; comentario: string };

export type FilaSesion = {
  id: string;
  tipo: TipoSesion;
  tema: string;
  titulo: string;
  asientos: string[];
  estado: EstadoSesion;
  plan: string[];
  paso_idx: number;
  corriendo: boolean;
  latido_at: string | null;
  run_token: string;
  contexto: AnalisisCompleto;
  propuestas: { version: number; items: Propuesta[] } | null;
  decisiones_revisadas: string[] | null;
  modelo_especialistas: string;
  tope_usd: number;
  eleccion_auto: boolean;
};

export type FilaIntervencion = {
  id: string;
  orden: number;
  paso: number;
  fase: string;
  asiento: string;
  dirigido_a: string | null;
  contenido: string;
  datos: any;
  estado: string;
  herramientas: string[];
};

export const MODELO_ECONOMICO = 'claude-sonnet-5-5';
const FALLBACK: Record<string, string> = { [MODELO_MESA]: MODELO_MESA_FALLBACK, [MODELO_ECONOMICO]: 'claude-sonnet-5' };

// USD por millón de tokens (escritura de caché = 1,25 × entrada) y búsqueda web por unidad.
const PRECIOS: Record<string, { input: number; cacheEscritura: number; cacheLectura: number; output: number }> = {
  [MODELO_MESA]: { input: 4, cacheEscritura: 5, cacheLectura: 0.2, output: 20 },
  [MODELO_ECONOMICO]: { input: 2, cacheEscritura: 2.5, cacheLectura: 0.1, output: 10 },
};
const PRECIO_BUSQUEDA = 10 / 1000;
export function costoUsd(u: Uso): number {
  const p = PRECIOS[u.modelo ?? MODELO_MESA] ?? PRECIOS[MODELO_MESA];
  return (u.input * p.input + u.cacheEscritura * p.cacheEscritura + u.cacheLectura * p.cacheLectura + u.output * p.output) / 1e6 + u.busquedas * PRECIO_BUSQUEDA;
}

// Costo aproximado de una intervención de un especialista (para administrar el tope).
const COSTO_ESTIMADO_TURNO: Record<string, number> = { [MODELO_MESA]: 0.11, [MODELO_ECONOMICO]: 0.055 };
// Lo que se reserva para cerrar siempre con propuestas, votación y acta.
const RESERVA_CIERRE = 0.45;

// Finanzas, Datos y el Abogado del Diablo se sientan siempre (control de números y crítica).
export const ASIENTOS_FIJOS: AsientoId[] = ['finanzas', 'datos', 'diablo'];

const PLAN_DECISION = ['encuadre', 'analisis', 'debate', 'propuestas', 'votacion', 'veredicto'];
const PLAN_REVISION = ['encuadre', 'analisis', 'debate', 'evaluacion'];

// Tiempos: cada paso es una invocación con tope de 300 s en Vercel.
const DEJAR_HERRAMIENTAS_MS = 150_000; // pasado esto, cada integrante cierra sin más consultas
const CORTE_DURO_MS = 255_000; // aborta lo que siga escribiendo
const MAX_RONDAS_HERRAMIENTAS = 3;

// ─── Crear sesión ─────────────────────────────────────────────────────────

export async function crearSesion(
  admin: SupabaseClient,
  input: {
    tipo: TipoSesion;
    tema: string;
    asientos: AsientoId[];
    userId: string | null;
    decisionesRevisadas?: string[];
    modeloEspecialistas?: string;
    eleccionAuto?: boolean;
    topeUsd?: number;
  }
): Promise<{ id: string; token: string }> {
  // Ancla: la última semana cerrada (+ toda la historia), igual que el diagnóstico del Analista.
  const { data: ult } = await admin
    .from('periodos')
    .select('desde, hasta, label')
    .eq('tipo', 'semana')
    .order('desde', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!ult) throw new Error('Todavía no hay semanas cerradas para analizar.');
  const scope: ScopeAnalisis = { tipo: 'negocio', a: { desde: ult.desde, hasta: ult.hasta, label: ult.label } };
  const contexto = aligerarContexto(await construirAnalisisCompleto(admin, scope, new Date().toISOString()));

  const tema = input.tema.trim().replace(/\s+\n/g, '\n').slice(0, 2000);
  const titulo =
    input.tipo === 'semanal'
      ? `Revisión semanal · ${ult.label}`
      : input.tipo === 'revision'
        ? 'Revisión de resultados'
        : tema.replace(/\s+/g, ' ').slice(0, 90) + (tema.length > 90 ? '…' : '');
  const token = randomBytes(24).toString('hex');
  const { data, error } = await admin
    .from('mesa_sesiones')
    .insert({
      tipo: input.tipo,
      tema,
      titulo,
      asientos: input.asientos,
      plan: input.tipo === 'revision' ? PLAN_REVISION : PLAN_DECISION,
      run_token: token,
      contexto,
      decisiones_revisadas: input.decisionesRevisadas ?? null,
      created_by: input.userId,
      modelo_especialistas: input.modeloEspecialistas === MODELO_ECONOMICO ? MODELO_ECONOMICO : MODELO_MESA,
      eleccion_auto: input.eleccionAuto ?? true,
      tope_usd: Math.min(20, Math.max(0.5, input.topeUsd ?? 2)),
    })
    .select('id')
    .single();
  if (error || !data) throw new Error(error?.message || 'No se pudo crear la sesión');
  return { id: data.id, token };
}

// ─── Reclamar y ejecutar el paso actual ───────────────────────────────────

/** Toma el paso actual si nadie lo está corriendo (o si quien lo corría murió). */
export async function reclamarPaso(admin: SupabaseClient, sesionId: string): Promise<FilaSesion | null> {
  const vencido = new Date(Date.now() - 320_000).toISOString();
  const { data } = await admin
    .from('mesa_sesiones')
    .update({ corriendo: true, latido_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', sesionId)
    .eq('estado', 'en_curso')
    .or(`corriendo.eq.false,latido_at.lt.${vencido}`)
    .select('*')
    .maybeSingle();
  if (!data) return null;
  const s = data as FilaSesion;
  if (s.paso_idx >= s.plan.length) {
    await admin.from('mesa_sesiones').update({ corriendo: false, estado: 'terminada' }).eq('id', sesionId);
    return null;
  }
  return s;
}

/** Corre el paso reclamado y deja la sesión lista para el siguiente. Devuelve si quedan pasos. */
export async function ejecutarPasoReclamado(admin: SupabaseClient, s: FilaSesion): Promise<boolean> {
  const paso = s.plan[s.paso_idx];
  const t0 = Date.now();
  const latido = setInterval(() => {
    admin.from('mesa_sesiones').update({ latido_at: new Date().toISOString() }).eq('id', s.id).then(() => {});
  }, 15_000);
  try {
    const ctx = await prepararContexto(admin, s);
    const [tipoPaso, a, b] = paso.split(':');
    // Administración del tope: cuánto queda y si hace falta el modo austero.
    const restante = Number(s.tope_usd ?? 2) - ctx.gastado;
    const costoRonda = s.asientos.length * (COSTO_ESTIMADO_TURNO[s.modelo_especialistas] ?? 0.11);
    const sinPlata = restante < RESERVA_CIERRE;
    const austero = restante < RESERVA_CIERRE + costoRonda;
    switch (tipoPaso) {
      case 'encuadre':
        if (s.eleccion_auto) await elegirAsientos(ctx);
        await hablar(ctx, { asiento: 'presidente', fase: 'encuadre', instr: INSTR_ENCUADRE + (ctx.motivoEleccion ? `\n\nConvocaste a esta mesa por este motivo (contalo en una línea): ${ctx.motivoEleccion}` : ''), effort: 'medium', t0, maxRondas: 1 });
        break;
      case 'analisis':
      case 'debate':
      case 'replica': {
        if (sinPlata && tipoPaso !== 'replica') {
          await nota(ctx, `Se saltea ${tipoPaso === 'analisis' ? 'el análisis' : 'esta ronda de debate'} para no pasar el tope de US$ ${Number(s.tope_usd).toFixed(2)} de la sesión.`);
          break;
        }
        const instr = tipoPaso === 'analisis' ? INSTR_ANALISIS : tipoPaso === 'debate' ? INSTR_DEBATE : INSTR_REPLICA;
        const rondas = austero ? (tipoPaso === 'analisis' ? 1 : 0) : tipoPaso === 'analisis' ? 3 : 2;
        await rondaParalela(ctx, tipoPaso, instr + (austero ? `\n\n(Sé breve: la sesión está cerca de su tope de gasto.)` : ''), austero ? 'low' : 'medium', t0, rondas);
        break;
      }
      case 'respuesta':
        // Lo que Lucas pregunta siempre se responde; si se pasó del tope, en modo austero.
        await hablar(ctx, { asiento: a, fase: 'respuesta', instr: INSTR_RESPUESTA, effort: austero ? 'low' : 'medium', t0, dirigidoA: 'lucas', refId: b, maxRondas: austero ? 1 : 3 });
        break;
      case 'propuestas':
        await redactarPropuestas(ctx);
        break;
      case 'votacion':
        await votar(ctx);
        break;
      case 'veredicto':
        await hablar(ctx, { asiento: 'presidente', fase: 'veredicto', instr: INSTR_VEREDICTO, effort: 'medium', t0, maxRondas: 0 });
        break;
      case 'evaluacion':
        await evaluar(ctx);
        break;
      default:
        throw new Error(`Paso desconocido: ${paso}`);
    }
    const siguiente = s.paso_idx + 1;
    // Releer el plan: Lucas pudo haber agregado pasos mientras este corría.
    const { data: actual } = await admin.from('mesa_sesiones').select('plan, estado').eq('id', s.id).single();
    const plan: string[] = actual?.plan ?? s.plan;
    const quedan = siguiente < plan.length && actual?.estado === 'en_curso';
    await admin
      .from('mesa_sesiones')
      .update({
        paso_idx: siguiente,
        corriendo: false,
        estado: actual?.estado === 'en_curso' ? (quedan ? 'en_curso' : 'terminada') : actual?.estado,
        updated_at: new Date().toISOString(),
        ...(quedan ? {} : { visto: false }),
      })
      .eq('id', s.id);
    return quedan;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('mesa paso', paso, msg);
    await admin.from('mesa_sesiones').update({ corriendo: false, estado: 'error', error: `${paso}: ${msg}`.slice(0, 800) }).eq('id', s.id);
    return false;
  } finally {
    clearInterval(latido);
  }
}

// ─── Contexto compartido de un paso ───────────────────────────────────────

type Ctx = {
  admin: SupabaseClient;
  s: FilaSesion;
  anthropic: Anthropic;
  system: Anthropic.Beta.BetaTextBlockParam[];
  transcripcion: string;
  intervenciones: FilaIntervencion[];
  pasoIdx: number;
  gastado: number;
  motivoEleccion?: string;
};

async function prepararContexto(admin: SupabaseClient, s: FilaSesion): Promise<Ctx> {
  const [ficha, memoria, { data: decisiones }, { data: interv }] = await Promise.all([
    leerFicha(admin),
    leerMemoria(admin),
    admin
      .from('decisiones_laboratorio')
      .select('id, area, recomendacion, decision_tomada, fecha_decision, metrica, fecha_revision, impacto_estimado, resultado, estado, origen')
      .eq('origen', 'mesa')
      .order('created_at', { ascending: false })
      .limit(30),
    admin.from('mesa_intervenciones').select('*').eq('sesion_id', s.id).order('orden', { ascending: true }),
  ]);
  const memoriaTxt = memoria.map((n) => `- [${n.fecha}] ${n.texto}`).join('\n');
  const decTxt = (decisiones || [])
    .map(
      (d: any) =>
        `- [id ${d.id}] ${d.fecha_decision ?? ''} · ${d.area}: ${d.decision_tomada || d.recomendacion}` +
        (d.metrica ? ` · métrica: ${d.metrica}` : '') +
        (d.fecha_revision ? ` · revisar: ${d.fecha_revision}` : '') +
        (d.impacto_estimado != null ? ` · impacto estimado: $${Math.round(d.impacto_estimado)}/sem` : '') +
        (d.resultado ? ` · RESULTADO: ${d.resultado}` : ` · estado: ${d.estado}`)
    )
    .join('\n');
  const intervenciones = (interv || []) as FilaIntervencion[];
  return {
    admin,
    s,
    anthropic: new Anthropic(),
    system: [
      { type: 'text', text: MESA_BASE },
      {
        type: 'text',
        text: 'CONTEXTO (JSON — única fuente de números internos, no inventar nada fuera de esto o de las herramientas):\n' + JSON.stringify(s.contexto),
        cache_control: { type: 'ephemeral' },
      },
      {
        type: 'text',
        text: bloqueSesion({ hoy: hoyArgentina(), ficha, memoria: memoriaTxt, decisiones: decTxt }),
        cache_control: { type: 'ephemeral' },
      },
    ],
    transcripcion: armarTranscripcion(s, intervenciones),
    intervenciones,
    pasoIdx: s.paso_idx,
    gastado: intervenciones.reduce((t, i: any) => t + (i.uso ? costoUsd(i.uso) : 0), 0),
  };
}

const FASE_TITULO: Record<string, string> = {
  encuadre: 'APERTURA DE LA PRESIDENTA',
  analisis: 'RONDA 1 · ANÁLISIS',
  debate: 'RONDA 2 · DEBATE',
  replica: 'RONDA EXTRA (respuesta a Lucas)',
  lucas: 'INTERVIENE LUCAS',
  respuesta: 'RESPUESTA DIRECTA A LUCAS',
  propuestas: 'PROPUESTAS DE LA PRESIDENTA',
  voto: 'VOTACIÓN',
  veredicto: 'ACTA',
  evaluacion: 'EVALUACIÓN',
};

export function etiquetaAsiento(id: string): string {
  if (id === 'lucas') return 'LUCAS (dueño)';
  const a = ASIENTOS_POR_ID[id];
  return a ? `${a.nombre.toUpperCase()} (${a.rol})` : id;
}

function armarTranscripcion(s: FilaSesion, interv: FilaIntervencion[]): string {
  const partes: string[] = [`TEMA QUE TRAE LUCAS A LA MESA:\n${s.tema}`];
  let faseActual = '';
  for (const i of interv) {
    if (i.estado !== 'listo' || !i.contenido.trim()) continue;
    const clave = `${i.paso}:${i.fase}`;
    if (clave !== faseActual) {
      faseActual = clave;
      partes.push(`\n═══ ${FASE_TITULO[i.fase] ?? i.fase.toUpperCase()} ═══`);
    }
    const destino = i.dirigido_a ? ` → ${i.dirigido_a === 'mesa' ? 'a toda la mesa' : `a ${etiquetaAsiento(i.dirigido_a)}`}` : '';
    partes.push(`\n— ${etiquetaAsiento(i.asiento)}${destino}:\n${i.contenido.trim()}`);
  }
  return partes.join('\n');
}

function modeloDe(ctx: Ctx, asiento: string): string {
  return asiento === 'presidente' ? MODELO_MESA : ctx.s.modelo_especialistas || MODELO_MESA;
}

function persona(asiento: string): string {
  if (asiento === 'presidente') {
    return `Sos ${PRESIDENTE.nombre.toUpperCase()}, presidenta de la mesa: ex directora general de una cadena gastronómica. Imparcial, exigente, ordenada. No tomás partido por ningún área: buscás la mejor decisión para el beneficio de Royalty.`;
  }
  const a = ASIENTOS_POR_ID[asiento];
  return a && 'persona' in a ? a.persona : '';
}

// ─── Un integrante habla (streaming + herramientas) ──────────────────────

type HablarOpts = {
  asiento: string;
  fase: string;
  instr: string;
  effort: 'low' | 'medium' | 'high';
  t0: number;
  maxRondas?: number;
  dirigidoA?: string;
  refId?: string;
  orden?: number;
};

async function nuevaIntervencion(ctx: Ctx, o: { asiento: string; fase: string; dirigidoA?: string | null; orden: number }) {
  const { data, error } = await ctx.admin
    .from('mesa_intervenciones')
    .insert({ sesion_id: ctx.s.id, orden: o.orden, paso: ctx.pasoIdx, fase: o.fase, asiento: o.asiento, dirigido_a: o.dirigidoA ?? null, estado: 'escribiendo' })
    .select('id')
    .single();
  if (error || !data) throw new Error(error?.message || 'No se pudo crear la intervención');
  return data.id as string;
}

function ordenBase(ctx: Ctx): number {
  return ctx.pasoIdx * 100;
}

async function hablar(ctx: Ctx, o: HablarOpts): Promise<string> {
  const id = await nuevaIntervencion(ctx, { asiento: o.asiento, fase: o.fase, dirigidoA: o.dirigidoA, orden: o.orden ?? ordenBase(ctx) });
  const modelo = modeloDe(ctx, o.asiento);
  const uso: Uso = { input: 0, cacheEscritura: 0, cacheLectura: 0, output: 0, busquedas: 0, modelo };
  const herramientas: string[] = [];
  let texto = '';
  let ultimoGuardado = 0;
  const guardar = async (final = false, estado: 'escribiendo' | 'listo' | 'error' = 'escribiendo') => {
    ultimoGuardado = Date.now();
    await ctx.admin
      .from('mesa_intervenciones')
      .update({ contenido: texto, herramientas, estado, updated_at: new Date().toISOString(), ...(final ? { uso } : {}) })
      .eq('id', id);
  };

  const conWeb = o.asiento === 'mercado';
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    {
      role: 'user',
      content: [
        { type: 'text', text: `TRANSCRIPCIÓN DE LA MESA HASTA AHORA:\n\n${ctx.transcripcion}`, cache_control: { type: 'ephemeral' } },
        { type: 'text', text: `${persona(o.asiento)}\n\nTU TURNO AHORA:\n${o.instr}` },
      ],
    },
  ];
  const abort = new AbortController();
  const corte = setTimeout(() => abort.abort(), Math.max(10_000, CORTE_DURO_MS - (Date.now() - o.t0)));
  const maxRondas = o.maxRondas ?? MAX_RONDAS_HERRAMIENTAS;
  try {
    let rondas = 0;
    while (true) {
      rondas++;
      const sinHerramientas = rondas > maxRondas || Date.now() - o.t0 > DEJAR_HERRAMIENTAS_MS;
      const stream = ctx.anthropic.beta.messages.stream(
        {
          model: modelo,
          max_tokens: 16000,
          output_config: { effort: o.effort },
          system: ctx.system,
          messages,
          tools: conWeb ? TOOLS_MESA_CON_WEB : TOOLS_MESA,
          tool_choice: sinHerramientas ? { type: 'none' } : { type: 'auto' },
          betas: ['server-side-fallback-2026-06-01'],
          fallbacks: [{ model: FALLBACK[modelo] ?? MODELO_MESA_FALLBACK }],
        },
        { signal: abort.signal }
      );
      for await (const ev of stream) {
        if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
          texto += ev.delta.text;
          if (Date.now() - ultimoGuardado > 700) await guardar();
        } else if (ev.type === 'content_block_start' && ev.content_block.type === 'server_tool_use') {
          herramientas.push('web_search');
          await guardar();
        }
      }
      const fin = await stream.finalMessage();
      sumarUso(uso, fin.usage);
      if (fin.stop_reason === 'refusal') {
        texto += texto ? '\n\n_(No pudo completar la respuesta.)_' : '_(No pudo responder esto.)_';
        break;
      }
      if (fin.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: fin.content });
        continue;
      }
      if (fin.stop_reason !== 'tool_use' || sinHerramientas) break;
      messages.push({ role: 'assistant', content: fin.content });
      const usos = fin.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use');
      for (const u of usos) herramientas.push(u.name);
      // El texto previo a usar herramientas suele ser "voy a mirar…": se separa del final.
      if (texto.trim()) texto += '\n\n';
      await guardar();
      const resultados = await Promise.all(
        usos.map(async (u): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
          try {
            const r = await ejecutarHerramientaMesa(ctx.admin, u.name, u.input);
            return { type: 'tool_result', tool_use_id: u.id, content: JSON.stringify(r).slice(0, 60_000) };
          } catch (e) {
            return { type: 'tool_result', tool_use_id: u.id, content: e instanceof Error ? e.message : 'error', is_error: true };
          }
        })
      );
      messages.push({ role: 'user', content: resultados });
    }
    texto = limpiarTexto(texto);
    await guardar(true, texto ? 'listo' : 'error');
  } catch (e) {
    const cortado = abort.signal.aborted;
    const previo = limpiarTexto(texto);
    if (cortado) {
      texto = previo + '\n\n_(Se cortó por tiempo.)_';
      await guardar(true, previo.length > 40 ? 'listo' : 'error');
    } else {
      // Error de la API: no se mezcla el mensaje técnico con el debate; el paso se reintenta entero.
      texto = previo;
      await guardar(true, 'error');
      throw e;
    }
  } finally {
    clearTimeout(corte);
  }
  return texto;
}

// Saca los "voy a consultar…" sueltos que quedan antes de las herramientas.
function limpiarTexto(t: string): string {
  return t.replace(/\n{3,}/g, '\n\n').trim();
}

function sumarUso(u: Uso, usage: any) {
  if (!usage) return;
  u.input += usage.input_tokens || 0;
  u.output += usage.output_tokens || 0;
  u.cacheEscritura += usage.cache_creation_input_tokens || 0;
  u.cacheLectura += usage.cache_read_input_tokens || 0;
  u.busquedas += usage.server_tool_use?.web_search_requests || 0;
}

// Deja en caché el prefijo común (herramientas + system + transcripción) antes
// de que hablen todos a la vez: si no, cada llamado en paralelo pagaría la
// escritura del contexto completo (~30k tokens) por su cuenta.
async function precalentar(ctx: Ctx, modelo: string, conWeb = false) {
  try {
    await ctx.anthropic.beta.messages.create({
      model: modelo,
      max_tokens: 0,
      system: ctx.system,
      tools: conWeb ? TOOLS_MESA_CON_WEB : TOOLS_MESA,
      tool_choice: { type: 'auto' },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: `TRANSCRIPCIÓN DE LA MESA HASTA AHORA:\n\n${ctx.transcripcion}`, cache_control: { type: 'ephemeral' } },
            { type: 'text', text: '.' },
          ],
        },
      ],
    });
  } catch {
    /* si el precalentado no se acepta, cada llamado escribe su caché: solo cuesta más */
  }
}

async function rondaParalela(ctx: Ctx, fase: string, instr: string, effort: 'low' | 'medium' | 'high', t0: number, maxRondas: number) {
  const asientos = ctx.s.asientos;
  await precalentar(ctx, ctx.s.modelo_especialistas || MODELO_MESA);
  const res = await Promise.allSettled(
    asientos.map((a, i) =>
      hablar(ctx, { asiento: a, fase, instr, effort, t0, maxRondas, dirigidoA: fase === 'replica' ? 'lucas' : undefined, orden: ordenBase(ctx) + i + 1 })
    )
  );
  const fallas = res.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
  // Si falló más de un tercio de la mesa, la ronda no sirve: se marca error y se puede reintentar.
  if (fallas.length > Math.floor(asientos.length / 3)) throw fallas[0].reason;
  for (const f of fallas) console.error('mesa', fase, f.reason);
}

// ─── Propuestas (estructuradas) ───────────────────────────────────────────

const PropuestasSchema = z.object({
  propuestas: z
    .array(
      z.object({
        titulo: z.string().describe('Corto, en imperativo (máx. 10 palabras)'),
        accion: z.string().describe('Qué se hace exactamente, quién y desde cuándo'),
        porQue: z.string().describe('El argumento principal con el número clave'),
        impactoSemanal: z.number().nullable().describe('Beneficio neto estimado en pesos por semana; null si no se puede estimar'),
        calculo: z.string().describe('La cuenta corta que lo justifica, o qué falta para estimarlo'),
        inversion: z.string().describe('Qué cuesta implementarla (plata, tiempo, esfuerzo); "nada" si nada'),
        riesgo: z.string().describe('El riesgo principal y su tamaño'),
        esExperimento: z.boolean(),
        experimento: z
          .object({ semanas: z.number(), comparacion: z.string(), exito: z.string() })
          .nullable()
          .describe('Solo si esExperimento'),
        metrica: z.string().describe('El número del sistema que se mira para evaluarla'),
        revisarEnSemanas: z.number().describe('Entre 1 y 8'),
        area: z.string().describe('Carta, Precios, Marketing, Delivery, Costos, Clientes, Operación, Ventas…'),
        apoyos: z.array(z.string()).describe('ids de asiento que la defendieron'),
        objeciones: z.array(z.object({ asiento: z.string(), objecion: z.string() })),
      })
    )
    .describe('Entre 2 y 4 propuestas, ordenadas por impacto ajustado por riesgo'),
});

async function redactarPropuestas(ctx: Ctx) {
  const id = await nuevaIntervencion(ctx, { asiento: 'presidente', fase: 'propuestas', orden: ordenBase(ctx) });
  const ids = ctx.s.asientos.join(', ');
  const r = await parsear(ctx, PropuestasSchema, `${persona('presidente')}\n\n${INSTR_PROPUESTAS}\n\nLos ids de asiento válidos son: ${ids}.`, 'high');
  const version = (ctx.s.propuestas?.version ?? 0) + 1;
  const items: Propuesta[] = r.parsed.propuestas.slice(0, 4).map((p, i) => ({
    ...p,
    id: `v${version}p${i + 1}`,
    revisarEnSemanas: Math.min(8, Math.max(1, Math.round(p.revisarEnSemanas || 2))),
    apoyos: p.apoyos.filter((a) => ASIENTOS_POR_ID[a]),
    objeciones: p.objeciones.filter((o) => ASIENTOS_POR_ID[o.asiento]),
  }));
  const contenido = items
    .map(
      (p, i) =>
        `**${i + 1}. ${p.titulo}** (id ${p.id})\n${p.accion}\nPor qué: ${p.porQue}\nImpacto: ${p.impactoSemanal != null ? `$${Math.round(p.impactoSemanal).toLocaleString('es-AR')}/semana` : 'no estimable'} — ${p.calculo}\nRiesgo: ${p.riesgo}\nMétrica: ${p.metrica} · revisar en ${p.revisarEnSemanas} semana(s)` +
        (p.experimento ? `\nExperimento: ${p.experimento.semanas} semana(s), ${p.experimento.comparacion}. Funciona si: ${p.experimento.exito}` : '')
    )
    .join('\n\n');
  await Promise.all([
    ctx.admin.from('mesa_intervenciones').update({ contenido, datos: { version, propuestas: items }, estado: 'listo', uso: r.uso }).eq('id', id),
    ctx.admin.from('mesa_sesiones').update({ propuestas: { version, items } }).eq('id', ctx.s.id),
  ]);
  ctx.s.propuestas = { version, items };
}

// ─── Votación (estructurada, en paralelo) ─────────────────────────────────

const VotosSchema = z.object({
  votos: z.array(
    z.object({
      propuestaId: z.string(),
      voto: z.enum(['a_favor', 'con_condiciones', 'en_contra']),
      comentario: z.string().describe('Máx. 30 palabras'),
    })
  ),
});

async function votar(ctx: Ctx) {
  // Releer propuestas por si vienen de este mismo ciclo
  const { data } = await ctx.admin.from('mesa_sesiones').select('propuestas').eq('id', ctx.s.id).single();
  const prop = (data?.propuestas ?? ctx.s.propuestas) as FilaSesion['propuestas'];
  if (!prop?.items?.length) return;
  const validos = new Set(prop.items.map((p) => p.id));
  await precalentar(ctx, ctx.s.modelo_especialistas || MODELO_MESA);
  await Promise.all(
    ctx.s.asientos.map(async (a, i) => {
      const id = await nuevaIntervencion(ctx, { asiento: a, fase: 'voto', orden: ordenBase(ctx) + i + 1 });
      try {
        const r = await parsear(
          ctx,
          VotosSchema,
          `${persona(a)}\n\n${INSTR_VOTO}\n\nPropuestas a votar (ids: ${[...validos].join(', ')}): están en la transcripción, en "PROPUESTAS DE LA PRESIDENTA".`,
          'low',
          modeloDe(ctx, a)
        );
        const votos = r.parsed.votos.filter((v) => validos.has(v.propuestaId));
        const contenido = votos
          .map((v) => `${v.propuestaId}: ${v.voto === 'a_favor' ? 'A FAVOR' : v.voto === 'en_contra' ? 'EN CONTRA' : 'CON CONDICIONES'} — ${v.comentario}`)
          .join('\n');
        await ctx.admin.from('mesa_intervenciones').update({ contenido, datos: { version: prop.version, votos }, estado: 'listo', uso: r.uso }).eq('id', id);
      } catch (e) {
        await ctx.admin
          .from('mesa_intervenciones')
          .update({ contenido: `_(No pudo votar: ${e instanceof Error ? e.message : 'error'})_`, estado: 'error' })
          .eq('id', id);
      }
    })
  );
}

// ─── Evaluación de decisiones (sesión de revisión) ────────────────────────

const EvaluacionSchema = z.object({
  resumen: z.string(),
  evaluaciones: z.array(
    z.object({
      decisionId: z.string(),
      veredicto: z.enum(['funciono', 'no_funciono', 'no_concluyente', 'no_se_aplico']),
      resultado: z.string(),
      aprendizaje: z.string(),
      siguientePaso: z.enum(['mantener', 'ajustar', 'revertir', 'medir_mas']),
      siguientePasoDetalle: z.string(),
    })
  ),
});

const VEREDICTO_TXT: Record<string, string> = {
  funciono: '✅ Funcionó',
  no_funciono: '❌ No funcionó',
  no_concluyente: '❔ No concluyente',
  no_se_aplico: '⏸️ No se aplicó',
};
const SIGUIENTE_TXT: Record<string, string> = { mantener: 'Mantener', ajustar: 'Ajustar', revertir: 'Revertir', medir_mas: 'Medir más' };

async function evaluar(ctx: Ctx) {
  const id = await nuevaIntervencion(ctx, { asiento: 'presidente', fase: 'evaluacion', orden: ordenBase(ctx) });
  const ids = ctx.s.decisiones_revisadas ?? [];
  const r = await parsear(ctx, EvaluacionSchema, `${persona('presidente')}\n\n${INSTR_EVALUACION}\n\nIds de las decisiones a evaluar: ${ids.join(', ')}.`, 'high');
  const evals = r.parsed.evaluaciones.filter((e) => ids.includes(e.decisionId));
  const hoy = hoyArgentina();
  for (const e of evals) {
    await ctx.admin
      .from('decisiones_laboratorio')
      .update({
        resultado: `${VEREDICTO_TXT[e.veredicto]}. ${e.resultado} Siguiente paso: ${SIGUIENTE_TXT[e.siguientePaso]} — ${e.siguientePasoDetalle}`,
        fecha_resultado: hoy,
        estado: 'evaluada',
      })
      .eq('id', e.decisionId);
    await agregarNota(ctx.admin, `Aprendizaje de la mesa (${hoy}): ${e.aprendizaje}`, 'asesor');
  }
  const { data: decs } = await ctx.admin.from('decisiones_laboratorio').select('id, decision_tomada, recomendacion').in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']);
  const nombre = new Map((decs || []).map((d: any) => [d.id, d.decision_tomada || d.recomendacion]));
  const contenido =
    `${r.parsed.resumen}\n\n` +
    evals
      .map(
        (e) =>
          `**${VEREDICTO_TXT[e.veredicto]} · ${nombre.get(e.decisionId) ?? 'Decisión'}**\n${e.resultado}\n_Aprendizaje:_ ${e.aprendizaje}\n_Siguiente paso:_ ${SIGUIENTE_TXT[e.siguientePaso]} — ${e.siguientePasoDetalle}`
      )
      .join('\n\n');
  await ctx.admin.from('mesa_intervenciones').update({ contenido, datos: { evaluaciones: evals }, estado: 'listo', uso: r.uso }).eq('id', id);
}

// ─── Llamada estructurada (mismo prefijo de caché que el resto) ──────────

async function parsear<T extends z.ZodType>(
  ctx: Ctx,
  schema: T,
  instr: string,
  effort: 'low' | 'medium' | 'high',
  modelo: string = MODELO_MESA
): Promise<{ parsed: z.infer<T>; uso: Uso }> {
  const uso: Uso = { input: 0, cacheEscritura: 0, cacheLectura: 0, output: 0, busquedas: 0, modelo };
  const res = await ctx.anthropic.beta.messages.parse({
    model: modelo,
    max_tokens: 16000,
    output_config: { effort, format: betaZodOutputFormat(schema) },
    system: ctx.system,
    tools: TOOLS_MESA,
    tool_choice: { type: 'none' },
    messages: [
      {
        role: 'user',
        content: [
          { type: 'text', text: `TRANSCRIPCIÓN DE LA MESA HASTA AHORA:\n\n${ctx.transcripcion}`, cache_control: { type: 'ephemeral' } },
          { type: 'text', text: instr },
        ],
      },
    ],
  });
  sumarUso(uso, res.usage);
  if (res.stop_reason === 'refusal') throw new Error('El modelo no pudo responder');
  const parsed = res.parsed_output as z.infer<T> | null;
  if (!parsed) throw new Error('No devolvió el formato esperado');
  return { parsed, uso };
}

// ─── La presidenta elige quiénes se sientan ───────────────────────────────

const EleccionSchema = z.object({
  asientos: z.array(z.string()).describe('Entre 2 y 3 ids de asiento ADEMÁS de los fijos, los más relevantes para el tema'),
  motivo: z.string().describe('Una frase: por qué esta mesa para este tema'),
});

async function elegirAsientos(ctx: Ctx) {
  const candidatos = ctx.s.asientos.filter((a) => !ASIENTOS_FIJOS.includes(a as AsientoId));
  const fijos = ASIENTOS_FIJOS.filter((a) => ctx.s.asientos.includes(a));
  if (candidatos.length <= 3) return; // ya es una mesa chica
  try {
    const lista = candidatos
      .map((id) => {
        const a = ASIENTOS_POR_ID[id];
        return `- ${id}: ${a?.nombre} (${a?.rol}) — ${a && 'mira' in a ? a.mira : ''}`;
      })
      .join('\n');
    const r = await parsear(
      ctx,
      EleccionSchema,
      `${persona('presidente')}\n\nAntes de abrir, armás la mesa para ESTE tema. Ya están sentados siempre: ${fijos
        .map((f) => ASIENTOS_POR_ID[f]?.nombre)
        .join(', ')} (finanzas, evidencia y crítica). Elegí 2 o 3 más, solo los que de verdad aportan a este tema (cada voz de más cuesta y agrega ruido):\n${lista}`,
      'low'
    );
    const elegidos = r.parsed.asientos.filter((a) => candidatos.includes(a)).slice(0, 3);
    if (elegidos.length < 2) return;
    const orden = ctx.s.asientos.filter((a) => fijos.includes(a as AsientoId) || elegidos.includes(a));
    ctx.s.asientos = orden;
    ctx.motivoEleccion = r.parsed.motivo;
    await ctx.admin.from('mesa_sesiones').update({ asientos: orden }).eq('id', ctx.s.id);
    // El costo de elegir queda registrado como parte de la apertura
    await ctx.admin.from('mesa_intervenciones').insert({
      sesion_id: ctx.s.id,
      orden: ordenBase(ctx) - 1,
      paso: ctx.pasoIdx,
      fase: 'nota',
      asiento: 'presidente',
      contenido: `La presidenta armó la mesa: ${orden.map((a) => ASIENTOS_POR_ID[a]?.nombre.split(' ')[0]).join(', ')}. ${r.parsed.motivo}`,
      estado: 'listo',
      uso: r.uso,
    });
  } catch (e) {
    console.error('mesa elegir asientos', e); // si falla, sigue la mesa completa
  }
}

async function nota(ctx: Ctx, texto: string) {
  await ctx.admin.from('mesa_intervenciones').insert({ sesion_id: ctx.s.id, orden: ordenBase(ctx), paso: ctx.pasoIdx, fase: 'nota', asiento: 'presidente', contenido: texto, estado: 'listo' });
}

/**
 * Versión liviana del contexto para la mesa (~45% menos tokens): las series
 * quedan en las últimas 12 semanas, la carta sin el detalle de recetas (está en
 * la herramienta receta_producto) y sin productos inactivos. La serie semanal
 * principal (historia.semanas) queda completa.
 */
export function aligerarContexto(c: AnalisisCompleto): AnalisisCompleto {
  const x: any = JSON.parse(JSON.stringify(c));
  const ult = (arr: unknown, n: number) => (Array.isArray(arr) ? arr.slice(-n) : arr);
  if (x.periodoA) delete x.periodoA.afinidad;
  const h = x.historia;
  if (h) {
    h.decisiones = Array.isArray(h.decisiones) ? h.decisiones.slice(0, 8) : h.decisiones;
    h.publiPorSemana = ult(h.publiPorSemana, 12);
    if (h.recompra) {
      h.recompra.semanas = ult(h.recompra.semanas, 12);
      h.recompra.cohortes = ult(h.recompra.cohortes, 12);
    }
    if (h.delivery) h.delivery.semanas = ult(h.delivery.semanas, 12);
    if (h.entregaPago && typeof h.entregaPago === 'object') h.entregaPago.semanas = ult(h.entregaPago.semanas, 8);
  }
  if (x.catalogo?.productos) {
    x.catalogo.productos = x.catalogo.productos
      .filter((p: any) => p.activo || (p.ventasUltimasSemanas?.unidadesPorSemana ?? 0) > 0)
      .map(({ receta, ...p }: any) => ({ ...p, ingredientes: Array.isArray(receta) ? receta.length : 0 }));
    x.catalogo.nota = `${x.catalogo.nota ?? ''} Las recetas detalladas (ingredientes, cantidades y costo de cada uno) se consultan con la herramienta receta_producto.`.trim();
  }
  return x;
}

// ─── Disparar el siguiente paso ───────────────────────────────────────────

/** Llama al endpoint que corre el próximo paso (responde enseguida y trabaja en segundo plano). */
export async function dispararSiguiente(origen: string, sesionId: string, token: string): Promise<void> {
  try {
    await fetch(`${origen}/api/mesa/avanzar`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sesionId, token }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    console.error('mesa disparar', e);
  }
}

export { nombreCorto };
