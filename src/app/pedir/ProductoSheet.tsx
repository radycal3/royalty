'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Info, Minus, Plus } from 'lucide-react';
import Sheet from './Sheet';
import { avisoStock, calcularLinea, describirCondiciones, descuentoPct, etiquetaPromo, formatPesos, precioBase, precioDesde, productoAgotado, promosDeProducto } from '@/lib/tienda/calculo';
import type { Opcion, ProductoTienda, Promocion, Seleccion } from '@/lib/tienda/tipos';

function Stepper({
  valor,
  onChange,
  min = 0,
  max = 10,
  chico = false,
  etiqueta,
}: {
  valor: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  chico?: boolean;
  etiqueta: string;
}) {
  const b = chico ? 'h-8 w-8' : 'h-11 w-11';
  return (
    <div className="flex items-center gap-1 rounded-full border border-gold/35 bg-black/30 p-0.5">
      <button
        type="button"
        aria-label={`Quitar ${etiqueta}`}
        disabled={valor <= min}
        onClick={() => onChange(valor - 1)}
        className={`${b} flex items-center justify-center rounded-full text-gold-light transition-all hover:bg-gold/15 active:scale-90 disabled:opacity-30`}
      >
        <Minus className="h-4 w-4" />
      </button>
      <span className={`${chico ? 'w-5 text-sm' : 'w-7 text-base'} text-center font-semibold tabular-nums text-text-primary`} aria-live="polite">
        {valor}
      </span>
      <button
        type="button"
        aria-label={`Agregar ${etiqueta}`}
        disabled={valor >= max}
        onClick={() => onChange(valor + 1)}
        className={`${b} flex items-center justify-center rounded-full text-gold-light transition-all hover:bg-gold/15 active:scale-90 disabled:opacity-30`}
      >
        <Plus className="h-4 w-4" />
      </button>
    </div>
  );
}

export { Stepper };

function reglaTexto(o: Opcion): string {
  if (o.max_sel === 1) return o.min_sel >= 1 ? 'Elegí 1' : 'Opcional · hasta 1';
  if (o.min_sel > 0 && o.max_sel != null) return o.min_sel === o.max_sel ? `Elegí ${o.min_sel}` : `Elegí de ${o.min_sel} a ${o.max_sel}`;
  if (o.min_sel > 0) return `Elegí al menos ${o.min_sel}`;
  if (o.max_sel != null) return `Opcional · hasta ${o.max_sel}`;
  return 'Opcional';
}

export default function ProductoSheet({
  producto,
  onCerrar,
  onAgregar,
  puedePedir,
  inicial,
  umbralStock = 5,
  promos = [],
}: {
  producto: ProductoTienda | null;
  onCerrar: () => void;
  onAgregar: (p: ProductoTienda, selecciones: Seleccion[], cantidad: number, nota: string, presentacionId: string | null) => void;
  puedePedir: boolean;
  inicial?: { selecciones: Seleccion[]; cantidad: number; nota?: string; presentacion_id?: string };
  umbralStock?: number;
  promos?: Promocion[];
}) {
  const [sel, setSel] = useState<Record<string, number>>({});
  const [presentacionId, setPresentacionId] = useState<string | null>(null);
  const [foto, setFoto] = useState(0);
  const [cantidad, setCantidad] = useState(1);
  const [nota, setNota] = useState('');
  const [intento, setIntento] = useState(false);

  useEffect(() => {
    if (!producto) return;
    const m: Record<string, number> = {};
    for (const s of inicial?.selecciones || []) m[s.item_id] = s.cantidad;
    setSel(m);
    setCantidad(inicial?.cantidad || 1);
    setNota(inicial?.nota || '');
    setIntento(false);
    setFoto(0);
    // Presentación: la del ítem que se edita, o la única disponible
    const disponibles = (producto.presentaciones || []).filter((x) => !x.sin_stock);
    setPresentacionId(inicial?.presentacion_id ?? (disponibles.length === 1 ? disponibles[0].id : null));
  }, [producto, inicial]);

  const selecciones: Seleccion[] = useMemo(
    () => Object.entries(sel).filter(([, c]) => c > 0).map(([item_id, c]) => ({ item_id, cantidad: c })),
    [sel]
  );
  const linea = useMemo(
    () => (producto ? calcularLinea(producto, selecciones, cantidad, { presentacionId }) : null),
    [producto, selecciones, cantidad, presentacionId]
  );

  if (!producto) return null;

  const contar = (o: Opcion) => o.items.reduce((a, it) => a + (sel[it.id] || 0), 0);

  function tocar(o: Opcion, itemId: string) {
    setSel((prev) => {
      const n = { ...prev };
      if (o.max_sel === 1) {
        const ya = !!n[itemId];
        for (const it of o.items) delete n[it.id];
        // tocar la opción elegida la desmarca solo si no es obligatoria
        if (!ya || o.min_sel >= 1) n[itemId] = 1;
        return n;
      }
      if (n[itemId]) delete n[itemId];
      else {
        const total = o.items.reduce((a, it) => a + (n[it.id] || 0), 0);
        if (o.max_sel != null && total >= o.max_sel) return prev;
        n[itemId] = 1;
      }
      return n;
    });
  }

  function setCant(o: Opcion, itemId: string, c: number) {
    setSel((prev) => {
      const otros = o.items.reduce((a, it) => a + (it.id === itemId ? 0 : prev[it.id] || 0), 0);
      const tope = o.max_sel != null ? Math.max(0, o.max_sel - otros) : 10;
      const v = Math.max(0, Math.min(c, tope, 10));
      const n = { ...prev };
      if (v === 0) delete n[itemId];
      else n[itemId] = v;
      return n;
    });
  }

  const presentaciones = producto.presentaciones || [];
  const presElegida = presentaciones.find((x) => x.id === presentacionId) || null;
  const desde = precioDesde(producto);
  const base = presElegida ? precioBase(presElegida) : desde.precio;
  const pct = presElegida ? descuentoPct(presElegida) : presentaciones.length ? null : descuentoPct(producto);
  const original = presElegida ? presElegida.precio : producto.precio;
  const agotado = productoAgotado(producto);
  const error = linea && !linea.ok ? linea.error : null;
  const fotos = [producto.imagen_url, ...(producto.imagenes || [])].filter((x): x is string => !!x);
  const condiciones = describirCondiciones(producto);
  const aviso = avisoStock(presElegida ? presElegida.stock : producto.stock, umbralStock);
  const badges = promosDeProducto(producto, promos).map(etiquetaPromo);

  return (
    <Sheet
      abierto={!!producto}
      onCerrar={onCerrar}
      sinPadding
      pie={
        <div className="flex items-center gap-3">
          <Stepper valor={cantidad} onChange={(n) => setCantidad(Math.max(1, Math.min(50, n)))} min={1} max={50} etiqueta="unidad" />
          <button
            type="button"
            disabled={!puedePedir || agotado}
            onClick={() => {
              setIntento(true);
              if (linea?.ok) onAgregar(producto, selecciones, cantidad, nota.trim(), presentacionId);
            }}
            className="rb-oro flex h-12 flex-1 items-center justify-between gap-3 rounded-full px-5 text-[15px] font-bold transition-all active:scale-[0.97] disabled:opacity-40"
          >
            <span>{agotado ? 'Sin stock' : !puedePedir ? 'Cerrado' : inicial ? 'Actualizar' : 'Agregar'}</span>
            <span className="tabular-nums">{formatPesos(linea?.ok ? linea.total : base * cantidad)}</span>
          </button>
        </div>
      }
    >
      {fotos.length > 0 ? (
        <div className="relative aspect-[4/3] w-full overflow-hidden bg-surface-sunken sm:aspect-[16/10]">
          <div
            className="flex h-full w-full snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            onScroll={(e) => {
              const el = e.currentTarget;
              setFoto(Math.round(el.scrollLeft / Math.max(1, el.clientWidth)));
            }}
          >
            {fotos.map((src, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={src + i} src={src} alt={i === 0 ? producto.nombre : `${producto.nombre} — foto ${i + 1}`} decoding="async" className="h-full w-full shrink-0 snap-center object-cover" />
            ))}
          </div>
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-b from-transparent via-surface/60 to-surface" aria-hidden />
          <div className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-gradient-to-b from-black/50 to-transparent" aria-hidden />
          {fotos.length > 1 && (
            <div className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center gap-1.5" aria-hidden>
              {fotos.map((_, i) => (
                <span key={i} className={`h-1.5 rounded-full transition-all ${i === foto ? 'w-5 bg-gold' : 'w-1.5 bg-white/45'}`} />
              ))}
            </div>
          )}
          <button
            onClick={onCerrar}
            aria-label="Cerrar"
            className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-black/55 text-white backdrop-blur-md"
          >
            ✕
          </button>
        </div>
      ) : (
        <div className="flex justify-end px-4 pt-4">
          <button onClick={onCerrar} aria-label="Cerrar" className="flex h-11 w-11 items-center justify-center rounded-full text-text-muted hover:bg-white/5">
            ✕
          </button>
        </div>
      )}

      <div className={`relative px-5 pb-5 ${fotos.length > 0 ? '-mt-10 pt-0' : 'pt-4'}`}>
        {(producto.etiqueta || badges.length > 0) && (
          <div className="mb-2 flex flex-wrap gap-1.5">
            {producto.etiqueta && (
              <span className="inline-block rounded-full border border-gold/40 bg-gold/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider text-gold-light">{producto.etiqueta}</span>
            )}
            {badges.map((b) => (
              <span key={b} className="rb-oro inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wider">
                {b}
              </span>
            ))}
          </div>
        )}
        <h2 className="font-display text-[32px] leading-[1.05] text-text-primary [text-shadow:0_2px_18px_rgb(0_0_0/0.6)]">{producto.nombre}</h2>
        <div className="mt-2 flex items-baseline gap-2">
          {!presElegida && desde.desde && <span className="text-sm text-text-muted">Desde</span>}
          <span className="font-display text-[26px] leading-none tabular-nums text-gold-light">{formatPesos(base)}</span>
          {pct && (
            <>
              <span className="text-sm text-text-muted line-through tabular-nums">{formatPesos(original)}</span>
              <span className="rounded-full bg-positive-bg px-2 py-0.5 text-xs font-bold text-positive">{pct}% OFF</span>
            </>
          )}
        </div>
        {aviso && <p className="mt-2 text-sm font-semibold text-warning">{aviso}</p>}
        {producto.descripcion && <p className="mt-3 whitespace-pre-line text-[15px] leading-relaxed text-text-secondary">{producto.descripcion}</p>}
        {condiciones && (
          <p className="mt-3 flex items-start gap-2 rounded-xl bg-surface-alt px-3 py-2 text-[13px] text-text-secondary">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-gold" /> <span>Este producto es {condiciones}.</span>
          </p>
        )}

        {presentaciones.length > 0 && (
          <fieldset className="mt-6">
            <legend className="mb-2 flex w-full items-center justify-between gap-2">
              <span>
                <span className="block text-[15px] font-semibold text-text-primary">Elegí el tamaño</span>
                <span className={`text-xs ${intento && !presElegida ? 'font-semibold text-negative' : 'text-text-muted'}`}>Elegí 1</span>
              </span>
              <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${presElegida ? 'bg-positive-bg text-positive' : 'border border-gold/40 bg-gold/10 text-gold-light'}`}>
                {presElegida ? 'Listo' : 'Obligatorio'}
              </span>
            </legend>
            <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border" role="radiogroup">
              {presentaciones.map((pr) => {
                const elegida = pr.id === presentacionId;
                const b = precioBase(pr);
                const avisoPr = avisoStock(pr.stock, umbralStock);
                return (
                  <button
                    key={pr.id}
                    type="button"
                    role="radio"
                    aria-checked={elegida}
                    disabled={pr.sin_stock}
                    onClick={() => setPresentacionId(pr.id)}
                    className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${elegida ? 'bg-gold/[0.08]' : 'hover:bg-surface-alt'} disabled:opacity-45`}
                  >
                    <span className="flex items-center gap-3">
                      <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${elegida ? 'rb-oro border-transparent' : 'border-border-strong'}`}>
                        {elegida && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                      </span>
                      <span>
                        <span className={`block text-[15px] text-text-primary ${pr.sin_stock ? 'line-through' : ''}`}>{pr.nombre}</span>
                        {(pr.sin_stock || avisoPr) && <span className="text-xs text-warning">{pr.sin_stock ? 'Sin stock' : avisoPr}</span>}
                      </span>
                    </span>
                    <span className="shrink-0 text-right text-sm tabular-nums">
                      <span className="font-semibold text-text-primary">{formatPesos(b)}</span>
                      {b < pr.precio && <span className="ml-1.5 text-xs text-text-muted line-through">{formatPesos(pr.precio)}</span>}
                    </span>
                  </button>
                );
              })}
            </div>
          </fieldset>
        )}

        {producto.opciones.map((o) => {
          const n = contar(o);
          const falta = intento && n < o.min_sel;
          return (
            <fieldset key={o.id} className="mt-6">
              <legend className="mb-2 flex w-full items-center justify-between gap-2">
                <span>
                  <span className="block text-[15px] font-semibold text-text-primary">{o.nombre}</span>
                  <span className={`text-xs ${falta ? 'font-semibold text-negative' : 'text-text-muted'}`}>{reglaTexto(o)}</span>
                </span>
                {o.min_sel > 0 && (
                  <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${n >= o.min_sel ? 'bg-positive-bg text-positive' : 'border border-gold/40 bg-gold/10 text-gold-light'}`}>
                    {n >= o.min_sel ? 'Listo' : 'Obligatorio'}
                  </span>
                )}
              </legend>
              <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border">
                {o.items.map((it) => {
                  const c = sel[it.id] || 0;
                  const radio = o.max_sel === 1;
                  const lleno = o.max_sel != null && n >= o.max_sel && !c;
                  if (o.permite_cantidad) {
                    return (
                      <div key={it.id} className={`flex items-center justify-between gap-3 px-4 py-3 ${it.sin_stock ? 'opacity-45' : ''}`}>
                        <div className="min-w-0">
                          <p className="text-[15px] text-text-primary">{it.nombre}</p>
                          <p className="text-xs text-text-muted">{it.sin_stock ? 'Sin stock' : it.precio > 0 ? `+ ${formatPesos(it.precio)}` : 'Sin cargo'}</p>
                        </div>
                        <Stepper chico valor={c} onChange={(v) => !it.sin_stock && setCant(o, it.id, v)} max={it.sin_stock || lleno ? c : 10} etiqueta={it.nombre} />
                      </div>
                    );
                  }
                  return (
                    <button
                      key={it.id}
                      type="button"
                      role={radio ? 'radio' : 'checkbox'}
                      aria-checked={c > 0}
                      disabled={it.sin_stock || lleno}
                      onClick={() => tocar(o, it.id)}
                      className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors ${c ? 'bg-gold/[0.08]' : 'hover:bg-surface-alt'} disabled:opacity-45`}
                    >
                      <span className="flex items-center gap-3">
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center border-2 transition-colors ${radio ? 'rounded-full' : 'rounded-lg'} ${
                            c ? 'rb-oro border-transparent' : 'border-border-strong'
                          }`}
                        >
                          {c > 0 && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                        </span>
                        <span className="text-[15px] text-text-primary">{it.nombre}</span>
                      </span>
                      <span className="shrink-0 text-sm text-text-muted tabular-nums">
                        {it.sin_stock ? 'Sin stock' : it.precio > 0 ? `+ ${formatPesos(it.precio)}` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          );
        })}

        <label className="mt-6 block">
          <span className="text-[15px] font-semibold text-text-primary">¿Algún comentario?</span>
          <textarea
            value={nota}
            onChange={(e) => setNota(e.target.value.slice(0, 200))}
            rows={2}
            placeholder="Ej: sin cebolla, la carne bien cocida"
            className="mt-2 w-full resize-none rounded-2xl border border-border bg-surface-alt px-4 py-3 text-[15px] text-text-primary placeholder:text-text-muted focus:border-gold focus:bg-surface focus:outline-none"
          />
        </label>

        {intento && error && (
          <p role="alert" className="mt-4 rounded-xl bg-negative-bg px-4 py-3 text-sm font-medium text-negative">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}
