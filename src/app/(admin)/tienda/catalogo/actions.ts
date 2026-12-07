'use server';

// Editor del catálogo de la tienda online: productos, opciones compartidas y
// categorías. Escribe en tablas tienda_*; los precios de pedidos ya hechos
// quedan congelados en tienda_pedido_items, así que editar acá no altera el
// historial.

import { randomUUID } from 'crypto';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { sincronizarPreciosLista } from '@/lib/productos/precios';
import type {
  CambiosMasivos,
  CatalogoAdmin,
  CategoriaInput,
  OpcionInput,
  PresentacionAdmin,
  ProductoInput,
  PromocionInput,
  Resultado,
} from './tipos';

async function exigirAdmin(): Promise<string> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
  return auth.user.id;
}

const num = (v: unknown) => (v == null ? 0 : Number(v));
const numN = (v: unknown) => (v == null || v === '' ? null : Number(v));
const stockN = (v: unknown): number | null | 'error' => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 1_000_000 ? n : 'error';
};
const ENTREGAS = ['delivery', 'retiro'];
const PAGOS = ['efectivo', 'transferencia', 'mercadopago'];
const lista = (v: unknown, permitidos: string[]): string[] | null => {
  const arr = Array.isArray(v) ? Array.from(new Set(v.filter((x) => permitidos.includes(x)))) : [];
  return arr.length && arr.length < permitidos.length ? arr : null; // todas = sin restricción
};
const texto = (v: string | null | undefined, max = 500) => {
  const t = (v || '').trim().slice(0, max);
  return t || null;
};

// ─── Lectura ───────────────────────────────────────────────────────────────

export async function obtenerCatalogoAdmin(): Promise<CatalogoAdmin> {
  await exigirAdmin();
  const admin = createAdminClient();
  const [cats, prods, opcs, items, links, sistema, pres, promos, cfg] = await Promise.all([
    admin.from('tienda_categorias').select('id, nombre, imagen_url, orden, activa').order('orden'),
    admin
      .from('tienda_productos')
      .select('id, categoria_id, nombre, descripcion, precio, precio_oferta, imagen_url, activo, sin_stock, destacado, etiqueta, orden, producto_id, grupo, solo_entregas, solo_pagos, stock, imagenes')
      .order('orden'),
    admin.from('tienda_opciones').select('id, nombre, tipo, min_sel, max_sel, permite_cantidad, orden').order('orden'),
    admin.from('tienda_opcion_items').select('id, opcion_id, nombre, precio, activo, sin_stock, stock, orden, producto_id').order('orden'),
    admin.from('tienda_producto_opciones').select('producto_id, opcion_id, orden').order('orden'),
    admin.from('productos').select('id, nombre, categoria').eq('activo', true).order('nombre'),
    admin.from('tienda_presentaciones').select('id, producto_id, nombre, precio, precio_oferta, sin_stock, stock, activa, orden, producto_id_sistema').order('orden'),
    admin.from('tienda_promociones').select('*').order('orden'),
    admin.from('tienda_config').select('mostrar_stock_desde').eq('id', 1).maybeSingle(),
  ]);
  for (const r of [cats, prods, opcs, items, links, sistema, pres, promos]) if (r.error) throw new Error(r.error.message);
  const presDe = new Map<string, PresentacionAdmin[]>();
  for (const x of pres.data || []) {
    presDe.set(x.producto_id, [
      ...(presDe.get(x.producto_id) || []),
      {
        id: x.id,
        nombre: x.nombre,
        precio: num(x.precio),
        precio_oferta: numN(x.precio_oferta),
        sin_stock: x.sin_stock,
        stock: x.stock == null ? null : Number(x.stock),
        activa: x.activa,
        producto_id_sistema: x.producto_id_sistema,
      },
    ]);
  }

  const opcionIdsDe = new Map<string, string[]>();
  const productosDeOpcion = new Map<string, string[]>();
  const nombreProd = new Map((prods.data || []).map((p: any) => [p.id, p.nombre as string]));
  for (const l of links.data || []) {
    opcionIdsDe.set(l.producto_id, [...(opcionIdsDe.get(l.producto_id) || []), l.opcion_id]);
    const n = nombreProd.get(l.producto_id);
    if (n) productosDeOpcion.set(l.opcion_id, [...(productosDeOpcion.get(l.opcion_id) || []), n]);
  }

  const conteo = new Map<string, number>();
  for (const p of prods.data || []) conteo.set(p.categoria_id, (conteo.get(p.categoria_id) || 0) + 1);

  return {
    categorias: (cats.data || []).map((c: any) => ({ ...c, cantidad_productos: conteo.get(c.id) || 0 })),
    productos: (prods.data || []).map((p: any) => ({
      ...p,
      precio: num(p.precio),
      precio_oferta: numN(p.precio_oferta),
      opcion_ids: opcionIdsDe.get(p.id) || [],
      grupo: p.grupo || null,
      solo_entregas: p.solo_entregas && p.solo_entregas.length ? p.solo_entregas : null,
      solo_pagos: p.solo_pagos && p.solo_pagos.length ? p.solo_pagos : null,
      stock: p.stock == null ? null : Number(p.stock),
      imagenes: Array.isArray(p.imagenes) ? p.imagenes : [],
      presentaciones: presDe.get(p.id) || [],
    })),
    opciones: (opcs.data || []).map((o: any) => ({
      ...o,
      items: (items.data || [])
        .filter((i: any) => i.opcion_id === o.id)
        .map((i: any) => ({ id: i.id, nombre: i.nombre, precio: num(i.precio), activo: i.activo, sin_stock: i.sin_stock, producto_id: i.producto_id, stock: i.stock == null ? null : Number(i.stock) })),
      usada_en: productosDeOpcion.get(o.id) || [],
    })),
    productosSistema: (sistema.data || []).map((p: any) => ({ id: p.id, nombre: p.nombre, categoria: p.categoria })),
    promociones: (promos.data || []).map((p: any) => ({
      id: p.id,
      nombre: p.nombre,
      tipo: p.tipo,
      valor: num(p.valor),
      n: p.n == null ? null : Number(p.n),
      m: p.m == null ? null : Number(p.m),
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
      activa: !!p.activa,
      orden: p.orden ?? 0,
    })),
    mostrarStockDesde: cfg.data?.mostrar_stock_desde == null ? 5 : Number(cfg.data.mostrar_stock_desde),
  };
}

// ─── Imágenes ──────────────────────────────────────────────────────────────

const TIPOS_IMAGEN: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export async function subirImagen(formData: FormData): Promise<Resultado<string>> {
  await exigirAdmin();
  const file = formData.get('archivo');
  const c = formData.get('carpeta');
  const carpeta = c === 'categorias' ? 'categorias' : c === 'seo' ? 'seo' : 'productos';
  if (!(file instanceof File) || file.size === 0) return { ok: false, mensaje: 'Elegí una imagen' };
  const ext = TIPOS_IMAGEN[file.type];
  if (!ext) return { ok: false, mensaje: 'La imagen tiene que ser JPG, PNG o WebP' };
  if (file.size > 5 * 1024 * 1024) return { ok: false, mensaje: 'La imagen pesa más de 5 MB. Probá con una más liviana.' };

  const admin = createAdminClient();
  const path = `${carpeta}/${randomUUID()}.${ext}`;
  const { error } = await admin.storage
    .from('tienda')
    .upload(path, Buffer.from(await file.arrayBuffer()), { contentType: file.type, cacheControl: '31536000', upsert: false });
  if (error) return { ok: false, mensaje: `No se pudo subir la imagen: ${error.message}` };
  const { data } = admin.storage.from('tienda').getPublicUrl(path);
  return { ok: true, data: data.publicUrl };
}

// ─── Productos ─────────────────────────────────────────────────────────────

export async function guardarProducto(input: ProductoInput): Promise<Resultado<string>> {
  await exigirAdmin();
  const admin = createAdminClient();

  const nombre = texto(input.nombre, 120);
  if (!nombre) return { ok: false, mensaje: 'El producto necesita un nombre' };
  if (!input.categoria_id) return { ok: false, mensaje: 'Elegí una categoría' };
  // Presentaciones (Simple / Doble / Triple…): si hay, el precio sale de cada una
  const presentaciones = (input.presentaciones || []).map((x) => ({ ...x, nombre: texto(x.nombre, 60) || '' }));
  for (const x of presentaciones) {
    if (!x.nombre) return { ok: false, mensaje: 'Cada presentación necesita un nombre' };
    if (!Number.isFinite(Number(x.precio)) || Number(x.precio) < 0) return { ok: false, mensaje: `Revisá el precio de «${x.nombre}»` };
    const of = numN(x.precio_oferta);
    if (of != null && of > 0 && of >= Number(x.precio)) return { ok: false, mensaje: `La oferta de «${x.nombre}» tiene que ser menor que su precio` };
    if (stockN(x.stock) === 'error') return { ok: false, mensaje: `Revisá el stock de «${x.nombre}»` };
  }
  if (new Set(presentaciones.map((x) => x.nombre.toLowerCase())).size !== presentaciones.length) {
    return { ok: false, mensaje: 'Hay presentaciones con el mismo nombre' };
  }
  if (presentaciones.length === 1) return { ok: false, mensaje: 'Si el producto tiene un solo precio, usá "Un solo precio" en vez de una sola presentación' };

  let precio = Number(input.precio);
  let oferta = numN(input.precio_oferta);
  if (presentaciones.length) {
    // precio de referencia (orden, listados): la más barata
    precio = Math.min(...presentaciones.map((x) => Number(x.precio)));
    oferta = null;
  }
  if (!Number.isFinite(precio) || precio < 0) return { ok: false, mensaje: 'Revisá el precio' };
  if (oferta != null) {
    if (!Number.isFinite(oferta) || oferta < 0) return { ok: false, mensaje: 'Revisá el precio de oferta' };
    if (oferta >= precio) return { ok: false, mensaje: 'El precio de oferta tiene que ser menor que el precio' };
    if (oferta === 0) oferta = null;
  }
  const stock = stockN(input.stock);
  if (stock === 'error') return { ok: false, mensaje: 'El stock tiene que ser un número entero (o vacío para no controlarlo)' };
  const imagenes = (input.imagenes || []).filter((u) => typeof u === 'string' && u.trim()).slice(0, 8).map((u) => u.slice(0, 1000));

  const fila = {
    categoria_id: input.categoria_id,
    nombre,
    descripcion: texto(input.descripcion, 1000),
    precio,
    precio_oferta: oferta,
    imagen_url: texto(input.imagen_url, 1000),
    activo: !!input.activo,
    sin_stock: !!input.sin_stock,
    destacado: !!input.destacado,
    etiqueta: texto(input.etiqueta, 30)?.toUpperCase() ?? null,
    producto_id: input.producto_id || null,
    grupo: texto(input.grupo, 40),
    solo_entregas: lista(input.solo_entregas, ENTREGAS),
    solo_pagos: lista(input.solo_pagos, PAGOS),
    stock: presentaciones.length ? null : stock,
    imagenes,
  };

  let id = input.id;
  if (id) {
    const { error } = await admin.from('tienda_productos').update(fila).eq('id', id);
    if (error) return { ok: false, mensaje: error.message };
  } else {
    const { data: ultimo } = await admin
      .from('tienda_productos')
      .select('orden')
      .eq('categoria_id', input.categoria_id)
      .order('orden', { ascending: false })
      .limit(1);
    const { data, error } = await admin
      .from('tienda_productos')
      .insert({ ...fila, orden: (ultimo?.[0]?.orden ?? -1) + 1 })
      .select('id')
      .single();
    if (error || !data) return { ok: false, mensaje: error?.message || 'No se pudo crear' };
    id = data.id as string;
  }

  // Opciones vinculadas: se reemplazan con el orden elegido
  const opcionIds = Array.from(new Set(input.opcion_ids || []));
  const { error: errDel } = await admin.from('tienda_producto_opciones').delete().eq('producto_id', id);
  if (errDel) return { ok: false, mensaje: errDel.message };
  if (opcionIds.length) {
    const { error: errIns } = await admin
      .from('tienda_producto_opciones')
      .insert(opcionIds.map((opcion_id, orden) => ({ producto_id: id, opcion_id, orden })));
    if (errIns) return { ok: false, mensaje: errIns.message };
  }

  // Presentaciones: actualizar, crear, borrar las quitadas (los pedidos guardan
  // el nombre congelado, así que borrar no rompe el historial)
  const { data: presActuales } = await admin.from('tienda_presentaciones').select('id').eq('producto_id', id);
  const conservar = new Set(presentaciones.filter((x) => x.id).map((x) => x.id!));
  const borrarPres = (presActuales || []).map((x: any) => x.id as string).filter((x) => !conservar.has(x));
  if (borrarPres.length) {
    const { error } = await admin.from('tienda_presentaciones').delete().in('id', borrarPres);
    if (error) return { ok: false, mensaje: error.message };
  }
  for (let orden = 0; orden < presentaciones.length; orden++) {
    const x = presentaciones[orden];
    const st = stockN(x.stock);
    const f = {
      producto_id: id,
      nombre: x.nombre,
      precio: Number(x.precio),
      precio_oferta: numN(x.precio_oferta) || null,
      sin_stock: !!x.sin_stock,
      stock: st === 'error' ? null : st,
      activa: x.activa !== false,
      producto_id_sistema: x.producto_id_sistema || null,
      orden,
    };
    const { error } = x.id ? await admin.from('tienda_presentaciones').update(f).eq('id', x.id) : await admin.from('tienda_presentaciones').insert(f);
    if (error) return { ok: false, mensaje: error.message };
  }
  await sincronizarPreciosLista(createAdminClient()).catch(() => undefined); // precio de lista de Productos = precio de la tienda
  return { ok: true, data: id };
}

/** Stock controlado: número (≥0) o null para dejar de controlarlo. */
export async function cambiarStock(tabla: 'producto' | 'presentacion' | 'item', id: string, stock: number | null): Promise<Resultado> {
  await exigirAdmin();
  const st = stockN(stock);
  if (st === 'error') return { ok: false, mensaje: 'El stock tiene que ser un número entero' };
  const t = tabla === 'producto' ? 'tienda_productos' : tabla === 'presentacion' ? 'tienda_presentaciones' : 'tienda_opcion_items';
  if (!['producto', 'presentacion', 'item'].includes(tabla)) return { ok: false, mensaje: 'Tabla inválida' };
  const { error } = await createAdminClient().from(t).update({ stock: st }).eq('id', id);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}

export async function cambiarFlagProducto(
  id: string,
  campo: 'activo' | 'sin_stock' | 'destacado',
  valor: boolean
): Promise<Resultado> {
  await exigirAdmin();
  if (!['activo', 'sin_stock', 'destacado'].includes(campo)) return { ok: false, mensaje: 'Campo inválido' };
  const { error } = await createAdminClient().from('tienda_productos').update({ [campo]: valor }).eq('id', id);
  if (!error && campo === 'activo' && valor) await sincronizarPreciosLista(createAdminClient()).catch(() => undefined);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}

/** Guarda el orden de una lista (productos de una categoría o categorías). */
export async function reordenar(tabla: 'productos' | 'categorias' | 'opciones', ids: string[]): Promise<Resultado> {
  await exigirAdmin();
  const t = tabla === 'productos' ? 'tienda_productos' : tabla === 'categorias' ? 'tienda_categorias' : 'tienda_opciones';
  const admin = createAdminClient();
  const res = await Promise.all(ids.map((id, orden) => admin.from(t).update({ orden }).eq('id', id)));
  const err = res.find((r) => r.error);
  return err?.error ? { ok: false, mensaje: err.error.message } : { ok: true };
}

export async function duplicarProducto(id: string): Promise<Resultado<string>> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data: p } = await admin.from('tienda_productos').select('*').eq('id', id).single();
  if (!p) return { ok: false, mensaje: 'Producto no encontrado' };
  const { data: links } = await admin.from('tienda_producto_opciones').select('opcion_id, orden').eq('producto_id', id).order('orden');
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id: _id, created_at: _c, ...resto } = p;
  const { data: nuevo, error } = await admin
    .from('tienda_productos')
    .insert({ ...resto, nombre: `${p.nombre} (copia)`.slice(0, 120), activo: false, orden: (p.orden ?? 0) + 1 })
    .select('id')
    .single();
  if (error || !nuevo) return { ok: false, mensaje: error?.message || 'No se pudo duplicar' };
  if (links?.length) {
    await admin.from('tienda_producto_opciones').insert(links.map((l: any) => ({ ...l, producto_id: nuevo.id })));
  }
  const { data: pres } = await admin.from('tienda_presentaciones').select('*').eq('producto_id', id).order('orden');
  if (pres?.length) {
    await admin.from('tienda_presentaciones').insert(
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      pres.map(({ id: _i, created_at: _c, ...r }: any) => ({ ...r, producto_id: nuevo.id }))
    );
  }
  await sincronizarPreciosLista(createAdminClient()).catch(() => undefined); // precio de lista de Productos = precio de la tienda
  return { ok: true, data: nuevo.id };
}

export async function eliminarProducto(id: string): Promise<Resultado> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { count } = await admin.from('tienda_pedido_items').select('id', { count: 'exact', head: true }).eq('tienda_producto_id', id);
  if ((count || 0) > 0) {
    return { ok: false, mensaje: 'Este producto ya tiene pedidos. En vez de borrarlo, ocultalo (desactivá "Visible") así queda el historial.' };
  }
  const { error } = await admin.from('tienda_productos').delete().eq('id', id);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}

// ─── Opciones compartidas ──────────────────────────────────────────────────

export async function guardarOpcion(input: OpcionInput): Promise<Resultado<string>> {
  await exigirAdmin();
  const admin = createAdminClient();

  const nombre = texto(input.nombre, 80);
  if (!nombre) return { ok: false, mensaje: 'La opción necesita un nombre' };
  const min = Math.max(0, Math.floor(Number(input.min_sel) || 0));
  const max = input.max_sel == null ? null : Math.floor(Number(input.max_sel));
  if (max != null && (!Number.isFinite(max) || max < 1)) return { ok: false, mensaje: 'El máximo tiene que ser 1 o más (o vacío para sin tope)' };
  if (max != null && min > max) return { ok: false, mensaje: 'El mínimo no puede ser mayor que el máximo' };
  const items = (input.items || []).map((i) => ({ ...i, nombre: texto(i.nombre, 80) || '' }));
  if (items.length === 0) return { ok: false, mensaje: 'Agregá al menos un ítem' };
  if (items.some((i) => !i.nombre)) return { ok: false, mensaje: 'Todos los ítems necesitan nombre' };
  if (items.some((i) => !Number.isFinite(Number(i.precio)) || Number(i.precio) < 0)) return { ok: false, mensaje: 'Revisá los precios de los ítems' };
  if (min > items.filter((i) => i.activo).length) return { ok: false, mensaje: 'El mínimo es mayor que la cantidad de ítems activos' };

  const fila = { nombre, tipo: input.tipo === 'personalizacion' ? 'personalizacion' : 'extra', min_sel: min, max_sel: max, permite_cantidad: !!input.permite_cantidad };

  let id = input.id;
  if (id) {
    const { error } = await admin.from('tienda_opciones').update(fila).eq('id', id);
    if (error) return { ok: false, mensaje: error.message };
  } else {
    const { data: ultimo } = await admin.from('tienda_opciones').select('orden').order('orden', { ascending: false }).limit(1);
    const { data, error } = await admin
      .from('tienda_opciones')
      .insert({ ...fila, orden: (ultimo?.[0]?.orden ?? -1) + 1 })
      .select('id')
      .single();
    if (error || !data) return { ok: false, mensaje: error?.message || 'No se pudo crear' };
    id = data.id as string;
  }

  // Ítems: actualizar existentes, crear nuevos, borrar los quitados. Los
  // pedidos guardan los ítems congelados en JSON, así que borrar es seguro.
  const { data: actuales } = await admin.from('tienda_opcion_items').select('id').eq('opcion_id', id);
  const conservar = new Set(items.filter((i) => i.id).map((i) => i.id!));
  const borrar = (actuales || []).map((a: any) => a.id as string).filter((x) => !conservar.has(x));
  if (borrar.length) {
    const { error } = await admin.from('tienda_opcion_items').delete().in('id', borrar);
    if (error) return { ok: false, mensaje: error.message };
  }
  for (let orden = 0; orden < items.length; orden++) {
    const i = items[orden];
    const f = {
      opcion_id: id,
      nombre: i.nombre,
      precio: Number(i.precio),
      activo: !!i.activo,
      sin_stock: !!i.sin_stock,
      producto_id: i.producto_id || null,
      stock: stockN(i.stock) === 'error' ? null : (stockN(i.stock) as number | null),
      orden,
    };
    const { error } = i.id
      ? await admin.from('tienda_opcion_items').update(f).eq('id', i.id)
      : await admin.from('tienda_opcion_items').insert(f);
    if (error) return { ok: false, mensaje: error.message };
  }
  await sincronizarPreciosLista(createAdminClient()).catch(() => undefined); // precio de lista de Productos = precio de la tienda
  return { ok: true, data: id };
}

export async function eliminarOpcion(id: string): Promise<Resultado> {
  await exigirAdmin();
  const { error } = await createAdminClient().from('tienda_opciones').delete().eq('id', id);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}

export async function cambiarStockItem(id: string, sinStock: boolean): Promise<Resultado> {
  await exigirAdmin();
  const { error } = await createAdminClient().from('tienda_opcion_items').update({ sin_stock: sinStock }).eq('id', id);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}

// ─── Categorías ────────────────────────────────────────────────────────────

export async function guardarCategoria(input: CategoriaInput): Promise<Resultado<string>> {
  await exigirAdmin();
  const admin = createAdminClient();
  const nombre = texto(input.nombre, 60);
  if (!nombre) return { ok: false, mensaje: 'La categoría necesita un nombre' };
  const fila = { nombre, imagen_url: texto(input.imagen_url, 1000), activa: !!input.activa };
  if (input.id) {
    const { error } = await admin.from('tienda_categorias').update(fila).eq('id', input.id);
    return error ? { ok: false, mensaje: error.message } : { ok: true, data: input.id };
  }
  const { data: ultimo } = await admin.from('tienda_categorias').select('orden').order('orden', { ascending: false }).limit(1);
  const { data, error } = await admin
    .from('tienda_categorias')
    .insert({ ...fila, orden: (ultimo?.[0]?.orden ?? -1) + 1 })
    .select('id')
    .single();
  return error || !data ? { ok: false, mensaje: error?.message || 'No se pudo crear' } : { ok: true, data: data.id };
}

export async function eliminarCategoria(id: string): Promise<Resultado> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { count } = await admin.from('tienda_productos').select('id', { count: 'exact', head: true }).eq('categoria_id', id);
  if ((count || 0) > 0) return { ok: false, mensaje: 'La categoría tiene productos. Movelos a otra o borralos primero.' };
  const { error } = await admin.from('tienda_categorias').delete().eq('id', id);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}

// ─── Promociones automáticas ───────────────────────────────────────────────

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

export async function guardarPromocion(input: PromocionInput): Promise<Resultado<string>> {
  await exigirAdmin();
  const admin = createAdminClient();
  const nombre = texto(input.nombre, 80);
  if (!nombre) return { ok: false, mensaje: 'La promo necesita un nombre (lo ve el cliente en el carrito)' };
  if (!['porcentaje', 'monto', 'nxm'].includes(input.tipo)) return { ok: false, mensaje: 'Tipo de promo inválido' };
  const valor = Number(input.valor) || 0;
  let n: number | null = null;
  let m: number | null = null;
  if (input.tipo === 'porcentaje' && (valor <= 0 || valor > 100)) return { ok: false, mensaje: 'El porcentaje tiene que estar entre 1 y 100' };
  if (input.tipo === 'monto' && valor <= 0) return { ok: false, mensaje: 'Indicá cuánto se descuenta por unidad' };
  if (input.tipo === 'nxm') {
    n = Math.floor(Number(input.n));
    m = Math.floor(Number(input.m));
    if (!(n >= 2) || !(m >= 1) || m >= n) return { ok: false, mensaje: 'En una promo NxM, "llevás" tiene que ser mayor que "pagás" (ej. 2x1, 3x2)' };
  }
  if (!['todo', 'categorias', 'productos'].includes(input.aplica)) return { ok: false, mensaje: 'Elegí a qué aplica' };
  const ids = input.aplica === 'todo' ? [] : Array.from(new Set(input.ids || []));
  if (input.aplica !== 'todo' && ids.length === 0) return { ok: false, mensaje: 'Elegí al menos un producto o categoría' };
  const desde = input.desde && FECHA.test(input.desde) ? input.desde : null;
  const hasta = input.hasta && FECHA.test(input.hasta) ? input.hasta : null;
  if (desde && hasta && desde > hasta) return { ok: false, mensaje: 'La fecha de inicio es posterior a la de fin' };
  const hd = input.hora_desde && HHMM.test(input.hora_desde) ? input.hora_desde : null;
  const hh = input.hora_hasta && HHMM.test(input.hora_hasta) ? input.hora_hasta : null;
  if (!!hd !== !!hh) return { ok: false, mensaje: 'Completá las dos horas (desde y hasta) o ninguna' };
  const dias = Array.isArray(input.dias) ? Array.from(new Set(input.dias.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))) : [];

  const fila = {
    nombre,
    tipo: input.tipo,
    valor: input.tipo === 'nxm' ? 0 : valor,
    n,
    m,
    aplica: input.aplica,
    ids,
    dias: dias.length && dias.length < 7 ? dias : null,
    hora_desde: hd,
    hora_hasta: hh,
    desde,
    hasta,
    solo_entregas: lista(input.solo_entregas, ENTREGAS),
    no_acumulable_cupon: !!input.no_acumulable_cupon,
    etiqueta: texto(input.etiqueta, 16),
    activa: input.activa !== false,
  };
  if (input.id) {
    const { error } = await admin.from('tienda_promociones').update(fila).eq('id', input.id);
    return error ? { ok: false, mensaje: error.message } : { ok: true, data: input.id };
  }
  const { data: ultimo } = await admin.from('tienda_promociones').select('orden').order('orden', { ascending: false }).limit(1);
  const { data, error } = await admin
    .from('tienda_promociones')
    .insert({ ...fila, orden: (ultimo?.[0]?.orden ?? -1) + 1 })
    .select('id')
    .single();
  return error || !data ? { ok: false, mensaje: error?.message || 'No se pudo crear' } : { ok: true, data: data.id };
}

export async function cambiarPromoActiva(id: string, activa: boolean): Promise<Resultado> {
  await exigirAdmin();
  const { error } = await createAdminClient().from('tienda_promociones').update({ activa }).eq('id', id);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}

export async function eliminarPromocion(id: string): Promise<Resultado> {
  await exigirAdmin();
  // Los pedidos guardan la promo congelada (nombre y descuento): borrar es seguro
  const { error } = await createAdminClient().from('tienda_promociones').delete().eq('id', id);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}

// ─── Edición masiva ────────────────────────────────────────────────────────
// Recibe solo lo que cambió. Valida TODO antes de escribir nada; si una fila
// falla al escribir, informa cuántas quedaron aplicadas.

export async function guardarCambiosMasivos(c: CambiosMasivos): Promise<Resultado<{ aplicados: number }>> {
  await exigirAdmin();
  const admin = createAdminClient();
  const prods = (c.productos || []).slice(0, 2000);
  const pres = (c.presentaciones || []).slice(0, 2000);
  if (!prods.length && !pres.length) return { ok: false, mensaje: 'No hay cambios para guardar' };

  const { data: cats } = await admin.from('tienda_categorias').select('id');
  const catIds = new Set((cats || []).map((x: any) => x.id));
  const { data: actualesP } = await admin.from('tienda_productos').select('id, precio, precio_oferta').in('id', prods.map((x) => x.id));
  const { data: actualesPr } = await admin.from('tienda_presentaciones').select('id, precio, precio_oferta').in('id', pres.map((x) => x.id));
  const mapP = new Map((actualesP || []).map((x: any) => [x.id, x]));
  const mapPr = new Map((actualesPr || []).map((x: any) => [x.id, x]));

  const validarPrecio = (actual: any, x: { precio?: number; precio_oferta?: number | null }, nombre: string): string | null => {
    const precio = x.precio !== undefined ? Number(x.precio) : num(actual?.precio);
    const of = x.precio_oferta !== undefined ? numN(x.precio_oferta) : numN(actual?.precio_oferta);
    if (!Number.isFinite(precio) || precio < 0) return `Precio inválido en ${nombre}`;
    if (of != null && of > 0 && of >= precio) return `En ${nombre} la oferta tiene que ser menor que el precio`;
    return null;
  };

  const filasP: { id: string; f: Record<string, unknown> }[] = [];
  for (const x of prods) {
    const actual = mapP.get(x.id);
    if (!actual) return { ok: false, mensaje: 'Uno de los productos ya no existe. Recargá la página.' };
    const err = validarPrecio(actual, x, 'un producto');
    if (err) return { ok: false, mensaje: err };
    const f: Record<string, unknown> = {};
    if (x.precio !== undefined) f.precio = Number(x.precio);
    if (x.precio_oferta !== undefined) f.precio_oferta = numN(x.precio_oferta) || null;
    if (x.activo !== undefined) f.activo = !!x.activo;
    if (x.sin_stock !== undefined) f.sin_stock = !!x.sin_stock;
    if (x.stock !== undefined) {
      const st = stockN(x.stock);
      if (st === 'error') return { ok: false, mensaje: 'Hay un stock inválido' };
      f.stock = st;
    }
    if (x.categoria_id !== undefined) {
      if (!catIds.has(x.categoria_id)) return { ok: false, mensaje: 'Categoría inválida' };
      f.categoria_id = x.categoria_id;
    }
    if (Object.keys(f).length) filasP.push({ id: x.id, f });
  }
  const filasPr: { id: string; f: Record<string, unknown> }[] = [];
  for (const x of pres) {
    const actual = mapPr.get(x.id);
    if (!actual) return { ok: false, mensaje: 'Una de las presentaciones ya no existe. Recargá la página.' };
    const err = validarPrecio(actual, x, 'una presentación');
    if (err) return { ok: false, mensaje: err };
    const f: Record<string, unknown> = {};
    if (x.precio !== undefined) f.precio = Number(x.precio);
    if (x.precio_oferta !== undefined) f.precio_oferta = numN(x.precio_oferta) || null;
    if (x.sin_stock !== undefined) f.sin_stock = !!x.sin_stock;
    if (x.activa !== undefined) f.activa = !!x.activa;
    if (x.stock !== undefined) {
      const st = stockN(x.stock);
      if (st === 'error') return { ok: false, mensaje: 'Hay un stock inválido' };
      f.stock = st;
    }
    if (Object.keys(f).length) filasPr.push({ id: x.id, f });
  }

  let aplicados = 0;
  for (const { id, f } of filasP) {
    const { error } = await admin.from('tienda_productos').update(f).eq('id', id);
    if (error) return { ok: false, mensaje: `Se aplicaron ${aplicados} cambios y falló uno: ${error.message}` };
    aplicados++;
  }
  for (const { id, f } of filasPr) {
    const { error } = await admin.from('tienda_presentaciones').update(f).eq('id', id);
    if (error) return { ok: false, mensaje: `Se aplicaron ${aplicados} cambios y falló uno: ${error.message}` };
    aplicados++;
  }
  // Mantener el precio de referencia del producto = presentación más barata
  const tocados = new Set<string>();
  if (filasPr.length) {
    const { data } = await admin.from('tienda_presentaciones').select('producto_id').in('id', filasPr.map((x) => x.id));
    for (const r of data || []) tocados.add(r.producto_id);
  }
  for (const pid of tocados) {
    const { data } = await admin.from('tienda_presentaciones').select('precio').eq('producto_id', pid);
    if (data?.length) await admin.from('tienda_productos').update({ precio: Math.min(...data.map((r: any) => num(r.precio))) }).eq('id', pid);
  }
  await sincronizarPreciosLista(createAdminClient()).catch(() => undefined); // precio de lista de Productos = precio de la tienda
  return { ok: true, data: { aplicados } };
}
