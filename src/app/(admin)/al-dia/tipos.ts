// Constantes y tipos compartidos de Ponerse al día (fuera del archivo
// 'use server', que solo puede exportar funciones async).

export type CategoriaLote = 'sueldos' | 'servicios' | 'packaging' | 'impuestos' | 'otros';

export const CATEGORIAS_LOTE: { key: CategoriaLote; label: string; tipo: 'fijo' | 'variable' }[] = [
  { key: 'sueldos', label: 'Sueldos', tipo: 'fijo' },
  { key: 'servicios', label: 'Servicios', tipo: 'variable' },
  { key: 'packaging', label: 'Packaging', tipo: 'variable' },
  { key: 'impuestos', label: 'Impuestos', tipo: 'fijo' },
  { key: 'otros', label: 'Otros', tipo: 'variable' },
];

