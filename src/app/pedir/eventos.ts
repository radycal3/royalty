'use server';

// Registro anónimo de eventos de la tienda (embudo de conversión). Público:
// valida y acota todo lo que entra; nunca guarda datos personales.

import { createAdminClient } from '@/lib/supabase/admin';

const TIPOS = new Set(['visita', 'ver_producto', 'agregar', 'checkout', 'compra']);
const DISPOSITIVOS = new Set(['celular', 'computadora', 'tablet']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID = /^[a-z0-9]{8,40}$/i;

export type EventoTienda = {
  visitante: string;
  sesion: string;
  tipo: string;
  producto_id?: string | null;
  pedido_id?: string | null;
  valor?: number | null;
  fuente?: string | null;
  medio?: string | null;
  campana?: string | null;
  conjunto?: string | null;
  anuncio?: string | null;
  dispositivo?: string | null;
};

const corto = (s: unknown, n = 60) => (typeof s === 'string' && s.trim() ? s.trim().toLowerCase().slice(0, n) : null);

export async function registrarEventos(eventos: EventoTienda[]): Promise<void> {
  if (!Array.isArray(eventos) || eventos.length === 0) return;
  const filas = eventos
    .slice(0, 20)
    .filter((e) => e && TIPOS.has(e.tipo) && ID.test(e.visitante || '') && ID.test(e.sesion || ''))
    .map((e) => ({
      visitante: e.visitante,
      sesion: e.sesion,
      tipo: e.tipo,
      producto_id: e.producto_id && UUID.test(e.producto_id) ? e.producto_id : null,
      pedido_id: e.pedido_id && UUID.test(e.pedido_id) ? e.pedido_id : null,
      valor: typeof e.valor === 'number' && Number.isFinite(e.valor) && e.valor >= 0 && e.valor < 1e9 ? e.valor : null,
      fuente: corto(e.fuente),
      medio: corto(e.medio),
      campana: corto(e.campana, 100),
      conjunto: corto(e.conjunto, 100),
      anuncio: corto(e.anuncio, 100),
      dispositivo: e.dispositivo && DISPOSITIVOS.has(e.dispositivo) ? e.dispositivo : null,
    }));
  if (filas.length === 0) return;
  try {
    await createAdminClient().from('tienda_eventos').insert(filas);
  } catch {
    /* las métricas nunca rompen la compra */
  }
}
