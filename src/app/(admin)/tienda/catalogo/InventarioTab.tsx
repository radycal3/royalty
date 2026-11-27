'use client';

import { useMemo, useState } from 'react';
import { Boxes, Search } from 'lucide-react';
import { Badge, Card, EmptyState, Input, StatCard } from '@/components/ui';
import { cambiarStock } from './actions';
import type { CtxCatalogo } from './tipos';

type Fila = {
  key: string;
  tabla: 'producto' | 'presentacion' | 'item';
  id: string;
  nombre: string;
  detalle: string;
  stock: number | null;
};

function normalizar(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export default function InventarioTab({ catalogo, recargar, toast }: CtxCatalogo) {
  const [todos, setTodos] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [valores, setValores] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState<string | null>(null);
  const umbral = catalogo.mostrarStockDesde;

  const filas = useMemo<Fila[]>(() => {
    const cat = new Map(catalogo.categorias.map((c) => [c.id, c.nombre]));
    const out: Fila[] = [];
    for (const p of catalogo.productos) {
      if (p.presentaciones.length) {
        for (const pr of p.presentaciones) {
          if (pr.id) out.push({ key: `pr:${pr.id}`, tabla: 'presentacion', id: pr.id, nombre: `${p.nombre} · ${pr.nombre}`, detalle: cat.get(p.categoria_id) ?? '', stock: pr.stock });
        }
      } else {
        out.push({ key: `p:${p.id}`, tabla: 'producto', id: p.id, nombre: p.nombre, detalle: cat.get(p.categoria_id) ?? '', stock: p.stock });
      }
    }
    for (const o of catalogo.opciones) {
      for (const it of o.items) {
        if (it.id) out.push({ key: `i:${it.id}`, tabla: 'item', id: it.id, nombre: it.nombre, detalle: `Opción · ${o.nombre}`, stock: it.stock });
      }
    }
    return out;
  }, [catalogo]);

  const controladas = filas.filter((f) => f.stock != null);
  const agotadas = controladas.filter((f) => f.stock === 0).length;
  const bajas = controladas.filter((f) => f.stock! > 0 && f.stock! <= umbral).length;

  const q = normalizar(busqueda.trim());
  const visibles = (todos ? filas : controladas)
    .filter((f) => !q || normalizar(f.nombre).includes(q))
    .sort((a, b) => (a.stock ?? Infinity) - (b.stock ?? Infinity));

  async function guardar(f: Fila) {
    const raw = valores[f.key];
    if (raw === undefined) return;
    const v = raw.trim() === '' ? null : Number(raw);
    if (v != null && (!Number.isInteger(v) || v < 0)) return toast('El stock tiene que ser un número entero', 'error');
    if (v === f.stock) {
      setValores(({ [f.key]: _omit, ...resto }) => resto);
      return;
    }
    setGuardando(f.key);
    const r = await cambiarStock(f.tabla, f.id, v);
    setGuardando(null);
    if (!r.ok) return toast(r.mensaje, 'error');
    setValores(({ [f.key]: _omit, ...resto }) => resto);
    toast(v == null ? `${f.nombre}: sin control de stock` : `${f.nombre}: stock ${v}`);
    await recargar();
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-3 gap-3">
        <StatCard label="Con stock controlado" value={controladas.length} hint="productos, tamaños y extras" />
        <StatCard label="Por agotarse" value={bajas} hint={`quedan ${umbral} o menos`} tone={bajas ? 'gold' : 'default'} />
        <StatCard label="Agotados" value={agotadas} hint="se ven como sin stock" tone={agotadas ? 'negative' : 'default'} />
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
          <Input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar…" className="pl-10" aria-label="Buscar en inventario" />
        </div>
        <div className="flex rounded-xl bg-surface-alt p-1 text-sm">
          {[
            { k: false, l: 'Con control' },
            { k: true, l: 'Todo' },
          ].map((o) => (
            <button
              key={String(o.k)}
              type="button"
              onClick={() => setTodos(o.k)}
              className={`rounded-lg px-3 py-1.5 font-semibold ${todos === o.k ? 'bg-ink text-white' : 'text-text-secondary hover:text-text-primary'}`}
            >
              {o.l}
            </button>
          ))}
        </div>
      </div>

      {visibles.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Boxes className="h-6 w-6" />}
            title={todos ? 'No hay nada para mostrar' : 'Nada con stock controlado'}
            description="Por defecto no se controla stock (se vende sin límite). Pasá a «Todo» y cargá una cantidad en lo que quieras limitar, ej. una edición especial."
          />
        </Card>
      ) : (
        <Card padded={false} className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-alt text-left">
                  <th className="px-4 py-3">Producto</th>
                  <th className="px-3 py-3">Estado</th>
                  <th className="px-4 py-3 text-right">Stock</th>
                </tr>
              </thead>
              <tbody>
                {visibles.map((f) => {
                  const editado = valores[f.key];
                  return (
                    <tr key={f.key} className="border-b border-border/60 last:border-0">
                      <td className="px-4 py-2.5">
                        <p className="font-medium text-text-primary">{f.nombre}</p>
                        <p className="text-[11px] text-text-muted">{f.detalle}</p>
                      </td>
                      <td className="px-3 py-2.5">
                        {f.stock == null ? (
                          <span className="text-xs text-text-muted">Sin control</span>
                        ) : f.stock === 0 ? (
                          <Badge color="red">Agotado</Badge>
                        ) : f.stock <= umbral ? (
                          <Badge color="yellow">Quedan {f.stock}</Badge>
                        ) : (
                          <Badge color="green">OK</Badge>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={editado !== undefined ? editado : f.stock == null ? '' : String(f.stock)}
                          onChange={(e) => setValores((v) => ({ ...v, [f.key]: e.target.value.replace(/\D/g, '').slice(0, 6) }))}
                          onBlur={() => guardar(f)}
                          onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
                          disabled={guardando === f.key}
                          placeholder="∞"
                          aria-label={`Stock de ${f.nombre}`}
                          className={`w-24 rounded-xl border bg-surface px-3 py-1.5 text-right tabular-nums focus:border-gold focus:outline-none ${
                            editado !== undefined ? 'border-gold/60 bg-gold-bg/40' : 'border-border'
                          }`}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="border-t border-border bg-surface-alt px-4 py-2.5 text-xs text-text-muted">
            Vacío = sin control. El stock baja solo con cada pedido y vuelve si el pedido se cancela. El aviso «Quedan N» aparece en la tienda con {umbral} o menos
            (se cambia en Ajustes de tienda).
          </p>
        </Card>
      )}
    </div>
  );
}
