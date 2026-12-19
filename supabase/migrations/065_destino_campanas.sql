-- A dónde lleva cada campaña de Meta: 'web' (venta directa en la tienda),
-- 'whatsapp' (mensajes) u 'otro'. Se elige al importar el gasto y permite
-- calcular el costo por venta de cada canal. NULL = importado antes de esto.
ALTER TABLE meta_ads_detalle ADD COLUMN IF NOT EXISTS destino text
  CHECK (destino IS NULL OR destino IN ('web', 'whatsapp', 'otro'));
