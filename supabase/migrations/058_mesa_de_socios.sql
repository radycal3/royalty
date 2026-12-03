-- 058_mesa_de_socios.sql
-- Mesa de socios del Laboratorio: varios especialistas (agentes) analizan los
-- datos reales del negocio, debaten entre ellos y le presentan a Lucas
-- propuestas votadas. Las sesiones corren del lado del servidor por pasos
-- (cada paso es una invocación), así siguen aunque se cierre la pantalla.

CREATE TABLE IF NOT EXISTS mesa_sesiones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo text NOT NULL CHECK (tipo IN ('decision', 'semanal', 'revision')),
  tema text NOT NULL,
  titulo text NOT NULL,
  asientos text[] NOT NULL,
  estado text NOT NULL DEFAULT 'en_curso' CHECK (estado IN ('en_curso', 'terminada', 'error', 'cancelada')),
  plan text[] NOT NULL,
  paso_idx int NOT NULL DEFAULT 0,
  corriendo boolean NOT NULL DEFAULT false,
  latido_at timestamptz,
  run_token text NOT NULL,
  contexto jsonb NOT NULL,
  propuestas jsonb,
  resumen text,
  decisiones_revisadas uuid[],
  error text,
  visto boolean NOT NULL DEFAULT false,
  created_by uuid REFERENCES usuarios(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mesa_intervenciones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sesion_id uuid NOT NULL REFERENCES mesa_sesiones(id) ON DELETE CASCADE,
  orden int NOT NULL,
  paso int NOT NULL,
  fase text NOT NULL,
  asiento text NOT NULL,
  dirigido_a text,
  contenido text NOT NULL DEFAULT '',
  datos jsonb,
  estado text NOT NULL DEFAULT 'listo' CHECK (estado IN ('pendiente', 'escribiendo', 'listo', 'error')),
  herramientas text[] NOT NULL DEFAULT '{}',
  uso jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mesa_sesiones_creada ON mesa_sesiones (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mesa_interv_sesion ON mesa_intervenciones (sesion_id, orden);

ALTER TABLE mesa_sesiones ENABLE ROW LEVEL SECURITY;
ALTER TABLE mesa_intervenciones ENABLE ROW LEVEL SECURITY;

-- Admin-only (análisis financiero en pesos).
CREATE POLICY mesa_sesiones_admin ON mesa_sesiones
  FOR ALL TO authenticated
  USING (public.get_my_rol() = 'admin')
  WITH CHECK (public.get_my_rol() = 'admin');

CREATE POLICY mesa_interv_admin ON mesa_intervenciones
  FOR ALL TO authenticated
  USING (public.get_my_rol() = 'admin')
  WITH CHECK (public.get_my_rol() = 'admin');

-- Seguimiento de lo que se decide en la mesa
ALTER TABLE decisiones_laboratorio
  ADD COLUMN IF NOT EXISTS sesion_id uuid REFERENCES mesa_sesiones(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS metrica text,
  ADD COLUMN IF NOT EXISTS fecha_revision date,
  ADD COLUMN IF NOT EXISTS impacto_estimado numeric(14,2),
  ADD COLUMN IF NOT EXISTS origen text NOT NULL DEFAULT 'laboratorio';

-- Reunión automática al cerrar la semana (se puede apagar desde la mesa)
INSERT INTO configuracion (clave, valor, descripcion)
SELECT 'mesa_auto_semanal', 'true', 'La mesa de socios se reúne sola al cerrar cada semana'
WHERE NOT EXISTS (SELECT 1 FROM configuracion WHERE clave = 'mesa_auto_semanal');
