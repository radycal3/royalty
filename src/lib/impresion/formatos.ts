'use client';

// Comanda (cocina, sin precios) y ticket (con precios) en ESC/POS, más una
// página de prueba. Mismo contenido que la versión para imprimir desde el
// navegador (/tienda/pedidos/[id]/imprimir).

import { Ticket, envolver, unir } from './escpos';
import { enviar, leerConfig } from './impresora';
import { nombreComanda, precioLinea, textoPago } from './textos';

export type PedidoImprimible = {
  numero: number;
  created_at: string;
  tipo_entrega: 'delivery' | 'retiro';
  zona_nombre: string | null;
  cliente_nombre: string;
  cliente_telefono: string;
  direccion: string | null;
  referencia: string | null;
  cadete_nombre: string | null;
  orden_ruta?: number | null;
  items: { nombre: string; cantidad: number; total: number; nota: string | null; opciones: { nombre: string; cantidad: number }[] }[];
  nota: string | null;
  campos_extra: { etiqueta: string; valor: string }[];
  subtotal: number;
  descuento: number;
  cupon_codigo: string | null;
  promos: { nombre: string; descuento: number }[];
  envio: number;
  total: number;
  medio_pago: 'efectivo' | 'transferencia' | 'mercadopago';
  paga_con: number | null;
  pagado: boolean;
};

const pesos = (n: number) => '$' + Math.round(n).toLocaleString('es-AR');

function fechaHora(iso: string) {
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

function cabecera(t: Ticket, p: PedidoImprimible, tienda: string, subtitulo: string) {
  t.alinear('centro').negrita().tamano('alto').linea(tienda.toUpperCase()).tamano(1).negrita(false).linea(subtitulo).alinear('izq');
  t.separador();
  t.negrita().tamano(2).texto(`#${p.numero}`).tamano(1).negrita(false);
  const fh = fechaHora(p.created_at);
  t.texto(' '.repeat(Math.max(1, t.ancho - `#${p.numero}`.length * 2 - fh.length)) + fh).salto();
  t.negrita()
    .tamano('alto')
    .linea(p.tipo_entrega === 'delivery' ? `DELIVERY${p.zona_nombre ? ' · ' + p.zona_nombre : ''}` : 'RETIRA EN EL LOCAL')
    .tamano(1);
  t.linea(p.cliente_nombre).negrita(false);
}

// Comanda: 1) cliente  2) pedido (cambios en negativo)  3) cuánto y cómo paga.
export function comanda(p: PedidoImprimible, tienda = 'Royalty Burgers'): Uint8Array {
  const cfg = leerConfig();
  const t = new Ticket(cfg.ancho === 58 ? 32 : 48, cfg.tabla);

  // 1. Cliente
  t.alinear('centro').negrita().linea(`${tienda.toUpperCase()} · COMANDA`).negrita(false).alinear('izq');
  t.negrita().tamano(2).texto(`#${p.numero}`).tamano(1).negrita(false);
  const fh = fechaHora(p.created_at);
  t.texto(' '.repeat(Math.max(1, t.ancho - `#${p.numero}`.length * 2 - fh.length)) + fh).salto();
  t.negrita()
    .tamano('alto')
    .linea(p.tipo_entrega === 'delivery' ? `DELIVERY${p.zona_nombre ? ' · ' + p.zona_nombre : ''}` : 'RETIRA EN EL LOCAL')
    .linea(p.cliente_nombre)
    .tamano(1)
    .negrita(false);
  if (p.tipo_entrega === 'delivery' && p.direccion) t.linea(p.direccion + (p.referencia ? ` (${p.referencia})` : ''));
  t.linea(`Tel: ${p.cliente_telefono.replace(/^549/, '')}`);
  if (p.cadete_nombre) t.linea(`Cadete: ${p.cadete_nombre}${p.orden_ruta ? ` · parada ${p.orden_ruta}` : ''}`);

  // 2. Pedido
  t.separador('=');
  for (const it of p.items) {
    t.negrita().tamano('alto').linea(`${it.cantidad} x ${nombreComanda(it.nombre)}`);
    for (const o of it.opciones) t.barra(`+ ${o.cantidad > 1 ? o.cantidad + ' ' : ''}${o.nombre.toUpperCase()}`);
    if (it.nota) t.barra(`>> ${it.nota.toUpperCase()}`);
    t.tamano(1).alinear('der').linea(precioLinea(it.total, it.cantidad, pesos)).alinear('izq').negrita(false);
  }
  if (p.campos_extra.length || p.nota) {
    t.negrita().tamano('alto');
    for (const c of p.campos_extra) t.barra(`${c.etiqueta}: ${c.valor}`.toUpperCase());
    if (p.nota) t.barra(`NOTA: ${p.nota.toUpperCase()}`);
    t.tamano(1).negrita(false);
  }

  // 3. Cuánto y cómo paga
  t.separador('=');
  if (p.descuento > 0 || p.promos.length) t.columnas2('Descuentos', '-' + pesos(p.descuento + p.promos.reduce((a, x) => a + x.descuento, 0)));
  if (p.tipo_entrega === 'delivery') t.columnas2('Envío', p.envio > 0 ? pesos(p.envio) : 'Gratis');
  t.negrita().tamano(2).columnas2('TOTAL', pesos(p.total)).tamano(1);
  const w = t.ancho;
  const caja = (s: string) => {
    for (const l of envolver(s, w - 4)) {
      const x = l.trim();
      const izq = Math.floor((w - 4 - x.length) / 2);
      t.texto('| ' + ' '.repeat(Math.max(0, izq)) + x + ' '.repeat(Math.max(0, w - 4 - x.length - izq)) + ' |').salto();
    }
  };
  t.linea('+' + '-'.repeat(w - 2) + '+');
  t.tamano('alto');
  caja(textoPago(p));
  t.tamano(1);
  if (p.medio_pago === 'efectivo' && !p.pagado) {
    caja(`COBRAR ${pesos(p.total)}`);
    if (p.paga_con) caja(`Paga con ${pesos(p.paga_con)} · vuelto ${pesos(p.paga_con - p.total)}`);
  }
  t.linea('+' + '-'.repeat(w - 2) + '+');
  t.negrita(false);
  return t.cortar().bytes();
}

export function ticket(p: PedidoImprimible, tienda = 'Royalty Burgers'): Uint8Array {
  const cfg = leerConfig();
  const t = new Ticket(cfg.ancho === 58 ? 32 : 48, cfg.tabla);
  cabecera(t, p, tienda, 'Comprobante no fiscal');
  if (p.direccion) t.linea(p.direccion + (p.referencia ? ` (${p.referencia})` : ''));
  t.linea(`Tel: ${p.cliente_telefono.replace(/^549/, '')}`);
  if (p.cadete_nombre) t.linea(`Cadete: ${p.cadete_nombre}`);
  t.separador();
  for (const it of p.items) {
    t.negrita().columnas2(`${it.cantidad} x ${it.nombre}`, pesos(it.total)).negrita(false);
    for (const o of it.opciones) t.linea(`   + ${o.cantidad > 1 ? o.cantidad + ' ' : ''}${o.nombre}`);
    if (it.nota) t.linea(`   >> ${it.nota}`);
  }
  if (p.nota) t.linea(`Nota: ${p.nota}`);
  t.separador();
  t.columnas2('Subtotal', pesos(p.subtotal));
  if (p.descuento > 0) t.columnas2(`Descuento${p.cupon_codigo ? ' ' + p.cupon_codigo : ''}`, '-' + pesos(p.descuento));
  for (const pr of p.promos) t.columnas2(`Promo ${pr.nombre}`, '-' + pesos(pr.descuento));
  if (p.tipo_entrega === 'delivery') t.columnas2('Envío', p.envio > 0 ? pesos(p.envio) : 'Gratis');
  t.negrita().tamano(2).columnas2('TOTAL', pesos(p.total)).tamano(1).negrita(false);
  const medio = p.medio_pago === 'mercadopago' ? 'MercadoPago' : p.medio_pago === 'efectivo' ? 'Efectivo' : 'Transferencia';
  t.linea(`Pago: ${medio}${p.pagado ? ' (pagado)' : ''}`);
  if (p.medio_pago === 'efectivo' && p.paga_con) t.linea(`Paga con ${pesos(p.paga_con)} · vuelto ${pesos(p.paga_con - p.total)}`);
  t.salto().alinear('centro').linea('¡Gracias por elegirnos!').alinear('izq');
  if (cfg.cajon && p.medio_pago === 'efectivo') t.abrirCajon();
  return t.cortar().bytes();
}

export function paginaPrueba(): Uint8Array {
  const cfg = leerConfig();
  const t = new Ticket(cfg.ancho === 58 ? 32 : 48, cfg.tabla);
  t.alinear('centro').negrita().tamano(2).linea('ROYALTY').tamano(1).negrita(false).linea('Prueba de impresión').alinear('izq');
  t.separador();
  t.linea(`Papel: ${cfg.ancho} mm · ${t.columnas} columnas`);
  t.linea('Acentos: á é í ó ú ñ Ñ ü ¿? ¡!');
  t.negrita().linea('Negrita').negrita(false);
  t.tamano('alto').linea('Doble alto').tamano(1);
  t.tamano(2).linea('Grande').tamano(1);
  t.columnas2('2 x QUEEN Doble + Papas', '$30.000');
  t.separador('=');
  t.alinear('centro').linea('Si leés esto bien, está todo listo 👑');
  return t.cortar().bytes();
}

/** Imprime con la impresora conectada, respetando la cantidad de copias. */
export async function imprimirDirecto(bytes: Uint8Array): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  const copias = Math.min(5, Math.max(1, leerConfig().copias || 1));
  return enviar(copias > 1 ? unir(Array.from({ length: copias }, () => bytes)) : bytes);
}
