// Lectura de datos de la tienda con el cliente admin (service role).
// Módulo de servidor sin 'use server': lo importan las server actions
// públicas (tienda, seguimiento, cadete) y las del panel.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { CampoCheckout, CategoriaTienda, Horarios, Opcion, Presentacion, ProductoTienda, Promocion, TiendaConfig, Zona } from './tipos';

const num = (v: unknown) => (v == null ? 0 : Number(v));
const numN = (v: unknown) => (v == null ? null : Number(v));
const intN = (v: unknown) => (v == null ? null : Math.floor(Number(v)));

function horariosValidos(h: unknown): Horarios | null {
  if (!h || typeof h !== 'object') return null;
  const x = h as Horarios;
  return Array.isArray(x.dias) && Array.isArray(x.turnos) ? x : null;
}

export async function cargarConfig(admin: SupabaseClient): Promise<TiendaConfig> {
  const { data, error } = await admin.from('tienda_config').select('*').eq('id', 1).single();
  if (error || !data) throw new Error('Falta la configuración de la tienda');
  // El token del modo prueba nunca sale del servidor (la config viaja al navegador)
  const { prueba_token: _secreto, prueba_rapida_token: _secreto2, ...publica } = data as Record<string, unknown> & { prueba_token?: string; prueba_rapida_token?: string };
  return {
    ...(publica as any),
    lat: Number(data.lat),
    lng: Number(data.lng),
    minimo_compra: num(data.minimo_compra),
    demora_min: num(data.demora_min),
    envio_modo: data.envio_modo === 'radio' ? 'radio' : 'ruta',
    envio_max_km: data.envio_max_km == null ? null : Number(data.envio_max_km),
    google_activo: !!process.env.GOOGLE_MAPS_API_KEY,
    requiere_confirmacion: (data as any).requiere_confirmacion !== false,
    sellos_activo: (data as any).sellos_activo !== false,
    sellos_meta: Number((data as any).sellos_meta) || 7,
    sellos_premios: Array.isArray((data as any).sellos_premios) ? (data as any).sellos_premios : [],
    sellos_minimo: num((data as any).sellos_minimo),
    sellos_desde: (data as any).sellos_desde || '2000-01-01',
    // MercadoPago solo si además hay credenciales en el servidor
    pago_mercadopago: !!data.pago_mercadopago && !!process.env.MP_ACCESS_TOKEN,
    mostrar_stock_desde: data.mostrar_stock_desde == null ? 5 : Number(data.mostrar_stock_desde),
    campos_checkout: Array.isArray(data.campos_checkout) ? (data.campos_checkout as CampoCheckout[]) : [],
    horarios_delivery: horariosValidos(data.horarios_delivery),
    horarios_retiro: horariosValidos(data.horarios_retiro),
    pausa_hasta: data.pausa_hasta ?? null,
    pausa_motivo: data.pausa_motivo ?? null,
    seo_titulo: data.seo_titulo ?? null,
    seo_descripcion: data.seo_descripcion ?? null,
    og_imagen: data.og_imagen ?? null,
  } as TiendaConfig;
}

export async function cargarZonas(admin: SupabaseClient): Promise<Zona[]> {
  const { data, error } = await admin
    .from('tienda_zonas')
    .select('id, nombre, radio_km, costo, minimo, envio_gratis_desde, viajes')
    .eq('activa', true)
    .order('radio_km');
  if (error) throw new Error(error.message);
  return (data || []).map((z: any) => ({
    id: z.id,
    nombre: z.nombre,
    radio_km: num(z.radio_km),
    costo: num(z.costo),
    minimo: num(z.minimo),
    envio_gratis_desde: numN(z.envio_gratis_desde),
    viajes: num(z.viajes),
  }));
}

/** Promociones activas (la vigencia por día/hora se evalúa en calculo.ts). */
export async function cargarPromociones(admin: SupabaseClient): Promise<Promocion[]> {
  const { data, error } = await admin.from('tienda_promociones').select('*').eq('activa', true).order('orden');
  if (error) throw new Error(error.message);
  return (data || []).map((p: any) => ({
    id: p.id,
    nombre: p.nombre,
    tipo: p.tipo,
    valor: num(p.valor),
    n: intN(p.n),
    m: intN(p.m),
    aplica: p.aplica,
    ids: p.ids || [],
    dias: p.dias && p.dias.length ? p.dias : null,
    hora_desde: p.hora_desde || null,
    hora_hasta: p.hora_hasta || null,
    desde: p.desde || null,
    hasta: p.hasta || null,
    solo_entregas: p.solo_entregas && p.solo_entregas.length ? p.solo_entregas : null,
    no_acumulable_cupon: !!p.no_acumulable_cupon,
    etiqueta: p.etiqueta || null,
  }));
}

export type CatalogoCompleto = {
  categorias: CategoriaTienda[];
  // Para el servidor: vínculo a productos con receta
  productoSistema: Map<string, string | null>;      // tienda_producto_id → productos.id
  itemSistema: Map<string, string | null>;          // opcion_item_id → productos.id
  presentacionSistema: Map<string, string | null>;  // presentacion_id → productos.id
};

/**
 * Catálogo visible en la tienda. `incluirInactivos` lo usa el mostrador/panel.
 * Las categorías vacías no se devuelven. Stock 0 cuenta como "sin stock".
 */
export async function cargarCatalogo(admin: SupabaseClient, incluirInactivos = false): Promise<CatalogoCompleto> {
  const [cats, prods, opcs, items, links, pres] = await Promise.all([
    admin.from('tienda_categorias').select('id, nombre, imagen_url, orden, activa').order('orden'),
    admin
      .from('tienda_productos')
      .select('id, categoria_id, nombre, descripcion, precio, precio_oferta, imagen_url, activo, sin_stock, destacado, etiqueta, orden, producto_id, grupo, solo_entregas, solo_pagos, stock, imagenes')
      .order('orden'),
    admin.from('tienda_opciones').select('id, nombre, tipo, min_sel, max_sel, permite_cantidad, orden').order('orden'),
    admin.from('tienda_opcion_items').select('id, opcion_id, nombre, precio, activo, sin_stock, stock, orden, producto_id').order('orden'),
    admin.from('tienda_producto_opciones').select('producto_id, opcion_id, orden').order('orden'),
    admin.from('tienda_presentaciones').select('id, producto_id, nombre, precio, precio_oferta, sin_stock, stock, activa, orden, producto_id_sistema').order('orden'),
  ]);
  for (const r of [cats, prods, opcs, items, links, pres]) if (r.error) throw new Error(r.error.message);

  const itemSistema = new Map<string, string | null>();
  const opciones = new Map<string, Opcion>();
  for (const o of opcs.data || []) {
    opciones.set(o.id, {
      id: o.id,
      nombre: o.nombre,
      tipo: o.tipo,
      min_sel: o.min_sel,
      max_sel: o.max_sel,
      permite_cantidad: o.permite_cantidad,
      items: [],
    });
  }
  for (const it of items.data || []) {
    itemSistema.set(it.id, it.producto_id);
    if (!it.activo) continue;
    const stock = intN(it.stock);
    opciones.get(it.opcion_id)?.items.push({ id: it.id, nombre: it.nombre, precio: num(it.precio), sin_stock: it.sin_stock || stock === 0, stock });
  }

  const opcionesDe = new Map<string, Opcion[]>();
  for (const l of links.data || []) {
    const o = opciones.get(l.opcion_id);
    if (!o || o.items.length === 0) continue;
    const arr = opcionesDe.get(l.producto_id) || [];
    arr.push(o);
    opcionesDe.set(l.producto_id, arr);
  }

  const presentacionSistema = new Map<string, string | null>();
  const presentacionesDe = new Map<string, Presentacion[]>();
  for (const x of pres.data || []) {
    presentacionSistema.set(x.id, x.producto_id_sistema);
    if (!x.activa) continue;
    const stock = intN(x.stock);
    const arr = presentacionesDe.get(x.producto_id) || [];
    arr.push({ id: x.id, nombre: x.nombre, precio: num(x.precio), precio_oferta: numN(x.precio_oferta), sin_stock: x.sin_stock || stock === 0, stock });
    presentacionesDe.set(x.producto_id, arr);
  }

  const productoSistema = new Map<string, string | null>();
  const porCat = new Map<string, ProductoTienda[]>();
  for (const p of prods.data || []) {
    productoSistema.set(p.id, p.producto_id);
    if (!incluirInactivos && !p.activo) continue;
    const stock = intN(p.stock);
    const arr = porCat.get(p.categoria_id) || [];
    arr.push({
      id: p.id,
      categoria_id: p.categoria_id,
      nombre: p.nombre,
      descripcion: p.descripcion,
      precio: num(p.precio),
      precio_oferta: numN(p.precio_oferta),
      imagen_url: p.imagen_url,
      sin_stock: p.sin_stock || stock === 0,
      destacado: p.destacado,
      etiqueta: p.etiqueta,
      opciones: opcionesDe.get(p.id) || [],
      grupo: p.grupo || null,
      solo_entregas: p.solo_entregas && p.solo_entregas.length ? p.solo_entregas : null,
      solo_pagos: p.solo_pagos && p.solo_pagos.length ? p.solo_pagos : null,
      stock,
      imagenes: Array.isArray(p.imagenes) ? p.imagenes.filter(Boolean) : [],
      presentaciones: presentacionesDe.get(p.id) || [],
    });
    porCat.set(p.categoria_id, arr);
  }

  const categorias: CategoriaTienda[] = (cats.data || [])
    .filter((c: any) => incluirInactivos || c.activa)
    .map((c: any) => ({ id: c.id, nombre: c.nombre, imagen_url: c.imagen_url, productos: porCat.get(c.id) || [] }))
    .filter((c) => c.productos.length > 0);

  return { categorias, productoSistema, itemSistema, presentacionSistema };
}

/** Primer usuario admin activo: autor técnico de los volcados automáticos. */
export async function adminPorDefecto(admin: SupabaseClient): Promise<string> {
  const { data } = await admin.from('usuarios').select('id').eq('rol', 'admin').eq('activo', true).order('created_at').limit(1);
  if (!data?.[0]) throw new Error('No hay usuario admin para registrar el volcado');
  return data[0].id;
}

/** ¿Este token habilita el modo prueba? (solo servidor) */
export async function esTokenPrueba(admin: SupabaseClient, token: string | null | undefined): Promise<boolean> {
  return (await tipoPrueba(admin, token)) != null;
}

/** 'dia' = Día de prueba (pedidos hasta borrar a mano) · 'rapida' = tienda de pruebas (se borran a los 5 min). */
export async function tipoPrueba(admin: SupabaseClient, token: string | null | undefined): Promise<'dia' | 'rapida' | null> {
  if (!token || !/^[A-Za-z0-9]{16,64}$/.test(token)) return null;
  const { data } = await admin.from('tienda_config').select('*').eq('id', 1).single();
  if (data?.prueba_token && data.prueba_token === token) return 'dia';
  if ((data as any)?.prueba_rapida_token && (data as any).prueba_rapida_token === token) return 'rapida';
  return null;
}

/** Minutos que vive un pedido de la tienda de pruebas. */
export const MINUTOS_PRUEBA_RAPIDA = 5;
