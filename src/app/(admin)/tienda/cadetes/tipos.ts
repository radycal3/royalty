export type CadeteAcceso = {
  id: string;
  nombre: string;
  telefono: string | null;
  activo: boolean;
  acceso_token: string | null;
};

export type PosicionCadete = {
  equipo_id: string;
  nombre: string;
  lat: number;
  lng: number;
  actualizado_at: string;
  en_viaje: boolean; // tiene un pedido en camino
};

export type FilaRendicion = {
  equipo_id: string;
  nombre: string;
  entregas: number;
  viajes: number;
  pago: number;
  royals: number;
  efectivo: number;
  saldo: number; // efectivo − pago: lo que tiene que rendir (negativo = hay que pagarle)
  rendicion: { rendido: number; nota: string | null } | null;
};

export type DatosCadetesTienda = {
  fecha: string;
  local: { lat: number; lng: number };
  cadetes: CadeteAcceso[];
  posiciones: PosicionCadete[];
  rendicion: FilaRendicion[];
  tarifa: { base: number; valorViaje: number; viajesPorRoyal: number };
};
