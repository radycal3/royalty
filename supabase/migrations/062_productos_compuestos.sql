-- Productos compuestos (ej. una promo = 1 Duque + 1 Queen Doble).
--
-- recetas_componentes: qué productos trae un producto y cuántos.
-- recetas_ajustes: diferencia (+/−) entre la receta final del producto y la
--   suma de las recetas de sus componentes (ej. una sola bolsa por promo).
--
-- La receta de ingredientes del producto compuesto (`recetas`) se sigue
-- guardando entera (componentes + ajustes) y la recalcula la app cada vez que
-- cambia un componente o la receta de uno de ellos. Así, importación, costos,
-- stock y análisis siguen leyendo `recetas` igual que siempre.

CREATE TABLE IF NOT EXISTS recetas_componentes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  producto_id uuid NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
  componente_id uuid NOT NULL REFERENCES productos(id) ON DELETE RESTRICT,
  cantidad integer NOT NULL CHECK (cantidad > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recetas_componentes_unico UNIQUE (producto_id, componente_id),
  CONSTRAINT recetas_componentes_no_si_mismo CHECK (producto_id <> componente_id)
);
CREATE INDEX IF NOT EXISTS idx_recetas_componentes_comp ON recetas_componentes(componente_id);

CREATE TABLE IF NOT EXISTS recetas_ajustes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  producto_id uuid NOT NULL REFERENCES productos(id) ON DELETE CASCADE,
  ingrediente_id uuid NOT NULL REFERENCES ingredientes(id) ON DELETE RESTRICT,
  cantidad numeric NOT NULL,
  CONSTRAINT recetas_ajustes_unico UNIQUE (producto_id, ingrediente_id)
);

ALTER TABLE recetas_componentes ENABLE ROW LEVEL SECURITY;
ALTER TABLE recetas_ajustes ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "admin_full_access" ON recetas_componentes;
CREATE POLICY "admin_full_access" ON recetas_componentes
  FOR ALL USING (EXISTS (SELECT 1 FROM usuarios WHERE id = auth.uid() AND rol = 'admin'));
DROP POLICY IF EXISTS "admin_full_access" ON recetas_ajustes;
CREATE POLICY "admin_full_access" ON recetas_ajustes
  FOR ALL USING (EXISTS (SELECT 1 FROM usuarios WHERE id = auth.uid() AND rol = 'admin'));
