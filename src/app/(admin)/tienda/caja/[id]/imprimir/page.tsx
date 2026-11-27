// Comprobante de cierre de caja para impresora térmica de 80 mm (o PDF).

import { notFound } from 'next/navigation';
import { formatPesos } from '@/lib/tienda/calculo';
import { MEDIO_LABEL, TIPO_LABEL, type MedioCaja } from '@/lib/tienda/caja';
import { obtenerTurno } from '../../actions';
import AutoImprimir from '../../../pedidos/[id]/imprimir/AutoImprimir';

export const metadata = { title: 'Cierre de caja', robots: { index: false } };

const fh = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso))
    : '—';

function Fila({ l, v, fuerte }: { l: string; v: string; fuerte?: boolean }) {
  return (
    <div className={`flex justify-between gap-2 ${fuerte ? 'font-bold' : ''}`}>
      <span>{l}</span>
      <span className="tabular-nums">{v}</span>
    </div>
  );
}

export default async function ImprimirCierre({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const data = await obtenerTurno(id);
  if (!data) notFound();
  const { turno: t, movimientos, resumen: r, nombreTienda } = data;
  const medios = t.conteo_medios.medios ?? {};
  const billetes = Object.entries(t.conteo_medios.billetes ?? {}).filter(([, c]) => c > 0);
  const rendiciones = t.conteo_medios.rendiciones ?? [];

  return (
    <>
      <style>{`
        #rb-ticket { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #000; }
        @media print {
          @page { size: 80mm auto; margin: 3mm; }
          html, body { background: #fff !important; }
          body * { visibility: hidden !important; }
          #rb-ticket, #rb-ticket * { visibility: visible !important; }
          #rb-ticket { position: absolute; left: 0; top: 0; width: 74mm; margin: 0; padding: 0; box-shadow: none !important; border: 0 !important; }
          .rb-no-print { display: none !important; }
        }
      `}</style>
      <AutoImprimir />
      <div id="rb-ticket" className="mx-auto w-[74mm] space-y-2 rounded-lg border border-border bg-white p-3 text-[12px] leading-snug shadow-[var(--shadow-card)]">
        <div className="text-center">
          <p className="text-[15px] font-bold tracking-[0.2em]">{nombreTienda.toUpperCase()}</p>
          <p className="text-[11px]">{t.cerrado_at ? 'CIERRE DE CAJA' : 'CAJA ABIERTA (parcial)'}</p>
        </div>
        <div className="border-t border-dashed border-black pt-2">
          <Fila l="Apertura" v={fh(t.abierto_at)} />
          {t.abierto_por_nombre && <Fila l="Abrió" v={t.abierto_por_nombre} />}
          <Fila l="Cierre" v={fh(t.cerrado_at)} />
          {t.cerrado_por_nombre && <Fila l="Cerró" v={t.cerrado_por_nombre} />}
        </div>

        <div className="border-t border-dashed border-black pt-2">
          <p className="font-bold">EFECTIVO</p>
          <Fila l="Saldo inicial" v={formatPesos(r.saldoInicial)} />
          <Fila l="Cobros" v={formatPesos(r.porMedio.efectivo.cobros)} />
          {r.porMedio.efectivo.ingresos > 0 && <Fila l="Ingresos" v={formatPesos(r.porMedio.efectivo.ingresos)} />}
          {r.porMedio.efectivo.propinas > 0 && <Fila l="Propinas" v={formatPesos(r.porMedio.efectivo.propinas)} />}
          {r.rendiciones > 0 && <Fila l="Rendición cadetes" v={formatPesos(r.rendiciones)} />}
          {r.porMedio.efectivo.egresos > 0 && <Fila l="Gastos" v={`-${formatPesos(r.porMedio.efectivo.egresos)}`} />}
          {r.porMedio.efectivo.retiros > 0 && <Fila l="Retiros" v={`-${formatPesos(r.porMedio.efectivo.retiros)}`} />}
          {r.porMedio.efectivo.devoluciones > 0 && <Fila l="Devoluciones" v={`-${formatPesos(r.porMedio.efectivo.devoluciones)}`} />}
          <Fila l="Esperado" v={formatPesos(t.efectivo_esperado ?? r.efectivoEsperado)} fuerte />
          {t.efectivo_contado != null && <Fila l="Contado" v={formatPesos(t.efectivo_contado)} fuerte />}
          {t.diferencia != null && <Fila l={t.diferencia === 0 ? 'Diferencia' : t.diferencia > 0 ? 'Sobrante' : 'Faltante'} v={formatPesos(Math.abs(t.diferencia))} fuerte />}
          {t.deja_para_proximo != null && <Fila l="Queda en caja" v={formatPesos(t.deja_para_proximo)} />}
        </div>

        {billetes.length > 0 && (
          <div className="border-t border-dashed border-black pt-2">
            <p className="font-bold">CONTEO</p>
            {billetes.map(([d, c]) => (
              <Fila key={d} l={`${c} × ${formatPesos(Number(d))}`} v={formatPesos(Number(d) * c)} />
            ))}
          </div>
        )}

        {(['transferencia', 'mercadopago', 'otro'] as MedioCaja[]).some((m) => r.porMedio[m].neto !== 0 || medios[m]) && (
          <div className="border-t border-dashed border-black pt-2">
            <p className="font-bold">DIGITAL</p>
            {(['transferencia', 'mercadopago', 'otro'] as MedioCaja[]).map((m) => {
              const x = medios[m];
              if (!x && r.porMedio[m].neto === 0) return null;
              return (
                <div key={m}>
                  <Fila l={`${MEDIO_LABEL[m]} esperado`} v={formatPesos(x?.esperado ?? r.porMedio[m].neto)} />
                  <Fila l="  real" v={x?.real == null ? 'sin verificar' : formatPesos(x.real)} />
                  {x?.diferencia ? <Fila l="  diferencia" v={formatPesos(x.diferencia)} /> : null}
                </div>
              );
            })}
          </div>
        )}

        {rendiciones.length > 0 && (
          <div className="border-t border-dashed border-black pt-2">
            <p className="font-bold">CADETES</p>
            {rendiciones.map((c) => (
              <Fila key={`${c.equipo_id}-${c.fecha}`} l={`${c.nombre} (cobró ${formatPesos(c.efectivo_cobrado)})`} v={formatPesos(c.rendido)} />
            ))}
          </div>
        )}

        <div className="border-t border-dashed border-black pt-2">
          <p className="font-bold">MOVIMIENTOS ({movimientos.length})</p>
          {movimientos
            .filter((m) => m.tipo !== 'cobro')
            .map((m) => (
              <Fila key={m.id} l={`${TIPO_LABEL[m.tipo]} ${m.motivo ?? ''}`.slice(0, 28)} v={`${['egreso', 'retiro', 'devolucion'].includes(m.tipo) ? '-' : ''}${formatPesos(m.monto)}`} />
            ))}
          <Fila l={`Cobros de pedidos (${movimientos.filter((m) => m.tipo === 'cobro').length})`} v={formatPesos(movimientos.filter((m) => m.tipo === 'cobro').reduce((a, m) => a + m.monto, 0))} />
        </div>

        {t.nota && (
          <div className="border-t border-dashed border-black pt-2">
            <p className="font-bold">NOTA</p>
            <p>{t.nota}</p>
          </div>
        )}
        <p className="pt-2 text-center text-[10px]">Firma: ____________________</p>
      </div>
    </>
  );
}
