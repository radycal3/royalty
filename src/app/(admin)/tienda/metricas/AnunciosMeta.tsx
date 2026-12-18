'use client';

import { useEffect, useState } from 'react';
import { Card } from '@/components/ui';
import { formatPesos } from '@/lib/tienda/calculo';
import { obtenerAnuncios, type ResumenAnuncios } from './anuncios';

const PARAMETROS = 'utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.name}}&utm_term={{adset.name}}&utm_content={{ad.name}}';
const ESTADOS: Record<string, string> = { nuevo: 'Nuevo', preparando: 'En cocina', listo: 'Listo', en_camino: 'En camino', entregado: 'Entregado', cancelado: 'Cancelado' };

export default function AnunciosMeta({ desde, hasta }: { desde: string; hasta: string }) {
  const [d, setD] = useState<ResumenAnuncios | null>(null);
  const [error, setError] = useState(false);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    let vivo = true;
    setError(false);
    obtenerAnuncios(desde, hasta)
      .then((r) => vivo && setD(r))
      .catch(() => vivo && setError(true));
    return () => {
      vivo = false;
    };
  }, [desde, hasta]);

  const etiquetados = d?.filas.filter((f) => !f.sinEtiqueta) ?? [];
  const conGasto = etiquetados.filter((f) => f.gasto != null);
  const suma = (k: 'visitantes' | 'agregaron' | 'compraron' | 'pedidos' | 'ventas') => etiquetados.reduce((a, f) => a + f[k], 0);
  const gasto = conGasto.reduce((a, f) => a + (f.gasto || 0), 0);
  const pedidosConGasto = conGasto.reduce((a, f) => a + f.pedidos, 0);
  const celda = 'px-3 py-2 text-right tabular-nums';

  return (
    <Card>
      <h2 className="font-display text-2xl text-text-primary">Ventas por anuncio de Meta</h2>
      <p className="mb-4 text-sm text-text-secondary">
        Quiénes llegaron desde un anuncio, agregaron al carrito y terminaron comprando. Cuenta los pedidos reales sin cancelados, hasta {d?.ventanaDias ?? 7} días después del clic.
      </p>

      {error && <p className="text-sm text-negative">No se pudieron cargar los anuncios.</p>}
      {!d && !error && <p className="text-sm text-text-muted">Cargando…</p>}

      {d && (
        <>
          {d.filas.length === 0 ? (
            <p className="text-sm text-text-muted">Todavía no llegó nadie desde un anuncio en este período.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border text-left">
                    <th className="px-3 py-2">Anuncio</th>
                    {['Personas', 'Al carrito', 'Compraron', 'Pedidos', 'Ventas', 'Gasto', 'Costo por venta'].map((c) => (
                      <th key={c} className="px-3 py-2 text-right">{c}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {d.filas.map((f) => (
                    <tr key={`${f.sinEtiqueta}|${f.campana}|${f.conjunto}|${f.anuncio}`} className="border-b border-border/50 last:border-0">
                      <td className="px-3 py-2">
                        {f.sinEtiqueta ? (
                          <span className="text-text-muted">Facebook/Instagram sin etiqueta (puede no ser un anuncio)</span>
                        ) : (
                          <>
                            <span className="font-medium text-text-primary">{f.anuncio || 'Anuncio sin nombre'}</span>
                            <span className="block text-xs text-text-muted">{[f.campana, f.conjunto].filter(Boolean).join(' · ')}</span>
                          </>
                        )}
                      </td>
                      <td className={celda}>{f.visitantes}</td>
                      <td className={celda}>{f.agregaron}</td>
                      <td className={celda}>
                        {f.compraron}
                        {f.agregaron > 0 && <span className="ml-1 text-xs text-text-muted">({Math.round((f.compraron / f.agregaron) * 100)}%)</span>}
                      </td>
                      <td className={celda}>{f.pedidos}</td>
                      <td className={celda}>{formatPesos(f.ventas)}</td>
                      <td className={celda}>{f.gasto == null ? '—' : formatPesos(f.gasto)}</td>
                      <td className={`${celda} font-semibold`}>{f.gasto != null && f.pedidos > 0 ? formatPesos(Math.round(f.gasto / f.pedidos)) : '—'}</td>
                    </tr>
                  ))}
                  {etiquetados.length > 1 && (
                    <tr className="border-t border-border font-semibold">
                      <td className="px-3 py-2">Total anuncios</td>
                      <td className={celda}>{suma('visitantes')}</td>
                      <td className={celda}>{suma('agregaron')}</td>
                      <td className={celda}>{suma('compraron')}</td>
                      <td className={celda}>{suma('pedidos')}</td>
                      <td className={celda}>{formatPesos(suma('ventas'))}</td>
                      <td className={celda}>{conGasto.length ? formatPesos(gasto) : '—'}</td>
                      <td className={celda}>{pedidosConGasto > 0 ? formatPesos(Math.round(gasto / pedidosConGasto)) : '—'}</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {d.pedidos.length > 0 && (
            <details className="mt-4">
              <summary className="cursor-pointer text-sm font-semibold text-text-primary">Ver los {d.pedidos.length} pedidos</summary>
              <ul className="mt-2 max-h-80 divide-y divide-border/50 overflow-y-auto text-sm">
                {d.pedidos.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
                    <span>
                      <span className="font-medium text-text-primary">#{p.numero} {p.cliente}</span>
                      <span className="block text-xs text-text-muted">{p.origen}</span>
                    </span>
                    <span className={`tabular-nums ${p.estado === 'cancelado' ? 'text-negative' : 'text-text-secondary'}`}>
                      {p.fecha.split('-').reverse().slice(0, 2).join('/')} · {formatPesos(p.total)} · {ESTADOS[p.estado] || p.estado}
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className="mt-5 rounded-xl border border-border bg-surface-alt p-3 text-xs text-text-secondary">
            <p>
              Para que cada venta quede con su anuncio, pegá esto en Meta, en el anuncio → Seguimiento → <strong>Parámetros de URL</strong>:
            </p>
            <code className="mt-2 block break-all rounded-lg bg-surface px-2 py-1.5 text-text-primary">{PARAMETROS}</code>
            <button
              onClick={() => navigator.clipboard.writeText(PARAMETROS).then(() => setCopiado(true)).catch(() => undefined)}
              className="mt-2 font-semibold text-gold-dark hover:underline"
            >
              {copiado ? 'Copiado' : 'Copiar'}
            </button>
            <p className="mt-2">
              El gasto sale de lo que importás en Gastos → Importar Meta Ads: suma las semanas que empiezan dentro del período elegido y lo cruza por nombre de conjunto y anuncio.
            </p>
          </div>
        </>
      )}
    </Card>
  );
}
