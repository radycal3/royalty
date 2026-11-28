// Club Royalty: tarjeta de sellos por WhatsApp del cliente.
//
// Regla (meta = 7 por defecto):
//   - Cada pedido ENTREGADO (no prueba, subtotal ≥ mínimo) suma un sello.
//   - Con meta − 1 sellos (6), el próximo pedido trae el regalo: el cliente
//     elige una burger de la lista y va en ese pedido a $0.
//   - El pedido con regalo no suma sello: la tarjeta vuelve a 0.
// Se cuenta siempre desde tienda_pedidos: no hay saldos que se desincronicen.
// Si el pedido con regalo se cancela, el regalo vuelve a estar disponible.

import type { SupabaseClient } from '@supabase/supabase-js';
import { cargarConfig } from './datos';
import { normalizarTelefono, telefonoValido } from './calculo';
import type { TiendaConfig } from './tipos';

export type PremioSello = { id: string; nombre: string; imagen_url: string | null };

export type EstadoSellos = {
  activo: boolean;
  meta: number;
  /** sellos ya ganados (pedidos entregados desde el último regalo), 0..meta-1 */
  sellos: number;
  /** pedidos en curso que van a sumar sello cuando lleguen */
  enCamino: number;
  /** el próximo pedido puede llevar el regalo */
  premioDisponible: boolean;
  /** hay un pedido con regalo todavía sin entregar */
  premioEnCurso: boolean;
  /** regalos canjeados en total */
  canjes: number;
  premios: PremioSello[];
};

type FilaPedido = { id: string; estado: string; premio_sello: boolean; subtotal: number | string; created_at: string };

/** Cuenta la tarjeta a partir de los pedidos del cliente (orden cronológico). */
export function contarSellos(pedidos: FilaPedido[], cfg: Pick<TiendaConfig, 'sellos_meta' | 'sellos_minimo'>, excluirId?: string) {
  const meta = cfg.sellos_meta;
  let sellos = 0;
  let canjes = 0;
  let enCamino = 0;
  let premioEnCurso = false;
  for (const p of [...pedidos].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    if (p.id === excluirId || p.estado === 'cancelado') continue;
    if (p.estado === 'entregado') {
      if (p.premio_sello) {
        sellos = 0;
        canjes++;
      } else if (Number(p.subtotal) >= cfg.sellos_minimo) {
        sellos = Math.min(sellos + 1, meta - 1);
      }
    } else if (p.premio_sello) {
      premioEnCurso = true;
    } else if (Number(p.subtotal) >= cfg.sellos_minimo) {
      enCamino++;
    }
  }
  return { meta, sellos, canjes, enCamino, premioEnCurso, premioDisponible: sellos >= meta - 1 && !premioEnCurso };
}

export async function cargarPremios(admin: SupabaseClient, ids: string[]): Promise<PremioSello[]> {
  if (!ids.length) return [];
  const { data } = await admin.from('tienda_productos').select('id, nombre, imagen_url, activo, sin_stock').in('id', ids);
  const porId = new Map((data || []).filter((p: any) => p.activo && !p.sin_stock).map((p: any) => [p.id, p]));
  return ids.map((id) => porId.get(id)).filter(Boolean).map((p: any) => ({ id: p.id, nombre: p.nombre, imagen_url: p.imagen_url }));
}

export async function estadoSellos(
  admin: SupabaseClient,
  telefonoRaw: string,
  opts: { config?: TiendaConfig; excluirPedidoId?: string; prueba?: boolean } = {}
): Promise<EstadoSellos | null> {
  const config = opts.config ?? (await cargarConfig(admin));
  const vacio = { activo: false, meta: config.sellos_meta, sellos: 0, enCamino: 0, premioDisponible: false, premioEnCurso: false, canjes: 0, premios: [] };
  if (!config.sellos_activo) return vacio;
  if (!telefonoValido(telefonoRaw)) return null;
  const tel = normalizarTelefono(telefonoRaw);
  const [{ data }, premios] = await Promise.all([
    admin
      .from('tienda_pedidos')
      .select('id, estado, premio_sello, subtotal, created_at')
      .eq('cliente_telefono', tel)
      .eq('es_prueba', !!opts.prueba) // el día de prueba tiene su propia tarjeta
      .gte('fecha_operativa', config.sellos_desde)
      .order('created_at')
      .limit(500),
    cargarPremios(admin, config.sellos_premios),
  ]);
  const c = contarSellos((data || []) as FilaPedido[], config, opts.excluirPedidoId);
  return { activo: true, ...c, premioDisponible: c.premioDisponible && premios.length > 0, premios };
}
