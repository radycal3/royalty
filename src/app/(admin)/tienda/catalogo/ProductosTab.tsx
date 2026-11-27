'use client';

import { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, Copy, Link2, Plus, Search, Trash2, X } from 'lucide-react';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, Select, SidePanel } from '@/components/ui';
import { FilaToggle, InputPesos, SelectorGaleria, SelectorImagen, Textarea, Toggle } from '@/components/tienda/admin-ui';
import { formatARS } from '@/lib/utils/format';
import { cambiarFlagProducto, cambiarStock, duplicarProducto, eliminarProducto, guardarProducto, reordenar } from './actions';
import type { CtxCatalogo, PresentacionAdmin, ProductoAdmin, ProductoInput } from './tipos';

const vacio = (categoria_id: string): ProductoInput => ({
  categoria_id,
  nombre: '',
  descripcion: '',
  precio: 0,
  precio_oferta: null,
  imagen_url: null,
  activo: true,
  sin_stock: false,
  destacado: false,
  etiqueta: null,
  producto_id: null,
  opcion_ids: [],
  grupo: null,
  solo_entregas: null,
  solo_pagos: null,
  stock: null,
  imagenes: [],
  presentaciones: [],
});

const presVacia = (): PresentacionAdmin => ({ nombre: '', precio: 0, precio_oferta: null, sin_stock: false, stock: null, activa: true, producto_id_sistema: null });

/** Campo de stock: vacío = sin control. */
function InputStock({ value, onChange, ariaLabel, chico = false }: { value: number | null; onChange: (v: number | null) => void; ariaLabel: string; chico?: boolean }) {
  return (
    <input
      type="text"
      inputMode="numeric"
      value={value == null ? '' : String(value)}
      onChange={(e) => {
        const d = e.target.value.replace(/\D/g, '').slice(0, 6);
        onChange(d === '' ? null : Number(d));
      }}
      placeholder="sin control"
      aria-label={ariaLabel}
      className={`w-full rounded-xl border border-border bg-surface px-3 tabular-nums text-text-primary placeholder:text-text-muted focus:border-gold focus:outline-none ${chico ? 'py-1.5 text-xs' : 'py-2.5 text-sm'}`}
    />
  );
}

const ENTREGAS = [
  { key: 'delivery', label: 'Delivery' },
  { key: 'retiro', label: 'Retiro' },
] as const;
const PAGOS = [
  { key: 'efectivo', label: 'Efectivo' },
  { key: 'transferencia', label: 'Transferencia' },
  { key: 'mercadopago', label: 'MercadoPago' },
] as const;

function normalizar(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

export default function ProductosTab({ catalogo, recargar, toast, subir }: CtxCatalogo) {
  const [busqueda, setBusqueda] = useState('');
  const [editando, setEditando] = useState<ProductoInput | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [aBorrar, setABorrar] = useState<ProductoAdmin | null>(null);
  const [trabajando, setTrabajando] = useState<string | null>(null);

  const porCategoria = useMemo(() => {
    const q = normalizar(busqueda.trim());
    return catalogo.categorias.map((c) => ({
      categoria: c,
      productos: catalogo.productos
        .filter((p) => p.categoria_id === c.id)
        .filter((p) => !q || normalizar(p.nombre).includes(q) || normalizar(p.descripcion || '').includes(q)),
    }));
  }, [catalogo, busqueda]);

  const nombreSistema = useMemo(() => new Map(catalogo.productosSistema.map((p) => [p.id, p.nombre])), [catalogo.productosSistema]);
  const nombreOpcion = useMemo(() => new Map(catalogo.opciones.map((o) => [o.id, o.nombre])), [catalogo.opciones]);
  const gruposExistentes = useMemo(() => Array.from(new Set(catalogo.productos.map((p) => p.grupo).filter((g): g is string => !!g))).sort(), [catalogo.productos]);
  const [stockEditando, setStockEditando] = useState<{ id: string; valor: number | null } | null>(null);

  async function guardarStockRapido() {
    if (!stockEditando) return;
    const r = await cambiarStock('producto', stockEditando.id, stockEditando.valor);
    setStockEditando(null);
    if (!r.ok) return toast(r.mensaje, 'error');
    toast('Stock actualizado');
    await recargar();
  }

  async function flag(p: ProductoAdmin, campo: 'activo' | 'sin_stock', valor: boolean) {
    setTrabajando(p.id + campo);
    const r = await cambiarFlagProducto(p.id, campo, valor);
    setTrabajando(null);
    if (!r.ok) return toast(r.mensaje, 'error');
    await recargar();
  }

  async function mover(lista: ProductoAdmin[], idx: number, dir: -1 | 1) {
    const j = idx + dir;
    if (j < 0 || j >= lista.length) return;
    const ids = lista.map((p) => p.id);
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    setTrabajando('orden');
    const r = await reordenar('productos', ids);
    setTrabajando(null);
    if (!r.ok) return toast(r.mensaje, 'error');
    await recargar();
  }

  async function guardar() {
    if (!editando) return;
    setGuardando(true);
    const r = await guardarProducto(editando);
    setGuardando(false);
    if (!r.ok) return toast(r.mensaje, 'error');
    toast(editando.id ? 'Producto actualizado' : 'Producto creado');
    setEditando(null);
    await recargar();
  }

  async function duplicar(p: ProductoAdmin) {
    setTrabajando(p.id + 'dup');
    const r = await duplicarProducto(p.id);
    setTrabajando(null);
    if (!r.ok) return toast(r.mensaje, 'error');
    toast('Copia creada (oculta hasta que la actives)');
    await recargar();
  }

  async function borrar() {
    if (!aBorrar) return;
    const r = await eliminarProducto(aBorrar.id);
    setABorrar(null);
    if (!r.ok) return toast(r.mensaje, 'error');
    toast('Producto eliminado');
    await recargar();
  }

  if (catalogo.categorias.length === 0) {
    return (
      <Card>
        <EmptyState title="Primero creá una categoría" description="Los productos se agrupan en categorías (ej. Burgers, Complementos, Bebidas). Andá a la pestaña Categorías." />
      </Card>
    );
  }

  const oferta = editando?.precio_oferta && editando.precio > 0 && editando.precio_oferta < editando.precio
    ? Math.round((1 - editando.precio_oferta / editando.precio) * 100)
    : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
          <Input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar producto…" className="pl-10" aria-label="Buscar producto" />
        </div>
        <Button variant="gold" onClick={() => setEditando(vacio(catalogo.categorias[0].id))}>
          <Plus className="h-4 w-4" /> Nuevo producto
        </Button>
      </div>

      {porCategoria.map(({ categoria, productos }) =>
        productos.length === 0 && busqueda ? null : (
          <section key={categoria.id}>
            <div className="mb-2 flex items-center gap-2">
              <h2 className="font-display text-2xl text-text-primary">{categoria.nombre}</h2>
              <span className="text-xs text-text-muted">{productos.length}</span>
              {!categoria.activa && <Badge color="gray">Categoría oculta</Badge>}
            </div>
            {productos.length === 0 ? (
              <Card>
                <p className="text-sm text-text-muted">Sin productos.</p>
              </Card>
            ) : (
              <Card padded={false} className="divide-y divide-border/60 overflow-hidden">
                {productos.map((p, idx) => (
                  <div key={p.id} className={`flex items-center gap-3 px-3 py-3 sm:px-4 ${!p.activo ? 'bg-surface-alt/60' : ''}`}>
                    {!busqueda && (
                      <div className="flex flex-col">
                        <button
                          onClick={() => mover(productos, idx, -1)}
                          disabled={idx === 0 || trabajando === 'orden'}
                          aria-label={`Subir ${p.nombre}`}
                          className="rounded p-0.5 text-text-muted hover:bg-surface-sunken hover:text-text-primary disabled:opacity-25"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => mover(productos, idx, 1)}
                          disabled={idx === productos.length - 1 || trabajando === 'orden'}
                          aria-label={`Bajar ${p.nombre}`}
                          className="rounded p-0.5 text-text-muted hover:bg-surface-sunken hover:text-text-primary disabled:opacity-25"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                    <button
                      onClick={() => setEditando({ ...p })}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-surface-sunken">
                        {p.imagen_url && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={p.imagen_url} alt="" className={`h-full w-full object-cover ${!p.activo ? 'opacity-50 grayscale' : ''}`} />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className={`truncate text-sm font-semibold ${p.activo ? 'text-text-primary' : 'text-text-muted'}`}>{p.nombre}</p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                          {p.presentaciones.length > 0 ? (
                            <span className="font-semibold text-text-primary tabular-nums">
                              Desde {formatARS(Math.min(...p.presentaciones.map((x) => (x.precio_oferta && x.precio_oferta < x.precio ? x.precio_oferta : x.precio))))} ·{' '}
                              <span className="font-normal text-text-muted">{p.presentaciones.length} presentaciones</span>
                            </span>
                          ) : p.precio_oferta != null ? (
                            <>
                              <span className="font-semibold text-text-primary tabular-nums">{formatARS(p.precio_oferta)}</span>
                              <span className="text-text-muted line-through tabular-nums">{formatARS(p.precio)}</span>
                            </>
                          ) : (
                            <span className="font-semibold text-text-primary tabular-nums">{formatARS(p.precio)}</span>
                          )}
                          {p.etiqueta && <Badge color="gold">{p.etiqueta}</Badge>}
                          {(p.sin_stock || p.stock === 0) && <Badge color="red">Sin stock</Badge>}
                          {p.grupo && <span className="text-text-muted">{p.grupo}</span>}
                          {(p.solo_entregas || p.solo_pagos) && <Badge color="yellow">Con condiciones</Badge>}
                          {!p.producto_id && (
                            <span className="inline-flex items-center gap-1 text-warning" title="Sin vincular: sus ventas no descuentan insumos ni suman costo">
                              <Link2 className="h-3 w-3" /> sin receta
                            </span>
                          )}
                          {p.opcion_ids.length > 0 && <span className="text-text-muted">{p.opcion_ids.length} opciones</span>}
                        </div>
                      </div>
                    </button>
                    <div className="hidden items-center gap-4 sm:flex">
                      {p.presentaciones.length === 0 && (
                        <div className="flex w-20 flex-col items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                          Stock
                          {stockEditando?.id === p.id ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                guardarStockRapido();
                              }}
                              onBlur={(e) => {
                                if (!e.currentTarget.contains(e.relatedTarget as Node)) guardarStockRapido();
                              }}
                            >
                              <InputStock chico value={stockEditando.valor} onChange={(v) => setStockEditando({ id: p.id, valor: v })} ariaLabel={`Stock de ${p.nombre}`} />
                            </form>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setStockEditando({ id: p.id, valor: p.stock })}
                              className={`w-full rounded-lg px-2 py-1 text-xs font-semibold normal-case tracking-normal tabular-nums transition-colors hover:bg-surface-alt ${
                                p.stock === 0 ? 'text-negative' : p.stock != null && p.stock <= catalogo.mostrarStockDesde ? 'text-warning' : 'text-text-secondary'
                              }`}
                              title="Tocá para editar el stock (vacío = sin control)"
                            >
                              {p.stock == null ? '∞' : p.stock}
                            </button>
                          )}
                        </div>
                      )}
                      <label className="flex flex-col items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                        Visible
                        <Toggle size="sm" checked={p.activo} disabled={trabajando === p.id + 'activo'} onChange={(v) => flag(p, 'activo', v)} label={`Visible: ${p.nombre}`} />
                      </label>
                      <label className="flex flex-col items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-text-muted">
                        Hay stock
                        <Toggle size="sm" checked={!p.sin_stock} disabled={trabajando === p.id + 'sin_stock'} onChange={(v) => flag(p, 'sin_stock', !v)} label={`Hay stock: ${p.nombre}`} />
                      </label>
                    </div>
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => duplicar(p)}
                        disabled={trabajando === p.id + 'dup'}
                        aria-label={`Duplicar ${p.nombre}`}
                        title="Duplicar"
                        className="rounded-lg p-2 text-text-muted transition-colors hover:bg-surface-alt hover:text-text-primary disabled:opacity-40"
                      >
                        <Copy className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => setABorrar(p)}
                        aria-label={`Eliminar ${p.nombre}`}
                        title="Eliminar"
                        className="rounded-lg p-2 text-text-muted transition-colors hover:bg-negative-bg hover:text-negative"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </Card>
            )}
          </section>
        )
      )}

      <SidePanel
        open={!!editando}
        onClose={() => !guardando && setEditando(null)}
        title={editando?.id ? 'Editar producto' : 'Nuevo producto'}
        subtitle={editando?.id ? editando.nombre : undefined}
      >
        {editando && (
          <div className="space-y-5">
            <Field label="Foto principal">
              <SelectorImagen url={editando.imagen_url} onChange={(u) => setEditando({ ...editando, imagen_url: u })} subir={(f) => subir(f, 'productos')} />
            </Field>
            <Field label="Más fotos (galería)" hint="El cliente las desliza en la ficha del producto. Hasta 8.">
              <SelectorGaleria urls={editando.imagenes} onChange={(u) => setEditando({ ...editando, imagenes: u })} subir={(f) => subir(f, 'productos')} />
            </Field>
            <Field label="Nombre">
              <Input value={editando.nombre} onChange={(e) => setEditando({ ...editando, nombre: e.target.value })} maxLength={120} placeholder="Ej. ROYAL Doble + Papas Fritas" />
            </Field>
            <Field label="Descripción" hint="Lo que lleva. Se muestra en la ficha del producto.">
              <Textarea rows={3} value={editando.descripcion || ''} onChange={(e) => setEditando({ ...editando, descripcion: e.target.value })} maxLength={1000} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Categoría">
                <Select value={editando.categoria_id} onChange={(e) => setEditando({ ...editando, categoria_id: e.target.value })}>
                  {catalogo.categorias.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nombre}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Grupo" hint="Opcional. Subtítulo dentro de la categoría (ej. Clásicas, Promos).">
                <Input
                  value={editando.grupo || ''}
                  onChange={(e) => setEditando({ ...editando, grupo: e.target.value })}
                  list="rb-grupos"
                  maxLength={40}
                  placeholder="Sin grupo"
                />
                <datalist id="rb-grupos">
                  {gruposExistentes.map((g) => (
                    <option key={g} value={g} />
                  ))}
                </datalist>
              </Field>
            </div>

            <div>
              <p className="mb-2 text-[13px] font-medium text-text-secondary">Precio</p>
              <div className="mb-3 grid grid-cols-2 gap-1 rounded-xl bg-surface-alt p-1" role="radiogroup" aria-label="Tipo de precio">
                {[
                  { k: false, l: 'Un solo precio' },
                  { k: true, l: 'Varias presentaciones' },
                ].map((o) => {
                  const activo = editando.presentaciones.length > 0 === o.k;
                  return (
                    <button
                      key={String(o.k)}
                      type="button"
                      role="radio"
                      aria-checked={activo}
                      onClick={() => {
                        if (o.k && editando.presentaciones.length === 0) {
                          setEditando({
                            ...editando,
                            presentaciones: [
                              { ...presVacia(), nombre: 'Simple', precio: editando.precio, precio_oferta: editando.precio_oferta, producto_id_sistema: editando.producto_id },
                              presVacia(),
                            ],
                          });
                        }
                        if (!o.k && editando.presentaciones.length > 0) {
                          const primera = editando.presentaciones[0];
                          setEditando({ ...editando, presentaciones: [], precio: primera.precio, precio_oferta: primera.precio_oferta });
                        }
                      }}
                      className={`rounded-lg py-2 text-sm font-semibold transition-all ${activo ? 'bg-ink text-white shadow-sm' : 'text-text-secondary hover:text-text-primary'}`}
                    >
                      {o.l}
                    </button>
                  );
                })}
              </div>

              {editando.presentaciones.length === 0 ? (
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Precio">
                    <InputPesos value={editando.precio} onChange={(v) => setEditando({ ...editando, precio: v ?? 0 })} ariaLabel="Precio" />
                  </Field>
                  <Field label="Precio de oferta" hint={oferta ? `Se muestra ${oferta}% OFF con el precio tachado` : 'Opcional'}>
                    <InputPesos value={editando.precio_oferta} onChange={(v) => setEditando({ ...editando, precio_oferta: v })} placeholder="Sin oferta" ariaLabel="Precio de oferta" />
                  </Field>
                  <Field label="Stock" hint="Vacío = no se controla. En 0 se muestra sin stock.">
                    <InputStock value={editando.stock} onChange={(v) => setEditando({ ...editando, stock: v })} ariaLabel="Stock" />
                  </Field>
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-text-muted">El cliente elige una (ej. Simple / Doble / Triple). La tarjeta muestra «Desde» el precio más bajo.</p>
                  {editando.presentaciones.map((pr, i) => {
                    const setPr = (cambio: Partial<PresentacionAdmin>) =>
                      setEditando({ ...editando, presentaciones: editando.presentaciones.map((x, j) => (j === i ? { ...x, ...cambio } : x)) });
                    return (
                      <div key={pr.id ?? `n${i}`} className={`rounded-xl border border-border p-3 ${pr.activa ? 'bg-surface-alt/60' : 'bg-surface-sunken/60 opacity-70'}`}>
                        <div className="flex items-center gap-2">
                          <Input value={pr.nombre} onChange={(e) => setPr({ nombre: e.target.value })} placeholder="Nombre (ej. Doble)" aria-label="Nombre de la presentación" maxLength={60} />
                          <button
                            type="button"
                            aria-label="Subir"
                            disabled={i === 0}
                            onClick={() => {
                              const n = [...editando.presentaciones];
                              [n[i - 1], n[i]] = [n[i], n[i - 1]];
                              setEditando({ ...editando, presentaciones: n });
                            }}
                            className="rounded p-1 text-text-muted hover:text-text-primary disabled:opacity-25"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="Bajar"
                            disabled={i === editando.presentaciones.length - 1}
                            onClick={() => {
                              const n = [...editando.presentaciones];
                              [n[i + 1], n[i]] = [n[i], n[i + 1]];
                              setEditando({ ...editando, presentaciones: n });
                            }}
                            className="rounded p-1 text-text-muted hover:text-text-primary disabled:opacity-25"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label="Quitar presentación"
                            onClick={() => setEditando({ ...editando, presentaciones: editando.presentaciones.filter((_, j) => j !== i) })}
                            className="rounded p-1 text-text-muted hover:text-negative"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          <InputPesos value={pr.precio} onChange={(v) => setPr({ precio: v ?? 0 })} ariaLabel="Precio de la presentación" />
                          <InputPesos value={pr.precio_oferta} onChange={(v) => setPr({ precio_oferta: v })} placeholder="Oferta" ariaLabel="Oferta de la presentación" />
                          <InputStock value={pr.stock} onChange={(v) => setPr({ stock: v })} ariaLabel="Stock de la presentación" />
                        </div>
                        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2">
                          <label className="flex items-center gap-2 text-xs text-text-secondary">
                            <Toggle size="sm" checked={pr.activa} onChange={(v) => setPr({ activa: v })} label="Visible" /> Visible
                          </label>
                          <label className="flex items-center gap-2 text-xs text-text-secondary">
                            <Toggle size="sm" checked={!pr.sin_stock} onChange={(v) => setPr({ sin_stock: !v })} label="Hay stock" /> Hay stock
                          </label>
                        </div>
                        <Select
                          className="mt-2 !py-2 text-xs"
                          value={pr.producto_id_sistema || ''}
                          onChange={(e) => setPr({ producto_id_sistema: e.target.value || null })}
                          aria-label="Producto con receta de esta presentación"
                        >
                          <option value="">Receta: la del producto</option>
                          {catalogo.productosSistema.map((ps) => (
                            <option key={ps.id} value={ps.id}>
                              Receta: {ps.nombre}
                            </option>
                          ))}
                        </Select>
                      </div>
                    );
                  })}
                  <Button variant="secondary" size="sm" onClick={() => setEditando({ ...editando, presentaciones: [...editando.presentaciones, presVacia()] })}>
                    <Plus className="h-3.5 w-3.5" /> Agregar presentación
                  </Button>
                </div>
              )}
            </div>

            <div className="rounded-xl border border-border p-4">
              <p className="text-sm font-medium text-text-primary">Condiciones de compra</p>
              <p className="mt-0.5 text-xs text-text-muted">Si marcás alguna, el producto solo se puede pedir así (y la tienda lo avisa). Sin marcar = sin restricción.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {ENTREGAS.map((e) => {
                  const on = !!editando.solo_entregas?.includes(e.key);
                  return (
                    <button
                      key={e.key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        const set = new Set(editando.solo_entregas || []);
                        if (on) set.delete(e.key);
                        else set.add(e.key);
                        setEditando({ ...editando, solo_entregas: set.size ? Array.from(set) : null });
                      }}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${on ? 'bg-ink text-white' : 'bg-surface-alt text-text-secondary ring-1 ring-border hover:text-text-primary'}`}
                    >
                      Solo {e.label.toLowerCase()}
                    </button>
                  );
                })}
                {PAGOS.map((m) => {
                  const on = !!editando.solo_pagos?.includes(m.key);
                  return (
                    <button
                      key={m.key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        const set = new Set(editando.solo_pagos || []);
                        if (on) set.delete(m.key);
                        else set.add(m.key);
                        setEditando({ ...editando, solo_pagos: set.size ? Array.from(set) : null });
                      }}
                      className={`rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${on ? 'bg-ink text-white' : 'bg-surface-alt text-text-secondary ring-1 ring-border hover:text-text-primary'}`}
                    >
                      Pago {m.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <Field label="Etiqueta" hint="Opcional, ej. NUEVO, ROYAL FAMILY, EDICIÓN LIMITADA.">
              <Input value={editando.etiqueta || ''} onChange={(e) => setEditando({ ...editando, etiqueta: e.target.value })} maxLength={30} />
            </Field>

            <div className="divide-y divide-border/60 rounded-xl border border-border px-4">
              <FilaToggle titulo="Visible en la tienda" checked={editando.activo} onChange={(v) => setEditando({ ...editando, activo: v })} />
              <FilaToggle
                titulo="Hay stock"
                descripcion="Si lo apagás, el producto se ve pero no se puede pedir."
                checked={!editando.sin_stock}
                onChange={(v) => setEditando({ ...editando, sin_stock: !v })}
              />
              <FilaToggle titulo="Destacado" descripcion="Aparece primero, resaltado." checked={editando.destacado} onChange={(v) => setEditando({ ...editando, destacado: v })} />
            </div>

            <Field
              label="Producto con receta (costos)"
              hint="Vincula esta venta con el producto de tu sistema: así cada pedido suma su costo y descuenta los insumos del stock, igual que con el Excel de Pedix."
            >
              <Select value={editando.producto_id || ''} onChange={(e) => setEditando({ ...editando, producto_id: e.target.value || null })}>
                <option value="">— Sin vincular —</option>
                {catalogo.productosSistema.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                  </option>
                ))}
              </Select>
              {editando.producto_id && <p className="mt-1.5 text-xs text-positive">Vinculado a «{nombreSistema.get(editando.producto_id) ?? '…'}»</p>}
            </Field>

            <Field label="Opciones y extras" hint="Grupos compartidos (Extras, Condimento…). Se editan en la pestaña Opciones.">
              <div className="space-y-2">
                {editando.opcion_ids.map((oid, i) => (
                  <div key={oid} className="flex items-center gap-2 rounded-xl border border-border bg-surface-alt px-3 py-2">
                    <span className="flex-1 truncate text-sm text-text-primary">{nombreOpcion.get(oid) ?? 'Opción'}</span>
                    <button
                      type="button"
                      aria-label="Subir"
                      disabled={i === 0}
                      onClick={() => {
                        const ids = [...editando.opcion_ids];
                        [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
                        setEditando({ ...editando, opcion_ids: ids });
                      }}
                      className="rounded p-1 text-text-muted hover:text-text-primary disabled:opacity-25"
                    >
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Bajar"
                      disabled={i === editando.opcion_ids.length - 1}
                      onClick={() => {
                        const ids = [...editando.opcion_ids];
                        [ids[i + 1], ids[i]] = [ids[i], ids[i + 1]];
                        setEditando({ ...editando, opcion_ids: ids });
                      }}
                      className="rounded p-1 text-text-muted hover:text-text-primary disabled:opacity-25"
                    >
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Quitar"
                      onClick={() => setEditando({ ...editando, opcion_ids: editando.opcion_ids.filter((x) => x !== oid) })}
                      className="rounded p-1 text-text-muted hover:text-negative"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                {catalogo.opciones.filter((o) => !editando.opcion_ids.includes(o.id)).length > 0 && (
                  <Select
                    value=""
                    onChange={(e) => e.target.value && setEditando({ ...editando, opcion_ids: [...editando.opcion_ids, e.target.value] })}
                    aria-label="Agregar opción"
                  >
                    <option value="">+ Agregar opción…</option>
                    {catalogo.opciones
                      .filter((o) => !editando.opcion_ids.includes(o.id))
                      .map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.nombre} ({o.items.length} ítems)
                        </option>
                      ))}
                  </Select>
                )}
              </div>
            </Field>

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
        Se borra de la tienda. Si ya tiene pedidos no se puede borrar: en ese caso ocultalo.
      </Modal>
    </div>
  );
}
