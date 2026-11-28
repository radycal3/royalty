-- 050_modo_prueba_y_gps.sql
-- 1) Modo prueba: pedidos de un "día ficticio" para ver el circuito completo
--    (cliente → panel → cadete → seguimiento) sin ensuciar ventas ni métricas.
--    Entran solo por un link secreto (tienda_config.prueba_token); quedan con
--    es_prueba = true, no se vuelcan al sistema de costos y se borran con un
--    botón. Los clientes reales nunca ven nada distinto.
-- 2) GPS en segundo plano: los cadetes pueden mandar la ubicación con la app
--    gratuita Traccar Client (pantalla bloqueada). Se guarda de dónde vino.

ALTER TABLE tienda_pedidos ADD COLUMN IF NOT EXISTS es_prueba boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_tienda_pedidos_prueba ON tienda_pedidos(es_prueba) WHERE es_prueba;

ALTER TABLE tienda_config ADD COLUMN IF NOT EXISTS prueba_token text;

ALTER TABLE equipo ADD COLUMN IF NOT EXISTS es_prueba boolean NOT NULL DEFAULT false;

ALTER TABLE cadetes_posicion ADD COLUMN IF NOT EXISTS fuente text; -- app | traccar | simulador
