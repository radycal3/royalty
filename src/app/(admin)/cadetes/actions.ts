'use server';

// ─── Cadetes: carga SEMANAL en grilla Vie / Sáb / Dom ─────────────────────
//
// Modelo (sin cambios de fondo): una fila de cadetes_jornadas = 1 cadete × 1
// noche. Lo que cambia es la carga: en vez de registrar noche por noche, Lucas
// carga la semana entera en una grilla y guarda una sola vez. El servidor
// calcula el diff contra lo que ya existe (inserta / actualiza / borra).
//
// Pago (por noche, fórmula 7.2):
//   pago_cadete = GREATEST(base_minima_usada, viajes × valor_viaje_usado)
//
// Premio Royal (migración 042, regla confirmada por Lucas el 22-nov-2026):
//   POR NOCHE, cada `viajes_por_royal` viajes completos → 1 Royal simple.
//   royals_ganadas = floor(viajes / viajes_por_royal_usado)
//   Las Royals de cada noche se registran como UN consumo interno con
//   origen 'cadetes' (costo + ingredientes congelados; el stock las descuenta).
//   En el P&L van dentro del costo de delivery, como renglón propio.
//
// Congelación (principio 2.1): una jornada nueva congela la config vigente
// al guardarla. Una jornada que se corrige usa SUS valores ya congelados.
// Las jornadas previas al premio (viajes_por_royal_usado NULL) no ganan
// Royals retroactivamente.
//
// Semana cerrada: si la semana ya tiene snapshot en `periodos`, la carga se
// bloquea (cambiarla no alteraría el cierre y quedaría desalineado). Se
// reabre desde el dashboard.

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { crearConsumoCongelado, costoUnitarioProducto } from '@/lib/consumo/registrar-core';

// ─── Types ───────────────────────────────────────────────────────────────

export type ConfigCadetes = {
  cadeteBaseMinima: number;
  cadeteValorViaje: number;
  costoEmpresaCadete: number;
  viajesPorRoyal: number;
  productoRoyal: { id: string; nombre: string } | null;
  costoRoyalEstimado: number | null; // costo de 1 Royal hoy (vista previa)
};

export type JornadaCelda = {
  id: string;
  viajes: number;
  pago: number;
  costoEmpresa: number;
  royals: number;
  premioVigente: boolean; // false = jornada previa al premio (no gana Royals)
  baseMinimaUsada: number;
  valorViajeUsado: number;
  viajesPorRoyalUsado: number | null;
};

export type FilaCadete = {
  equipoId: string;
  nombre: string;
  activo: boolean;
  frecuente: boolean; // trabajó en las últimas 6 semanas o ya tiene carga esta semana
  nochesRecientes: number;
  noches: (JornadaCelda | null)[]; // [vie, sáb, dom]
};

export type ResumenSemana = {
  jornadas: number;
  viajes: number;
  pagosCadetes: number;
  costoEmpresa: number;
  royals: number;
  costoRoyals: number;
  costoTotal: number; // pagos + empresa + royals
};

export type SemanaCadetes = {
  viernes: string;
  noches: [string, string, string];
  cerrada: boolean;
  filas: FilaCadete[];
  resumen: ResumenSemana;
  porNoche: { fecha: string; cadetes: number; viajes: number; royals: number; costoRoyals: number }[];
};

export type SemanaHistorial = {
  viernes: string;
  jornadas: number;
  viajes: number;
  pagosCadetes: number;
  costoEmpresa: number;
  royals: number;
  costoRoyals: number;
  costoTotal: number;
};

export type FilaGuardar = {
  equipoId: string;
  viajes: [number | null, number | null, number | null];
};

export type ResultadoGuardar =
  | {
      ok: true;
      insertadas: number;
      actualizadas: number;
      eliminadas: number;
      royalsSemana: number;
    }
  | { ok: false; mensaje: string };

// ─── Helpers ─────────────────────────────────────────────────────────────

const CLAVES = [
  'cadete_base_minima',
  'cadete_valor_viaje',
  'costo_empresa_cadete',
  'cadete_viajes_por_royal',
  'producto_consumo_cadete',
] as const;

function num(valor: unknown): number {
  const n = typeof valor === 'number' ? valor : parseFloat(String(valor ?? ''));
  return Number.isFinite(n) ? n : 0;
}

function sumarDias(fecha: string, dias: number): string {
  const d = new Date(fecha + 'T12:00:00');
  d.setDate(d.getDate() + dias);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function esViernes(fecha: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return false;
  return new Date(fecha + 'T12:00:00').getDay() === 5;
}

function hoyArgentina(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function calcRoyals(viajes: number, umbral: number | null): number {
  if (!umbral || umbral <= 0 || viajes <= 0) return 0;
  return Math.floor(viajes / umbral);
}

async function exigirAdmin(): Promise<string> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
  return auth.user.id;
}

type AdminClient = ReturnType<typeof createAdminClient>;

async function leerConfig(admin: AdminClient) {
  const { data, error } = await admin.from('configuracion').select('clave, valor').in('clave', [...CLAVES]);
  if (error) throw new Error(error.message);
  const map = new Map<string, string>((data || []).map((c: any) => [c.clave, c.valor]));
  const faltan = ['cadete_base_minima', 'cadete_valor_viaje', 'costo_empresa_cadete'].filter((k) => !map.get(k));
  if (faltan.length) {
    throw new Error(`Falta configuración requerida (${faltan.join(', ')}). Revisá Configuración.`);
  }
  return {
    cadeteBaseMinima: num(map.get('cadete_base_minima')),
    cadeteValorViaje: num(map.get('cadete_valor_viaje')),
    costoEmpresaCadete: num(map.get('costo_empresa_cadete')),
    viajesPorRoyal: num(map.get('cadete_viajes_por_royal')) || 10,
    productoRoyalId: map.get('producto_consumo_cadete') || null,
  };
}

// ─── Semana operativa por defecto ─────────────────────────────────────────
// La semana a cargar es la del último viernes (hoy incluido). De lunes a
// jueves devuelve el finde que acaba de terminar, que es lo que se carga.

export async function obtenerViernesActual(): Promise<string> {
  const hoy = hoyArgentina();
  const dow = new Date(hoy + 'T12:00:00').getDay(); // 0=dom … 5=vie
  return sumarDias(hoy, -((dow - 5 + 7) % 7));
}

// ─── Configuración ───────────────────────────────────────────────────────

export async function obtenerConfigCadetes(): Promise<ConfigCadetes> {
  await exigirAdmin();
  const admin = createAdminClient();
  const cfg = await leerConfig(admin);

  let productoRoyal: ConfigCadetes['productoRoyal'] = null;
  let costoRoyalEstimado: number | null = null;
  if (cfg.productoRoyalId) {
    const { data: prod } = await admin.from('productos').select('id, nombre').eq('id', cfg.productoRoyalId).maybeSingle();
    if (prod) {
      productoRoyal = { id: prod.id, nombre: prod.nombre };
      costoRoyalEstimado = await costoUnitarioProducto(admin, prod.id, hoyArgentina());
    }
  }

  return {
    cadeteBaseMinima: cfg.cadeteBaseMinima,
    cadeteValorViaje: cfg.cadeteValorViaje,
    costoEmpresaCadete: cfg.costoEmpresaCadete,
    viajesPorRoyal: cfg.viajesPorRoyal,
    productoRoyal,
    costoRoyalEstimado,
  };
}

// ─── Leer una semana ─────────────────────────────────────────────────────

export async function obtenerSemanaCadetes(viernes: string): Promise<SemanaCadetes> {
  await exigirAdmin();
  if (!esViernes(viernes)) throw new Error('La semana debe empezar un viernes.');
  const admin = createAdminClient();

  const noches: [string, string, string] = [viernes, sumarDias(viernes, 1), sumarDias(viernes, 2)];
  const desdeRecientes = sumarDias(viernes, -42);

  const [
    { data: cadetesData, error: errCad },
    { data: jornadasData, error: errJor },
    { data: recientesData },
    { data: royalsData },
    { data: cierre },
  ] = await Promise.all([
    admin.from('equipo').select('id, nombre, activo').eq('rol', 'cadete').order('nombre', { ascending: true }),
    admin
      .from('cadetes_jornadas')
      .select('id, equipo_id, fecha, viajes_realizados, pago_cadete, costo_empresa_cadete_usado, cadete_base_minima_usada, cadete_valor_viaje_usado, viajes_por_royal_usado, royals_ganadas')
      .gte('fecha', noches[0])
      .lte('fecha', noches[2]),
    admin.from('cadetes_jornadas').select('equipo_id').gte('fecha', desdeRecientes).lt('fecha', noches[0]),
    admin
      .from('consumo_interno')
      .select('fecha, consumo_interno_lineas(cantidad, costo_unitario_calculado)')
      .eq('origen', 'cadetes')
      .gte('fecha', noches[0])
      .lte('fecha', noches[2]),
    admin.from('periodos').select('id').eq('tipo', 'semana').eq('desde', viernes).maybeSingle(),
  ]);

  if (errCad) throw new Error(errCad.message);
  if (errJor) throw new Error(errJor.message);

  const recientes = new Map<string, number>();
  for (const r of (recientesData || []) as any[]) recientes.set(r.equipo_id, (recientes.get(r.equipo_id) || 0) + 1);

  const celdasPorCadete = new Map<string, (JornadaCelda | null)[]>();
  for (const j of (jornadasData || []) as any[]) {
    const idx = noches.indexOf(j.fecha);
    if (idx < 0) continue;
    const arr = celdasPorCadete.get(j.equipo_id) || [null, null, null];
    arr[idx] = {
      id: j.id,
      viajes: j.viajes_realizados,
      pago: num(j.pago_cadete),
      costoEmpresa: num(j.costo_empresa_cadete_usado),
      royals: j.royals_ganadas || 0,
      premioVigente: j.viajes_por_royal_usado != null,
      baseMinimaUsada: num(j.cadete_base_minima_usada),
      valorViajeUsado: num(j.cadete_valor_viaje_usado),
      viajesPorRoyalUsado: j.viajes_por_royal_usado,
    };
    celdasPorCadete.set(j.equipo_id, arr);
  }

  const filas: FilaCadete[] = [];
  for (const c of (cadetesData || []) as any[]) {
    const celdas = celdasPorCadete.get(c.id);
    // Inactivos solo aparecen si tienen jornadas cargadas en esta semana.
    if (!c.activo && !celdas) continue;
    const n = recientes.get(c.id) || 0;
    filas.push({
      equipoId: c.id,
      nombre: c.nombre,
      activo: !!c.activo,
      frecuente: n > 0 || !!celdas,
      nochesRecientes: n,
      noches: celdas || [null, null, null],
    });
  }
  // Primero los que ya tienen carga esta semana, después los frecuentes
  // (más noches recientes primero), después el resto alfabético.
  filas.sort((a, b) => {
    const ca = a.noches.some(Boolean) ? 1 : 0;
    const cb = b.noches.some(Boolean) ? 1 : 0;
    if (ca !== cb) return cb - ca;
    if (a.frecuente !== b.frecuente) return a.frecuente ? -1 : 1;
    if (a.nochesRecientes !== b.nochesRecientes) return b.nochesRecientes - a.nochesRecientes;
    return a.nombre.localeCompare(b.nombre, 'es');
  });

  const royalsPorNoche = new Map<string, { royals: number; costo: number }>();
  for (const r of (royalsData || []) as any[]) {
    const e = royalsPorNoche.get(r.fecha) || { royals: 0, costo: 0 };
    for (const l of r.consumo_interno_lineas || []) {
      e.royals += l.cantidad;
      e.costo += num(l.costo_unitario_calculado) * l.cantidad;
    }
    royalsPorNoche.set(r.fecha, e);
  }

  const resumen: ResumenSemana = { jornadas: 0, viajes: 0, pagosCadetes: 0, costoEmpresa: 0, royals: 0, costoRoyals: 0, costoTotal: 0 };
  const porNoche = noches.map((fecha, idx) => {
    let cadetes = 0;
    let viajes = 0;
    for (const f of filas) {
      const c = f.noches[idx];
      if (!c) continue;
      cadetes++;
      viajes += c.viajes;
      resumen.jornadas++;
      resumen.viajes += c.viajes;
      resumen.pagosCadetes += c.pago;
      resumen.costoEmpresa += c.costoEmpresa;
    }
    const r = royalsPorNoche.get(fecha) || { royals: 0, costo: 0 };
    resumen.royals += r.royals;
    resumen.costoRoyals += r.costo;
    return { fecha, cadetes, viajes, royals: r.royals, costoRoyals: r.costo };
  });
  resumen.costoTotal = resumen.pagosCadetes + resumen.costoEmpresa + resumen.costoRoyals;

  return { viernes, noches, cerrada: !!cierre, filas, resumen, porNoche };
}

// ─── Guardar la semana (diff contra lo existente) ────────────────────────

export async function guardarSemanaCadetes(viernes: string, filasInput: FilaGuardar[]): Promise<ResultadoGuardar> {
  let userId: string;
  try {
    userId = await exigirAdmin();
  } catch (e) {
    return { ok: false, mensaje: e instanceof Error ? e.message : 'No autorizado' };
  }
  if (!esViernes(viernes)) return { ok: false, mensaje: 'La semana debe empezar un viernes.' };

  const admin = createAdminClient();
  const noches: [string, string, string] = [viernes, sumarDias(viernes, 1), sumarDias(viernes, 2)];

  const { data: cierre } = await admin.from('periodos').select('id').eq('tipo', 'semana').eq('desde', viernes).maybeSingle();
  if (cierre) {
    return { ok: false, mensaje: 'Esta semana ya está cerrada. Reabrila desde el Dashboard para corregir cadetes.' };
  }

  for (const f of filasInput) {
    for (const v of f.viajes) {
      if (v == null) continue;
      if (!Number.isInteger(v) || v < 0 || v > 200) {
        return { ok: false, mensaje: 'Los viajes tienen que ser números enteros entre 0 y 200.' };
      }
    }
  }

  let cfg: Awaited<ReturnType<typeof leerConfig>>;
  try {
    cfg = await leerConfig(admin);
  } catch (e) {
    return { ok: false, mensaje: e instanceof Error ? e.message : 'Error de configuración' };
  }

  const { data: existentesData, error: errEx } = await admin
    .from('cadetes_jornadas')
    .select('id, equipo_id, fecha, viajes_realizados, cadete_base_minima_usada, cadete_valor_viaje_usado, viajes_por_royal_usado, royals_ganadas')
    .gte('fecha', noches[0])
    .lte('fecha', noches[2]);
  if (errEx) return { ok: false, mensaje: errEx.message };

  const existentes = new Map<string, any>();
  for (const j of (existentesData || []) as any[]) existentes.set(`${j.equipo_id}|${j.fecha}`, j);

  const inserts: Record<string, unknown>[] = [];
  const updates: { id: string; patch: Record<string, unknown> }[] = [];
  const deletes: string[] = [];

  for (const f of filasInput) {
    noches.forEach((fecha, idx) => {
      const viajes = f.viajes[idx] ?? 0;
      const ex = existentes.get(`${f.equipoId}|${fecha}`);
      if (!ex) {
        if (viajes <= 0) return;
        inserts.push({
          equipo_id: f.equipoId,
          fecha,
          viajes_realizados: viajes,
          cadete_base_minima_usada: cfg.cadeteBaseMinima,
          cadete_valor_viaje_usado: cfg.cadeteValorViaje,
          costo_empresa_cadete_usado: cfg.costoEmpresaCadete,
          pago_cadete: Math.max(cfg.cadeteBaseMinima, viajes * cfg.cadeteValorViaje),
          viajes_por_royal_usado: cfg.viajesPorRoyal,
          royals_ganadas: calcRoyals(viajes, cfg.viajesPorRoyal),
          registrado_por: userId,
        });
        return;
      }
      if (viajes <= 0) {
        deletes.push(ex.id);
        return;
      }
      if (viajes === ex.viajes_realizados) return;
      // Corrección: recalcula con los valores YA congelados de esa jornada.
      updates.push({
        id: ex.id,
        patch: {
          viajes_realizados: viajes,
          pago_cadete: Math.max(num(ex.cadete_base_minima_usada), viajes * num(ex.cadete_valor_viaje_usado)),
          royals_ganadas: calcRoyals(viajes, ex.viajes_por_royal_usado),
        },
      });
    });
  }

  // Si va a haber Royals, el producto tiene que estar configurado ANTES de
  // escribir nada (así la semana no queda a medio guardar).
  const habraRoyals =
    inserts.some((i) => (i.royals_ganadas as number) > 0) ||
    updates.some((u) => (u.patch.royals_ganadas as number) > 0) ||
    (existentesData || []).some((j: any) => j.royals_ganadas > 0 && !deletes.includes(j.id));
  if (habraRoyals && !cfg.productoRoyalId) {
    return {
      ok: false,
      mensaje: 'Falta elegir qué producto es la "Royal del cadete" en Configuración → Productos de consumo.',
    };
  }

  if (inserts.length) {
    const { error } = await admin.from('cadetes_jornadas').insert(inserts);
    if (error) {
      return {
        ok: false,
        mensaje: error.code === '23505' ? 'Alguien cargó esta semana al mismo tiempo. Recargá y probá de nuevo.' : error.message,
      };
    }
  }
  for (const u of updates) {
    const { error } = await admin.from('cadetes_jornadas').update(u.patch).eq('id', u.id);
    if (error) return { ok: false, mensaje: error.message };
  }
  if (deletes.length) {
    const { error } = await admin.from('cadetes_jornadas').delete().in('id', deletes);
    if (error) return { ok: false, mensaje: error.message };
  }

  let royalsSemana = 0;
  try {
    royalsSemana = await sincronizarRoyals(admin, noches, cfg.productoRoyalId, userId);
  } catch (e) {
    return {
      ok: false,
      mensaje: `Los viajes se guardaron, pero no se pudieron registrar las Royals (${e instanceof Error ? e.message : 'error'}). Volvé a guardar.`,
    };
  }

  return { ok: true, insertadas: inserts.length, actualizadas: updates.length, eliminadas: deletes.length, royalsSemana };
}

// Para cada noche: Royals que DEBERÍA haber (suma de royals_ganadas) vs. las
// que ya están registradas en el consumo automático. Si difiere, se rehace el
// consumo de esa noche (costo congelado a la fecha de la noche). Idempotente:
// volver a guardar sin cambios no toca nada.
async function sincronizarRoyals(
  admin: AdminClient,
  noches: string[],
  productoRoyalId: string | null,
  userId: string
): Promise<number> {
  const desde = noches[0];
  const hasta = noches[noches.length - 1];
  const [{ data: jornadas }, { data: consumos }] = await Promise.all([
    admin.from('cadetes_jornadas').select('fecha, royals_ganadas').gte('fecha', desde).lte('fecha', hasta),
    admin
      .from('consumo_interno')
      .select('id, fecha, consumo_interno_lineas(cantidad, producto_id)')
      .eq('origen', 'cadetes')
      .gte('fecha', desde)
      .lte('fecha', hasta),
  ]);

  const deberia = new Map<string, number>();
  for (const j of (jornadas || []) as any[]) deberia.set(j.fecha, (deberia.get(j.fecha) || 0) + (j.royals_ganadas || 0));

  const actual = new Map<string, { id: string; cantidad: number; productoId: string | null }>();
  for (const c of (consumos || []) as any[]) {
    const lineas = c.consumo_interno_lineas || [];
    actual.set(c.fecha, {
      id: c.id,
      cantidad: lineas.reduce((s: number, l: any) => s + l.cantidad, 0),
      productoId: lineas[0]?.producto_id ?? null,
    });
  }

  let total = 0;
  for (const fecha of noches) {
    const n = deberia.get(fecha) || 0;
    total += n;
    const a = actual.get(fecha);
    if (a && a.cantidad === n && a.productoId === productoRoyalId) continue;
    if (!a && n === 0) continue;
    if (a) {
      const { error } = await admin.from('consumo_interno').delete().eq('id', a.id);
      if (error) throw new Error(error.message);
    }
    if (n > 0 && productoRoyalId) {
      await crearConsumoCongelado(admin, {
        fecha,
        nota: `Royals de cadetes (${n}) · premio por viajes`,
        origen: 'cadetes',
        lineas: [{ productoId: productoRoyalId, cantidad: n }],
        registradoPor: userId,
      });
    }
  }
  return total;
}

// ─── Historial de semanas (para comparar) ────────────────────────────────

export async function obtenerHistorialSemanas(hastaViernes: string, cantidad = 8): Promise<SemanaHistorial[]> {
  await exigirAdmin();
  if (!esViernes(hastaViernes)) throw new Error('La semana debe empezar un viernes.');
  const admin = createAdminClient();
  const desde = sumarDias(hastaViernes, -7 * (cantidad - 1));
  const hasta = sumarDias(hastaViernes, 6);

  const [{ data: jornadas }, { data: royals }] = await Promise.all([
    admin
      .from('cadetes_jornadas')
      .select('fecha, viajes_realizados, pago_cadete, costo_empresa_cadete_usado')
      .gte('fecha', desde)
      .lte('fecha', hasta),
    admin
      .from('consumo_interno')
      .select('fecha, consumo_interno_lineas(cantidad, costo_unitario_calculado)')
      .eq('origen', 'cadetes')
      .gte('fecha', desde)
      .lte('fecha', hasta),
  ]);

  const semanas = new Map<string, SemanaHistorial>();
  for (let i = 0; i < cantidad; i++) {
    const v = sumarDias(desde, 7 * i);
    semanas.set(v, { viernes: v, jornadas: 0, viajes: 0, pagosCadetes: 0, costoEmpresa: 0, royals: 0, costoRoyals: 0, costoTotal: 0 });
  }
  const semanaDe = (fecha: string) => {
    const dow = new Date(fecha + 'T12:00:00').getDay();
    return sumarDias(fecha, -((dow - 5 + 7) % 7));
  };
  for (const j of (jornadas || []) as any[]) {
    const s = semanas.get(semanaDe(j.fecha));
    if (!s) continue;
    s.jornadas++;
    s.viajes += j.viajes_realizados;
    s.pagosCadetes += num(j.pago_cadete);
    s.costoEmpresa += num(j.costo_empresa_cadete_usado);
  }
  for (const r of (royals || []) as any[]) {
    const s = semanas.get(semanaDe(r.fecha));
    if (!s) continue;
    for (const l of r.consumo_interno_lineas || []) {
      s.royals += l.cantidad;
      s.costoRoyals += num(l.costo_unitario_calculado) * l.cantidad;
    }
  }
  for (const s of semanas.values()) s.costoTotal = s.pagosCadetes + s.costoEmpresa + s.costoRoyals;
  return [...semanas.values()];
}

// ─── Viajes desde la tienda propia ────────────────────────────────────────
// Suma, por cadete y noche (Vie/Sáb/Dom), los viajes de los pedidos de la
// tienda que ese cadete entregó. Cada pedido vale los viajes de su zona
// (congelados al pedir). No guarda nada: precarga la grilla para revisar.

export type ViajesTienda = { equipoId: string; nombre: string; noche: 0 | 1 | 2; viajes: number; pedidos: number };

export async function obtenerViajesTienda(viernes: string): Promise<ViajesTienda[]> {
  await exigirAdmin();
  const admin = createAdminClient();
  const fechas = [viernes, sumarDias(viernes, 1), sumarDias(viernes, 2)];
  const { data, error } = await admin
    .from('tienda_pedidos')
    .select('cadete_id, fecha_operativa, viajes, equipo:cadete_id(nombre)')
    .eq('estado', 'entregado')
    .eq('tipo_entrega', 'delivery')
    .not('cadete_id', 'is', null)
    .eq('es_prueba', false)
    .in('fecha_operativa', fechas);
  if (error) throw new Error(error.message);
  const acc = new Map<string, ViajesTienda>();
  for (const p of data || []) {
    const noche = fechas.indexOf(p.fecha_operativa) as 0 | 1 | 2;
    const k = `${p.cadete_id}|${noche}`;
    const v = acc.get(k) ?? { equipoId: p.cadete_id as string, nombre: (p as any).equipo?.nombre ?? '', noche, viajes: 0, pedidos: 0 };
    v.viajes += Number(p.viajes) || 0;
    v.pedidos += 1;
    acc.set(k, v);
  }
  return Array.from(acc.values());
}
