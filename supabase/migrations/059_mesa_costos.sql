-- 059_mesa_costos.sql
-- Mesa de socios más económica: la presidenta elige quiénes se sientan, el
-- modelo de los especialistas se elige por sesión (Opus o Sonnet) y cada
-- sesión tiene un tope de gasto en dólares.

ALTER TABLE mesa_sesiones
  ADD COLUMN IF NOT EXISTS modelo_especialistas text NOT NULL DEFAULT 'claude-opus-5-5',
  ADD COLUMN IF NOT EXISTS tope_usd numeric(6,2) NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS eleccion_auto boolean NOT NULL DEFAULT true;

INSERT INTO configuracion (clave, valor, descripcion)
SELECT 'mesa_tope_usd', '2', 'Tope de gasto en dólares por sesión de la mesa de socios'
WHERE NOT EXISTS (SELECT 1 FROM configuracion WHERE clave = 'mesa_tope_usd');

INSERT INTO configuracion (clave, valor, descripcion)
SELECT 'mesa_modelo_especialistas', 'claude-opus-5-5', 'Modelo de los especialistas de la mesa (el último elegido; lo usa la reunión automática)'
WHERE NOT EXISTS (SELECT 1 FROM configuracion WHERE clave = 'mesa_modelo_especialistas');
