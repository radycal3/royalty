// Tipos compartidos de la tienda propia (cliente + servidor). Sin dependencias.

export type DiaSemana = 0 | 1 | 2 | 3 | 4 | 5 | 6; // 0 = domingo

export type Turno = { desde: string; hasta: string }; // "HH:MM"

export type Horarios = { dias: DiaSemana[]; turnos: Turno[] };

export type TiendaConfig = {
  nombre: string;
  estado_manual: 'auto' | 'abierta' | 'cerrada';
  horarios: Horarios;
  aceptar_fuera_horario: boolean;
  mensaje_cerrado: string;
  whatsapp: string;
  instagram: string | null;
  direccion: string;
  lat: number;
  lng: number;
  minimo_compra: number;
  retiro_habilitado: boolean;
  delivery_habilitado: boolean;
  demora_min: number;
  anuncio_activo: boolean;
  anuncio_titulo: string | null;
  anuncio_texto: string | null;
  pago_efectivo: boolean;
  pago_transferencia: boolean;
  pago_mercadopago: boolean;
  transferencia_alias: string | null;
  transferencia_cbu: string | null;
  transferencia_titular: string | null;
  facebook_pixel: string | null;
  envio_modo: 'ruta' | 'radio';
  envio_max_km: number | null;
  google_activo: boolean; // hay GOOGLE_MAPS_API_KEY en el servidor
  requiere_confirmacion: boolean; // el cliente confirma por WhatsApp antes de marchar
  // 053 — Club Royalty (sellos)
  sellos_activo: boolean;
  sellos_meta: number;          // el pedido N trae el regalo (ej. 7)
  sellos_premios: string[];     // tienda_productos que se pueden elegir de regalo
  sellos_minimo: number;        // subtotal mínimo para que un pedido sume sello
  sellos_desde: string;         // fecha desde la que cuentan los pedidos
  // 046 — paridad con Pedix
  mostrar_stock_desde: number;
  campos_checkout: CampoCheckout[];
  horarios_delivery: Horarios | null; // null = usa el horario general
  horarios_retiro: Horarios | null;
  pausa_hasta: string | null;         // ISO; mientras esté en el futuro, no se toman pedidos
  pausa_motivo: string | null;
  seo_titulo: string | null;
  seo_descripcion: string | null;
  og_imagen: string | null;
};

export type CampoCheckout = {
  id: string;
  etiqueta: string;
  tipo: 'texto' | 'numero' | 'opciones';
  opciones?: string[];
  obligatorio: boolean;
  solo_entregas?: TipoEntrega[] | null;
};

export type CampoExtraValor = { id: string; etiqueta: string; valor: string };

export type Presentacion = {
  id: string;
  nombre: string;
  precio: number;
  precio_oferta: number | null;
  sin_stock: boolean;            // true también si stock === 0
  stock: number | null;          // null = sin control
};

export type Promocion = {
  id: string;
  nombre: string;
  tipo: 'porcentaje' | 'monto' | 'nxm';
  valor: number;
  n: number | null;
  m: number | null;
  aplica: 'todo' | 'categorias' | 'productos';
  ids: string[];
  dias: number[] | null;
  hora_desde: string | null;
  hora_hasta: string | null;
  desde: string | null;
  hasta: string | null;
  solo_entregas: TipoEntrega[] | null;
  no_acumulable_cupon: boolean;
  etiqueta: string | null;
};

export type OpcionItem = {
  id: string;
  nombre: string;
  precio: number;
  sin_stock: boolean;            // true también si stock === 0
  stock: number | null;
};

export type Opcion = {
  id: string;
  nombre: string;
  tipo: 'personalizacion' | 'extra';
  min_sel: number;
  max_sel: number | null;
  permite_cantidad: boolean;
  items: OpcionItem[];
};

export type ProductoTienda = {
  id: string;
  categoria_id: string;
  nombre: string;
  descripcion: string | null;
  precio: number;
  precio_oferta: number | null;
  imagen_url: string | null;
  sin_stock: boolean;
  destacado: boolean;
  etiqueta: string | null;
  opciones: Opcion[];
  // 046
  grupo: string | null;
  solo_entregas: TipoEntrega[] | null;
  solo_pagos: MedioPago[] | null;
  stock: number | null;          // null = sin control
  imagenes: string[];            // galería extra
  presentaciones: Presentacion[]; // vacío = un solo precio
};

export type CategoriaTienda = {
  id: string;
  nombre: string;
  imagen_url: string | null;
  productos: ProductoTienda[];
};

export type Zona = {
  id: string;
  nombre: string;
  radio_km: number;
  costo: number;
  minimo: number;
  envio_gratis_desde: number | null;
  viajes: number;
};

// Lo que viaja del navegador al servidor. El servidor ignora cualquier precio
// que mande el cliente: recalcula todo desde estos ids.
export type Seleccion = { item_id: string; cantidad: number };

export type ItemCarrito = {
  key: string;                 // id local (producto + selecciones + nota)
  producto_id: string;
  cantidad: number;
  selecciones: Seleccion[];
  nota?: string;
  presentacion_id?: string;    // obligatorio si el producto tiene presentaciones
};

export type TipoEntrega = 'delivery' | 'retiro';
export type MedioPago = 'efectivo' | 'transferencia' | 'mercadopago';

export type EstadoPedido = 'nuevo' | 'preparando' | 'listo' | 'en_camino' | 'entregado' | 'cancelado';

export const ESTADOS_LABEL: Record<EstadoPedido, string> = {
  nuevo: 'Recibido',
  preparando: 'En preparación',
  listo: 'Listo',
  en_camino: 'En camino',
  entregado: 'Entregado',
  cancelado: 'Cancelado',
};

export type OpcionCongelada = {
  opcion: string;
  item_id: string;
  nombre: string;
  precio: number;
  cantidad: number;
  producto_id: string | null;
  // true = personalización (se multiplica por la cantidad del producto: 2
  // burgers con bacon extra = 2 bacon). false = complemento (se suma una vez
  // por línea: 2 burgers + nuggets = 1 nuggets). Mismo criterio que Pedix.
  por_unidad: boolean;
};
