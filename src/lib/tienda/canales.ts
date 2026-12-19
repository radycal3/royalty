// Canales de venta de la tienda: de dónde llega cada visita y los links cortos
// (/ir/…) que la etiquetan. Compartido por la ruta, las métricas y el panel.

export type CanalKey = 'meta-web' | 'wa-anuncio' | 'wa-masivo' | 'ig-bio' | 'ig-historias' | 'ig-wa' | 'wa-sin' | 'redes-sin' | 'otros' | 'directo' | 'mano';

export const CANALES: Record<CanalKey, { nombre: string; etiquetado: boolean }> = {
  'meta-web': { nombre: 'Anuncios de venta directa', etiquetado: true },
  'wa-anuncio': { nombre: 'WhatsApp · anuncios de mensajes', etiquetado: true },
  'wa-masivo': { nombre: 'WhatsApp · mensajes masivos', etiquetado: true },
  'ig-bio': { nombre: 'Instagram · link de la biografía', etiquetado: true },
  'ig-historias': { nombre: 'Instagram · historias', etiquetado: true },
  'ig-wa': { nombre: 'Instagram · biografía → WhatsApp', etiquetado: true },
  'wa-sin': { nombre: 'WhatsApp sin etiqueta (probable)', etiquetado: false },
  'redes-sin': { nombre: 'Facebook/Instagram sin etiqueta', etiquetado: false },
  otros: { nombre: 'Otros sitios', etiquetado: false },
  directo: { nombre: 'Entraron directo', etiquetado: false },
  mano: { nombre: 'Cargados a mano en el panel', etiquetado: false },
};

const PAGO = /^(paid|paid_social|paidsocial|cpc|ads|anuncio|pago)$/;

export function clasificarCanal(e: { fuente?: string | null; medio?: string | null }): CanalKey {
  const f = (e.fuente || 'directo').toLowerCase();
  const m = (e.medio || '').toLowerCase();
  if (f === 'whatsapp-masivo') return 'wa-masivo';
  if (f === 'whatsapp') return PAGO.test(m) ? 'wa-anuncio' : 'wa-sin';
  if (f === 'instagram' && m === 'historia') return 'ig-historias';
  if (f === 'instagram' && m === 'bio-whatsapp') return 'ig-wa';
  // Instagram etiqueta solo el link de la biografía con ig / social
  if ((f === 'instagram' && m === 'bio') || (f === 'ig' && m === 'social')) return 'ig-bio';
  if (f === 'google' && PAGO.test(m)) return 'otros';
  if (PAGO.test(m)) return 'meta-web';
  if (f === 'l.wl.co' || f.includes('wa.me') || f.includes('whatsapp')) return 'wa-sin';
  if (/facebook|instagram|^ig$|^fb$/.test(f)) return 'redes-sin';
  if (f === 'directo' || f.includes('royaltyburgers')) return 'directo';
  return 'otros';
}

export type LinkCanal = { slug: string; canal: CanalKey; titulo: string; uso: string; utm: string };

export const LINKS_CANAL: LinkCanal[] = [
  { slug: 'bio', canal: 'ig-bio', titulo: 'Biografía de Instagram', uso: 'El link de la tienda en tu perfil.', utm: 'utm_source=instagram&utm_medium=bio' },
  { slug: 'historias', canal: 'ig-historias', titulo: 'Historias de Instagram', uso: 'El sticker de link de cada historia.', utm: 'utm_source=instagram&utm_medium=historia' },
  { slug: 'wa', canal: 'wa-anuncio', titulo: 'WhatsApp · anuncios', uso: 'Respuesta a quien escribe por la campaña de mensajes.', utm: 'utm_source=whatsapp&utm_medium=paid&utm_campaign=mensajes' },
  { slug: 'promo', canal: 'wa-masivo', titulo: 'WhatsApp · masivos', uso: 'Los mensajes masivos a tu base de clientes.', utm: 'utm_source=whatsapp-masivo&utm_medium=mensaje' },
  { slug: 'chat', canal: 'ig-wa', titulo: 'WhatsApp · vienen de Instagram', uso: 'Respuesta a quien escribe "Vengo de Instagram".', utm: 'utm_source=instagram&utm_medium=bio-whatsapp' },
];

export const TEXTO_WA_BIO = '¡Hola! Vengo de Instagram y quiero hacer un pedido 🍔';

// ─── Destino de las campañas de Meta ─────────────────────────────────────

export type DestinoCampana = 'web' | 'whatsapp' | 'otro';

/** Se pregunta por campaña; si el archivo no trae esa columna, por conjunto. */
export const claveCampana = (f: { nombreCampana: string; nombreConjunto: string }) => f.nombreCampana || f.nombreConjunto;

export function adivinarDestino(nombre: string): DestinoCampana | undefined {
  if (/mensaj|wsp|whats/i.test(nombre)) return 'whatsapp';
  if (/venta directa|tienda|\bweb\b/i.test(nombre)) return 'web';
  return undefined;
}
