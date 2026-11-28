'use client';

// Impresión automática por estado, guardada en ESTE navegador (como Pedix:
// la configuración es por dispositivo, porque la impresora está conectada a
// la compu del local). Cuando desde este dispositivo se pasa un pedido a un
// estado con impresión activada, se abre la comanda/ticket y su diálogo de
// impresión. La ventana se abre ANTES de llamar al servidor para que el
// navegador no la bloquee como popup.

import { useEffect, useRef, useState } from 'react';
import { Printer } from 'lucide-react';
import type { EstadoPedido } from '@/lib/tienda/tipos';
import { conectada } from '@/lib/impresion/impresora';
import type { PedidoImprimible } from '@/lib/impresion/formatos';
import { abrirPaginaImpresion, imprimirPedido } from './Impresora';

type Formato = 'comanda' | 'ticket';
export type ConfigAutoImpresion = Partial<Record<EstadoPedido, Formato | null>>;

const CLAVE = 'rb_autoimpresion_v1';
const ESTADOS: { key: EstadoPedido; label: string }[] = [
  { key: 'preparando', label: 'Al aceptar (En preparación)' },
  { key: 'listo', label: 'Al marcar Listo' },
  { key: 'en_camino', label: 'Al despachar (En camino)' },
  { key: 'entregado', label: 'Al entregar' },
];

export function leerAutoImpresion(): ConfigAutoImpresion {
  try {
    return JSON.parse(localStorage.getItem(CLAVE) || '{}') as ConfigAutoImpresion;
  } catch {
    return {};
  }
}

function guardar(c: ConfigAutoImpresion) {
  try {
    localStorage.setItem(CLAVE, JSON.stringify(c));
  } catch {
    /* sin almacenamiento */
  }
}

/**
 * Prepara la impresión automática de un cambio de estado. Si hay impresora
 * térmica conectada en este navegador, imprime directo (ESC/POS) sin abrir
 * nada; si no, abre la ventana ANTES de la acción para que no la bloqueen.
 */
export function prepararImpresion(
  estado: EstadoPedido,
  pedido?: PedidoImprimible & { id: string },
  tienda = 'Royalty Burgers'
): { imprimir: (id: string) => void; cancelar: () => void } | null {
  const formato = leerAutoImpresion()[estado];
  if (!formato) return null;
  if (pedido && conectada()) {
    return {
      imprimir() {
        imprimirPedido(pedido, formato, tienda);
      },
      cancelar() {},
    };
  }
  const win = window.open('', '_blank', 'width=420,height=680');
  if (win) {
    win.document.title = 'Preparando impresión…';
    win.document.body.innerHTML = '<p style="font-family:system-ui,sans-serif;padding:18px;color:#555">Preparando la impresión…</p>';
  }
  return {
    imprimir(id: string) {
      abrirPaginaImpresion(id, formato, win);
    },
    cancelar() {
      if (win && !win.closed) win.close();
    },
  };
}

export function AutoImpresionConfig() {
  const [abierto, setAbierto] = useState(false);
  const [conf, setConf] = useState<ConfigAutoImpresion>({});
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => setConf(leerAutoImpresion()), []);
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setAbierto(false);
    document.addEventListener('mousedown', fuera);
    return () => document.removeEventListener('mousedown', fuera);
  }, [abierto]);

  const activos = Object.values(conf).filter(Boolean).length;

  function cambiar(k: EstadoPedido, v: string) {
    const nuevo = { ...conf, [k]: v ? (v as Formato) : null };
    setConf(nuevo);
    guardar(nuevo);
  }

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setAbierto((a) => !a)}
        aria-expanded={abierto}
        className={`flex items-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors ${
          activos ? 'border-gold/50 bg-gold-bg text-gold-dark' : 'border-border bg-surface text-text-secondary hover:text-text-primary'
        }`}
      >
        <Printer className="h-4 w-4" />
        {activos ? `Auto-impresión (${activos})` : 'Auto-impresión'}
      </button>
      {abierto && (
        <div className="animate-fade-in absolute right-0 z-30 mt-2 w-80 rounded-2xl border border-border bg-surface p-4 shadow-[var(--shadow-pop)]">
          <p className="text-sm font-semibold text-text-primary">Imprimir solo al cambiar de estado</p>
          <p className="mb-3 mt-0.5 text-xs text-text-muted">Se guarda en este dispositivo. Usá la compu que tiene la impresora conectada.</p>
          <div className="space-y-2">
            {ESTADOS.map((e) => (
              <label key={e.key} className="flex items-center justify-between gap-3 text-sm text-text-secondary">
                <span>{e.label}</span>
                <select
                  value={conf[e.key] ?? ''}
                  onChange={(ev) => cambiar(e.key, ev.target.value)}
                  className="rounded-lg border border-border bg-surface px-2 py-1 text-xs focus:border-gold focus:outline-none"
                >
                  <option value="">No</option>
                  <option value="comanda">Comanda</option>
                  <option value="ticket">Ticket</option>
                </select>
              </label>
            ))}
          </div>
          <p className="mt-3 text-[11px] leading-snug text-text-muted">
            Con una impresora térmica conectada (botón “Conectar impresora”) sale directo, sin diálogo. Sin impresora se abre la
            comanda para imprimir desde el navegador.
          </p>
        </div>
      )}
    </div>
  );
}
