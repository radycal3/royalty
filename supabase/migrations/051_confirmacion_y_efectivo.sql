-- 051_confirmacion_y_efectivo.sql
-- 1) Confirmación por WhatsApp: después de pedir, el cliente confirma por
--    WhatsApp (con su link de seguimiento en el mensaje). El local marcha el
--    pedido cuando tiene ese OK. confirmado_por: 'whatsapp' | 'panel'.
-- 2) Efectivo de cadetes por viaje: cuando el cadete vuelve, el tomador de
--    pedidos confirma "recibí el efectivo" (sin papel). Queda en el pedido y
--    como un ingreso en efectivo en la caja (pedidos_ref = pedidos incluidos).
--    La rendición de fin de noche descuenta lo ya entregado y puede ser
--    negativa (= el local le paga al cadete).

ALTER TABLE tienda_pedidos
  ADD COLUMN IF NOT EXISTS confirmado_at timestamptz,
  ADD COLUMN IF NOT EXISTS confirmado_por text,
  ADD COLUMN IF NOT EXISTS efectivo_recibido numeric(12,2),
  ADD COLUMN IF NOT EXISTS efectivo_recibido_at timestamptz,
  ADD COLUMN IF NOT EXISTS efectivo_recibido_por uuid REFERENCES usuarios(id) ON DELETE SET NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'tienda_pedidos_confirmado_por_check') THEN
    ALTER TABLE tienda_pedidos ADD CONSTRAINT tienda_pedidos_confirmado_por_check
      CHECK (confirmado_por IS NULL OR confirmado_por IN ('whatsapp', 'panel'));
  END IF;
END $$;

ALTER TABLE tienda_config ADD COLUMN IF NOT EXISTS requiere_confirmacion boolean NOT NULL DEFAULT true;

ALTER TABLE caja_movimientos ADD COLUMN IF NOT EXISTS pedidos_ref uuid[];
CREATE INDEX IF NOT EXISTS idx_caja_mov_pedidos_ref ON caja_movimientos USING gin (pedidos_ref);

-- La rendición puede ser negativa (el local le completa el pago al cadete)
DO $$
DECLARE c text;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'cadetes_rendiciones'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ILIKE '%rendido%'
  LOOP
    EXECUTE format('ALTER TABLE cadetes_rendiciones DROP CONSTRAINT %I', c);
  END LOOP;
END $$;

-- Pedidos de mostrador ya existentes: se consideran confirmados
UPDATE tienda_pedidos SET confirmado_at = created_at, confirmado_por = 'panel'
WHERE origen = 'mostrador' AND confirmado_at IS NULL;
