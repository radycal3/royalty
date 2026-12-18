-- Atribución de anuncios: conjunto (utm_term) y anuncio (utm_content) de la
-- visita, además de la campaña, y el pixel de Meta actual de la tienda.
ALTER TABLE tienda_eventos ADD COLUMN IF NOT EXISTS conjunto text, ADD COLUMN IF NOT EXISTS anuncio text;
CREATE INDEX IF NOT EXISTS idx_tienda_eventos_visitante ON tienda_eventos(visitante, id);
UPDATE tienda_config SET facebook_pixel = '2532417617243855' WHERE id = 1;
