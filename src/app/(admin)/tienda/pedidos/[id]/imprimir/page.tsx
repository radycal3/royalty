// Comanda / ticket para impresora térmica de 80 mm. Se abre en una pestaña
// nueva desde el centro de pedidos y dispara la impresión sola.

import { notFound } from 'next/navigation';
import { formatPesos } from '@/lib/tienda/calculo';
import { obtenerPedidoImprimir } from '../../actions';
import AutoImprimir, { EsperarEstado } from './AutoImprimir';
import { nombreComanda, precioLinea, textoPago } from '@/lib/impresion/textos';

export const metadata = { title: 'Imprimir pedido', robots: { index: false } };

function hora(iso: string) {
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(iso));
}

export default async function ImprimirPedido({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ formato?: string; si?: string; listo?: string }>;
}) {
  const { id } = await params;
  const { formato, si, listo } = await searchParams;
  // Impresión automática: primero espera un instante a que se guarde el cambio de estado
  if (si && !listo) return <EsperarEstado />;
  const p = await obtenerPedidoImprimir(id);
  if (!p) notFound();
  // ...y solo imprime sola si el pedido llegó (o pasó) a ese estado
  const ORDEN = ['nuevo', 'preparando', 'listo', 'en_camino', 'entregado'];
  const noCambio = !!si && (p.estado === 'cancelado' || ORDEN.indexOf(p.estado) < ORDEN.indexOf(si));
  const ticket = formato === 'ticket';
  const pago = p.medio_pago === 'mercadopago' ? 'MercadoPago' : p.medio_pago === 'efectivo' ? 'Efectivo' : 'Transferencia';

  return (
    <>
      <style>{`
        #rb-ticket { font-family: Arial, Helvetica, sans-serif; color: #000; width: var(--rb-ancho, 46mm); font-weight: 600; overflow-wrap: anywhere; }
        #rb-ticket .rb-ojo { background: #000; color: #fff; border: 2px solid #000; border-radius: 3px; padding: 1px 5px; margin: 2px 0; font-weight: 800; text-transform: uppercase; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        @media print {
          @page { margin: 0; }
          html, body { background: #fff !important; }
          body * { visibility: hidden !important; }
          #rb-ticket, #rb-ticket * { visibility: visible !important; }
          #rb-ticket { position: absolute; left: 0; top: 0; margin: 0; padding: 1mm 1mm 4mm; box-shadow: none !important; border: 0 !important; border-radius: 0 !important; }
          .rb-no-print { display: none !important; }
        }
      `}</style>
      {noCambio && (
        <p className="rb-no-print mb-3 rounded-xl bg-warning-bg px-3 py-2 text-sm text-warning">
          El cambio de estado no se guardó, así que no se imprimió sola. Si igual la querés, tocá Imprimir.
        </p>
      )}
      <AutoImprimir auto={!noCambio} />
      <div className="rb-no-print mb-4 flex flex-wrap items-center gap-3 text-sm text-text-secondary">
        <span>Vista previa · {ticket ? 'Ticket con precios' : 'Comanda para cocina'}</span>
        <a className="font-semibold text-brand hover:underline" href={`?formato=${ticket ? 'comanda' : 'ticket'}`}>
          Ver {ticket ? 'comanda' : 'ticket'}
        </a>
      </div>
      <div id="rb-ticket" className="mx-auto rounded-lg border border-border bg-white p-2 text-[13px] leading-snug shadow-[var(--shadow-card)]">
        <div className="text-center">
          <p className="text-[14px] font-bold tracking-[0.06em]">{p.nombreTienda.toUpperCase()}</p>
          <p className="text-[12px]">{ticket ? 'Comprobante no fiscal' : 'COMANDA'}</p>
        </div>
        <div className="my-2 border-t border-dashed border-black" />
        <div className="flex items-baseline justify-between">
          <span className="text-[22px] font-bold">#{p.numero}</span>
          <span>{hora(p.created_at)}</span>
        </div>
        <p className="text-[14px] font-bold uppercase">{p.tipo_entrega === 'delivery' ? `DELIVERY · ${p.zona_nombre ?? ''}` : 'RETIRA EN LOCAL'}</p>
        <p className={ticket ? 'font-semibold' : 'text-[14px] font-bold'}>{p.cliente_nombre}</p>
        {(ticket || p.tipo_entrega === 'delivery') && p.direccion && (
          <p>
            {p.direccion}
            {p.referencia ? ` (${p.referencia})` : ''}
          </p>
        )}
        <p>Tel: {p.cliente_telefono.replace(/^549/, '')}</p>
        {p.cadete_nombre && (
          <p>
            Cadete: {p.cadete_nombre}
            {p.orden_ruta ? ` · parada ${p.orden_ruta}` : ''}
          </p>
        )}
        <div className={ticket ? 'my-2 border-t border-dashed border-black' : 'my-2 border-t-[3px] border-black'} />
        {p.items.map((it) => (
          <div key={it.id} className="mb-1.5">
            <div className="flex justify-between gap-2">
              <span className={ticket ? 'font-semibold' : 'text-[15px] font-bold'}>
                {it.cantidad} x {ticket ? it.nombre : nombreComanda(it.nombre)}
              </span>
              {ticket && <span className="whitespace-nowrap">{formatPesos(it.total)}</span>}
            </div>
            {it.opciones.map((o, i) => (
              <p key={i} className={ticket ? 'pl-3' : 'rb-ojo text-[15px]'}>
                + {o.cantidad > 1 ? `${o.cantidad} ` : ''}
                {o.nombre}
              </p>
            ))}
            {it.nota && <p className={ticket ? 'pl-3 italic' : 'rb-ojo text-[15px]'}>» {it.nota}</p>}
            {!ticket && <p className="text-right text-[14px] font-bold">{precioLinea(it.total, it.cantidad, formatPesos)}</p>}
          </div>
        ))}

        {p.campos_extra.length > 0 && (
          <>
            <div className="my-2 border-t border-dashed border-black" />
            {p.campos_extra.map((c) => (
              <p key={c.etiqueta} className={ticket ? '' : 'rb-ojo text-[14px]'}>
                {c.etiqueta}: {c.valor}
              </p>
            ))}
          </>
        )}

        {p.nota && (
          <>
            <div className="my-2 border-t border-dashed border-black" />
            <p className={ticket ? '' : 'rb-ojo text-[16px]'}>NOTA: {p.nota}</p>
          </>
        )}

        {ticket && (
          <>
            <div className="my-2 border-t border-dashed border-black" />
            <div className="flex justify-between">
              <span>Subtotal</span>
              <span>{formatPesos(p.subtotal)}</span>
            </div>
            {p.descuento > 0 && (
              <div className="flex justify-between">
                <span>Descuento{p.cupon_codigo ? ` ${p.cupon_codigo}` : ''}</span>
                <span>-{formatPesos(p.descuento)}</span>
              </div>
            )}
            {p.promos.map((pr) => (
              <div key={pr.nombre} className="flex justify-between">
                <span>Promo {pr.nombre}</span>
                <span>-{formatPesos(pr.descuento)}</span>
              </div>
            ))}
            {p.tipo_entrega === 'delivery' && (
              <div className="flex justify-between">
                <span>Envío</span>
                <span>{p.envio > 0 ? formatPesos(p.envio) : 'Gratis'}</span>
              </div>
            )}
            <div className="mt-1 flex justify-between text-[15px] font-bold">
              <span>TOTAL</span>
              <span>{formatPesos(p.total)}</span>
            </div>
            <p className="mt-1">
              Pago: {pago}
              {p.pagado ? ' (PAGADO)' : ''}
            </p>
            {p.medio_pago === 'efectivo' && p.paga_con && (
              <p>
                Paga con {formatPesos(p.paga_con)} · Vuelto {formatPesos(p.paga_con - p.total)}
              </p>
            )}
            <div className="my-2 border-t border-dashed border-black" />
            <p className="text-center">¡Gracias por elegir Royalty! 👑</p>
          </>
        )}
        {!ticket && (
          <>
            <div className="my-2 border-t-[3px] border-black" />
            {(p.descuento > 0 || p.promos.length > 0) && (
              <div className="flex justify-between">
                <span>Descuentos</span>
                <span>-{formatPesos(p.descuento + p.promos.reduce((a, x) => a + x.descuento, 0))}</span>
              </div>
            )}
            {p.tipo_entrega === 'delivery' && (
              <div className="flex justify-between">
                <span>Envío</span>
                <span>{p.envio > 0 ? formatPesos(p.envio) : 'Gratis'}</span>
              </div>
            )}
            <div className="flex justify-between text-[18px] font-bold">
              <span>TOTAL</span>
              <span>{formatPesos(p.total)}</span>
            </div>
            <div className="mt-2 rounded-lg border-[3px] border-black px-2 py-1.5 text-center font-bold">
              <p className="text-[16px] tracking-wide">{textoPago(p)}</p>
              {p.medio_pago === 'efectivo' && !p.pagado && (
                <>
                  <p className="text-[14px]">COBRAR {formatPesos(p.total)}</p>
                  {p.paga_con && (
                    <p className="text-[13px]">
                      Paga con {formatPesos(p.paga_con)} · vuelto {formatPesos(p.paga_con - p.total)}
                    </p>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}
