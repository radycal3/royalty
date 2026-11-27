'use client';

import { useEffect } from 'react';
import { Printer } from 'lucide-react';

// Dispara el diálogo de impresión al abrir la pestaña y deja un botón por si
// hace falta reimprimir.
export default function AutoImprimir() {
  useEffect(() => {
    const t = setTimeout(() => window.print(), 400);
    return () => clearTimeout(t);
  }, []);
  return (
    <button
      onClick={() => window.print()}
      className="rb-no-print mb-3 inline-flex items-center gap-2 rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-white"
    >
      <Printer className="h-4 w-4" /> Imprimir
    </button>
  );
}
