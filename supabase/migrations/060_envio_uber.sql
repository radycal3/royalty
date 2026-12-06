-- 060_envio_uber.sql
-- Pedidos de la tienda que salen en Uber en vez de con un cadete propio.
-- No se asignan a ningún cadete (no suman viajes ni Royals). El costo del
-- Uber no pasa por la caja de la noche (sale de otra cuenta): solo resta en
-- el resultado del delivery del dashboard.
ALTER TABLE tienda_pedidos
  ADD COLUMN IF NOT EXISTS uber boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS uber_costo numeric(12,2);
