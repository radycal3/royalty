export type CuponAdmin = {
  id: string;
  codigo: string;
  descripcion: string | null;
  tipo: 'porcentaje' | 'monto' | 'envio_gratis';
  valor: number;
  minimo: number;
  desde: string | null;
  hasta: string | null;
  usos_max: number | null;
  usos: number;
  un_uso_por_cliente: boolean;
  activo: boolean;
  // derivados
  estado: 'activo' | 'inactivo' | 'vencido' | 'agotado' | 'programado';
  descuento_total: number; // $ descontado en pedidos no cancelados
  pedidos: number;
};

export type CuponInput = Omit<CuponAdmin, 'id' | 'usos' | 'estado' | 'descuento_total' | 'pedidos'> & { id?: string };
