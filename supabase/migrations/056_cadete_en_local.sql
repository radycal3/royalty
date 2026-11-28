-- El cadete avisa que volvió al local (un toque en su app al terminar el
-- recorrido): el panel sabe quién está disponible para el próximo viaje.
ALTER TABLE equipo ADD COLUMN IF NOT EXISTS en_local_at timestamptz;
