import type { TiendaConfig } from '@/lib/tienda/tipos';

export type ConfigTiendaAdmin = {
  config: TiendaConfig;
  mpCredenciales: boolean; // MP_ACCESS_TOKEN cargado en el servidor
};
