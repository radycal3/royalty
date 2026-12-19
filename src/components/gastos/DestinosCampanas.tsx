'use client';

import { claveCampana, type DestinoCampana } from '@/lib/tienda/canales';
import type { MetaAdsFilaDetalle } from '@/lib/utils/meta-ads-parser';

export type MapaDestinos = Record<string, DestinoCampana>;

const OPCIONES: { key: DestinoCampana; label: string }[] = [
  { key: 'web', label: 'Venta directa' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'otro', label: 'Otra' },
];

export const campanasDe = (filas: MetaAdsFilaDetalle[]) => Array.from(new Set(filas.map(claveCampana)));

export default function DestinosCampanas({ filas, valor, onChange }: { filas: MetaAdsFilaDetalle[]; valor: MapaDestinos; onChange: (m: MapaDestinos) => void }) {
  const claves = campanasDe(filas);
  if (claves.length === 0) return null;
  const faltaColumna = filas.some((f) => !f.nombreCampana);
  return (
    <div className="rounded-xl border border-border bg-surface-alt p-4">
      <p className="text-sm font-semibold text-text-primary">¿A dónde lleva cada campaña?</p>
      <p className="mb-3 text-xs text-text-muted">
        Así el gasto va al canal correcto en Métricas de la tienda. Revisá las que ya vienen marcadas.
        {faltaColumna && ' El archivo no trae el nombre de la campaña, así que se muestra el conjunto.'}
      </p>
      <div className="space-y-2">
        {claves.map((c) => (
          <div key={c} className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 truncate text-sm text-text-primary">{c}</span>
            <div className="flex gap-1 rounded-xl border border-border bg-surface p-0.5" role="group" aria-label={c}>
              {OPCIONES.map((o) => (
                <button
                  key={o.key}
                  type="button"
                  aria-pressed={valor[c] === o.key}
                  onClick={() => onChange({ ...valor, [c]: o.key })}
                  className={`rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${valor[c] === o.key ? 'bg-ink text-white' : 'text-text-secondary hover:text-text-primary'}`}
                >
                  {o.label}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
