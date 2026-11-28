-- 048_tienda_rutas.sql
-- Viajes de reparto con varias paradas (estilo apps de delivery).
--   - ruta_lote: agrupa los pedidos que un cadete lleva en la misma salida.
--   - orden_ruta: posición de la parada dentro del viaje (1, 2, 3…), calculada
--     con el orden óptimo por calles al armar/salir. El seguimiento del cliente
--     la usa para decir "antes pasa por N entregas" y calcular la demora real.

ALTER TABLE tienda_pedidos
  ADD COLUMN IF NOT EXISTS ruta_lote uuid,
  ADD COLUMN IF NOT EXISTS orden_ruta integer CHECK (orden_ruta IS NULL OR orden_ruta > 0);

CREATE INDEX IF NOT EXISTS idx_tienda_pedidos_lote ON tienda_pedidos(ruta_lote) WHERE ruta_lote IS NOT NULL;
