'use client';

import { useMemo, useState } from 'react';
import { Pencil, Plus, Sparkles, Trash2 } from 'lucide-react';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, Select, SidePanel } from '@/components/ui';
import { FilaToggle, InputPesos, Toggle } from '@/components/tienda/admin-ui';
import { etiquetaPromo, promoVigente } from '@/lib/tienda/calculo';
import { cambiarPromoActiva, eliminarPromocion, guardarPromocion } from './actions';
import type { CtxCatalogo, PromocionAdmin, PromocionInput } from './tipos';

const DIAS = [
  { d: 1, l: 'Lun' },
  { d: 2, l: 'Mar' },
  { d: 3, l: 'Mié' },
  { d: 4, l: 'Jue' },
  { d: 5, l: 'Vie' },
  { d: 6, l: 'Sáb' },
  { d: 0, l: 'Dom' },
];

const nueva = (): PromocionInput => ({
  nombre: '',
  tipo: 'nxm',
  valor: 0,
  n: 2,
  m: 1,
  aplica: 'productos',
  ids: [],
  dias: null,
  hora_desde: null,
  hora_hasta: null,
  desde: null,
  hasta: null,
  solo_entregas: null,
  no_acumulable_cupon: false,
  etiqueta: null,
  activa: true,
});

function describir(p: PromocionAdmin | PromocionInput, nombres: Map<string, string>): string {
  const que =
    p.tipo === 'nxm'
      ? `Llevás ${p.n}, pagás ${p.m}`
      : p.tipo === 'porcentaje'
        ? `${p.valor}% de descuento`
        : `$${Math.round(p.valor).toLocaleString('es-AR')} menos por unidad`;
  const sobre =
    p.aplica === 'todo' ? 'en toda la carta' : `en ${p.ids.map((id) => nombres.get(id) ?? '…').slice(0, 3).join(', ')}${p.ids.length > 3 ? ` y ${p.ids.length - 3} más` : ''}`;
  const cuando: string[] = [];
  if (p.dias?.length) cuando.push(DIAS.filter((x) => p.dias!.includes(x.d)).map((x) => x.l).join(', '));
  if (p.hora_desde && p.hora_hasta) cuando.push(`${p.hora_desde}–${p.hora_hasta}`);
  if (p.desde || p.hasta) cuando.push(`${p.desde ?? '…'} al ${p.hasta ?? '…'}`);
  if (p.solo_entregas?.length) cuando.push(`solo ${p.solo_entregas.join(' / ')}`);
  return `${que} ${sobre}${cuando.length ? ` · ${cuando.join(' · ')}` : ''}`;
}

export default function PromocionesTab({ catalogo, recargar, toast }: CtxCatalogo) {
  const [editando, setEditando] = useState<PromocionInput | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [aBorrar, setABorrar] = useState<PromocionAdmin | null>(null);

  const nombres = useMemo(
    () => new Map<string, string>([...catalogo.productos.map((p) => [p.id, p.nombre] as const), ...catalogo.categorias.map((c) => [c.id, c.nombre] as const)]),
    [catalogo]
  );

  async function guardar() {
    if (!editando) return;
    setGuardando(true);
    const r = await guardarPromocion(editando);
    setGuardando(false);
    if (!r.ok) return toast(r.mensaje, 'error');
    toast(editando.id ? 'Promo actualizada' : 'Promo creada');
    setEditando(null);
    await recargar();
  }

  async function activar(p: PromocionAdmin, v: boolean) {
    const r = await cambiarPromoActiva(p.id, v);
    if (!r.ok) return toast(r.mensaje, 'error');
    await recargar();
  }

  async function borrar() {
    if (!aBorrar) return;
    const r = await eliminarPromocion(aBorrar.id);
    setABorrar(null);
    if (!r.ok) return toast(r.mensaje, 'error');
    toast('Promo eliminada');
    await recargar();
  }

  const opcionesIds = editando?.aplica === 'categorias' ? catalogo.categorias.map((c) => ({ id: c.id, nombre: c.nombre })) : catalogo.productos.map((p) => ({ id: p.id, nombre: p.nombre }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-2xl text-sm text-text-secondary">
          Se aplican solas en el carrito (no hace falta código). Cada producto recibe una sola promo —la que más le conviene al cliente— y los cupones
          se suman encima salvo que marques lo contrario.
        </p>
        <Button variant="gold" onClick={() => setEditando(nueva())}>
          <Plus className="h-4 w-4" /> Nueva promo
        </Button>
      </div>

      {catalogo.promociones.length === 0 ? (
        <Card>
          <EmptyState
            icon={<Sparkles className="h-6 w-6" />}
            title="Todavía no hay promos"
            description="Armá un 2x1 de los jueves, un 20% en combos o $1.000 menos en una burger. La tienda muestra el badge en el producto y el ahorro en el carrito."
          />
        </Card>
      ) : (
        <Card padded={false} className="divide-y divide-border/60 overflow-hidden">
          {catalogo.promociones.map((p) => {
            const vigente = p.activa && promoVigente(p);
            return (
              <div key={p.id} className="flex items-center gap-3 px-4 py-3">
                <span className="flex h-10 min-w-12 items-center justify-center rounded-xl bg-ink px-2 text-xs font-bold text-gold-light">{etiquetaPromo(p)}</span>
                <button type="button" onClick={() => setEditando({ ...p })} className="min-w-0 flex-1 text-left">
                  <p className="truncate text-sm font-semibold text-text-primary">{p.nombre}</p>
                  <p className="truncate text-xs text-text-muted">{describir(p, nombres)}</p>
                </button>
                {p.activa ? vigente ? <Badge color="green">Vigente ahora</Badge> : <Badge color="gray">Fuera de horario</Badge> : <Badge color="gray">Pausada</Badge>}
                <Toggle size="sm" checked={p.activa} onChange={(v) => activar(p, v)} label={`Activa: ${p.nombre}`} />
                <button onClick={() => setEditando({ ...p })} aria-label={`Editar ${p.nombre}`} className="rounded-lg p-2 text-text-muted hover:bg-surface-alt hover:text-text-primary">
                  <Pencil className="h-4 w-4" />
                </button>
                <button onClick={() => setABorrar(p)} aria-label={`Eliminar ${p.nombre}`} className="rounded-lg p-2 text-text-muted hover:bg-negative-bg hover:text-negative">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            );
          })}
        </Card>
      )}

      <SidePanel open={!!editando} onClose={() => !guardando && setEditando(null)} title={editando?.id ? 'Editar promo' : 'Nueva promo'}>
        {editando && (
          <div className="space-y-5">
            <Field label="Nombre" hint="Lo ve el cliente en el carrito (ej. «2x1 de los jueves»).">
              <Input value={editando.nombre} onChange={(e) => setEditando({ ...editando, nombre: e.target.value })} maxLength={80} />
            </Field>

            <div>
              <p className="mb-2 text-[13px] font-medium text-text-secondary">Tipo</p>
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-surface-alt p-1" role="radiogroup" aria-label="Tipo de promo">
                {(
                  [
                    ['nxm', 'NxM (2x1…)'],
                    ['porcentaje', '% off'],
                    ['monto', '$ off'],
                  ] as const
                ).map(([k, l]) => (
                  <button
                    key={k}
                    type="button"
                    role="radio"
                    aria-checked={editando.tipo === k}
                    onClick={() => setEditando({ ...editando, tipo: k })}
                    className={`rounded-lg py-2 text-sm font-semibold transition-all ${editando.tipo === k ? 'bg-ink text-white shadow-sm' : 'text-text-secondary hover:text-text-primary'}`}
                  >
                    {l}
                  </button>
                ))}
              </div>
            </div>

            {editando.tipo === 'nxm' ? (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Llevás">
                  <Input type="number" min={2} value={editando.n ?? 2} onChange={(e) => setEditando({ ...editando, n: Number(e.target.value) })} />
                </Field>
                <Field label="Pagás">
                  <Input type="number" min={1} value={editando.m ?? 1} onChange={(e) => setEditando({ ...editando, m: Number(e.target.value) })} />
                </Field>
                <p className="col-span-2 -mt-2 text-xs text-text-muted">Se juntan las unidades de los productos alcanzados y en cada grupo salen gratis las más baratas.</p>
              </div>
            ) : editando.tipo === 'porcentaje' ? (
              <Field label="Porcentaje de descuento">
                <Input type="number" min={1} max={100} value={editando.valor || ''} onChange={(e) => setEditando({ ...editando, valor: Number(e.target.value) })} />
              </Field>
            ) : (
              <Field label="Descuento por unidad">
                <InputPesos value={editando.valor || null} onChange={(v) => setEditando({ ...editando, valor: v ?? 0 })} ariaLabel="Descuento por unidad" />
              </Field>
            )}

            <Field label="Aplica a">
              <Select value={editando.aplica} onChange={(e) => setEditando({ ...editando, aplica: e.target.value as PromocionInput['aplica'], ids: [] })}>
                <option value="productos">Productos elegidos</option>
                <option value="categorias">Categorías elegidas</option>
                <option value="todo">Toda la carta</option>
              </Select>
            </Field>
            {editando.aplica !== 'todo' && (
              <div className="max-h-56 space-y-1 overflow-y-auto rounded-xl border border-border p-2">
                {opcionesIds.map((o) => {
                  const on = editando.ids.includes(o.id);
                  return (
                    <label key={o.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-alt">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => setEditando({ ...editando, ids: on ? editando.ids.filter((x) => x !== o.id) : [...editando.ids, o.id] })}
                        className="h-4 w-4 accent-[var(--color-gold-dark)]"
                      />
                      <span className="truncate text-text-primary">{o.nombre}</span>
                    </label>
                  );
                })}
              </div>
            )}

            <div>
              <p className="mb-2 text-[13px] font-medium text-text-secondary">Días (sin marcar = todos)</p>
              <div className="flex flex-wrap gap-1.5">
                {DIAS.map(({ d, l }) => {
                  const on = !!editando.dias?.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        const set = new Set(editando.dias || []);
                        if (on) set.delete(d);
                        else set.add(d);
                        setEditando({ ...editando, dias: set.size ? Array.from(set) : null });
                      }}
                      className={`h-9 w-11 rounded-lg text-xs font-semibold ${on ? 'bg-ink text-white' : 'bg-surface-alt text-text-secondary ring-1 ring-border'}`}
                    >
                      {l}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Desde (hora)" hint="Opcional">
                <Input type="time" value={editando.hora_desde || ''} onChange={(e) => setEditando({ ...editando, hora_desde: e.target.value || null })} />
              </Field>
              <Field label="Hasta (hora)">
                <Input type="time" value={editando.hora_hasta || ''} onChange={(e) => setEditando({ ...editando, hora_hasta: e.target.value || null })} />
              </Field>
              <Field label="Desde (fecha)" hint="Opcional">
                <Input type="date" value={editando.desde || ''} onChange={(e) => setEditando({ ...editando, desde: e.target.value || null })} />
              </Field>
              <Field label="Hasta (fecha)">
                <Input type="date" value={editando.hasta || ''} onChange={(e) => setEditando({ ...editando, hasta: e.target.value || null })} />
              </Field>
            </div>

            <div>
              <p className="mb-2 text-[13px] font-medium text-text-secondary">Solo para</p>
              <div className="flex gap-2">
                {(['delivery', 'retiro'] as const).map((e) => {
                  const on = !!editando.solo_entregas?.includes(e);
                  return (
                    <button
                      key={e}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        const set = new Set(editando.solo_entregas || []);
                        if (on) set.delete(e);
                        else set.add(e);
                        setEditando({ ...editando, solo_entregas: set.size ? Array.from(set) : null });
                      }}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold ${on ? 'bg-ink text-white' : 'bg-surface-alt text-text-secondary ring-1 ring-border'}`}
                    >
                      {e === 'delivery' ? 'Delivery' : 'Retiro'}
                    </button>
                  );
                })}
              </div>
            </div>

            <Field label="Texto del badge" hint={`Opcional. Si lo dejás vacío se muestra «${etiquetaPromo({ ...editando, id: '' })}».`}>
              <Input value={editando.etiqueta || ''} onChange={(e) => setEditando({ ...editando, etiqueta: e.target.value })} maxLength={16} />
            </Field>

            <div className="divide-y divide-border/60 rounded-xl border border-border px-4">
              <FilaToggle titulo="Activa" checked={editando.activa} onChange={(v) => setEditando({ ...editando, activa: v })} />
              <FilaToggle
                titulo="No se combina con cupones"
                descripcion="Si el cliente tiene un cupón, tiene que elegir entre el cupón y esta promo."
                checked={editando.no_acumulable_cupon}
                onChange={(v) => setEditando({ ...editando, no_acumulable_cupon: v })}
              />
            </div>

            <p className="rounded-xl bg-gold-bg/60 px-4 py-3 text-xs text-text-secondary">{describir(editando, nombres)}</p>

            <div className="sticky bottom-0 -mx-6 flex justify-end gap-2 border-t border-border bg-surface/95 px-6 py-4 backdrop-blur">
              <Button variant="secondary" onClick={() => setEditando(null)} disabled={guardando}>
                Cancelar
              </Button>
              <Button variant="gold" onClick={guardar} loading={guardando}>
                Guardar
              </Button>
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
            <Button variant="danger" onClick={borrar}>
              Eliminar
            </Button>
          </>
        }
      >
        Los pedidos que ya la usaron conservan el descuento. Si solo querés frenarla un tiempo, pausala.
      </Modal>
    </div>
  );
}
