'use server';

// Ventas reales por anuncio de Meta. La visita llega etiquetada desde el
// anuncio (utm_medium=paid + campaña / conjunto / anuncio). Todo lo que ese
// visitante hace en los 7 días siguientes se le atribuye al último anuncio que
// tocó, aunque vuelva entrando directo. La venta se toma del pedido real
// (estado y total de hoy), no del evento: un cancelado no cuenta.

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';

const VENTANA_DIAS = 7;
const PAGO = /^(paid|paid_social|paidsocial|cpc|ads|anuncio|pago)$/;
const SIN_ETIQUETA = 'pago o referido'; // clic desde Facebook/Instagram sin utm

export type FilaAnuncio = {
  campana: string;
  conjunto: string;
  anuncio: string;
  visitantes: number;
  agregaron: number;
  compraron: number; // de los que agregaron, cuántos tienen al menos un pedido válido
  pedidos: number;
  ventas: number;
  gasto: number | null;
  sinEtiqueta: boolean;
};
export type PedidoAnuncio = {
  id: string;
  numero: number;
  cliente: string;
  fecha: string;
  total: number;
  estado: string;
  origen: string;
};
export type ResumenAnuncios = { filas: FilaAnuncio[]; pedidos: PedidoAnuncio[]; ventanaDias: number };

/** Meta a veces manda los nombres codificados dos veces ("venta+directa+%2f"). */
function nombre(v: unknown): string {
  let s = String(v || '');
  if (!s.includes(' ')) s = s.replace(/\+/g, ' ');
  try {
    if (/%[0-9a-f]{2}/i.test(s)) s = decodeURIComponent(s);
  } catch {
    /* un % suelto en el nombre: queda como vino */
  }
  return s.trim().toLowerCase();
}

async function paginar(armar: (a: number, b: number) => PromiseLike<{ data: any[] | null; error: { message: string } | null }>): Promise<any[]> {
  const out: any[] = [];
  for (let i = 0; i < 200; i++) {
    const { data, error } = await armar(i * 1000, i * 1000 + 999);
    if (error) throw new Error(error.message);
    out.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

export async function obtenerAnuncios(desde: string, hasta: string): Promise<ResumenAnuncios> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta) || desde > hasta) throw new Error('Rango inválido');

  const admin = createAdminClient();
  const ventanaMs = VENTANA_DIAS * 86400_000;
  const inicio = new Date(`${desde}T06:00:00-03:00`).getTime();
  const fin = new Date(`${hasta}T06:00:00-03:00`).getTime() + 86400_000;

  const [eventos, gastos] = await Promise.all([
    paginar((a, b) =>
      admin
        .from('tienda_eventos')
        .select('visitante, tipo, pedido_id, medio, campana, conjunto, anuncio, created_at')
        .gte('created_at', new Date(inicio - ventanaMs).toISOString())
        .lt('created_at', new Date(fin).toISOString())
        .order('id')
        .range(a, b)
    ),
    paginar((a, b) =>
      admin
        .from('meta_ads_detalle')
        .select('nombre_campana, nombre_conjunto, nombre_anuncio, gasto_ars')
        .gte('periodo_desde', desde)
        .lte('periodo_desde', hasta)
        .order('id')
        .range(a, b)
    ),
  ]);

  type Grupo = { campana: string; conjunto: string; anuncio: string; sinEtiqueta: boolean; vis: Set<string>; agr: Set<string>; compras: { pedido: string; visitante: string }[] };
  const grupos = new Map<string, Grupo>();
  const toque = new Map<string, { clave: string; ts: number }>();
  for (const e of eventos) {
    const ts = new Date(e.created_at).getTime();
    const medio = String(e.medio || '');
    const sinEtiqueta = medio === SIN_ETIQUETA;
    if (PAGO.test(medio) || sinEtiqueta) {
      const clave = sinEtiqueta ? SIN_ETIQUETA : JSON.stringify([nombre(e.campana), nombre(e.conjunto), nombre(e.anuncio)]);
      const previo = toque.get(e.visitante);
      // Un clic sin etiqueta no le saca la venta a un anuncio identificado
      const previoVigente = previo && ts - previo.ts <= ventanaMs && previo.clave !== SIN_ETIQUETA;
      // Solo la llegada es un toque: los demás eventos no estiran la ventana
      if ((e.tipo === 'visita' || !previo) && !(sinEtiqueta && previoVigente)) toque.set(e.visitante, { clave, ts });
      if (!grupos.has(clave))
        grupos.set(clave, {
          campana: sinEtiqueta ? '' : nombre(e.campana),
          conjunto: sinEtiqueta ? '' : nombre(e.conjunto),
          anuncio: sinEtiqueta ? '' : nombre(e.anuncio),
          sinEtiqueta,
          vis: new Set(),
          agr: new Set(),
          compras: [],
        });
    }
    const t = toque.get(e.visitante);
    if (!t || ts - t.ts > ventanaMs || ts < inicio) continue;
    const g = grupos.get(t.clave)!;
    g.vis.add(e.visitante);
    if (e.tipo === 'agregar') g.agr.add(e.visitante);
    if (e.tipo === 'compra' && e.pedido_id) g.compras.push({ pedido: e.pedido_id, visitante: e.visitante });
  }

  // Pedidos reales
  const ids = Array.from(new Set(Array.from(grupos.values()).flatMap((g) => g.compras.map((c) => c.pedido))));
  const porId = new Map<string, any>();
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await admin
      .from('tienda_pedidos')
      .select('id, numero, cliente_nombre, fecha_operativa, total, estado')
      .in('id', ids.slice(i, i + 150))
      .eq('es_prueba', false);
    if (error) throw new Error(error.message);
    for (const p of data || []) porId.set(p.id, p);
  }

  const n = (s: unknown) => String(s || '').trim().toLowerCase().slice(0, 100);
  const pedidos: PedidoAnuncio[] = [];
  const vistos = new Set<string>();
  const filas: FilaAnuncio[] = [];
  for (const g of grupos.values()) {
    if (!g.vis.size) continue;
    const compradores = new Set<string>();
    let cant = 0;
    let ventas = 0;
    for (const c of g.compras) {
      const p = porId.get(c.pedido);
      if (!p || vistos.has(p.id)) continue;
      vistos.add(p.id);
      pedidos.push({
        id: p.id,
        numero: p.numero,
        cliente: p.cliente_nombre,
        fecha: p.fecha_operativa,
        total: Number(p.total),
        estado: p.estado,
        origen: g.sinEtiqueta ? 'Sin etiqueta' : [g.campana, g.conjunto, g.anuncio].filter(Boolean).join(' · ') || 'Anuncio',
      });
      if (p.estado === 'cancelado') continue;
      cant++;
      ventas += Number(p.total);
      if (g.agr.has(c.visitante)) compradores.add(c.visitante);
    }
    // Gasto importado en Gastos → Meta Ads. Si el archivo no trae la campaña,
    // se cruza por conjunto + anuncio.
    const suyos = g.sinEtiqueta
      ? []
      : gastos.filter((d) => n(d.nombre_conjunto) === n(g.conjunto) && n(d.nombre_anuncio) === n(g.anuncio) && (!d.nombre_campana || n(d.nombre_campana) === n(g.campana)));
    filas.push({
      campana: g.campana,
      conjunto: g.conjunto,
      anuncio: g.anuncio,
      visitantes: g.vis.size,
      agregaron: g.agr.size,
      compraron: compradores.size,
      pedidos: cant,
      ventas,
      gasto: suyos.length ? suyos.reduce((a, d) => a + Number(d.gasto_ars || 0), 0) : null,
      sinEtiqueta: g.sinEtiqueta,
    });
  }
  filas.sort((a, b) => Number(a.sinEtiqueta) - Number(b.sinEtiqueta) || b.ventas - a.ventas || b.visitantes - a.visitantes);
  pedidos.sort((a, b) => b.numero - a.numero);
  return { filas, pedidos, ventanaDias: VENTANA_DIAS };
}
