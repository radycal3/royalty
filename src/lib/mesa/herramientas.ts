// Herramientas de la mesa de socios: las del Analista (sin "recordar": la
// memoria la escribe la mesa al cerrar, no cada integrante) + tres nuevas de
// análisis. Todo lo calcula este código; la IA solo interpreta.

import type { SupabaseClient } from '@supabase/supabase-js';
import type Anthropic from '@anthropic-ai/sdk';
import { TOOLS, ejecutarTool } from '@/lib/laboratorio/tools';
import { hoyArgentina } from '@/lib/laboratorio/conocimiento';
import { cargarCatalogoBase, costoReceta, rangoUltimasCerradas, ventasPorProducto } from '@/lib/analisis/catalogo';
import { NOMBRES_REGISTRO, TOOLS_REGISTRO } from './registro';

const r0 = (n: number) => Math.round(n || 0);
const r1 = (n: number) => Math.round((n || 0) * 10) / 10;

const NUEVAS: Anthropic.Beta.BetaTool[] = [
  {
    name: 'matriz_carta',
    description:
      'Ingeniería de menú de la carta: para cada producto vendido en las últimas N semanas cerradas, unidades por semana, precio promedio cobrado, costo de receta vigente, margen unitario en $ y %, contribución semanal total (margen × unidades) y su clasificación: "estrella" (se vende mucho y deja mucho margen), "caballo" (se vende mucho, deja poco margen: candidato a subir precio o bajar costo), "rompecabezas" (deja mucho, se vende poco: candidato a empujar), "perro" (poco y poco: candidato a sacar o rediseñar). Usala para hablar de la carta, promos, precios o productos nuevos.',
    input_schema: {
      type: 'object',
      properties: { semanas: { type: 'number', description: 'Semanas cerradas a mirar (default 6, máx. 16)' } },
    },
  },
  {
    name: 'noches_cadetes',
    description:
      'Cada noche de las últimas N semanas: cuántos cadetes trabajaron, sus viajes, cuánto se les pagó (incluye el mínimo por noche y el costo empresa), cuántos pedidos con envío hubo, cuánto se cobró de envío y el resultado de la cadetería (envíos cobrados − costo total). Incluye por cadete las noches pagadas al mínimo con pocos viajes. Usala para hablar de costos de delivery, cuántos cadetes llamar o la tarifa de envío.',
    input_schema: {
      type: 'object',
      properties: { semanas: { type: 'number', description: 'Semanas hacia atrás (default 6, máx. 16)' } },
    },
  },
  {
    name: 'receta_producto',
    description:
      'Receta completa de UNO o varios productos (nombre parcial): cada ingrediente con su cantidad, unidad y costo vigente hoy, el costo total de la receta, el precio de carta y el margen. Usala para costear un producto, ver qué ingrediente pesa más o diseñar uno nuevo con insumos que ya se compran.',
    input_schema: {
      type: 'object',
      properties: { productos: { type: 'array', items: { type: 'string' }, description: 'Nombres (o partes) de los productos, máx. 6' } },
      required: ['productos'],
    },
  },
  {
    name: 'historial_precios',
    description:
      'Historial de precios de UN producto (nombre parcial): cada cambio de precio con su fecha y, para cada cambio, las unidades promedio por semana en las 3 semanas antes y las 3 después. Sirve para estimar cómo reaccionó la demanda a subas anteriores (elasticidad real de Royalty). Ojo: otras cosas pudieron cambiar en esas semanas.',
    input_schema: {
      type: 'object',
      properties: { producto: { type: 'string', description: 'Nombre o parte del nombre del producto' } },
      required: ['producto'],
    },
  },
];

// Mismo orden siempre (prefijo de caché estable).
export const TOOLS_MESA: Anthropic.Beta.BetaToolUnion[] = [...TOOLS.filter((t) => t.name !== 'recordar'), ...NUEVAS, ...TOOLS_REGISTRO];

// Solo Mercado mira afuera.
export const TOOLS_MESA_CON_WEB: Anthropic.Beta.BetaToolUnion[] = [
  ...TOOLS_MESA,
  { type: 'web_search_20260209', name: 'web_search', max_uses: 4 } as Anthropic.Beta.BetaToolUnion,
];

export async function ejecutarHerramientaMesa(admin: SupabaseClient, name: string, input: any): Promise<unknown> {
  if (NOMBRES_REGISTRO.has(name)) return { error: 'Esa herramienta es de uso interno de la mesa y no corresponde en este turno. Seguí con tu intervención en texto.' };
  switch (name) {
    case 'matriz_carta':
      return matrizCarta(admin, clamp(input?.semanas, 6, 1, 16));
    case 'noches_cadetes':
      return nochesCadetes(admin, clamp(input?.semanas, 6, 1, 16));
    case 'historial_precios':
      return historialPrecios(admin, String(input?.producto || ''));
    case 'receta_producto':
      return recetaProducto(admin, Array.isArray(input?.productos) ? input.productos.map(String).slice(0, 6) : [String(input?.productos || '')]);
    case 'recordar':
      return { error: 'En la mesa no se anota en memoria durante el debate: lo hace la presidenta al cerrar.' };
    default:
      return ejecutarTool(admin, name, input);
  }
}

function clamp(v: unknown, def: number, min: number, max: number): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}

function sumarDias(fecha: string, n: number): string {
  const d = new Date(fecha + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ─── matriz_carta ──────────────────────────────────────────────────────────

async function matrizCarta(admin: SupabaseClient, semanas: number) {
  const rango = await rangoUltimasCerradas(admin, semanas);
  if (!rango) return { error: 'No hay semanas cerradas todavía' };
  const [base, ventas] = await Promise.all([cargarCatalogoBase(admin, hoyArgentina()), ventasPorProducto(admin, rango.desde, rango.hasta)]);
  const nombres = new Map(base.productos.map((p) => [p.id, p]));

  const filas = [...ventas.entries()]
    .map(([id, v]) => {
      const p = nombres.get(id);
      const unidadesSem = v.unidades / rango.semanas;
      const precio = v.unidades > 0 ? v.venta / v.unidades : 0;
      const costo = costoReceta(base, id);
      const margen = costo != null ? precio - costo : null;
      return {
        producto: p?.nombre ?? 'Desconocido',
        categoria: p?.categoria ?? '',
        unidadesPorSemana: r1(unidadesSem),
        precioPromedioCobrado: r0(precio),
        costoReceta: costo != null ? r0(costo) : null,
        margenUnitario: margen != null ? r0(margen) : null,
        margenPct: margen != null && precio > 0 ? r1((margen / precio) * 100) : null,
        contribucionSemanal: margen != null ? r0(margen * unidadesSem) : null,
      };
    })
    .filter((f) => f.unidadesPorSemana > 0);

  const conMargen = filas.filter((f) => f.margenUnitario != null);
  // Umbrales clásicos: popularidad = 70% de la participación media; margen = margen medio ponderado.
  const totalUnid = conMargen.reduce((s, f) => s + f.unidadesPorSemana, 0);
  const umbralPop = conMargen.length ? (totalUnid / conMargen.length) * 0.7 : 0;
  const margenMedio = totalUnid ? conMargen.reduce((s, f) => s + (f.margenUnitario as number) * f.unidadesPorSemana, 0) / totalUnid : 0;
  const clasificados = filas
    .map((f) => ({
      ...f,
      clase:
        f.margenUnitario == null
          ? 'sin_receta'
          : f.unidadesPorSemana >= umbralPop
            ? f.margenUnitario >= margenMedio
              ? 'estrella'
              : 'caballo'
            : f.margenUnitario >= margenMedio
              ? 'rompecabezas'
              : 'perro',
    }))
    .sort((a, b) => (b.contribucionSemanal ?? 0) - (a.contribucionSemanal ?? 0));

  return {
    periodo: rango,
    criterio: {
      popularidadMinima: `${r1(umbralPop)} unidades/semana (70% del promedio por producto)`,
      margenMedioPonderado: r0(margenMedio),
      nota: 'Costo = receta con costos de ingredientes vigentes HOY; precio = promedio realmente cobrado. Sin envío.',
    },
    contribucionTotalSemanal: r0(conMargen.reduce((s, f) => s + (f.contribucionSemanal ?? 0), 0)),
    productos: clasificados,
  };
}

// ─── noches_cadetes ────────────────────────────────────────────────────────

async function nochesCadetes(admin: SupabaseClient, semanas: number) {
  const hasta = hoyArgentina();
  const desde = sumarDias(hasta, -7 * semanas);
  const [{ data: jornadas }, { data: activas }] = await Promise.all([
    admin
      .from('cadetes_jornadas')
      .select('fecha, viajes_realizados, pago_cadete, costo_empresa_cadete_usado, cadete_base_minima_usada, equipo:equipo_id(nombre)')
      .gte('fecha', desde)
      .lte('fecha', hasta),
    admin.from('importaciones').select('id').eq('estado', 'activa'),
  ]);
  const act = new Set((activas || []).map((i: any) => i.id));
  let pedidos: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await admin
      .from('pedidos')
      .select('id, fecha, envio_cobrado, importacion_id')
      .gte('fecha', desde)
      .lte('fecha', hasta)
      .order('id')
      .range(from, from + 999);
    if (!data?.length) break;
    pedidos = pedidos.concat(data);
    if (data.length < 1000) break;
  }

  type Noche = { fecha: string; cadetes: number; viajes: number; costoCadetes: number; pedidos: number; pedidosConEnvio: number; envioCobrado: number; alMinimo: string[] };
  const noches = new Map<string, Noche>();
  const get = (f: string) => {
    let n = noches.get(f);
    if (!n) {
      n = { fecha: f, cadetes: 0, viajes: 0, costoCadetes: 0, pedidos: 0, pedidosConEnvio: 0, envioCobrado: 0, alMinimo: [] };
      noches.set(f, n);
    }
    return n;
  };
  for (const j of (jornadas || []) as any[]) {
    const n = get(j.fecha);
    n.cadetes += 1;
    n.viajes += Number(j.viajes_realizados) || 0;
    n.costoCadetes += (Number(j.pago_cadete) || 0) + (Number(j.costo_empresa_cadete_usado) || 0);
    const base = Number(j.cadete_base_minima_usada) || 0;
    if (base > 0 && Number(j.pago_cadete) <= base) n.alMinimo.push(`${j.equipo?.nombre ?? 'cadete'} (${j.viajes_realizados} viajes)`);
  }
  for (const p of pedidos) {
    if (!act.has(p.importacion_id)) continue;
    const n = get(p.fecha);
    n.pedidos += 1;
    const e = Number(p.envio_cobrado) || 0;
    if (e > 0) {
      n.pedidosConEnvio += 1;
      n.envioCobrado += e;
    }
  }
  const lista = [...noches.values()]
    .filter((n) => n.cadetes > 0 || n.pedidos > 0)
    .sort((a, b) => (a.fecha < b.fecha ? -1 : 1))
    .map((n) => ({
      ...n,
      costoCadetes: r0(n.costoCadetes),
      envioCobrado: r0(n.envioCobrado),
      resultadoCadeteria: r0(n.envioCobrado - n.costoCadetes),
      pedidosConEnvioPorCadete: n.cadetes ? r1(n.pedidosConEnvio / n.cadetes) : null,
      costoPorPedidoConEnvio: n.pedidosConEnvio ? r0(n.costoCadetes / n.pedidosConEnvio) : null,
    }));
  const tot = lista.reduce(
    (s, n) => ({ costo: s.costo + n.costoCadetes, envio: s.envio + n.envioCobrado, envios: s.envios + n.pedidosConEnvio, alMin: s.alMin + n.alMinimo.length, jornadas: s.jornadas + n.cadetes }),
    { costo: 0, envio: 0, envios: 0, alMin: 0, jornadas: 0 }
  );
  return {
    desde,
    hasta,
    nota: 'Noches = fecha del pedido/jornada. Costo cadetes = pago al cadete (con el mínimo por noche) + costo empresa. "alMinimo" = jornadas que cobraron solo el mínimo.',
    totales: {
      costoCadeteria: r0(tot.costo),
      envioCobrado: r0(tot.envio),
      resultado: r0(tot.envio - tot.costo),
      pedidosConEnvio: tot.envios,
      costoPorPedidoConEnvio: tot.envios ? r0(tot.costo / tot.envios) : null,
      jornadas: tot.jornadas,
      jornadasAlMinimo: tot.alMin,
    },
    noches: lista,
  };
}

// ─── historial_precios ─────────────────────────────────────────────────────

async function historialPrecios(admin: SupabaseClient, nombre: string) {
  const q = nombre.trim();
  if (!q) return { error: 'Falta el nombre del producto' };
  const { data: prods } = await admin.from('productos').select('id, nombre').ilike('nombre', `%${q}%`).limit(5);
  if (!prods?.length) return { error: `No encontré un producto que se llame "${q}"` };
  const prod = prods.find((p: any) => p.nombre.toLowerCase() === q.toLowerCase()) || prods[0];
  const { data: precios } = await admin
    .from('productos_precios')
    .select('precio, fecha_vigencia, created_at')
    .eq('producto_id', prod.id)
    .order('fecha_vigencia', { ascending: true })
    .order('created_at', { ascending: true });

  // Un precio por fecha (el último cargado ese día) y solo los cambios reales
  const porFecha = new Map<string, number>();
  for (const p of precios || []) porFecha.set(p.fecha_vigencia, Number(p.precio));
  const cambios: { fecha: string; precio: number; anterior: number | null }[] = [];
  let prev: number | null = null;
  for (const [fecha, precio] of [...porFecha.entries()].sort()) {
    if (prev === null || precio !== prev) cambios.push({ fecha, precio, anterior: prev });
    prev = precio;
  }
  const ultimos = cambios.filter((c) => c.anterior != null).slice(-6);
  const conVentas = await Promise.all(
    ultimos.map(async (c) => {
      const [antes, despues] = await Promise.all([
        ventasPorProducto(admin, sumarDias(c.fecha, -21), sumarDias(c.fecha, -1)),
        ventasPorProducto(admin, c.fecha, sumarDias(c.fecha, 20)),
      ]);
      const ua = (antes.get(prod.id)?.unidades ?? 0) / 3;
      const ud = (despues.get(prod.id)?.unidades ?? 0) / 3;
      return {
        fecha: c.fecha,
        precioAnterior: c.anterior,
        precioNuevo: c.precio,
        variacionPrecioPct: c.anterior ? r1(((c.precio - (c.anterior as number)) / (c.anterior as number)) * 100) : null,
        unidadesSemanaAntes: r1(ua),
        unidadesSemanaDespues: r1(ud),
        variacionUnidadesPct: ua > 0 ? r1(((ud - ua) / ua) * 100) : null,
      };
    })
  );
  return {
    producto: prod.nombre,
    otrosQueCoinciden: prods.filter((p: any) => p.id !== prod.id).map((p: any) => p.nombre),
    precioActual: prev,
    cambios: conVentas,
    nota: 'Antes = 3 semanas previas al cambio; después = 3 semanas desde el cambio. Si el cambio es reciente, "después" puede incluir días sin datos todavía.',
  };
}

// ─── receta_producto ───────────────────────────────────────────────────────

async function recetaProducto(admin: SupabaseClient, nombres: string[]) {
  const base = await cargarCatalogoBase(admin, hoyArgentina());
  const out = [];
  for (const n of nombres.map((x) => x.trim()).filter(Boolean)) {
    const q = n.toLowerCase();
    const prod = base.productos.find((p) => p.nombre.toLowerCase() === q) || base.productos.find((p) => p.activo && p.nombre.toLowerCase().includes(q)) || base.productos.find((p) => p.nombre.toLowerCase().includes(q));
    if (!prod) {
      out.push({ buscado: n, error: 'No encontré ese producto' });
      continue;
    }
    const receta = (base.recetas.get(prod.id) || []).map((r) => {
      const ing = base.ingredientes.get(r.ingredienteId);
      const costo = ing && ing.costo != null && ing.factor > 0 ? (ing.costo / ing.factor) * r.cantidad : null;
      return { ingrediente: ing?.nombre ?? '?', cantidad: r.cantidad, unidad: ing?.unidadReceta ?? '', costo: costo != null ? r0(costo) : null };
    });
    const costo = costoReceta(base, prod.id);
    const precio = base.precios.get(prod.id)?.precio ?? null;
    out.push({
      producto: prod.nombre,
      activo: prod.activo,
      precio,
      costoReceta: costo != null ? r0(costo) : null,
      margenUnitario: costo != null && precio != null ? r0(precio - costo) : null,
      margenPct: costo != null && precio ? r1(((precio - costo) / precio) * 100) : null,
      receta: receta.sort((a, b) => (b.costo ?? 0) - (a.costo ?? 0)),
    });
  }
  return { fechaCostos: hoyArgentina(), productos: out };
}
