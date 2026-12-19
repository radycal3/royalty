'use client';

import { Fragment, useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { Card } from '@/components/ui';
import { formatPesos } from '@/lib/tienda/calculo';
import { LINKS_CANAL } from '@/lib/tienda/canales';
import { obtenerCanales, type FilaCanal, type ResumenCanales } from './canales';

const PARAMETROS = 'utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.name}}&utm_term={{adset.name}}&utm_content={{ad.name}}';
const ESTADOS: Record<string, string> = { nuevo: 'Nuevo', preparando: 'En cocina', listo: 'Listo', en_camino: 'En camino', entregado: 'Entregado', cancelado: 'Cancelado' };
const TOPE_USD = 3; // costo por venta hasta el que conviene seguir invirtiendo
const usd = (n: number) => `US$ ${n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const celda = 'px-3 py-2.5 text-right tabular-nums';

function Numeros({ f }: { f: FilaCanal }) {
  return (
    <>
      <td className={celda}>{f.personas || '—'}</td>
      <td className={celda}>{f.agregaron || '—'}</td>
      <td className={`${celda} font-semibold text-text-primary`}>{f.pedidos}</td>
      <td className={celda}>{f.nuevos}</td>
      <td className={`${celda} ${f.cancelados ? 'text-negative' : ''}`}>{f.cancelados}</td>
      <td className={`${celda} font-semibold text-text-primary`}>{formatPesos(f.ventas)}</td>
      <td className={celda}>{f.gastoArs == null ? '—' : formatPesos(f.gastoArs)}</td>
      <td className={celda}>
        {f.costoUsd == null || f.costoArs == null ? (
          f.gastoArs != null ? 'Sin ventas' : '—'
        ) : (
          <>
            <span className={`font-semibold ${f.costoUsd <= TOPE_USD ? 'text-positive' : 'text-negative'}`}>{usd(f.costoUsd)}</span>
            <span className="block text-xs text-text-muted">{formatPesos(f.costoArs)}</span>
          </>
        )}
      </td>
    </>
  );
}

function Copiable({ texto }: { texto: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      onClick={() =>
        navigator.clipboard
          .writeText(texto)
          .then(() => {
            setOk(true);
            setTimeout(() => setOk(false), 1500);
          })
          .catch(() => undefined)
      }
      className="shrink-0 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-text-primary hover:border-gold"
    >
      {ok ? 'Copiado' : 'Copiar'}
    </button>
  );
}

export default function VentasPorCanal({ desde, hasta }: { desde: string; hasta: string }) {
  const [d, setD] = useState<ResumenCanales | null>(null);
  const [error, setError] = useState(false);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [origen, setOrigen] = useState('');

  useEffect(() => setOrigen(window.location.origin), []);
  useEffect(() => {
    let vivo = true;
    setError(false);
    obtenerCanales(desde, hasta)
      .then((r) => vivo && setD(r))
      .catch(() => vivo && setError(true));
    return () => {
      vivo = false;
    };
  }, [desde, hasta]);

  const links = [
    ...LINKS_CANAL.map((l) => ({ ruta: `/ir/${l.slug}`, titulo: l.titulo, uso: l.uso })),
    { ruta: '/ir/whatsapp', titulo: 'Botón de WhatsApp en Instagram', uso: 'Abre el chat con "Vengo de Instagram" ya escrito. A esos respondeles con el link /ir/chat.' },
  ];

  return (
    <Card>
      <h2 className="font-display text-2xl text-text-primary">Ventas por canal</h2>
      <p className="mb-4 text-sm text-text-secondary">
        Cada pedido va al último link con el que llegó el cliente en los 7 días previos. Los cancelados no suman. Tocá un canal para ver sus pedidos.
      </p>

      {error && <p className="text-sm text-negative">No se pudieron cargar los canales.</p>}
      {!d && !error && <p className="text-sm text-text-muted">Cargando…</p>}

      {d && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm text-text-secondary">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="px-3 py-2">Canal</th>
                {['Personas', 'Al carrito', 'Pedidos', 'Nuevos', 'Cancelados', 'Ventas', 'Gasto', 'Costo por venta'].map((c) => (
                  <th key={c} className="px-3 py-2 text-right">{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.canales.map((c) => {
                const suyos = d.pedidos.filter((p) => p.canal === c.key);
                return (
                  <Fragment key={c.key}>
                    <tr className="border-b border-border/50">
                      <td className="px-3 py-2.5">
                        <button
                          onClick={() => setAbierto(abierto === c.key ? null : c.key)}
                          aria-expanded={abierto === c.key}
                          className="flex items-center gap-1.5 text-left font-medium text-text-primary"
                        >
                          <ChevronRight size={14} className={`shrink-0 text-text-muted transition-transform ${abierto === c.key ? 'rotate-90' : ''}`} />
                          {c.nombre}
                        </button>
                      </td>
                      <Numeros f={c} />
                    </tr>
                    {c.anuncios.map((a) => (
                      <tr key={a.key} className="border-b border-border/50 bg-surface-alt">
                        <td className="py-2.5 pl-9 pr-3">
                          Anuncio {a.nombre}
                          {a.detalle && <span className="block text-xs text-text-muted">{a.detalle}</span>}
                        </td>
                        <Numeros f={a} />
                      </tr>
                    ))}
                    {abierto === c.key && (
                      <tr className="border-b border-border/50">
                        <td colSpan={9} className="px-3 py-2">
                          {suyos.length === 0 ? (
                            <p className="py-2 text-text-muted">Sin pedidos en este período.</p>
                          ) : (
                            <ul className="max-h-80 divide-y divide-border/50 overflow-y-auto">
                              {suyos.map((p) => (
                                <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
                                  <span>
                                    <span className="font-medium text-text-primary">#{p.numero} {p.cliente}</span>
                                    <span className="block text-xs text-text-muted">
                                      {[p.nuevo ? 'Cliente nuevo' : 'Ya había comprado', p.anuncio && `anuncio ${p.anuncio}`, p.porTelefono && 'reconocido por su teléfono'].filter(Boolean).join(' · ')}
                                    </span>
                                  </span>
                                  <span className={`tabular-nums ${p.estado === 'cancelado' ? 'text-negative' : ''}`}>
                                    {p.fecha.split('-').reverse().slice(0, 2).join('/')} · {formatPesos(p.total)} · {ESTADOS[p.estado] || p.estado}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              <tr className="font-semibold text-text-primary">
                <td className="px-3 py-2.5">Total</td>
                <td colSpan={2} />
                <td className={celda}>{d.total.pedidos}</td>
                <td />
                <td className={celda}>{d.total.cancelados}</td>
                <td className={celda}>{formatPesos(d.total.ventas)}</td>
                <td colSpan={2} />
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-3 text-xs text-text-muted">
        El gasto aparece cuando importás Meta Ads en Gastos y elegís a dónde lleva cada campaña. Solo entran las semanas completas dentro del período. El costo va en verde hasta US$ {TOPE_USD}.
      </p>

      <details className="mt-5 rounded-xl border border-border bg-surface-alt p-4">
        <summary className="cursor-pointer text-sm font-semibold text-text-primary">Tus links para cada lugar</summary>
        <ul className="mt-3 divide-y divide-border/60">
          {links.map((l) => (
            <li key={l.ruta} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-text-primary">{l.titulo}</p>
                <p className="text-xs text-text-secondary">{l.uso}</p>
                <code className="text-xs text-text-muted">{origen.replace(/^https?:\/\//, '')}{l.ruta}</code>
              </div>
              <Copiable texto={`${origen}${l.ruta}`} />
            </li>
          ))}
          <li className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-text-primary">Anuncios de venta directa</p>
              <p className="text-xs text-text-secondary">En Meta, en cada anuncio → Seguimiento → Parámetros de URL.</p>
              <code className="break-all text-xs text-text-muted">{PARAMETROS}</code>
            </div>
            <Copiable texto={PARAMETROS} />
          </li>
        </ul>
      </details>
    </Card>
  );
}
