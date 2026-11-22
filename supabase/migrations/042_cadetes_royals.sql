-- 042_cadetes_royals.sql
-- Premio "Royal simple gratis" para cadetes + carga semanal.
--
-- Regla (confirmada por Lucas, 22-nov-2026): POR NOCHE, cada 10 viajes
-- completos el cadete gana 1 Royal simple. 10-19 viajes = 1, 20-29 = 2...
-- La regla se evalúa por jornada (cadete + noche), no por total semanal.
--
-- Modelo:
--   - cadetes_jornadas.viajes_por_royal_usado: umbral congelado al cargar
--     (mismo patrón que los otros *_usado). NULL = jornada cargada antes de
--     que existiera el premio (no se recalcula hacia atrás: principio 2.1).
--   - cadetes_jornadas.royals_ganadas: derivado = floor(viajes / umbral).
--     Las filas históricas quedan en 0.
--   - consumo_interno.origen: 'manual' (lo de siempre) o 'cadetes' (las
--     Royals generadas automáticamente al guardar la semana de cadetes, una
--     cabecera por noche). Vivir en consumo_interno congela costo e
--     ingredientes con la lógica de siempre, y el módulo de stock las
--     descuenta solo (no aparecen como merma).
--   - En el P&L, el consumo con origen 'cadetes' NO se suma a "Consumo
--     interno": se reclasifica como costo de delivery ("Royals cadetes"),
--     dentro de resultadoDelivery. El beneficio neto es el mismo; cambia
--     solo en qué renglón se muestra.
--
-- Nueva clave de configuración: cadete_viajes_por_royal (default 10).

ALTER TABLE cadetes_jornadas
  ADD COLUMN IF NOT EXISTS viajes_por_royal_usado integer CHECK (viajes_por_royal_usado IS NULL OR viajes_por_royal_usado > 0),
  ADD COLUMN IF NOT EXISTS royals_ganadas integer NOT NULL DEFAULT 0 CHECK (royals_ganadas >= 0);

ALTER TABLE consumo_interno
  ADD COLUMN IF NOT EXISTS origen text NOT NULL DEFAULT 'manual';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'consumo_interno_origen_check'
  ) THEN
    ALTER TABLE consumo_interno
      ADD CONSTRAINT consumo_interno_origen_check CHECK (origen IN ('manual', 'cadetes'));
  END IF;
END $$;

-- Una sola cabecera automática de Royals por noche.
CREATE UNIQUE INDEX IF NOT EXISTS uq_consumo_interno_cadetes_fecha
  ON consumo_interno (fecha) WHERE origen = 'cadetes';

INSERT INTO configuracion (clave, valor, descripcion)
SELECT
  'cadete_viajes_por_royal',
  '10',
  'Cada cuántos viajes en una noche el cadete gana una Royal simple gratis'
WHERE NOT EXISTS (
  SELECT 1 FROM configuracion WHERE clave = 'cadete_viajes_por_royal'
);
