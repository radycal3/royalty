// Núcleo de pedidos de la tienda: creación (con precios recalculados en el
// servidor), transiciones de estado y volcado al sistema de costos.
// Sin 'use server'. Recibe el cliente admin ya construido; la autorización
// (admin con sesión, cadete con token, cliente anónimo) la hace el caller.

import type { SupabaseClient } from '@supabase/supabase-js';
import { randomBytes } from 'crypto';
import { importarPedidosCore } from '@/lib/import/importar-core';
import type { PedidoParsed } from '@/lib/utils/pedix-parser';
import { cotizarEnvio } from './envio';
import { estadoSellos } from './sellos';
import { cargarCatalogo, cargarConfig, cargarPromociones, cargarZonas, adminPorDefecto } from './datos';
import {
  calcularLinea,
  calcularPromos,
  calcularTotales,
  enPausa,
  entregaDisponible,
  errorCondiciones,
  estaAbierta,
  validarCampos,
  fechaOperativa,
  normalizarTelefono,
  telefonoValido,
  type CuponAplicable,
  type LineaPromo,
} from './calculo';
import type { EstadoPedido, ItemCarrito, MedioPago, OpcionCongelada, TipoEntrega } from './tipos';

export type NuevoPedidoInput = {
  items: ItemCarrito[];
  tipo_entrega: TipoEntrega;
  cliente_nombre: string;
  cliente_telefono: string;
  direccion?: string;
  referencia?: string;
  lat?: number | null;
  lng?: number | null;
  medio_pago: MedioPago;
  paga_con?: number | null;
  cupon?: string | null;
  nota?: string;
  campos_extra?: Record<string, string>;
  /** Club Royalty: burger elegida de regalo (solo si le toca) */
  premio_producto_id?: string | null;
  // honeypot anti-bots: si viene con texto, se descarta en silencio
  website?: string;
};

export type ResultadoCrear =
  | { ok: true; id: string; codigo: string; numero: number; total: number }
  | { ok: false; mensaje: string };

function codigoPublico(): string {
  // 10 caracteres sin ambigüedades (sin 0/O/1/I/L): imposible de adivinar
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(10);
  return Array.from(bytes, (b) => abc[b % abc.length]).join('');
}

// ─── Cupones ───────────────────────────────────────────────────────────────

export async function evaluarCupon(
  admin: SupabaseClient,
  codigo: string,
  subtotal: number,
  telefono?: string
): Promise<{ ok: true; cupon: CuponAplicable; descripcion: string | null } | { ok: false; mensaje: string }> {
  const c = (codigo || '').trim();
  if (!c) return { ok: false, mensaje: 'Ingresá un código' };
  const { data } = await admin.from('tienda_cupones').select('*').ilike('codigo', c).maybeSingle();
  if (!data || !data.activo) return { ok: false, mensaje: 'Ese cupón no existe o no está activo' };
  const hoy = fechaOperativa();
  if (data.desde && hoy < data.desde) return { ok: false, mensaje: 'Ese cupón todavía no está vigente' };
  if (data.hasta && hoy > data.hasta) return { ok: false, mensaje: 'Ese cupón ya venció' };
  if (data.usos_max != null && data.usos >= data.usos_max) return { ok: false, mensaje: 'Ese cupón ya se usó el máximo de veces' };
  if (subtotal < Number(data.minimo || 0)) {
    return { ok: false, mensaje: `Ese cupón es para compras desde $${Math.round(Number(data.minimo)).toLocaleString('es-AR')}` };
  }
  if (data.un_uso_por_cliente && telefono) {
    const tel = normalizarTelefono(telefono);
    const { count } = await admin
      .from('tienda_pedidos')
      .select('id', { count: 'exact', head: true })
      .eq('cliente_telefono', tel)
      .ilike('cupon_codigo', data.codigo)
      .neq('estado', 'cancelado');
    if ((count || 0) > 0) return { ok: false, mensaje: 'Ya usaste este cupón' };
  }
  return {
    ok: true,
    cupon: { codigo: data.codigo, tipo: data.tipo, valor: Number(data.valor), minimo: Number(data.minimo || 0) },
    descripcion: data.descripcion,
  };
}

// ─── Crear pedido ──────────────────────────────────────────────────────────

export async function crearPedidoTienda(
  admin: SupabaseClient,
  input: NuevoPedidoInput,
  opts: { origen: 'web' | 'mostrador'; prueba?: boolean; expiraMin?: number }
): Promise<ResultadoCrear> {
  if (input.website) return { ok: false, mensaje: 'No se pudo enviar el pedido' };

  const [config, zonas, catalogo, promos] = await Promise.all([
    cargarConfig(admin),
    cargarZonas(admin),
    cargarCatalogo(admin, opts.origen === 'mostrador'),
    cargarPromociones(admin),
  ]);

  // Modo prueba: sin horario, pausa ni mínimo (es un día ficticio)
  if (opts.origen === 'web' && !opts.prueba) {
    if (enPausa(config)) {
      return { ok: false, mensaje: config.pausa_motivo ? `Pausamos los pedidos: ${config.pausa_motivo}` : 'Pausamos los pedidos por un rato. Probá en unos minutos.' };
    }
    if (!estaAbierta(config) && !config.aceptar_fuera_horario) {
      return { ok: false, mensaje: config.mensaje_cerrado || 'La tienda está cerrada en este momento' };
    }
    const disp = entregaDisponible(config, input.tipo_entrega);
    if (!disp.ok && !config.aceptar_fuera_horario) return { ok: false, mensaje: disp.motivo || 'Esa forma de entrega no está disponible ahora' };
  }

  // Cliente
  const nombre = (input.cliente_nombre || '').trim().slice(0, 80);
  if (nombre.length < 2) return { ok: false, mensaje: 'Ingresá tu nombre' };
  if (!telefonoValido(input.cliente_telefono)) return { ok: false, mensaje: 'Revisá el número de WhatsApp (código de área + número)' };
  const telefono = normalizarTelefono(input.cliente_telefono);

  // Entrega
  if (input.tipo_entrega === 'delivery' && !config.delivery_habilitado) return { ok: false, mensaje: 'El delivery no está disponible ahora' };
  if (input.tipo_entrega === 'retiro' && !config.retiro_habilitado) return { ok: false, mensaje: 'El retiro no está disponible ahora' };

  let zona = null as (typeof zonas)[number] | null;
  let km: number | null = null;
  let envioFuente: string | null = null;
  let envioMinutos: number | null = null;
  if (input.tipo_entrega === 'delivery') {
    if (!(input.direccion || '').trim()) return { ok: false, mensaje: 'Ingresá tu dirección' };
    if (input.lat == null || input.lng == null || !Number.isFinite(input.lat) || !Number.isFinite(input.lng)) {
      return { ok: false, mensaje: 'Marcá tu ubicación en el mapa' };
    }
    // Distancia de la ruta más rápida (Google en moto si hay clave, si no OSRM)
    const c = await cotizarEnvio(admin, { lat: input.lat, lng: input.lng });
    if (!c.ok) return { ok: false, mensaje: c.mensaje };
    km = c.km;
    zona = c.zona;
    envioFuente = c.fuente;
    envioMinutos = c.minutos;
  }

  // Ítems: precios recalculados acá, nunca los del navegador
  const productos = new Map(catalogo.categorias.flatMap((c) => c.productos).map((p) => [p.id, p]));
  if (!Array.isArray(input.items) || input.items.length === 0) return { ok: false, mensaje: 'El carrito está vacío' };
  if (input.items.length > 40) return { ok: false, mensaje: 'Demasiados productos en un pedido' };

  const lineas: {
    tienda_producto_id: string;
    producto_id: string | null;
    presentacion_id: string | null;
    presentacion_nombre: string | null;
    nombre: string;
    precio_unitario: number;
    cantidad: number;
    opciones: OpcionCongelada[];
    nota: string | null;
    total: number;
    es_premio?: boolean;
  }[] = [];
  const lineasPromo: LineaPromo[] = [];
  // Stock a descontar, agrupado por fila (un mismo ítem puede venir en varias líneas)
  const stock = new Map<string, { tabla: 'producto' | 'presentacion' | 'item'; id: string; cantidad: number; nombre: string }>();
  const sumarStock = (tabla: 'producto' | 'presentacion' | 'item', id: string, cantidad: number, nombre: string) => {
    const k = `${tabla}:${id}`;
    const v = stock.get(k) ?? { tabla, id, cantidad: 0, nombre };
    v.cantidad += cantidad;
    stock.set(k, v);
  };
  let subtotal = 0;
  for (const [idx, it] of input.items.entries()) {
    const p = productos.get(it.producto_id);
    if (!p) return { ok: false, mensaje: 'Un producto del carrito ya no está disponible. Revisá el carrito.' };
    const l = calcularLinea(p, it.selecciones || [], it.cantidad, { itemSistema: catalogo.itemSistema, presentacionId: it.presentacion_id });
    if (!l.ok) return { ok: false, mensaje: l.error || 'Revisá el carrito' };
    const cond = errorCondiciones(p, input.tipo_entrega, input.medio_pago);
    if (cond) return { ok: false, mensaje: cond };
    subtotal += l.total;
    const nombreLinea = l.presentacion ? `${p.nombre} · ${l.presentacion.nombre}` : p.nombre;
    lineas.push({
      tienda_producto_id: p.id,
      producto_id: (l.presentacion ? catalogo.presentacionSistema.get(l.presentacion.id) : null) ?? catalogo.productoSistema.get(p.id) ?? null,
      presentacion_id: l.presentacion?.id ?? null,
      presentacion_nombre: l.presentacion?.nombre ?? null,
      nombre: nombreLinea,
      precio_unitario: l.base,
      cantidad: it.cantidad,
      opciones: l.opciones,
      nota: (it.nota || '').replace(/\s+/g, ' ').trim().slice(0, 90) || null,
      total: l.total,
    });
    lineasPromo.push({ key: String(idx), producto_id: p.id, categoria_id: p.categoria_id, cantidad: it.cantidad, unitario: l.unitario });
    if (p.stock != null) sumarStock('producto', p.id, it.cantidad, p.nombre);
    if (l.presentacion) {
      const pr = p.presentaciones.find((x) => x.id === l.presentacion!.id);
      if (pr?.stock != null) sumarStock('presentacion', pr.id, it.cantidad, nombreLinea);
    }
    for (const o of l.opciones) {
      const item = p.opciones.flatMap((x) => x.items).find((x) => x.id === o.item_id);
      if (item?.stock != null) sumarStock('item', item.id, o.por_unidad ? o.cantidad * it.cantidad : o.cantidad, item.nombre);
    }
  }

  // Club Royalty: el regalo va como una línea más a $0 (no suma al subtotal,
  // ni a promos ni al mínimo). El servidor vuelve a contar los sellos.
  let premio = false;
  if (input.premio_producto_id) {
    const s = await estadoSellos(admin, telefono, { config, prueba: !!opts.prueba });
    if (!s?.premioDisponible || !s.premios.some((x) => x.id === input.premio_producto_id)) {
      return { ok: false, mensaje: 'Tu regalo del Club Royalty ya no está disponible para este pedido. Revisá el carrito.' };
    }
    const p = productos.get(input.premio_producto_id);
    const l = p ? calcularLinea(p, [], 1, { itemSistema: catalogo.itemSistema }) : null;
    if (!p || !l?.ok) return { ok: false, mensaje: 'Esa burger de regalo no está disponible ahora. Elegí otra.' };
    lineas.push({
      tienda_producto_id: p.id,
      producto_id: catalogo.productoSistema.get(p.id) ?? null,
      presentacion_id: null,
      presentacion_nombre: null,
      nombre: `${p.nombre} · REGALO ${s.meta}° PEDIDO`,
      precio_unitario: 0,
      cantidad: 1,
      opciones: l.opciones.map((o) => ({ ...o, precio: 0 })),
      nota: null,
      total: 0,
      es_premio: true,
    });
    if (p.stock != null) sumarStock('producto', p.id, 1, p.nombre);
    premio = true;
  }

  // Promociones automáticas (recalculadas acá)
  const promosAplicadas = calcularPromos(lineasPromo, promos, input.tipo_entrega).aplicadas;

  // Campos personalizados del checkout
  const campos = validarCampos(config.campos_checkout, input.campos_extra, input.tipo_entrega);
  if (!campos.ok) return { ok: false, mensaje: campos.error };

  // Cupón
  let cupon: CuponAplicable | null = null;
  if (input.cupon && input.cupon.trim()) {
    const r = await evaluarCupon(admin, input.cupon, subtotal, telefono);
    if (!r.ok) return { ok: false, mensaje: r.mensaje };
    cupon = r.cupon;
  }

  const tot = calcularTotales({ subtotal, tipo: input.tipo_entrega, zona, minimoTienda: config.minimo_compra, cupon, promos: promosAplicadas });
  if (tot.cuponBloqueado) {
    const p = promosAplicadas.find((x) => x.no_acumulable_cupon);
    return { ok: false, mensaje: `El cupón no se combina con la promo "${p?.nombre ?? ''}". Sacá el cupón para aprovechar la promo.` };
  }
  if (opts.origen === 'web' && !opts.prueba && tot.faltaParaMinimo > 0) {
    return { ok: false, mensaje: `El pedido mínimo es de $${Math.round(tot.minimo).toLocaleString('es-AR')}` };
  }

  // Pago
  const medio = input.medio_pago;
  if (medio === 'efectivo' && !config.pago_efectivo) return { ok: false, mensaje: 'No aceptamos efectivo por ahora' };
  if (medio === 'transferencia' && !config.pago_transferencia) return { ok: false, mensaje: 'No aceptamos transferencia por ahora' };
  if (medio === 'mercadopago' && !config.pago_mercadopago) return { ok: false, mensaje: 'MercadoPago no está disponible por ahora' };
  let pagaCon: number | null = null;
  if (medio === 'efectivo' && input.paga_con) {
    pagaCon = Math.round(Number(input.paga_con));
    if (!Number.isFinite(pagaCon) || pagaCon < tot.total) pagaCon = null;
  }

  // Stock controlado: se descuenta todo junto o nada (función SQL atómica)
  let stockDescontado: unknown[] = [];
  // Los pedidos de prueba no tocan el stock real (al borrarlos no se repondría)
  const aDescontar = opts.prueba ? [] : Array.from(stock.values());
  if (aDescontar.length) {
    const { data: desc, error: errStock } = await admin.rpc('tienda_descontar_stock', { p_items: aDescontar });
    if (errStock) {
      const m = /SIN_STOCK:(.+)/.exec(errStock.message || '');
      return { ok: false, mensaje: m ? `Se agotó ${m[1].trim()}. Actualizá el carrito.` : 'No pudimos reservar el stock. Probá de nuevo.' };
    }
    stockDescontado = Array.isArray(desc) ? desc : [];
  }
  const reponer = async () => {
    if (stockDescontado.length) await admin.rpc('tienda_reponer_stock', { p_items: stockDescontado });
  };

  const codigo = codigoPublico();
  const { data: pedido, error } = await admin
    .from('tienda_pedidos')
    .insert({
      codigo,
      origen: opts.origen,
      es_prueba: !!opts.prueba,
      // Tienda de pruebas: el pedido se borra solo (solo si es de prueba)
      expira_at: opts.prueba && opts.expiraMin ? new Date(Date.now() + opts.expiraMin * 60000).toISOString() : null,
      tipo_entrega: input.tipo_entrega,
      cliente_nombre: nombre,
      cliente_telefono: telefono,
      direccion: input.tipo_entrega === 'delivery' ? (input.direccion || '').trim().slice(0, 200) : null,
      referencia: (input.referencia || '').trim().slice(0, 200) || null,
      lat: input.tipo_entrega === 'delivery' ? input.lat : null,
      lng: input.tipo_entrega === 'delivery' ? input.lng : null,
      distancia_km: km,
      envio_fuente: envioFuente,
      envio_minutos: envioMinutos,
      zona_id: zona?.id ?? null,
      zona_nombre: zona?.nombre ?? null,
      viajes: zona?.viajes ?? 0,
      subtotal: tot.subtotal,
      descuento: tot.descuento,
      descuento_promos: tot.descuentoPromos,
      promos: promosAplicadas.map((x) => ({ id: x.id, nombre: x.nombre, descuento: x.descuento })),
      campos_extra: campos.limpios,
      stock_descontado: stockDescontado,
      cupon_codigo: cupon?.codigo ?? null,
      premio_sello: premio,
      envio: tot.envio,
      total: tot.total,
      medio_pago: medio,
      paga_con: pagaCon,
      nota: (input.nota || '').replace(/\s+/g, ' ').trim().slice(0, 90) || null,
      fecha_operativa: fechaOperativa(),
      // el mostrador carga pedidos ya tomados: arrancan en preparación
      estado: opts.origen === 'mostrador' ? 'preparando' : 'nuevo',
      aceptado_at: opts.origen === 'mostrador' ? new Date().toISOString() : null,
      // El mostrador ya habló con el cliente: queda confirmado
      confirmado_at: opts.origen === 'mostrador' ? new Date().toISOString() : null,
      confirmado_por: opts.origen === 'mostrador' ? 'panel' : null,
    })
    .select('id, numero')
    .single();
  if (error || !pedido) {
    await reponer();
    return { ok: false, mensaje: 'No pudimos registrar el pedido. Probá de nuevo en un momento.' };
  }

  const { error: errItems } = await admin
    .from('tienda_pedido_items')
    .insert(lineas.map((l) => ({ ...l, pedido_id: pedido.id })));
  if (errItems) {
    await admin.from('tienda_pedidos').delete().eq('id', pedido.id);
    await reponer();
    return { ok: false, mensaje: 'No pudimos registrar el pedido. Probá de nuevo en un momento.' };
  }

  await admin.from('tienda_pedido_eventos').insert({ pedido_id: pedido.id, estado: opts.origen === 'mostrador' ? 'preparando' : 'nuevo', detalle: opts.origen });
  if (cupon) {
    const { data: c } = await admin.from('tienda_cupones').select('id, usos').ilike('codigo', cupon.codigo).single();
    if (c) await admin.from('tienda_cupones').update({ usos: (c.usos || 0) + 1 }).eq('id', c.id);
  }

  return { ok: true, id: pedido.id, codigo, numero: pedido.numero, total: tot.total };
}

// ─── Estados ───────────────────────────────────────────────────────────────

const TRANSICIONES: Record<EstadoPedido, EstadoPedido[]> = {
  nuevo: ['preparando', 'cancelado'],
  preparando: ['listo', 'nuevo', 'cancelado'],
  listo: ['en_camino', 'entregado', 'preparando', 'cancelado'],
  en_camino: ['entregado', 'listo', 'cancelado'],
  entregado: ['en_camino', 'listo', 'cancelado'], // deshacer un "entregado" tocado por error / anularlo (solo admin)
  cancelado: [],
};

export async function cambiarEstadoPedido(
  admin: SupabaseClient,
  pedidoId: string,
  nuevo: EstadoPedido,
  extra: { motivo?: string; detalle?: string; cadeteId?: string | null; canceladoPor?: string; cuentaViaje?: boolean; /** cierre de las 2 am: puede saltear etapas */ automatico?: boolean } = {}
): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  const { data: p } = await admin
    .from('tienda_pedidos')
    .select('id, estado, tipo_entrega, cadete_id, pedido_sistema_id, importacion_id, stock_descontado, fecha_operativa, es_prueba, uber')
    .eq('id', pedidoId)
    .single();
  if (!p) return { ok: false, mensaje: 'Pedido no encontrado' };
  const actual = p.estado as EstadoPedido;
  if (actual === nuevo) return { ok: true };
  const salteaEtapas = !!extra.automatico && nuevo === 'entregado' && actual === 'preparando';
  if (!salteaEtapas && !TRANSICIONES[actual].includes(nuevo)) return { ok: false, mensaje: `No se puede pasar de "${actual}" a "${nuevo}"` };
  if (nuevo === 'en_camino' && p.tipo_entrega !== 'delivery') return { ok: false, mensaje: 'Un pedido para retirar no sale con cadete' };
  if (nuevo === 'en_camino' && !(extra.cadeteId ?? p.cadete_id) && !p.uber) return { ok: false, mensaje: 'Asigná un cadete antes de despacharlo' };
  if (nuevo === 'cancelado' && !(extra.motivo || '').trim()) return { ok: false, mensaje: 'Indicá el motivo de la cancelación' };

  const ahora = new Date().toISOString();
  const cambios: Record<string, unknown> = { estado: nuevo, updated_at: ahora };
  if (nuevo === 'preparando' && actual === 'nuevo') cambios.aceptado_at = ahora;
  if (nuevo === 'listo') cambios.listo_at = ahora;
  if (nuevo === 'en_camino') {
    cambios.salio_at = ahora;
    if (extra.cadeteId) cambios.cadete_id = extra.cadeteId;
  }
  if (nuevo === 'entregado') cambios.entregado_at = ahora;
  if (actual === 'entregado') cambios.entregado_at = null;
  if (nuevo === 'cancelado') {
    cambios.cancelado_at = ahora;
    cambios.cancelado_motivo = (extra.motivo || '').trim().slice(0, 200);
    if (extra.canceladoPor) cambios.cancelado_por = extra.canceladoPor;
    // El viaje se le cuenta al cadete solo si lo pidió el admin y hubo cadete
    cambios.cuenta_viaje = !!extra.cuentaViaje && !!p.cadete_id && p.tipo_entrega === 'delivery';
  }

  const { data: tocadas, error } = await admin.from('tienda_pedidos').update(cambios).eq('id', pedidoId).eq('estado', actual).select('id');
  if (error) return { ok: false, mensaje: error.message };
  if (!tocadas?.length) {
    // Otro proceso lo movió en el medio: no se repiten los efectos (venta, viajes, stock)
    const { data: ahoraEsta } = await admin.from('tienda_pedidos').select('estado').eq('id', pedidoId).maybeSingle();
    return ahoraEsta?.estado === nuevo ? { ok: true } : { ok: false, mensaje: 'El pedido cambió de estado recién. Probá de nuevo.' };
  }
  await admin.from('tienda_pedido_eventos').insert({ pedido_id: pedidoId, estado: nuevo, detalle: extra.detalle || extra.motivo || null });

  // Cancelado: vuelve el stock controlado que se había reservado (si ya se
  // entregó, la comida se consumió: no vuelve)
  if (nuevo === 'cancelado' && actual !== 'entregado' && Array.isArray(p.stock_descontado) && p.stock_descontado.length) {
    const { error: errRep } = await admin.rpc('tienda_reponer_stock', { p_items: p.stock_descontado });
    if (!errRep) await admin.from('tienda_pedidos').update({ stock_descontado: [] }).eq('id', pedidoId);
  }

  // Viaje del cadete: si este pedido salió del recorrido, lo que queda se
  // reordena desde donde está el cadete (import dinámico: viajes.ts importa
  // este módulo).
  // Deshacer un "entregado": vuelve al recorrido del cadete y se renumeran las paradas
  if (actual === 'entregado' && p.cadete_id) {
    try {
      if (nuevo === 'en_camino') {
        const { reordenarPendientes } = await import('./viajes');
        await reordenarPendientes(admin, p.cadete_id);
      } else {
        await admin.from('tienda_pedidos').update({ orden_ruta: null, ruta_lote: null }).eq('id', pedidoId);
      }
    } catch {
      /* el orden es una ayuda */
    }
  }

  if (actual === 'en_camino' && p.cadete_id) {
    try {
      if (nuevo !== 'entregado') await admin.from('tienda_pedidos').update({ orden_ruta: null, ruta_lote: null }).eq('id', pedidoId);
      const { reordenarPendientes } = await import('./viajes');
      await reordenarPendientes(admin, p.cadete_id);
    } catch {
      /* el orden es una ayuda: si falla no frena el cambio de estado */
    }
  }

  // Jornada del cadete: los viajes de la noche se cargan solos en Cadetes
  if ((nuevo === 'entregado' || nuevo === 'cancelado' || actual === 'entregado') && p.cadete_id && p.tipo_entrega === 'delivery' && !p.es_prueba) {
    try {
      const { sincronizarJornadaTienda } = await import('@/lib/cadetes/jornadas');
      await sincronizarJornadaTienda(admin, p.cadete_id, p.fecha_operativa, await adminPorDefecto(admin));
    } catch (e) {
      await admin
        .from('tienda_pedido_eventos')
        .insert({ pedido_id: pedidoId, estado: 'aviso_volcado', detalle: `No se pudo cargar la jornada del cadete: ${e instanceof Error ? e.message : 'error'}`.slice(0, 300) });
    }
  }

  // Efectos en el sistema de costos
  try {
    if (nuevo === 'entregado') await volcarAlSistema(admin, pedidoId);
    if ((nuevo === 'cancelado' || actual === 'entregado') && p.importacion_id) {
      // Se borra (no se anula): el volcado se regenera desde tienda_pedidos y
      // así el id "RB-<numero>" queda libre si se vuelve a entregar.
      await admin.from('tienda_pedidos').update({ importacion_id: null, pedido_sistema_id: null }).eq('id', pedidoId);
      await admin.from('importaciones').delete().eq('id', p.importacion_id);
    }
  } catch (e) {
    // El cambio de estado ya quedó; el volcado se puede reintentar desde el panel.
    await admin
      .from('tienda_pedido_eventos')
      .insert({ pedido_id: pedidoId, estado: 'error_volcado', detalle: e instanceof Error ? e.message.slice(0, 300) : 'error' });
  }
  return { ok: true };
}

// ─── Volcado al sistema (pedidos / costos / stock / clientes) ──────────────
// Arma el pedido con el mismo formato que una fila del Excel de Pedix: el
// producto principal y cada extra con precio como líneas separadas (igual que
// las exporta Pedix, y como ya están mapeadas en mapeo_pedix). Así el
// dashboard, el stock de insumos y el analista lo cuentan exactamente igual.

export async function volcarAlSistema(admin: SupabaseClient, pedidoId: string): Promise<void> {
  const { data: p } = await admin.from('tienda_pedidos').select('*').eq('id', pedidoId).single();
  // Los pedidos de prueba nunca entran a ventas, costos ni stock
  if (!p || p.estado !== 'entregado' || p.importacion_id || p.es_prueba) return;
  const { data: items } = await admin.from('tienda_pedido_items').select('*').eq('pedido_id', pedidoId);

  const mapeos: Record<string, string> = {};
  const lineas: PedidoParsed['lineas'] = [];
  const clave = (nombre: string, productoId: string | null) => {
    // clave única por producto del sistema para que el mapeo sea exacto
    const k = productoId ? `${nombre} ⟨${productoId.slice(0, 8)}⟩` : nombre;
    if (productoId) mapeos[k] = productoId;
    return k;
  };
  for (const it of items || []) {
    const cant = it.cantidad;
    lineas.push({
      productoNombre: clave(it.nombre, it.producto_id),
      cantidad: cant,
      precioUnitario: Number(it.precio_unitario),
      total: Number(it.precio_unitario) * cant,
    });
    for (const o of (it.opciones || []) as OpcionCongelada[]) {
      if (!o.producto_id && !(o.precio > 0)) continue; // condimentos gratis sin receta: no son venta
      const q = o.por_unidad === false ? o.cantidad : o.cantidad * cant;
      lineas.push({ productoNombre: clave(o.nombre, o.producto_id), cantidad: q, precioUnitario: o.precio, total: o.precio * q });
    }
  }

  // El descuento (cupón + promos) se reparte proporcional entre las líneas para que
  // la venta registrada sea la cobrada (igual criterio que el Excel de Pedix).
  const bruto = lineas.reduce((a, l) => a + l.total, 0);
  const desc = Number(p.descuento || 0) + Number(p.descuento_promos || 0);
  if (desc > 0 && bruto > 0) {
    const f = Math.max(0, (bruto - desc) / bruto);
    for (const l of lineas) {
      l.total = Math.round(l.total * f * 100) / 100;
      l.precioUnitario = l.cantidad > 0 ? l.total / l.cantidad : 0;
    }
  }

  const hora = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Argentina/Buenos_Aires',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(p.created_at));

  const pedido: PedidoParsed = {
    pedidoId: `RB-${p.numero}`,
    fecha: p.fecha_operativa,
    hora,
    cliente: p.cliente_nombre,
    celular: String(p.cliente_telefono).replace(/^549/, ''),
    celularRaw: p.cliente_telefono,
    direccion: p.direccion,
    tipoEntrega: p.tipo_entrega === 'delivery' ? 'Envío a domicilio - Delivery' : 'Retiro en persona',
    medioPago: p.medio_pago === 'efectivo' ? 'Efectivo' : p.medio_pago === 'transferencia' ? 'Transferencia' : 'MercadoPago',
    cupon: p.cupon_codigo,
    descuento: desc || null,
    origenVenta: p.origen === 'mostrador' ? 'Tienda propia (mostrador)' : 'Tienda propia',
    envioCobrado: Number(p.envio || 0),
    total: Number(p.total),
    lineas,
  };

  const r = await importarPedidosCore(admin, {
    nombreArchivo: `Tienda propia · pedido #${p.numero}`,
    hashArchivo: `tienda-${p.id}-${Date.now()}`,
    pedidos: [pedido],
    mapeos,
    importadoPor: await adminPorDefecto(admin),
  });

  const { data: ped } = await admin.from('pedidos').select('id').eq('importacion_id', r.importacion_id).maybeSingle();
  await admin.from('tienda_pedidos').update({ importacion_id: r.importacion_id, pedido_sistema_id: ped?.id ?? null }).eq('id', pedidoId);
  if (r.productos_no_mapeados.length) {
    await admin.from('tienda_pedido_eventos').insert({
      pedido_id: pedidoId,
      estado: 'aviso_volcado',
      detalle: `Sin vincular a producto con receta: ${r.productos_no_mapeados.join(', ')}`.slice(0, 300),
    });
  }
}
