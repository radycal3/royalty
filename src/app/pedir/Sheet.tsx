'use client';

// Hoja inferior en el celular / modal centrado en escritorio. Bloquea el
// scroll del fondo, cierra con ESC y con el fondo, y devuelve el foco.

import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

export default function Sheet({
  abierto,
  onCerrar,
  titulo,
  children,
  pie,
  ancho = 'max-w-lg',
  sinPadding = false,
}: {
  abierto: boolean;
  onCerrar: () => void;
  titulo?: string;
  children: ReactNode;
  pie?: ReactNode;
  ancho?: string;
  sinPadding?: boolean;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  // onCerrar suele venir como función inline (cambia en cada render). Si fuera
  // dependencia del efecto, cada tecla re-ejecutaría el efecto y robaría el foco
  // del input que se está escribiendo. Se lee desde una ref.
  const cerrarRef = useRef(onCerrar);
  cerrarRef.current = onCerrar;

  useEffect(() => {
    if (!abierto) return;
    const previo = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && cerrarRef.current();
    window.addEventListener('keydown', onKey);
    setTimeout(() => panelRef.current?.focus(), 30);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener('keydown', onKey);
      previo?.focus?.();
    };
  }, [abierto]);

  if (!abierto) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-label={titulo}>
      <button aria-label="Cerrar" onClick={onCerrar} className="absolute inset-0 bg-black/70 backdrop-blur-[3px] animate-fade-in" />
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`relative flex max-h-[92dvh] w-full ${ancho} flex-col overflow-hidden rounded-t-[28px] border-t border-gold/25 bg-surface shadow-[var(--shadow-pop)] sm:border outline-none animate-fade-up sm:rounded-[28px] sm:animate-scale-in`}
      >
        {titulo && (
          <div className="relative flex items-center justify-between gap-3 border-b border-border px-5 py-4">
            <span aria-hidden className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-gold/60 to-transparent" />
            <h2 className="font-display text-2xl leading-none text-text-primary">{titulo}</h2>
            <button onClick={onCerrar} aria-label="Cerrar" className="flex h-11 w-11 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-white/5 hover:text-text-primary">
              <X className="h-5 w-5" />
            </button>
          </div>
        )}
        <div className={`flex-1 overflow-y-auto overscroll-contain ${sinPadding ? '' : 'px-5 py-4'}`}>{children}</div>
        {pie && <div className="border-t border-border bg-[#120f0b]/95 px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{pie}</div>}
      </div>
    </div>
  );
}
