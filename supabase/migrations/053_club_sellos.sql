-- 053_club_sellos.sql
-- Club Royalty: tarjeta de sellos por cliente (identificado por su WhatsApp).
-- Cada pedido ENTREGADO suma un sello; al llegar al pedido N (por defecto el
-- 7º) el cliente elige una burger de regalo que va dentro de ese pedido a $0.
-- Después la tarjeta vuelve a empezar. No se usa una tabla de saldos: los
-- sellos se cuentan siempre desde tienda_pedidos (no se desincronizan).

ALTER TABLE tienda_config ADD COLUMN IF NOT EXISTS sellos_activo boolean NOT NULL DEFAULT true;
ALTER TABLE tienda_config ADD COLUMN IF NOT EXISTS sellos_meta integer NOT NULL DEFAULT 7
  CHECK (sellos_meta BETWEEN 2 AND 30);
ALTER TABLE tienda_config ADD COLUMN IF NOT EXISTS sellos_premios uuid[] NOT NULL DEFAULT '{}';
ALTER TABLE tienda_config ADD COLUMN IF NOT EXISTS sellos_minimo numeric(12,2) NOT NULL DEFAULT 0;
ALTER TABLE tienda_config ADD COLUMN IF NOT EXISTS sellos_desde date NOT NULL DEFAULT CURRENT_DATE;

-- El pedido que canjea el premio (resetea la tarjeta) y la línea regalada
ALTER TABLE tienda_pedidos ADD COLUMN IF NOT EXISTS premio_sello boolean NOT NULL DEFAULT false;
ALTER TABLE tienda_pedido_items ADD COLUMN IF NOT EXISTS es_premio boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_tienda_pedidos_tel_estado ON tienda_pedidos(cliente_telefono, estado) WHERE NOT es_prueba;

-- Premio por defecto: las burgers dobles activas
UPDATE tienda_config
SET sellos_premios = COALESCE((
  SELECT array_agg(id ORDER BY orden) FROM tienda_productos
  WHERE activo AND nombre ILIKE '%doble%' AND nombre NOT ILIKE 'promo%'
), '{}')
WHERE id = 1 AND sellos_premios = '{}';
