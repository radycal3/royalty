// Precio de lista de los productos del sistema (`productos_precios`) alineado
// con lo que se cobra en la tienda. Las ventas del dashboard usan siempre el
// precio realmente cobrado en cada pedido; el precio de lista se usa para el
// margen de Productos, el análisis y la mesa. Por eso, cada vez que cambia un
// precio en el catálogo de la tienda, se registra el nuevo precio de lista.

import type { SupabaseClient } from '@supabase/supabase-js';

export type CambioPrecioLista = { productoId: string; nombre: string; antes: number | null; ahora: number };

function hoyAR(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
}

/** Precio que se cobra hoy en la tienda por cada producto del sistema vinculado (oferta si hay). */
export async function preciosTiendaPorProducto(admin: SupabaseClient): Promise<Map<string, number>> {
  const [{ data: prods }, { data: pres }, { data: items }] = await Promise.all([
    admin.from('tienda_productos').select('producto_id, precio, precio_oferta').eq('activo', true).not('producto_id', 'is', null),
    admin.from('tienda_presentaciones').select('producto_id_sistema, precio, precio_oferta').eq('activa', true).not('producto_id_sistema', 'is', null),
    admin.from('tienda_opcion_items').select('producto_id, precio').eq('activo', true).not('producto_id', 'is', null).gt('precio', 0),
  ]);
  const efectivo = (p: any) => Number(p.precio_oferta ?? p.precio);
  const res = new Map<string, number>();
  // Prioridad: producto de la tienda > presentación > extra de una opción
  for (const it of (items || []) as any[]) res.set(it.producto_id, Number(it.precio));
  for (const p of (pres || []) as any[]) res.set(p.producto_id_sistema, efectivo(p));
  for (const p of (prods || []) as any[]) res.set(p.producto_id, efectivo(p));
  return res;
}

/** Registra el precio de lista nuevo de los productos cuyo precio en la tienda cambió. */
export async function sincronizarPreciosLista(admin: SupabaseClient, fecha: string = hoyAR()): Promise<CambioPrecioLista[]> {
  const tienda = await preciosTiendaPorProducto(admin);
  if (!tienda.size) return [];
  const [{ data: precios }, { data: prods }] = await Promise.all([
    admin
      .from('productos_precios')
      .select('producto_id, precio, fecha_vigencia, created_at')
      .in('producto_id', Array.from(tienda.keys()))
      .lte('fecha_vigencia', fecha)
      .order('fecha_vigencia', { ascending: false })
      .order('created_at', { ascending: false }),
    admin.from('productos').select('id, nombre').in('id', Array.from(tienda.keys())),
  ]);
  const vigente = new Map<string, number>();
  for (const p of (precios || []) as any[]) if (!vigente.has(p.producto_id)) vigente.set(p.producto_id, Number(p.precio));
  const nombre = new Map(((prods || []) as any[]).map((p) => [p.id, p.nombre as string]));

  const cambios: CambioPrecioLista[] = [];
  for (const [productoId, ahora] of tienda) {
    const antes = vigente.get(productoId) ?? null;
    if (antes !== null && Math.abs(antes - ahora) < 0.5) continue;
    cambios.push({ productoId, nombre: nombre.get(productoId) || '', antes, ahora });
  }
  if (cambios.length) {
    const { error } = await admin
      .from('productos_precios')
      .insert(cambios.map((c) => ({ producto_id: c.productoId, precio: c.ahora, fecha_vigencia: fecha })));
    if (error) throw new Error(error.message);
  }
  return cambios;
}
