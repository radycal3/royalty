'use client';

import { useEffect } from 'react';
import { Printer } from 'lucide-react';
import { leerConfig } from '@/lib/impresion/impresora';

// Dispara el diálogo de impresión al abrir la pestaña y deja un botón por si
// hace falta reimprimir.
export default function AutoImprimir({ auto = true }: { auto?: boolean }) {
  useEffect(() => {
    // Ancho del papel (Configuración de impresora): 58 mm → 46 mm útiles, 80 mm → 72 mm
    document.documentElement.style.setProperty('--rb-ancho', leerConfig().ancho === 80 ? '72mm' : '46mm');
    if (!auto) return;
    const t = setTimeout(() => window.print(), 400);
    return () => clearTimeout(t);
  }, [auto]);
  return (
    <button
      onClick={() => window.print()}
      className="rb-no-print mb-3 inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-white"
    >
      <Printer className="h-4 w-4" /> Imprimir
    </button>
  );
}

/** Pantallita de espera: da tiempo a que se guarde el cambio de estado y recarga para imprimir. */
export function EsperarEstado() {
  useEffect(() => {
    const t = setTimeout(() => {
      const u = new URL(window.location.href);
      u.searchParams.set('listo', '1');
      window.location.replace(u.toString());
    }, 1200);
    return () => clearTimeout(t);
  }, []);
  return <p className="p-6 text-sm text-text-secondary">Preparando la comanda…</p>;
}
