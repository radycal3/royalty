// Productos compuestos: un producto (ej. una promo) puede incluir otros
// productos (ej. 1 Duque + 1 Queen Doble). Su receta de ingredientes
// (`recetas`) se guarda entera = suma de las recetas de sus componentes +
// ajustes propios (`recetas_ajustes`, pueden ser negativos: ej. una sola
// bolsa por promo). Todo lo que lee `recetas` (importación, costos, stock,
// análisis) sigue funcionando igual.

import type { SupabaseClient } from '@supabase/supabase-js';

type Db = SupabaseClient | any;

const redondear = (n: number) => Math.round(n * 10000) / 10000;

export async function componentesDe(db: Db, productoId: string): Promise<{ id: string; componente_id: string; cantidad: number }[]> {
  const { data, error } = await db.from('recetas_componentes').select('id, componente_id, cantidad').eq('producto_id', productoId);
  if (error) throw new Error(error.message);
  return (data || []).map((c: any) => ({ id: c.id, componente_id: c.componente_id, cantidad: Number(c.cantidad) || 0 }));
}

/** Ingredientes que aportan los componentes del producto (sin los ajustes). */
export async function recetaDerivada(db: Db, productoId: string): Promise<Map<string, number>> {
  const comps = await componentesDe(db, productoId);
  const res = new Map<string, number>();
  if (!comps.length) return res;
  const { data, error } = await db
    .from('recetas')
    .select('producto_id, ingrediente_id, cantidad')
    .in('producto_id', comps.map((c) => c.componente_id));
  if (error) throw new Error(error.message);
  const mult = new Map(comps.map((c) => [c.componente_id, c.cantidad]));
  for (const r of (data || []) as any[]) {
    res.set(r.ingrediente_id, (res.get(r.ingrediente_id) || 0) + Number(r.cantidad) * (mult.get(r.producto_id) || 0));
  }
  return res;
}

/** true si `posibleHijo` ya contiene (directa o indirectamente) a `productoId`. */
export async function generaCiclo(db: Db, productoId: string, posibleHijo: string): Promise<boolean> {
  if (productoId === posibleHijo) return true;
  const { data } = await db.from('recetas_componentes').select('producto_id, componente_id');
  const hijos = new Map<string, string[]>();
  for (const c of (data || []) as any[]) hijos.set(c.producto_id, [...(hijos.get(c.producto_id) || []), c.componente_id]);
  const pila = [posibleHijo];
  const vistos = new Set<string>();
  while (pila.length) {
    const x = pila.pop()!;
    if (x === productoId) return true;
    if (vistos.has(x)) continue;
    vistos.add(x);
    pila.push(...(hijos.get(x) || []));
  }
  return false;
}

/**
 * Rehace la receta de un producto compuesto (componentes + ajustes) y la de
 * todos los productos que lo incluyen. Si el producto no tiene componentes,
 * su receta no se toca (es la que se carga a mano) pero igual se propagan
 * los cambios a los productos que lo incluyen.
 */
export async function recalcularCompuesto(db: Db, productoId: string, visitados: Set<string> = new Set()): Promise<void> {
  if (visitados.has(productoId)) return;
  visitados.add(productoId);

  const comps = await componentesDe(db, productoId);
  if (comps.length) {
    const [derivada, { data: ajs, error: eA }, { data: actuales, error: eR }] = await Promise.all([
      recetaDerivada(db, productoId),
      db.from('recetas_ajustes').select('ingrediente_id, cantidad').eq('producto_id', productoId),
      db.from('recetas').select('id, ingrediente_id').eq('producto_id', productoId),
    ]);
    if (eA) throw new Error(eA.message);
    if (eR) throw new Error(eR.message);
    const total = new Map(derivada);
    for (const a of (ajs || []) as any[]) total.set(a.ingrediente_id, (total.get(a.ingrediente_id) || 0) + Number(a.cantidad));

    const filas = Array.from(total.entries())
      .map(([ingrediente_id, q]) => ({ producto_id: productoId, ingrediente_id, cantidad: redondear(q) }))
      .filter((f) => f.cantidad > 0);
    // Upsert + borrar lo que sobra (sin dejar la receta vacía en el medio)
    if (filas.length) {
      const { error } = await db.from('recetas').upsert(filas, { onConflict: 'producto_id,ingrediente_id' });
      if (error) throw new Error(error.message);
    }
    const quedan = new Set(filas.map((f) => f.ingrediente_id));
    const sobran = ((actuales || []) as any[]).filter((r) => !quedan.has(r.ingrediente_id)).map((r) => r.id);
    if (sobran.length) {
      const { error } = await db.from('recetas').delete().in('id', sobran);
      if (error) throw new Error(error.message);
    }
  }

  const { data: padres } = await db.from('recetas_componentes').select('producto_id').eq('componente_id', productoId);
  for (const p of (padres || []) as any[]) await recalcularCompuesto(db, p.producto_id, visitados);
}

/** Fija la cantidad final de un ingrediente en un producto compuesto (guarda la diferencia como ajuste). */
export async function fijarIngredienteCompuesto(db: Db, productoId: string, ingredienteId: string, cantidadFinal: number): Promise<void> {
  const derivada = await recetaDerivada(db, productoId);
  const ajuste = redondear(cantidadFinal - (derivada.get(ingredienteId) || 0));
  if (Math.abs(ajuste) < 0.00005) {
    await db.from('recetas_ajustes').delete().eq('producto_id', productoId).eq('ingrediente_id', ingredienteId);
  } else {
    const { error } = await db
      .from('recetas_ajustes')
      .upsert({ producto_id: productoId, ingrediente_id: ingredienteId, cantidad: ajuste }, { onConflict: 'producto_id,ingrediente_id' });
    if (error) throw new Error(error.message);
  }
  await recalcularCompuesto(db, productoId);
}

/**
 * Agrega (o suma) un componente. Si es el primero, la receta actual del
 * producto se conserva tal cual: lo que no explican los componentes queda
 * como ajuste (así no cambia el costo de una promo que ya estaba cargada).
 */
export async function agregarComponente(db: Db, productoId: string, componenteId: string, cantidad: number): Promise<void> {
  if (!(cantidad > 0) || !Number.isInteger(cantidad)) throw new Error('La cantidad tiene que ser un número entero mayor a 0');
  if (await generaCiclo(db, productoId, componenteId)) throw new Error('Ese producto ya incluye a este: no se puede armar en círculo');

  const comps = await componentesDe(db, productoId);
  const primero = comps.length === 0;
  const { data: antes } = await db.from('recetas').select('ingrediente_id, cantidad').eq('producto_id', productoId);

  const existente = comps.find((c) => c.componente_id === componenteId);
  if (existente) {
    const { error } = await db.from('recetas_componentes').update({ cantidad: existente.cantidad + cantidad }).eq('id', existente.id);
    if (error) throw new Error(error.message);
  } else {
    const { error } = await db.from('recetas_componentes').insert({ producto_id: productoId, componente_id: componenteId, cantidad });
    if (error) throw new Error(error.message);
  }

  if (primero && (antes || []).length) {
    const derivada = await recetaDerivada(db, productoId);
    const actual = new Map<string, number>(((antes || []) as any[]).map((r) => [r.ingrediente_id, Number(r.cantidad)]));
    const ings = new Set([...actual.keys(), ...derivada.keys()]);
    const ajustes = Array.from(ings)
      .map((ing) => ({ producto_id: productoId, ingrediente_id: ing, cantidad: redondear((actual.get(ing) || 0) - (derivada.get(ing) || 0)) }))
      .filter((a) => Math.abs(a.cantidad) >= 0.00005);
    await db.from('recetas_ajustes').delete().eq('producto_id', productoId);
    if (ajustes.length) {
      const { error } = await db.from('recetas_ajustes').insert(ajustes);
      if (error) throw new Error(error.message);
    }
  }
  await recalcularCompuesto(db, productoId);
}

/** Saca un componente. Si era el último, la receta queda como está (pasa a ser de carga manual). */
export async function quitarComponente(db: Db, componenteRowId: string): Promise<void> {
  const { data: fila } = await db.from('recetas_componentes').select('producto_id').eq('id', componenteRowId).maybeSingle();
  if (!fila) return;
  const { error } = await db.from('recetas_componentes').delete().eq('id', componenteRowId);
  if (error) throw new Error(error.message);
  const quedan = await componentesDe(db, fila.producto_id);
  if (!quedan.length) {
    await db.from('recetas_ajustes').delete().eq('producto_id', fila.producto_id);
    // la receta actual queda congelada como receta manual; avisa a los padres
    const { data: padres } = await db.from('recetas_componentes').select('producto_id').eq('componente_id', fila.producto_id);
    for (const p of (padres || []) as any[]) await recalcularCompuesto(db, p.producto_id);
    return;
  }
  await recalcularCompuesto(db, fila.producto_id);
}
