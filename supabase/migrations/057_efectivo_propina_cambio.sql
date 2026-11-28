-- Cuando el cadete rinde más efectivo del esperado, el encargado separa cuánto
-- es propina y cuánto es cambio (el cliente pagó de más porque no había
-- vuelto). Se guarda en el último pedido de esa rendición, igual que la
-- diferencia de efectivo_recibido.
ALTER TABLE tienda_pedidos ADD COLUMN IF NOT EXISTS efectivo_propina numeric(12,2);
ALTER TABLE tienda_pedidos ADD COLUMN IF NOT EXISTS efectivo_cambio numeric(12,2);
