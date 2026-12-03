// Reunión automática de la mesa al cerrar una semana. Si hay decisiones de la
// mesa cuya fecha de revisión llegó, la misma sesión las evalúa (paso
// "evaluacion" antes de las propuestas): el círculo se cierra solo.

import { headers } from 'next/headers';
import { after } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { hoyArgentina } from '@/lib/laboratorio/conocimiento';
import { ASIENTOS_DEFECTO } from './asientos';
import { crearSesion, dispararSiguiente } from './motor';
import { INSTR_SEMANAL_TEMA } from './prompts';

/** Llamar desde una server action que cerró semana(s). No bloquea ni falla. */
export async function programarMesaSemanal(userId: string | null): Promise<void> {
  try {
    const h = await headers();
    const host = h.get('x-forwarded-host') || h.get('host') || 'www.royaltyburgers.club';
    const proto = h.get('x-forwarded-proto') || (host.startsWith('localhost') ? 'http' : 'https');
    const origen = `${proto}://${host}`;
    after(async () => {
      try {
        await reunir(origen, userId);
      } catch (e) {
        console.error('mesa semanal', e);
      }
    });
  } catch (e) {
    console.error('mesa semanal (programar)', e);
  }
}

async function reunir(origen: string, userId: string | null) {
  const admin = createAdminClient();
  const { data: cfg } = await admin.from('configuracion').select('valor').eq('clave', 'mesa_auto_semanal').maybeSingle();
  if (cfg?.valor === 'false') return;
  if (!process.env.ANTHROPIC_API_KEY) return;

  const { data: ult } = await admin.from('periodos').select('label').eq('tipo', 'semana').order('desde', { ascending: false }).limit(1).maybeSingle();
  if (!ult) return;
  // Una sola reunión por semana cerrada
  const { data: ya } = await admin.from('mesa_sesiones').select('id').eq('tipo', 'semanal').ilike('titulo', `%${ult.label}%`).limit(1);
  if (ya?.length) return;

  const { data: vencidas } = await admin
    .from('decisiones_laboratorio')
    .select('id, area, decision_tomada, recomendacion, metrica, fecha_decision, impacto_estimado')
    .eq('origen', 'mesa')
    .eq('estado', 'decidida')
    .lte('fecha_revision', hoyArgentina());
  const revisar = (vencidas || []) as any[];
  let tema = INSTR_SEMANAL_TEMA(ult.label);
  if (revisar.length) {
    tema +=
      '\n\nADEMÁS, llegó la fecha de revisar estas decisiones de la mesa (evalúen con antes_y_despues desde la fecha de cada una y su métrica):\n' +
      revisar
        .map(
          (d) =>
            `- [id ${d.id}] Decidido el ${d.fecha_decision ?? '?'} · ${d.area}: ${d.decision_tomada || d.recomendacion}. Métrica: ${d.metrica ?? 'sin definir'}.` +
            (d.impacto_estimado != null ? ` Impacto estimado: $${Math.round(Number(d.impacto_estimado))}/semana.` : '')
        )
        .join('\n');
  }
  const { data: cfgs } = await admin.from('configuracion').select('clave, valor').in('clave', ['mesa_tope_usd', 'mesa_modelo_especialistas']);
  const m = new Map((cfgs || []).map((c: any) => [c.clave, c.valor]));
  const { id, token } = await crearSesion(admin, {
    tipo: 'semanal',
    tema,
    asientos: ASIENTOS_DEFECTO,
    userId,
    decisionesRevisadas: revisar.map((d) => d.id),
    modeloEspecialistas: m.get('mesa_modelo_especialistas') || undefined,
    eleccionAuto: true,
    topeUsd: parseFloat(m.get('mesa_tope_usd') ?? '2') || 2,
  });
  if (revisar.length) {
    await admin
      .from('mesa_sesiones')
      .update({ plan: ['encuadre', 'analisis', 'debate', 'evaluacion', 'propuestas', 'votacion', 'veredicto'] })
      .eq('id', id);
  }
  await dispararSiguiente(origen, id, token);
}
