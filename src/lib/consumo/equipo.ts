import type { SupabaseClient } from '@supabase/supabase-js';
import { crearConsumoCongelado } from '@/lib/consumo/registrar-core';
import { fechaOperativa } from '@/lib/tienda/calculo';

// Cena del equipo automática: cada noche que abre el local (Vie/Sáb/Dom) el
// equipo come N unidades del "producto para consumo de empleado"
// (Configuración → Productos de consumo; hoy Royal Doble, 3 por noche).
//
// Se registra como consumo interno 'manual' (va al renglón "Consumo interno"
// del P&L, igual que cuando se cargaba a mano), con costo congelado a la fecha.
// `consumo_equipo_hasta` guarda la última noche ya procesada: así una noche que
// se borra a mano (p. ej. un día que no abrió) no vuelve a aparecer.

const DIAS_ABRE = [5, 6, 0]; // vie, sáb, dom
const DESDE_DEFECTO = '2026-10-11'; // hasta acá se cargó a mano
export const NOTA_EQUIPO = 'Cena del equipo · automático';

function sumarDia(fecha: string, n = 1): string {
  const d = new Date(fecha + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function diaSemana(fecha: string): number {
  return new Date(fecha + 'T12:00:00Z').getUTCDay();
}

async function guardarClave(admin: SupabaseClient, clave: string, valor: string, descripcion: string) {
  const { data } = await admin.from('configuracion').update({ valor }).eq('clave', clave).select('id');
  if (!data?.length) await admin.from('configuracion').insert({ clave, valor, descripcion });
}

/** Crea la cena del equipo de las noches que falten (idempotente; nunca lanza). */
export async function asegurarConsumoEquipo(admin: SupabaseClient): Promise<number> {
  try {
    const { data } = await admin
      .from('configuracion')
      .select('clave, valor')
      .in('clave', ['producto_consumo_empleado', 'consumo_equipo_por_noche', 'consumo_equipo_hasta']);
    const cfg = new Map<string, string>((data || []).map((c: any) => [c.clave, c.valor]));
    const productoId = cfg.get('producto_consumo_empleado');
    const porNoche = cfg.has('consumo_equipo_por_noche') ? parseInt(cfg.get('consumo_equipo_por_noche')!, 10) : 3;
    const hastaActual = cfg.get('consumo_equipo_hasta') ?? null;
    const desde = hastaActual ?? DESDE_DEFECTO;
    const hoy = fechaOperativa();
    if (!productoId || !(porNoche > 0) || desde >= hoy) return 0;

    const noches: string[] = [];
    for (let f = sumarDia(desde); f <= hoy; f = sumarDia(f)) if (DIAS_ABRE.includes(diaSemana(f))) noches.push(f);

    // Reclamar el tramo antes de crear: si dos pantallas cargan a la vez, solo una lo hace.
    if (hastaActual == null) {
      const { error } = await admin
        .from('configuracion')
        .insert({ clave: 'consumo_equipo_hasta', valor: hoy, descripcion: 'Última noche con cena del equipo ya cargada (automático)' });
      if (error) return 0;
    } else {
      const { data: tomado } = await admin
        .from('configuracion')
        .update({ valor: hoy })
        .eq('clave', 'consumo_equipo_hasta')
        .eq('valor', hastaActual)
        .select('id');
      if (!tomado?.length) return 0;
    }
    if (!cfg.has('consumo_equipo_por_noche')) {
      await guardarClave(admin, 'consumo_equipo_por_noche', String(porNoche), 'Unidades que come el equipo cada noche (Vie/Sáb/Dom)');
    }

    let creadas = 0;
    for (const fecha of noches) {
      // Si esa noche ya se cargó la cena a mano, no se duplica
      const { data: ya } = await admin
        .from('consumo_interno')
        .select('id, consumo_interno_lineas!inner(producto_id)')
        .eq('fecha', fecha)
        .eq('origen', 'manual')
        .eq('consumo_interno_lineas.producto_id', productoId)
        .limit(1);
      if (ya?.length) continue;
      await crearConsumoCongelado(admin, {
        fecha,
        nota: NOTA_EQUIPO,
        origen: 'manual',
        lineas: [{ productoId, cantidad: porNoche }],
      });
      creadas++;
    }
    return creadas;
  } catch (e) {
    console.error('asegurarConsumoEquipo', e);
    return 0;
  }
}
