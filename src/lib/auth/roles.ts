// Control de acceso por rol para server actions (servidor).
//   admin    → todo
//   tomador  → centro de pedidos, cadetes en vivo/rendición y caja
//   empleado → panel de empleado (/panel)
import { createClient } from '@/lib/supabase/server';

export type Rol = 'admin' | 'tomador' | 'empleado';

export async function exigirRol(permitidos: Rol[]): Promise<{ id: string; rol: Rol }> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol, activo').eq('id', auth.user.id).single();
  if (!yo?.activo || !permitidos.includes(yo.rol as Rol)) throw new Error('No autorizado');
  return { id: auth.user.id, rol: yo.rol as Rol };
}

/** Rutas que puede abrir el tomador de pedidos (además de las públicas). */
export const RUTAS_TOMADOR = ['/tienda/pedidos', '/tienda/cadetes', '/tienda/caja'];
