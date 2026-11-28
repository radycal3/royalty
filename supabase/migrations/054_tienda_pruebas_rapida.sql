-- 054_tienda_pruebas_rapida.sql
-- Link permanente de "tienda de pruebas": siempre abierta (sin horario, pausa
-- ni mínimo) y sus pedidos se borran solos a los 5 minutos (expira_at).
-- Es distinto del "Día de prueba" (prueba_token), cuyos pedidos duran hasta
-- que se borra el día a mano. Los pedidos reales nunca tienen expira_at.

ALTER TABLE tienda_config ADD COLUMN IF NOT EXISTS prueba_rapida_token text;
ALTER TABLE tienda_pedidos ADD COLUMN IF NOT EXISTS expira_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_tienda_pedidos_expira ON tienda_pedidos(expira_at) WHERE expira_at IS NOT NULL;

-- Seguridad extra: solo un pedido de prueba puede vencer
ALTER TABLE tienda_pedidos DROP CONSTRAINT IF EXISTS tienda_pedidos_expira_solo_prueba;
ALTER TABLE tienda_pedidos ADD CONSTRAINT tienda_pedidos_expira_solo_prueba CHECK (expira_at IS NULL OR es_prueba);

UPDATE tienda_config
SET prueba_rapida_token = substr(md5(random()::text || clock_timestamp()::text), 1, 24)
WHERE id = 1 AND prueba_rapida_token IS NULL;
