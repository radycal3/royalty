-- 047_tienda_caja.sql
-- Caja y pagos por turno (arqueo) + etiquetas y edición de pedidos de la
-- tienda propia. Idempotente; compatible con 043–046.
--
-- Modelo de caja:
--   - caja_turnos: una sola caja abierta a la vez (índice único parcial).
--     Al cerrar queda congelada: un trigger impide modificarla después.
--   - caja_movimientos: cobros, ingresos, egresos (gastos), retiros,
--     propinas y devoluciones. Un cobro por pedido y una devolución por
--     pedido como máximo (índices únicos parciales) → registrar es idempotente.
--     turno_id NULL = movimiento "fuera de caja" (no había caja abierta): queda
--     en el libro pero no entra en ningún arqueo, igual que en Pedix.
--   - Los pedidos con delivery pagados en efectivo NO generan cobro: esa plata
--     la tiene el cadete y entra a la caja por la rendición de la noche
--     (cadetes_rendiciones.rendido = efectivo cobrado − su pago). Ver
--     src/lib/tienda/caja.ts.

CREATE TABLE IF NOT EXISTS caja_turnos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  abierto_at timestamptz NOT NULL DEFAULT now(),
  abierto_por uuid REFERENCES usuarios(id),
  saldo_inicial numeric(12,2) NOT NULL DEFAULT 0 CHECK (saldo_inicial >= 0),
  cerrado_at timestamptz,
  cerrado_por uuid REFERENCES usuarios(id),
  efectivo_contado numeric(12,2),
  efectivo_esperado numeric(12,2),
  diferencia numeric(12,2),
  deja_para_proximo numeric(12,2) CHECK (deja_para_proximo IS NULL OR deja_para_proximo >= 0),
  nota text,
  -- {"billetes":{"20000":3,...},"medios":{"transferencia":{"esperado":..,"real":..},...},"resumen":{...}}
  conteo_medios jsonb NOT NULL DEFAULT '{}'
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_caja_turno_abierto ON caja_turnos ((true)) WHERE cerrado_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_caja_turnos_abierto_at ON caja_turnos(abierto_at DESC);

CREATE TABLE IF NOT EXISTS caja_movimientos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  turno_id uuid REFERENCES caja_turnos(id) ON DELETE RESTRICT,
  tipo text NOT NULL CHECK (tipo IN ('cobro', 'ingreso', 'egreso', 'retiro', 'propina', 'devolucion')),
  medio text NOT NULL CHECK (medio IN ('efectivo', 'transferencia', 'mercadopago', 'otro')),
  monto numeric(12,2) NOT NULL CHECK (monto > 0),
  motivo text,
  pedido_id uuid REFERENCES tienda_pedidos(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  registrado_por uuid REFERENCES usuarios(id)
);
CREATE INDEX IF NOT EXISTS idx_caja_mov_turno ON caja_movimientos(turno_id, created_at);
CREATE INDEX IF NOT EXISTS idx_caja_mov_fecha ON caja_movimientos(created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_caja_cobro_pedido ON caja_movimientos(pedido_id) WHERE tipo = 'cobro' AND pedido_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_caja_devolucion_pedido ON caja_movimientos(pedido_id) WHERE tipo = 'devolucion' AND pedido_id IS NOT NULL;

-- Una caja cerrada es inmutable (y sus movimientos también).
CREATE OR REPLACE FUNCTION caja_turno_inmutable() RETURNS trigger AS $$
BEGIN
  IF OLD.cerrado_at IS NOT NULL THEN
    RAISE EXCEPTION 'La caja ya está cerrada y no se puede modificar';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_caja_turno_inmutable ON caja_turnos;
CREATE TRIGGER trg_caja_turno_inmutable BEFORE UPDATE OR DELETE ON caja_turnos
  FOR EACH ROW EXECUTE FUNCTION caja_turno_inmutable();

CREATE OR REPLACE FUNCTION caja_mov_turno_abierto() RETURNS trigger AS $$
DECLARE t uuid;
BEGIN
  t := CASE WHEN TG_OP = 'DELETE' THEN OLD.turno_id ELSE NEW.turno_id END;
  IF t IS NOT NULL AND EXISTS (SELECT 1 FROM caja_turnos WHERE id = t AND cerrado_at IS NOT NULL) THEN
    RAISE EXCEPTION 'El movimiento pertenece a una caja cerrada';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.turno_id IS NOT NULL AND EXISTS (SELECT 1 FROM caja_turnos WHERE id = OLD.turno_id AND cerrado_at IS NOT NULL) THEN
    RAISE EXCEPTION 'El movimiento pertenece a una caja cerrada';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_caja_mov_turno_abierto ON caja_movimientos;
CREATE TRIGGER trg_caja_mov_turno_abierto BEFORE INSERT OR UPDATE OR DELETE ON caja_movimientos
  FOR EACH ROW EXECUTE FUNCTION caja_mov_turno_abierto();

-- Etiquetas y edición de pedidos
ALTER TABLE tienda_pedidos ADD COLUMN IF NOT EXISTS etiquetas text[] NOT NULL DEFAULT '{}';
ALTER TABLE tienda_pedidos ADD COLUMN IF NOT EXISTS editado_at timestamptz;

-- RLS: solo admin con sesión (el panel usa service role tras exigirAdmin)
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['caja_turnos', 'caja_movimientos'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'admin_all_' || t) THEN
      EXECUTE format(
        'CREATE POLICY %I ON %I FOR ALL USING (EXISTS (SELECT 1 FROM usuarios u WHERE u.id = auth.uid() AND u.rol = ''admin'' AND u.activo)) WITH CHECK (EXISTS (SELECT 1 FROM usuarios u WHERE u.id = auth.uid() AND u.rol = ''admin'' AND u.activo))',
        'admin_all_' || t, t
      );
    END IF;
  END LOOP;
END $$;
