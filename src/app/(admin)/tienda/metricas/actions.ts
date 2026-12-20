'use server';

// Métricas de la tienda propia: tráfico y embudo (tienda_eventos) cruzados con
// los pedidos reales (tienda_pedidos). Todo se calcula en memoria sobre el
// rango pedido; los volúmenes de una hamburguesería lo permiten de sobra.

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { cierreDeNoche } from '@/lib/tienda/limpieza';

async function exigirAdmin() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
}

type Admin = ReturnType<typeof createAdminClient>;

// PostgREST corta en 1000 filas: se pagina.
async function todo<T>(armar: (desde: number, hasta: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < 100; i++) {
    const { data, error } = await armar(i * 1000, i * 1000 + 999);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

const TZ = 'America/Argentina/Buenos_Aires';
function partesAR(iso: string) {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: TZ, weekday: 'short', hour: '2-digit', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(iso));
  const g = (t: string) => p.find((x) => x.type === t)?.value || '';
  const dias: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };
  return { dia: dias[g('weekday')], hora: Number(g('hour')) % 24, fecha: `${g('year')}-${g('month')}-${g('day')}` };
}
function sumarDias(f: string, n: number) {
  const d = new Date(f + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const minutos = (a?: string | null, b?: string | null) => (a && b ? (new Date(b).getTime() - new Date(a).getTime()) / 60000 : null);
const prom = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x != null && x >= 0 && x < 600);
  return v.length ? Math.round((v.reduce((a, b) => a + b, 0) / v.length) * 10) / 10 : null;
};

export type Metricas = {
  rango: { desde: string; hasta: string; dias: number };
  kpis: {
    ventas: number;
    pedidos: number;
    ticket: number;
    visitantes: number;
    sesiones: number;
    conversion: number | null;  // % sesiones con compra
    rebote: number | null;      // % sesiones que solo vieron la portada
    clientes: number;
    clientesNuevos: number;
    cancelados: number;
    envioCobrado: number;
    descuentos: number;
  };
  embudo: { paso: string; sesiones: number }[];
  fuentes: { fuente: string; sesiones: number; compras: number; ventas: number }[];
  dispositivos: { dispositivo: string; sesiones: number; compras: number }[];
  diario: { fecha: string; sesiones: number; pedidos: number; ventas: number }[];
  calor: number[][]; // [día 0=lun..6=dom][hora 0..23] → pedidos
  puntos: { lat: number; lng: number; total: number }[];
  local: { lat: number; lng: number };
  productos: { id: string; nombre: string; vistas: number; agregados: number; vendidos: number; ventas: number }[];
  clientesTop: { telefono: string; nombre: string; pedidos: number; gastado: number; ultimo: string; nuevo: boolean }[];
  cupones: { codigo: string; usos: number; descuento: number; ventas: number }[];
  pagos: { medio: string; pedidos: number; ventas: number }[];
  entregas: { tipo: string; pedidos: number; ventas: number }[];
  zonas: { zona: string; pedidos: number; envio: number }[];
  tiempos: { aceptar: number | null; cocina: number | null; esperaDespacho: number | null; viaje: number | null; total: number | null; retiroListo: number | null };
  cadetes: { nombre: string; entregas: number; viajes: number; viajeProm: number | null }[];
  cancelaciones: { motivo: string; pedidos: number }[];
  canceladoPor: { nombre: string; pedidos: number }[];
};

export async function obtenerMetricas(desde: string, hasta: string): Promise<Metricas> {
  await exigirAdmin();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta) || desde > hasta) throw new Error('Rango inválido');
  const admin: Admin = createAdminClient();

  // Eventos: por hora AR. La noche operativa corre hasta las 6 am del día siguiente.
  const inicioISO = new Date(`${desde}T06:00:00-03:00`).toISOString();
  const finISO = new Date(`${sumarDias(hasta, 1)}T06:00:00-03:00`).toISOString();

  const [pedidos, eventos, cfg, prods] = await Promise.all([
    todo<any>((a, b) =>
      admin
        .from('tienda_pedidos')
        .select('id, numero, estado, tipo_entrega, cliente_nombre, cliente_telefono, lat, lng, zona_nombre, viajes, subtotal, descuento, descuento_promos, cupon_codigo, envio, total, medio_pago, cadete_id, created_at, aceptado_at, listo_at, salio_at, entregado_at, cancelado_motivo, cancelado_por, fecha_operativa, equipo:cadete_id(nombre)')
        .gte('fecha_operativa', desde)
        .lte('fecha_operativa', hasta)
        .eq('es_prueba', false)
        .order('created_at')
        .range(a, b)
    ),
    todo<any>((a, b) =>
      admin
        .from('tienda_eventos')
        .select('visitante, sesion, tipo, producto_id, valor, fuente, dispositivo, created_at')
        .gte('created_at', inicioISO)
        .lt('created_at', finISO)
        .order('id')
        .range(a, b)
    ),
    admin.from('tienda_config').select('lat, lng').eq('id', 1).single(),
    admin.from('tienda_productos').select('id, nombre'),
  ]);

  const validos = pedidos.filter((p) => p.estado !== 'cancelado');
  const idsValidos = validos.map((p) => p.id);
  const items: any[] = [];
  for (let i = 0; i < idsValidos.length; i += 200) {
    const lote = idsValidos.slice(i, i + 200);
    const { data } = await admin.from('tienda_pedido_items').select('pedido_id, tienda_producto_id, nombre, cantidad, total').in('pedido_id', lote);
    items.push(...(data || []));
  }

  // ── KPIs de venta
  const ventas = validos.reduce((a, p) => a + Number(p.total), 0);
  const telefonos = Array.from(new Set(validos.map((p) => p.cliente_telefono as string)));

  // Clientes nuevos: sin pedidos previos ni en la tienda ni en el histórico de Pedix
  const previos = new Set<string>();
  for (let i = 0; i < telefonos.length; i += 150) {
    const lote = telefonos.slice(i, i + 150);
    const [t, h] = await Promise.all([
      admin.from('tienda_pedidos').select('cliente_telefono').in('cliente_telefono', lote).lt('fecha_operativa', desde).neq('estado', 'cancelado'),
      admin.from('pedidos').select('cliente_celular').in('cliente_celular', lote.map((x) => x.replace(/^549/, ''))).lt('fecha', desde),
    ]);
    for (const r of t.data || []) previos.add(r.cliente_telefono);
    for (const r of h.data || []) previos.add('549' + r.cliente_celular);
  }

  // ── Sesiones
  type Ses = { tipos: Set<string>; fuente: string; dispositivo: string; ventas: number };
  const sesiones = new Map<string, Ses>();
  const visitantes = new Set<string>();
  const vistas = new Map<string, number>();
  const agregados = new Map<string, number>();
  const diarioSes = new Map<string, Set<string>>();
  for (const e of eventos) {
    visitantes.add(e.visitante);
    const s = sesiones.get(e.sesion) ?? { tipos: new Set(), fuente: e.fuente || 'directo', dispositivo: e.dispositivo || 'celular', ventas: 0 };
    s.tipos.add(e.tipo);
    if (e.tipo === 'compra') s.ventas += Number(e.valor) || 0;
    sesiones.set(e.sesion, s);
    if (e.tipo === 'ver_producto' && e.producto_id) vistas.set(e.producto_id, (vistas.get(e.producto_id) || 0) + 1);
    if (e.tipo === 'agregar' && e.producto_id) agregados.set(e.producto_id, (agregados.get(e.producto_id) || 0) + 1);
    const f = partesAR(new Date(new Date(e.created_at).getTime() - 6 * 3600e3).toISOString()).fecha;
    const set = diarioSes.get(f) ?? new Set();
    set.add(e.sesion);
    diarioSes.set(f, set);
  }
  const nSes = sesiones.size;
  const conCompra = Array.from(sesiones.values()).filter((s) => s.tipos.has('compra')).length;
  const rebotes = Array.from(sesiones.values()).filter((s) => s.tipos.size === 1 && s.tipos.has('visita')).length;

  const pasos: [string, string][] = [
    ['visita', 'Entraron a la tienda'],
    ['ver_producto', 'Miraron un producto'],
    ['agregar', 'Agregaron al carrito'],
    ['checkout', 'Empezaron a pagar'],
    ['compra', 'Compraron'],
  ];
  const embudo = pasos.map(([t, paso]) => ({ paso, sesiones: Array.from(sesiones.values()).filter((s) => s.tipos.has(t)).length }));

  const agrupar = <K extends string>(clave: (s: Ses) => K) => {
    const m = new Map<K, { sesiones: number; compras: number; ventas: number }>();
    for (const s of sesiones.values()) {
      const k = clave(s);
      const v = m.get(k) ?? { sesiones: 0, compras: 0, ventas: 0 };
      v.sesiones++;
      if (s.tipos.has('compra')) v.compras++;
      v.ventas += s.ventas;
      m.set(k, v);
    }
    return m;
  };
  const fuentes = Array.from(agrupar((s) => s.fuente)).map(([fuente, v]) => ({ fuente, ...v })).sort((a, b) => b.sesiones - a.sesiones);
  const dispositivos = Array.from(agrupar((s) => s.dispositivo)).map(([dispositivo, v]) => ({ dispositivo, sesiones: v.sesiones, compras: v.compras })).sort((a, b) => b.sesiones - a.sesiones);

  // ── Serie diaria
  const diario: Metricas['diario'] = [];
  for (let f = desde; f <= hasta; f = sumarDias(f, 1)) {
    const ps = validos.filter((p) => p.fecha_operativa === f);
    diario.push({ fecha: f, sesiones: diarioSes.get(f)?.size || 0, pedidos: ps.length, ventas: ps.reduce((a, p) => a + Number(p.total), 0) });
  }

  // ── Mapa de calor día × hora
  const calor = Array.from({ length: 7 }, () => Array(24).fill(0) as number[]);
  for (const p of validos) {
    const { dia, hora } = partesAR(p.created_at);
    calor[dia][hora]++;
  }

  // ── Productos
  const nombres = new Map((prods.data || []).map((p: any) => [p.id, p.nombre]));
  const vendidos = new Map<string, { nombre: string; cant: number; ventas: number }>();
  for (const it of items) {
    const k = it.tienda_producto_id || it.nombre;
    const v = vendidos.get(k) ?? { nombre: it.nombre, cant: 0, ventas: 0 };
    v.cant += it.cantidad;
    v.ventas += Number(it.total);
    vendidos.set(k, v);
  }
  const idsProd = new Set<string>([...vistas.keys(), ...agregados.keys(), ...vendidos.keys()]);
  const productos = Array.from(idsProd)
    .map((id) => ({
      id,
      nombre: vendidos.get(id)?.nombre || nombres.get(id) || 'Producto eliminado',
      vistas: vistas.get(id) || 0,
      agregados: agregados.get(id) || 0,
      vendidos: vendidos.get(id)?.cant || 0,
      ventas: vendidos.get(id)?.ventas || 0,
    }))
    .sort((a, b) => b.ventas - a.ventas || b.vistas - a.vistas);

  // ── Clientes
  const porCliente = new Map<string, Metricas['clientesTop'][number]>();
  for (const p of validos) {
    const c = porCliente.get(p.cliente_telefono) ?? { telefono: p.cliente_telefono, nombre: p.cliente_nombre, pedidos: 0, gastado: 0, ultimo: p.fecha_operativa, nuevo: !previos.has(p.cliente_telefono) };
    c.pedidos++;
    c.gastado += Number(p.total);
    c.nombre = p.cliente_nombre;
    if (p.fecha_operativa > c.ultimo) c.ultimo = p.fecha_operativa;
    porCliente.set(p.cliente_telefono, c);
  }
  const clientesTop = Array.from(porCliente.values()).sort((a, b) => b.gastado - a.gastado).slice(0, 25);

  // ── Agrupaciones simples
  const sumarPor = (lista: any[], clave: (p: any) => string) => {
    const m = new Map<string, { pedidos: number; ventas: number }>();
    for (const p of lista) {
      const k = clave(p);
      const v = m.get(k) ?? { pedidos: 0, ventas: 0 };
      v.pedidos++;
      v.ventas += Number(p.total);
      m.set(k, v);
    }
    return Array.from(m).sort((a, b) => b[1].ventas - a[1].ventas);
  };
  const MEDIOS: Record<string, string> = { efectivo: 'Efectivo', transferencia: 'Transferencia', mercadopago: 'MercadoPago' };
  const pagos = sumarPor(validos, (p) => MEDIOS[p.medio_pago] || p.medio_pago).map(([medio, v]) => ({ medio, ...v }));
  const entregas = sumarPor(validos, (p) => (p.tipo_entrega === 'delivery' ? 'Delivery' : 'Retiro')).map(([tipo, v]) => ({ tipo, ...v }));

  const cupMap = new Map<string, { usos: number; descuento: number; ventas: number }>();
  for (const p of validos.filter((x) => x.cupon_codigo)) {
    const v = cupMap.get(p.cupon_codigo) ?? { usos: 0, descuento: 0, ventas: 0 };
    v.usos++;
    v.descuento += Number(p.descuento || 0);
    v.ventas += Number(p.total);
    cupMap.set(p.cupon_codigo, v);
  }
  const zonaMap = new Map<string, { pedidos: number; envio: number }>();
  for (const p of validos.filter((x) => x.tipo_entrega === 'delivery')) {
    const k = p.zona_nombre || 'Sin zona';
    const v = zonaMap.get(k) ?? { pedidos: 0, envio: 0 };
    v.pedidos++;
    v.envio += Number(p.envio || 0);
    zonaMap.set(k, v);
  }

  // ── Operación
  const entregados = validos.filter((p) => p.estado === 'entregado');
  const delivery = entregados.filter((p) => p.tipo_entrega === 'delivery');
  // Cerrado después de las 2 am (solo o a mano): esa hora no es la de la entrega real
  const entregaReal = (p: any): string | null => (p.entregado_at && new Date(p.entregado_at).getTime() < cierreDeNoche(p.fecha_operativa) ? p.entregado_at : null);
  const tiempos = {
    aceptar: prom(validos.map((p) => minutos(p.created_at, p.aceptado_at))),
    cocina: prom(validos.map((p) => minutos(p.aceptado_at, p.listo_at))),
    esperaDespacho: prom(delivery.map((p) => minutos(p.listo_at, p.salio_at))),
    viaje: prom(delivery.map((p) => minutos(p.salio_at, entregaReal(p)))),
    total: prom(delivery.map((p) => minutos(p.created_at, entregaReal(p)))),
    retiroListo: prom(entregados.filter((p) => p.tipo_entrega === 'retiro').map((p) => minutos(p.created_at, p.listo_at))),
  };
  const cadMap = new Map<string, { nombre: string; entregas: number; viajes: number; tiempos: (number | null)[] }>();
  for (const p of delivery.filter((x) => x.cadete_id)) {
    const v = cadMap.get(p.cadete_id) ?? { nombre: p.equipo?.nombre || 'Cadete', entregas: 0, viajes: 0, tiempos: [] as (number | null)[] };
    v.entregas++;
    v.viajes += Number(p.viajes || 0);
    v.tiempos.push(minutos(p.salio_at, entregaReal(p)));
    cadMap.set(p.cadete_id, v);
  }
  const canc = new Map<string, number>();
  // Motivo base (sin el detalle opcional "· …" ni el texto de "Otro: …")
  const motivoBase = (m: string | null) => (m || 'Sin motivo').split(' · ')[0].replace(/^Otro:[\s\S]*$/, 'Otro');
  const cancelados = pedidos.filter((x) => x.estado === 'cancelado');
  for (const p of cancelados) canc.set(motivoBase(p.cancelado_motivo), (canc.get(motivoBase(p.cancelado_motivo)) || 0) + 1);
  const porQuien = new Map<string, number>();
  const idsQuien = Array.from(new Set(cancelados.map((p) => p.cancelado_por).filter(Boolean))) as string[];
  const nombreUsuario = new Map<string, string>();
  if (idsQuien.length) {
    const { data: us } = await admin.from('usuarios').select('id, nombre, email').in('id', idsQuien);
    for (const u of us || []) nombreUsuario.set(u.id, u.nombre || u.email || 'Usuario');
  }
  for (const p of cancelados) {
    const n = p.cancelado_por ? nombreUsuario.get(p.cancelado_por) ?? 'Usuario' : 'Sin registro';
    porQuien.set(n, (porQuien.get(n) || 0) + 1);
  }

  const dias = Math.round((new Date(hasta).getTime() - new Date(desde).getTime()) / 86400000) + 1;
  return {
    rango: { desde, hasta, dias },
    kpis: {
      ventas,
      pedidos: validos.length,
      ticket: validos.length ? Math.round(ventas / validos.length) : 0,
      visitantes: visitantes.size,
      sesiones: nSes,
      conversion: nSes ? Math.round((conCompra / nSes) * 1000) / 10 : null,
      rebote: nSes ? Math.round((rebotes / nSes) * 1000) / 10 : null,
      clientes: telefonos.length,
      clientesNuevos: telefonos.filter((t) => !previos.has(t)).length,
      cancelados: pedidos.length - validos.length,
      envioCobrado: validos.reduce((a, p) => a + Number(p.envio || 0), 0),
      descuentos: validos.reduce((a, p) => a + Number(p.descuento || 0) + Number(p.descuento_promos || 0), 0),
    },
    embudo,
    fuentes,
    dispositivos,
    diario,
    calor,
    puntos: validos.filter((p) => p.lat != null && p.lng != null).map((p) => ({ lat: Number(p.lat), lng: Number(p.lng), total: Number(p.total) })),
    local: { lat: Number(cfg.data?.lat ?? -32.9223), lng: Number(cfg.data?.lng ?? -60.6686) },
    productos,
    clientesTop,
    cupones: Array.from(cupMap).map(([codigo, v]) => ({ codigo, ...v })).sort((a, b) => b.usos - a.usos),
    pagos,
    entregas,
    zonas: Array.from(zonaMap).map(([zona, v]) => ({ zona, ...v })).sort((a, b) => a.zona.localeCompare(b.zona)),
    tiempos,
    cadetes: Array.from(cadMap.values()).map((c) => ({ nombre: c.nombre, entregas: c.entregas, viajes: c.viajes, viajeProm: prom(c.tiempos) })).sort((a, b) => b.entregas - a.entregas),
    cancelaciones: Array.from(canc).map(([motivo, n]) => ({ motivo, pedidos: n })).sort((a, b) => b.pedidos - a.pedidos),
    canceladoPor: Array.from(porQuien).map(([nombre, n]) => ({ nombre, pedidos: n })).sort((a, b) => b.pedidos - a.pedidos),
  };
}
