'use client';

// Efectivo de cadetes: lo que cada cadete tiene que traer al volver al local.
// Mientras siga en la calle con entregas pendientes solo se informa cuánto
// lleva; se pide recién cuando terminó todo el recorrido. También exporta el
// contexto de "pedir confirmación por WhatsApp" para las tarjetas.

import { createContext, useMemo, useState } from 'react';
import { Banknote, Bike, Check, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui';
import { formatPesos } from '@/lib/tienda/calculo';
import type { CadeteActivo, PedidoTablero } from './actions';

// Pasados estos minutos desde la última entrega, el efectivo sin rendir se marca en rojo
const MIN_ALERTA = 20;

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

type GrupoPendiente = {
  cadeteId: string;
  nombre: string;
  pedidos: PedidoTablero[];
  total: number;
  /** entregas que le quedan en la calle */
  quedan: number;
  /** efectivo que todavía va a cobrar en esas entregas */
  porCobrar: number;
};
type GrupoRecibido = { clave: string; nombre: string; pedidos: PedidoTablero[]; monto: number; at: string; propina: number; cambio: number };

export default function PanelEfectivoCadetes({
  pedidos,
  cadetes = [],
  ahora = Date.now(),
  noche,
  ocupado,
  onRecibir,
  onDeshacer,
}: {
  pedidos: PedidoTablero[];
  cadetes?: CadeteActivo[];
  ahora?: number;
  noche: string;
  ocupado: boolean;
  onRecibir: (cadeteId: string, ids: string[], monto: number, propina: number | null) => void;
  onDeshacer: (ids: string[]) => void;
}) {
  const [montos, setMontos] = useState<Record<string, string>>({});
  const [propinas, setPropinas] = useState<Record<string, string>>({});
  const [verRecibidos, setVerRecibidos] = useState(false);

  const { pendientes, recibidos } = useMemo(() => {
    const deNoche = pedidos.filter(
      (p) => p.fecha_operativa === noche && p.estado === 'entregado' && p.tipo_entrega === 'delivery' && p.medio_pago === 'efectivo' && p.cadete_id
    );
    // Recorrido activo de cada cadete (lote de los pedidos que siguen en la calle)
    const enCalle = new Map<string, { lote: string | null; quedan: number; porCobrar: number }>();
    for (const p of pedidos) {
      if (p.estado !== 'en_camino' || !p.cadete_id) continue;
      const c = enCalle.get(p.cadete_id) ?? { lote: p.ruta_lote, quedan: 0, porCobrar: 0 };
      c.lote = c.lote ?? p.ruta_lote;
      c.quedan++;
      if (p.medio_pago === 'efectivo' && !p.pagado) c.porCobrar += p.total;
      enCalle.set(p.cadete_id, c);
    }
    const pend = new Map<string, GrupoPendiente>();
    const rec = new Map<string, GrupoRecibido>();
    for (const p of deNoche) {
      if (!p.efectivo_recibido_at) {
        // Entregado dentro del recorrido que todavía no terminó → lo trae al volver.
        // De una vuelta anterior (otro lote) → ya lo puede entregar.
        const calle = enCalle.get(p.cadete_id!);
        const enRuta = !!calle && (!calle.lote || !p.ruta_lote || p.ruta_lote === calle.lote);
        const k = `${p.cadete_id}|${enRuta ? 'ruta' : 'vuelta'}`;
        const g = pend.get(k) ?? {
          cadeteId: p.cadete_id!,
          nombre: p.cadete_nombre ?? 'Cadete',
          pedidos: [],
          total: 0,
          quedan: enRuta ? calle!.quedan : 0,
          porCobrar: enRuta ? calle!.porCobrar : 0,
        };
        g.pedidos.push(p);
        g.total += p.total;
        pend.set(k, g);
      } else {
        const k = `${p.cadete_id}|${p.efectivo_recibido_at}`;
        const g = rec.get(k) ?? { clave: k, nombre: p.cadete_nombre ?? 'Cadete', pedidos: [], monto: 0, at: p.efectivo_recibido_at, propina: 0, cambio: 0 };
        g.pedidos.push(p);
        g.monto += p.efectivo_recibido ?? p.total;
        g.propina += p.efectivo_propina ?? 0;
        g.cambio += p.efectivo_cambio ?? 0;
        rec.set(k, g);
      }
    }
    return {
      // Primero los que ya volvieron (hay que recibirles la plata)
      pendientes: Array.from(pend.values()).sort((a, b) => Number(a.quedan > 0) - Number(b.quedan > 0) || a.nombre.localeCompare(b.nombre)),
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
            if (g.quedan > 0) {
              return (
                <li key={`${g.cadeteId}-ruta`} className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border bg-surface/70 px-3 py-2.5">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
                      <Bike className="h-4 w-4 text-brand" /> {g.nombre} sigue en ruta
                      <span className="rounded-full bg-brand/10 px-2 py-0.5 text-[11px] font-semibold text-brand">
                        le queda{g.quedan === 1 ? '' : 'n'} {g.quedan} entrega{g.quedan === 1 ? '' : 's'}
                      </span>
                    </span>
                    <span className="block text-xs text-text-muted">
                      Lleva cobrados {formatPesos(g.total)}
                      {g.porCobrar > 0 ? ` y cobra ${formatPesos(g.porCobrar)} más` : ''}. Te lo entrega todo junto al terminar el recorrido
                      {' '}({formatPesos(g.total + g.porCobrar)}).
                    </span>
                  </span>
                </li>
              );
            }
            const estado = cadetes.find((c) => c.id === g.cadeteId)?.estado;
            const ultima = g.pedidos.reduce((a, p) => (p.entregado_at && p.entregado_at > a ? p.entregado_at : a), '');
            const hace = ultima ? Math.max(0, Math.floor((ahora - new Date(ultima).getTime()) / 60000)) : 0;
            const tarde = hace >= MIN_ALERTA;
            const titulo =
              estado === 'en_local'
                ? `${g.nombre} volvió al local: recibile ${formatPesos(g.total)}`
                : estado === 'en_ruta'
                  ? `${g.nombre} salió de nuevo sin rendir la vuelta anterior: ${formatPesos(g.total)}`
                  : `${g.nombre} terminó su recorrido y vuelve con ${formatPesos(g.total)}`;
            // El monto tipeado vale solo para este grupo de pedidos: si llega una
            // vuelta nueva, vuelve a proponer el total correcto
            const claveMonto = `${g.cadeteId}|${g.pedidos.map((p) => p.id).sort().join(',')}`;
            const valor = montos[claveMonto] ?? String(Math.round(g.total));
            const monto = Number(valor) || 0;
            const dif = monto - g.total;
            // Si trae de más: cuánto es propina (por defecto todo) y el resto es cambio
            const propinaTxt = propinas[claveMonto] ?? String(Math.max(0, dif));
            const propina = Math.min(Math.max(0, dif), Number(propinaTxt) || 0);
            const cambio = Math.max(0, dif) - propina;
            return (
              <li
                key={g.cadeteId}
                className={`flex flex-wrap items-center gap-3 rounded-xl border px-3 py-2.5 ${
                  tarde || estado === 'en_ruta' ? 'border-negative/40 bg-negative-bg/40' : estado === 'en_local' ? 'border-gold bg-gold-bg/50' : 'border-border bg-surface'
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
                    <Bike className="h-4 w-4 text-gold-dark" /> {titulo}
                    {tarde && (
                      <span className="rounded-full bg-negative px-2 py-0.5 text-[11px] font-semibold text-white">hace {hace}′ sin rendir</span>
                    )}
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
                    onChange={(e) => setMontos((m) => ({ ...m, [claveMonto]: e.target.value.replace(/\D/g, '').slice(0, 9) }))}
                    inputMode="numeric"
                    aria-label={`Efectivo recibido de ${g.nombre}`}
                    className="w-32 rounded-lg border border-border bg-surface py-1.5 pl-6 pr-2.5 text-right text-sm tabular-nums focus:border-gold focus:outline-none"
                  />
                </span>
                {dif < 0 && monto > 0 && <span className="text-xs font-semibold text-negative">Faltan {formatPesos(-dif)}</span>}
                <Button
                  size="sm"
                  variant="gold"
                  loading={ocupado}
                  disabled={monto <= 0}
                  onClick={() => onRecibir(g.cadeteId, g.pedidos.map((p) => p.id), monto, dif > 0 ? propina : null)}
                >
                  <Check className="h-3.5 w-3.5" /> Recibí el efectivo
                </Button>
                {dif > 0 && (
                  <span className="flex w-full flex-wrap items-center justify-end gap-x-3 gap-y-1.5 rounded-lg bg-positive-bg/60 px-3 py-2 text-xs text-text-secondary">
                    <span className="font-semibold text-positive">Trae {formatPesos(dif)} de más. ¿Cuánto es propina?</span>
                    <span className="relative">
                      <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-text-muted">$</span>
                      <input
                        value={propinaTxt ? Number(propinaTxt).toLocaleString('es-AR') : ''}
                        onChange={(e) => setPropinas((m) => ({ ...m, [claveMonto]: e.target.value.replace(/\D/g, '').slice(0, 9) }))}
                        inputMode="numeric"
                        aria-label={`Propina de ${g.nombre}`}
                        className="w-24 rounded-md border border-border bg-surface py-1 pl-5 pr-2 text-right text-xs tabular-nums focus:border-gold focus:outline-none"
                      />
                    </span>
                    <span>
                      Cambio: <span className="font-semibold tabular-nums text-text-primary">{formatPesos(cambio)}</span>
                    </span>
                  </span>
                )}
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
                {(g.propina > 0 || g.cambio > 0) && ` · propina ${formatPesos(g.propina)} · cambio ${formatPesos(g.cambio)}`}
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
