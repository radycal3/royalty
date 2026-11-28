'use client';

// Efectivo de cadetes por viaje: lo que cada cadete tiene que traer al volver
// y el botón para confirmarlo (sin anotar en papel). También exporta el
// contexto de "pedir confirmación por WhatsApp" para las tarjetas.

import { createContext, useMemo, useState } from 'react';
import { Banknote, Bike, Check, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui';
import { formatPesos } from '@/lib/tienda/calculo';
import type { PedidoTablero } from './actions';

export const ConfirmacionCtx = createContext(true);

const hora = (iso: string) =>
  new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));

/** Resumen de efectivo de un viaje en camino: cuánto cobra y cuánto cambio lleva. */
export function efectivoDelViaje(ps: PedidoTablero[]) {
  const ef = ps.filter((p) => p.medio_pago === 'efectivo' && !p.pagado);
  const cobra = ef.reduce((a, p) => a + p.total, 0);
  const cambio = ef.reduce((a, p) => a + (p.paga_con && p.paga_con > p.total ? p.paga_con - p.total : 0), 0);
  return { cobra, cambio };
}

type GrupoPendiente = { cadeteId: string; nombre: string; pedidos: PedidoTablero[]; total: number };
type GrupoRecibido = { clave: string; nombre: string; pedidos: PedidoTablero[]; monto: number; at: string };

export default function PanelEfectivoCadetes({
  pedidos,
  noche,
  ocupado,
  onRecibir,
  onDeshacer,
}: {
  pedidos: PedidoTablero[];
  noche: string;
  ocupado: boolean;
  onRecibir: (cadeteId: string, ids: string[], monto: number) => void;
  onDeshacer: (ids: string[]) => void;
}) {
  const [montos, setMontos] = useState<Record<string, string>>({});
  const [verRecibidos, setVerRecibidos] = useState(false);

  const { pendientes, recibidos } = useMemo(() => {
    const deNoche = pedidos.filter(
      (p) => p.fecha_operativa === noche && p.estado === 'entregado' && p.tipo_entrega === 'delivery' && p.medio_pago === 'efectivo' && p.cadete_id
    );
    const pend = new Map<string, GrupoPendiente>();
    const rec = new Map<string, GrupoRecibido>();
    for (const p of deNoche) {
      if (!p.efectivo_recibido_at) {
        const g = pend.get(p.cadete_id!) ?? { cadeteId: p.cadete_id!, nombre: p.cadete_nombre ?? 'Cadete', pedidos: [], total: 0 };
        g.pedidos.push(p);
        g.total += p.total;
        pend.set(p.cadete_id!, g);
      } else {
        const k = `${p.cadete_id}|${p.efectivo_recibido_at}`;
        const g = rec.get(k) ?? { clave: k, nombre: p.cadete_nombre ?? 'Cadete', pedidos: [], monto: 0, at: p.efectivo_recibido_at };
        g.pedidos.push(p);
        g.monto += p.efectivo_recibido ?? p.total;
        rec.set(k, g);
      }
    }
    return {
      pendientes: Array.from(pend.values()).sort((a, b) => a.nombre.localeCompare(b.nombre)),
      recibidos: Array.from(rec.values()).sort((a, b) => b.at.localeCompare(a.at)),
    };
  }, [pedidos, noche]);

  if (!pendientes.length && !recibidos.length) return null;

  return (
    <section className="rounded-2xl border border-gold/30 bg-gradient-to-r from-gold-bg/60 via-surface to-surface p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-text-primary">
          <Banknote className="h-4 w-4 text-gold-dark" /> Efectivo para recibir de los cadetes
        </p>
        {recibidos.length > 0 && (
          <button onClick={() => setVerRecibidos((v) => !v)} className="text-xs font-semibold text-brand hover:underline">
            {verRecibidos ? 'Ocultar recibidos' : `Ver recibidos (${recibidos.length})`}
          </button>
        )}
      </div>

      {pendientes.length === 0 ? (
        <p className="text-sm text-text-secondary">Todo el efectivo entregado ya está recibido ✓</p>
      ) : (
        <ul className="space-y-2">
          {pendientes.map((g) => {
            const valor = montos[g.cadeteId] ?? String(Math.round(g.total));
            const monto = Number(valor) || 0;
            const dif = monto - g.total;
            return (
              <li key={g.cadeteId} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface px-3 py-2.5">
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
                    <Bike className="h-4 w-4 text-gold-dark" /> {g.nombre} tiene que volver con {formatPesos(g.total)}
                  </span>
                  <span className="block text-xs text-text-muted">
                    {g.pedidos
                      .sort((a, b) => a.numero - b.numero)
                      .map((p) => `#${p.numero} ${formatPesos(p.total)}`)
                      .join(' · ')}
                  </span>
                </span>
                <span className="relative">
                  <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-text-muted">$</span>
                  <input
                    value={valor ? Number(valor).toLocaleString('es-AR') : ''}
                    onChange={(e) => setMontos((m) => ({ ...m, [g.cadeteId]: e.target.value.replace(/\D/g, '').slice(0, 9) }))}
                    inputMode="numeric"
                    aria-label={`Efectivo recibido de ${g.nombre}`}
                    className="w-32 rounded-lg border border-border bg-surface py-1.5 pl-6 pr-2.5 text-right text-sm tabular-nums focus:border-gold focus:outline-none"
                  />
                </span>
                {dif !== 0 && monto > 0 && (
                  <span className={`text-xs font-semibold ${dif < 0 ? 'text-negative' : 'text-positive'}`}>
                    {dif < 0 ? `Faltan ${formatPesos(-dif)}` : `Sobran ${formatPesos(dif)}`}
                  </span>
                )}
                <Button
                  size="sm"
                  variant="gold"
                  loading={ocupado}
                  disabled={monto <= 0}
                  onClick={() => onRecibir(g.cadeteId, g.pedidos.map((p) => p.id), monto)}
                >
                  <Check className="h-3.5 w-3.5" /> Recibí el efectivo
                </Button>
              </li>
            );
          })}
        </ul>
      )}

      {verRecibidos && recibidos.length > 0 && (
        <ul className="mt-3 space-y-1.5">
          {recibidos.map((g) => (
            <li key={g.clave} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-alt px-3 py-2 text-xs text-text-secondary">
              <span>
                <Check className="mr-1 inline h-3.5 w-3.5 text-positive" strokeWidth={3} />
                Recibido {formatPesos(g.monto)} de {g.nombre} a las {hora(g.at)} · {g.pedidos.map((p) => `#${p.numero}`).join(', ')}
              </span>
              <button
                onClick={() => onDeshacer(g.pedidos.map((p) => p.id))}
                disabled={ocupado}
                className="inline-flex items-center gap-1 font-semibold text-text-muted hover:text-text-primary disabled:opacity-50"
              >
                <Undo2 className="h-3 w-3" /> Deshacer
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
