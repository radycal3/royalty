'use server';

// Acciones públicas de la tienda. El cliente es anónimo: todo se valida y se
// recalcula en el servidor (pedidos-core). El modo mostrador solo se habilita
// si quien llama es un admin con sesión.

import { headers } from 'next/headers';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { crearPedidoTienda, evaluarCupon, type NuevoPedidoInput } from '@/lib/tienda/pedidos-core';
import { cotizarEnvio } from '@/lib/tienda/envio';
import { esTokenPrueba, tipoPrueba, MINUTOS_PRUEBA_RAPIDA } from '@/lib/tienda/datos';
import { limpiarPruebasVencidas } from '@/lib/tienda/limpieza';
import { estadoSellos } from '@/lib/tienda/sellos';

export type ResultadoPedido =
  | { ok: true; id: string; codigo: string; numero: number; total: number; redirigirA?: string }
  | { ok: false; mensaje: string };

async function esAdmin(): Promise<boolean> {
  try {
    const supabase = await createClient();
    const { data } = await supabase.auth.getUser();
    if (!data.user) return false;
    const { data: u } = await supabase.from('usuarios').select('rol, activo').eq('id', data.user.id).single();
    return (u?.rol === 'admin' || u?.rol === 'tomador') && !!u.activo; // carga de pedidos de WhatsApp
  } catch {
    return false;
  }
}

async function origenSitio(): Promise<string> {
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/$/, '');
  const h = await headers();
  const host = h.get('x-forwarded-host') || h.get('host') || 'www.royaltyburgers.club';
  const proto = h.get('x-forwarded-proto') || (host.startsWith('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}

/** Crea una preferencia de Checkout Pro y devuelve el link de pago. */
async function crearPreferenciaMP(pedido: { id: string; codigo: string; numero: number; total: number }): Promise<string | null> {
  const token = process.env.MP_ACCESS_TOKEN;
  if (!token) return null;
  const origen = await origenSitio();
  const volver = `${origen}/seguimiento/${pedido.codigo}`;
  try {
    const res = await fetch('https://api.mercadopago.com/checkout/preferences', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          {
            id: pedido.id,
            title: `Pedido Royalty #${pedido.numero}`,
            quantity: 1,
            unit_price: Math.round(pedido.total * 100) / 100,
            currency_id: 'ARS',
          },
        ],
        external_reference: pedido.id,
        back_urls: { success: volver, failure: volver, pending: volver },
        auto_return: 'approved',
        notification_url: `${origen}/api/mp/webhook`,
        statement_descriptor: 'ROYALTY BURGERS',
      }),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const pref = await res.json();
    const admin = createAdminClient();
    await admin.from('tienda_pedidos').update({ mp_preference_id: pref.id }).eq('id', pedido.id);
    return (pref.init_point as string) || null;
  } catch {
    return null;
  }
}

export async function crearPedido(input: NuevoPedidoInput & { mostrador?: boolean; prueba?: string }): Promise<ResultadoPedido> {
  try {
    const origen = input.mostrador && (await esAdmin()) ? 'mostrador' : 'web';
    const { mostrador: _m, prueba: tokenPrueba, ...datos } = input;
    const admin = createAdminClient();
    // Modo prueba: solo con el token secreto vigente (lo valida el servidor)
    const tipo = await tipoPrueba(admin, tokenPrueba);
    const prueba = tipo != null;
    limpiarPruebasVencidas(admin).catch(() => undefined);
    const r = await crearPedidoTienda(admin, datos, { origen, prueba, expiraMin: tipo === 'rapida' ? MINUTOS_PRUEBA_RAPIDA : undefined });
    if (!r.ok) return r;

    if (datos.medio_pago === 'mercadopago') {
      const link = await crearPreferenciaMP({ id: r.id, codigo: r.codigo, numero: r.numero, total: r.total });
      // Si MP falla, el pedido igual quedó: el cliente puede reintentar el pago
      // desde la página de seguimiento.
      return { ok: true, id: r.id, codigo: r.codigo, numero: r.numero, total: r.total, redirigirA: link ?? undefined };
    }
    return { ok: true, id: r.id, codigo: r.codigo, numero: r.numero, total: r.total };
  } catch {
    return { ok: false, mensaje: 'No pudimos registrar el pedido. Probá de nuevo en un momento.' };
  }
}

export async function validarCupon(
  codigo: string,
  subtotal: number,
  telefono?: string
): Promise<{ ok: true; codigo: string; tipo: 'porcentaje' | 'monto' | 'envio_gratis'; valor: number; minimo: number; descripcion: string | null } | { ok: false; mensaje: string }> {
  try {
    const r = await evaluarCupon(createAdminClient(), String(codigo || '').slice(0, 40), Number(subtotal) || 0, telefono);
    if (!r.ok) return r;
    return { ok: true, ...r.cupon, descripcion: r.descripcion };
  } catch {
    return { ok: false, mensaje: 'No pudimos validar el cupón' };
  }
}

/** Link de pago nuevo para un pedido con MercadoPago todavía impago. */
export async function obtenerLinkPagoMP(codigo: string): Promise<{ ok: true; url: string } | { ok: false; mensaje: string }> {
  if (!/^[A-Z0-9]{10}$/.test(codigo || '')) return { ok: false, mensaje: 'Pedido inválido' };
  const admin = createAdminClient();
  const { data: p } = await admin
    .from('tienda_pedidos')
    .select('id, codigo, numero, total, medio_pago, pagado, estado')
    .eq('codigo', codigo)
    .maybeSingle();
  if (!p || p.medio_pago !== 'mercadopago') return { ok: false, mensaje: 'Este pedido no se paga con MercadoPago' };
  if (p.pagado) return { ok: false, mensaje: 'Este pedido ya está pagado' };
  if (p.estado === 'cancelado') return { ok: false, mensaje: 'Este pedido fue cancelado' };
  const url = await crearPreferenciaMP({ id: p.id, codigo: p.codigo, numero: p.numero, total: Number(p.total) });
  return url ? { ok: true, url } : { ok: false, mensaje: 'MercadoPago no respondió. Probá en un momento.' };
}

// ─── Cotización de envío por ruta ─────────────────────────────────────────
// El checkout la pide cada vez que el cliente ubica su casa. El servidor la
// vuelve a calcular igual al crear el pedido (nunca se confía en el navegador).

export type CotizacionPublica =
  | { ok: true; km: number; minutos: number | null; fuente: string; zonaId: string; tramo: string; costo: number; minimo: number; envioGratisDesde: number | null }
  | { ok: false; mensaje: string; km: number | null };

export async function cotizarEnvioPublico(lat: number, lng: number): Promise<CotizacionPublica> {
  if (![lat, lng].every((x) => typeof x === 'number' && Number.isFinite(x)) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return { ok: false, mensaje: 'Ubicación inválida', km: null };
  }
  try {
    const c = await cotizarEnvio(createAdminClient(), { lat, lng });
    if (!c.ok) return { ok: false, mensaje: c.mensaje, km: c.km };
    return {
      ok: true,
      km: c.km,
      minutos: c.minutos,
      fuente: c.fuente,
      zonaId: c.zona.id,
      tramo: c.zona.nombre,
      costo: c.zona.costo,
      minimo: c.zona.minimo,
      envioGratisDesde: c.zona.envio_gratis_desde,
    };
  } catch {
    return { ok: false, mensaje: 'No pudimos calcular el envío. Probá de nuevo.', km: null };
  }
}

// ─── Club Royalty (sellos) ────────────────────────────────────────────────
// Devuelve solo el conteo de la tarjeta de ese WhatsApp (sin datos personales).

export type SellosPublicos = {
  activo: boolean;
  meta: number;
  sellos: number;
  enCamino: number;
  premioDisponible: boolean;
  premioEnCurso: boolean;
  premios: { id: string; nombre: string; imagen_url: string | null }[];
};

export async function consultarSellos(telefono: string, tokenPrueba?: string | null): Promise<SellosPublicos | null> {
  try {
    const admin = createAdminClient();
    const prueba = await esTokenPrueba(admin, tokenPrueba ?? undefined);
    const s = await estadoSellos(admin, String(telefono || '').slice(0, 30), { prueba });
    if (!s) return null;
    const { canjes: _c, ...publico } = s;
    return publico;
  } catch {
    return null;
  }
}
