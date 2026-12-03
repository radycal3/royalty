// Herramientas "de registro" de la mesa: la presidenta y los integrantes
// entregan sus propuestas, votos, elección de mesa y evaluaciones llamando a
// estas herramientas (con esquema), en vez de usar el formato estructurado de
// respuesta. Motivo: el formato estructurado cambia el prefijo del pedido y
// obliga a reescribir toda la caché (~50k tokens) en cada llamado; estas
// herramientas van SIEMPRE en la misma lista, así que el prefijo es idéntico y
// se lee de la caché. Nunca se "ejecutan": el motor toma su input.

import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';

export const EleccionSchema = z.object({
  asientos: z.array(z.string()).describe('Entre 2 y 3 ids de asiento ADEMÁS de los fijos, los más relevantes para el tema'),
  motivo: z.string().describe('Una frase: por qué esta mesa para este tema'),
});

export const PropuestasSchema = z.object({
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
        experimento: z.object({ semanas: z.number(), comparacion: z.string(), exito: z.string() }).nullable().describe('Solo si esExperimento; si no, null'),
        metrica: z.string().describe('El número del sistema que se mira para evaluarla'),
        revisarEnSemanas: z.number().describe('Entre 1 y 8'),
        area: z.string().describe('Carta, Precios, Marketing, Delivery, Costos, Clientes, Operación, Ventas…'),
        apoyos: z.array(z.string()).describe('ids de asiento que la defendieron'),
        objeciones: z.array(z.object({ asiento: z.string(), objecion: z.string() })),
      })
    )
    .describe('Entre 2 y 4 propuestas, ordenadas por impacto ajustado por riesgo'),
});

export const VotosSchema = z.object({
  votos: z.array(
    z.object({
      propuestaId: z.string(),
      voto: z.enum(['a_favor', 'con_condiciones', 'en_contra']),
      comentario: z.string().describe('Máx. 30 palabras'),
    })
  ),
});

export const EvaluacionSchema = z.object({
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

function esquema(s: z.ZodType): Anthropic.Beta.BetaTool['input_schema'] {
  const j = z.toJSONSchema(s) as Record<string, unknown>;
  delete j.$schema;
  return j as Anthropic.Beta.BetaTool['input_schema'];
}

const USO_INTERNO = 'USO INTERNO DE LA MESA: llamala solo cuando la instrucción de tu turno lo pida explícitamente.';

export const TOOLS_REGISTRO: Anthropic.Beta.BetaTool[] = [
  { name: 'elegir_mesa', description: `${USO_INTERNO} La presidenta elige quiénes se sientan.`, input_schema: esquema(EleccionSchema) },
  { name: 'registrar_propuestas', description: `${USO_INTERNO} La presidenta entrega las propuestas.`, input_schema: esquema(PropuestasSchema) },
  { name: 'registrar_votos', description: `${USO_INTERNO} Un integrante entrega su voto de cada propuesta.`, input_schema: esquema(VotosSchema) },
  { name: 'registrar_evaluacion', description: `${USO_INTERNO} La presidenta entrega la evaluación de decisiones.`, input_schema: esquema(EvaluacionSchema) },
];

export const NOMBRES_REGISTRO = new Set(TOOLS_REGISTRO.map((t) => t.name));
