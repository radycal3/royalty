// Canales de venta de la tienda: de dónde llega cada visita y los links cortos
// (/ir/…) que la etiquetan. Compartido por la ruta, las métricas y el panel.

export type CanalKey = 'meta-web' | 'wa-anuncio' | 'wa-masivo' | 'ig-bio' | 'ig-historias' | 'ig-wa' | 'wa-sin' | 'redes-sin' | 'otros' | 'directo' | 'mano';

export type GrupoCanal = 'pago' | 'propio' | 'sin';

export const CANALES: Record<CanalKey, { nombre: string; ayuda: string; grupo: GrupoCanal; etiquetado: boolean }> = {
  'meta-web': { nombre: 'Anuncios de venta directa', ayuda: 'Tocaron un anuncio que lleva a la tienda', grupo: 'pago', etiquetado: true },
  'wa-anuncio': { nombre: 'Anuncios de WhatsApp', ayuda: 'Escribieron por un anuncio y entraron con tu link', grupo: 'pago', etiquetado: true },
  'wa-masivo': { nombre: 'Mensajes masivos', ayuda: 'Entraron desde un envío masivo de WhatsApp', grupo: 'propio', etiquetado: true },
  'ig-bio': { nombre: 'Biografía de Instagram', ayuda: 'Tocaron el link de la tienda en tu perfil', grupo: 'propio', etiquetado: true },
  'ig-historias': { nombre: 'Historias de Instagram', ayuda: 'Tocaron el sticker de una historia', grupo: 'propio', etiquetado: true },
  'ig-wa': { nombre: 'De Instagram a WhatsApp', ayuda: 'Escribieron "Vengo de Instagram" y entraron con tu link', grupo: 'propio', etiquetado: true },
  'wa-sin': { nombre: 'WhatsApp, sin saber cuál', ayuda: 'Llegaron desde un chat con un link común', grupo: 'sin', etiquetado: false },
  'redes-sin': { nombre: 'Facebook o Instagram, sin saber de dónde', ayuda: 'Llegaron desde las redes con un link común', grupo: 'sin', etiquetado: false },
  otros: { nombre: 'Otros sitios', ayuda: 'Llegaron desde otra página, como Google', grupo: 'sin', etiquetado: false },
  directo: { nombre: 'Entraron directo', ayuda: 'Escribieron la dirección o ya la tenían guardada', grupo: 'sin', etiquetado: false },
  mano: { nombre: 'Cargados a mano', ayuda: 'Los cargaron ustedes desde el panel', grupo: 'sin', etiquetado: false },
};

/** Primera semana con las ventas medidas por anuncio: el gasto anterior no se puede comparar. */
export const MEDIDO_DESDE = '2026-12-18';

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
