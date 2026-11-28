'use client';

import { ShoppingBag, Sparkles, Trash2 } from 'lucide-react';
import Sheet from './Sheet';
import { Stepper } from './ProductoSheet';
import { calcularLinea, calcularPromos, formatPesos, lineasParaPromos } from '@/lib/tienda/calculo';
import type { ItemCarrito, ProductoTienda, Promocion } from '@/lib/tienda/tipos';

export default function Carrito({
  abierto,
  onCerrar,
  items,
  productos,
  onCantidad,
  onQuitar,
  onEditar,
  onContinuar,
  minimo,
  puedePedir,
  promos = [],
}: {
  abierto: boolean;
  onCerrar: () => void;
  items: ItemCarrito[];
  productos: Map<string, ProductoTienda>;
  onCantidad: (key: string, cantidad: number) => void;
  onQuitar: (key: string) => void;
  onEditar: (item: ItemCarrito) => void;
  onContinuar: () => void;
  minimo: number;
  puedePedir: boolean;
  promos?: Promocion[];
}) {
  const lineas = items
    .map((it) => {
      const p = productos.get(it.producto_id);
      if (!p) return null;
      return { it, p, l: calcularLinea(p, it.selecciones, it.cantidad, { presentacionId: it.presentacion_id }) };
    })
    .filter(Boolean) as { it: ItemCarrito; p: ProductoTienda; l: ReturnType<typeof calcularLinea> }[];
  const subtotal = lineas.reduce((a, x) => a + (x.l.ok ? x.l.total : 0), 0);
  const hayErrores = lineas.some((x) => !x.l.ok);
  const falta = Math.max(0, minimo - subtotal);
  const promosAplicadas = calcularPromos(lineasParaPromos(items, productos), promos, null).aplicadas;
  const ahorro = promosAplicadas.reduce((a, x) => a + x.descuento, 0);

  return (
    <Sheet
      abierto={abierto}
      onCerrar={onCerrar}
      titulo="Tu pedido"
      pie={
        lineas.length > 0 ? (
          <div className="space-y-3">
            {falta > 0 && (
              <p className="rounded-xl bg-warning-bg px-4 py-2.5 text-sm text-warning">
                Te faltan <strong>{formatPesos(falta)}</strong> para el pedido mínimo de {formatPesos(minimo)}.
              </p>
            )}
            <div className="flex items-center justify-between text-[15px]">
              <span className="text-text-secondary">Subtotal</span>
              <span className="font-semibold tabular-nums text-text-primary">{formatPesos(subtotal)}</span>
            </div>
            {promosAplicadas.map((pr) => (
              <div key={pr.id} className="flex items-center justify-between text-sm">
                <span className="flex items-center gap-1.5 text-positive">
                  <Sparkles className="h-4 w-4" /> {pr.nombre}
                </span>
                <span className="font-semibold tabular-nums text-positive">−{formatPesos(pr.descuento)}</span>
              </div>
            ))}
            {ahorro > 0 && (
              <div className="flex items-center justify-between border-t border-border pt-2 text-[15px]">
                <span className="text-text-secondary">Con promos</span>
                <span className="font-semibold tabular-nums text-text-primary">{formatPesos(subtotal - ahorro)}</span>
              </div>
            )}
            <button
              type="button"
              disabled={!puedePedir || hayErrores || falta > 0}
              onClick={onContinuar}
              className="rb-oro flex h-12 w-full items-center justify-center rounded-full text-[15px] font-bold transition-all active:scale-[0.98] disabled:opacity-40"
            >
              {puedePedir ? 'Continuar' : 'La tienda está cerrada'}
            </button>
          </div>
        ) : undefined
      }
    >
      {lineas.length === 0 ? (
        <div className="flex flex-col items-center py-12 text-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full border border-gold/30 bg-gold/10 text-gold">
            <ShoppingBag className="h-6 w-6" />
          </span>
          <p className="mt-4 font-display text-2xl text-text-primary">Tu pedido está vacío</p>
          <p className="mt-1 text-sm text-text-muted">Elegí tus burgers y aparecen acá.</p>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {lineas.map(({ it, p, l }) => (
            <li key={it.key} className="flex gap-3 py-4">
              {p.imagen_url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={p.imagen_url} alt="" loading="lazy" decoding="async" className="h-16 w-16 shrink-0 rounded-xl object-cover ring-1 ring-gold/15" />
              )}
              <div className="min-w-0 flex-1">
                <button type="button" onClick={() => onEditar(it)} className="text-left">
                  <p className="text-[15px] font-semibold leading-snug text-text-primary">
                    {p.nombre}
                    {l.presentacion && <span className="font-normal text-text-secondary"> · {l.presentacion.nombre}</span>}
                  </p>
                  {l.opciones.length > 0 && (
                    <p className="mt-0.5 text-xs leading-snug text-text-muted">
                      {l.opciones.map((o) => (o.cantidad > 1 ? `${o.cantidad}× ${o.nombre}` : o.nombre)).join(' · ')}
                    </p>
                  )}
                  {it.nota && <p className="mt-0.5 text-xs italic text-text-muted">“{it.nota}”</p>}
                  {!l.ok && <p className="mt-1 text-xs font-semibold text-negative">{l.error} · tocá para corregir</p>}
                </button>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <Stepper chico valor={it.cantidad} min={1} max={50} onChange={(n) => onCantidad(it.key, n)} etiqueta={p.nombre} />
                  <div className="flex items-center gap-2">
                    <span className="text-[15px] font-semibold tabular-nums text-gold-light">{l.ok ? formatPesos(l.total) : '—'}</span>
                    <button
                      type="button"
                      onClick={() => onQuitar(it.key)}
                      aria-label={`Quitar ${p.nombre}`}
                      className="flex h-11 w-11 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-negative-bg hover:text-negative"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
