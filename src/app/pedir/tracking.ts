// Medición de la tienda en el navegador: embudo propio (tienda_eventos) +
// eventos estándar del Pixel de Meta si está cargado. Todo es "best effort":
// si falla, la compra sigue igual.

import { registrarEventos, type EventoTienda } from './eventos';

type Tipo = 'visita' | 'ver_producto' | 'agregar' | 'checkout' | 'compra';
type Extra = { producto_id?: string; pedido_id?: string; valor?: number; nombre?: string };

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
  }
}

let desactivado = false;
let cola: EventoTienda[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;

export function desactivarMedicion() {
  desactivado = true; // modo mostrador: no ensucia las métricas
}

function idAleatorio() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 20);
}

function leer<T>(k: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(k) || 'null') as T | null;
  } catch {
    return null;
  }
}
function guardar(k: string, v: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch {
    /* sin almacenamiento */
  }
}

type Origen = { fuente: string; medio: string; campana: string | null; conjunto?: string | null; anuncio?: string | null };

function detectarOrigen(): Origen {
  const u = new URL(window.location.href);
  const p = u.searchParams;
  if (p.get('utm_source')) {
    return {
      fuente: p.get('utm_source')!,
      medio: p.get('utm_medium') || 'campaña',
      campana: p.get('utm_campaign'),
      conjunto: p.get('utm_term'),
      anuncio: p.get('utm_content'),
    };
  }
  if (p.get('fbclid')) return { fuente: 'facebook/instagram', medio: 'pago o referido', campana: null };
  if (p.get('gclid')) return { fuente: 'google', medio: 'pago', campana: null };
  let host = '';
  try {
    host = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, '') : '';
  } catch {
    host = '';
  }
  if (!host || host === window.location.hostname) return { fuente: 'directo', medio: 'directo', campana: null };
  if (/instagram|ig\.me|l\.instagram/.test(host)) return { fuente: 'instagram', medio: 'redes', campana: null };
  if (/facebook|fb\.|lm\.facebook/.test(host)) return { fuente: 'facebook', medio: 'redes', campana: null };
  if (/whatsapp|wa\.me/.test(host)) return { fuente: 'whatsapp', medio: 'mensaje', campana: null };
  if (/google\./.test(host)) return { fuente: 'google', medio: 'organico', campana: null };
  if (/linktr\.ee|lnk\.bio|msha\.ke|bio\.link/.test(host)) return { fuente: 'link en bio', medio: 'redes', campana: null };
  return { fuente: host, medio: 'referido', campana: null };
}

/** Identifica el clic con el que se llegó (anuncio o link etiquetado). */
function claveClic(): string | null {
  const p = new URL(window.location.href).searchParams;
  const partes = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'fbclid', 'gclid'].map((k) => p.get(k) || '');
  return partes.some(Boolean) ? partes.join('|').slice(0, 400) : null;
}

function dispositivo(): 'celular' | 'computadora' | 'tablet' {
  const ua = navigator.userAgent;
  if (/ipad|tablet/i.test(ua)) return 'tablet';
  if (/mobi|android|iphone/i.test(ua)) return 'celular';
  return 'computadora';
}

function contexto() {
  let visitante = leer<string>('rb_vid');
  if (!visitante) {
    visitante = idAleatorio();
    guardar('rb_vid', visitante);
  }
  // Sesión: se renueva tras 30 min sin actividad o si llega desde otro clic
  // (anuncio o link etiquetado). El origen se fija al inicio.
  const ahora = Date.now();
  let ses = leer<{ id: string; ts: number; origen: Origen; clic?: string | null }>('rb_ses');
  const clic = claveClic();
  if (!ses || ahora - ses.ts > 30 * 60 * 1000 || (clic && clic !== ses.clic)) {
    ses = { id: idAleatorio(), ts: ahora, origen: detectarOrigen(), clic };
  } else {
    ses.ts = ahora;
  }
  guardar('rb_ses', ses);
  return { visitante, sesion: ses.id, origen: ses.origen, nueva: ahora - ses.ts < 5 };
}

async function vaciar() {
  timer = null;
  const lote = cola;
  cola = [];
  if (lote.length) await registrarEventos(lote).catch(() => undefined);
}

let visitaPendiente = false;

/**
 * Registra la visita cuando hay una persona mirando: la página está a la vista
 * 2 segundos o la tocan. Instagram y Facebook a veces abren la página del
 * anuncio por adelantado, y esas cargas no son visitas.
 */
export function medirVisita() {
  if (desactivado || typeof window === 'undefined' || visitaPendiente) return;
  visitaPendiente = true;
  try {
    contexto(); // fija el origen ahora, con la URL de llegada
    let espera: ReturnType<typeof setTimeout> | null = null;
    const gestos = ['pointerdown', 'touchstart', 'keydown'] as const;
    const contar = () => {
      if (espera) clearTimeout(espera);
      document.removeEventListener('visibilitychange', mirar);
      gestos.forEach((g) => window.removeEventListener(g, contar));
      if (visitaPendiente) medir('visita');
    };
    const mirar = () => {
      if (espera) clearTimeout(espera);
      espera = document.visibilityState === 'visible' ? setTimeout(contar, 2000) : null;
    };
    document.addEventListener('visibilitychange', mirar);
    gestos.forEach((g) => window.addEventListener(g, contar, { passive: true }));
    mirar();
  } catch {
    /* nunca romper la tienda por medir */
  }
}

export async function medir(tipo: Tipo, extra: Extra = {}) {
  if (desactivado || typeof window === 'undefined') return;
  // Cualquier acción confirma la visita, y la visita va primero
  if (visitaPendiente) {
    visitaPendiente = false;
    if (tipo !== 'visita') medir('visita');
  }
  try {
    const c = contexto();
    cola.push({
      visitante: c.visitante,
      sesion: c.sesion,
      tipo,
      producto_id: extra.producto_id ?? null,
      pedido_id: extra.pedido_id ?? null,
      valor: extra.valor ?? null,
      fuente: c.origen.fuente,
      medio: c.origen.medio,
      campana: c.origen.campana,
      conjunto: c.origen.conjunto ?? null,
      anuncio: c.origen.anuncio ?? null,
      dispositivo: dispositivo(),
    });

    const fbq = window.fbq;
    if (fbq) {
      if (tipo === 'ver_producto') fbq('track', 'ViewContent', { content_type: 'product', content_ids: [extra.producto_id], content_name: extra.nombre, currency: 'ARS', value: extra.valor });
      if (tipo === 'agregar') fbq('track', 'AddToCart', { content_type: 'product', content_ids: [extra.producto_id], content_name: extra.nombre, currency: 'ARS', value: extra.valor });
      if (tipo === 'checkout') fbq('track', 'InitiateCheckout', { currency: 'ARS', value: extra.valor });
      // eventID = pedido: Meta no cuenta dos veces la misma compra
      if (tipo === 'compra') fbq('track', 'Purchase', { currency: 'ARS', value: extra.valor }, { eventID: extra.pedido_id });
    }

    if (tipo === 'compra') {
      if (timer) clearTimeout(timer);
      await vaciar();
    } else if (!timer) {
      timer = setTimeout(vaciar, 1500);
    }
  } catch {
    /* nunca romper la tienda por medir */
  }
}
