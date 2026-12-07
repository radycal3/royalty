// Sueldos semanales automáticos (como la cena del equipo): cada semana
// operativa (viernes a jueves) se crea solo un gasto "sueldos" con la base
// guardada en Configuración (`sueldos_plantilla`): horas y valor hora de cada
// puesto + bono %. Monto = Σ horas × valor hora × (1 + bono/100).
//
// `sueldos_auto_hasta` guarda el último viernes procesado: si un gasto
// automático se borra a mano, no vuelve a aparecer.

import type { SupabaseClient } from '@supabase/supabase-js';
import { fechaOperativa } from '@/lib/tienda/calculo';

export type PuestoSueldo = { puesto: string; horas: number; valor_hora: number };
export type DetalleSueldos = { bono_pct: number; puestos: PuestoSueldo[] };

export const NOTA_SUELDOS = 'Sueldos de la semana · automático';

const BASE_DEFECTO: DetalleSueldos = {
  bono_pct: 20,
  puestos: [
    { puesto: 'Cocinero', horas: 18, valor_hora: 5000 },
    { puesto: 'Ayudante de cocina', horas: 19, valor_hora: 5000 },
    { puesto: 'Tomador de pedidos', horas: 18, valor_hora: 6000 },
  ],
};

export function normalizarDetalle(d: any): DetalleSueldos | null {
  if (!d || !Array.isArray(d.puestos)) return null;
  const puestos = d.puestos
    .map((p: any) => ({ puesto: String(p.puesto || '').trim().slice(0, 60), horas: Number(p.horas) || 0, valor_hora: Number(p.valor_hora) || 0 }))
    .filter((p: PuestoSueldo) => p.puesto && p.horas >= 0 && p.valor_hora >= 0);
  const bono = Number(d.bono_pct);
  return { bono_pct: Number.isFinite(bono) && bono >= 0 ? bono : 0, puestos };
}

export function sueldoPuesto(p: PuestoSueldo, bonoPct: number): number {
  return Math.round(p.horas * p.valor_hora * (1 + bonoPct / 100));
}

export function totalSueldos(d: DetalleSueldos): number {
  return d.puestos.reduce((a, p) => a + sueldoPuesto(p, d.bono_pct), 0);
}

export function notaSueldos(d: DetalleSueldos, auto = true): string {
  const partes = d.puestos.map((p) => `${p.puesto} ${String(p.horas).replace('.', ',')} h`).join(' · ');
  return `${auto ? NOTA_SUELDOS : 'Sueldos de la semana'}: ${partes}${d.bono_pct ? ` (+${d.bono_pct}%)` : ''}`.slice(0, 500);
}

export async function leerBaseSueldos(db: SupabaseClient | any): Promise<DetalleSueldos> {
  const { data } = await db.from('configuracion').select('valor').eq('clave', 'sueldos_plantilla').maybeSingle();
  try {
    return normalizarDetalle(JSON.parse(data?.valor || '')) || BASE_DEFECTO;
  } catch {
    return BASE_DEFECTO;
  }
}

export async function guardarBaseSueldos(db: SupabaseClient | any, d: DetalleSueldos): Promise<void> {
  const valor = JSON.stringify(d);
  const { data } = await db.from('configuracion').update({ valor }).eq('clave', 'sueldos_plantilla').select('id');
  if (!data?.length) {
    const { error } = await db
      .from('configuracion')
      .insert({ clave: 'sueldos_plantilla', valor, descripcion: 'Base de los sueldos semanales automáticos (horas, valor hora y bono %)' });
    if (error) throw new Error(error.message);
  }
}

function sumarDias(fecha: string, n: number): string {
  const d = new Date(fecha + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Viernes de la semana operativa (vie–jue) de una fecha. */
export function viernesDeSemana(fecha: string): string {
  const dia = new Date(fecha + 'T12:00:00Z').getUTCDay();
  return sumarDias(fecha, -((dia - 5 + 7) % 7));
}

/** Crea el gasto de sueldos de una semana con la base actual (si no hay sueldos cargados esa semana). */
export async function crearSueldosSemana(db: SupabaseClient | any, viernes: string, registradoPor: string | null = null): Promise<boolean> {
  const { data: ya } = await db
    .from('gastos_operativos')
    .select('id')
    .eq('categoria', 'sueldos')
    .gte('fecha', viernes)
    .lte('fecha', sumarDias(viernes, 6))
    .limit(1);
  if (ya?.length) return false;
  const base = await leerBaseSueldos(db);
  const monto = totalSueldos(base);
  if (!(monto > 0)) return false;
  const { error } = await db.from('gastos_operativos').insert({
    fecha: viernes,
    categoria: 'sueldos',
    tipo: 'fijo',
    monto,
    nota: notaSueldos(base),
    detalle: base,
    registrado_por: registradoPor,
  });
  if (error) throw new Error(error.message);
  return true;
}

/** Crea los sueldos de las semanas que falten hasta la actual (idempotente; nunca lanza). */
export async function asegurarSueldosSemanales(admin: SupabaseClient): Promise<number> {
  try {
    const { data } = await admin.from('configuracion').select('valor').eq('clave', 'sueldos_auto_hasta').maybeSingle();
    const hasta = data?.valor;
    if (!hasta) return 0; // sin la migración, no hace nada
    const actual = viernesDeSemana(fechaOperativa());
    if (hasta >= actual) return 0;
    // Reclamar el tramo antes de crear: si dos pantallas cargan a la vez, solo una lo hace
    const { data: tomado } = await admin
      .from('configuracion')
      .update({ valor: actual })
      .eq('clave', 'sueldos_auto_hasta')
      .eq('valor', hasta)
      .select('id');
    if (!tomado?.length) return 0;
    let creadas = 0;
    for (let v = sumarDias(hasta, 7); v <= actual; v = sumarDias(v, 7)) {
      if (await crearSueldosSemana(admin, v)) creadas++;
    }
    return creadas;
  } catch (e) {
    console.error('asegurarSueldosSemanales', e);
    return 0;
  }
}
