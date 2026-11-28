// Núcleo de Caja y pagos de la tienda propia (sin 'use server').
// Lo usan el centro de pedidos (cobrar / marcar pagado / devolver) y la
// pantalla de Caja. La autorización la hace el caller.
//
// CRITERIO DE COBRO (importante para que el arqueo cierre):
//   - Pedidos para retirar o de mostrador, y cualquier pago digital
//     (transferencia / MercadoPago): el cobro entra a la caja cuando el pedido
//     se marca pagado (o se "cobra" desde el panel). Un cobro por pedido.
//   - Pedidos con DELIVERY pagados en EFECTIVO: la plata la tiene el cadete.
//     No generan cobro al marcarse pagados. Entran a la caja de dos formas:
//       a) por viaje: "Recibí el efectivo" en el centro de pedidos crea UN
//          movimiento 'ingreso' en efectivo (pedidos_ref = esos pedidos);
//       b) por la rendición de la noche, que guarda SOLO el saldo restante
//          (rendido = cobrado − ya entregado por viaje − pago; puede ser
//          negativo = el local le pagó al cadete).
//     Así no se cuenta dos veces la misma plata y el efectivo esperado
//     coincide con lo que realmente hay en el cajón.
//   - Pagos de MercadoPago confirmados por el webhook (pagado = true sin pasar
//     por el panel) se incorporan a la caja abierta al abrir la pantalla de
//     Caja o el tablero (sincronizarCobros), sin duplicar.

import type { SupabaseClient } from '@supabase/supabase-js';
import { fechaOperativa } from './calculo';

export type MedioCaja = 'efectivo' | 'transferencia' | 'mercadopago' | 'otro';
export type TipoMovimiento = 'cobro' | 'ingreso' | 'egreso' | 'retiro' | 'propina' | 'devolucion';

export const MEDIOS_CAJA: MedioCaja[] = ['efectivo', 'transferencia', 'mercadopago', 'otro'];
export const MEDIO_LABEL: Record<MedioCaja, string> = {
  efectivo: 'Efectivo',
  transferencia: 'Transferencia',
  mercadopago: 'MercadoPago',
  otro: 'Otro',
};
export const TIPO_LABEL: Record<TipoMovimiento, string> = {
  cobro: 'Cobro',
  ingreso: 'Ingreso',
  egreso: 'Gasto',
  retiro: 'Retiro',
  propina: 'Propina',
  devolucion: 'Devolución',
};

export type MovimientoCaja = {
  id: string;
  turno_id: string | null;
  tipo: TipoMovimiento;
  medio: MedioCaja;
  monto: number;
  motivo: string | null;
  pedido_id: string | null;
  created_at: string;
};

export type RendicionCaja = { equipo_id: string; nombre: string; fecha: string; rendido: number; efectivo_cobrado: number; pago_cadete: number };

export type ResumenCaja = {
  saldoInicial: number;
  porMedio: Record<MedioCaja, { cobros: number; ingresos: number; egresos: number; retiros: number; propinas: number; devoluciones: number; neto: number }>;
  rendiciones: number;
  efectivoEsperado: number;
  totalCobros: number;
  totalPropinas: number;
};

/** Signo de cada tipo en la caja. */
const SIGNO: Record<TipoMovimiento, 1 | -1> = { cobro: 1, ingreso: 1, propina: 1, egreso: -1, retiro: -1, devolucion: -1 };

export function calcularResumen(saldoInicial: number, movs: Pick<MovimientoCaja, 'tipo' | 'medio' | 'monto'>[], rendiciones = 0): ResumenCaja {
  const vacio = () => ({ cobros: 0, ingresos: 0, egresos: 0, retiros: 0, propinas: 0, devoluciones: 0, neto: 0 });
  const porMedio = { efectivo: vacio(), transferencia: vacio(), mercadopago: vacio(), otro: vacio() } as ResumenCaja['porMedio'];
  const clave: Record<TipoMovimiento, keyof ReturnType<typeof vacio>> = {
    cobro: 'cobros',
    ingreso: 'ingresos',
    egreso: 'egresos',
    retiro: 'retiros',
    propina: 'propinas',
    devolucion: 'devoluciones',
  };
  for (const m of movs) {
    const b = porMedio[m.medio] ?? porMedio.otro;
    const monto = Number(m.monto) || 0;
    b[clave[m.tipo]] += monto;
    b.neto += SIGNO[m.tipo] * monto;
  }
  // Efectivo esperado = inicial + cobros + ingresos + propinas + rendiciones
  //                     − gastos − retiros − devoluciones (todo en efectivo)
  const efectivoEsperado = saldoInicial + porMedio.efectivo.neto + rendiciones;
  return {
    saldoInicial,
    porMedio,
    rendiciones,
    efectivoEsperado,
    totalCobros: MEDIOS_CAJA.reduce((a, k) => a + porMedio[k].cobros - porMedio[k].devoluciones, 0),
    totalPropinas: MEDIOS_CAJA.reduce((a, k) => a + porMedio[k].propinas, 0),
  };
}

export async function turnoAbierto(admin: SupabaseClient): Promise<{ id: string; abierto_at: string; saldo_inicial: number } | null> {
  const { data } = await admin.from('caja_turnos').select('id, abierto_at, saldo_inicial').is('cerrado_at', null).maybeSingle();
  return data ? { id: data.id, abierto_at: data.abierto_at, saldo_inicial: Number(data.saldo_inicial) } : null;
}

/** El efectivo de un delivery lo trae el cadete en su rendición, no entra como cobro. */
export function cobraElCadete(p: { tipo_entrega: string; medio_pago: string }) {
  return p.tipo_entrega === 'delivery' && p.medio_pago === 'efectivo';
}

type Res = { ok: true; omitido?: string } | { ok: false; mensaje: string };

/** Registra el cobro de un pedido (idempotente: uno por pedido). */
export async function registrarCobro(admin: SupabaseClient, pedidoId: string, usuarioId: string | null, medio?: MedioCaja): Promise<Res> {
  const { data: p } = await admin.from('tienda_pedidos').select('id, numero, total, medio_pago, tipo_entrega, estado').eq('id', pedidoId).single();
  if (!p) return { ok: false, mensaje: 'Pedido no encontrado' };
  if (p.estado === 'cancelado') return { ok: false, mensaje: 'El pedido está cancelado' };
  const medioFinal: MedioCaja = medio ?? (p.medio_pago as MedioCaja);
  if (!medio && cobraElCadete(p)) return { ok: true, omitido: 'cadete' };
  const turno = await turnoAbierto(admin);
  const { error } = await admin.from('caja_movimientos').insert({
    turno_id: turno?.id ?? null,
    tipo: 'cobro',
    medio: medioFinal,
    monto: Number(p.total),
    motivo: `Pedido #${p.numero}`,
    pedido_id: p.id,
    registrado_por: usuarioId,
  });
  if (error && error.code !== '23505') return { ok: false, mensaje: error.message };
  return { ok: true };
}

/** Quita el cobro de un pedido (si su caja sigue abierta o no tenía caja). */
export async function quitarCobro(admin: SupabaseClient, pedidoId: string): Promise<Res> {
  const { data: m } = await admin.from('caja_movimientos').select('id, turno_id').eq('pedido_id', pedidoId).eq('tipo', 'cobro').maybeSingle();
  if (!m) return { ok: true };
  if (m.turno_id) {
    const { data: t } = await admin.from('caja_turnos').select('cerrado_at').eq('id', m.turno_id).single();
    if (t?.cerrado_at) return { ok: false, mensaje: 'Ese cobro ya quedó en una caja cerrada. Si hay que devolver la plata, cancelá el pedido y registrá la devolución.' };
  }
  const { error } = await admin.from('caja_movimientos').delete().eq('id', m.id);
  if (error) return { ok: false, mensaje: error.message };
  return { ok: true };
}

/** Devolución de un pedido cobrado (por el mismo medio y monto del cobro). */
export async function registrarDevolucion(admin: SupabaseClient, pedidoId: string, usuarioId: string | null): Promise<Res> {
  const { data: cobro } = await admin.from('caja_movimientos').select('medio, monto').eq('pedido_id', pedidoId).eq('tipo', 'cobro').maybeSingle();
  const { data: p } = await admin.from('tienda_pedidos').select('numero, total, medio_pago, pagado').eq('id', pedidoId).single();
  if (!p) return { ok: false, mensaje: 'Pedido no encontrado' };
  if (!cobro && !p.pagado) return { ok: false, mensaje: 'El pedido no figura cobrado' };
  const turno = await turnoAbierto(admin);
  const { error } = await admin.from('caja_movimientos').insert({
    turno_id: turno?.id ?? null,
    tipo: 'devolucion',
    medio: (cobro?.medio ?? p.medio_pago) as MedioCaja,
    monto: Number(cobro?.monto ?? p.total),
    motivo: `Devolución del pedido #${p.numero}`,
    pedido_id: pedidoId,
    registrado_por: usuarioId,
  });
  if (error && error.code !== '23505') return { ok: false, mensaje: error.message };
  return { ok: true };
}

/**
 * Trae a la caja abierta los pedidos pagados que todavía no tienen cobro
 * (típicamente MercadoPago confirmado por webhook). Solo pedidos de la noche
 * en que se abrió la caja en adelante.
 */
export async function sincronizarCobros(admin: SupabaseClient): Promise<void> {
  const turno = await turnoAbierto(admin);
  if (!turno) return;
  const desde = fechaOperativa(new Date(turno.abierto_at));
  const { data: pagados } = await admin
    .from('tienda_pedidos')
    .select('id, numero, total, medio_pago, tipo_entrega')
    .eq('pagado', true)
    .neq('estado', 'cancelado')
    .gte('fecha_operativa', desde);
  const candidatos = (pagados || []).filter((p: any) => !cobraElCadete(p));
  if (!candidatos.length) return;
  const { data: ya } = await admin
    .from('caja_movimientos')
    .select('pedido_id')
    .eq('tipo', 'cobro')
    .in('pedido_id', candidatos.map((p: any) => p.id));
  const tienen = new Set((ya || []).map((m: any) => m.pedido_id));
  const faltan = candidatos.filter((p: any) => !tienen.has(p.id));
  for (const p of faltan) {
    await admin.from('caja_movimientos').insert({
      turno_id: turno.id,
      tipo: 'cobro',
      medio: p.medio_pago,
      monto: Number(p.total),
      motivo: `Pedido #${p.numero} (automático)`,
      pedido_id: p.id,
      registrado_por: null,
    }); // un 23505 (carrera) es inofensivo
  }
}
