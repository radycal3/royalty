// Jornadas de cadetes: configuración, Royals y carga automática desde la
// tienda propia. Lo usan la grilla semanal (/cadetes) y el centro de pedidos.
//
// Carga automática: cada vez que un pedido de la tienda queda entregado (o se
// deshace un entregado), se recalcula la jornada de ese cadete en esa noche
// con la suma de los viajes de sus pedidos. Las jornadas automáticas llevan
// la marca MARCA_AUTO en `observacion`; si alguien la corrige a mano desde la
// grilla, la marca se quita y la carga automática ya no la pisa.

import type { SupabaseClient } from '@supabase/supabase-js';
import { crearConsumoCongelado } from '@/lib/consumo/registrar-core';

export const MARCA_AUTO = 'Automático · tienda propia';

const CLAVES = ['cadete_base_minima', 'cadete_valor_viaje', 'costo_empresa_cadete', 'cadete_viajes_por_royal', 'producto_consumo_cadete'] as const;

function num(valor: unknown): number {
  const n = typeof valor === 'number' ? valor : parseFloat(String(valor ?? ''));
  return Number.isFinite(n) ? n : 0;
}

export function calcRoyals(viajes: number, umbral: number | null): number {
  if (!umbral || umbral <= 0 || viajes <= 0) return 0;
  // Máximo 1 Royal por noche, por más viajes que haga
  return viajes >= umbral ? 1 : 0;
}

export async function leerConfigCadetes(admin: SupabaseClient) {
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

// Para cada noche: Royals que DEBERÍA haber (suma de royals_ganadas) vs. las
// que ya están registradas en el consumo automático. Si difiere, se rehace el
// consumo de esa noche (costo congelado a la fecha de la noche). Idempotente.
export async function sincronizarRoyals(
  admin: SupabaseClient,
  noches: string[],
  productoRoyalId: string | null,
  userId: string | null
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

/** Viernes de la semana operativa (Vie–Dom) de una fecha. */
function viernesDe(fecha: string): string {
  const d = new Date(fecha + 'T12:00:00');
  const atras = (d.getDay() - 5 + 7) % 7;
  d.setDate(d.getDate() - atras);
  return d.toISOString().slice(0, 10);
}

export type ResultadoSync = { estado: 'creada' | 'actualizada' | 'borrada' | 'sin_cambios' | 'manual' | 'semana_cerrada'; viajes: number };

/**
 * Recalcula la jornada de un cadete en una noche a partir de los pedidos de la
 * tienda que entregó. Respeta las jornadas cargadas o corregidas a mano y las
 * semanas ya cerradas.
 */
export async function sincronizarJornadaTienda(
  admin: SupabaseClient,
  cadeteId: string,
  fecha: string,
  registradoPor: string | null
): Promise<ResultadoSync> {
  const { data: cierre } = await admin.from('periodos').select('id').eq('tipo', 'semana').eq('desde', viernesDe(fecha)).maybeSingle();
  if (cierre) return { estado: 'semana_cerrada', viajes: 0 };

  const [{ data: peds }, { data: ex }] = await Promise.all([
    admin
      .from('tienda_pedidos')
      .select('viajes')
      .eq('cadete_id', cadeteId)
      .eq('fecha_operativa', fecha)
      // Entregados + cancelados a los que el admin les contó el viaje
      .or('estado.eq.entregado,and(estado.eq.cancelado,cuenta_viaje.eq.true)')
      .eq('tipo_entrega', 'delivery')
      .eq('es_prueba', false),
    admin
      .from('cadetes_jornadas')
      .select('id, viajes_realizados, observacion, cadete_base_minima_usada, cadete_valor_viaje_usado, viajes_por_royal_usado')
      .eq('equipo_id', cadeteId)
      .eq('fecha', fecha)
      .maybeSingle(),
  ]);
  const viajes = (peds || []).reduce((a: number, p: any) => a + (Number(p.viajes) || 0), 0);

  if (ex && ex.observacion !== MARCA_AUTO) return { estado: 'manual', viajes: ex.viajes_realizados };

  const cfg = await leerConfigCadetes(admin);
  let estado: ResultadoSync['estado'] = 'sin_cambios';
  if (!ex) {
    if (viajes <= 0) return { estado, viajes };
    const { error } = await admin.from('cadetes_jornadas').insert({
      equipo_id: cadeteId,
      fecha,
      viajes_realizados: viajes,
      cadete_base_minima_usada: cfg.cadeteBaseMinima,
      cadete_valor_viaje_usado: cfg.cadeteValorViaje,
      costo_empresa_cadete_usado: cfg.costoEmpresaCadete,
      pago_cadete: Math.max(cfg.cadeteBaseMinima, viajes * cfg.cadeteValorViaje),
      viajes_por_royal_usado: cfg.viajesPorRoyal,
      royals_ganadas: calcRoyals(viajes, cfg.viajesPorRoyal),
      observacion: MARCA_AUTO,
      registrado_por: registradoPor,
    });
    if (error && error.code !== '23505') throw new Error(error.message);
    estado = 'creada';
  } else if (viajes <= 0) {
    const { error } = await admin.from('cadetes_jornadas').delete().eq('id', ex.id);
    if (error) throw new Error(error.message);
    estado = 'borrada';
  } else if (viajes !== ex.viajes_realizados) {
    // Recalcula con los valores congelados de esa jornada
    const { error } = await admin
      .from('cadetes_jornadas')
      .update({
        viajes_realizados: viajes,
        pago_cadete: Math.max(num(ex.cadete_base_minima_usada), viajes * num(ex.cadete_valor_viaje_usado)),
        royals_ganadas: calcRoyals(viajes, ex.viajes_por_royal_usado),
      })
      .eq('id', ex.id);
    if (error) throw new Error(error.message);
    estado = 'actualizada';
  }

  if (estado !== 'sin_cambios' && cfg.productoRoyalId) {
    await sincronizarRoyals(admin, [fecha], cfg.productoRoyalId, registradoPor);
  }
  return { estado, viajes };
}
