-- 046_tienda_paridad_catalogo.sql
-- Paridad de catálogo y checkout con Pedix (y algo más):
--   - Presentaciones por producto (Simple / Doble / Triple…) con precio y stock propios
--   - Grupos dentro de una categoría
--   - Condiciones de compra por producto (solo ciertas entregas / medios de pago)
--   - Stock controlado (producto, presentación, ítem de opción) con descuento
--     atómico al pedir y reposición al cancelar
--   - Promociones automáticas (%, monto fijo, NxM) separadas de los cupones
--   - Campos personalizados en el checkout
--   - Horarios distintos para delivery / retiro y pausa temporal de pedidos
--   - Galería de fotos y SEO de la tienda
-- Idempotente y compatible con 043/044/045.

-- ─── Productos ─────────────────────────────────────────────────────────────
ALTER TABLE tienda_productos
  ADD COLUMN IF NOT EXISTS grupo text,
  ADD COLUMN IF NOT EXISTS solo_entregas text[],
  ADD COLUMN IF NOT EXISTS solo_pagos text[],
  ADD COLUMN IF NOT EXISTS stock integer CHECK (stock IS NULL OR stock >= 0),
  ADD COLUMN IF NOT EXISTS imagenes text[] NOT NULL DEFAULT '{}';

ALTER TABLE tienda_opcion_items
  ADD COLUMN IF NOT EXISTS stock integer CHECK (stock IS NULL OR stock >= 0);

-- ─── Presentaciones ────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tienda_presentaciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  producto_id uuid NOT NULL REFERENCES tienda_productos(id) ON DELETE CASCADE,
  nombre text NOT NULL,
  precio numeric(12,2) NOT NULL CHECK (precio >= 0),
  precio_oferta numeric(12,2) CHECK (precio_oferta IS NULL OR precio_oferta >= 0),
  sin_stock boolean NOT NULL DEFAULT false,
  stock integer CHECK (stock IS NULL OR stock >= 0),
  activa boolean NOT NULL DEFAULT true,
  orden integer NOT NULL DEFAULT 0,
  producto_id_sistema uuid REFERENCES productos(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tienda_presentaciones_prod ON tienda_presentaciones(producto_id, orden);

ALTER TABLE tienda_pedido_items
  ADD COLUMN IF NOT EXISTS presentacion_id uuid REFERENCES tienda_presentaciones(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS presentacion_nombre text;

-- ─── Promociones automáticas ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tienda_promociones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre text NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('porcentaje', 'monto', 'nxm')),
  valor numeric(12,2) NOT NULL DEFAULT 0 CHECK (valor >= 0), -- % o $ por unidad
  n integer CHECK (n IS NULL OR n >= 2),                     -- NxM: llevás n…
  m integer CHECK (m IS NULL OR m >= 1),                     -- …pagás m
  aplica text NOT NULL DEFAULT 'todo' CHECK (aplica IN ('todo', 'categorias', 'productos')),
  ids uuid[] NOT NULL DEFAULT '{}',
  dias integer[],                                            -- 0=dom … 6=sáb; NULL = todos
  hora_desde text,                                           -- "HH:MM"; NULL = todo el día
  hora_hasta text,
  desde date,
  hasta date,
  solo_entregas text[],
  no_acumulable_cupon boolean NOT NULL DEFAULT false,
  etiqueta text,                                             -- badge opcional ("2x1", "-20%")
  activa boolean NOT NULL DEFAULT true,
  orden integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ─── Pedidos ───────────────────────────────────────────────────────────────
ALTER TABLE tienda_pedidos
  ADD COLUMN IF NOT EXISTS descuento_promos numeric(12,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS promos jsonb NOT NULL DEFAULT '[]',          -- [{id, nombre, descuento}]
  ADD COLUMN IF NOT EXISTS campos_extra jsonb NOT NULL DEFAULT '[]',    -- [{id, etiqueta, valor}]
  ADD COLUMN IF NOT EXISTS stock_descontado jsonb NOT NULL DEFAULT '[]'; -- lo que hay que reponer si se cancela

-- ─── Configuración ─────────────────────────────────────────────────────────
ALTER TABLE tienda_config
  ADD COLUMN IF NOT EXISTS mostrar_stock_desde integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS campos_checkout jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS horarios_delivery jsonb,
  ADD COLUMN IF NOT EXISTS horarios_retiro jsonb,
  ADD COLUMN IF NOT EXISTS pausa_hasta timestamptz,
  ADD COLUMN IF NOT EXISTS pausa_motivo text,
  ADD COLUMN IF NOT EXISTS seo_titulo text,
  ADD COLUMN IF NOT EXISTS seo_descripcion text,
  ADD COLUMN IF NOT EXISTS og_imagen text;

-- ─── Stock: descuento atómico y reposición ─────────────────────────────────
-- Recibe [{"tabla":"producto"|"presentacion"|"item","id":"<uuid>","cantidad":n,"nombre":"..."}].
-- Las filas con stock NULL (sin control) se ignoran. Si alguna no alcanza,
-- levanta 'SIN_STOCK:<nombre>' y no descuenta nada (todo o nada).
CREATE OR REPLACE FUNCTION tienda_descontar_stock(p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  it jsonb;
  t text;
  v_id uuid;
  v_cant integer;
  v_stock integer;
  descontado jsonb := '[]'::jsonb;
BEGIN
  FOR it IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) LOOP
    t := it->>'tabla';
    v_id := (it->>'id')::uuid;
    v_cant := (it->>'cantidad')::integer;
    IF v_cant IS NULL OR v_cant <= 0 THEN CONTINUE; END IF;

    IF t = 'producto' THEN
      SELECT stock INTO v_stock FROM tienda_productos WHERE id = v_id FOR UPDATE;
    ELSIF t = 'presentacion' THEN
      SELECT stock INTO v_stock FROM tienda_presentaciones WHERE id = v_id FOR UPDATE;
    ELSIF t = 'item' THEN
      SELECT stock INTO v_stock FROM tienda_opcion_items WHERE id = v_id FOR UPDATE;
    ELSE
      CONTINUE;
    END IF;

    IF v_stock IS NULL THEN CONTINUE; END IF;
    IF v_stock < v_cant THEN
      RAISE EXCEPTION 'SIN_STOCK:%', COALESCE(it->>'nombre', 'un producto');
    END IF;

    IF t = 'producto' THEN
      UPDATE tienda_productos SET stock = stock - v_cant WHERE id = v_id;
    ELSIF t = 'presentacion' THEN
      UPDATE tienda_presentaciones SET stock = stock - v_cant WHERE id = v_id;
    ELSE
      UPDATE tienda_opcion_items SET stock = stock - v_cant WHERE id = v_id;
    END IF;
    descontado := descontado || jsonb_build_array(jsonb_build_object('tabla', t, 'id', v_id, 'cantidad', v_cant));
  END LOOP;
  RETURN descontado;
END $$;

CREATE OR REPLACE FUNCTION tienda_reponer_stock(p_items jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  it jsonb;
  v_id uuid;
  v_cant integer;
BEGIN
  FOR it IN SELECT * FROM jsonb_array_elements(COALESCE(p_items, '[]'::jsonb)) LOOP
    v_id := (it->>'id')::uuid;
    v_cant := (it->>'cantidad')::integer;
    IF v_cant IS NULL OR v_cant <= 0 THEN CONTINUE; END IF;
    IF it->>'tabla' = 'producto' THEN
      UPDATE tienda_productos SET stock = stock + v_cant WHERE id = v_id AND stock IS NOT NULL;
    ELSIF it->>'tabla' = 'presentacion' THEN
      UPDATE tienda_presentaciones SET stock = stock + v_cant WHERE id = v_id AND stock IS NOT NULL;
    ELSIF it->>'tabla' = 'item' THEN
      UPDATE tienda_opcion_items SET stock = stock + v_cant WHERE id = v_id AND stock IS NOT NULL;
    END IF;
  END LOOP;
END $$;

-- Solo el servidor (service role) las ejecuta.
REVOKE ALL ON FUNCTION tienda_descontar_stock(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION tienda_reponer_stock(jsonb) FROM PUBLIC, anon, authenticated;

-- ─── RLS de las tablas nuevas ──────────────────────────────────────────────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tienda_presentaciones', 'tienda_promociones'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'admin_all_' || t) THEN
      EXECUTE format(
        'CREATE POLICY %I ON %I FOR ALL USING (EXISTS (SELECT 1 FROM usuarios u WHERE u.id = auth.uid() AND u.rol = ''admin'' AND u.activo)) WITH CHECK (EXISTS (SELECT 1 FROM usuarios u WHERE u.id = auth.uid() AND u.rol = ''admin'' AND u.activo))',
        'admin_all_' || t, t
      );
    END IF;
  END LOOP;
END $$;
