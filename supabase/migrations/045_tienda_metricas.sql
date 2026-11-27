-- 045_tienda_metricas.sql
-- Métricas propias de la tienda: visitas, embudo de conversión, fuentes de
-- tráfico y dispositivos (lo que Pedix muestra en "comportamiento del
-- usuario", pero cruzado con nuestros pedidos reales).
--
-- Un evento por acción relevante. `sesion` se renueva tras 30 min sin
-- actividad; `visitante` es un id anónimo guardado en el navegador (no hay
-- datos personales acá: el teléfono vive solo en el pedido).

CREATE TABLE IF NOT EXISTS tienda_eventos (
  id bigserial PRIMARY KEY,
  visitante text NOT NULL,
  sesion text NOT NULL,
  tipo text NOT NULL CHECK (tipo IN ('visita', 'ver_producto', 'agregar', 'checkout', 'compra')),
  producto_id uuid,
  pedido_id uuid,
  valor numeric(12,2),
  fuente text,          -- instagram, facebook, google, whatsapp, directo, <utm_source>…
  medio text,           -- organico, pago, referido, directo, <utm_medium>
  campana text,
  dispositivo text CHECK (dispositivo IN ('celular', 'computadora', 'tablet')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tienda_eventos_fecha ON tienda_eventos(created_at);
CREATE INDEX IF NOT EXISTS idx_tienda_eventos_tipo ON tienda_eventos(tipo, created_at);
CREATE INDEX IF NOT EXISTS idx_tienda_eventos_sesion ON tienda_eventos(sesion);

ALTER TABLE tienda_eventos ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'tienda_eventos' AND policyname = 'admin_all_tienda_eventos') THEN
    CREATE POLICY admin_all_tienda_eventos ON tienda_eventos FOR ALL
      USING (EXISTS (SELECT 1 FROM usuarios u WHERE u.id = auth.uid() AND u.rol = 'admin' AND u.activo))
      WITH CHECK (EXISTS (SELECT 1 FROM usuarios u WHERE u.id = auth.uid() AND u.rol = 'admin' AND u.activo));
  END IF;
END $$;

-- Pixel de Meta que la tienda ya usaba en Pedix (para no cortar la medición
-- de las campañas al migrar).
UPDATE tienda_config SET facebook_pixel = '891371787266793' WHERE id = 1 AND facebook_pixel IS NULL;
