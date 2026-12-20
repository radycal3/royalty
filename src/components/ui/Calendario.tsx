'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

// Calendario desplegable. Modo "dia": un toque elige. Modo "rango": el primer
// toque muestra ese día y el segundo completa el período.
// Fechas siempre como "AAAA-MM-DD" (sin husos horarios).

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const DIAS = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'];

function moverMes(mes: string, n: number) {
  const [a, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7);
}
function diasDelMes(mes: string): (string | null)[] {
  const [a, m] = mes.split('-').map(Number);
  const vacios = (new Date(Date.UTC(a, m - 1, 1)).getUTCDay() + 6) % 7; // semana desde el lunes
  const total = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return [...Array<null>(vacios).fill(null), ...Array.from({ length: total }, (_, i) => `${mes}-${String(i + 1).padStart(2, '0')}`)];
}

export default function Calendario({
  modo,
  desde,
  hasta,
  max,
  onElegir,
  contar,
  children,
  className = '',
}: {
  modo: 'dia' | 'rango';
  desde: string;
  hasta: string;
  max: string;
  onElegir: (desde: string, hasta: string) => void;
  /** Cantidad por día del mes "AAAA-MM", para marcar los días con pedidos */
  contar?: (mes: string) => Promise<Record<string, number>>;
  children: ReactNode;
  className?: string;
}) {
  const [abierto, setAbierto] = useState(false);
  const [mes, setMes] = useState(hasta.slice(0, 7));
  const [inicio, setInicio] = useState<string | null>(null); // rango a medio elegir
  const [marcas, setMarcas] = useState<Record<string, number>>({});

  useEffect(() => {
    if (!abierto || !contar) return;
    let vivo = true;
    contar(mes)
      .then((r) => vivo && setMarcas((m) => ({ ...m, ...r })))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [abierto, mes, contar]);

  useEffect(() => {
    if (!abierto) return;
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && setAbierto(false);
    document.addEventListener('keydown', tecla);
    return () => document.removeEventListener('keydown', tecla);
  }, [abierto]);

  function elegir(f: string) {
    if (modo === 'dia') {
      onElegir(f, f);
      setAbierto(false);
    } else if (!inicio) {
      setInicio(f);
      onElegir(f, f);
    } else {
      onElegir(f < inicio ? f : inicio, f < inicio ? inicio : f);
      setInicio(null);
      setAbierto(false);
    }
  }

  const [anio, nMes] = mes.split('-').map(Number);

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          setMes((hasta || max).slice(0, 7));
          setInicio(null);
          setAbierto((a) => !a);
        }}
        aria-expanded={abierto}
        aria-haspopup="dialog"
        className={className}
      >
        {children}
      </button>
      {abierto && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setAbierto(false)} />
          <div
            role="dialog"
            aria-label="Elegir fecha"
            className="fixed inset-x-4 top-24 z-50 mx-auto max-w-[340px] animate-scale-in rounded-2xl border border-border bg-surface p-4 shadow-[var(--shadow-pop)] sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[340px]"
          >
            <div className="mb-3 flex items-center justify-between">
              <button type="button" onClick={() => setMes(moverMes(mes, -1))} aria-label="Mes anterior" className="rounded-xl p-2.5 text-text-secondary hover:bg-surface-alt">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <p className="text-sm font-semibold text-text-primary">
                {MESES[nMes - 1]} {anio}
              </p>
              <button
                type="button"
                onClick={() => setMes(moverMes(mes, 1))}
                disabled={mes >= max.slice(0, 7)}
                aria-label="Mes siguiente"
                className="rounded-xl p-2.5 text-text-secondary hover:bg-surface-alt disabled:opacity-30"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-7 gap-y-1 text-center">
              {DIAS.map((d) => (
                <span key={d} className="pb-1 text-xs text-text-secondary">
                  {d}
                </span>
              ))}
              {diasDelMes(mes).map((f, i) => {
                if (!f) return <span key={`v${i}`} />;
                const extremo = f === desde || f === hasta;
                const dentro = f > desde && f < hasta;
                const n = marcas[f] || 0;
                return (
                  <button
                    key={f}
                    type="button"
                    disabled={f > max}
                    onClick={() => elegir(f)}
                    aria-current={f === max ? 'date' : undefined}
                    aria-label={`${Number(f.slice(8))} de ${MESES[nMes - 1]}${n ? `, ${n} pedidos` : ''}`}
                    className={`flex h-11 flex-col items-center justify-center text-sm tabular-nums transition-colors disabled:opacity-30 ${
                      extremo ? 'rounded-xl bg-ink font-semibold text-white' : dentro ? 'bg-gold-bg text-text-primary' : 'rounded-xl text-text-primary hover:bg-surface-alt'
                    } ${f === max && !extremo ? 'font-semibold text-brand' : ''}`}
                  >
                    {Number(f.slice(8))}
                    {contar && <span className={`h-3 text-[10px] leading-3 ${extremo ? 'text-white/80' : 'text-brand'}`}>{n || ''}</span>}
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-text-secondary">
              {modo === 'rango' && (inicio ? 'Ahora tocá el último día del período. ' : 'Tocá un día, o dos para armar un período. ')}
              {contar && 'El número chico son los pedidos de esa noche.'}
            </p>
          </div>
        </>
      )}
    </div>
  );
}
