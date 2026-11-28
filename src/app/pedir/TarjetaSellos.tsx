'use client';

// Tarjeta de sellos del Club Royalty. Se usa en la tienda (arriba del menú),
// en el checkout (cuando el cliente pone su WhatsApp) y en el seguimiento.

import { Gift } from 'lucide-react';

export type DatosTarjeta = {
  meta: number;
  sellos: number;
  enCamino: number;
  premioDisponible: boolean;
  premioEnCurso: boolean;
};

function Corona({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <path
        fill="currentColor"
        d="M3 8.5l4.2 3.3L12 5l4.8 6.8L21 8.5l-1.7 9.2a1.6 1.6 0 0 1-1.6 1.3H6.3a1.6 1.6 0 0 1-1.6-1.3L3 8.5z"
      />
      <circle cx="3" cy="7.5" r="1.6" fill="currentColor" />
      <circle cx="12" cy="4" r="1.6" fill="currentColor" />
      <circle cx="21" cy="7.5" r="1.6" fill="currentColor" />
    </svg>
  );
}

// Inclinación fija por casillero: parecen sellos de tinta puestos a mano
const ROT = [-9, 6, -4, 10, -7, 3, -11, 8, -5, 7, -3, 9];

export function textoSellos(d: DatosTarjeta, premio = 'una burger doble'): string {
  const faltan = d.meta - 1 - d.sellos;
  if (d.premioEnCurso) return `Tu ${premio} de regalo ya está en camino 🎁`;
  if (d.premioDisponible) return `¡Tu ${d.meta}° pedido trae ${premio} de regalo!`;
  if (faltan === 1) return `Te falta 1 pedido para tu ${premio.replace(/^una /, '')} de regalo`;
  return `Te faltan ${faltan} pedidos para tu ${premio.replace(/^una /, '')} de regalo`;
}

export default function TarjetaSellos({
  d,
  titulo,
  subtitulo,
  /** casillero recién ganado (1-based) para animarlo */
  nuevo,
  compacta = false,
  premio = 'una burger doble',
}: {
  d: DatosTarjeta;
  titulo?: string;
  subtitulo?: string;
  nuevo?: number | null;
  compacta?: boolean;
  premio?: string;
}) {
  const casilleros = Array.from({ length: d.meta - 1 }, (_, i) => i + 1);
  const tam = compacta ? 'h-8 w-8' : 'h-10 w-10 sm:h-11 sm:w-11';
  const regaloListo = d.premioDisponible || d.premioEnCurso;
  return (
    <div className={`rb-club relative overflow-hidden rounded-3xl ${compacta ? 'p-4' : 'p-5'}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.22em] text-gold-dark">
            <Corona className="h-3.5 w-3.5" /> Club Royalty
          </p>
          <p className={`mt-1 font-display leading-tight text-text-primary ${compacta ? 'text-lg' : 'text-xl'}`}>{titulo ?? textoSellos(d, premio)}</p>
          {subtitulo && <p className="mt-1 text-xs text-text-muted">{subtitulo}</p>}
        </div>
        <span className="shrink-0 rounded-full border border-gold/30 px-2.5 py-1 font-display text-sm tabular-nums text-gold-dark">
          {regaloListo ? d.meta - 1 : d.sellos}/{d.meta - 1}
        </span>
      </div>

      <ol className={`mt-4 flex flex-wrap items-center ${d.meta <= 8 ? 'justify-between' : 'gap-2'}`} aria-label={`${d.sellos} de ${d.meta - 1} sellos`}>
        {casilleros.map((n) => {
          const ganado = n <= d.sellos;
          const camino = !ganado && n <= d.sellos + d.enCamino;
          const rot = ROT[(n - 1) % ROT.length];
          return (
            <li key={n} className={`${tam} relative flex items-center justify-center`}>
              {ganado ? (
                <span
                  className={`rb-sello flex h-full w-full items-center justify-center rounded-full ${nuevo === n ? 'rb-sello-in' : ''}`}
                  style={{ transform: `rotate(${rot}deg)`, ['--rot' as string]: `${rot}deg`, ['--d' as string]: nuevo === n ? '0.35s' : '0s' }}
                  aria-label={`Sello ${n}`}
                >
                  <Corona className={compacta ? 'h-4 w-4' : 'h-5 w-5'} />
                </span>
              ) : (
                <span
                  className={`flex h-full w-full items-center justify-center rounded-full text-xs font-bold tabular-nums ${camino ? 'rb-sello-camino' : 'rb-sello-vacio'}`}
                  aria-label={camino ? `Sello ${n} en camino` : `Sello ${n} pendiente`}
                >
                  {camino ? <Corona className="h-4 w-4 opacity-70" /> : n}
                </span>
              )}
            </li>
          );
        })}
        <li className={`${compacta ? 'h-9 w-9' : 'h-12 w-12 sm:h-[52px] sm:w-[52px]'} relative flex items-center justify-center`}>
          <span
            className={`flex h-full w-full items-center justify-center rounded-2xl ${regaloListo ? 'rb-regalo-listo' : 'border-[1.5px] border-dashed border-gold/45 text-gold-dark'}`}
            aria-label={regaloListo ? 'Regalo desbloqueado' : `Pedido ${d.meta}: regalo`}
          >
            <Gift className={compacta ? 'h-4 w-4' : 'h-5 w-5'} />
          </span>
        </li>
      </ol>
    </div>
  );
}
