// Borra los pedidos de la tienda de pruebas que ya vencieron (expira_at).
// Solo toca filas con es_prueba = true Y expira_at vencido: los pedidos reales
// nunca tienen expira_at (lo garantiza un CHECK en la base).
// Se llama desde el panel (cada pocos segundos), la tienda y el seguimiento;
// como mucho una vez cada 20 s por instancia del servidor.

import type { SupabaseClient } from '@supabase/supabase-js';

let ultima = 0;

export async function limpiarPruebasVencidas(admin: SupabaseClient): Promise<number> {
  if (Date.now() - ultima < 20_000) return 0;
  ultima = Date.now();
  try {
    const { data } = await admin
      .from('tienda_pedidos')
      .select('id, importacion_id')
      .eq('es_prueba', true)
      .not('expira_at', 'is', null)
      .lt('expira_at', new Date().toISOString())
      .limit(200);
    const ids = (data || []).map((p) => p.id);
    if (!ids.length) return 0;
    await admin.from('caja_movimientos').delete().in('pedido_id', ids);
    await admin.from('caja_movimientos').delete().overlaps('pedidos_ref', ids);
    const imps = (data || []).map((p) => p.importacion_id).filter(Boolean) as string[];
    if (imps.length) await admin.from('importaciones').delete().in('id', imps);
    await admin.from('tienda_pedidos').delete().in('id', ids).eq('es_prueba', true).not('expira_at', 'is', null);
    return ids.length;
  } catch {
    return 0;
  }
}

// ─── Pedidos nuevos sin aceptar ──────────────────────────────────────────────
// Un pedido que sigue en "nuevo" 24 h después de hecho se cancela solo, con
// motivo visible (queda en la columna Cancelados, no se borra). Se llama desde
// el panel, el layout de admin y el seguimiento; como mucho una vez por minuto.

export const MOTIVO_AUTO_CANCELADO = 'Cancelado automático: no se aceptó en 24 h';
let ultimaAuto = 0;

export async function cancelarNuevosVencidos(admin: SupabaseClient): Promise<number> {
  if (Date.now() - ultimaAuto < 60_000) return 0;
  ultimaAuto = Date.now();
  try {
    const limite = new Date(Date.now() - 24 * 3600_000).toISOString();
    const { data } = await admin.from('tienda_pedidos').select('id, pagado').eq('estado', 'nuevo').lt('created_at', limite).limit(100);
    if (!data?.length) return 0;
    // import dinámico: pedidos-core es pesado y así se evita un ciclo de imports
    const { cambiarEstadoPedido } = await import('./pedidos-core');
    let n = 0;
    for (const p of data) {
      const motivo = p.pagado ? `${MOTIVO_AUTO_CANCELADO} · ESTABA PAGADO: hay que devolver la plata` : MOTIVO_AUTO_CANCELADO;
      const r = await cambiarEstadoPedido(admin, p.id, 'cancelado', { motivo, detalle: `${motivo} · sistema` });
      if (r.ok) n++;
    }
    return n;
  } catch {
    return 0;
  }
}

// ─── Cierre de la noche ──────────────────────────────────────────────────────
// A las 2 am, los pedidos aceptados que nadie cerró (en preparación, listos o en
// camino) se dan por entregados: si algo salió mal, el tomador ya los canceló.
// Los "nuevos" sin aceptar no entran: siguen la regla de las 24 h.
// Lo dispara el cron de Vercel y, por las dudas, también el panel.

/** Últimas 2 am (hora argentina) que ya pasaron. */
export function ultimoCierre(ahora = Date.now()): Date {
  const H = 3600_000;
  return new Date(Math.floor((ahora - 5 * H) / (24 * H)) * 24 * H + 5 * H); // 2 am AR = 5 am UTC
}

/** 2 am del día siguiente a una noche: después de eso, la hora de entrega no es real. */
export function cierreDeNoche(fechaOperativa: string): number {
  return new Date(`${fechaOperativa}T05:00:00Z`).getTime() + 24 * 3600_000;
}

export const DETALLE_AUTO_ENTREGADO = 'Entregado automático: quedó abierto hasta las 2 am';
let ultimaEntrega = 0;

export async function entregarPendientes(admin: SupabaseClient, forzar = false): Promise<number> {
  if (!forzar && Date.now() - ultimaEntrega < 60_000) return 0;
  ultimaEntrega = Date.now();
  try {
    const { data } = await admin
      .from('tienda_pedidos')
      .select('id')
      .in('estado', ['preparando', 'listo', 'en_camino'])
      .eq('es_prueba', false)
      .lt('created_at', ultimoCierre().toISOString())
      .order('created_at')
      .limit(100);
    if (!data?.length) return 0;
    const { cambiarEstadoPedido } = await import('./pedidos-core');
    let n = 0;
    for (const p of data) {
      const r = await cambiarEstadoPedido(admin, p.id, 'entregado', { detalle: DETALLE_AUTO_ENTREGADO, automatico: true });
      if (r.ok) n++;
    }
    return n;
  } catch {
    return 0;
  }
}
