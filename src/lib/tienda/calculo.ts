// Cálculos puros de la tienda: precios, validación de opciones, zonas,
// horarios y totales. Los usan el navegador (para mostrar) y el servidor
// (que es el que vale). Sin dependencias ni acceso a datos.

import type {
  CampoCheckout,
  CampoExtraValor,
  DiaSemana,
  Horarios,
  ItemCarrito,
  MedioPago,
  Opcion,
  OpcionCongelada,
  Presentacion,
  ProductoTienda,
  Promocion,
  Seleccion,
  TiendaConfig,
  TipoEntrega,
  Zona,
} from './tipos';

export const TZ = 'America/Argentina/Buenos_Aires';

// ─── Precios y opciones ────────────────────────────────────────────────────

export function precioBase(p: Pick<ProductoTienda, 'precio' | 'precio_oferta'>): number {
  return p.precio_oferta != null && p.precio_oferta > 0 && p.precio_oferta < p.precio ? p.precio_oferta : p.precio;
}

export function descuentoPct(p: Pick<ProductoTienda, 'precio' | 'precio_oferta'>): number | null {
  const b = precioBase(p);
  return b < p.precio ? Math.round((1 - b / p.precio) * 100) : null;
}

/** Precio "desde" para la tarjeta: la presentación disponible más barata. */
export function precioDesde(p: ProductoTienda): { precio: number; desde: boolean; original: number } {
  const pres = (p.presentaciones || []).filter((x) => !x.sin_stock);
  if ((p.presentaciones || []).length === 0) return { precio: precioBase(p), desde: false, original: p.precio };
  const lista = pres.length ? pres : p.presentaciones;
  const min = lista.reduce((a, x) => (precioBase(x) < precioBase(a) ? x : a), lista[0]);
  return { precio: precioBase(min), desde: lista.length > 1, original: min.precio };
}

/** ¿Está todo el producto agotado? (sin stock propio o todas sus presentaciones agotadas) */
export function productoAgotado(p: ProductoTienda): boolean {
  if (p.sin_stock) return true;
  if ((p.presentaciones || []).length > 0) return p.presentaciones.every((x) => x.sin_stock);
  return false;
}

export type LineaCalculada = {
  ok: boolean;
  error?: string;
  base: number;               // precio del producto o la presentación (oferta si hay)
  unitario: number;           // base + personalizaciones, por unidad
  porLinea: number;           // complementos: se suman una vez por línea
  total: number;              // unitario × cantidad + porLinea
  opciones: OpcionCongelada[];
  presentacion: Pick<Presentacion, 'id' | 'nombre'> | null;
};

export type OpcionesLinea = {
  itemSistema?: Map<string, string | null>; // ítem de opción → productos.id (solo servidor)
  presentacionId?: string | null;
};

/** Valida las selecciones contra las reglas del producto y calcula el precio. */
export function calcularLinea(
  producto: ProductoTienda,
  selecciones: Seleccion[],
  cantidad: number,
  opts: OpcionesLinea = {}
): LineaCalculada {
  const fallo = (error: string): LineaCalculada => ({ ok: false, error, base: 0, unitario: 0, porLinea: 0, total: 0, opciones: [], presentacion: null });
  if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 50) return fallo('Cantidad inválida');
  if (producto.sin_stock) return fallo(`${producto.nombre} está sin stock`);
  if (producto.stock != null && cantidad > producto.stock) {
    return fallo(producto.stock === 0 ? `${producto.nombre} está sin stock` : `De ${producto.nombre} quedan solo ${producto.stock}`);
  }

  // Presentación (Simple / Doble / Triple…): obligatoria si el producto tiene
  let base = precioBase(producto);
  let presentacion: LineaCalculada['presentacion'] = null;
  const presentaciones = producto.presentaciones || [];
  if (presentaciones.length > 0) {
    const pr = presentaciones.find((x) => x.id === opts.presentacionId);
    if (!pr) return fallo(`Elegí una presentación de ${producto.nombre}`);
    if (pr.sin_stock) return fallo(`${producto.nombre} ${pr.nombre} está sin stock`);
    if (pr.stock != null && cantidad > pr.stock) return fallo(`De ${producto.nombre} ${pr.nombre} quedan solo ${pr.stock}`);
    base = precioBase(pr);
    presentacion = { id: pr.id, nombre: pr.nombre };
  }

  const porItem = new Map<string, { opcion: Opcion; item: Opcion['items'][number] }>();
  for (const o of producto.opciones) for (const it of o.items) porItem.set(it.id, { opcion: o, item: it });

  const opciones: OpcionCongelada[] = [];
  const conteo = new Map<string, number>();
  let porUnidad = 0;
  let porLinea = 0;

  for (const s of selecciones) {
    const ref = porItem.get(s.item_id);
    if (!ref) return fallo('Una de las opciones ya no está disponible');
    if (ref.item.sin_stock) return fallo(`${ref.item.nombre} está sin stock`);
    const cant = ref.opcion.permite_cantidad ? s.cantidad : 1;
    if (!Number.isInteger(cant) || cant < 1 || cant > 10) return fallo('Cantidad de opción inválida');
    conteo.set(ref.opcion.id, (conteo.get(ref.opcion.id) || 0) + cant);
    const esPorUnidad = ref.opcion.tipo === 'personalizacion';
    const consumo = esPorUnidad ? cant * cantidad : cant;
    if (ref.item.stock != null && consumo > ref.item.stock) {
      return fallo(ref.item.stock === 0 ? `${ref.item.nombre} está sin stock` : `De ${ref.item.nombre} quedan solo ${ref.item.stock}`);
    }
    if (esPorUnidad) porUnidad += ref.item.precio * cant;
    else porLinea += ref.item.precio * cant;
    opciones.push({
      por_unidad: esPorUnidad,
      opcion: ref.opcion.nombre,
      item_id: ref.item.id,
      nombre: ref.item.nombre,
      precio: ref.item.precio,
      cantidad: cant,
      producto_id: opts.itemSistema?.get(ref.item.id) ?? null,
    });
  }

  for (const o of producto.opciones) {
    const n = conteo.get(o.id) || 0;
    if (n < o.min_sel) return fallo(`Elegí ${o.min_sel === 1 ? 'una opción' : `${o.min_sel} opciones`} en "${o.nombre}"`);
    if (o.max_sel != null && n > o.max_sel) return fallo(`En "${o.nombre}" podés elegir hasta ${o.max_sel}`);
  }

  const unitario = base + porUnidad;
  return { ok: true, base, unitario, porLinea, total: unitario * cantidad + porLinea, opciones, presentacion };
}

export function claveItem(productoId: string, selecciones: Seleccion[], nota?: string, presentacionId?: string | null): string {
  const s = [...selecciones].sort((a, b) => a.item_id.localeCompare(b.item_id)).map((x) => `${x.item_id}:${x.cantidad}`).join(',');
  return `${productoId}|${presentacionId || ''}|${s}|${(nota || '').trim()}`;
}

/** Texto "Quedan N" si el stock controlado está por debajo del umbral. */
export function avisoStock(stock: number | null | undefined, umbral: number): string | null {
  if (stock == null || stock <= 0) return null;
  return stock <= umbral ? (stock === 1 ? 'Queda 1' : `Quedan ${stock}`) : null;
}

// ─── Condiciones de compra por producto ────────────────────────────────────

const ENTREGA_LABEL: Record<TipoEntrega, string> = { delivery: 'delivery', retiro: 'retiro en el local' };
const PAGO_LABEL: Record<MedioPago, string> = { efectivo: 'efectivo', transferencia: 'transferencia', mercadopago: 'MercadoPago' };

export function describirCondiciones(p: Pick<ProductoTienda, 'solo_entregas' | 'solo_pagos'>): string | null {
  const partes: string[] = [];
  if (p.solo_entregas?.length) partes.push(`solo ${p.solo_entregas.map((e) => ENTREGA_LABEL[e]).join(' o ')}`);
  if (p.solo_pagos?.length) partes.push(`pago solo con ${p.solo_pagos.map((m) => PAGO_LABEL[m]).join(' o ')}`);
  return partes.length ? partes.join(' · ') : null;
}

/** Devuelve el error si el producto no se puede pedir con esa entrega / pago. */
export function errorCondiciones(
  p: Pick<ProductoTienda, 'nombre' | 'solo_entregas' | 'solo_pagos'>,
  entrega: TipoEntrega | null,
  pago: MedioPago | null
): string | null {
  if (entrega && p.solo_entregas?.length && !p.solo_entregas.includes(entrega)) {
    return `${p.nombre} es solo para ${p.solo_entregas.map((e) => ENTREGA_LABEL[e]).join(' o ')}`;
  }
  if (pago && p.solo_pagos?.length && !p.solo_pagos.includes(pago)) {
    return `${p.nombre} se paga solo con ${p.solo_pagos.map((m) => PAGO_LABEL[m]).join(' o ')}`;
  }
  return null;
}

// ─── Promociones automáticas ───────────────────────────────────────────────

export type LineaPromo = {
  key: string;
  producto_id: string;
  categoria_id: string;
  cantidad: number;
  unitario: number; // precio por unidad (con personalizaciones); los complementos no entran en promo
};

export type PromoAplicada = { id: string; nombre: string; descuento: number; lineas: string[]; no_acumulable_cupon: boolean };

export function etiquetaPromo(p: Promocion): string {
  if (p.etiqueta) return p.etiqueta;
  if (p.tipo === 'nxm') return `${p.n}x${p.m}`;
  if (p.tipo === 'porcentaje') return `-${Math.round(p.valor)}%`;
  return `-${formatPesos(p.valor)}`;
}

/** ¿La promo está vigente ahora? (fecha, día, horario y, si se pasa, entrega) */
export function promoVigente(p: Promocion, entrega: TipoEntrega | null = null, now: Date = new Date()): boolean {
  const { dia, minutos, fecha } = ahoraAR(now);
  if (p.desde && fecha < p.desde) return false;
  if (p.hasta && fecha > p.hasta) return false;
  if (p.dias && p.dias.length && !p.dias.includes(dia)) return false;
  if (p.hora_desde && p.hora_hasta) {
    const d = aMin(p.hora_desde);
    const h = aMin(p.hora_hasta);
    const dentro = d < h ? minutos >= d && minutos < h : minutos >= d || minutos < h;
    if (!dentro) return false;
  }
  if (entrega && p.solo_entregas?.length && !p.solo_entregas.includes(entrega)) return false;
  if (p.tipo === 'nxm' && (!p.n || !p.m || p.m >= p.n)) return false;
  return true;
}

export function promoAplicaA(p: Promocion, productoId: string, categoriaId: string): boolean {
  if (p.aplica === 'todo') return true;
  if (p.aplica === 'categorias') return p.ids.includes(categoriaId);
  return p.ids.includes(productoId);
}

/** Promos vigentes que tocan a un producto (para el badge de la tarjeta). */
export function promosDeProducto(p: Pick<ProductoTienda, 'id' | 'categoria_id'>, promos: Promocion[], now: Date = new Date()): Promocion[] {
  return promos.filter((x) => promoVigente(x, null, now) && promoAplicaA(x, p.id, p.categoria_id));
}

function descuentoDePromo(p: Promocion, lineas: LineaPromo[]): number {
  if (lineas.length === 0) return 0;
  if (p.tipo === 'porcentaje') {
    const pct = Math.min(Math.max(p.valor, 0), 100);
    return lineas.reduce((a, l) => a + Math.round((l.unitario * l.cantidad * pct) / 100), 0);
  }
  if (p.tipo === 'monto') {
    return lineas.reduce((a, l) => a + Math.min(p.valor, l.unitario) * l.cantidad, 0);
  }
  // NxM: se juntan las unidades de todas las líneas alcanzadas y en cada
  // grupo de n, las (n−m) más baratas salen gratis (como en el mostrador).
  const n = p.n || 0;
  const m = p.m || 0;
  if (n < 2 || m < 1 || m >= n) return 0;
  const unidades: number[] = [];
  for (const l of lineas) for (let i = 0; i < l.cantidad; i++) unidades.push(l.unitario);
  unidades.sort((a, b) => b - a);
  let desc = 0;
  for (let g = 0; g + n <= unidades.length; g += n) {
    const grupo = unidades.slice(g, g + n).sort((a, b) => a - b);
    for (let i = 0; i < n - m; i++) desc += grupo[i];
  }
  return desc;
}

/**
 * Aplica promociones al carrito: cada línea recibe a lo sumo UNA promo (la que
 * más descuento le da al conjunto; no se acumulan entre sí). Greedy por
 * descuento total, recalculando sobre las líneas que quedan libres.
 */
export function calcularPromos(
  lineas: LineaPromo[],
  promos: Promocion[],
  entrega: TipoEntrega | null,
  now: Date = new Date()
): { total: number; aplicadas: PromoAplicada[] } {
  const vigentes = promos.filter((p) => promoVigente(p, entrega, now));
  const libres = new Map(lineas.map((l) => [l.key, l]));
  const aplicadas: PromoAplicada[] = [];
  for (let vuelta = 0; vuelta < vigentes.length; vuelta++) {
    let mejor: { promo: Promocion; desc: number; keys: string[] } | null = null;
    for (const p of vigentes) {
      if (aplicadas.some((a) => a.id === p.id)) continue;
      const alcanzadas = Array.from(libres.values()).filter((l) => promoAplicaA(p, l.producto_id, l.categoria_id));
      const d = descuentoDePromo(p, alcanzadas);
      if (d > 0 && (!mejor || d > mejor.desc)) mejor = { promo: p, desc: d, keys: alcanzadas.map((l) => l.key) };
    }
    if (!mejor) break;
    aplicadas.push({
      id: mejor.promo.id,
      nombre: mejor.promo.nombre,
      descuento: Math.round(mejor.desc),
      lineas: mejor.keys,
      no_acumulable_cupon: mejor.promo.no_acumulable_cupon,
    });
    for (const k of mejor.keys) libres.delete(k);
  }
  return { total: aplicadas.reduce((a, x) => a + x.descuento, 0), aplicadas };
}

// ─── Campos personalizados del checkout ────────────────────────────────────

export function camposParaEntrega(campos: CampoCheckout[], entrega: TipoEntrega): CampoCheckout[] {
  return (campos || []).filter((c) => !c.solo_entregas?.length || c.solo_entregas.includes(entrega));
}

export function validarCampos(
  campos: CampoCheckout[],
  valores: Record<string, string> | null | undefined,
  entrega: TipoEntrega
): { ok: true; limpios: CampoExtraValor[] } | { ok: false; error: string } {
  const limpios: CampoExtraValor[] = [];
  for (const c of camposParaEntrega(campos, entrega)) {
    const v = String(valores?.[c.id] ?? '').trim().slice(0, 300);
    if (!v) {
      if (c.obligatorio) return { ok: false, error: `Completá "${c.etiqueta}"` };
      continue;
    }
    if (c.tipo === 'numero' && !/^-?\d+([.,]\d+)?$/.test(v)) return { ok: false, error: `"${c.etiqueta}" tiene que ser un número` };
    if (c.tipo === 'opciones' && !(c.opciones || []).includes(v)) return { ok: false, error: `Elegí una opción válida en "${c.etiqueta}"` };
    limpios.push({ id: c.id, etiqueta: c.etiqueta, valor: v });
  }
  return { ok: true, limpios };
}

// ─── Distancia y zonas ─────────────────────────────────────────────────────

export function distanciaKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (x: number) => (x * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Zona más chica que contiene el punto (las zonas son círculos desde el local). */
export function zonaPara(punto: { lat: number; lng: number }, origen: { lat: number; lng: number }, zonas: Zona[]): { zona: Zona | null; km: number } {
  const km = distanciaKm(origen, punto);
  const zona = [...zonas].sort((a, b) => a.radio_km - b.radio_km).find((z) => km <= z.radio_km) ?? null;
  return { zona, km };
}

// ─── Horarios (siempre en hora argentina) ──────────────────────────────────

function ahoraAR(now: Date = new Date()): { dia: DiaSemana; minutos: number; fecha: string } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TZ,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  const dias: Record<string, DiaSemana> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const h = Number(get('hour')) % 24;
  return { dia: dias[get('weekday')], minutos: h * 60 + Number(get('minute')), fecha: `${get('year')}-${get('month')}-${get('day')}` };
}

const aMin = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** ¿El horario configurado cubre este momento? Soporta turnos que cruzan medianoche. */
export function dentroDeHorario(h: Horarios, now: Date = new Date()): boolean {
  const { dia, minutos } = ahoraAR(now);
  const ayer = ((dia + 6) % 7) as DiaSemana;
  for (const t of h.turnos) {
    const d = aMin(t.desde);
    const hasta = aMin(t.hasta);
    if (d < hasta) {
      if (h.dias.includes(dia) && minutos >= d && minutos < hasta) return true;
    } else {
      // cruza medianoche: la parte de la madrugada pertenece al día anterior
      if (h.dias.includes(dia) && minutos >= d) return true;
      if (h.dias.includes(ayer) && minutos < hasta) return true;
    }
  }
  return false;
}

type CfgHorario = Pick<TiendaConfig, 'estado_manual' | 'horarios'> &
  Partial<Pick<TiendaConfig, 'pausa_hasta' | 'horarios_delivery' | 'horarios_retiro' | 'delivery_habilitado' | 'retiro_habilitado'>>;

/** Pausa temporal ("no tomamos pedidos por 30 min"): pisa todo lo demás. */
export function enPausa(cfg: Partial<Pick<TiendaConfig, 'pausa_hasta'>>, now: Date = new Date()): boolean {
  return !!cfg.pausa_hasta && new Date(cfg.pausa_hasta).getTime() > now.getTime();
}

export function estaAbierta(cfg: CfgHorario, now: Date = new Date()): boolean {
  if (enPausa(cfg, now)) return false;
  if (cfg.estado_manual === 'abierta') return true;
  if (cfg.estado_manual === 'cerrada') return false;
  if (dentroDeHorario(cfg.horarios, now)) return true;
  // Si delivery o retiro tienen horario propio, alcanza con que uno esté dentro
  return (
    (!!cfg.horarios_delivery && cfg.delivery_habilitado !== false && dentroDeHorario(cfg.horarios_delivery, now)) ||
    (!!cfg.horarios_retiro && cfg.retiro_habilitado !== false && dentroDeHorario(cfg.horarios_retiro, now))
  );
}

/** ¿Se puede pedir con esta forma de entrega ahora? */
export function entregaDisponible(cfg: CfgHorario, tipo: TipoEntrega, now: Date = new Date()): { ok: boolean; motivo?: string } {
  const habilitada = tipo === 'delivery' ? cfg.delivery_habilitado !== false : cfg.retiro_habilitado !== false;
  if (!habilitada) return { ok: false, motivo: tipo === 'delivery' ? 'El delivery no está disponible' : 'El retiro no está disponible' };
  if (enPausa(cfg, now)) return { ok: false, motivo: 'Pausamos los pedidos por un rato' };
  if (cfg.estado_manual === 'abierta') return { ok: true };
  if (cfg.estado_manual === 'cerrada') return { ok: false, motivo: 'Estamos cerrados' };
  const h = (tipo === 'delivery' ? cfg.horarios_delivery : cfg.horarios_retiro) || cfg.horarios;
  return dentroDeHorario(h, now)
    ? { ok: true }
    : { ok: false, motivo: `${tipo === 'delivery' ? 'Delivery' : 'Retiro'}: ${describirHorario(h)}` };
}

/** Noche operativa: lo pedido antes de las 6 am cuenta para el día anterior. */
export function fechaOperativa(now: Date = new Date()): string {
  return ahoraAR(new Date(now.getTime() - 6 * 3600 * 1000)).fecha;
}

const DIAS_CORTOS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

/** Próxima apertura en texto ("Hoy abrimos a las 19:00", "Abrimos mañana a las 19:00", "Abrimos el viernes a las 19:00"). */
export function proximaApertura(h: Horarios, now: Date = new Date()): string | null {
  if (!h?.dias?.length || !h?.turnos?.length) return null;
  const { dia, minutos } = ahoraAR(now);
  const inicios = h.turnos.map((t) => t.desde).sort();
  const NOMBRES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
  for (let i = 0; i < 7; i++) {
    const d = ((dia + i) % 7) as DiaSemana;
    if (!h.dias.includes(d)) continue;
    const desde = inicios.find((x) => i > 0 || aMin(x) > minutos);
    if (!desde) continue;
    if (i === 0) return `Hoy abrimos a las ${desde}`;
    if (i === 1) return `Abrimos mañana a las ${desde}`;
    return `Abrimos el ${NOMBRES[d]} a las ${desde}`;
  }
  return null;
}

export function describirHorario(h: Horarios): string {
  if (!h.dias.length || !h.turnos.length) return 'Sin horario cargado';
  const orden = [1, 2, 3, 4, 5, 6, 0].filter((d) => h.dias.includes(d as DiaSemana));
  const dias = orden.map((d) => DIAS_CORTOS[d]).join(', ');
  const turnos = h.turnos.map((t) => `${t.desde} a ${t.hasta}`).join(' y ');
  return `${dias} · ${turnos} hs`;
}

// ─── Totales ───────────────────────────────────────────────────────────────

export type CuponAplicable = {
  codigo: string;
  tipo: 'porcentaje' | 'monto' | 'envio_gratis';
  valor: number;
  minimo: number;
};

export type Totales = {
  subtotal: number;
  descuentoPromos: number;
  descuento: number;         // cupón
  cuponBloqueado: boolean;   // hay una promo que no se acumula con cupones
  envio: number;
  total: number;
  minimo: number;            // mínimo exigido (config o zona, el mayor)
  faltaParaMinimo: number;
  envioGratisPorMonto: boolean;
};

export function calcularTotales(args: {
  subtotal: number;
  tipo: 'delivery' | 'retiro';
  zona: Zona | null;
  minimoTienda: number;
  cupon?: CuponAplicable | null;
  promos?: PromoAplicada[];
}): Totales {
  const { subtotal, tipo, zona, minimoTienda, cupon } = args;
  const promos = args.promos || [];
  const descuentoPromos = Math.min(subtotal, promos.reduce((a, p) => a + p.descuento, 0));
  const cuponBloqueado = !!cupon && promos.some((p) => p.no_acumulable_cupon);
  // El mínimo se mide sobre el subtotal (con ofertas, antes de promos y cupón), como Pedix
  const minimo = Math.max(minimoTienda || 0, tipo === 'delivery' && zona ? zona.minimo || 0 : 0);
  let envio = tipo === 'delivery' && zona ? zona.costo : 0;
  const envioGratisPorMonto = !!(tipo === 'delivery' && zona?.envio_gratis_desde && subtotal >= zona.envio_gratis_desde);
  if (envioGratisPorMonto) envio = 0;

  const baseCupon = subtotal - descuentoPromos;
  let descuento = 0;
  if (cupon && !cuponBloqueado && subtotal >= (cupon.minimo || 0)) {
    if (cupon.tipo === 'porcentaje') descuento = Math.round((baseCupon * Math.min(cupon.valor, 100)) / 100);
    else if (cupon.tipo === 'monto') descuento = Math.min(cupon.valor, baseCupon);
    else if (cupon.tipo === 'envio_gratis') envio = 0;
  }

  return {
    subtotal,
    descuentoPromos,
    descuento,
    cuponBloqueado,
    envio,
    total: Math.max(0, subtotal - descuentoPromos - descuento + envio),
    minimo,
    faltaParaMinimo: Math.max(0, minimo - subtotal),
    envioGratisPorMonto,
  };
}

export function subtotalCarrito(items: ItemCarrito[], productos: Map<string, ProductoTienda>): number {
  let s = 0;
  for (const it of items) {
    const p = productos.get(it.producto_id);
    if (!p) continue;
    const l = calcularLinea(p, it.selecciones, it.cantidad, { presentacionId: it.presentacion_id });
    if (l.ok) s += l.total;
  }
  return s;
}

/** Líneas del carrito listas para el motor de promos. */
export function lineasParaPromos(items: ItemCarrito[], productos: Map<string, ProductoTienda>): LineaPromo[] {
  const out: LineaPromo[] = [];
  for (const it of items) {
    const p = productos.get(it.producto_id);
    if (!p) continue;
    const l = calcularLinea(p, it.selecciones, it.cantidad, { presentacionId: it.presentacion_id });
    if (l.ok) out.push({ key: it.key, producto_id: p.id, categoria_id: p.categoria_id, cantidad: it.cantidad, unitario: l.unitario });
  }
  return out;
}

// ─── Utilidades ────────────────────────────────────────────────────────────

/** Teléfono argentino a solo dígitos con 549 delante (formato WhatsApp). */
export function normalizarTelefono(raw: string): string {
  let d = (raw || '').replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (d.startsWith('54')) d = d.slice(2);
  if (d.startsWith('9')) d = d.slice(1);
  if (d.startsWith('0')) d = d.slice(1);
  // 341 15 1234567 → 341 1234567
  const m = /^(\d{2,4})15(\d{6,8})$/.exec(d);
  if (m && (m[1].length + m[2].length === 10)) d = m[1] + m[2];
  return d.length === 10 ? `549${d}` : d;
}

export function telefonoValido(raw: string): boolean {
  return /^549\d{10}$/.test(normalizarTelefono(raw));
}

export function linkWhatsApp(telefono: string, texto: string): string {
  return `https://wa.me/${telefono.replace(/\D/g, '')}?text=${encodeURIComponent(texto)}`;
}

export function formatPesos(n: number): string {
  return '$' + Math.round(n).toLocaleString('es-AR');
}
