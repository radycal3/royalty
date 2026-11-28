export type ZonaAdmin = {
  id: string;
  nombre: string;
  radio_km: number; // "hasta X km de ruta" (SIN_LIMITE = último tramo abierto)
  costo: number;
  minimo: number;
  envio_gratis_desde: number | null;
  viajes: number;
  activa: boolean;
};

export type DatosEnvios = {
  local: { lat: number; lng: number; direccion: string };
  deliveryHabilitado: boolean;
  modo: 'ruta' | 'radio';
  maxKm: number | null;
  valorViaje: number;
  googleActivo: boolean;
  zonas: ZonaAdmin[];
};

/** Valor guardado en radio_km para el último tramo ("más de X km"). */
export const SIN_LIMITE = 999;

export type TramoInput = { id?: string; hasta: number | null; costo: number; viajes: number; minimo: number; envio_gratis_desde: number | null };

export type PruebaEnvio =
  | { ok: true; km: number; minutos: number | null; fuente: string; tramo: string; costo: number; viajes: number; pagoCadete: number }
  | { ok: false; mensaje: string; km: number | null; fuente: string | null };
