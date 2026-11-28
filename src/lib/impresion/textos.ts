// Textos compartidos entre la comanda ESC/POS y la del navegador (sin 'use client').

type Pago = { medio_pago: 'efectivo' | 'transferencia' | 'mercadopago'; pagado: boolean };
type ConCambios = { items: { nota: string | null; opciones: unknown[] }[]; nota: string | null; campos_extra: unknown[] };

/** Cómo paga, en una línea clara (va dentro del recuadro de la comanda). */
export function textoPago(p: Pago): string {
  if (p.medio_pago === 'efectivo') return 'EFECTIVO';
  if (p.medio_pago === 'mercadopago') return p.pagado ? 'MERCADOPAGO · PAGADO' : 'MERCADOPAGO · SIN PAGAR';
  return p.pagado ? 'TRANSFERENCIA · PAGADO' : 'TRANSFERENCIA · VER COMPROBANTE';
}

export function tieneCambios(p: ConCambios): boolean {
  return p.items.some((it) => it.opciones.length > 0 || !!it.nota) || !!p.nota || p.campos_extra.length > 0;
}

