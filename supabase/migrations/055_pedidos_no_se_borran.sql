-- Pedidos reales: nunca se borran y toda cancelación lleva motivo.
-- Es una garantía de la base (vale para cualquier pantalla o script, no solo
-- para el panel): así nadie puede ocultar un pedido o su cancelación.

ALTER TABLE tienda_pedidos ADD COLUMN IF NOT EXISTS cancelado_por uuid REFERENCES usuarios(id) ON DELETE SET NULL;

-- Cancelado ⇒ con motivo
ALTER TABLE tienda_pedidos DROP CONSTRAINT IF EXISTS tienda_pedidos_cancelado_con_motivo;
ALTER TABLE tienda_pedidos ADD CONSTRAINT tienda_pedidos_cancelado_con_motivo
  CHECK (estado <> 'cancelado' OR length(btrim(coalesce(cancelado_motivo, ''))) > 0);

CREATE OR REPLACE FUNCTION tienda_pedidos_proteger() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Se permiten: pedidos de prueba, y la vuelta atrás de un alta que falló
    -- a medias (recién creado y sin productos cargados).
    IF OLD.es_prueba THEN
      RETURN OLD;
    END IF;
    IF OLD.created_at > now() - interval '2 minutes'
       AND NOT EXISTS (SELECT 1 FROM tienda_pedido_items i WHERE i.pedido_id = OLD.id) THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'Los pedidos no se borran: cancelalo indicando el motivo (pedido #%)', OLD.numero
      USING ERRCODE = 'P0001';
  END IF;

  -- UPDATE: un pedido real no puede pasar a "prueba" (se borraría)
  IF NOT OLD.es_prueba AND NEW.es_prueba THEN
    RAISE EXCEPTION 'Un pedido real no se puede marcar como prueba' USING ERRCODE = 'P0001';
  END IF;
  -- Una cancelación no se deshace ni se le cambia el motivo
  IF OLD.estado = 'cancelado' AND NOT OLD.es_prueba THEN
    IF NEW.estado <> 'cancelado' THEN
      RAISE EXCEPTION 'Un pedido cancelado no se puede reabrir (pedido #%)', OLD.numero USING ERRCODE = 'P0001';
    END IF;
    IF NEW.cancelado_motivo IS DISTINCT FROM OLD.cancelado_motivo
       OR NEW.cancelado_at IS DISTINCT FROM OLD.cancelado_at
       OR NEW.cancelado_por IS DISTINCT FROM OLD.cancelado_por THEN
      RAISE EXCEPTION 'El motivo de una cancelación no se puede modificar' USING ERRCODE = 'P0001';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS tienda_pedidos_proteger ON tienda_pedidos;
CREATE TRIGGER tienda_pedidos_proteger
  BEFORE UPDATE OR DELETE ON tienda_pedidos
  FOR EACH ROW EXECUTE FUNCTION tienda_pedidos_proteger();

-- Los productos y el historial de un pedido real tampoco se borran por fuera
-- (editar un pedido sí puede quitar líneas: eso queda en el historial).
CREATE OR REPLACE FUNCTION tienda_eventos_proteger() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM tienda_pedidos p WHERE p.id = OLD.pedido_id AND NOT p.es_prueba) THEN
    RAISE EXCEPTION 'El historial de un pedido no se borra' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RETURN NEW;
  END IF;
  RETURN OLD;
END $$;

DROP TRIGGER IF EXISTS tienda_eventos_proteger ON tienda_pedido_eventos;
CREATE TRIGGER tienda_eventos_proteger
  BEFORE DELETE OR UPDATE ON tienda_pedido_eventos
  FOR EACH ROW EXECUTE FUNCTION tienda_eventos_proteger();
