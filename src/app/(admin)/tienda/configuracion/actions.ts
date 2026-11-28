'use server';

// Configuración general de la tienda online (fila única tienda_config).

import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import type { CampoCheckout, DiaSemana, Horarios, TiendaConfig } from '@/lib/tienda/tipos';
import type { ConfigTiendaAdmin } from './tipos';

async function exigirAdmin(): Promise<string> {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error('No autenticado');
  const { data: yo } = await supabase.from('usuarios').select('rol').eq('id', auth.user.id).single();
  if (yo?.rol !== 'admin') throw new Error('No autorizado');
  return auth.user.id;
}

export async function obtenerConfigTienda(): Promise<ConfigTiendaAdmin> {
  await exigirAdmin();
  const { data, error } = await createAdminClient().from('tienda_config').select('*').eq('id', 1).single();
  if (error || !data) throw new Error('Falta la configuración de la tienda (¿se aplicó la migración 043?)');
  return {
    config: {
      ...data,
      lat: Number(data.lat),
      lng: Number(data.lng),
      minimo_compra: Number(data.minimo_compra || 0),
      demora_min: Number(data.demora_min || 0),
      mostrar_stock_desde: data.mostrar_stock_desde == null ? 5 : Number(data.mostrar_stock_desde),
      campos_checkout: Array.isArray(data.campos_checkout) ? data.campos_checkout : [],
      horarios_delivery: data.horarios_delivery ?? null,
      horarios_retiro: data.horarios_retiro ?? null,
      pausa_hasta: data.pausa_hasta ?? null,
      pausa_motivo: data.pausa_motivo ?? null,
      seo_titulo: data.seo_titulo ?? null,
      seo_descripcion: data.seo_descripcion ?? null,
      og_imagen: data.og_imagen ?? null,
    } as TiendaConfig,
    mpCredenciales: !!process.env.MP_ACCESS_TOKEN,
  };
}

export async function cambiarEstadoManual(estado: TiendaConfig['estado_manual']): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  if (!['auto', 'abierta', 'cerrada'].includes(estado)) return { ok: false, mensaje: 'Estado inválido' };
  const { error } = await createAdminClient()
    .from('tienda_config')
    .update({ estado_manual: estado, updated_at: new Date().toISOString() })
    .eq('id', 1);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}

/** Pausa temporal de pedidos (minutos) o null para reanudar. */
export async function pausarPedidos(minutos: number | null, motivo?: string): Promise<{ ok: true; hasta: string | null } | { ok: false; mensaje: string }> {
  await exigirAdmin();
  let hasta: string | null = null;
  if (minutos != null) {
    const m = Math.round(Number(minutos));
    if (!Number.isFinite(m) || m < 5 || m > 24 * 60) return { ok: false, mensaje: 'La pausa tiene que ser de 5 minutos a 24 horas' };
    hasta = new Date(Date.now() + m * 60000).toISOString();
  }
  const { error } = await createAdminClient()
    .from('tienda_config')
    .update({ pausa_hasta: hasta, pausa_motivo: hasta ? String(motivo || '').trim().slice(0, 120) || null : null, updated_at: new Date().toISOString() })
    .eq('id', 1);
  return error ? { ok: false, mensaje: error.message } : { ok: true, hasta };
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function limpiarHorario(h: Horarios | null | undefined, nombre: string): { ok: true; h: Horarios | null } | { ok: false; mensaje: string } {
  if (!h) return { ok: true, h: null };
  const dias = Array.from(new Set((h.dias || []).map(Number))).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) as DiaSemana[];
  const turnos = (h.turnos || []).filter((x) => x.desde || x.hasta);
  for (const x of turnos) {
    if (!HHMM.test(x.desde) || !HHMM.test(x.hasta)) return { ok: false, mensaje: `Revisá el horario de ${nombre}: formato HH:MM` };
    if (x.desde === x.hasta) return { ok: false, mensaje: `En ${nombre}, un turno no puede empezar y terminar a la misma hora` };
  }
  if (!dias.length || !turnos.length) return { ok: false, mensaje: `El horario de ${nombre} necesita al menos un día y un turno (o desactivalo para usar el general)` };
  return { ok: true, h: { dias: dias.sort(), turnos } };
}

function limpiarCampos(campos: CampoCheckout[] | null | undefined): { ok: true; campos: CampoCheckout[] } | { ok: false; mensaje: string } {
  const out: CampoCheckout[] = [];
  const ids = new Set<string>();
  for (const c of (campos || []).slice(0, 10)) {
    const etiqueta = String(c.etiqueta || '').trim().slice(0, 60);
    if (!etiqueta) return { ok: false, mensaje: 'Cada campo personalizado necesita un nombre' };
    if (!['texto', 'numero', 'opciones'].includes(c.tipo)) return { ok: false, mensaje: `Tipo inválido en «${etiqueta}»` };
    const opciones = c.tipo === 'opciones' ? Array.from(new Set((c.opciones || []).map((o) => String(o).trim().slice(0, 60)).filter(Boolean))).slice(0, 20) : undefined;
    if (c.tipo === 'opciones' && (!opciones || opciones.length < 2)) return { ok: false, mensaje: `«${etiqueta}» necesita al menos 2 opciones` };
    let id = String(c.id || '').replace(/[^a-z0-9_-]/gi, '').slice(0, 30) || `campo_${out.length + 1}`;
    while (ids.has(id)) id = `${id}_${out.length}`;
    ids.add(id);
    const solo = (c.solo_entregas || []).filter((e) => e === 'delivery' || e === 'retiro');
    out.push({ id, etiqueta, tipo: c.tipo, ...(opciones ? { opciones } : {}), obligatorio: !!c.obligatorio, solo_entregas: solo.length === 1 ? solo : null });
  }
  return { ok: true, campos: out };
}
const t = (v: unknown, max: number) => {
  const s = String(v ?? '').trim().slice(0, max);
  return s || null;
};

export async function guardarConfigTienda(c: TiendaConfig): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  await exigirAdmin();

  const dias = Array.from(new Set((c.horarios?.dias || []).map(Number))).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6) as DiaSemana[];
  const turnos = (c.horarios?.turnos || []).filter((x) => x.desde || x.hasta);
  for (const x of turnos) {
    if (!HHMM.test(x.desde) || !HHMM.test(x.hasta)) return { ok: false, mensaje: 'Revisá los horarios: usá el formato HH:MM' };
    if (x.desde === x.hasta) return { ok: false, mensaje: 'Un turno no puede empezar y terminar a la misma hora' };
  }
  if (c.estado_manual === 'auto' && (dias.length === 0 || turnos.length === 0)) {
    return { ok: false, mensaje: 'En modo automático necesitás al menos un día y un turno' };
  }

  const whatsapp = String(c.whatsapp || '').replace(/\D/g, '');
  if (whatsapp.length < 10) return { ok: false, mensaje: 'Revisá el WhatsApp del local (con código de país, ej. 5493415551234)' };
  if (!Number.isFinite(Number(c.lat)) || !Number.isFinite(Number(c.lng))) return { ok: false, mensaje: 'Marcá la ubicación del local en el mapa' };
  const minimo = Number(c.minimo_compra);
  if (!Number.isFinite(minimo) || minimo < 0) return { ok: false, mensaje: 'Revisá el pedido mínimo' };
  const demora = Math.round(Number(c.demora_min));
  if (!Number.isFinite(demora) || demora < 5 || demora > 240) return { ok: false, mensaje: 'La demora estimada tiene que estar entre 5 y 240 minutos' };
  if (!c.retiro_habilitado && !c.delivery_habilitado) return { ok: false, mensaje: 'Dejá habilitado al menos retiro o delivery' };
  if (!c.pago_efectivo && !c.pago_transferencia && !c.pago_mercadopago) return { ok: false, mensaje: 'Dejá al menos un medio de pago activo' };
  if (c.pago_transferencia && !t(c.transferencia_alias, 60) && !t(c.transferencia_cbu, 30)) {
    return { ok: false, mensaje: 'Para aceptar transferencias cargá el alias o el CBU/CVU' };
  }
  if (c.anuncio_activo && !t(c.anuncio_titulo, 80) && !t(c.anuncio_texto, 400)) return { ok: false, mensaje: 'El anuncio está activo pero vacío' };
  const pixel = t(c.facebook_pixel, 30);
  if (pixel && !/^\d{6,20}$/.test(pixel)) return { ok: false, mensaje: 'El Pixel de Facebook es solo el número de ID' };
  const cbu = t(c.transferencia_cbu, 30)?.replace(/\D/g, '') || null;
  if (cbu && cbu.length !== 22) return { ok: false, mensaje: 'El CBU/CVU tiene 22 números' };
  const hDel = limpiarHorario(c.horarios_delivery, 'delivery');
  if (!hDel.ok) return hDel;
  const hRet = limpiarHorario(c.horarios_retiro, 'retiro');
  if (!hRet.ok) return hRet;
  const campos = limpiarCampos(c.campos_checkout);
  if (!campos.ok) return campos;
  const umbral = Math.round(Number(c.mostrar_stock_desde ?? 5));
  if (!Number.isFinite(umbral) || umbral < 0 || umbral > 1000) return { ok: false, mensaje: 'Revisá desde cuántas unidades se avisa «Quedan N»' };

  const fila = {
    nombre: t(c.nombre, 60) || 'Royalty Burgers',
    estado_manual: ['auto', 'abierta', 'cerrada'].includes(c.estado_manual) ? c.estado_manual : 'auto',
    horarios: { dias: dias.sort(), turnos },
    aceptar_fuera_horario: !!c.aceptar_fuera_horario,
    mensaje_cerrado: t(c.mensaje_cerrado, 300) || 'Ahora estamos cerrados.',
    whatsapp,
    instagram: t(c.instagram, 200),
    direccion: t(c.direccion, 200) || '',
    lat: Number(c.lat),
    lng: Number(c.lng),
    minimo_compra: minimo,
    retiro_habilitado: !!c.retiro_habilitado,
    delivery_habilitado: !!c.delivery_habilitado,
    demora_min: demora,
    anuncio_activo: !!c.anuncio_activo,
    anuncio_titulo: t(c.anuncio_titulo, 80),
    anuncio_texto: t(c.anuncio_texto, 400),
    pago_efectivo: !!c.pago_efectivo,
    pago_transferencia: !!c.pago_transferencia,
    pago_mercadopago: !!c.pago_mercadopago,
    requiere_confirmacion: c.requiere_confirmacion !== false,
    transferencia_alias: t(c.transferencia_alias, 60),
    transferencia_cbu: cbu,
    transferencia_titular: t(c.transferencia_titular, 80),
    facebook_pixel: pixel,
    horarios_delivery: hDel.h,
    horarios_retiro: hRet.h,
    campos_checkout: campos.campos,
    mostrar_stock_desde: umbral,
    seo_titulo: t(c.seo_titulo, 70),
    seo_descripcion: t(c.seo_descripcion, 200),
    og_imagen: t(c.og_imagen, 1000),
    updated_at: new Date().toISOString(),
  };
  const { error } = await createAdminClient().from('tienda_config').update(fila).eq('id', 1);
  return error ? { ok: false, mensaje: error.message } : { ok: true };
}
