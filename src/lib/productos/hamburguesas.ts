// Cuántas hamburguesas trae cada producto del sistema.
//
// - Producto con componentes (ej. una promo armada con 1 King + 1 Queen
//   Doble): se desglosa en sus componentes (recursivo).
// - Producto suelto de categoría "hamburguesa": 1 hamburguesa de ese tipo,
//   salvo que su nombre empiece con "PROMO" y no tenga componentes cargados:
//   ahí cuenta 2 hamburguesas sin tipo (todas las promos son de 2).
// - Cualquier otra cosa (papas, bebidas, extras): 0.

import type { SupabaseClient } from '@supabase/supabase-js';

export const PROMO_SIN_DESGLOSE = '__promo_sin_desglose__';
export const HAMBURGUESAS_POR_PROMO = 2;

export type DesgloseHamburguesas = {
  /** productoId → { tipo (id del producto hamburguesa o PROMO_SIN_DESGLOSE) → unidades } por unidad vendida */
  porProducto: Map<string, Map<string, number>>;
  /** productoId → total de hamburguesas por unidad vendida */
  totalPorProducto: Map<string, number>;
  nombres: Map<string, string>;
};

export function esPromo(nombre: string): boolean {
  return /^\s*promo\b/i.test(nombre);
}

export async function cargarDesgloseHamburguesas(supabase: SupabaseClient | any): Promise<DesgloseHamburguesas> {
  const [{ data: prods }, { data: comps }] = await Promise.all([
    supabase.from('productos').select('id, nombre, categoria'),
    supabase.from('recetas_componentes').select('producto_id, componente_id, cantidad'),
  ]);
  const info = new Map<string, { nombre: string; categoria: string }>();
  for (const p of (prods || []) as any[]) info.set(p.id, { nombre: p.nombre, categoria: p.categoria });
  const hijos = new Map<string, { id: string; cantidad: number }[]>();
  for (const c of (comps || []) as any[]) {
    const l = hijos.get(c.producto_id) || [];
    l.push({ id: c.componente_id, cantidad: Number(c.cantidad) || 0 });
    hijos.set(c.producto_id, l);
  }

  const memo = new Map<string, Map<string, number>>();
  const expandir = (id: string, camino: Set<string>): Map<string, number> => {
    const m = memo.get(id);
    if (m) return m;
    const res = new Map<string, number>();
    const hs = hijos.get(id);
    const p = info.get(id);
    if (hs && hs.length) {
      if (camino.has(id)) return res; // ciclo: no debería pasar (se valida al cargar)
      camino.add(id);
      for (const h of hs) {
        for (const [tipo, n] of expandir(h.id, camino)) res.set(tipo, (res.get(tipo) || 0) + n * h.cantidad);
      }
      camino.delete(id);
    } else if (p?.categoria === 'hamburguesa') {
      if (esPromo(p.nombre)) res.set(PROMO_SIN_DESGLOSE, HAMBURGUESAS_POR_PROMO);
      else res.set(id, 1);
    }
    memo.set(id, res);
    return res;
  };

  const porProducto = new Map<string, Map<string, number>>();
  const totalPorProducto = new Map<string, number>();
  const nombres = new Map<string, string>();
  for (const [id, p] of info) {
    nombres.set(id, p.nombre);
    const d = expandir(id, new Set());
    if (!d.size) continue;
    porProducto.set(id, d);
    totalPorProducto.set(id, Array.from(d.values()).reduce((a, n) => a + n, 0));
  }
  nombres.set(PROMO_SIN_DESGLOSE, 'Promos sin desglosar');
  return { porProducto, totalPorProducto, nombres };
}
