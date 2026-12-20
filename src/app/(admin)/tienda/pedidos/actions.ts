'use server';

// Centro de pedidos de la tienda propia. Toda acción exige admin con sesión
// antes de usar el cliente con service role.

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { cambiarEstadoPedido, crearPedidoTienda, volcarAlSistema } from '@/lib/tienda/pedidos-core';
import { cargarCatalogo, cargarConfig } from '@/lib/tienda/datos';
import { MOTIVO_AUTO_CANCELADO, cancelarNuevosVencidos, entregarPendientes, limpiarPruebasVencidas } from '@/lib/tienda/limpieza';
import { calcularLinea, fechaOperativa, formatPesos, normalizarTelefono, telefonoValido } from '@/lib/tienda/calculo';
import { cobraElCadete, quitarCobro, registrarCobro, sincronizarCobros, turnoAbierto } from '@/lib/tienda/caja';
import { armarViaje, paradasDelCadete, reordenarPendientes, type ParadaViaje } from '@/lib/tienda/viajes';
import type { CategoriaTienda, EstadoPedido, ItemCarrito, MedioPago, OpcionCongelada } from '@/lib/tienda/tipos';

async function exigirAdmin(): Promise<string> {
  return (await usuarioPanel()).id;
}

async function usuarioPanel(): Promise<{ id: string; rol: string }> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  // Admin y tomador de pedidos (este módulo es parte de la operación de la noche)
  if (yo?.rol !== 'admin' && yo?.rol !== 'tomador') throw new Error('No autorizado');
  return { id: auth.user.id, rol: yo.rol };
}

// ─── Types ─────────────────────────────────────────────────────────────────

export type ItemPedido = {
  id: string;
  nombre: string;
  cantidad: number;
  precio_unitario: number;
  opciones: OpcionCongelada[];
  nota: string | null;
  total: number;
};

export type EventoPedido = { estado: string; detalle: string | null; created_at: string };

export type PedidoTablero = {
  id: string;
  numero: number;
  codigo: string;
  es_prueba: boolean;
  premio_sello: boolean;
  expira_at: string | null; // tienda de pruebas: se borra solo
  origen: 'web' | 'mostrador';
  estado: EstadoPedido;
  tipo_entrega: 'delivery' | 'retiro';
  cliente_nombre: string;
  cliente_telefono: string;
  direccion: string | null;
  referencia: string | null;
  lat: number | null;
  lng: number | null;
  zona_nombre: string | null;
  viajes: number;
  subtotal: number;
  descuento: number;
  cupon_codigo: string | null;
  envio: number;
  total: number;
  medio_pago: 'efectivo' | 'transferencia' | 'mercadopago';
  paga_con: number | null;
  pagado: boolean;
  nota: string | null;
  notas_internas: string | null;
  cadete_id: string | null;
  cadete_nombre: string | null;
  uber: boolean;               // salió en Uber (sin cadete)
  uber_costo: number | null;
  cuenta_viaje: boolean;       // cancelado, pero el viaje se le contó al cadete
  orden_ruta: number | null;   // parada dentro del viaje del cadete
  ruta_lote: string | null;
  created_at: string;
  aceptado_at: string | null;
  listo_at: string | null;
  salio_at: string | null;
  entregado_at: string | null;
  cancelado_motivo: string | null;
  fecha_operativa: string;
  volcado: boolean;
  aviso_volcado: string | null; // error o aviso del último volcado
  items: ItemPedido[];
  eventos: EventoPedido[];
  etiquetas: string[];
  editado_at: string | null;
  // Columnas opcionales (046): se leen si existen
  campos_extra: { etiqueta: string; valor: string }[];
  promos: { nombre: string; descuento: number }[];
  descuento_promos: number;
  // Caja
  cobro: { medio: string; monto: number; turno_cerrado: boolean } | null;
  devuelto: boolean;
  cobra_cadete: boolean; // delivery en efectivo: lo rinde el cadete
  // Confirmación por WhatsApp
  confirmado_at: string | null;
  confirmado_por: 'whatsapp' | 'panel' | null;
  // Efectivo que el cadete ya entregó al local (por viaje)
  efectivo_recibido: number | null;
  efectivo_recibido_at: string | null;
  /** si rindió de más: cuánto fue propina y cuánto cambio (va en el último pedido de la rendición) */
  efectivo_propina: number | null;
  efectivo_cambio: number | null;
};

export type CadeteActivo = {
  id: string;
  nombre: string;
  telefono: string | null;
  posicion: { lat: number; lng: number; rumbo: number | null; actualizado_at: string } | null;
  en_camino: number;
  /** en_ruta: repartiendo · volviendo: terminó y no avisó que llegó · en_local: disponible · sin_actividad */
  estado: 'en_ruta' | 'volviendo' | 'en_local' | 'sin_actividad';
  /** hora en que terminó su último recorrido (volviendo / en_local) */
  termino_at: string | null;
};

export type ResumenNoche = {
  pedidos: number;
  ventas: number;
  ticket: number;
  delivery: number;
  retiro: number;
  efectivo: number;
  digital: number;
  pendientesCobro: number;
  montoPendiente: number;
  cancelados: number;
  /** lo que los cadetes rindieron de más, separado */
  propinas: number;
  cambio: number;
};

export type Tablero = {
  fecha: string;
  hoy: string;
  pedidos: PedidoTablero[];
  cadetes: CadeteActivo[];
  resumen: ResumenNoche;
  local: { lat: number; lng: number };
  nombreTienda: string;
  requiereConfirmacion: boolean;
  esAdmin: boolean;
};

const num = (v: unknown) => (v == null ? 0 : Number(v));

function normalizarCampos(v: unknown): { etiqueta: string; valor: string }[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((x: any) => ({ etiqueta: String(x?.etiqueta ?? x?.id ?? ''), valor: String(x?.valor ?? '') }))
    .filter((x) => x.etiqueta && x.valor);
}
function normalizarPromos(v: unknown): { nombre: string; descuento: number }[] {
  if (!Array.isArray(v)) return [];
  return v.map((x: any) => ({ nombre: String(x?.nombre ?? 'Promoción'), descuento: Number(x?.descuento ?? x?.monto ?? 0) || 0 }));
}
const numN = (v: unknown) => (v == null ? null : Number(v));

// ─── Tablero ───────────────────────────────────────────────────────────────

export async function obtenerTablero(fecha?: string): Promise<Tablero> {
  const yo = await usuarioPanel();
  const admin = createAdminClient();
  const hoy = fechaOperativa();
  const noche = fecha && /^\d{4}-\d{2}-\d{2}$/.test(fecha) ? fecha : hoy;

  // '*' para tolerar columnas opcionales de migraciones posteriores (046)
  const select = '*';

  await sincronizarCobros(admin).catch(() => undefined);
  await limpiarPruebasVencidas(admin);
  await cancelarNuevosVencidos(admin);
  await entregarPendientes(admin);
  const [delDia, abiertos, cadetesRes, config] = await Promise.all([
    admin.from('tienda_pedidos').select(select).eq('fecha_operativa', noche).order('created_at'),
    // Pedidos de noches anteriores que quedaron sin terminar (solo al mirar hoy)
    noche === hoy
      ? admin
          .from('tienda_pedidos')
          .select(select)
          .lt('fecha_operativa', noche)
          .in('estado', ['nuevo', 'preparando', 'listo', 'en_camino'])
          .order('created_at')
      : Promise.resolve({ data: [], error: null }),
    admin.from('equipo').select('id, nombre, telefono, en_local_at').eq('rol', 'cadete').eq('activo', true).order('nombre'),
    cargarConfig(admin),
  ]);
  if (delDia.error) throw new Error(delDia.error.message);
  if (abiertos.error) throw new Error(abiertos.error.message);
  if (cadetesRes.error) throw new Error(cadetesRes.error.message);

  // Los que se cancelaron solos en las últimas 24 h (de noches anteriores) se
  // muestran hoy en Cancelados, para que se vean.
  const autoCancelados =
    noche === hoy
      ? (
          await admin
            .from('tienda_pedidos')
            .select(select)
            .lt('fecha_operativa', noche)
            .eq('estado', 'cancelado')
            .like('cancelado_motivo', `${MOTIVO_AUTO_CANCELADO}%`)
            .gte('cancelado_at', new Date(Date.now() - 24 * 3600_000).toISOString())
            .order('created_at')
        ).data || []
      : [];
  const filas = [...autoCancelados, ...(abiertos.data || []), ...(delDia.data || [])] as any[];
  const ids = filas.map((p) => p.id);

  const [itemsRes, eventosRes, posRes, movsRes] = await Promise.all([
    ids.length
      ? admin.from('tienda_pedido_items').select('id, pedido_id, nombre, cantidad, precio_unitario, opciones, nota, total').in('pedido_id', ids)
      : Promise.resolve({ data: [], error: null }),
    ids.length
      ? admin.from('tienda_pedido_eventos').select('pedido_id, estado, detalle, created_at').in('pedido_id', ids).order('created_at')
      : Promise.resolve({ data: [], error: null }),
    admin.from('cadetes_posicion').select('equipo_id, lat, lng, rumbo, actualizado_at'),
    ids.length
      ? admin.from('caja_movimientos').select('pedido_id, tipo, medio, monto, turno_id, caja_turnos(cerrado_at)').in('pedido_id', ids).in('tipo', ['cobro', 'devolucion'])
      : Promise.resolve({ data: [], error: null }),
  ]);
  const cobroPor = new Map<string, PedidoTablero['cobro']>();
  const devueltos = new Set<string>();
  for (const m of (movsRes.data || []) as any[]) {
    if (m.tipo === 'devolucion') devueltos.add(m.pedido_id);
    else cobroPor.set(m.pedido_id, { medio: m.medio, monto: num(m.monto), turno_cerrado: !!m.caja_turnos?.cerrado_at });
  }

  const itemsPor = new Map<string, ItemPedido[]>();
  for (const it of (itemsRes.data || []) as any[]) {
    const arr = itemsPor.get(it.pedido_id) || [];
    arr.push({
      id: it.id,
      nombre: it.nombre,
      cantidad: it.cantidad,
      precio_unitario: num(it.precio_unitario),
      opciones: (it.opciones || []) as OpcionCongelada[],
      nota: it.nota,
      total: num(it.total),
    });
    itemsPor.set(it.pedido_id, arr);
  }
  const eventosPor = new Map<string, EventoPedido[]>();
  for (const e of (eventosRes.data || []) as any[]) {
    const arr = eventosPor.get(e.pedido_id) || [];
    arr.push({ estado: e.estado, detalle: e.detalle, created_at: e.created_at });
    eventosPor.set(e.pedido_id, arr);
  }

  const cadeteNombre = new Map((cadetesRes.data || []).map((c: any) => [c.id, c.nombre as string]));
  // Cadetes inactivos que figuran en pedidos de la noche también se nombran
  const faltan = Array.from(new Set(filas.map((p) => p.cadete_id).filter((x) => x && !cadeteNombre.has(x))));
  if (faltan.length) {
    const { data } = await admin.from('equipo').select('id, nombre').in('id', faltan);
    for (const c of data || []) cadeteNombre.set(c.id, c.nombre);
  }

  const pedidos: PedidoTablero[] = filas.map((p) => {
    const eventos = eventosPor.get(p.id) || [];
    const ultimoVolcado = [...eventos].reverse().find((e) => e.estado === 'error_volcado' || e.estado === 'aviso_volcado');
    // Un error viejo ya resuelto (pedido volcado después) no se muestra
    const aviso =
      ultimoVolcado && (ultimoVolcado.estado === 'aviso_volcado' || !p.importacion_id)
        ? `${ultimoVolcado.estado === 'error_volcado' ? 'Error al pasar al sistema: ' : ''}${ultimoVolcado.detalle || ''}`
        : null;
    return {
      id: p.id,
      numero: p.numero,
      codigo: p.codigo,
      es_prueba: !!p.es_prueba,
      premio_sello: !!p.premio_sello,
      expira_at: p.expira_at ?? null,
      origen: p.origen,
      estado: p.estado,
      tipo_entrega: p.tipo_entrega,
      cliente_nombre: p.cliente_nombre,
      cliente_telefono: p.cliente_telefono,
      direccion: p.direccion,
      referencia: p.referencia,
      lat: numN(p.lat),
      lng: numN(p.lng),
      zona_nombre: p.zona_nombre,
      viajes: num(p.viajes),
      subtotal: num(p.subtotal),
      descuento: num(p.descuento),
      cupon_codigo: p.cupon_codigo,
      envio: num(p.envio),
      total: num(p.total),
      medio_pago: p.medio_pago,
      paga_con: numN(p.paga_con),
      pagado: p.pagado,
      nota: p.nota,
      notas_internas: p.notas_internas,
      cadete_id: p.cadete_id,
      cadete_nombre: p.cadete_id ? cadeteNombre.get(p.cadete_id) ?? 'Cadete' : p.uber ? 'Uber' : null,
      uber: !!p.uber,
      uber_costo: numN(p.uber_costo),
      cuenta_viaje: !!p.cuenta_viaje,
      orden_ruta: p.orden_ruta ?? null,
      ruta_lote: p.ruta_lote ?? null,
      created_at: p.created_at,
      aceptado_at: p.aceptado_at,
      listo_at: p.listo_at,
      salio_at: p.salio_at,
      entregado_at: p.entregado_at,
      cancelado_motivo: p.cancelado_motivo,
      fecha_operativa: p.fecha_operativa,
      volcado: !!p.importacion_id,
      aviso_volcado: p.estado === 'entregado' ? aviso : null,
      items: itemsPor.get(p.id) || [],
      eventos,
      etiquetas: Array.isArray(p.etiquetas) ? p.etiquetas : [],
      editado_at: p.editado_at ?? null,
      campos_extra: normalizarCampos(p.campos_extra),
      promos: normalizarPromos(p.promos),
      descuento_promos: num(p.descuento_promos),
      cobro: cobroPor.get(p.id) ?? null,
      devuelto: devueltos.has(p.id),
      cobra_cadete: cobraElCadete(p),
      confirmado_at: p.confirmado_at ?? null,
      confirmado_por: p.confirmado_por ?? null,
      efectivo_recibido: p.efectivo_recibido == null ? null : num(p.efectivo_recibido),
      efectivo_recibido_at: p.efectivo_recibido_at ?? null,
      efectivo_propina: p.efectivo_propina == null ? null : num(p.efectivo_propina),
      efectivo_cambio: p.efectivo_cambio == null ? null : num(p.efectivo_cambio),
    };
  });

  const posPor = new Map(((posRes.data || []) as any[]).map((x) => [x.equipo_id, x]));
  const inicioNoche = new Date(`${hoy}T06:00:00-03:00`).getTime();
  const cadetes: CadeteActivo[] = (cadetesRes.data || []).map((c: any) => {
    const pos = posPor.get(c.id);
    const enCamino = pedidos.filter((p) => p.cadete_id === c.id && p.estado === 'en_camino').length;
    const ultima = pedidos
      .filter((p) => p.cadete_id === c.id && p.estado === 'entregado' && p.entregado_at && p.fecha_operativa === hoy)
      .reduce<string | null>((a, p) => (!a || p.entregado_at! > a ? p.entregado_at! : a), null);
    const enLocal = c.en_local_at && new Date(c.en_local_at).getTime() >= inicioNoche ? (c.en_local_at as string) : null;
    const estado: CadeteActivo['estado'] = enCamino
      ? 'en_ruta'
      : ultima && (!enLocal || enLocal < ultima)
        ? 'volviendo'
        : enLocal
          ? 'en_local'
          : 'sin_actividad';
    return {
      estado,
      termino_at: estado === 'volviendo' || estado === 'en_local' ? ultima : null,
      id: c.id,
      nombre: c.nombre,
      telefono: c.telefono,
      posicion: pos ? { lat: Number(pos.lat), lng: Number(pos.lng), rumbo: pos.rumbo == null ? null : Number(pos.rumbo), actualizado_at: pos.actualizado_at } : null,
      en_camino: enCamino,
    };
  });

  // Resumen solo de la noche elegida, sin cancelados
  const validos = pedidos.filter((p) => p.fecha_operativa === noche && p.estado !== 'cancelado');
  const ventas = validos.reduce((a, p) => a + p.total, 0);
  const pendientes = validos.filter((p) => !p.pagado && p.medio_pago !== 'efectivo');
  const resumen: ResumenNoche = {
    pedidos: validos.length,
    ventas,
    ticket: validos.length ? ventas / validos.length : 0,
    delivery: validos.filter((p) => p.tipo_entrega === 'delivery').length,
    retiro: validos.filter((p) => p.tipo_entrega === 'retiro').length,
    efectivo: validos.filter((p) => p.medio_pago === 'efectivo').reduce((a, p) => a + p.total, 0),
    digital: validos.filter((p) => p.medio_pago !== 'efectivo').reduce((a, p) => a + p.total, 0),
    pendientesCobro: pendientes.length,
    montoPendiente: pendientes.reduce((a, p) => a + p.total, 0),
    cancelados: pedidos.filter((p) => p.fecha_operativa === noche && p.estado === 'cancelado').length,
    propinas: validos.reduce((a, p) => a + (p.efectivo_propina || 0), 0),
    cambio: validos.reduce((a, p) => a + (p.efectivo_cambio || 0), 0),
  };

  return { fecha: noche, hoy, pedidos, cadetes, resumen, local: { lat: config.lat, lng: config.lng }, nombreTienda: config.nombre, requiereConfirmacion: config.requiere_confirmacion, esAdmin: yo.rol === 'admin' };
}

/** Pedidos (sin cancelados) por noche de un mes "AAAA-MM", para el calendario. */
export async function pedidosPorNoche(mes: string): Promise<Record<string, number>> {
  await usuarioPanel();
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) return {};
  const [a, m] = mes.split('-').map(Number);
  const siguiente = new Date(Date.UTC(a, m, 1)).toISOString().slice(0, 10);
  const { data } = await createAdminClient()
    .from('tienda_pedidos')
    .select('fecha_operativa')
    .gte('fecha_operativa', `${mes}-01`)
    .lt('fecha_operativa', siguiente)
    .neq('estado', 'cancelado')
    .eq('es_prueba', false)
    .limit(1000);
  const out: Record<string, number> = {};
  for (const p of data || []) out[p.fecha_operativa] = (out[p.fecha_operativa] || 0) + 1;
  return out;
}

// ─── Acciones ──────────────────────────────────────────────────────────────

type Res = { ok: true } | { ok: false; mensaje: string };

const ESTADOS: EstadoPedido[] = ['nuevo', 'preparando', 'listo', 'en_camino', 'entregado', 'cancelado'];

export async function cambiarEstado(
  id: string,
  estado: EstadoPedido,
  extra: { motivo?: string; cadeteId?: string | null; cuentaViaje?: boolean } = {}
): Promise<Res> {
  const yo = await usuarioPanel();
  const usuarioId = yo.id;
  if (!ESTADOS.includes(estado)) return { ok: false, mensaje: 'Estado inválido' };
  const admin = createAdminClient();
  let quien = '';
  if (estado === 'cancelado') {
    if (!(extra.motivo || '').trim()) return { ok: false, mensaje: 'Indicá el motivo de la cancelación' };
    const { data: u } = await admin.from('usuarios').select('nombre, email').eq('id', usuarioId).maybeSingle();
    quien = (u?.nombre || u?.email || '').trim();
    // Anular un pedido ya entregado es solo para el admin
    const { data: pc } = await admin.from('tienda_pedidos').select('estado').eq('id', id).maybeSingle();
    if (pc?.estado === 'entregado' && yo.rol !== 'admin') return { ok: false, mensaje: 'Solo el admin puede cancelar un pedido ya entregado' };
  }
  if (extra.cadeteId) {
    const { data: c } = await admin.from('equipo').select('id').eq('id', extra.cadeteId).eq('rol', 'cadete').maybeSingle();
    if (!c) return { ok: false, mensaje: 'Cadete inválido' };
  }
  // Aceptar desde el panel = el cliente ya confirmó (por WhatsApp o por teléfono)
  if (estado === 'preparando') {
    const { data: pa } = await admin.from('tienda_pedidos').select('estado, confirmado_at').eq('id', id).maybeSingle();
    if (pa?.estado === 'nuevo' && !pa.confirmado_at) {
      await admin.from('tienda_pedidos').update({ confirmado_at: new Date().toISOString(), confirmado_por: 'panel' }).eq('id', id).is('confirmado_at', null);
    }
  }
  return cambiarEstadoPedido(admin, id, estado, {
    motivo: extra.motivo,
    cadeteId: extra.cadeteId ?? undefined,
    detalle: estado === 'cancelado' ? `${extra.motivo}${extra.cuentaViaje ? ' · el viaje se le cuenta al cadete' : ''}${quien ? ` · canceló ${quien}` : ''}` : 'panel',
    canceladoPor: estado === 'cancelado' ? usuarioId : undefined,
    cuentaViaje: estado === 'cancelado' ? !!extra.cuentaViaje : undefined,
  });
}

export async function asignarCadete(id: string, cadeteId: string | null): Promise<Res> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data: p } = await admin.from('tienda_pedidos').select('estado, tipo_entrega, cadete_id').eq('id', id).single();
  if (!p) return { ok: false, mensaje: 'Pedido no encontrado' };
  if (p.tipo_entrega !== 'delivery') return { ok: false, mensaje: 'Solo los pedidos con delivery llevan cadete' };
  if (p.estado === 'entregado' || p.estado === 'cancelado') return { ok: false, mensaje: 'El pedido ya está cerrado' };
  if (p.estado === 'en_camino' && !cadeteId) return { ok: false, mensaje: 'Un pedido en camino necesita cadete' };
  let nombre = 'sin cadete';
  if (cadeteId) {
    const { data: c } = await admin.from('equipo').select('nombre').eq('id', cadeteId).eq('rol', 'cadete').maybeSingle();
    if (!c) return { ok: false, mensaje: 'Cadete inválido' };
    nombre = c.nombre;
  }
  const anterior = p.cadete_id as string | null;
  const cambiaDeViaje = anterior !== cadeteId;
  const { error } = await admin
    .from('tienda_pedidos')
    .update({ cadete_id: cadeteId, ...(cadeteId ? { uber: false, uber_costo: null } : {}), ...(cambiaDeViaje ? { orden_ruta: null, ruta_lote: null } : {}), updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) return { ok: false, mensaje: error.message };
  await admin.from('tienda_pedido_eventos').insert({ pedido_id: id, estado: 'cadete', detalle: `Asignado: ${nombre}` });
  // Ya en la calle: pasa al viaje del cadete nuevo y se reordenan ambos recorridos
  if (p.estado === 'en_camino' && cambiaDeViaje && cadeteId) {
    await armarViaje(admin, cadeteId, [id], { despachar: false }).catch(() => undefined);
    if (anterior) await reordenarPendientes(admin, anterior).catch(() => undefined);
  }
  return { ok: true };
}

// ─── Uber ───────────────────────────────────────────────────────────────────
/**
 * Marca que el pedido sale (o salió) en Uber: sin cadete, no suma viajes ni
 * Royals a nadie. El costo no toca la caja; resta en el resultado del delivery
 * del dashboard. Sirve también para corregir un pedido ya entregado que se
 * despachó por error con un cadete: se le saca el viaje y se recalcula su noche.
 */
export async function marcarUber(id: string, costoRaw: number | null): Promise<Res> {
  const usuarioId = await exigirAdmin();
  const admin = createAdminClient();
  const costo = costoRaw != null && Number.isFinite(costoRaw) && costoRaw > 0 ? Math.round(costoRaw) : null;
  const { data: p } = await admin
    .from('tienda_pedidos')
    .select('id, estado, tipo_entrega, cadete_id, fecha_operativa, es_prueba')
    .eq('id', id)
    .single();
  if (!p) return { ok: false, mensaje: 'Pedido no encontrado' };
  if (p.tipo_entrega !== 'delivery') return { ok: false, mensaje: 'Solo los pedidos con delivery pueden ir en Uber' };
  if (p.estado === 'cancelado') return { ok: false, mensaje: 'El pedido está cancelado' };
  const anterior = p.cadete_id as string | null;
  const { error } = await admin
    .from('tienda_pedidos')
    .update({ uber: true, uber_costo: costo, cadete_id: null, orden_ruta: null, ruta_lote: null, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) return { ok: false, mensaje: error.message };
  await admin
    .from('tienda_pedido_eventos')
    .insert({ pedido_id: id, estado: 'cadete', detalle: `Uber · ${costo ? `costo ${formatPesos(costo)}` : 'costo sin cargar'}` });
  // Listo para salir → sale en Uber
  if (p.estado === 'preparando' || p.estado === 'listo') {
    const r = await cambiarEstadoPedido(admin, id, 'en_camino', { detalle: 'panel · Uber' });
    if (!r.ok) return r;
  }
  if (anterior) {
    if (p.estado === 'en_camino') await reordenarPendientes(admin, anterior).catch(() => undefined);
    if (p.estado === 'entregado' && !p.es_prueba) {
      const { sincronizarJornadaTienda } = await import('@/lib/cadetes/jornadas');
      const r = await sincronizarJornadaTienda(admin, anterior, p.fecha_operativa, usuarioId);
      if (r.estado === 'manual') return { ok: false, mensaje: 'Quedó en Uber, pero la noche del cadete se cargó a mano: corregí sus viajes en Cadetes.' };
      if (r.estado === 'semana_cerrada') return { ok: false, mensaje: 'Quedó en Uber, pero la semana ya está cerrada: los viajes del cadete no se recalcularon.' };
    }
  }
  return { ok: true };
}

// ─── Viajes (uno o varios pedidos con un cadete) ─────────────────────────────

/**
 * Despacha uno o varios pedidos con un cadete en el orden óptimo por calles.
 * Si el cadete ya estaba en la calle, se suman a su viaje y se reordena.
 */
export async function despacharViaje(
  cadeteId: string,
  pedidoIds: string[]
): Promise<{ ok: true; orden: string[] } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  if (!cadeteId) return { ok: false, mensaje: 'Elegí un cadete' };
  if (!Array.isArray(pedidoIds) || pedidoIds.length === 0) return { ok: false, mensaje: 'Elegí al menos un pedido' };
  const admin = createAdminClient();
  return armarViaje(admin, cadeteId, pedidoIds, { despachar: true, detalle: 'panel' });
}

export type ViajeVivo = {
  cadete_id: string;
  nombre: string;
  posicion: { lat: number; lng: number; rumbo: number | null; actualizado_at: string } | null;
  paradas: ParadaViaje[];
};

/** Cadetes con pedidos en camino (y su posición) para los mapas en vivo. */
export async function obtenerViajesVivos(): Promise<{ local: { lat: number; lng: number }; viajes: ViajeVivo[] }> {
  await exigirAdmin();
  const admin = createAdminClient();
  const [cfg, cads, pos, enCamino] = await Promise.all([
    admin.from('tienda_config').select('lat, lng').eq('id', 1).single(),
    admin.from('equipo').select('id, nombre').eq('rol', 'cadete'),
    admin.from('cadetes_posicion').select('equipo_id, lat, lng, rumbo, actualizado_at'),
    admin.from('tienda_pedidos').select('cadete_id').eq('estado', 'en_camino').not('cadete_id', 'is', null),
  ]);
  const nombre = new Map((cads.data || []).map((c: any) => [c.id, c.nombre as string]));
  const posPor = new Map(((pos.data || []) as any[]).map((x) => [x.equipo_id, x]));
  const ids = new Set<string>([
    ...((enCamino.data || []) as any[]).map((p) => p.cadete_id as string),
    // cadetes que compartieron ubicación en los últimos 10 min aunque no lleven nada
    ...((pos.data || []) as any[]).filter((x) => Date.now() - new Date(x.actualizado_at).getTime() < 10 * 60000).map((x) => x.equipo_id as string),
  ]);
  const viajes: ViajeVivo[] = [];
  for (const id of ids) {
    const x = posPor.get(id);
    viajes.push({
      cadete_id: id,
      nombre: nombre.get(id) ?? 'Cadete',
      posicion: x ? { lat: Number(x.lat), lng: Number(x.lng), rumbo: x.rumbo == null ? null : Number(x.rumbo), actualizado_at: x.actualizado_at } : null,
      paradas: await paradasDelCadete(admin, id),
    });
  }
  viajes.sort((a, b) => a.nombre.localeCompare(b.nombre));
  return { local: { lat: Number(cfg.data?.lat), lng: Number(cfg.data?.lng) }, viajes };
}

export async function marcarPagado(id: string, pagado: boolean): Promise<Res> {
  const userId = await exigirAdmin();
  const admin = createAdminClient();
  // Primero la caja: si el cobro ya quedó en una caja cerrada no se desmarca
  if (!pagado) {
    const q = await quitarCobro(admin, id);
    if (!q.ok) return q;
  }
  const { error } = await admin.from('tienda_pedidos').update({ pagado, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) return { ok: false, mensaje: error.message };
  if (pagado) {
    const r = await registrarCobro(admin, id, userId);
    if (!r.ok) return r;
  }
  await admin.from('tienda_pedido_eventos').insert({ pedido_id: id, estado: 'pago', detalle: pagado ? 'Marcado como pagado' : 'Marcado como no pagado' });
  return { ok: true };
}

export async function guardarNotaInterna(id: string, texto: string): Promise<Res> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { error } = await admin
    .from('tienda_pedidos')
    .update({ notas_internas: texto.trim().slice(0, 500) || null, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) return { ok: false, mensaje: error.message };
  return { ok: true };
}

export async function reintentarVolcado(id: string): Promise<Res> {
  await exigirAdmin();
  const admin = createAdminClient();
  try {
    await volcarAlSistema(admin, id);
    const { data } = await admin.from('tienda_pedidos').select('importacion_id').eq('id', id).single();
    if (!data?.importacion_id) return { ok: false, mensaje: 'No se pudo pasar al sistema (¿el pedido está entregado?)' };
    await admin.from('tienda_pedido_eventos').insert({ pedido_id: id, estado: 'volcado_ok', detalle: 'Reintento desde el panel' });
    return { ok: true };
  } catch (e) {
    return { ok: false, mensaje: e instanceof Error ? e.message : 'Error al pasar al sistema' };
  }
}

// ─── Impresión ─────────────────────────────────────────────────────────────

export async function obtenerPedidoImprimir(id: string): Promise<(PedidoTablero & { nombreTienda: string }) | null> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data: p } = await admin.from('tienda_pedidos').select('fecha_operativa').eq('id', id).maybeSingle();
  if (!p) return null;
  const t = await obtenerTablero(p.fecha_operativa);
  const ped = t.pedidos.find((x) => x.id === id);
  if (!ped) return null;
  const config = await cargarConfig(admin);
  return { ...ped, nombreTienda: config.nombre };
}

// ─── Etiquetas ─────────────────────────────────────────────────────────────

export async function guardarEtiquetas(id: string, etiquetas: string[]): Promise<Res> {
  await exigirAdmin();
  const limpias = Array.from(
    new Set((Array.isArray(etiquetas) ? etiquetas : []).map((e) => String(e).trim().slice(0, 24)).filter(Boolean))
  ).slice(0, 8);
  const admin = createAdminClient();
  const { error } = await admin.from('tienda_pedidos').update({ etiquetas: limpias, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) return { ok: false, mensaje: error.message };
  return { ok: true };
}

// ─── Edición de pedidos ────────────────────────────────────────────────────

export async function obtenerCatalogoEdicion(): Promise<CategoriaTienda[]> {
  await exigirAdmin();
  const { categorias } = await cargarCatalogo(createAdminClient(), true);
  return categorias;
}

export type NuevoItemEdicion = {
  producto_id: string;
  presentacion_id?: string | null;
  selecciones: { item_id: string; cantidad: number }[];
  cantidad: number;
  nota?: string;
};

export type EdicionPedido = {
  cliente_nombre: string;
  cliente_telefono: string;
  direccion: string | null;
  referencia: string | null;
  nota: string | null;
  medio_pago: MedioPago;
  envio: number | null; // null = no cambia
  items: { id: string; cantidad: number }[]; // los que no vienen se quitan
  nuevos: NuevoItemEdicion[];
};

const EDITABLES: EstadoPedido[] = ['nuevo', 'preparando', 'listo'];

/** Total de una línea congelada con otra cantidad (mismo criterio que calcularLinea). */
function totalCongelado(precioUnitario: number, opciones: OpcionCongelada[], cantidad: number) {
  let porUnidad = 0;
  let porLinea = 0;
  for (const o of opciones) {
    const v = Number(o.precio) * Number(o.cantidad);
    if (o.por_unidad === false) porLinea += v;
    else porUnidad += v;
  }
  return (precioUnitario + porUnidad) * cantidad + porLinea;
}

// Stock controlado que consume un conjunto de líneas (mismo criterio que
// crearPedidoTienda: producto, presentación e ítems de opción con stock no nulo).
type ItemStock = { tabla: 'producto' | 'presentacion' | 'item'; id: string; cantidad: number; nombre: string };

async function stockRequerido(
  admin: ReturnType<typeof createAdminClient>,
  lineas: { tienda_producto_id: string | null; presentacion_id?: string | null; cantidad: number; opciones: OpcionCongelada[]; nombre: string }[]
): Promise<ItemStock[]> {
  const prodIds = Array.from(new Set(lineas.map((l) => l.tienda_producto_id).filter((x): x is string => !!x)));
  const presIds = Array.from(new Set(lineas.map((l) => l.presentacion_id).filter((x): x is string => !!x)));
  const itemIds = Array.from(new Set(lineas.flatMap((l) => l.opciones.map((o) => o.item_id)).filter(Boolean)));
  const [prods, pres, items] = await Promise.all([
    prodIds.length ? admin.from('tienda_productos').select('id, nombre, stock').in('id', prodIds) : Promise.resolve({ data: [] as any[] }),
    presIds.length ? admin.from('tienda_presentaciones').select('id, nombre, stock').in('id', presIds) : Promise.resolve({ data: [] as any[] }),
    itemIds.length ? admin.from('tienda_opcion_items').select('id, nombre, stock').in('id', itemIds) : Promise.resolve({ data: [] as any[] }),
  ]);
  const conStock = (rows: any[] | null) => new Map((rows || []).filter((r) => r.stock != null).map((r) => [r.id as string, r.nombre as string]));
  const mProd = conStock(prods.data);
  const mPres = conStock(pres.data);
  const mItem = conStock(items.data);
  const acc = new Map<string, ItemStock>();
  const sumar = (tabla: ItemStock['tabla'], id: string, cantidad: number, nombre: string) => {
    const k = `${tabla}:${id}`;
    const v = acc.get(k) ?? { tabla, id, cantidad: 0, nombre };
    v.cantidad += cantidad;
    acc.set(k, v);
  };
  for (const l of lineas) {
    if (l.tienda_producto_id && mProd.has(l.tienda_producto_id)) sumar('producto', l.tienda_producto_id, l.cantidad, mProd.get(l.tienda_producto_id)!);
    if (l.presentacion_id && mPres.has(l.presentacion_id)) sumar('presentacion', l.presentacion_id, l.cantidad, l.nombre);
    for (const o of l.opciones) {
      if (mItem.has(o.item_id)) sumar('item', o.item_id, o.por_unidad === false ? o.cantidad : o.cantidad * l.cantidad, mItem.get(o.item_id)!);
    }
  }
  return Array.from(acc.values());
}

export async function editarPedido(id: string, e: EdicionPedido): Promise<Res> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data: p } = await admin.from('tienda_pedidos').select('*').eq('id', id).single();
  if (!p) return { ok: false, mensaje: 'Pedido no encontrado' };
  if (!EDITABLES.includes(p.estado)) return { ok: false, mensaje: 'Solo se editan pedidos nuevos, en preparación o listos' };

  const nombre = (e.cliente_nombre || '').trim().slice(0, 80);
  if (nombre.length < 2) return { ok: false, mensaje: 'Ingresá el nombre del cliente' };
  if (!telefonoValido(e.cliente_telefono)) return { ok: false, mensaje: 'Revisá el teléfono (código de área + número)' };
  if (!['efectivo', 'transferencia', 'mercadopago'].includes(e.medio_pago)) return { ok: false, mensaje: 'Medio de pago inválido' };
  if (p.tipo_entrega === 'delivery' && !(e.direccion || '').trim()) return { ok: false, mensaje: 'Un delivery necesita dirección' };
  if (e.envio != null && (!Number.isFinite(Number(e.envio)) || Number(e.envio) < 0)) return { ok: false, mensaje: 'Envío inválido' };

  const { data: actuales } = await admin.from('tienda_pedido_items').select('*').eq('pedido_id', id);
  const porId = new Map((actuales || []).map((it: any) => [it.id, it]));
  const cambios: string[] = [];

  // Ítems existentes
  const quedan = new Map<string, number>();
  for (const it of e.items || []) {
    if (!porId.has(it.id)) return { ok: false, mensaje: 'Un producto del pedido ya no existe; recargá' };
    const c = Math.floor(Number(it.cantidad));
    if (!Number.isInteger(c) || c < 1 || c > 50) return { ok: false, mensaje: 'Cantidad inválida' };
    quedan.set(it.id, c);
  }
  const actualizados: { id: string; cantidad: number; total: number }[] = [];
  let subtotal = 0;
  for (const it of actuales || []) {
    if (!quedan.has(it.id)) {
      cambios.push(`Quitó ${it.cantidad}× ${it.nombre}`);
      continue;
    }
    const c = quedan.get(it.id)!;
    const total = totalCongelado(Number(it.precio_unitario), (it.opciones || []) as OpcionCongelada[], c);
    subtotal += total;
    if (c !== it.cantidad) {
      cambios.push(`${it.nombre}: ${it.cantidad} → ${c}`);
      actualizados.push({ id: it.id, cantidad: c, total });
    }
  }

  // Ítems nuevos (precios del catálogo actual, recalculados acá)
  const nuevos: any[] = [];
  if ((e.nuevos || []).length) {
    const catalogo = await cargarCatalogo(admin, true);
    const productos = new Map(catalogo.categorias.flatMap((c) => c.productos).map((x) => [x.id, x]));
    for (const ni of e.nuevos) {
      const prod = productos.get(ni.producto_id);
      if (!prod) return { ok: false, mensaje: 'Un producto agregado ya no está en la carta' };
      const cant = Math.floor(Number(ni.cantidad));
      const l = calcularLinea(prod, ni.selecciones || [], cant, { itemSistema: catalogo.itemSistema, presentacionId: ni.presentacion_id ?? null });
      if (!l.ok) return { ok: false, mensaje: l.error || 'Revisá el producto agregado' };
      subtotal += l.total;
      const nombreLinea = l.presentacion ? `${prod.nombre} · ${l.presentacion.nombre}` : prod.nombre;
      const presSistema = (catalogo as { presentacionSistema?: Map<string, string | null> }).presentacionSistema;
      nuevos.push({
        pedido_id: id,
        tienda_producto_id: prod.id,
        producto_id: (l.presentacion ? presSistema?.get(l.presentacion.id) : null) ?? catalogo.productoSistema.get(prod.id) ?? null,
        ...(l.presentacion ? { presentacion_id: l.presentacion.id, presentacion_nombre: l.presentacion.nombre } : {}),
        nombre: nombreLinea,
        precio_unitario: l.base,
        cantidad: cant,
        opciones: l.opciones,
        nota: (ni.nota || '').trim().slice(0, 200) || null,
        total: l.total,
      });
      cambios.push(`Agregó ${cant}× ${nombreLinea}`);
    }
  }
  if (quedan.size + nuevos.length === 0) return { ok: false, mensaje: 'El pedido tiene que tener al menos un producto. Si no va, cancelalo.' };

  const descuento = Math.min(num(p.descuento), subtotal);
  const descPromos = Math.min(num(p.descuento_promos), Math.max(0, subtotal - descuento));
  const envio = e.envio != null ? Math.round(Number(e.envio)) : num(p.envio);
  const total = Math.max(0, subtotal - descuento - descPromos + envio);
  const totalCambia = Math.round(total) !== Math.round(num(p.total));
  if (p.pagado && totalCambia) {
    return { ok: false, mensaje: 'El pedido ya figura pagado y el total cambiaría. Desmarcá el pago, editá y volvé a cobrar.' };
  }

  // Datos del pedido
  const tel = normalizarTelefono(e.cliente_telefono);
  const campos: Record<string, unknown> = {
    cliente_nombre: nombre,
    cliente_telefono: tel,
    direccion: p.tipo_entrega === 'delivery' ? (e.direccion || '').trim().slice(0, 200) : null,
    referencia: (e.referencia || '').trim().slice(0, 200) || null,
    nota: (e.nota || '').trim().slice(0, 300) || null,
    medio_pago: e.medio_pago,
    envio,
    subtotal,
    descuento,
    total,
  };
  const etiquetaCampo: Record<string, string> = {
    cliente_nombre: 'nombre',
    cliente_telefono: 'teléfono',
    direccion: 'dirección',
    referencia: 'referencia',
    nota: 'nota',
    medio_pago: 'medio de pago',
    envio: 'envío',
  };
  for (const [k, l] of Object.entries(etiquetaCampo)) {
    const antes = p[k] == null ? '' : String(p[k]);
    const despues = campos[k] == null ? '' : String(campos[k]);
    if (k === 'envio' ? Number(antes) !== Number(despues) : antes !== despues) cambios.push(`Cambió ${l}`);
  }
  if (cambios.length === 0) return { ok: true };

  // Stock controlado: se devuelve lo reservado y se reserva lo nuevo, todo o
  // nada. Si no alcanza, se vuelve a reservar lo de antes y no se toca el pedido.
  const quitar = (actuales || []).filter((it: any) => !quedan.has(it.id)).map((it: any) => it.id);
  const itemsCambian = actualizados.length > 0 || quitar.length > 0 || nuevos.length > 0;
  const stockAnterior: unknown[] = Array.isArray(p.stock_descontado) ? p.stock_descontado : [];
  let stockNuevo: unknown[] = stockAnterior;
  if (itemsCambian) {
    const finales = [
      ...(actuales || [])
        .filter((it: any) => quedan.has(it.id))
        .map((it: any) => ({
          tienda_producto_id: it.tienda_producto_id,
          presentacion_id: it.presentacion_id ?? null,
          cantidad: quedan.get(it.id)!,
          opciones: (it.opciones || []) as OpcionCongelada[],
          nombre: it.nombre,
        })),
      ...nuevos.map((n) => ({
        tienda_producto_id: n.tienda_producto_id,
        presentacion_id: n.presentacion_id ?? null,
        cantidad: n.cantidad,
        opciones: n.opciones as OpcionCongelada[],
        nombre: n.nombre,
      })),
    ];
    const requerido = await stockRequerido(admin, finales);
    if (stockAnterior.length || requerido.length) {
      if (stockAnterior.length) {
        const { error: eRep } = await admin.rpc('tienda_reponer_stock', { p_items: stockAnterior });
        if (eRep) return { ok: false, mensaje: 'No se pudo ajustar el stock. Probá de nuevo.' };
      }
      if (requerido.length) {
        const { data: desc, error: eDesc } = await admin.rpc('tienda_descontar_stock', { p_items: requerido });
        if (eDesc) {
          if (stockAnterior.length) await admin.rpc('tienda_descontar_stock', { p_items: stockAnterior });
          const m = /SIN_STOCK:(.+)/.exec(eDesc.message || '');
          return { ok: false, mensaje: m ? `No alcanza el stock de ${m[1].trim()}. El pedido no se modificó.` : 'No se pudo reservar el stock.' };
        }
        stockNuevo = Array.isArray(desc) ? desc : [];
      } else {
        stockNuevo = [];
      }
      campos.stock_descontado = stockNuevo;
    }
  }
  const revertirStock = async () => {
    if (stockNuevo === stockAnterior) return;
    if (stockNuevo.length) await admin.rpc('tienda_reponer_stock', { p_items: stockNuevo });
    if (stockAnterior.length) await admin.rpc('tienda_descontar_stock', { p_items: stockAnterior });
  };

  // Aplicar
  if (nuevos.length) {
    const { error } = await admin.from('tienda_pedido_items').insert(nuevos);
    if (error) {
      await revertirStock();
      return { ok: false, mensaje: error.message };
    }
  }
  for (const u of actualizados) {
    await admin.from('tienda_pedido_items').update({ cantidad: u.cantidad, total: u.total }).eq('id', u.id);
  }
  if (quitar.length) await admin.from('tienda_pedido_items').delete().in('id', quitar);
  const ahora = new Date().toISOString();
  const { error } = await admin.from('tienda_pedidos').update({ ...campos, editado_at: ahora, updated_at: ahora }).eq('id', id);
  if (error) {
    await revertirStock();
    return { ok: false, mensaje: error.message };
  }
  await admin.from('tienda_pedido_eventos').insert({ pedido_id: id, estado: 'editado', detalle: cambios.join(' · ').slice(0, 300) });
  return { ok: true };
}

// ─── Duplicar ──────────────────────────────────────────────────────────────

export async function duplicarPedido(id: string): Promise<{ ok: true; numero: number } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data: p } = await admin.from('tienda_pedidos').select('*').eq('id', id).single();
  if (!p) return { ok: false, mensaje: 'Pedido no encontrado' };
  const { data: items } = await admin.from('tienda_pedido_items').select('*').eq('pedido_id', id);
  const carrito: ItemCarrito[] = [];
  for (const it of items || []) {
    if (!it.tienda_producto_id) return { ok: false, mensaje: `"${it.nombre}" ya no está en la carta` };
    carrito.push({
      key: `${it.id}`,
      producto_id: it.tienda_producto_id,
      cantidad: it.cantidad,
      selecciones: ((it.opciones || []) as OpcionCongelada[]).map((o) => ({ item_id: o.item_id, cantidad: o.cantidad })),
      nota: it.nota || undefined,
      ...(it.presentacion_id ? { presentacion_id: it.presentacion_id } : {}),
    });
  }
  const r = await crearPedidoTienda(
    admin,
    {
      items: carrito,
      tipo_entrega: p.tipo_entrega,
      cliente_nombre: p.cliente_nombre,
      cliente_telefono: p.cliente_telefono,
      direccion: p.direccion ?? undefined,
      referencia: p.referencia ?? undefined,
      lat: p.lat,
      lng: p.lng,
      medio_pago: p.medio_pago,
      nota: p.nota ?? undefined,
    },
    { origen: 'mostrador' }
  );
  if (!r.ok) return r;
  await admin.from('tienda_pedido_eventos').insert({ pedido_id: r.id, estado: 'editado', detalle: `Copia del pedido #${p.numero} (precios actuales)` });
  return { ok: true, numero: r.numero };
}

// ─── Mover en lote ─────────────────────────────────────────────────────────

export async function moverPedidos(
  ids: string[],
  estado: EstadoPedido
): Promise<{ movidos: number; errores: { numero: number | null; mensaje: string }[] }> {
  await exigirAdmin();
  if (estado === 'cancelado' || !ESTADOS.includes(estado)) return { movidos: 0, errores: [{ numero: null, mensaje: 'Estado no permitido en lote' }] };
  const admin = createAdminClient();
  const unicos = Array.from(new Set(ids)).slice(0, 50);
  const { data: filas } = await admin.from('tienda_pedidos').select('id, numero').in('id', unicos);
  const numero = new Map((filas || []).map((f: any) => [f.id, f.numero as number]));
  let movidos = 0;
  const errores: { numero: number | null; mensaje: string }[] = [];
  for (const id of unicos) {
    const r = await cambiarEstadoPedido(admin, id, estado, { detalle: 'panel (lote)' });
    if (r.ok) movidos++;
    else errores.push({ numero: numero.get(id) ?? null, mensaje: r.mensaje });
  }
  return { movidos, errores };
}

// ─── Exportar a Excel ──────────────────────────────────────────────────────

export type FilaExportPedido = Record<string, string | number | null>;

export async function exportarPedidos(
  desde: string,
  hasta: string
): Promise<{ pedidos: FilaExportPedido[]; items: FilaExportPedido[]; efectivo: FilaExportPedido[]; transferencia: FilaExportPedido[] }> {
  await exigirAdmin();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta) || desde > hasta) throw new Error('Rango inválido');
  const admin = createAdminClient();
  const pedidos: any[] = [];
  for (let i = 0; i < 50; i++) {
    const { data, error } = await admin
      .from('tienda_pedidos')
      .select('*')
      .gte('fecha_operativa', desde)
      .lte('fecha_operativa', hasta)
      .order('numero')
      .range(i * 1000, i * 1000 + 999);
    if (error) throw new Error(error.message);
    pedidos.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  const ids = pedidos.map((p) => p.id);
  const items: any[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data } = await admin.from('tienda_pedido_items').select('*').in('pedido_id', ids.slice(i, i + 200));
    items.push(...(data || []));
  }
  const cadIds = Array.from(new Set(pedidos.map((p) => p.cadete_id).filter(Boolean)));
  const cadetes = new Map<string, string>();
  if (cadIds.length) {
    const { data } = await admin.from('equipo').select('id, nombre').in('id', cadIds);
    for (const c of data || []) cadetes.set(c.id, c.nombre);
  }
  const fmt = (iso: string | null) =>
    iso ? new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)) : null;
  const numeroPor = new Map(pedidos.map((p) => [p.id, p.numero]));
  const validos = pedidos.filter((p) => p.estado !== 'cancelado');
  const nombreCad = (p: any) => (p.cadete_id ? cadetes.get(p.cadete_id) ?? '' : p.tipo_entrega === 'retiro' ? 'Retira en local' : '');
  const fila = (vacia: FilaExportPedido, base: FilaExportPedido): FilaExportPedido => ({ ...Object.fromEntries(Object.keys(base).map((k) => [k, null])), ...vacia });

  // Hoja Efectivo: lo que tiene que haber en la caja
  const ef = validos.filter((p) => p.medio_pago === 'efectivo');
  const efectivo: FilaExportPedido[] = ef.map((p) => ({
    Número: p.numero,
    Noche: p.fecha_operativa,
    Cliente: p.cliente_nombre,
    Entrega: p.tipo_entrega,
    Cadete: nombreCad(p),
    Total: num(p.total),
    Recibido: p.efectivo_recibido == null ? null : num(p.efectivo_recibido),
    Propina: p.efectivo_propina == null ? null : num(p.efectivo_propina),
    Cambio: p.efectivo_cambio == null ? null : num(p.efectivo_cambio),
  }));
  if (efectivo.length) {
    const sum = (k: string) => ef.reduce((a, p) => a + num(p[k] ?? 0), 0);
    const base = efectivo[0];
    efectivo.push(fila({}, base));
    efectivo.push(fila({ Cliente: 'TOTAL PEDIDOS EN EFECTIVO', Total: sum('total') }, base));
    efectivo.push(fila({ Cliente: 'Propinas', Propina: sum('efectivo_propina') }, base));
    efectivo.push(fila({ Cliente: 'Cambio (pagaron de más)', Cambio: sum('efectivo_cambio') }, base));
    efectivo.push(fila({ Cliente: 'TOTAL QUE DEBE HABER EN CAJA', Total: sum('total') + sum('efectivo_propina') + sum('efectivo_cambio') }, base));
  }

  // Hoja Transferencia: lo que tiene que haber en la cuenta
  const tr = validos.filter((p) => p.medio_pago === 'transferencia');
  const transferencia: FilaExportPedido[] = tr.map((p) => ({
    Número: p.numero,
    Noche: p.fecha_operativa,
    Cliente: p.cliente_nombre,
    Teléfono: String(p.cliente_telefono).replace(/^549/, ''),
    Entrega: p.tipo_entrega,
    Total: num(p.total),
    Confirmada: p.pagado ? 'sí' : 'no',
  }));
  if (transferencia.length) {
    const base = transferencia[0];
    const conf = tr.filter((p) => p.pagado).reduce((a, p) => a + num(p.total), 0);
    const totalTr = tr.reduce((a, p) => a + num(p.total), 0);
    transferencia.push(fila({}, base));
    transferencia.push(fila({ Cliente: 'TOTAL QUE DEBE HABER EN LA CUENTA', Total: totalTr }, base));
    transferencia.push(fila({ Cliente: 'Confirmadas (vi el comprobante)', Total: conf }, base));
    if (totalTr - conf > 0) transferencia.push(fila({ Cliente: 'Sin confirmar: revisar', Total: totalTr - conf }, base));
  }

  return {
    efectivo,
    transferencia,
    pedidos: pedidos.map((p) => ({
      Número: p.numero,
      Noche: p.fecha_operativa,
      Creado: fmt(p.created_at),
      Estado: p.estado,
      Origen: p.origen,
      Entrega: p.tipo_entrega,
      Cliente: p.cliente_nombre,
      Teléfono: String(p.cliente_telefono).replace(/^549/, ''),
      Dirección: p.direccion,
      Referencia: p.referencia,
      Zona: p.zona_nombre,
      Viajes: p.viajes,
      Subtotal: num(p.subtotal),
      Descuento: num(p.descuento) + num(p.descuento_promos),
      Cupón: p.cupon_codigo,
      Envío: num(p.envio),
      Total: num(p.total),
      'Medio de pago': p.medio_pago,
      Pagado: p.pagado ? 'sí' : 'no',
      'Efectivo recibido': p.efectivo_recibido == null ? null : num(p.efectivo_recibido),
      Propina: p.efectivo_propina == null ? null : num(p.efectivo_propina),
      Cambio: p.efectivo_cambio == null ? null : num(p.efectivo_cambio),
      Cadete: p.cadete_id ? cadetes.get(p.cadete_id) ?? '' : null,
      Aceptado: fmt(p.aceptado_at),
      Listo: fmt(p.listo_at),
      Salió: fmt(p.salio_at),
      Entregado: fmt(p.entregado_at),
      'Motivo cancelación': p.cancelado_motivo,
      Etiquetas: Array.isArray(p.etiquetas) ? p.etiquetas.join(', ') : null,
      'Nota cliente': p.nota,
      'Notas internas': p.notas_internas,
      'Datos extra': normalizarCampos(p.campos_extra).map((c) => `${c.etiqueta}: ${c.valor}`).join(' | ') || null,
    })),
    items: items.map((it) => ({
      Pedido: numeroPor.get(it.pedido_id) ?? null,
      Producto: it.nombre,
      Cantidad: it.cantidad,
      'Precio unitario': num(it.precio_unitario),
      Opciones: ((it.opciones || []) as OpcionCongelada[]).map((o) => `${o.cantidad > 1 ? o.cantidad + '× ' : ''}${o.nombre}${o.precio ? ` (+$${o.precio})` : ''}`).join(', ') || null,
      Nota: it.nota,
      Total: num(it.total),
    })),
  };
}

// ─── Confirmación manual (pedido confirmado por teléfono / en persona) ─────

export async function marcarConfirmado(id: string): Promise<Res> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { error } = await admin
    .from('tienda_pedidos')
    .update({ confirmado_at: new Date().toISOString(), confirmado_por: 'panel' })
    .eq('id', id)
    .is('confirmado_at', null);
  if (error) return { ok: false, mensaje: error.message };
  await admin.from('tienda_pedido_eventos').insert({ pedido_id: id, estado: 'confirmado', detalle: 'panel' });
  return { ok: true };
}

// ─── Efectivo de cadetes por viaje ────────────────────────────────────────
// El tomador de pedidos confirma lo que el cadete trajo al volver. Cada
// pedido queda con efectivo_recibido = su total y se registra UN ingreso en
// efectivo en la caja (pedidos_ref = los pedidos incluidos). La rendición de
// fin de noche descuenta lo ya recibido.

export async function recibirEfectivoCadete(cadeteId: string, pedidoIds: string[], monto: number, propinaRaw?: number | null): Promise<Res> {
  const usuarioId = await exigirAdmin();
  const ids = Array.from(new Set((pedidoIds || []).filter((x) => typeof x === 'string'))).slice(0, 30);
  if (!ids.length) return { ok: false, mensaje: 'No hay pedidos para recibir' };
  const recibido = Math.round(Number(monto));
  if (!Number.isFinite(recibido) || recibido <= 0 || recibido > 1e8) return { ok: false, mensaje: 'Revisá el monto recibido' };
  const admin = createAdminClient();
  const { data: peds } = await admin
    .from('tienda_pedidos')
    .select('id, numero, total, estado, medio_pago, tipo_entrega, cadete_id, efectivo_recibido_at')
    .in('id', ids);
  if (!peds || peds.length !== ids.length) return { ok: false, mensaje: 'Algún pedido ya no existe' };
  for (const p of peds) {
    if (p.cadete_id !== cadeteId) return { ok: false, mensaje: `El pedido #${p.numero} es de otro cadete` };
    if (p.estado !== 'entregado' || p.medio_pago !== 'efectivo' || p.tipo_entrega !== 'delivery') {
      return { ok: false, mensaje: `El pedido #${p.numero} no es un delivery en efectivo entregado` };
    }
    if (p.efectivo_recibido_at) return { ok: false, mensaje: `El efectivo del pedido #${p.numero} ya se recibió` };
  }
  const esperado = peds.reduce((a, p) => a + Number(p.total), 0);
  const dif = recibido - esperado;
  // Si rindió de más, lo que sobra se separa en propina + cambio (suman la diferencia)
  let propina: number | null = null;
  let cambio: number | null = null;
  if (dif > 0) {
    propina = Math.round(Number(propinaRaw ?? dif));
    if (!Number.isFinite(propina) || propina < 0 || propina > dif) return { ok: false, mensaje: 'La propina no puede ser más que lo que sobra' };
    cambio = dif - propina;
  }
  const { data: cad } = await admin.from('equipo').select('nombre').eq('id', cadeteId).maybeSingle();
  const nums = [...peds].sort((a, b) => a.numero - b.numero).map((p) => `#${p.numero}`).join(', ');
  const ahora = new Date().toISOString();
  const turno = await turnoAbierto(admin);

  const { error: eMov } = await admin.from('caja_movimientos').insert({
    turno_id: turno?.id ?? null,
    tipo: 'ingreso',
    medio: 'efectivo',
    monto: recibido,
    motivo: `Efectivo de ${cad?.nombre ?? 'cadete'}: ${nums}${
      dif > 0
        ? ` (sobran $${dif.toLocaleString('es-AR')}: propina $${(propina ?? 0).toLocaleString('es-AR')} · cambio $${(cambio ?? 0).toLocaleString('es-AR')})`
        : dif < 0
          ? ` (faltan $${Math.abs(dif).toLocaleString('es-AR')})`
          : ''
    }`,
    pedido_id: null,
    pedidos_ref: ids,
    registrado_por: usuarioId,
  });
  if (eMov) return { ok: false, mensaje: eMov.message };

  // Si el encargado le recibió la plata, el cadete está en el local
  await admin.from('equipo').update({ en_local_at: ahora }).eq('id', cadeteId);

  // Lo recibido se reparte por pedido; la diferencia (si faltó o sobró) queda en
  // el último, así "ya entregó" y la rendición del cadete reflejan lo real.
  const ordenados = [...peds].sort((a, b) => a.numero - b.numero);
  for (const [i, p] of ordenados.entries()) {
    const ultimo = i === ordenados.length - 1;
    const monto = Number(p.total) + (ultimo ? dif : 0);
    await admin
      .from('tienda_pedidos')
      .update({
        efectivo_recibido: monto,
        efectivo_recibido_at: ahora,
        efectivo_recibido_por: usuarioId,
        ...(ultimo && dif > 0 ? { efectivo_propina: propina, efectivo_cambio: cambio } : {}),
      })
      .eq('id', p.id);
    await admin.from('tienda_pedido_eventos').insert({
      pedido_id: p.id,
      estado: 'efectivo_recibido',
      detalle:
        dif > 0
          ? `Recibido junto con ${nums}: $${recibido} (esperado $${esperado}; propina $${propina}, cambio $${cambio})`
          : dif < 0
            ? `Recibido junto con ${nums}: $${recibido} (esperado $${esperado})`
            : `Recibido junto con ${nums}`,
    });
  }
  return { ok: true };
}

/** Deshace una recepción (solo si su movimiento no quedó en una caja cerrada). */
export async function deshacerEfectivoCadete(pedidoIds: string[]): Promise<Res> {
  await exigirAdmin();
  const ids = Array.from(new Set((pedidoIds || []).filter((x) => typeof x === 'string'))).slice(0, 30);
  if (!ids.length) return { ok: false, mensaje: 'Nada para deshacer' };
  const admin = createAdminClient();
  const { data: movs } = await admin.from('caja_movimientos').select('id, turno_id, pedidos_ref').eq('tipo', 'ingreso').overlaps('pedidos_ref', ids);
  for (const m of movs || []) {
    if (m.turno_id) {
      const { data: t } = await admin.from('caja_turnos').select('cerrado_at').eq('id', m.turno_id).single();
      if (t?.cerrado_at) return { ok: false, mensaje: 'Ese efectivo ya quedó en una caja cerrada: no se puede deshacer.' };
    }
  }
  const todos = Array.from(new Set([...ids, ...((movs || []).flatMap((m: any) => (m.pedidos_ref as string[]) || []))]));
  if (movs?.length) {
    const { error } = await admin.from('caja_movimientos').delete().in('id', movs.map((m: any) => m.id));
    if (error) return { ok: false, mensaje: error.message };
  }
  await admin
    .from('tienda_pedidos')
    .update({ efectivo_recibido: null, efectivo_recibido_at: null, efectivo_recibido_por: null, efectivo_propina: null, efectivo_cambio: null })
    .in('id', todos);
  return { ok: true };
}

// ─── Cadete nuevo desde el panel ──────────────────────────────────────────
// Para cuando justo viene alguien que no está cargado: queda guardado en
// Equipo (rol cadete) con su link de la app ya generado. Si ya existía con
// ese nombre, se reactiva y se reusa su link.
export async function crearCadeteRapido(
  nombreRaw: string,
  telefonoRaw: string
): Promise<{ ok: true; id: string; nombre: string; token: string; telefono: string | null; existia: boolean } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  const nombre = nombreRaw.trim().replace(/\s+/g, ' ').slice(0, 60);
  if (nombre.length < 2) return { ok: false, mensaje: 'Escribí el nombre del cadete' };
  const telefono = telefonoRaw.trim() ? normalizarTelefono(telefonoRaw) : null;
  if (telefono && !telefonoValido(telefono)) return { ok: false, mensaje: 'El teléfono no parece válido (ej. 341 555 1234)' };
  const admin = createAdminClient();
  const { randomBytes } = await import('crypto');
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const nuevoToken = () => Array.from(randomBytes(24), (b) => abc[b % abc.length]).join('');

  const { data: ex } = await admin.from('equipo').select('id, nombre, rol, telefono, acceso_token').eq('es_prueba', false).ilike('nombre', nombre.replace(/[\\%_]/g, (c) => '\\' + c)).limit(1).maybeSingle();
  if (ex) {
    if (ex.rol !== 'cadete') return { ok: false, mensaje: `Ya hay alguien del equipo llamado "${ex.nombre}" que no es cadete. Usá otro nombre (ej. con apellido).` };
    const token = ex.acceso_token || nuevoToken();
    const { error } = await admin
      .from('equipo')
      .update({ activo: true, acceso_token: token, ...(telefono && !ex.telefono ? { telefono } : {}) })
      .eq('id', ex.id);
    if (error) return { ok: false, mensaje: error.message };
    return { ok: true, id: ex.id, nombre: ex.nombre, token, telefono: telefono ?? ex.telefono ?? null, existia: true };
  }
  const token = nuevoToken();
  const { data, error } = await admin
    .from('equipo')
    .insert({ nombre, rol: 'cadete', telefono, activo: true, acceso_token: token })
    .select('id')
    .single();
  if (error || !data) return { ok: false, mensaje: error?.code === '23505' ? 'Ya existe alguien con ese nombre' : error?.message || 'No se pudo crear' };
  return { ok: true, id: data.id, nombre, token, telefono, existia: false };
}

// ─── Link de la app del cadete (para mandárselo al asignarle un viaje) ─────
export async function linkCadete(
  cadeteId: string
): Promise<{ ok: true; nombre: string; token: string; telefono: string | null } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  const admin = createAdminClient();
  const { data: c } = await admin.from('equipo').select('id, nombre, rol, telefono, acceso_token').eq('id', cadeteId).maybeSingle();
  if (!c || c.rol !== 'cadete') return { ok: false, mensaje: 'Cadete no encontrado' };
  let token = c.acceso_token as string | null;
  if (!token) {
    const { randomBytes } = await import('crypto');
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
    token = Array.from(randomBytes(24), (b) => abc[b % abc.length]).join('');
    const { error } = await admin.from('equipo').update({ acceso_token: token }).eq('id', c.id).is('acceso_token', null);
    if (error) return { ok: false, mensaje: error.message };
    // Si justo otro lo generó al mismo tiempo, usar ese
    const { data: re } = await admin.from('equipo').select('acceso_token').eq('id', c.id).single();
    token = (re?.acceso_token as string) || token;
  }
  return { ok: true, nombre: c.nombre, token, telefono: c.telefono ?? null };
}
