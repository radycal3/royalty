-- 052_rol_tomador.sql
-- Nuevo rol "tomador" (tomador de pedidos): solo ve y opera el centro de
-- pedidos, los cadetes en vivo / rendición y la caja de la noche. El acceso
-- se controla en el middleware y en cada server action (exigirRol).
ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_rol_check;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_rol_check CHECK (rol IN ('admin', 'empleado', 'tomador'));

-- Todo es delivery (los retiros se coordinan por WhatsApp)
UPDATE tienda_config SET retiro_habilitado = false WHERE id = 1;
