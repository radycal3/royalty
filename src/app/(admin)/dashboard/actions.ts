'use server';

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { rangoAnterior, type Rango } from '@/lib/dashboard/rangos';
import { asegurarConsumoEquipo } from '@/lib/consumo/equipo';
import { cargarDesgloseHamburguesas, PROMO_SIN_DESGLOSE } from '@/lib/productos/hamburguesas';

// ─── Types de datos (no de rango — esos viven en lib/dashboard/rangos.ts) ──

export type KpisPeriodo = {
  pedidos: number;
  hamburguesasVendidas: number;
  hamburguesasPorPedido: number;
  ventas: number;
  costoIngredientes: number;
  beneficioBruto: number;
  margenBruto: number;
  gastosVariables: number;
  gastosFijos: number;
  gastosTotal: number;
  gastoPublicidad: number;
  publicidadPct: number;
  costoPorPedido: number;
  roas: number;
  costoConsumoInterno: number;
  enviosCobrados: number;
  pagosCadetes: number;
  costoUber: number;
  costoBaseCadeteria: number;
  costoRoyalsCadetes: number; // Royals simples que ganan los cadetes (costo congelado)
  royalsCadetes: number;      // unidades
  resultadoDelivery: number;
  beneficioNeto: number;
  margenNeto: number;
  ticketPromedio: number;
  netoPorPedido: number;
  // Métricas de clientes repetidores en el período
  pedidosRepetidores: number;   // pedidos de clientes con historial previo al rango
  ventasRepetidores: number;    // ventas generadas por esos pedidos
  pctVentasRepetidores: number; // ventasRepetidores / ventas * 100
};

export type KpisConDelta = {
  actual: KpisPeriodo;
  anterior: KpisPeriodo | null;
  rangoActual: Rango;
  rangoAnterior: Rango | null;
};

export type GastoDesglose = {
  tipo: string;
  categoria: string;
  total: number;
  legacy: boolean; // true para categoria = 'cadeteria': no participa de resultadoDelivery
};

export type ProductoRanking = {
  nombre: string;
  unidades: number;
  venta: number;
  costo: number;
  beneficio: number;
  margen: number;
  participacion: number;
};

export type IngredienteConsumo = {
  nombre: string;
  unidad: string;
  cantidad: number;
  costo: number;
  participacion: number;
};

// ─── Queries del Dashboard ─────────────────────────────────────────────────
// Todas las queries reciben { desde, hasta } y filtran con >= desde, <= hasta.
// Esto funciona igual para semana, mes, trimestre, año o personalizado.
//
// NOTA sobre multi-fuente: hoy solo existe Pedix como fuente de ventas, pero
// la arquitectura ya lo soporta. Cualquier fuente futura (WhatsApp, mostrador)
// insertaría en las mismas tablas (importaciones + pedidos + pedidos_lineas)
// con un campo origen distinto. Las queries del dashboard no filtran por origen,
// así que funcionarían sin cambios.

export async function calcularKpis(
  supabase: any,
  desde: string,
  hasta: string
): Promise<KpisPeriodo> {
  // Q1: Ventas y costos
  const { data: ventasData } = await supabase
    .from('pedidos')
    .select(`
      id,
      fecha,
      importacion_id,
      envio_cobrado,
      cliente_id,
      pedidos_lineas (
        producto_id,
        cantidad,
        precio_unitario_vendido,
        costo_unitario_calculado
      )
    `)
    .gte('fecha', desde)
    .lte('fecha', hasta);

  const { data: importaciones } = await supabase
    .from('importaciones')
    .select('id')
    .eq('estado', 'activa');

  const activas = new Set((importaciones || []).map((i: any) => i.id));

  // "Repetidor" = cliente cuya PRIMERA compra (en importaciones activas) es
  // ANTERIOR al pedido que estamos contando. Antes se definía contra el inicio
  // del rango, lo que subestimaba la recompra en rangos largos (Mes/Año): un
  // cliente que debutaba y volvía 10 veces dentro del año figuraba como "nuevo"
  // todo el año. Con la fecha del primer pedido por cliente, la definición es
  // independiente del rango y correcta en cualquier vista.
  // Se excluyen clientes sin ID (pedidos sin celular identificado).
  const { data: todosPedidosCliente } = await supabase
    .from('pedidos')
    .select('cliente_id, fecha, importacion_id')
    .not('cliente_id', 'is', null);

  const primerPedidoCliente = new Map<string, string>();
  for (const p of todosPedidosCliente || []) {
    if (!activas.has(p.importacion_id)) continue;
    const prev = primerPedidoCliente.get(p.cliente_id);
    if (prev === undefined || p.fecha < prev) {
      primerPedidoCliente.set(p.cliente_id, p.fecha);
    }
  }

  // Hamburguesas por unidad de cada producto: una promo cuenta como las
  // hamburguesas que trae (2), no como 1. Bebidas, papas y extras: 0.
  const { totalPorProducto: hamburguesasPorUnidad } = await cargarDesgloseHamburguesas(supabase);

  let pedidos = 0;
  let ventas = 0;
  let costoIngredientes = 0;
  let enviosCobrados = 0;
  let hamburguesasVendidas = 0;
  let pedidosRepetidores = 0;
  let ventasRepetidores = 0;

  for (const p of ventasData || []) {
    if (!activas.has(p.importacion_id)) continue;
    pedidos++;
    // envio_cobrado vive en la cabecera del pedido — se suma una sola vez
    // por pedido, NO dentro del loop de pedidos_lineas (que lo duplicaría
    // por cada línea, ver riesgo documentado en el handoff).
    enviosCobrados += p.envio_cobrado || 0;
    // Repetidor: su primer pedido histórico es de un día anterior a este.
    const primera = p.cliente_id ? primerPedidoCliente.get(p.cliente_id) : undefined;
    const esRepetidor = !!(primera && primera < p.fecha);
    if (esRepetidor) pedidosRepetidores++;
    let ventasPedido = 0;
    for (const l of p.pedidos_lineas || []) {
      const venta = l.precio_unitario_vendido * l.cantidad;
      ventas += venta;
      ventasPedido += venta;
      costoIngredientes += l.costo_unitario_calculado * l.cantidad;
      hamburguesasVendidas += (hamburguesasPorUnidad.get(l.producto_id) || 0) * l.cantidad;
    }
    if (esRepetidor) ventasRepetidores += ventasPedido;
  }

  // Q2: Gastos (cadetería ya NO se lee de acá — ver Q4)
  const { data: gastosData } = await supabase
    .from('gastos_operativos')
    .select('tipo, categoria, monto')
    .gte('fecha', desde)
    .lte('fecha', hasta);

  let gastosVariables = 0;
  let gastosFijos = 0;
  let gastoPublicidad = 0;

  for (const g of gastosData || []) {
    // 'cadeteria' es legacy pre-Fase 4: el costo de cadetería ya entra por
    // resultadoDelivery (cadetes_jornadas, Q4). Excluirlo acá evita contarlo
    // DOS veces en el beneficio neto. Además alinea el cálculo con
    // obtenerGastosDesglose, que ya marca esta categoría como legacy y afirma
    // que "no participa del cálculo del beneficio neto".
    if (g.categoria === 'cadeteria') continue;
    if (g.tipo === 'variable') gastosVariables += g.monto;
    else gastosFijos += g.monto;
    if (g.categoria === 'publicidad') gastoPublicidad += g.monto;
  }

  // Q3: Consumo interno
  const { data: consumoData } = await supabase
    .from('consumo_interno')
    .select(`
      origen,
      consumo_interno_lineas (
        cantidad,
        costo_unitario_calculado
      )
    `)
    .gte('fecha', desde)
    .lte('fecha', hasta);

  // Las Royals que ganan los cadetes (origen 'cadetes', migración 042) se
  // reclasifican como costo de delivery: no suman a "Consumo interno" sino
  // que restan dentro de resultadoDelivery. El beneficio neto no cambia.
  let costoConsumoInterno = 0;
  let costoRoyalsCadetes = 0;
  let royalsCadetes = 0;
  for (const ci of consumoData || []) {
    for (const l of ci.consumo_interno_lineas || []) {
      const costo = l.costo_unitario_calculado * l.cantidad;
      if ((ci as any).origen === 'cadetes') {
        costoRoyalsCadetes += costo;
        royalsCadetes += l.cantidad;
      } else {
        costoConsumoInterno += costo;
      }
    }
  }

  // Q4: Liquidación de cadetes — fuente única del costo de cadetería desde
  // Fase 4. Lee de cadetes_jornadas (cierre operativo nocturno: cadete +
  // fecha + viajes_realizados), NO de pedidos. pago_cadete y
  // costo_empresa_cadete_usado ya vienen congelados en cada fila al
  // momento de cargar el cierre — no se recalculan acá con la
  // configuración vigente, para no alterar liquidaciones pasadas si la
  // tarifa cambia después.
  // gastos_operativos con categoria = 'cadeteria' ya NO se lee acá; queda
  // como histórico pre-Fase 4 (ver nota en migración 019).
  const { data: jornadasData } = await supabase
    .from('cadetes_jornadas')
    .select('pago_cadete, costo_empresa_cadete_usado')
    .gte('fecha', desde)
    .lte('fecha', hasta);

  let pagosCadetes = 0;
  let costoBaseCadeteria = 0;
  for (const j of jornadasData || []) {
    pagosCadetes += j.pago_cadete || 0;
    costoBaseCadeteria += j.costo_empresa_cadete_usado || 0;
  }

  // Envíos en Uber (tienda propia): su costo resta en delivery, no en la caja
  const { data: uberData } = await supabase
    .from('tienda_pedidos')
    .select('uber_costo')
    .eq('uber', true)
    .eq('estado', 'entregado')
    .eq('es_prueba', false)
    .gte('fecha_operativa', desde)
    .lte('fecha_operativa', hasta);
  let costoUber = 0;
  for (const u of uberData || []) costoUber += Number(u.uber_costo) || 0;

  const resultadoDelivery =
    enviosCobrados - pagosCadetes - costoBaseCadeteria - costoRoyalsCadetes - costoUber;

  const beneficioBruto = ventas - costoIngredientes;
  const gastosTotal = gastosVariables + gastosFijos;
  const beneficioNeto =
    beneficioBruto - costoConsumoInterno - gastosTotal + resultadoDelivery;

  return {
    pedidos,
    hamburguesasVendidas,
    hamburguesasPorPedido: pedidos > 0 ? hamburguesasVendidas / pedidos : 0,
    ventas,
    costoIngredientes,
    beneficioBruto,
    margenBruto: ventas > 0 ? (beneficioBruto / ventas) * 100 : 0,
    gastosVariables,
    gastosFijos,
    gastosTotal,
    gastoPublicidad,
    publicidadPct: ventas > 0 ? (gastoPublicidad / ventas) * 100 : 0,
    costoPorPedido: pedidos > 0 ? gastoPublicidad / pedidos : 0,
    roas: gastoPublicidad > 0 ? ventas / gastoPublicidad : 0,
    costoConsumoInterno,
    enviosCobrados,
    pagosCadetes,
    costoUber,
    costoBaseCadeteria,
    costoRoyalsCadetes,
    royalsCadetes,
    resultadoDelivery,
    beneficioNeto,
    margenNeto: ventas > 0 ? (beneficioNeto / ventas) * 100 : 0,
    ticketPromedio: pedidos > 0 ? ventas / pedidos : 0,
    netoPorPedido: pedidos > 0 ? beneficioNeto / pedidos : 0,
    pedidosRepetidores,
    ventasRepetidores,
    pctVentasRepetidores: ventas > 0 ? (ventasRepetidores / ventas) * 100 : 0,
  };
}

export async function obtenerKpisRango(rango: Rango): Promise<KpisConDelta> {
  const supabase = await createClient();
  const { data: user } = await supabase.auth.getUser();
  if (!user.user) throw new Error('No autenticado');

  await asegurarConsumoEquipo(createAdminClient());
  const actual = await calcularKpis(supabase, rango.desde, rango.hasta);

  const rAnterior = rangoAnterior(rango);
  const anterior = await calcularKpis(supabase, rAnterior.desde, rAnterior.hasta);
  const tieneAnterior = anterior.pedidos > 0 || anterior.gastosTotal > 0;

  return {
    actual,
    anterior: tieneAnterior ? anterior : null,
    rangoActual: rango,
    rangoAnterior: tieneAnterior ? rAnterior : null,
  };
}

export async function obtenerGastosDesglose(
  desde: string,
  hasta: string
): Promise<GastoDesglose[]> {
  const supabase = await createClient();
  const { data: user } = await supabase.auth.getUser();
  if (!user.user) throw new Error('No autenticado');

  const { data, error } = await supabase
    .from('gastos_operativos')
    .select('tipo, categoria, monto')
    .gte('fecha', desde)
    .lte('fecha', hasta);

  if (error) throw new Error(error.message);

  // 'cadeteria' se marca como legacy: desde Fase 4 la fuente de verdad del
  // costo de cadetería es pedidos_cadetes (ver resultadoDelivery en
  // calcularKpis). Cualquier registro con esta categoría sigue siendo
  // visible aquí para auditoría, pero NO participa del cálculo del
  // beneficio neto — ese ya se calculó sin leer gastos_operativos para esta
  // categoría. Si se muestra agrupado igual que el resto, se vería como si
  // restara dos veces; por eso queda separado con la bandera legacy.
  const map = new Map<string, GastoDesglose>();
  for (const g of data || []) {
    const key = `${g.tipo}-${g.categoria}`;
    const existing = map.get(key);
    if (existing) existing.total += g.monto;
    else
      map.set(key, {
        tipo: g.tipo,
        categoria: g.categoria,
        total: g.monto,
        legacy: g.categoria === 'cadeteria',
      });
  }

  return Array.from(map.values()).sort((a, b) => {
    if (a.tipo !== b.tipo) return a.tipo === 'variable' ? -1 : 1;
    return b.total - a.total;
  });
}

export async function obtenerRankingProductos(
  desde: string,
  hasta: string
): Promise<ProductoRanking[]> {
  const supabase = await createClient();
  const { data: user } = await supabase.auth.getUser();
  if (!user.user) throw new Error('No autenticado');

  const { data: pedidos } = await supabase
    .from('pedidos')
    .select(`
      importacion_id,
      pedidos_lineas (
        producto_id, cantidad,
        precio_unitario_vendido,
        costo_unitario_calculado
      )
    `)
    .gte('fecha', desde)
    .lte('fecha', hasta);

  const { data: importaciones } = await supabase
    .from('importaciones')
    .select('id')
    .eq('estado', 'activa');

  const activas = new Set((importaciones || []).map((i: any) => i.id));

  const { data: productos } = await supabase.from('productos').select('id, nombre');
  const nombresMap = new Map<string, string>(
    (productos || []).map((p: any) => [p.id, p.nombre])
  );

  const porProducto = new Map<string, { unidades: number; venta: number; costo: number }>();

  for (const p of pedidos || []) {
    if (!activas.has(p.importacion_id)) continue;
    for (const l of p.pedidos_lineas || []) {
      const e = porProducto.get(l.producto_id) || { unidades: 0, venta: 0, costo: 0 };
      e.unidades += l.cantidad;
      e.venta += l.precio_unitario_vendido * l.cantidad;
      e.costo += l.costo_unitario_calculado * l.cantidad;
      porProducto.set(l.producto_id, e);
    }
  }

  const ventaTotal = Array.from(porProducto.values()).reduce((s, p) => s + p.venta, 0);

  return Array.from(porProducto.entries())
    .map(([id, d]) => ({
      nombre: nombresMap.get(id) || 'Desconocido',
      unidades: d.unidades,
      venta: d.venta,
      costo: d.costo,
      beneficio: d.venta - d.costo,
      margen: d.venta > 0 ? ((d.venta - d.costo) / d.venta) * 100 : 0,
      participacion: ventaTotal > 0 ? (d.venta / ventaTotal) * 100 : 0,
    }))
    .sort((a, b) => b.venta - a.venta);
}

export type HamburguesasDesglose = {
  total: number;
  porTipo: { nombre: string; unidades: number; sinDesglose?: boolean }[];
};

/** Hamburguesas vendidas en el rango, con las promos abiertas por tipo (ej. 2 King). */
export async function obtenerHamburguesasDesglose(desde: string, hasta: string): Promise<HamburguesasDesglose> {
  const supabase = await createClient();
  const { data: user } = await supabase.auth.getUser();
  if (!user.user) throw new Error('No autenticado');

  const [{ data: pedidos }, { data: importaciones }, desglose] = await Promise.all([
    supabase.from('pedidos').select('importacion_id, pedidos_lineas(producto_id, cantidad)').gte('fecha', desde).lte('fecha', hasta),
    supabase.from('importaciones').select('id').eq('estado', 'activa'),
    cargarDesgloseHamburguesas(supabase),
  ]);
  const activas = new Set((importaciones || []).map((i: any) => i.id));
  const porTipo = new Map<string, number>();
  for (const p of (pedidos || []) as any[]) {
    if (!activas.has(p.importacion_id)) continue;
    for (const l of p.pedidos_lineas || []) {
      const d = desglose.porProducto.get(l.producto_id);
      if (!d) continue;
      for (const [tipo, n] of d) porTipo.set(tipo, (porTipo.get(tipo) || 0) + n * l.cantidad);
    }
  }
  const lista = Array.from(porTipo.entries())
    .map(([tipo, unidades]) => ({ nombre: desglose.nombres.get(tipo) || 'Hamburguesa', unidades, sinDesglose: tipo === PROMO_SIN_DESGLOSE }))
    .sort((a, b) => Number(!!a.sinDesglose) - Number(!!b.sinDesglose) || b.unidades - a.unidades);
  return { total: lista.reduce((a, x) => a + x.unidades, 0), porTipo: lista };
}

export async function obtenerConsumoIngredientes(
  desde: string,
  hasta: string
): Promise<IngredienteConsumo[]> {
  const supabase = await createClient();
  const { data: user } = await supabase.auth.getUser();
  if (!user.user) throw new Error('No autenticado');

  const { data: pedidos } = await supabase
    .from('pedidos')
    .select(`
      importacion_id,
      pedidos_lineas (
        cantidad,
        pedidos_lineas_ingredientes (
          ingrediente_id, cantidad_consumida, costo_unitario_ingrediente
        )
      )
    `)
    .gte('fecha', desde)
    .lte('fecha', hasta);

  const { data: importaciones } = await supabase
    .from('importaciones')
    .select('id')
    .eq('estado', 'activa');

  const activas = new Set((importaciones || []).map((i: any) => i.id));

  const { data: ingredientes } = await supabase
    .from('ingredientes')
    .select('id, nombre, unidad_receta');

  const ingMap = new Map<string, { nombre: string; unidad: string }>(
    (ingredientes || []).map((i: any) => [i.id, { nombre: i.nombre, unidad: i.unidad_receta }])
  );

  const porIng = new Map<string, { cantidad: number; costo: number }>();

  for (const p of pedidos || []) {
    if (!activas.has(p.importacion_id)) continue;
    for (const l of p.pedidos_lineas || []) {
      for (const pli of l.pedidos_lineas_ingredientes || []) {
        const e = porIng.get(pli.ingrediente_id) || { cantidad: 0, costo: 0 };
        e.cantidad += pli.cantidad_consumida;
        e.costo += pli.costo_unitario_ingrediente * l.cantidad;
        porIng.set(pli.ingrediente_id, e);
      }
    }
  }

  const costoTotal = Array.from(porIng.values()).reduce((s, i) => s + i.costo, 0);

  return Array.from(porIng.entries())
    .map(([id, d]) => {
      const info = ingMap.get(id) || { nombre: 'Desconocido', unidad: '' };
      return {
        nombre: info.nombre,
        unidad: info.unidad,
        cantidad: d.cantidad,
        costo: d.costo,
        participacion: costoTotal > 0 ? (d.costo / costoTotal) * 100 : 0,
      };
    })
    .sort((a, b) => b.costo - a.costo);
}

// ─── Salud de Clientes v3 ─────────────────────────────────────────────────
// Reemplaza el bloque anterior en dashboard/actions.ts
// Cambios: altoValorDetalle con celular + diasSinComprar,
//          topRepetidores con celular + ultimoPedido

export type TendenciaVentana = {
  nClientes: number;
  nRetuvieron: number;
  tasaRetencion: number;
  pctFacturacion: number;
  ventasTotal: number;
  ventasRepetidores: number;
  desde: string;
  hasta: string;
};

export type ClienteValioso = {
  clienteId?: string;          // presente en altoValorDetalle y nuevosEnRiesgoDetalle
  nombre: string;
  celular: string;             // formato +54XXXXXXXXXX
  totalPedidos: number;
  ventasTotales: number;
  ultimoPedido: string;        // fecha ISO
  diasSinComprar?: number;     // solo en alto valor en riesgo / nuevos en riesgo
};

export type MetodoContacto = 'llamada' | 'whatsapp' | 'otro';

export type ClienteContacto = {
  id: string;
  fecha: string;
  metodo: MetodoContacto;
  nota: string | null;
  volvioAComprar: boolean;
};

export type SaludClientes = {
  fechaCalculo: string;
  ventanaDias: number;

  // Conteos por categoría
  totalUnicos: number;
  recienteSinVeredicto: number;
  nuevoPerdido: number;
  activo: number;
  enRiesgo: number;

  // Alto valor en riesgo
  altoValorEnRiesgo: number;
  altoValorVentasHistoricas: number;
  altoValorDetalle: ClienteValioso[];  // lista accionable con teléfono

  // Clientes que cruzaron a "en riesgo" en los últimos 7 días (todos, no solo alto valor)
  nuevosEnRiesgoDetalle: ClienteValioso[];

  // Valor económico de clientes en riesgo
  enRiesgoVentasHistoricas: number;
  enRiesgoPedidosTotales: number;
  enRiesgoTicketPromedio: number;

  // Métricas estratégicas globales
  pctFacturacionRepetidores: number;
  ventasRepetidores: number;
  ventasNuevos: number;
  pctClientesRepetidores: number;
  tasaRetencion: number;
  retencionCartera: number;

  // Estadísticas de intervalo entre compras
  medianaDiasEntreCompras: number;
  promedioDiasEntreCompras: number;

  // Tendencia por ventanas rodantes de 28 días
  tendActual: TendenciaVentana;
  tendAnterior: TendenciaVentana;

  // Top clientes más valiosos (con celular y último pedido)
  topRepetidores: ClienteValioso[];
};

export async function obtenerSaludClientes(): Promise<SaludClientes> {
  const supabase = await createClient();
  const { data: user } = await supabase.auth.getUser();
  if (!user.user) throw new Error('No autenticado');
  // La RPC obtener_salud_clientes devuelve montos en pesos y PII de clientes.
  // Verificar rol admin acá (defensa en profundidad, además del REVOKE de la
  // función para empleados — ver migración de RLS).
  const { data: yo } = await supabase
    .from('usuarios')
    .select('rol')
    .eq('id', user.user.id)
    .single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');

  const { data: configRows } = await supabase
    .from('configuracion')
    .select('clave, valor')
    .in('clave', ['cliente_ventana_activo_dias']);

  const ventanaDias = parseInt(
    configRows?.find(
      (r: { clave: string; valor: string }) => r.clave === 'cliente_ventana_activo_dias'
    )?.valor ?? '21',
    10
  );

  // La RPC se ejecuta con admin client (service_role). Esto permite REVOCAR el
  // EXECUTE a los empleados a nivel base (ver migración de RLS) sin romper este
  // flujo admin — ya validado arriba con el chequeo de rol.
  const admin = createAdminClient();
  const { data, error } = await admin.rpc('obtener_salud_clientes', {
    p_ventana_dias: ventanaDias,
  });

  if (error) throw new Error(error.message);

  const r = data as Record<string, unknown>;

  function mapCliente(t: Record<string, unknown>): ClienteValioso {
    return {
      clienteId:      t.cliente_id !== undefined ? String(t.cliente_id) : undefined,
      nombre:         String(t.nombre ?? ''),
      celular:        String(t.celular ?? ''),
      totalPedidos:   Number(t.total_pedidos),
      ventasTotales:  Number(t.ventas_totales),
      ultimoPedido:   String(t.ultimo_pedido ?? ''),
      diasSinComprar: t.dias_sin_comprar !== undefined ? Number(t.dias_sin_comprar) : undefined,
    };
  }

  return {
    fechaCalculo:   String(r.fecha_calculo),
    ventanaDias:    Number(r.ventana_dias),

    totalUnicos:              Number(r.total_unicos),
    recienteSinVeredicto:     Number(r.reciente_sin_veredicto),
    nuevoPerdido:             Number(r.nuevo_perdido),
    activo:                   Number(r.activo),
    enRiesgo:                 Number(r.en_riesgo),

    altoValorEnRiesgo:           Number(r.alto_valor_en_riesgo),
    altoValorVentasHistoricas:   Number(r.alto_valor_ventas_historicas),
    altoValorDetalle:            (r.alto_valor_detalle as Array<Record<string, unknown>> ?? []).map(mapCliente),
    nuevosEnRiesgoDetalle:       (r.nuevos_en_riesgo_detalle as Array<Record<string, unknown>> ?? []).map(mapCliente),

    enRiesgoVentasHistoricas:  Number(r.en_riesgo_ventas_historicas),
    enRiesgoPedidosTotales:    Number(r.en_riesgo_pedidos_totales),
    enRiesgoTicketPromedio:    Number(r.en_riesgo_ticket_promedio),

    pctFacturacionRepetidores: Number(r.pct_facturacion_repetidores),
    ventasRepetidores:         Number(r.ventas_repetidores),
    ventasNuevos:              Number(r.ventas_nuevos),
    pctClientesRepetidores:    Number(r.pct_clientes_repetidores),
    tasaRetencion:             Number(r.tasa_retencion),
    retencionCartera:          Number(r.retencion_cartera),

    medianaDiasEntreCompras:   Number(r.mediana_dias_entre_compras),
    promedioDiasEntreCompras:  Number(r.promedio_dias_entre_compras),

    tendActual: {
      nClientes:         Number(r.tend_actual_n_clientes),
      nRetuvieron:       Number(r.tend_actual_n_retuvieron),
      tasaRetencion:     Number(r.tend_actual_tasa_retencion),
      pctFacturacion:    Number(r.tend_actual_pct_facturacion),
      ventasTotal:       Number(r.tend_actual_ventas_total),
      ventasRepetidores: Number(r.tend_actual_ventas_rep),
      desde:             String(r.tend_actual_desde),
      hasta:             String(r.tend_actual_hasta),
    },
    tendAnterior: {
      nClientes:         Number(r.tend_anterior_n_clientes),
      nRetuvieron:       Number(r.tend_anterior_n_retuvieron),
      tasaRetencion:     Number(r.tend_anterior_tasa_retencion),
      pctFacturacion:    Number(r.tend_anterior_pct_facturacion),
      ventasTotal:       Number(r.tend_anterior_ventas_total),
      ventasRepetidores: Number(r.tend_anterior_ventas_rep),
      desde:             String(r.tend_anterior_desde),
      hasta:             String(r.tend_anterior_hasta),
    },

    topRepetidores: (r.top_repetidores as Array<Record<string, unknown>> ?? []).map(mapCliente),
  };
}

// ─── Registro de contacto con clientes ─────────────────────────────────────
// "¿Volvió a comprar?" se calcula comparando la fecha de contacto contra
// pedidos.fecha (solo importaciones activas) — nunca se guarda como campo
// manual, para no depender de que alguien lo actualice (principio: no
// inventar causalidad, derivar de datos reales).

export async function obtenerContactosCliente(clienteId: string): Promise<ClienteContacto[]> {
  const supabase = await createClient();
  const { data: user } = await supabase.auth.getUser();
  if (!user.user) throw new Error('No autenticado');

  const { data: contactos, error } = await supabase
    .from('clientes_contactos')
    .select('id, fecha, metodo, nota')
    .eq('cliente_id', clienteId)
    .order('fecha', { ascending: false });

  if (error) throw new Error(`Error al obtener contactos: ${error.message}`);
  if (!contactos || contactos.length === 0) return [];

  const [{ data: pedidos }, { data: importaciones }] = await Promise.all([
    supabase.from('pedidos').select('fecha, importacion_id').eq('cliente_id', clienteId),
    supabase.from('importaciones').select('id').eq('estado', 'activa'),
  ]);

  const activas = new Set((importaciones || []).map((i: any) => i.id));
  const fechasPedidosActivos = (pedidos || [])
    .filter((p: any) => activas.has(p.importacion_id))
    .map((p: any) => p.fecha as string);

  return contactos.map((c: any) => ({
    id: c.id,
    fecha: c.fecha,
    metodo: c.metodo as MetodoContacto,
    nota: c.nota,
    volvioAComprar: fechasPedidosActivos.some((f) => f > c.fecha),
  }));
}

export async function registrarContacto(input: {
  clienteId: string;
  fecha: string;
  metodo: MetodoContacto;
  nota: string | null;
}) {
  const supabase = await createClient();
  const { data: user } = await supabase.auth.getUser();
  if (!user.user) throw new Error('No autenticado');

  if (!input.clienteId) return { error: 'Falta el cliente' };
  if (!input.fecha) return { error: 'Falta la fecha' };

  const { error } = await supabase.from('clientes_contactos').insert({
    cliente_id: input.clienteId,
    fecha: input.fecha,
    metodo: input.metodo,
    nota: input.nota,
    registrado_por: user.user.id,
  });

  if (error) return { error: error.message };
  return { success: true };
}
