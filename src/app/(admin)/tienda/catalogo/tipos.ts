// Tipos del editor de catálogo de la tienda (fuera del archivo 'use server').

export type CategoriaAdmin = {
  id: string;
  nombre: string;
  imagen_url: string | null;
  orden: number;
  activa: boolean;
  cantidad_productos: number;
};

export type ProductoAdmin = {
  id: string;
  categoria_id: string;
  nombre: string;
  descripcion: string | null;
  precio: number;
  precio_oferta: number | null;
  imagen_url: string | null;
  activo: boolean;
  sin_stock: boolean;
  destacado: boolean;
  etiqueta: string | null;
  orden: number;
  producto_id: string | null;
  opcion_ids: string[]; // en orden
  // 046
  grupo: string | null;
  solo_entregas: ('delivery' | 'retiro')[] | null;
  solo_pagos: ('efectivo' | 'transferencia' | 'mercadopago')[] | null;
  stock: number | null; // null = sin control
  imagenes: string[];
  presentaciones: PresentacionAdmin[]; // vacío = un solo precio
};

export type PresentacionAdmin = {
  id?: string; // sin id = nueva
  nombre: string;
  precio: number;
  precio_oferta: number | null;
  sin_stock: boolean;
  stock: number | null;
  activa: boolean;
  producto_id_sistema: string | null;
};

export type OpcionItemAdmin = {
  id?: string; // sin id = nuevo
  nombre: string;
  precio: number;
  activo: boolean;
  sin_stock: boolean;
  producto_id: string | null;
  stock: number | null;
};

export type OpcionAdmin = {
  id: string;
  nombre: string;
  tipo: 'personalizacion' | 'extra';
  min_sel: number;
  max_sel: number | null;
  permite_cantidad: boolean;
  orden: number;
  items: OpcionItemAdmin[];
  usada_en: string[]; // nombres de productos
};

export type ProductoSistema = { id: string; nombre: string; categoria: string };

export type CatalogoAdmin = {
  categorias: CategoriaAdmin[];
  productos: ProductoAdmin[];
  opciones: OpcionAdmin[];
  productosSistema: ProductoSistema[];
  promociones: PromocionAdmin[];
  mostrarStockDesde: number;
};

export type PromocionAdmin = {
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
  solo_entregas: ('delivery' | 'retiro')[] | null;
  no_acumulable_cupon: boolean;
  etiqueta: string | null;
  activa: boolean;
  orden: number;
};

export type PromocionInput = Omit<PromocionAdmin, 'id' | 'orden'> & { id?: string };

// Edición masiva: solo los campos que cambiaron
export type CambioProducto = {
  id: string;
  precio?: number;
  precio_oferta?: number | null;
  activo?: boolean;
  sin_stock?: boolean;
  stock?: number | null;
  categoria_id?: string;
};
export type CambioPresentacion = {
  id: string;
  precio?: number;
  precio_oferta?: number | null;
  sin_stock?: boolean;
  stock?: number | null;
  activa?: boolean;
};
export type CambiosMasivos = { productos: CambioProducto[]; presentaciones: CambioPresentacion[] };

export type ProductoInput = Omit<ProductoAdmin, 'id' | 'orden'> & { id?: string };
export type OpcionInput = Omit<OpcionAdmin, 'id' | 'orden' | 'usada_en'> & { id?: string };
export type CategoriaInput = { id?: string; nombre: string; imagen_url: string | null; activa: boolean };

export type Resultado<T = undefined> = { ok: true; data?: T } | { ok: false; mensaje: string };

export type CtxCatalogo = {
  catalogo: CatalogoAdmin;
  recargar: () => Promise<void>;
  toast: (m: string, t?: 'success' | 'error') => void;
  subir: (file: File, carpeta?: 'productos' | 'categorias') => Promise<string | null>;
};
