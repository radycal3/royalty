'use server';

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { crearConsumoCongelado } from '@/lib/consumo/registrar-core';
import { asegurarConsumoEquipo } from '@/lib/consumo/equipo';

// ─── Types ─────────────────────────────────────────────────────────────────

export type ConsumoLinea = {
  productoId: string;
  cantidad: number;
};

export type ConsumoRegistrado = {
  id: string;
  fecha: string;
  nota: string | null;
  created_at: string;
  origen: 'manual' | 'cadetes';
  lineas: {
    id: string;
    producto_id: string;
    producto_nombre: string;
    cantidad: number;
    costo_unitario_calculado: number;
  }[];
  costo_total: number;
};

export type ConsumoResumen = {
  consumos: ConsumoRegistrado[];
  costoTotalPeriodo: number; // solo consumo manual (lo que el P&L muestra como "Consumo interno")
  unidadesTotales: number;
  costoRoyalsCadetes: number; // Royals de cadetes (en el P&L van dentro de delivery)
  royalsCadetes: number;
};

export type ProductoParaConsumo = {
  id: string;
  nombre: string;
  tieneReceta: boolean;
  costoEstimado: number | null;
};

// ─── Helpers de período (replicados de gastos/actions.ts) ──────────────────

function periodoDeJS(fecha: Date): Date {
  const day = fecha.getDay();
  const isodow = day === 0 ? 7 : day;
  const offset = ((isodow - 5 + 7) % 7);
  const viernes = new Date(fecha);
  viernes.setDate(fecha.getDate() - offset);
  return viernes;
}

function formatFechaLocal(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// Verifica rol admin. Defensa en profundidad: este módulo maneja costos en
// pesos y usa createAdminClient() (que bypasea RLS), así que el rol del caller
// debe verificarse en el server action, no solo confiar en el gate de ruta.
async function exigirAdmin() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase
    .from('usuarios')
    .select('rol')
    .eq('id', auth.user.id)
    .single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
}

// ─── Obtener productos para el selector ────────────────────────────────────

export async function obtenerProductosParaConsumo(): Promise<ProductoParaConsumo[]> {
  const supabase = await createClient();

  const { data: user } = await supabase.auth.getUser();
  if (!user.user) throw new Error('No autenticado');

  const { data: productos } = await supabase
    .from('productos')
    .select('id, nombre')
    .eq('activo', true)
    .order('nombre');

  const { data: recetas } = await supabase
    .from('recetas')
    .select('producto_id');

  const productosConReceta = new Set(
    (recetas || []).map((r) => r.producto_id)
  );

  return (productos || []).map((p) => ({
    id: p.id,
    nombre: p.nombre,
    tieneReceta: productosConReceta.has(p.id),
    costoEstimado: null, // Se calcula al registrar
  }));
}

// ─── Listar consumos de un período ─────────────────────────────────────────

export async function obtenerConsumosPeriodo(
  viernesPeriodo: string
): Promise<ConsumoResumen> {
  await exigirAdmin();
  const supabase = await createClient();
  await asegurarConsumoEquipo(createAdminClient());

  // Semana operativa completa (viernes a jueves, 7 días) para incluir consumo
  // cargado Lun-Jue, coherente con el dashboard y con obtenerGastosPeriodo.
  const viernes = new Date(viernesPeriodo + 'T12:00:00');
  const finSemana = new Date(viernes);
  finSemana.setDate(viernes.getDate() + 6);

  const { data: consumos, error } = await supabase
    .from('consumo_interno')
    .select(`
      id, fecha, nota, created_at, origen,
      consumo_interno_lineas (
        id, producto_id, cantidad, costo_unitario_calculado,
        productos ( nombre )
      )
    `)
    .gte('fecha', viernesPeriodo)
    .lte('fecha', formatFechaLocal(finSemana))
    .order('fecha', { ascending: false })
    .order('created_at', { ascending: false });

  if (error) throw new Error(`Error al obtener consumos: ${error.message}`);

  let costoTotalPeriodo = 0;
  let unidadesTotales = 0;
  let costoRoyalsCadetes = 0;
  let royalsCadetes = 0;

  const resultado: ConsumoRegistrado[] = (consumos || []).map((c: any) => {
    const lineas = (c.consumo_interno_lineas || []).map((l: any) => ({
      id: l.id,
      producto_id: l.producto_id,
      producto_nombre: l.productos?.nombre || 'Desconocido',
      cantidad: l.cantidad,
      costo_unitario_calculado: l.costo_unitario_calculado,
    }));

    const costoConsumo = lineas.reduce(
      (sum: number, l: any) => sum + l.costo_unitario_calculado * l.cantidad,
      0
    );

    const unidades = lineas.reduce((sum: number, l: any) => sum + l.cantidad, 0);
    if (c.origen === 'cadetes') {
      costoRoyalsCadetes += costoConsumo;
      royalsCadetes += unidades;
    } else {
      costoTotalPeriodo += costoConsumo;
      unidadesTotales += unidades;
    }

    return {
      id: c.id,
      fecha: c.fecha,
      nota: c.nota,
      created_at: c.created_at,
      origen: c.origen === 'cadetes' ? 'cadetes' : 'manual',
      lineas,
      costo_total: costoConsumo,
    };
  });

  return {
    consumos: resultado,
    costoTotalPeriodo,
    unidadesTotales,
    costoRoyalsCadetes,
    royalsCadetes,
  };
}

// ─── Registrar consumo interno (con congelación de costos) ─────────────────
// Lógica idéntica a importarPedidos de Fase 2:
//   1. Bulk load recetas, costos, factores
//   2. Para cada línea: resolver costo vigente en la FECHA del consumo
//   3. Congelar costo unitario y descomposición por ingrediente

export async function registrarConsumo(input: {
  fecha: string;
  nota: string | null;
  lineas: ConsumoLinea[];
}): Promise<{ consumo_id: string; costo_total: number }> {
  await exigirAdmin();

  if (input.lineas.length === 0) {
    throw new Error('Agregá al menos un producto');
  }

  // Núcleo compartido con las Royals de cadetes (src/lib/consumo/registrar-core.ts).
  return crearConsumoCongelado(createAdminClient(), {
    fecha: input.fecha,
    nota: input.nota,
    origen: 'manual',
    lineas: input.lineas,
  });
}

// ─── Eliminar consumo ──────────────────────────────────────────────────────

export async function eliminarConsumo(id: string) {
  await exigirAdmin();
  const supabase = await createClient();

  // Las Royals de cadetes se generan solas desde la semana de Cadetes. Si se
  // borraran acá, la semana de cadetes y el consumo quedarían desalineados.
  const { data: fila } = await supabase.from('consumo_interno').select('origen').eq('id', id).single();
  if (fila?.origen === 'cadetes') {
    return { error: 'Estas Royals se generan desde Cadetes. Corregí los viajes de esa noche ahí y se actualizan solas.' };
  }

  const { error } = await supabase
    .from('consumo_interno')
    .delete()
    .eq('id', id);

  if (error) return { error: error.message };
  return { success: true };
}
