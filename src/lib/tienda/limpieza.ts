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
