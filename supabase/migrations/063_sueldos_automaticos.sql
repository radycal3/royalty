-- Sueldos semanales automáticos: cada semana operativa (vie–jue) se crea solo
-- el gasto de sueldos con la base (horas y valor hora por puesto + bono).
-- `detalle` guarda ese desglose para poder editar las horas de cada uno.
ALTER TABLE gastos_operativos ADD COLUMN IF NOT EXISTS detalle jsonb;

INSERT INTO configuracion (clave, valor, descripcion) VALUES
  ('sueldos_plantilla',
   '{"bono_pct":20,"puestos":[{"puesto":"Cocinero","horas":18,"valor_hora":5000},{"puesto":"Ayudante de cocina","horas":19,"valor_hora":5000},{"puesto":"Tomador de pedidos","horas":18,"valor_hora":6000}]}',
   'Base de los sueldos semanales automáticos (horas, valor hora y bono %)'),
  ('sueldos_auto_hasta', '2026-11-27', 'Último viernes con sueldos automáticos ya cargados')
ON CONFLICT (clave) DO NOTHING;
