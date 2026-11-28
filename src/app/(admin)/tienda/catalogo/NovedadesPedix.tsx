'use client';

import { useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { Badge, Button, Modal } from '@/components/ui';
import { formatPesos } from '@/lib/tienda/calculo';
import { aplicarNovedadesPedix, obtenerNovedadesPedix, type Novedad } from './pedix-sync';

// Botón + ventana para traer de Pedix lo que cambió (mientras conviven).
export default function NovedadesPedix({ onAplicado, showToast }: { onAplicado: () => void; showToast: (m: string, t?: 'success' | 'error') => void }) {
  const [abierto, setAbierto] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [aplicando, setAplicando] = useState(false);
  const [novedades, setNovedades] = useState<Novedad[] | null>(null);
  const [sel, setSel] = useState<Set<string>>(new Set());

  async function abrir() {
    setAbierto(true);
    setCargando(true);
    setNovedades(null);
    const r = await obtenerNovedadesPedix();
    setCargando(false);
    if (!r.ok) {
      showToast(r.mensaje, 'error');
      setAbierto(false);
      return;
    }
    setNovedades(r.novedades);
    setSel(new Set(r.novedades.map((n) => n.clave)));
  }

  async function aplicar() {
    setAplicando(true);
    const r = await aplicarNovedadesPedix(Array.from(sel));
    setAplicando(false);
    if (!r.ok) {
      showToast(r.mensaje, 'error');
      return;
    }
    showToast(`Listo: ${r.aplicadas} cambio${r.aplicadas === 1 ? '' : 's'} traído${r.aplicadas === 1 ? '' : 's'} de Pedix`);
    setAbierto(false);
    onAplicado();
  }

  const precio = (x: { precio: number; oferta: number | null }) => (x.oferta ? `${formatPesos(x.oferta)} (antes ${formatPesos(x.precio)})` : formatPesos(x.precio));

  return (
    <>
      <Button variant="secondary" onClick={abrir}>
        <RefreshCw className="h-4 w-4" /> Traer novedades de Pedix
      </Button>
      <Modal
        open={abierto}
        onClose={() => !aplicando && setAbierto(false)}
        title="Novedades en tu tienda de Pedix"
        footer={
          novedades && novedades.length > 0 ? (
            <>
              <Button variant="secondary" onClick={() => setAbierto(false)} disabled={aplicando}>
                Cancelar
              </Button>
              <Button variant="gold" onClick={aplicar} loading={aplicando} disabled={sel.size === 0}>
                Traer {sel.size}
              </Button>
            </>
          ) : undefined
        }
      >
        {cargando ? (
          <p className="text-sm text-text-secondary">Leyendo tu tienda de Pedix…</p>
        ) : novedades && novedades.length === 0 ? (
          <p className="text-sm text-text-secondary">Tu carta está igual que la de Pedix. No hay nada para traer.</p>
        ) : novedades ? (
          <div className="max-h-[55vh] space-y-2 overflow-y-auto">
            <p className="mb-2 text-xs text-text-muted">Elegí qué traer. Los productos nuevos vienen con su foto y se vinculan a la receta si ya estaba mapeada.</p>
            {novedades.map((n) => (
              <label key={n.clave} className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3 hover:bg-surface-alt">
                <input
                  type="checkbox"
                  checked={sel.has(n.clave)}
                  onChange={(e) =>
                    setSel((s) => {
                      const c = new Set(s);
                      if (e.target.checked) c.add(n.clave);
                      else c.delete(n.clave);
                      return c;
                    })
                  }
                  className="mt-1 h-4 w-4 accent-[var(--color-gold-dark)]"
                />
                <span className="min-w-0 flex-1 text-sm">
                  {n.tipo === 'nuevo' ? (
                    <>
                      <Badge color="gold">Nuevo</Badge> <strong className="text-text-primary">{n.p.nombre}</strong>
                      <span className="block text-xs text-text-muted">
                        {n.p.categoria} · {precio({ precio: n.p.precio, oferta: n.p.oferta })} · {n.p.activo ? 'visible' : 'oculto'}
                      </span>
                    </>
                  ) : n.tipo === 'precio' ? (
                    <>
                      <Badge color="yellow">Precio</Badge> <strong className="text-text-primary">{n.nombre}</strong>
                      <span className="block text-xs text-text-muted">
                        {precio(n.antes)} → <strong className="text-text-primary">{precio(n.despues)}</strong>
                      </span>
                    </>
                  ) : (
                    <>
                      <Badge color="gray">{n.activo ? 'Mostrar' : 'Ocultar'}</Badge> <strong className="text-text-primary">{n.nombre}</strong>
                      <span className="block text-xs text-text-muted">En Pedix está {n.activo ? 'visible' : 'oculto'}</span>
                    </>
                  )}
                </span>
              </label>
            ))}
          </div>
        ) : null}
      </Modal>
    </>
  );
}
