// Núcleo compartido para crear un consumo interno con costos e ingredientes
// CONGELADOS (misma lógica que la importación de Pedix).
//
// Lo usan:
//   - consumo-interno/actions.ts → registrarConsumo (carga manual, origen 'manual')
//   - cadetes/actions.ts → guardarSemanaCadetes (Royals de cadetes, origen 'cadetes')
//
// Recibe un cliente admin (bypasea RLS): el caller DEBE haber verificado el
// rol admin antes de llamar. No es un server action (no lleva 'use server').
//
// Fórmula (CRÍTICA, nunca cambiar):
//   costo_parcial = (costo_por_unidad_compra / factor_conversion) × cantidad_receta

import type { SupabaseClient } from '@supabase/supabase-js';

export type OrigenConsumo = 'manual' | 'cadetes';

export type LineaConsumoCore = { productoId: string; cantidad: number };

type CostoVigente = {
  ingrediente_id: string;
  costo_por_unidad_compra: number;
  fecha_vigencia: string;
};

export async function crearConsumoCongelado(
  admin: SupabaseClient,
  input: {
    fecha: string;
    nota: string | null;
    origen: OrigenConsumo;
    lineas: LineaConsumoCore[];
    registradoPor?: string | null;
  }
): Promise<{ consumo_id: string; costo_total: number }> {
  if (input.lineas.length === 0) throw new Error('Agregá al menos un producto');

  const productoIds = [...new Set(input.lineas.map((l) => l.productoId))];

  const [recetasData, todosCostos, ingredientesData] = await Promise.all([
    admin
      .from('recetas')
      .select('producto_id, ingrediente_id, cantidad')
      .in('producto_id', productoIds)
      .then((r) => r.data || []),
    admin
      .from('ingredientes_costos')
      .select('ingrediente_id, costo_por_unidad_compra, fecha_vigencia, created_at')
      .lte('fecha_vigencia', input.fecha)
      .order('fecha_vigencia', { ascending: false })
      .order('created_at', { ascending: false })
      .then((r) => r.data || []),
    admin
      .from('ingredientes')
      .select('id, factor_conversion')
      .then((r) => r.data || []),
  ]);

  const recetasPorProducto = new Map<string, { ingrediente_id: string; cantidad: number }[]>();
  for (const r of recetasData as any[]) {
    const arr = recetasPorProducto.get(r.producto_id) || [];
    arr.push({ ingrediente_id: r.ingrediente_id, cantidad: r.cantidad });
    recetasPorProducto.set(r.producto_id, arr);
  }

  const factorPorIngrediente = new Map<string, number>();
  for (const ing of ingredientesData as any[]) {
    // Guard contra factor_conversion = 0 (evita costo Infinity).
    const f = ing.factor_conversion;
    factorPorIngrediente.set(ing.id, f && f > 0 ? f : 1);
  }

  // Costo vigente por ingrediente en la fecha (primer match del orden DESC).
  const costoVigentePorIngrediente = new Map<string, CostoVigente>();
  for (const c of todosCostos as any[]) {
    if (c.fecha_vigencia <= input.fecha && !costoVigentePorIngrediente.has(c.ingrediente_id)) {
      costoVigentePorIngrediente.set(c.ingrediente_id, c);
    }
  }

  const cabecera: Record<string, unknown> = {
    fecha: input.fecha,
    nota: input.nota,
    origen: input.origen,
  };
  // consumo_interno en producción no tiene columna registrado_por (la tabla es anterior
  // a la migración 018): no se envía, si no el insert falla.

  const { data: consumo, error: errC } = await admin
    .from('consumo_interno')
    .insert(cabecera)
    .select('id')
    .single();

  if (errC || !consumo) throw new Error(`Error al crear consumo: ${errC?.message}`);

  const consumoId = consumo.id as string;
  let costoTotal = 0;

  try {
    for (const linea of input.lineas) {
      const receta = recetasPorProducto.get(linea.productoId) || [];
      let costoUnitario = 0;
      const ingredientesCongelados: {
        ingrediente_id: string;
        cantidad_receta: number;
        costo_unitario_ingrediente: number;
        costo_compra_usado: number;
        factor_conversion_usado: number;
      }[] = [];

      for (const item of receta) {
        const costoVigente = costoVigentePorIngrediente.get(item.ingrediente_id);
        if (costoVigente) {
          const factor = factorPorIngrediente.get(item.ingrediente_id) ?? 1;
          const costoIng = (costoVigente.costo_por_unidad_compra / factor) * item.cantidad;
          costoUnitario += costoIng;
          ingredientesCongelados.push({
            ingrediente_id: item.ingrediente_id,
            cantidad_receta: item.cantidad,
            costo_unitario_ingrediente: costoIng,
            costo_compra_usado: costoVigente.costo_por_unidad_compra,
            factor_conversion_usado: factor,
          });
        } else {
          ingredientesCongelados.push({
            ingrediente_id: item.ingrediente_id,
            cantidad_receta: item.cantidad,
            costo_unitario_ingrediente: 0,
            costo_compra_usado: 0,
            factor_conversion_usado: 1,
          });
        }
      }

      const { data: lineaRow, error: errL } = await admin
        .from('consumo_interno_lineas')
        .insert({
          consumo_id: consumoId,
          producto_id: linea.productoId,
          cantidad: linea.cantidad,
          costo_unitario_calculado: costoUnitario,
        })
        .select('id')
        .single();

      if (errL || !lineaRow) throw new Error(`Error línea consumo: ${errL?.message}`);

      costoTotal += costoUnitario * linea.cantidad;

      if (ingredientesCongelados.length > 0) {
        const rows = ingredientesCongelados.map((ing) => ({
          consumo_linea_id: lineaRow.id,
          ingrediente_id: ing.ingrediente_id,
          cantidad_receta: ing.cantidad_receta,
          cantidad_consumida: ing.cantidad_receta * linea.cantidad,
          costo_unitario_ingrediente: ing.costo_unitario_ingrediente,
          costo_compra_usado: ing.costo_compra_usado,
          factor_conversion_usado: ing.factor_conversion_usado,
        }));
        const { error: errI } = await admin.from('consumo_interno_ingredientes').insert(rows);
        if (errI) throw new Error(`Error ingredientes consumo: ${errI.message}`);
      }
    }
  } catch (error) {
    // Rollback: cascade borra líneas e ingredientes.
    await admin.from('consumo_interno').delete().eq('id', consumoId);
    throw error;
  }

  return { consumo_id: consumoId, costo_total: costoTotal };
}

// Costo teórico de UNA unidad de un producto en una fecha (sin escribir nada).
// Misma fórmula y misma resolución de costo vigente que crearConsumoCongelado.
// Se usa para mostrar una vista previa ("cada Royal cuesta ~$X") antes de guardar.
export async function costoUnitarioProducto(
  admin: SupabaseClient,
  productoId: string,
  fecha: string
): Promise<number | null> {
  const [{ data: receta }, { data: costos }, { data: ingredientes }] = await Promise.all([
    admin.from('recetas').select('ingrediente_id, cantidad').eq('producto_id', productoId),
    admin
      .from('ingredientes_costos')
      .select('ingrediente_id, costo_por_unidad_compra, fecha_vigencia, created_at')
      .lte('fecha_vigencia', fecha)
      .order('fecha_vigencia', { ascending: false })
      .order('created_at', { ascending: false }),
    admin.from('ingredientes').select('id, factor_conversion'),
  ]);
  if (!receta || receta.length === 0) return null;
  const factor = new Map<string, number>();
  for (const i of (ingredientes || []) as any[]) factor.set(i.id, i.factor_conversion && i.factor_conversion > 0 ? i.factor_conversion : 1);
  const vigente = new Map<string, number>();
  for (const c of (costos || []) as any[]) if (!vigente.has(c.ingrediente_id)) vigente.set(c.ingrediente_id, c.costo_por_unidad_compra);
  let total = 0;
  for (const r of receta as any[]) {
    const c = vigente.get(r.ingrediente_id);
    if (c != null) total += (c / (factor.get(r.ingrediente_id) ?? 1)) * r.cantidad;
  }
  return total;
}
