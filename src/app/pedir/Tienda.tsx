'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Banknote, ChevronDown, Clock, Instagram, MapPin, Megaphone, Navigation, Plus, ShoppingBag, Timer, X } from 'lucide-react';
import { CrownMark } from '@/components/layout/Brand';
import ProductoSheet from './ProductoSheet';
import Carrito from './Carrito';
import Checkout from './Checkout';
import TarjetaSellos from './TarjetaSellos';
import { consultarSellos, type SellosPublicos } from './actions';
import { esRapido, familiaDe, nombreCorto, sugerencias, tamanoDe } from './conversion';
import { desactivarMedicion, medir, medirVisita } from './tracking';
import {
  avisoStock,
  calcularLinea,
  calcularPromos,
  claveItem,
  describirCondiciones,
  describirHorario,
  proximaApertura,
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

function TarjetaProducto({
  p,
  onAbrir,
  onRapido,
  promos,
  umbral,
  ranking,
  otrosTamanos,
}: {
  p: ProductoTienda;
  onAbrir: () => void;
  /** suma directo al pedido (productos sin opciones obligatorias) */
  onRapido?: () => void;
  promos: Promocion[];
  umbral: number;
  /** puesto en "las más pedidas" (1..3) según ventas reales */
  ranking?: number | null;
  otrosTamanos?: string[];
}) {
  const d = precioDesde(p);
  const pct = d.precio < d.original ? Math.round((1 - d.precio / d.original) * 100) : null;
  const agotado = productoAgotado(p);
  const badges = promosDeProducto(p, promos).map(etiquetaPromo);
  const stockTotal = p.presentaciones.length ? null : p.stock;
  const aviso = agotado ? null : avisoStock(stockTotal, umbral);
  const condiciones = describirCondiciones(p);
  const cinta = badges.length ? 'Promo' : ranking ? `#${ranking}` : p.etiqueta ? 'Top' : null;
  return (
    <div
      className={`group relative flex w-full gap-4 overflow-hidden rounded-[26px] border bg-gradient-to-br from-[#1b160f] via-surface to-[#100d09] p-3 text-left shadow-[var(--shadow-card)] transition-all duration-300 hover:-translate-y-0.5 hover:border-gold/40 hover:shadow-[var(--shadow-card-hover)] ${
        ranking ? 'border-gold/30' : 'border-border'
      } ${agotado ? 'opacity-55' : ''}`}
    >
      {/* Toda la tarjeta abre el detalle; el "+" va por encima */}
      <button type="button" onClick={onAbrir} aria-label={`Ver ${p.nombre}`} className="absolute inset-0 z-[1] rounded-[26px] active:bg-white/[0.02]" />
      <div className="pointer-events-none flex min-w-0 flex-1 flex-col py-1 pl-1">
        {(ranking || p.etiqueta || badges.length > 0) && (
          <div className="mb-1.5 flex flex-wrap gap-1">
            {ranking && (
              <span className="w-fit rounded-full bg-gradient-to-r from-[#f3dc9c] to-[#c99a45] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#1a140b]">
                {ranking === 1 ? '★ La más pedida' : 'Más pedida'}
              </span>
            )}
            {p.etiqueta && (
              <span className="w-fit rounded-full border border-gold/40 bg-gold/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-gold-light">{p.etiqueta}</span>
            )}
            {badges.map((b) => (
              <span key={b} className="rb-oro w-fit rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider">
                {b}
              </span>
            ))}
          </div>
        )}
        <h3 className="text-[16px] font-semibold leading-snug text-text-primary">{p.nombre}</h3>
        {p.descripcion && <p className="mt-1 line-clamp-2 text-[13px] leading-snug text-text-muted">{p.descripcion}</p>}
        {condiciones && <p className="mt-1 text-[11px] font-medium text-text-muted">Solo {condiciones.replace(/^solo /, '')}</p>}
        {otrosTamanos && otrosTamanos.length > 0 && (
          <p className="mt-1.5 text-[11px] font-semibold text-gold/90">También en {otrosTamanos.join(' y ')}</p>
        )}
        <div className="mt-auto flex flex-wrap items-baseline gap-x-2 pt-2">
          {d.desde && <span className="text-[11px] uppercase tracking-wider text-text-muted">Desde</span>}
          <span className="font-display text-[24px] leading-none tabular-nums text-gold-light">{formatPesos(d.precio)}</span>
          {pct && (
            <>
              <span className="text-xs text-text-muted line-through tabular-nums">{formatPesos(d.original)}</span>
              <span className="rounded-full bg-positive-bg px-1.5 py-0.5 text-[11px] font-bold text-positive">{pct}% OFF</span>
            </>
          )}
          {agotado && <span className="text-xs font-semibold text-negative">Sin stock</span>}
          {aviso && <span className="text-xs font-semibold text-warning">{aviso}</span>}
        </div>
      </div>
      <div className="pointer-events-none relative h-32 w-32 shrink-0 overflow-hidden rounded-[20px] bg-surface-sunken ring-1 ring-gold/15 sm:h-36 sm:w-36">
        {p.imagen_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={p.imagen_url}
            alt=""
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-110"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center">
            <CrownMark className="h-10 w-10 opacity-40" />
          </div>
        )}
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/45 via-transparent to-transparent" />
        {cinta && !agotado && (
          <span className="rb-oro pointer-events-none absolute -right-8 top-3 w-28 rotate-45 py-0.5 text-center text-[9px] font-extrabold uppercase tracking-[0.18em]">
            {cinta}
          </span>
        )}
      </div>
      {!agotado && (
        <button
          type="button"
          onClick={onRapido ?? onAbrir}
          aria-label={onRapido ? `Sumar ${p.nombre} al pedido` : `Elegir ${p.nombre}`}
          className="rb-oro absolute bottom-5 right-5 z-[2] flex h-10 w-10 items-center justify-center rounded-full text-xl font-bold leading-none shadow-[0_8px_20px_-6px_rgb(0_0_0/0.8)] transition-transform duration-300 hover:scale-110 active:scale-90 sm:bottom-5 sm:right-5"
        >
          <Plus className="h-5 w-5" strokeWidth={2.75} />
        </button>
      )}
    </div>
  );
}

/** Promo destacada (productos marcados "Destacado" en el catálogo): tarjeta grande arriba de todo. */
function PromoDestacada({ productos, onAbrir, onRapido }: { productos: ProductoTienda[]; onAbrir: (p: ProductoTienda) => void; onRapido: (p: ProductoTienda) => void }) {
  if (!productos.length) return null;
  return (
    <section className="mx-auto max-w-3xl space-y-3 px-4 pt-6" aria-label="Promo destacada">
      {productos.map((p) => {
        const d = precioDesde(p);
        const ahorro = d.original > d.precio ? Math.round((1 - d.precio / d.original) * 100) : 0;
        const rapido = esRapido(p);
        return (
          <div key={p.id} className="rb-subir relative overflow-hidden rounded-[28px] border border-gold/40 bg-surface shadow-[0_18px_40px_-18px_rgb(201_161_74/0.55)]">
            <button type="button" onClick={() => onAbrir(p)} className="group block w-full text-left">
              <div className="relative aspect-[4/3] overflow-hidden bg-surface-sunken sm:aspect-[16/9]">
                {p.imagen_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.imagen_url} alt="" loading="eager" decoding="async" className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
                ) : (
                  <div className="flex h-full items-center justify-center">
                    <CrownMark className="h-14 w-14 opacity-40" />
                  </div>
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#0d0b08] via-[#0d0b08]/20 to-transparent" />
                <span className="absolute left-3 top-3 rounded-full bg-gold px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.18em] text-[#15120e] shadow-lg">
                  ★ Promo{ahorro >= 5 ? ` · ${ahorro}% off` : ''}
                </span>
                <div className="absolute inset-x-4 bottom-4 pr-14">
                  <p className="line-clamp-2 text-[19px] font-semibold leading-snug text-[#f5ecd9] [text-shadow:0_2px_10px_rgb(0_0_0/0.8)]">{p.nombre}</p>
                  <p className="mt-1.5 flex items-baseline gap-2">
                    <span className="font-display text-[30px] leading-none tabular-nums text-gold-light">{formatPesos(d.precio)}</span>
                    {d.original > d.precio && <span className="text-sm tabular-nums text-text-muted line-through">{formatPesos(d.original)}</span>}
                  </p>
                </div>
              </div>
            </button>
            <button
              type="button"
              onClick={() => (rapido ? onRapido(p) : onAbrir(p))}
              aria-label={`Sumar ${p.nombre}`}
              className="rb-oro absolute bottom-4 right-4 flex h-12 w-12 items-center justify-center rounded-full shadow-[0_8px_20px_-6px_rgb(0_0_0/0.8)] transition-transform active:scale-90"
            >
              <Plus className="h-6 w-6" strokeWidth={2.75} />
            </button>
          </div>
        );
      })}
    </section>
  );
}

/** Carrusel "Las más pedidas" (unidades vendidas reales de los últimos 45 días). */
function MasPedidas({ productos, onAbrir, onRapido }: { productos: ProductoTienda[]; onAbrir: (p: ProductoTienda) => void; onRapido: (p: ProductoTienda) => void }) {
  if (productos.length < 3) return null;
  return (
    <section className="mx-auto max-w-3xl pt-6" aria-label="Las más pedidas">
      <div className="flex items-end justify-between px-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.28em] text-gold">Lo que más sale</p>
          <h2 className="font-display text-[28px] leading-tight text-text-primary">Las más pedidas</h2>
        </div>
        <span className="mb-1 text-[11px] text-text-muted">deslizá →</span>
      </div>
      <div className="mt-3 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {productos.map((p, i) => {
          const d = precioDesde(p);
          const rapido = esRapido(p);
          return (
            <div key={p.id} className="rb-subir relative w-[68%] max-w-[250px] shrink-0 snap-start" style={{ animationDelay: `${120 + i * 70}ms` }}>
              <button
                type="button"
                onClick={() => onAbrir(p)}
                className="group block w-full overflow-hidden rounded-[24px] border border-gold/25 bg-surface text-left shadow-[var(--shadow-card)] transition-transform active:scale-[0.98]"
              >
                <div className="relative aspect-square overflow-hidden bg-surface-sunken">
                  {p.imagen_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={p.imagen_url} alt="" loading={i < 2 ? 'eager' : 'lazy'} decoding="async" className="h-full w-full object-cover transition-transform duration-700 group-hover:scale-105" />
                  ) : (
                    <div className="flex h-full items-center justify-center">
                      <CrownMark className="h-12 w-12 opacity-40" />
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#0d0b08] via-[#0d0b08]/10 to-transparent" />
                  <span className="absolute left-3 top-3 flex h-8 min-w-8 items-center justify-center rounded-full bg-black/60 px-2 font-display text-base text-gold-light ring-1 ring-gold/40 backdrop-blur-md">
                    #{i + 1}
                  </span>
                  <div className="absolute inset-x-3 bottom-3">
                    <p className="line-clamp-2 text-[15px] font-semibold leading-snug text-[#f5ecd9] [text-shadow:0_2px_10px_rgb(0_0_0/0.8)]">{p.nombre}</p>
                    <p className="mt-1 font-display text-[22px] leading-none tabular-nums text-gold-light">
                      {d.desde && <span className="mr-1 text-[11px] font-sans uppercase tracking-wider text-text-muted">Desde</span>}
                      {formatPesos(d.precio)}
                    </p>
                  </div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => (rapido ? onRapido(p) : onAbrir(p))}
                aria-label={`Sumar ${p.nombre}`}
                className="rb-oro absolute bottom-3 right-3 flex h-10 w-10 items-center justify-center rounded-full shadow-[0_8px_20px_-6px_rgb(0_0_0/0.8)] transition-transform active:scale-90"
              >
                <Plus className="h-5 w-5" strokeWidth={2.75} />
              </button>
            </div>
          );
        })}
      </div>
    </section>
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
  pruebaRapida = false,
  promos = [],
  vendidas = {},
}: {
  config: TiendaConfig;
  zonas: Zona[];
  categorias: CategoriaTienda[];
  mostrador: boolean;
  /** Token del modo prueba (día ficticio) o null */
  prueba?: string | null;
  /** Tienda de pruebas: los pedidos se borran solos a los 5 minutos */
  pruebaRapida?: boolean;
  promos?: Promocion[];
  /** unidades vendidas por producto (últimos 45 días) */
  vendidas?: Record<string, number>;
}) {
  const productos = useMemo(() => new Map(categorias.flatMap((c) => c.productos).map((p) => [p.id, p])), [categorias]);
  const todos = useMemo(() => categorias.flatMap((c) => c.productos), [categorias]);
  // Ranking real de ventas: carrusel + insignia "Más pedida" en el top 3
  // Solo burgers (no bebidas ni complementos) y una por línea: si la Bacon
  // Royal Triple y la Doble son las dos más vendidas, se muestra la Triple y el
  // lugar siguiente va a otra burger. Así el carrusel muestra variedad real.
  const top = useMemo(() => {
    const burgers = categorias.filter((c) => /burger|hamburgues/i.test(c.nombre)).flatMap((c) => c.productos);
    const base = burgers.length ? burgers : todos;
    const linea = (n: string) =>
      n
        .toLowerCase()
        .replace(/\s*\+.*$/, '')
        .replace(/\s+(simple|doble|triple)$/, '')
        .trim();
    const vistas = new Set<string>();
    return base
      .filter((p) => (vendidas[p.id] || 0) > 0 && !productoAgotado(p) && !/^promo/i.test(p.nombre))
      .sort((a, b) => (vendidas[b.id] || 0) - (vendidas[a.id] || 0))
      .filter((p) => {
        const k = linea(p.nombre);
        if (vistas.has(k)) return false;
        vistas.add(k);
        return true;
      })
      .slice(0, 6);
  }, [categorias, todos, vendidas]);
  const destacados = useMemo(() => todos.filter((p) => p.destacado && !productoAgotado(p)).slice(0, 2), [todos]);
  const rankingDe = useMemo(() => new Map(top.slice(0, 3).map((p, i) => [p.id, i + 1])), [top]);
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
  const [pulso, setPulso] = useState(0);
  // Club Royalty: tarjeta del cliente que ya pidió desde este celular
  const [sellos, setSellos] = useState<SellosPublicos | null>(null);
  const [conocido, setConocido] = useState(false);
  useEffect(() => {
    if (mostrador || !config.sellos_activo) return;
    let tel = '';
    try {
      tel = JSON.parse(localStorage.getItem('rb_cliente_v1') || '{}').telefono || '';
    } catch {
      /* sin almacenamiento */
    }
    if (!tel) return;
    setConocido(true);
    consultarSellos(tel, prueba).then((s) => s?.activo && setSellos(s));
  }, [mostrador, prueba, config.sellos_activo]);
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
    else medirVisita();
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
    const calc = () => setAbierta(!!prueba || estaAbierta(config));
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
      setPulso((n) => n + 1);
      setAviso(editando ? 'Producto actualizado' : `${p.nombre.split(':')[0].split('+')[0].trim()} agregado`);
      setEditando(null);
      setTimeout(() => setAviso(null), 1800);
    },
    [editando]
  );

  // Suma con un toque (productos sin opciones obligatorias)
  const agregarRapido = useCallback(
    (p: ProductoTienda) => {
      if (!puedePedir) {
        setEditando(null);
        setProductoAbierto(p);
        return;
      }
      const key = claveItem(p.id, [], '', null);
      setItems((prev) => {
        const ex = prev.find((x) => x.key === key);
        if (ex) return prev.map((x) => (x.key === key ? { ...x, cantidad: Math.min(50, x.cantidad + 1) } : x));
        return [...prev, { key, producto_id: p.id, cantidad: 1, selecciones: [] }];
      });
      medir('agregar', { producto_id: p.id, nombre: p.nombre, valor: precioDesde(p).precio });
      setPulso((n) => n + 1);
      setAviso(`${nombreCorto(p.nombre)} sumado al pedido`);
      setTimeout(() => setAviso(null), 1800);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [puedePedir]
  );
  const sugeridos = useMemo(() => sugerencias(categorias, items, vendidas), [categorias, items, vendidas]);
  const abrir = (p: ProductoTienda) => {
    setEditando(null);
    setProductoAbierto(p);
  };

  const inicialEdicion = useMemo(
    () => (editando ? { selecciones: editando.selecciones, cantidad: editando.cantidad, nota: editando.nota, presentacion_id: editando.presentacion_id } : undefined),
    [editando]
  );

  const verCarta = () => {
    const primera = categorias[0];
    const el = primera ? document.getElementById(`cat-${primera.id}`) : null;
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const costoMin = config.delivery_habilitado && zonas.length > 0 ? Math.min(...zonas.map((z) => z.costo)) : null;

  return (
    <div className="min-h-dvh pb-32">
      {mostrador ? (
        /* Carga de un pedido de WhatsApp: sin portada, directo a la carta */
        <header className="sticky top-0 z-30 border-b border-gold/20 bg-ink/95 px-4 py-3 text-white backdrop-blur">
          <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <p className="rb-oro inline-flex rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider">Cargando un pedido de WhatsApp</p>
              {prueba && <p className="inline-flex rounded-full bg-[#c2312b] px-3 py-1 text-xs font-bold uppercase tracking-wider text-white">Modo prueba</p>}
            </div>
            <a href="/tienda/pedidos" className="text-xs font-semibold text-gold hover:underline">
              ← Volver al panel
            </a>
          </div>
        </header>
      ) : (
        <>
      {/* ── Hero cinematográfico ─────────────────────────────────────── */}
      <header className="relative isolate overflow-hidden bg-ink text-white">
        {/* Foto de fondo con Ken Burns, muy oscurecida */}
        <div className="absolute inset-0 -z-10 overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/carta/cat-burgers.jpg"
            alt=""
            aria-hidden
            fetchPriority="high"
            decoding="async"
            className="rb-kenburns h-full w-full object-cover opacity-45"
          />
          <div className="absolute inset-0 bg-[radial-gradient(90%_60%_at_50%_32%,rgb(5_4_3/0.35)_0%,rgb(5_4_3/0.82)_60%,#0d0b08_100%)]" />
          <div className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-b from-transparent to-[#0d0b08]" />
        </div>
        {/* Halo dorado detrás del logo */}
        <div className="rb-halo pointer-events-none absolute inset-x-0 top-6 -z-10 mx-auto h-64 w-64 rounded-full bg-[radial-gradient(circle,rgb(217_181_96/0.32)_0%,rgb(217_181_96/0.08)_45%,transparent_70%)] sm:top-12 sm:h-[24rem] sm:w-[24rem]" />

        <div className="relative mx-auto flex max-w-3xl flex-col items-center px-5 pb-12 pt-7 text-center sm:pb-16 sm:pt-10">
          {(prueba || mostrador) && (
            <div className="mb-2 flex flex-wrap justify-center gap-2">
              {prueba && (
                <p className="inline-flex rounded-full bg-[#c2312b] px-3 py-1 text-xs font-bold uppercase tracking-wider text-white shadow-lg">{pruebaRapida ? 'Tienda de pruebas · los pedidos se borran a los 5 min' : 'Modo prueba · los pedidos no son reales'}</p>
              )}
              {mostrador && (
                <p className="rb-oro inline-flex rounded-full px-3 py-1 text-xs font-bold uppercase tracking-wider">Cargando un pedido de WhatsApp</p>
              )}
            </div>
          )}

          {/* Logo con barrido de luz, flotando (PNG transparente) */}
          <div className="rb-subir relative w-[min(44vw,180px)] sm:w-[250px]">
            <div className="rb-logo-flota relative">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/carta/logo-royalty.png"
                alt={config.nombre || 'Royalty Burgers'}
                width={450}
                height={531}
                fetchPriority="high"
                decoding="async"
                className="block h-auto w-full"
              />
              <div aria-hidden className="rb-logo-brillo pointer-events-none absolute inset-0 overflow-hidden mix-blend-overlay">
                <span />
              </div>
            </div>
          </div>

          <p className="rb-subir mt-5 text-[11px] font-semibold uppercase tracking-[0.42em] text-gold [animation-delay:150ms]">Smash burgers · Rosario</p>
          <h1 className="rb-subir mt-3 max-w-md font-display text-[34px] leading-[1.05] text-[#f5ecd9] [animation-delay:250ms] sm:text-5xl">
            Smash burgers <em className="rb-texto-oro not-italic">dignas de la realeza</em>
          </h1>

          <div className="rb-subir mt-6 flex flex-wrap items-center justify-center gap-2 text-[13px] [animation-delay:380ms]">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 font-semibold backdrop-blur-md ${
                abierta ? 'border-positive/40 bg-positive/10 text-positive' : 'border-white/15 bg-white/5 text-white/80'
              }`}
            >
              <span className={`h-2 w-2 rounded-full ${abierta ? 'animate-pulse bg-positive' : 'bg-white/40'}`} />
              {abierta ? 'Abierto ahora' : 'Cerrado'}
            </span>
            {config.delivery_habilitado && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-gold/25 bg-black/30 px-3 py-1.5 text-[#f5ecd9] backdrop-blur-md">
                <Timer className="h-3.5 w-3.5 text-gold" /> Delivery · ~{config.demora_min} min
              </span>
            )}
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/30 px-3 py-1.5 text-white/75 backdrop-blur-md">
              <Clock className="h-3.5 w-3.5" /> {describirHorario(config.horarios)}
            </span>
            {costoMin != null && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-black/30 px-3 py-1.5 text-white/75 backdrop-blur-md">
                <MapPin className="h-3.5 w-3.5" /> Envío desde {formatPesos(costoMin)}
              </span>
            )}
          </div>

          {enPausa(config) && !mostrador && !prueba && (
            <p className="mt-5 max-w-md rounded-2xl border border-gold/30 bg-gold/10 px-4 py-3 text-sm text-gold-light backdrop-blur-md">
              Pausamos los pedidos por un rato{config.pausa_motivo ? `: ${config.pausa_motivo}` : ''}. Volvé en unos minutos.
            </p>
          )}
          {!abierta && !mostrador && !prueba && !enPausa(config) && (
            <p className="mt-5 max-w-md rounded-2xl border border-white/10 bg-black/40 px-4 py-3 text-sm text-white/80 backdrop-blur-md">
              {proximaApertura(config.horarios) && <span className="mb-1 block font-display text-lg text-gold-light">{proximaApertura(config.horarios)} 👑</span>}
              {config.mensaje_cerrado}
              {config.aceptar_fuera_horario && <span className="mt-1 block text-gold-light">Podés dejar tu pedido igual: lo preparamos apenas abrimos.</span>}
            </p>
          )}

          <button
            type="button"
            onClick={verCarta}
            className="rb-oro rb-subir group mt-7 inline-flex min-h-12 items-center gap-2 rounded-full px-7 text-[15px] font-bold tracking-wide transition-transform [animation-delay:500ms] active:scale-[0.97]"
          >
            {puedePedir ? 'Pedir ahora' : 'Ver la carta'} <ChevronDown className="h-4 w-4 transition-transform group-hover:translate-y-0.5" />
          </button>
        </div>

        {/* Lord Aurelius cruza una vez y se queda en la esquina */}
        <div aria-hidden className="rb-lord pointer-events-none absolute bottom-2 right-1 w-[4.5rem] opacity-90 sm:bottom-6 sm:right-8 sm:w-36 sm:opacity-100">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/carta/lord-aurelius-moto.png" alt="" decoding="async" className="w-full" />
        </div>
        <div className="pointer-events-none absolute inset-x-8 bottom-0 h-px bg-gradient-to-r from-transparent via-gold/50 to-transparent" />
      </header>
        </>
      )}

      {/* ── Anuncio ──────────────────────────────────────────────────── */}
      {anuncioVisible && (config.anuncio_titulo || config.anuncio_texto) && (
        <div className="mx-auto max-w-3xl px-4 pt-5">
          <div className="relative flex gap-3 rounded-2xl border border-gold/30 bg-gradient-to-r from-gold-bg to-surface px-4 py-3 pr-11">
            <Megaphone className="mt-0.5 h-5 w-5 shrink-0 text-gold" />
            <div>
              {config.anuncio_titulo && <p className="text-sm font-semibold text-text-primary">{config.anuncio_titulo}</p>}
              {config.anuncio_texto && <p className="text-sm text-text-secondary">{config.anuncio_texto}</p>}
            </div>
            <button
              onClick={() => setAnuncioVisible(false)}
              aria-label="Cerrar anuncio"
              className="absolute right-1 top-1 flex h-11 w-11 items-center justify-center rounded-full text-text-muted hover:bg-white/5 hover:text-text-primary"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {/* ── Por qué pedir acá (hechos reales del servicio) ───────────── */}
      {!mostrador && (
        <div className="mx-auto max-w-3xl px-4 pt-5">
          <ul className="grid grid-cols-3 gap-2 text-center">
            <li className="rounded-2xl border border-border bg-surface/70 px-2 py-3">
              <Navigation className="mx-auto h-4 w-4 text-gold" />
              <p className="mt-1.5 text-[12px] font-semibold leading-tight text-text-primary">Seguimiento en vivo</p>
              <p className="text-[11px] leading-tight text-text-muted">mirás la moto en el mapa</p>
            </li>
            <li className="rounded-2xl border border-border bg-surface/70 px-2 py-3">
              <Timer className="mx-auto h-4 w-4 text-gold" />
              <p className="mt-1.5 text-[12px] font-semibold leading-tight text-text-primary">~{config.demora_min} min</p>
              <p className="text-[11px] leading-tight text-text-muted">recién hecha, a tu puerta</p>
            </li>
            <li className="rounded-2xl border border-border bg-surface/70 px-2 py-3">
              <Banknote className="mx-auto h-4 w-4 text-gold" />
              <p className="mt-1.5 text-[12px] font-semibold leading-tight text-text-primary">
                {config.pago_efectivo ? 'Pagás al recibir' : 'Pago simple'}
              </p>
              <p className="text-[11px] leading-tight text-text-muted">{config.pago_transferencia ? 'o por transferencia' : 'sin vueltas'}</p>
            </li>
          </ul>
        </div>
      )}

      {/* ── Promo destacada ──────────────────────────────────────────── */}
      <PromoDestacada productos={destacados} onAbrir={abrir} onRapido={agregarRapido} />

      {/* ── Las más pedidas (ventas reales) ───────────────────────────── */}
      <MasPedidas productos={top} onAbrir={abrir} onRapido={agregarRapido} />

      {/* ── Club Royalty ─────────────────────────────────────────────── */}
      {!mostrador && config.sellos_activo && (
        <div className="mx-auto max-w-3xl px-4 pt-5">
          {sellos ? (
            <TarjetaSellos d={sellos} compacta subtitulo="Cada pedido entregado suma un sello. Se cuentan solos con tu WhatsApp." />
          ) : !conocido ? (
            <TarjetaSellos
              d={{ meta: config.sellos_meta, sellos: 0, enCamino: 0, premioDisponible: false, premioEnCurso: false }}
              compacta
              titulo={`Tu ${config.sellos_meta}° pedido trae una burger doble de regalo`}
              subtitulo="Cada pedido entregado suma un sello. Se cuentan solos con tu WhatsApp, sin registrarte."
            />
          ) : null}
        </div>
      )}

      {/* ── Categorías (vidrio) ──────────────────────────────────────── */}
      <nav className="sticky top-0 z-30 border-b border-gold/15 bg-[#0d0b08]/75 backdrop-blur-xl backdrop-saturate-150" aria-label="Categorías">
        <div ref={chipsRef} className="mx-auto flex max-w-3xl gap-2 overflow-x-auto px-4 py-3 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {categorias.map((c) => (
            <a
              key={c.id}
              href={`#cat-${c.id}`}
              data-cat={c.id}
              aria-current={catActiva === c.id ? 'true' : undefined}
              onClick={(e) => {
                e.preventDefault();
                document.getElementById(`cat-${c.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className={`flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-semibold transition-all duration-300 ${
                catActiva === c.id ? 'rb-oro' : 'bg-white/[0.04] text-text-secondary ring-1 ring-white/10 hover:text-text-primary hover:ring-gold/40'
              }`}
            >
              {c.nombre}
            </a>
          ))}
        </div>
      </nav>

      {/* ── Carta ────────────────────────────────────────────────────── */}
      <div className="mx-auto max-w-3xl space-y-12 px-4 pt-8">
        {categorias.length === 0 && <p className="py-16 text-center text-text-muted">La carta se está actualizando. Volvé en un rato.</p>}
        {categorias.map((c) => (
          <section key={c.id} id={`cat-${c.id}`} className="scroll-mt-20">
            <div className="mb-5 flex items-end gap-3">
              <h2 className="font-display text-[34px] leading-none text-text-primary">{c.nombre}</h2>
              <span className="mb-2 h-px flex-1 bg-gradient-to-r from-gold/50 to-transparent" />
            </div>
            <div className="space-y-6">
              {agrupar(c.productos).map((g) => (
                <div key={g.grupo ?? 'todos'}>
                  {g.grupo && <h3 className="mb-3 text-[11px] font-bold uppercase tracking-[0.28em] text-gold">{g.grupo}</h3>}
                  <div className="grid gap-3 md:grid-cols-2">
                    {g.productos.map((p) => (
                      <TarjetaProducto
                        key={p.id}
                        p={p}
                        promos={promos}
                        umbral={config.mostrar_stock_desde}
                        ranking={rankingDe.get(p.id) ?? null}
                        otrosTamanos={familiaDe(p, todos).filter((x) => x.id !== p.id).map(tamanoDe)}
                        onAbrir={() => abrir(p)}
                        onRapido={esRapido(p) ? () => agregarRapido(p) : undefined}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </section>
        ))}

        <footer className="flex flex-col items-center gap-3 border-t border-gold/15 pb-6 pt-10 text-center text-xs text-text-muted">
          <CrownMark className="h-7 w-7" />
          <p className="font-display text-lg text-gold-light">Hecho para la realeza</p>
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
        <div role="status" className="fixed left-1/2 top-4 z-[60] -translate-x-1/2 animate-toast-in rounded-full border border-gold/30 bg-[#16120d]/95 px-4 py-2 text-sm font-medium text-[#f5ecd9] shadow-[var(--shadow-pop)] backdrop-blur-md">
          {aviso}
        </div>
      )}

      {/* ── Barra del carrito ────────────────────────────────────────── */}
      {cantidad > 0 && !carritoAbierto && !checkoutAbierto && !productoAbierto && (
        <div className="fixed inset-x-0 bottom-0 z-40 px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            key={pulso}
            onClick={() => setCarritoAbierto(true)}
            className={`mx-auto flex h-16 w-full max-w-3xl animate-fade-up items-center justify-between rounded-full border border-gold/35 bg-[#0a0806]/90 pl-2.5 pr-2.5 text-[#f5ecd9] shadow-[0_18px_40px_-12px_rgb(0_0_0/0.9)] backdrop-blur-xl transition-transform active:scale-[0.98] ${
              pulso ? 'rb-pulso-oro' : ''
            }`}
          >
            <span className="flex items-center gap-3">
              <span className={`rb-oro flex h-11 min-w-11 items-center justify-center rounded-full px-2 text-base font-extrabold tabular-nums ${pulso ? 'rb-bump' : ''}`}>{cantidad}</span>
              <span className="flex items-center gap-2 text-[15px] font-semibold">
                <ShoppingBag className="h-4 w-4 text-gold" /> Ver mi pedido <ArrowRight className="h-4 w-4 text-gold" />
              </span>
            </span>
            <span className="rounded-full bg-white/[0.06] px-4 py-2.5 font-display text-xl leading-none tabular-nums text-gold-light">{formatPesos(total)}</span>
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
        familia={productoAbierto && !editando ? familiaDe(productoAbierto, todos) : undefined}
        onCambiarProducto={(p) => setProductoAbierto(p)}
      />

      <Carrito
        abierto={carritoAbierto}
        onCerrar={() => setCarritoAbierto(false)}
        items={items}
        productos={productos}
        minimo={mostrador || prueba ? 0 : config.minimo_compra}
        promos={promos}
        puedePedir={puedePedir}
        sugeridos={puedePedir ? sugeridos : []}
        onSumar={agregarRapido}
        sellos={sellos}
        demora={config.demora_min}
        pagoEfectivo={config.pago_efectivo}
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
