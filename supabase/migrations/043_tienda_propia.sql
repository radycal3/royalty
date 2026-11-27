-- 043_tienda_propia.sql
-- Tienda online propia (reemplazo de Pedix) + centro de pedidos + app de
-- cadetes con GPS + seguimiento en vivo para el cliente.
--
-- Principios:
--   - Todo lo que el cliente ve sale de tablas tienda_* (catálogo de venta),
--     separadas de `productos` (catálogo de COSTO, con recetas). Cada producto
--     o ítem de opción de la tienda puede apuntar a un `productos.id`; con
--     eso, al entregarse el pedido se vuelca a `pedidos`/`pedidos_lineas` con
--     el mismo núcleo que la importación de Pedix (costos congelados, stock de
--     insumos, clientes, analista). El resto de la app no se entera de que el
--     pedido vino de otro lado.
--   - Precios congelados: tienda_pedido_items guarda nombre y precio al
--     momento de comprar (cambiar la carta no altera pedidos viejos).
--   - Escritura pública solo vía server actions con service role, que
--     recalculan precios en el servidor. RLS: solo admin lee/escribe directo.
--   - Un "viaje" de cadete = unidad de distancia. Cada zona define cuántos
--     viajes vale (Zona 1 = 1, Zona 2 = 2...), así la app calcula sola los
--     viajes de la noche de cada cadete.

-- ─── Configuración (fila única) ─────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tienda_config (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  nombre text NOT NULL DEFAULT 'Royalty Burgers',
  estado_manual text NOT NULL DEFAULT 'auto' CHECK (estado_manual IN ('auto', 'abierta', 'cerrada')),
  -- {"dias":[5,6,0],"turnos":[{"desde":"19:00","hasta":"23:00"}]}  (0=dom … 6=sáb)
  horarios jsonb NOT NULL DEFAULT '{"dias":[5,6,0],"turnos":[{"desde":"19:00","hasta":"23:00"}]}',
  aceptar_fuera_horario boolean NOT NULL DEFAULT false,
  mensaje_cerrado text NOT NULL DEFAULT 'Ahora estamos cerrados. Abrimos viernes, sábado y domingo de 19 a 23 hs.',
  whatsapp text NOT NULL DEFAULT '543417516035',
  instagram text DEFAULT 'https://instagram.com/royaltyburgers.ros',
  direccion text NOT NULL DEFAULT 'Puccini 365, Rosario',
  lat double precision NOT NULL DEFAULT -32.9223317,
  lng double precision NOT NULL DEFAULT -60.668591,
  minimo_compra numeric(12,2) NOT NULL DEFAULT 0,
  retiro_habilitado boolean NOT NULL DEFAULT true,
  delivery_habilitado boolean NOT NULL DEFAULT true,
  demora_min integer NOT NULL DEFAULT 35,        -- minutos estimados preparación+envío
  anuncio_activo boolean NOT NULL DEFAULT false,
  anuncio_titulo text,
  anuncio_texto text,
  pago_efectivo boolean NOT NULL DEFAULT true,
  pago_transferencia boolean NOT NULL DEFAULT true,
  pago_mercadopago boolean NOT NULL DEFAULT false, -- además requiere MP_ACCESS_TOKEN en el servidor
  transferencia_alias text,
  transferencia_cbu text,
  transferencia_titular text,
  facebook_pixel text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO tienda_config (id) VALUES (1) ON CONFLICT DO NOTHING;

-- ─── Catálogo de venta ─────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tienda_categorias (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre text NOT NULL,
  imagen_url text,
  orden integer NOT NULL DEFAULT 0,
  activa boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tienda_productos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  categoria_id uuid NOT NULL REFERENCES tienda_categorias(id) ON DELETE RESTRICT,
  nombre text NOT NULL,
  descripcion text,
  precio numeric(12,2) NOT NULL CHECK (precio >= 0),
  precio_oferta numeric(12,2) CHECK (precio_oferta IS NULL OR precio_oferta >= 0),
  imagen_url text,
  activo boolean NOT NULL DEFAULT true,     -- visible en la tienda
  sin_stock boolean NOT NULL DEFAULT false, -- visible pero no se puede pedir
  destacado boolean NOT NULL DEFAULT false,
  etiqueta text,                            -- ej. "ROYAL FAMILY", "NUEVO"
  orden integer NOT NULL DEFAULT 0,
  producto_id uuid REFERENCES productos(id) ON DELETE SET NULL, -- para costos/recetas
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tienda_productos_cat ON tienda_productos(categoria_id, orden);

-- Grupos de opciones compartidos entre productos (Extras, Condimento, Agregá papas…)
CREATE TABLE IF NOT EXISTS tienda_opciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre text NOT NULL,
  tipo text NOT NULL DEFAULT 'extra' CHECK (tipo IN ('personalizacion', 'extra')),
  min_sel integer NOT NULL DEFAULT 0 CHECK (min_sel >= 0),
  max_sel integer CHECK (max_sel IS NULL OR max_sel >= 1), -- NULL = sin tope
  permite_cantidad boolean NOT NULL DEFAULT false,         -- ej. 2x Bacon extra
  orden integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tienda_opcion_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  opcion_id uuid NOT NULL REFERENCES tienda_opciones(id) ON DELETE CASCADE,
  nombre text NOT NULL,
  precio numeric(12,2) NOT NULL DEFAULT 0 CHECK (precio >= 0),
  activo boolean NOT NULL DEFAULT true,
  sin_stock boolean NOT NULL DEFAULT false,
  orden integer NOT NULL DEFAULT 0,
  producto_id uuid REFERENCES productos(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS tienda_producto_opciones (
  producto_id uuid NOT NULL REFERENCES tienda_productos(id) ON DELETE CASCADE,
  opcion_id uuid NOT NULL REFERENCES tienda_opciones(id) ON DELETE CASCADE,
  orden integer NOT NULL DEFAULT 0,
  PRIMARY KEY (producto_id, opcion_id)
);

-- ─── Envíos: zonas circulares desde el local ───────────────────────────────
CREATE TABLE IF NOT EXISTS tienda_zonas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre text NOT NULL,
  radio_km numeric(6,2) NOT NULL CHECK (radio_km > 0),
  costo numeric(12,2) NOT NULL CHECK (costo >= 0),
  minimo numeric(12,2) NOT NULL DEFAULT 0,
  envio_gratis_desde numeric(12,2),
  viajes integer NOT NULL DEFAULT 1 CHECK (viajes >= 0), -- unidades de distancia para el cadete
  activa boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ─── Cupones ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tienda_cupones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo text NOT NULL,
  descripcion text,
  tipo text NOT NULL CHECK (tipo IN ('porcentaje', 'monto', 'envio_gratis')),
  valor numeric(12,2) NOT NULL DEFAULT 0 CHECK (valor >= 0),
  minimo numeric(12,2) NOT NULL DEFAULT 0,
  desde date,
  hasta date,
  usos_max integer CHECK (usos_max IS NULL OR usos_max > 0),
  usos integer NOT NULL DEFAULT 0,
  un_uso_por_cliente boolean NOT NULL DEFAULT false,
  activo boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_tienda_cupones_codigo ON tienda_cupones (upper(codigo));

-- ─── Cadetes: acceso por link y posición en vivo ───────────────────────────
ALTER TABLE equipo ADD COLUMN IF NOT EXISTS acceso_token text;
CREATE UNIQUE INDEX IF NOT EXISTS uq_equipo_acceso_token ON equipo(acceso_token) WHERE acceso_token IS NOT NULL;

CREATE TABLE IF NOT EXISTS cadetes_posicion (
  equipo_id uuid PRIMARY KEY REFERENCES equipo(id) ON DELETE CASCADE,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  precision_m double precision,
  rumbo double precision,
  velocidad double precision,
  actualizado_at timestamptz NOT NULL DEFAULT now()
);

-- ─── Pedidos de la tienda ──────────────────────────────────────────────────
CREATE SEQUENCE IF NOT EXISTS tienda_pedidos_numero_seq START 1001;

CREATE TABLE IF NOT EXISTS tienda_pedidos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  numero integer NOT NULL DEFAULT nextval('tienda_pedidos_numero_seq') UNIQUE,
  codigo text NOT NULL UNIQUE,                 -- token público del link de seguimiento
  origen text NOT NULL DEFAULT 'web' CHECK (origen IN ('web', 'mostrador')),
  estado text NOT NULL DEFAULT 'nuevo'
    CHECK (estado IN ('nuevo', 'preparando', 'listo', 'en_camino', 'entregado', 'cancelado')),
  tipo_entrega text NOT NULL CHECK (tipo_entrega IN ('delivery', 'retiro')),
  cliente_nombre text NOT NULL,
  cliente_telefono text NOT NULL,              -- normalizado, solo dígitos
  direccion text,
  referencia text,
  lat double precision,
  lng double precision,
  distancia_km numeric(6,2),
  zona_id uuid REFERENCES tienda_zonas(id) ON DELETE SET NULL,
  zona_nombre text,
  viajes integer NOT NULL DEFAULT 0,           -- congelado de la zona
  subtotal numeric(12,2) NOT NULL,
  descuento numeric(12,2) NOT NULL DEFAULT 0,
  cupon_codigo text,
  envio numeric(12,2) NOT NULL DEFAULT 0,
  total numeric(12,2) NOT NULL,
  medio_pago text NOT NULL CHECK (medio_pago IN ('efectivo', 'transferencia', 'mercadopago')),
  paga_con numeric(12,2),
  pagado boolean NOT NULL DEFAULT false,
  pago_ref text,
  mp_preference_id text,
  nota text,
  notas_internas text,
  cadete_id uuid REFERENCES equipo(id) ON DELETE SET NULL,
  aceptado_at timestamptz,
  listo_at timestamptz,
  salio_at timestamptz,
  entregado_at timestamptz,
  cancelado_at timestamptz,
  cancelado_motivo text,
  fecha_operativa date NOT NULL,               -- noche a la que pertenece (AR)
  pedido_sistema_id uuid REFERENCES pedidos(id) ON DELETE SET NULL, -- volcado a analytics
  importacion_id uuid REFERENCES importaciones(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tienda_pedidos_estado ON tienda_pedidos(estado, created_at);
CREATE INDEX IF NOT EXISTS idx_tienda_pedidos_fecha ON tienda_pedidos(fecha_operativa);
CREATE INDEX IF NOT EXISTS idx_tienda_pedidos_cadete ON tienda_pedidos(cadete_id, fecha_operativa);
CREATE INDEX IF NOT EXISTS idx_tienda_pedidos_tel ON tienda_pedidos(cliente_telefono);

CREATE TABLE IF NOT EXISTS tienda_pedido_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  pedido_id uuid NOT NULL REFERENCES tienda_pedidos(id) ON DELETE CASCADE,
  tienda_producto_id uuid REFERENCES tienda_productos(id) ON DELETE SET NULL,
  producto_id uuid REFERENCES productos(id) ON DELETE SET NULL,
  nombre text NOT NULL,
  precio_unitario numeric(12,2) NOT NULL,      -- precio base efectivo (oferta si había)
  cantidad integer NOT NULL CHECK (cantidad > 0),
  -- [{opcion, item_id, nombre, precio, cantidad, producto_id}] — congelado
  opciones jsonb NOT NULL DEFAULT '[]',
  nota text,
  total numeric(12,2) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tienda_items_pedido ON tienda_pedido_items(pedido_id);

CREATE TABLE IF NOT EXISTS tienda_pedido_eventos (
  id bigserial PRIMARY KEY,
  pedido_id uuid NOT NULL REFERENCES tienda_pedidos(id) ON DELETE CASCADE,
  estado text NOT NULL,
  detalle text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tienda_eventos_pedido ON tienda_pedido_eventos(pedido_id);

-- ─── Rendición de efectivo de cadetes por noche ────────────────────────────
CREATE TABLE IF NOT EXISTS cadetes_rendiciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  equipo_id uuid NOT NULL REFERENCES equipo(id),
  fecha date NOT NULL,
  efectivo_cobrado numeric(12,2) NOT NULL,     -- según pedidos entregados en efectivo
  pago_cadete numeric(12,2) NOT NULL,          -- lo que se le debe por la noche
  rendido numeric(12,2) NOT NULL,              -- lo que efectivamente entregó
  nota text,
  registrado_por uuid REFERENCES usuarios(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (equipo_id, fecha)
);

-- ─── RLS: solo admin con sesión. Lo público pasa por server actions. ───────
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'tienda_config','tienda_categorias','tienda_productos','tienda_opciones',
    'tienda_opcion_items','tienda_producto_opciones','tienda_zonas','tienda_cupones',
    'cadetes_posicion','tienda_pedidos','tienda_pedido_items','tienda_pedido_eventos',
    'cadetes_rendiciones'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = t AND policyname = 'admin_all_' || t) THEN
      EXECUTE format(
        'CREATE POLICY %I ON %I FOR ALL USING (EXISTS (SELECT 1 FROM usuarios u WHERE u.id = auth.uid() AND u.rol = ''admin'' AND u.activo)) WITH CHECK (EXISTS (SELECT 1 FROM usuarios u WHERE u.id = auth.uid() AND u.rol = ''admin'' AND u.activo))',
        'admin_all_' || t, t
      );
    END IF;
  END LOOP;
END $$;

-- ─── Storage: fotos de la carta ────────────────────────────────────────────
INSERT INTO storage.buckets (id, name, public)
VALUES ('tienda', 'tienda', true)
ON CONFLICT (id) DO NOTHING;
