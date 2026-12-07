-- Un pedido cancelado puede igual contarle el viaje al cadete (ej. un pedido
-- del dueño para él mismo: no es venta, pero el cadete hizo el viaje).
ALTER TABLE tienda_pedidos ADD COLUMN IF NOT EXISTS cuenta_viaje boolean NOT NULL DEFAULT false;
