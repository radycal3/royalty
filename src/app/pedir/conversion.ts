// Ayudas de conversión de la tienda (solo datos reales del catálogo y ventas).

import { productoAgotado } from '@/lib/tienda/calculo';
import type { CategoriaTienda, ItemCarrito, ProductoTienda } from '@/lib/tienda/tipos';

export type Tamano = 'Simple' | 'Doble' | 'Triple';

export function tamanoDe(p: ProductoTienda): Tamano {
  if (/\btriple\b/i.test(p.nombre)) return 'Triple';
  if (/\bdoble\b/i.test(p.nombre)) return 'Doble';
  return 'Simple';
}

const base = (n: string) =>
  n
    .toLowerCase()
    .replace(/\b(doble|triple)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/** Misma burger en Simple / Doble / Triple (productos separados en la carta). */
export function familiaDe(p: ProductoTienda, todos: ProductoTienda[]): ProductoTienda[] {
  if (/^promo/i.test(p.nombre)) return [p];
  const b = base(p.nombre);
  const f = todos.filter((x) => !/^promo/i.test(x.nombre) && base(x.nombre) === b);
  if (f.length < 2) return [p];
  const orden: Record<Tamano, number> = { Simple: 0, Doble: 1, Triple: 2 };
  return f.sort((a, z) => orden[tamanoDe(a)] - orden[tamanoDe(z)]);
}

/** Se puede sumar con un toque (sin tamaños ni opciones obligatorias). */
export function esRapido(p: ProductoTienda): boolean {
  return !productoAgotado(p) && p.presentaciones.length === 0 && p.opciones.every((o) => o.min_sel === 0);
}

/** Acompañamientos para sugerir en el carrito: lo que no es burger y no está en el pedido. */
export function sugerencias(categorias: CategoriaTienda[], items: ItemCarrito[], vendidas: Record<string, number>, max = 4): ProductoTienda[] {
  const enCarrito = new Set(items.map((i) => i.producto_id));
  const cats = categorias.filter((c) => /complement|bebida|papa|postre|acompa|extra|nugget/i.test(c.nombre));
  return cats
    .flatMap((c) => c.productos)
    .filter((p) => esRapido(p) && !enCarrito.has(p.id))
    .sort((a, b) => (vendidas[b.id] || 0) - (vendidas[a.id] || 0) || a.precio - b.precio)
    .slice(0, max);
}

/** Nombre corto para avisos ("BACON ROYAL Doble + Papas" → "BACON ROYAL Doble"). */
export const nombreCorto = (n: string) => n.split(':')[0].split('+')[0].trim();
