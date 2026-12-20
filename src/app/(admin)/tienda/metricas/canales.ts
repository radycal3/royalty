'use server';

// Ventas por canal. Parte de los pedidos reales del período (estado y total de
// hoy: un cancelado no suma) y le asigna a cada uno el último link con el que
// llegó ese cliente en los 7 días previos. Si pidió desde otro navegador, se lo
// reconoce por el teléfono de sus compras anteriores o posteriores.

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { CANALES, MEDIDO_DESDE, clasificarCanal, type CanalKey } from '@/lib/tienda/canales';

const VENTANA_DIAS = 7;
const DIA = 86400_000;
// Un navegador con más teléfonos que esto es compartido (o de pruebas): no
// sirve para reconocer a una persona.
const MAX_TELEFONOS = 2;

export type FilaCanal = {
  key: string;
  nombre: string;
  detalle: string | null;
  personas: number;
  agregaron: number;
  pedidos: number;
  cancelados: number;
  ventas: number;
  nuevos: number;
  gastoArs: number | null;
  gastoUsd: number | null;
  pedidosConGasto: number; // pedidos de las semanas con gasto importado
  costoArs: number | null;
  costoUsd: number | null;
};
export type PedidoCanal = {
  id: string;
  numero: number;
  cliente: string;
  fecha: string;
  total: number;
  estado: string;
  nuevo: boolean;
  porTelefono: boolean;
  canal: CanalKey;
  anuncio: string | null;
};
export type ResumenCanales = { canales: (FilaCanal & { key: CanalKey; anuncios: FilaCanal[] })[]; total: { pedidos: number; cancelados: number; ventas: number }; pedidos: PedidoCanal[] };

/** Meta a veces manda los nombres codificados dos veces ("venta+directa+%2f"). */
function nombre(v: unknown): string {
  let s = String(v || '');
  if (!s.includes(' ')) s = s.replace(/\+/g, ' ');
  try {
    if (/%[0-9a-f]{2}/i.test(s)) s = decodeURIComponent(s);
  } catch {
    /* un % suelto en el nombre: queda como vino */
  }
  return s.trim().toLowerCase().slice(0, 100);
}
function sumarDias(f: string, n: number) {
  const d = new Date(f + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const viernesDe = (f: string) => sumarDias(f, -((new Date(f + 'T12:00:00Z').getUTCDay() + 2) % 7));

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
async function enLotes(ids: string[], armar: (lote: string[], a: number, b: number) => PromiseLike<{ data: any[] | null; error: { message: string } | null }>) {
  const out: any[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const lote = ids.slice(i, i + 100);
    out.push(...(await paginar((a, b) => armar(lote, a, b))));
  }
  return out;
}

export async function obtenerCanales(desde: string, hasta: string): Promise<ResumenCanales> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde) || !/^\d{4}-\d{2}-\d{2}$/.test(hasta) || desde > hasta) throw new Error('Rango inválido');

  const admin = createAdminClient();
  const ventanaMs = VENTANA_DIAS * DIA;
  const inicio = new Date(`${desde}T06:00:00-03:00`).getTime();
  const fin = new Date(`${sumarDias(hasta, 1)}T06:00:00-03:00`).getTime();

  const [pedidos, eventos, compras, gastos] = await Promise.all([
    paginar((a, b) =>
      admin
        .from('tienda_pedidos')
        .select('id, numero, cliente_nombre, cliente_telefono, fecha_operativa, total, estado, created_at')
        .gte('fecha_operativa', desde)
        .lte('fecha_operativa', hasta)
        .eq('es_prueba', false)
        .order('numero')
        .range(a, b)
    ),
    paginar((a, b) =>
      admin
        .from('tienda_eventos')
        .select('visitante, sesion, tipo, fuente, medio, campana, conjunto, anuncio, created_at')
        .gte('created_at', new Date(inicio - ventanaMs).toISOString())
        .lt('created_at', new Date(fin).toISOString())
        .order('id')
        .range(a, b)
    ),
    paginar((a, b) => admin.from('tienda_eventos').select('visitante, pedido_id').eq('tipo', 'compra').not('pedido_id', 'is', null).order('id').range(a, b)),
    // Solo semanas cuyas noches (vie a dom) entran completas en el período
    paginar((a, b) =>
      admin
        .from('meta_ads_detalle')
        .select('periodo_desde, destino, nombre_conjunto, nombre_anuncio, gasto_ars, gasto_usd')
        .in('destino', ['web', 'whatsapp'])
        .gte('periodo_desde', desde > MEDIDO_DESDE ? desde : MEDIDO_DESDE)
        .lte('periodo_desde', sumarDias(hasta, -2))
        .order('id')
        .range(a, b)
    ),
  ]);

  // ── Toques: cada llegada por un link, por visitante
  type Toque = { ts: number; canal: CanalKey; campana: string; conjunto: string; anuncio: string };
  type Grupo = { canal: CanalKey; anuncio: string; vis: Set<string>; agr: Set<string> };
  const toques = new Map<string, Toque[]>();
  const ultimaSesion = new Map<string, string>();
  const claveAnuncio = (t: Toque | null) => (t?.canal === 'meta-web' ? JSON.stringify([t.campana, t.conjunto, t.anuncio]) : '');
  // Último toque vigente; uno sin etiqueta no le saca la venta a uno identificado
  const elegir = (lista: Toque[], ts: number): Toque | null => {
    let mejor: Toque | null = null;
    for (const t of lista) {
      if (t.ts > ts || ts - t.ts > ventanaMs) continue;
      const a = CANALES[t.canal].etiquetado;
      const b = mejor ? CANALES[mejor.canal].etiquetado : false;
      if (!mejor || (a && !b) || (a === b && t.ts >= mejor.ts)) mejor = t;
    }
    return mejor;
  };

  const grupos = new Map<string, Grupo>();
  const grupo = (canal: CanalKey, anuncio: string) => {
    const k = `${canal}|${anuncio}`;
    let g = grupos.get(k);
    if (!g) grupos.set(k, (g = { canal, anuncio, vis: new Set(), agr: new Set() }));
    return g;
  };

  for (const e of eventos) {
    const ts = new Date(e.created_at).getTime();
    if (ultimaSesion.get(e.visitante) !== e.sesion) {
      ultimaSesion.set(e.visitante, e.sesion);
      const canal = clasificarCanal(e);
      if (canal !== 'directo') {
        const lista = toques.get(e.visitante) ?? [];
        lista.push({ ts, canal, campana: nombre(e.campana), conjunto: nombre(e.conjunto), anuncio: nombre(e.anuncio) });
        toques.set(e.visitante, lista);
      }
    }
    if (ts < inicio) continue;
    const t = elegir(toques.get(e.visitante) ?? [], ts);
    const g = grupo(t?.canal ?? 'directo', claveAnuncio(t));
    g.vis.add(e.visitante);
    if (e.tipo === 'agregar') g.agr.add(e.visitante);
  }

  // ── Quién es quién: navegadores ↔ teléfonos, por las compras hechas
  const visitanteDe = new Map<string, string>(compras.map((c) => [c.pedido_id, c.visitante]));
  const telefonos = Array.from(new Set(pedidos.map((p) => p.cliente_telefono as string).filter(Boolean)));
  const telDe = new Map<string, string>(
    (await enLotes(Array.from(visitanteDe.keys()), (lote, a, b) => admin.from('tienda_pedidos').select('id, cliente_telefono').in('id', lote).order('id').range(a, b))).map((p) => [p.id, p.cliente_telefono])
  );
  const telsDeVisitante = new Map<string, Set<string>>();
  for (const [pedido, vis] of visitanteDe) {
    const tel = telDe.get(pedido);
    if (tel) telsDeVisitante.set(vis, (telsDeVisitante.get(vis) ?? new Set()).add(tel));
  }
  const visitantesDeTel = new Map<string, string[]>();
  for (const [vis, tels] of telsDeVisitante) {
    if (tels.size > MAX_TELEFONOS) continue;
    for (const t of tels) visitantesDeTel.set(t, [...(visitantesDeTel.get(t) ?? []), vis]);
  }

  // ── Cliente nuevo: sin pedidos válidos antes, ni en la tienda ni en Pedix
  const [antesTienda, antesPedix] = await Promise.all([
    enLotes(telefonos, (lote, a, b) =>
      admin.from('tienda_pedidos').select('cliente_telefono, created_at').in('cliente_telefono', lote).neq('estado', 'cancelado').eq('es_prueba', false).order('id').range(a, b)
    ),
    enLotes(
      telefonos.map((t) => t.replace(/^549/, '')),
      (lote, a, b) => admin.from('pedidos').select('cliente_celular, fecha').in('cliente_celular', lote).lt('fecha', hasta).order('id').range(a, b)
    ),
  ]);
  const primeraTienda = new Map<string, number>();
  for (const r of antesTienda) {
    const ts = new Date(r.created_at).getTime();
    primeraTienda.set(r.cliente_telefono, Math.min(primeraTienda.get(r.cliente_telefono) ?? Infinity, ts));
  }
  const primeraPedix = new Map<string, string>();
  for (const r of antesPedix) {
    const k = '549' + r.cliente_celular;
    const f = String(r.fecha).slice(0, 10);
    if (!primeraPedix.has(k) || f < primeraPedix.get(k)!) primeraPedix.set(k, f);
  }

  // ── Cada pedido a su canal
  type Venta = PedidoCanal & { clave: string; semana: string };
  const ventas: Venta[] = pedidos.map((p) => {
    const ts = new Date(p.created_at).getTime();
    const propio = visitanteDe.get(p.id);
    // La compra se registra segundos después de crear el pedido
    const delPropio = propio ? elegir(toques.get(propio) ?? [], ts + 60_000) : null;
    const deOtros = elegir((visitantesDeTel.get(p.cliente_telefono) ?? []).filter((v) => v !== propio).flatMap((v) => toques.get(v) ?? []), ts);
    const t = elegir([delPropio, deOtros].filter((x): x is Toque => !!x), ts + 60_000);
    const canal: CanalKey = t?.canal ?? (propio ? 'directo' : 'mano');
    return {
      id: p.id,
      numero: p.numero,
      cliente: p.cliente_nombre,
      fecha: p.fecha_operativa,
      total: Number(p.total),
      estado: p.estado,
      nuevo: !((primeraTienda.get(p.cliente_telefono) ?? Infinity) < ts) && !((primeraPedix.get(p.cliente_telefono) ?? '9999') < p.fecha_operativa),
      porTelefono: !!t && t === deOtros,
      canal,
      anuncio: canal === 'meta-web' ? t!.anuncio || null : null,
      clave: claveAnuncio(t),
      semana: viernesDe(p.fecha_operativa),
    };
  });
  for (const v of ventas) grupo(v.canal, v.clave);

  // ── Filas. El costo compara el gasto importado solo con los pedidos de esas
  // mismas semanas, para que la semana sin importar no lo haga parecer más bajo.
  const armar = (key: string, titulo: string, detalle: string | null, gs: Grupo[], vs: Venta[], gasto: any[]): FilaCanal => {
    const validos = vs.filter((v) => v.estado !== 'cancelado');
    const semanas = new Set(gasto.map((g) => g.periodo_desde));
    const conGasto = validos.filter((v) => semanas.has(v.semana)).length;
    const ars = gasto.reduce((a, g) => a + Number(g.gasto_ars || 0), 0);
    const usd = gasto.reduce((a, g) => a + Number(g.gasto_usd || 0), 0);
    return {
      key,
      nombre: titulo,
      detalle,
      personas: new Set(gs.flatMap((g) => Array.from(g.vis))).size,
      agregaron: new Set(gs.flatMap((g) => Array.from(g.agr))).size,
      pedidos: validos.length,
      cancelados: vs.length - validos.length,
      ventas: validos.reduce((a, v) => a + v.total, 0),
      nuevos: validos.filter((v) => v.nuevo).length,
      gastoArs: gasto.length ? ars : null,
      gastoUsd: gasto.length ? usd : null,
      pedidosConGasto: conGasto,
      costoArs: gasto.length && conGasto ? ars / conGasto : null,
      costoUsd: gasto.length && conGasto ? usd / conGasto : null,
    };
  };
  const gastoDe = (canal: CanalKey) => (canal === 'meta-web' ? gastos.filter((g) => g.destino === 'web') : canal === 'wa-anuncio' ? gastos.filter((g) => g.destino === 'whatsapp') : []);

  const canales = (Object.keys(CANALES) as CanalKey[])
    .map((canal) => {
      const gs = Array.from(grupos.values()).filter((g) => g.canal === canal);
      const vs = ventas.filter((v) => v.canal === canal);
      const gasto = gastoDe(canal);
      const anuncios =
        canal === 'meta-web'
          ? gs
              .map((g) => {
                const [camp, conj, anun] = JSON.parse(g.anuncio) as string[];
                return armar(
                  g.anuncio,
                  anun || 'sin nombre',
                  [camp, conj].filter(Boolean).join(' · ') || null,
                  [g],
                  vs.filter((v) => v.clave === g.anuncio),
                  gasto.filter((d) => nombre(d.nombre_conjunto) === conj && nombre(d.nombre_anuncio) === anun)
                );
              })
              .sort((a, b) => b.ventas - a.ventas || b.personas - a.personas)
          : [];
      return { ...armar(canal, CANALES[canal].nombre, null, gs, vs, gasto), key: canal, anuncios };
    })
    .filter((c) => c.personas > 0 || c.pedidos > 0 || c.cancelados > 0 || c.gastoArs != null);

  const validos = ventas.filter((v) => v.estado !== 'cancelado');
  return {
    canales,
    total: { pedidos: validos.length, cancelados: ventas.length - validos.length, ventas: validos.reduce((a, v) => a + v.total, 0) },
    pedidos: ventas
      .sort((a, b) => b.numero - a.numero)
      .map(({ clave: _c, semana: _s, ...p }) => p),
  };
}
