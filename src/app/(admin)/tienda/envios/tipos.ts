export type ZonaAdmin = {
  id: string;
  nombre: string;
  radio_km: number;
  costo: number;
  minimo: number;
  envio_gratis_desde: number | null;
  viajes: number;
  activa: boolean;
};

export type DatosEnvios = {
  local: { lat: number; lng: number; direccion: string };
  deliveryHabilitado: boolean;
  zonas: ZonaAdmin[];
};

export const COLORES_ZONA = ['#e0a526', '#7cb342', '#2f80ed', '#f2784b', '#d6336c', '#7048e8', '#0ca678', '#868e96'];
