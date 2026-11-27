'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, Select, SidePanel } from '@/components/ui';
import { FilaToggle, InputPesos, Toggle } from '@/components/tienda/admin-ui';
import { formatARS } from '@/lib/utils/format';
import { eliminarOpcion, guardarOpcion } from './actions';
import type { CtxCatalogo, OpcionAdmin, OpcionInput, OpcionItemAdmin } from './tipos';

const nueva = (): OpcionInput => ({
  nombre: '',
  tipo: 'extra',
  min_sel: 0,
  max_sel: null,
  permite_cantidad: false,
  items: [{ nombre: '', precio: 0, activo: true, sin_stock: false, producto_id: null, stock: null }],
});

function reglaTexto(o: Pick<OpcionAdmin, 'min_sel' | 'max_sel'>) {
  if (o.min_sel === 0 && o.max_sel == null) return 'Opcional, sin tope';
  if (o.min_sel === 0) return `Opcional, hasta ${o.max_sel}`;
  if (o.max_sel === o.min_sel) return `Obligatorio: elegir ${o.min_sel}`;
  return `Elegir entre ${o.min_sel} y ${o.max_sel ?? 'sin tope'}`;
}

export default function OpcionesTab({ catalogo, recargar, toast }: CtxCatalogo) {
  const [editando, setEditando] = useState<OpcionInput | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [aBorrar, setABorrar] = useState<OpcionAdmin | null>(null);
  const [usadaEn, setUsadaEn] = useState<string[]>([]);

  function abrir(o: OpcionAdmin | null) {
    if (!o) {
      setEditando(nueva());
      setUsadaEn([]);
      return;
    }
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { usada_en, orden: _o, ...resto } = o;
    setEditando({ ...resto, items: o.items.map((i) => ({ ...i })) });
    setUsadaEn(usada_en);
  }

  function setItem(i: number, cambio: Partial<OpcionItemAdmin>) {
    if (!editando) return;
    const items = editando.items.map((it, j) => (j === i ? { ...it, ...cambio } : it));
    setEditando({ ...editando, items });
  }

  function moverItem(i: number, dir: -1 | 1) {
    if (!editando) return;
    const j = i + dir;
    if (j < 0 || j >= editando.items.length) return;
    const items = [...editando.items];
    [items[i], items[j]] = [items[j], items[i]];
    setEditando({ ...editando, items });
  }

  async function guardar() {
    if (!editando) return;
    setGuardando(true);
    const r = await guardarOpcion(editando);
    setGuardando(false);
    if (!r.ok) return toast(r.mensaje, 'error');
    toast(editando.id ? 'Opción actualizada' : 'Opción creada');
    setEditando(null);
    await recargar();
  }

  async function borrar() {
    if (!aBorrar) return;
    const r = await eliminarOpcion(aBorrar.id);
    setABorrar(null);
    if (!r.ok) return toast(r.mensaje, 'error');
    toast('Opción eliminada');
    await recargar();
  }

  const preset = (min: number, max: number | null) => editando && setEditando({ ...editando, min_sel: min, max_sel: max });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-xl text-sm text-text-secondary">
          Definí cada grupo una sola vez (ej. «Extras», «Condimento») y vinculalo a todos los productos que lo usan. Cambiar un precio acá lo cambia en todos.
        </p>
        <Button variant="gold" onClick={() => abrir(null)}>
          <Plus className="h-4 w-4" /> Nueva opción
        </Button>
      </div>

      {catalogo.opciones.length === 0 ? (
        <Card>
          <EmptyState title="Sin opciones todavía" description="Creá grupos como «Extras» (bacon, cheddar) o «Condimento» (mayonesa, ketchup)." />
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {catalogo.opciones.map((o) => (
            <button
              key={o.id}
              onClick={() => abrir(o)}
              className="rounded-2xl border border-border bg-surface p-4 text-left transition-all hover:-translate-y-0.5 hover:shadow-[var(--shadow-card)]"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-semibold text-text-primary">{o.nombre}</p>
                  <p className="mt-0.5 text-xs text-text-muted">
                    {o.tipo === 'personalizacion' ? 'Personalización' : 'Extra'} · {reglaTexto(o)}
                    {o.permite_cantidad && ' · con cantidades'}
                  </p>
                </div>
                <Badge color={o.usada_en.length ? 'gold' : 'gray'}>
                  {o.usada_en.length} producto{o.usada_en.length === 1 ? '' : 's'}
                </Badge>
              </div>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {o.items.map((i) => (
                  <span
                    key={i.id}
                    className={`rounded-full border px-2.5 py-1 text-xs ${
                      !i.activo || i.sin_stock ? 'border-border text-text-muted line-through' : 'border-border bg-surface-alt text-text-secondary'
                    }`}
                  >
                    {i.nombre}
                    {i.precio > 0 && <span className="ml-1 font-semibold text-text-primary">+{formatARS(i.precio)}</span>}
                  </span>
                ))}
              </div>
            </button>
          ))}
        </div>
      )}

      <SidePanel open={!!editando} onClose={() => !guardando && setEditando(null)} title={editando?.id ? 'Editar opción' : 'Nueva opción'}>
        {editando && (
          <div className="space-y-5">
            <Field label="Nombre del grupo" hint="Lo ve el cliente como título, ej. «¿Le agregás algo?».">
              <Input value={editando.nombre} onChange={(e) => setEditando({ ...editando, nombre: e.target.value })} maxLength={80} />
            </Field>
            <Field label="Tipo">
              <Select value={editando.tipo} onChange={(e) => setEditando({ ...editando, tipo: e.target.value as OpcionInput['tipo'] })}>
                <option value="extra">Extra (se suma al pedido, ej. nuggets, papas)</option>
                <option value="personalizacion">Personalización (cambia el producto, ej. condimentos)</option>
              </Select>
            </Field>

            <div>
              <p className="mb-1.5 text-[13px] font-medium text-text-secondary">Reglas de selección</p>
              <div className="mb-3 flex flex-wrap gap-2">
                {[
                  { l: 'Opcional', min: 0, max: null as number | null },
                  { l: 'Elegí 1 obligatoria', min: 1, max: 1 },
                  { l: 'Hasta 1', min: 0, max: 1 },
                  { l: 'Hasta 3', min: 0, max: 3 },
                ].map((p) => (
                  <button
                    key={p.l}
                    type="button"
                    onClick={() => preset(p.min, p.max)}
                    className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      editando.min_sel === p.min && editando.max_sel === p.max ? 'border-ink bg-ink text-white' : 'border-border text-text-secondary hover:border-border-strong'
                    }`}
                  >
                    {p.l}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Mínimo">
                  <Input
                    type="number"
                    min={0}
                    value={editando.min_sel}
                    onChange={(e) => setEditando({ ...editando, min_sel: Math.max(0, Number(e.target.value) || 0) })}
                  />
                </Field>
                <Field label="Máximo" hint="Vacío = sin tope">
                  <Input
                    type="number"
                    min={1}
                    value={editando.max_sel ?? ''}
                    onChange={(e) => setEditando({ ...editando, max_sel: e.target.value === '' ? null : Math.max(1, Number(e.target.value) || 1) })}
                  />
                </Field>
              </div>
              <p className="mt-2 text-xs text-text-muted">{reglaTexto(editando)}</p>
            </div>

            <div className="rounded-xl border border-border px-4">
              <FilaToggle
                titulo="Permitir cantidades"
                descripcion="El cliente puede pedir, por ejemplo, 2× Bacon extra."
                checked={editando.permite_cantidad}
                onChange={(v) => setEditando({ ...editando, permite_cantidad: v })}
              />
            </div>

            <div>
              <p className="mb-2 text-[13px] font-medium text-text-secondary">Ítems</p>
              <div className="space-y-3">
                {editando.items.map((it, i) => (
                  <div key={it.id ?? `nuevo-${i}`} className="rounded-xl border border-border bg-surface-alt/60 p-3">
                    <div className="flex items-center gap-2">
                      <Input value={it.nombre} onChange={(e) => setItem(i, { nombre: e.target.value })} placeholder="Nombre (ej. Bacon extra)" aria-label="Nombre del ítem" maxLength={80} />
                      <div className="w-32 shrink-0">
                        <InputPesos value={it.precio} onChange={(v) => setItem(i, { precio: v ?? 0 })} ariaLabel="Precio del ítem" />
                      </div>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                      <label className="flex items-center gap-2 text-xs text-text-secondary">
                        <Toggle size="sm" checked={it.activo} onChange={(v) => setItem(i, { activo: v })} label="Activo" /> Activo
                      </label>
                      <label className="flex items-center gap-2 text-xs text-text-secondary">
                        <Toggle size="sm" checked={!it.sin_stock} onChange={(v) => setItem(i, { sin_stock: !v })} label="Hay stock" /> Hay stock
                      </label>
                      <label className="flex items-center gap-2 text-xs text-text-secondary">
                        Stock
                        <input
                          type="text"
                          inputMode="numeric"
                          value={it.stock == null ? '' : String(it.stock)}
                          onChange={(e) => {
                            const d = e.target.value.replace(/\D/g, '').slice(0, 6);
                            setItem(i, { stock: d === '' ? null : Number(d) });
                          }}
                          placeholder="sin control"
                          aria-label="Stock controlado del ítem"
                          className="w-24 rounded-lg border border-border bg-surface px-2 py-1 text-xs tabular-nums focus:border-gold focus:outline-none"
                        />
                      </label>
                      <div className="ml-auto flex items-center gap-1">
                        <button type="button" aria-label="Subir" disabled={i === 0} onClick={() => moverItem(i, -1)} className="rounded p-1 text-text-muted hover:text-text-primary disabled:opacity-25">
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="Bajar"
                          disabled={i === editando.items.length - 1}
                          onClick={() => moverItem(i, 1)}
                          className="rounded p-1 text-text-muted hover:text-text-primary disabled:opacity-25"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-label="Quitar ítem"
                          onClick={() => setEditando({ ...editando, items: editando.items.filter((_, j) => j !== i) })}
                          className="rounded p-1 text-text-muted hover:text-negative"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <Select
                      className="mt-2 !py-2 text-xs"
                      value={it.producto_id || ''}
                      onChange={(e) => setItem(i, { producto_id: e.target.value || null })}
                      aria-label="Producto con receta"
                    >
                      <option value="">Producto con receta: — sin vincular —</option>
                      {catalogo.productosSistema.map((p) => (
                        <option key={p.id} value={p.id}>
                          Producto con receta: {p.nombre}
                        </option>
                      ))}
                    </Select>
                  </div>
                ))}
              </div>
              <Button
                variant="secondary"
                size="sm"
                className="mt-3"
                onClick={() => setEditando({ ...editando, items: [...editando.items, { nombre: '', precio: 0, activo: true, sin_stock: false, producto_id: null, stock: null }] })}
              >
                <Plus className="h-3.5 w-3.5" /> Agregar ítem
              </Button>
              <p className="mt-2 text-xs text-text-muted">
                Vinculá los extras con precio a su producto con receta (ej. «Bacon extra») para que sumen costo y descuenten insumos.
              </p>
            </div>

            {usadaEn.length > 0 && (
              <div className="rounded-xl bg-gold-bg/60 px-4 py-3 text-xs text-text-secondary">
                <p className="font-semibold text-text-primary">Se usa en {usadaEn.length} productos</p>
                <p className="mt-1 leading-relaxed">{usadaEn.join(' · ')}</p>
              </div>
            )}

            <div className="sticky bottom-0 -mx-6 flex items-center justify-between gap-2 border-t border-border bg-surface/95 px-6 py-4 backdrop-blur">
              {editando.id ? (
                <Button
                  variant="ghost"
                  onClick={() => {
                    const o = catalogo.opciones.find((x) => x.id === editando.id);
                    if (o) setABorrar(o);
                  }}
                >
                  <Trash2 className="h-4 w-4" /> Eliminar
                </Button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setEditando(null)} disabled={guardando}>
                  Cancelar
                </Button>
                <Button variant="gold" onClick={guardar} loading={guardando}>
                  Guardar
                </Button>
              </div>
            </div>
          </div>
        )}
      </SidePanel>

      <Modal
        open={!!aBorrar}
        onClose={() => setABorrar(null)}
        tone="danger"
        title={`¿Eliminar «${aBorrar?.nombre ?? ''}»?`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setABorrar(null)}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              onClick={async () => {
                await borrar();
                setEditando(null);
              }}
            >
              Eliminar
            </Button>
          </>
        }
      >
        {aBorrar?.usada_en.length
          ? `Se va a quitar de ${aBorrar.usada_en.length} productos. Los pedidos ya hechos no cambian.`
          : 'No la usa ningún producto.'}
      </Modal>
    </div>
  );
}
