'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Instagram, MapPin, Megaphone, ShoppingBag, X } from 'lucide-react';
import { CrownMark } from '@/components/layout/Brand';
import ProductoSheet from './ProductoSheet';
import Carrito from './Carrito';
import Checkout from './Checkout';
import { desactivarMedicion, medir } from './tracking';
import {
  avisoStock,
  calcularLinea,
  calcularPromos,
  claveItem,
  describirCondiciones,
  describirHorario,
  enPausa,
  estaAbierta,
  etiquetaPromo,
  formatPesos,
  lineasParaPromos,
  linkWhatsApp,
  precioDesde,
  productoAgotado,
  promosDeProducto,
} from '@/lib/tienda/calculo';
import type { CategoriaTienda, ItemCarrito, ProductoTienda, Promocion, Seleccion, TiendaConfig, Zona } from '@/lib/tienda/tipos';

const CLAVE_CARRITO = 'rb_carrito_v1';

function TarjetaProducto({ p, onAbrir, promos, umbral }: { p: ProductoTienda; onAbrir: () => void; promos: Promocion[]; umbral: number }) {
  const d = precioDesde(p);
  const pct = d.precio < d.original ? Math.round((1 - d.precio / d.original) * 100) : null;
  const agotado = productoAgotado(p);
  const badges = promosDeProducto(p, promos).map(etiquetaPromo);
  const stockTotal = p.presentaciones.length ? null : p.stock;
  const aviso = agotado ? null : avisoStock(stockTotal, umbral);
  const condiciones = describirCondiciones(p);
  return (
    <button
      type="button"
      onClick={onAbrir}
      className={`group flex w-full gap-4 rounded-3xl border border-border bg-surface p-3 text-left shadow-[var(--shadow-card)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[var(--shadow-card-hover)] active:scale-[0.99] ${
        agotado ? 'opacity-60' : ''
      }`}
    >
      <div className="flex min-w-0 flex-1 flex-col py-1 pl-1">
        {(p.etiqueta || badges.length > 0) && (
          <div className="mb-1 flex flex-wrap gap-1">
            {p.etiqueta && (
              <span className="w-fit rounded-full bg-gold-bg px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-gold-dark">{p.etiqueta}</span>
            )}
            {badges.map((b) => (
              <span key={b} className="w-fit rounded-full bg-ink px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-gold-light">
                {b}
              </span>
            ))}
          </div>
        )}
        <h3 className="text-[15px] font-semibold leading-snug text-text-primary">{p.nombre}</h3>
        {p.descripcion && <p className="mt-1 line-clamp-2 text-[13px] leading-snug text-text-muted">{p.descripcion}</p>}
        {condiciones && <p className="mt-1 text-[11px] font-medium text-text-muted">Solo {condiciones.replace(/^solo /, '')}</p>}
        <div className="mt-auto flex flex-wrap items-baseline gap-x-2 pt-2">
          {d.desde && <span className="text-xs text-text-muted">Desde</span>}
          <span className="text-base font-semibold tabular-nums text-text-primary">{formatPesos(d.precio)}</span>
          {pct && (
            <>
              <span className="text-xs text-text-muted line-through tabular-nums">{formatPesos(d.original)}</span>
              <span className="text-xs font-bold text-positive">{pct}% OFF</span>
            </>
          )}
          {agotado && <span className="text-xs font-semibold text-negative">Sin stock</span>}
          {aviso && <span className="text-xs font-semibold text-warning">{aviso}</span>}
        </div>
      </div>
      <div className="relative h-28 w-28 shrink-0 overflow-hidden rounded-2xl bg-surface-sunken sm:h-32 sm:w-32">
        {p.imagen_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={p.imagen_url} alt={p.nombre} loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105" />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <CrownMark className="h-10 w-10 opacity-40" />
          </div>
        )}
        {!agotado && (
          <span className="absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-ink text-lg leading-none text-gold-light shadow-lg">+</span>
        )}
      </div>
    </button>
  );
}

/** Agrupa los productos de una categoría por "grupo" (los sin grupo van al final como "Otros"). */
function agrupar(productos: ProductoTienda[]): { grupo: string | null; productos: ProductoTienda[] }[] {
  if (!productos.some((p) => p.grupo)) return [{ grupo: null, productos }];
  const orden: string[] = [];
  const m = new Map<string, ProductoTienda[]>();
  const otros: ProductoTienda[] = [];
  for (const p of productos) {
    if (!p.grupo) {
      otros.push(p);
      continue;
    }
    if (!m.has(p.grupo)) {
      m.set(p.grupo, []);
      orden.push(p.grupo);
    }
    m.get(p.grupo)!.push(p);
  }
  const out = orden.map((g) => ({ grupo: g as string | null, productos: m.get(g)! }));
  if (otros.length) out.push({ grupo: 'Otros', productos: otros });
  return out;
}

export default function Tienda({
  config,
  zonas,
  categorias,
  mostrador,
  prueba = null,
  promos = [],
}: {
  config: TiendaConfig;
  zonas: Zona[];
  categorias: CategoriaTienda[];
  mostrador: boolean;
  /** Token del modo prueba (día ficticio) o null */
  prueba?: string | null;
  promos?: Promocion[];
}) {
  const productos = useMemo(() => new Map(categorias.flatMap((c) => c.productos).map((p) => [p.id, p])), [categorias]);
  const [items, setItems] = useState<ItemCarrito[]>([]);
  const [cargado, setCargado] = useState(false);
  const [abierta, setAbierta] = useState(true);
  const [anuncioVisible, setAnuncioVisible] = useState(config.anuncio_activo);
  const [productoAbierto, setProductoAbierto] = useState<ProductoTienda | null>(null);
  const [editando, setEditando] = useState<ItemCarrito | null>(null);
  const [carritoAbierto, setCarritoAbierto] = useState(false);
  const [checkoutAbierto, setCheckoutAbierto] = useState(false);
  const [catActiva, setCatActiva] = useState(categorias[0]?.id);
  const [aviso, setAviso] = useState<string | null>(null);
  const chipsRef = useRef<HTMLDivElement>(null);

  // Carrito persistido (se descartan productos que ya no existen)
  useEffect(() => {
    try {
      const guardado = JSON.parse(localStorage.getItem(CLAVE_CARRITO) || '[]') as ItemCarrito[];
      if (Array.isArray(guardado)) {
        setItems(
          guardado.filter((it) => {
            const p = it && productos.get(it.producto_id);
            if (!p) return false;
            // carritos viejos sin presentación de un producto que ahora la exige
            if (p.presentaciones.length > 0) return !!it.presentacion_id && p.presentaciones.some((x) => x.id === it.presentacion_id);
            return true;
          })
        );
      }
    } catch {
      /* carrito corrupto: se empieza de cero */
    }
    setCargado(true);
  }, [productos]);

  useEffect(() => {
    if (!cargado) return;
    try {
      localStorage.setItem(CLAVE_CARRITO, JSON.stringify(items));
    } catch {
      /* sin almacenamiento disponible */
    }
  }, [items, cargado]);

  // Medición del embudo (no en modo mostrador)
  useEffect(() => {
    if (mostrador || prueba) desactivarMedicion();
    else medir('visita');
  }, [mostrador, prueba]);

  useEffect(() => {
    if (productoAbierto && !editando) {
      medir('ver_producto', { producto_id: productoAbierto.id, nombre: productoAbierto.nombre, valor: precioDesde(productoAbierto).precio });
    }
  }, [productoAbierto, editando]);

  useEffect(() => {
    if (checkoutAbierto) medir('checkout', { valor: total });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkoutAbierto]);

  // Abierto/cerrado se recalcula cada minuto en el navegador
  useEffect(() => {
    const calc = () => setAbierta(estaAbierta(config));
    calc();
    const t = setInterval(calc, 60000);
    return () => clearInterval(t);
  }, [config]);

  const puedePedir = mostrador || !!prueba || (!enPausa(config) && (abierta || config.aceptar_fuera_horario));

  // Scroll-spy de categorías
  useEffect(() => {
    const obs = new IntersectionObserver(
      (entries) => {
        const visible = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (visible) setCatActiva(visible.target.id.replace('cat-', ''));
      },
      { rootMargin: '-120px 0px -60% 0px' }
    );
    for (const c of categorias) {
      const el = document.getElementById(`cat-${c.id}`);
      if (el) obs.observe(el);
    }
    return () => obs.disconnect();
  }, [categorias]);

  useEffect(() => {
    chipsRef.current?.querySelector(`[data-cat="${catActiva}"]`)?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [catActiva]);

  const lineas = items.map((it) => {
    const p = productos.get(it.producto_id);
    return p ? calcularLinea(p, it.selecciones, it.cantidad, { presentacionId: it.presentacion_id }) : null;
  });
  const descuentoPromos = useMemo(() => calcularPromos(lineasParaPromos(items, productos), promos, null).total, [items, productos, promos]);
  const total = lineas.reduce((a, l) => a + (l?.ok ? l.total : 0), 0) - descuentoPromos;
  const cantidad = items.reduce((a, it) => a + it.cantidad, 0);

  const agregar = useCallback(
    (p: ProductoTienda, selecciones: Seleccion[], cant: number, nota: string, presentacionId: string | null) => {
      const key = claveItem(p.id, selecciones, nota, presentacionId);
      setItems((prev) => {
        let base = prev;
        if (editando) base = prev.filter((x) => x.key !== editando.key);
        const existente = base.find((x) => x.key === key);
        if (existente) return base.map((x) => (x.key === key ? { ...x, cantidad: Math.min(50, editando ? cant : x.cantidad + cant) } : x));
        return [...base, { key, producto_id: p.id, cantidad: cant, selecciones, nota: nota || undefined, presentacion_id: presentacionId || undefined }];
      });
      if (!editando) {
        const l = calcularLinea(p, selecciones, cant, { presentacionId });
        medir('agregar', { producto_id: p.id, nombre: p.nombre, valor: l.ok ? l.total : precioDesde(p).precio * cant });
      }
      setProductoAbierto(null);
      setAviso(editando ? 'Producto actualizado' : `${p.nombre.split(':')[0].split('+')[0].trim()} agregado`);
      setEditando(null);
      setTimeout(() => setAviso(null), 1800);
    },
    [editando]
  );

  const inicialEdicion = useMemo(
    () => (editando ? { selecciones: editando.selecciones, cantidad: editando.cantidad, nota: editando.nota, presentacion_id: editando.presentacion_id } : undefined),
    [editando]
  );

  return (
    <div className="min-h-dvh bg-surface-alt pb-32">
      {/* ── Hero ─────────────────────────────────────────────────────── */}
      <header className="relative overflow-hidden bg-ink text-white">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-gold/20 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-32 -left-20 h-72 w-72 rounded-full bg-gold/10 blur-3xl" />
        <div className="relative mx-auto max-w-3xl px-5 pb-8 pt-8 sm:pt-12">
          {prueba && (
            <p className="mb-4 inline-flex rounded-full bg-[#c2312b] px-3 py-1 text-xs font-bold uppercase tracking-wider text-white">Modo prueba · los pedidos no son reales</p>
          )}
          {mostrador && (
            <p className="mb-4 inline-flex rounded-full bg-gold px-3 py-1 text-xs font-bold uppercase tracking-wider text-ink">Modo mostrador</p>
          )}
          <div className="flex items-center gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/carta/logo.png" alt="Royalty Burgers" className="h-16 w-16 rounded-2xl object-cover ring-1 ring-white/15 sm:h-20 sm:w-20" />
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-gold">Smash burgers · Rosario</p>
              <h1 className="font-display text-[40px] leading-none sm:text-5xl">{config.nombre}</h1>
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-2 text-[13px]">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 font-semibold ${
                abierta ? 'bg-positive/25 text-positive-bg' : 'bg-white/10 text-white/80'
              }`}
            >
              <span className={`h-2 w-2 rounded-full ${abierta ? 'animate-pulse bg-positive-bg' : 'bg-white/40'}`} />
              {abierta ? 'Abierto ahora' : 'Cerrado'}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-white/80">
              <Clock className="h-3.5 w-3.5" /> {describirHorario(config.horarios)}
            </span>
            {config.delivery_habilitado && zonas.length > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-3 py-1.5 text-white/80">
                <MapPin className="h-3.5 w-3.5" /> Delivery desde {formatPesos(Math.min(...zonas.map((z) => z.costo)))}
              </span>
            )}
          </div>

          {enPausa(config) && !mostrador && !prueba && (
            <p className="mt-4 rounded-2xl border border-gold/30 bg-gold/10 px-4 py-3 text-sm text-gold-light">
              Pausamos los pedidos por un rato{config.pausa_motivo ? `: ${config.pausa_motivo}` : ''}. Volvé en unos minutos.
            </p>
          )}
          {!abierta && !mostrador && !prueba && !enPausa(config) && (
            <p className="mt-4 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-sm text-white/80">
              {config.mensaje_cerrado}
              {config.aceptar_fuera_horario && <span className="mt-1 block text-gold-light">Podés dejar tu pedido igual: lo preparamos apenas abrimos.</span>}
            </p>
          )}
        </div>
      </header>

      {/* ── Anuncio ──────────────────────────────────────────────────── */}
      {anuncioVisible && (config.anuncio_titulo || config.anuncio_texto) && (
        <div className="mx-auto max-w-3xl px-4 pt-4">
          <div className="relative flex gap-3 rounded-2xl border border-gold/30 bg-gold-bg px-4 py-3 pr-10">
            <Megaphone className="mt-0.5 h-5 w-5 shrink-0 text-gold-dark" />
            <div>
              {config.anuncio_titulo && <p className="text-sm font-semibold text-text-primary">{config.anuncio_titulo}</p>}
              {config.anuncio_texto && <p className="text-sm text-text-secondary">{config.anuncio_texto}</p>}
            </div>
            <button onClick={() => setAnuncioVisible(false)} aria-label="Cerrar anuncio" className="absolute right-2 top-2 rounded-full p-1.5 text-text-muted hover:bg-surface/60">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ── Categorías ───────────────────────────────────────────────── */}
      <nav className="sticky top-0 z-30 border-b border-border/70 bg-surface-alt/90 backdrop-blur-md" aria-label="Categorías">
        <div ref={chipsRef} className="mx-auto flex max-w-3xl gap-2 overflow-x-auto px-4 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {categorias.map((c) => (
            <a
              key={c.id}
              href={`#cat-${c.id}`}
              data-cat={c.id}
              onClick={(e) => {
                e.preventDefault();
                document.getElementById(`cat-${c.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition-all ${
                catActiva === c.id ? 'bg-ink text-white shadow-sm' : 'bg-surface text-text-secondary ring-1 ring-border hover:text-text-primary'
              }`}
            >
              {c.nombre}
            </a>
          ))}
        </div>
      </nav>

      {/* ── Carta ────────────────────────────────────────────────────── */}
      <div className="mx-auto max-w-3xl space-y-10 px-4 pt-6">
        {categorias.length === 0 && <p className="py-16 text-center text-text-muted">La carta se está actualizando. Volvé en un rato.</p>}
        {categorias.map((c) => (
          <section key={c.id} id={`cat-${c.id}`} className="scroll-mt-20">
            <h2 className="mb-4 font-display text-[32px] leading-none text-text-primary">{c.nombre}</h2>
            <div className="space-y-6">
              {agrupar(c.productos).map((g) => (
                <div key={g.grupo ?? 'todos'}>
                  {g.grupo && <h3 className="mb-3 text-[11px] font-bold uppercase tracking-[0.22em] text-gold-dark">{g.grupo}</h3>}
                  <div className="grid gap-3 md:grid-cols-2">
                    {g.productos.map((p) => (
                      <TarjetaProducto
                        key={p.id}
                        p={p}
                        promos={promos}
                        umbral={config.mostrar_stock_desde}
                        onAbrir={() => {
                          setEditando(null);
                          setProductoAbierto(p);
                        }}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))}

        <footer className="flex flex-col items-center gap-3 border-t border-border pb-6 pt-10 text-center text-xs text-text-muted">
          <CrownMark className="h-7 w-7" />
          <p>
            {config.direccion} ·{' '}
            <a className="underline-offset-2 hover:underline" href={linkWhatsApp(config.whatsapp, 'Hola Royalty!')} target="_blank" rel="noreferrer">
              WhatsApp
            </a>
            {config.instagram && (
              <>
                {' · '}
                <a className="inline-flex items-center gap-1 underline-offset-2 hover:underline" href={config.instagram} target="_blank" rel="noreferrer">
                  <Instagram className="h-3 w-3" /> Instagram
                </a>
              </>
            )}
          </p>
        </footer>
      </div>

      {/* ── Aviso flotante ───────────────────────────────────────────── */}
      {aviso && (
        <div role="status" className="fixed left-1/2 top-4 z-[60] -translate-x-1/2 animate-toast-in rounded-full bg-ink px-4 py-2 text-sm font-medium text-white shadow-[var(--shadow-pop)]">
          {aviso}
        </div>
      )}

      {/* ── Barra del carrito ────────────────────────────────────────── */}
      {cantidad > 0 && !carritoAbierto && !checkoutAbierto && !productoAbierto && (
        <div className="fixed inset-x-0 bottom-0 z-40 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => setCarritoAbierto(true)}
            className="mx-auto flex h-14 w-full max-w-3xl animate-fade-up items-center justify-between rounded-full bg-ink px-3 pl-3 pr-6 text-white shadow-[0_18px_40px_-12px_rgb(21_18_14/0.7)] ring-1 ring-gold/30 transition-transform active:scale-[0.98]"
          >
            <span className="flex items-center gap-3">
              <span className="flex h-9 min-w-9 items-center justify-center rounded-full bg-gold px-2 text-sm font-bold text-ink">{cantidad}</span>
              <span className="flex items-center gap-2 text-[15px] font-semibold">
                <ShoppingBag className="h-4 w-4 text-gold-light" /> Ver pedido
              </span>
            </span>
            <span className="text-[15px] font-semibold tabular-nums">{formatPesos(total)}</span>
          </button>
        </div>
      )}

      <ProductoSheet
        producto={productoAbierto}
        onCerrar={() => {
          setProductoAbierto(null);
          setEditando(null);
        }}
        onAgregar={agregar}
        puedePedir={puedePedir}
        inicial={inicialEdicion}
        umbralStock={config.mostrar_stock_desde}
        promos={promos}
      />

      <Carrito
        abierto={carritoAbierto}
        onCerrar={() => setCarritoAbierto(false)}
        items={items}
        productos={productos}
        minimo={mostrador || prueba ? 0 : config.minimo_compra}
        promos={promos}
        puedePedir={puedePedir}
        onCantidad={(key, n) => setItems((prev) => prev.map((x) => (x.key === key ? { ...x, cantidad: Math.max(1, Math.min(50, n)) } : x)))}
        onQuitar={(key) => setItems((prev) => prev.filter((x) => x.key !== key))}
        onEditar={(it) => {
          const p = productos.get(it.producto_id);
          if (!p) return;
          setCarritoAbierto(false);
          setEditando(it);
          setProductoAbierto(p);
        }}
        onContinuar={() => {
          setCarritoAbierto(false);
          setCheckoutAbierto(true);
        }}
      />

      <Checkout
        abierto={checkoutAbierto}
        onCerrar={() => setCheckoutAbierto(false)}
        config={config}
        zonas={zonas}
        items={items}
        productos={productos}
        mostrador={mostrador}
        prueba={prueba}
        promos={promos}
        onExito={() => {
          setItems([]);
          try {
            localStorage.removeItem(CLAVE_CARRITO);
          } catch {
            /* nada */
          }
        }}
      />
    </div>
  );
}
