-- 049_envio_por_ruta.sql
-- El envío pasa a cobrarse por DISTANCIA DE RUTA (la más rápida en moto),
-- medida desde el local hasta la casa del cliente, en vez de por círculos.
--
-- tienda_zonas se reutiliza como tabla de tramos:
--   radio_km = "hasta X km de ruta" (el último tramo usa un valor alto = sin límite)
--   costo    = lo que paga el cliente
--   viajes   = unidades que cobra el cadete (× cadete_valor_viaje)
--
-- envio_modo: 'ruta' (por defecto) o 'radio' (el modo anterior, en línea recta).
-- envio_max_km: si se carga, más allá de esa distancia no se hace delivery.

ALTER TABLE tienda_config
  ADD COLUMN IF NOT EXISTS envio_modo text NOT NULL DEFAULT 'ruta',
  ADD COLUMN IF NOT EXISTS envio_max_km numeric(6,2) CHECK (envio_max_km IS NULL OR envio_max_km > 0);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tienda_config_envio_modo_check') THEN
    ALTER TABLE tienda_config ADD CONSTRAINT tienda_config_envio_modo_check CHECK (envio_modo IN ('ruta', 'radio'));
  END IF;
END $$;

ALTER TABLE tienda_pedidos
  ADD COLUMN IF NOT EXISTS envio_fuente text,      -- google | osrm | aproximada | radio
  ADD COLUMN IF NOT EXISTS envio_minutos integer;  -- duración estimada de la ruta

ALTER TABLE tienda_zonas ALTER COLUMN radio_km TYPE numeric(8,2);

-- Tarifas confirmadas por Lucas (28-nov-2026)
UPDATE tienda_zonas SET radio_km = 3.5,  costo = 2500,  viajes = 1, nombre = 'Hasta 3,5 km' WHERE nombre = 'Zona 1';
UPDATE tienda_zonas SET radio_km = 5,    costo = 4500,  viajes = 2, nombre = 'Hasta 5 km'   WHERE nombre = 'Zona 2';
UPDATE tienda_zonas SET radio_km = 6.5,  costo = 6500,  viajes = 3, nombre = 'Hasta 6,5 km' WHERE nombre = 'Zona 3';
UPDATE tienda_zonas SET radio_km = 8,    costo = 8500,  viajes = 4, nombre = 'Hasta 8 km'   WHERE nombre = 'Zona 4';
UPDATE tienda_zonas SET radio_km = 999,  costo = 10000, viajes = 5, nombre = 'Más de 8 km'  WHERE nombre = 'Zona 5';
