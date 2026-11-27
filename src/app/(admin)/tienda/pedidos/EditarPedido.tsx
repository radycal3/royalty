'use client';

// Editor de pedidos (nuevo / en preparación / listo): datos del cliente,
// entrega, pago, envío y productos. El servidor recalcula todo al guardar.

import { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, Search, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui';
import { calcularLinea, formatPesos } from '@/lib/tienda/calculo';
import type { CategoriaTienda, MedioPago, OpcionCongelada, ProductoTienda } from '@/lib/tienda/tipos';
import { editarPedido, obtenerCatalogoEdicion, type NuevoItemEdicion, type PedidoTablero } from './actions';

function totalCongelado(precioUnitario: number, opciones: OpcionCongelada[], cantidad: number) {
  let porUnidad = 0;
  let porLinea = 0;
  for (const o of opciones) {
    const v = Number(o.precio) * Number(o.cantidad);
    if (o.por_unidad === false) porLinea += v;
    else porUnidad += v;
  }
  return (precioUnitario + porUnidad) * cantidad + porLinea;
}

const input = 'w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:border-gold focus:outline-none';

function Paso({ valor, onChange, min = 1 }: { valor: number; onChange: (n: number) => void; min?: number }) {
  return (
    <div className="flex items-center rounded-lg border border-border">
      <button type="button" aria-label="Menos" onClick={() => onChange(Math.max(min, valor - 1))} className="p-1.5 text-text-secondary hover:text-text-primary disabled:opacity-30" disabled={valor <= min}>
        <Minus className="h-3.5 w-3.5" />
      </button>
      <span className="w-7 text-center text-sm font-semibold tabular-nums">{valor}</span>
      <button type="button" aria-label="Más" onClick={() => onChange(Math.min(50, valor + 1))} className="p-1.5 text-text-secondary hover:text-text-primary">
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

type NuevoLocal = NuevoItemEdicion & { key: string; nombre: string; total: number; detalle: string };

export function ModalEditar({ p, onClose, onGuardado }: { p: PedidoTablero | null; onClose: () => void; onGuardado: (msg: string) => void }) {
  const [nombre, setNombre] = useState('');
  const [telefono, setTelefono] = useState('');
  const [direccion, setDireccion] = useState('');
  const [referencia, setReferencia] = useState('');
  const [nota, setNota] = useState('');
  const [medio, setMedio] = useState<MedioPago>('efectivo');
  const [envio, setEnvio] = useState('');
  const [cantidades, setCantidades] = useState<Record<string, number>>({});
  const [nuevos, setNuevos] = useState<NuevoLocal[]>([]);
  const [catalogo, setCatalogo] = useState<CategoriaTienda[] | null>(null);
  const [agregando, setAgregando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!p) return;
    setNombre(p.cliente_nombre);
    setTelefono(p.cliente_telefono.replace(/^549/, ''));
    setDireccion(p.direccion ?? '');
    setReferencia(p.referencia ?? '');
    setNota(p.nota ?? '');
    setMedio(p.medio_pago);
    setEnvio(String(Math.round(p.envio)));
    setCantidades(Object.fromEntries(p.items.map((i) => [i.id, i.cantidad])));
    setNuevos([]);
    setAgregando(false);
    setError(null);
  }, [p?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!p) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && !guardando && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [p, guardando, onClose]);

  const subtotal = useMemo(() => {
    if (!p) return 0;
    let s = 0;
    for (const it of p.items) {
      const c = cantidades[it.id];
      if (c) s += totalCongelado(it.precio_unitario, it.opciones, c);
    }
    return s + nuevos.reduce((a, n) => a + n.total, 0);
  }, [p, cantidades, nuevos]);

  if (!p) return null;
  const descuento = Math.min(p.descuento, subtotal);
  const promos = Math.min(p.descuento_promos, Math.max(0, subtotal - descuento));
  const envioNum = p.tipo_entrega === 'delivery' ? Math.max(0, Math.round(Number(envio) || 0)) : 0;
  const total = Math.max(0, subtotal - descuento - promos + envioNum);
  const quedan = p.items.filter((i) => cantidades[i.id]).length + nuevos.length;

  async function guardar() {
    if (!p) return;
    setGuardando(true);
    setError(null);
    try {
      const r = await editarPedido(p.id, {
        cliente_nombre: nombre,
        cliente_telefono: telefono,
        direccion: p.tipo_entrega === 'delivery' ? direccion : null,
        referencia: referencia || null,
        nota: nota || null,
        medio_pago: medio,
        envio: p.tipo_entrega === 'delivery' ? envioNum : null,
        items: p.items.filter((i) => cantidades[i.id]).map((i) => ({ id: i.id, cantidad: cantidades[i.id] })),
        nuevos: nuevos.map(({ producto_id, presentacion_id, selecciones, cantidad, nota }) => ({ producto_id, presentacion_id, selecciones, cantidad, nota })),
      });
      if (!r.ok) {
        setError(r.mensaje);
        return;
      }
      onGuardado(`Pedido #${p.numero} actualizado`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar');
    } finally {
      setGuardando(false);
    }
  }

  async function abrirAgregar() {
    setAgregando(true);
    if (!catalogo) {
      try {
        setCatalogo(await obtenerCatalogoEdicion());
      } catch (e) {
        setError(e instanceof Error ? e.message : 'No se pudo cargar la carta');
      }
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-0 sm:items-center sm:p-4 print:hidden" role="dialog" aria-modal="true" aria-label={`Editar pedido #${p.numero}`}>
      <div className="absolute inset-0 bg-ink/40 backdrop-blur-[2px]" onClick={() => !guardando && onClose()} />
      <div className="animate-scale-in relative flex max-h-[94dvh] w-full max-w-2xl flex-col rounded-t-3xl border border-border bg-surface shadow-[var(--shadow-pop)] sm:rounded-3xl">
        <header className="flex items-center justify-between border-b border-border px-6 py-4">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-gold-dark">Editar</p>
            <h2 className="font-display text-2xl text-text-primary">Pedido #{p.numero}</h2>
          </div>
          <button onClick={onClose} aria-label="Cerrar" className="rounded-xl p-2 text-text-muted hover:bg-surface-alt hover:text-text-primary">
            <X className="h-5 w-5" />
          </button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto px-6 py-5">
          {p.pagado && (
            <p className="rounded-xl bg-warning-bg px-3 py-2 text-xs text-warning">
              Está marcado como pagado: podés corregir datos, pero si el total cambia vas a tener que desmarcar el pago primero.
            </p>
          )}

          <section className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs font-medium text-text-secondary">
              Nombre
              <input className={`${input} mt-1`} value={nombre} onChange={(e) => setNombre(e.target.value)} />
            </label>
            <label className="text-xs font-medium text-text-secondary">
              WhatsApp
              <input className={`${input} mt-1`} inputMode="tel" value={telefono} onChange={(e) => setTelefono(e.target.value)} />
            </label>
            {p.tipo_entrega === 'delivery' && (
              <>
                <label className="text-xs font-medium text-text-secondary sm:col-span-2">
                  Dirección
                  <input className={`${input} mt-1`} value={direccion} onChange={(e) => setDireccion(e.target.value)} />
                  <span className="mt-1 block text-[11px] text-text-muted">El pin del mapa (zona y seguimiento) no cambia: si la dirección es otra muy distinta, conviene duplicar el pedido.</span>
                </label>
                <label className="text-xs font-medium text-text-secondary">
                  Referencia
                  <input className={`${input} mt-1`} value={referencia} onChange={(e) => setReferencia(e.target.value)} />
                </label>
                <label className="text-xs font-medium text-text-secondary">
                  Envío ($)
                  <input className={`${input} mt-1`} inputMode="numeric" value={envio} onChange={(e) => setEnvio(e.target.value.replace(/\D/g, '').slice(0, 7))} />
                </label>
              </>
            )}
            <label className="text-xs font-medium text-text-secondary">
              Medio de pago
              <select className={`${input} mt-1`} value={medio} onChange={(e) => setMedio(e.target.value as MedioPago)}>
                <option value="efectivo">Efectivo</option>
                <option value="transferencia">Transferencia</option>
                <option value="mercadopago">MercadoPago</option>
              </select>
            </label>
            <label className="text-xs font-medium text-text-secondary sm:col-span-2">
              Nota del cliente
              <input className={`${input} mt-1`} value={nota} onChange={(e) => setNota(e.target.value)} />
            </label>
          </section>

          <section>
            <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted">Productos</h3>
            <ul className="divide-y divide-border/60 rounded-xl border border-border">
              {p.items.map((it) => {
                const c = cantidades[it.id] ?? 0;
                return (
                  <li key={it.id} className={`flex items-center gap-3 px-3.5 py-2.5 ${c ? '' : 'opacity-45'}`}>
                    <div className="min-w-0 flex-1">
                      <p className={`truncate text-sm font-semibold text-text-primary ${c ? '' : 'line-through'}`}>{it.nombre}</p>
                      {it.opciones.length > 0 && <p className="truncate text-xs text-text-muted">{it.opciones.map((o) => o.nombre).join(' · ')}</p>}
                    </div>
                    {c ? (
                      <>
                        <Paso valor={c} onChange={(n) => setCantidades((m) => ({ ...m, [it.id]: n }))} />
                        <span className="w-20 text-right text-sm tabular-nums text-text-secondary">{formatPesos(totalCongelado(it.precio_unitario, it.opciones, c))}</span>
                        <button onClick={() => setCantidades((m) => ({ ...m, [it.id]: 0 }))} aria-label="Quitar" className="rounded-lg p-1.5 text-text-muted hover:bg-negative-bg hover:text-negative">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </>
                    ) : (
                      <button onClick={() => setCantidades((m) => ({ ...m, [it.id]: it.cantidad }))} className="text-xs font-semibold text-brand hover:underline">
                        Volver a agregar
                      </button>
                    )}
                  </li>
                );
              })}
              {nuevos.map((n) => (
                <li key={n.key} className="flex items-center gap-3 bg-gold-bg/40 px-3.5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-text-primary">
                      <span className="mr-1 rounded bg-gold px-1.5 py-0.5 text-[10px] font-bold uppercase text-ink">Nuevo</span>
                      {n.cantidad}× {n.nombre}
                    </p>
                    {n.detalle && <p className="truncate text-xs text-text-muted">{n.detalle}</p>}
                  </div>
                  <span className="w-20 text-right text-sm tabular-nums text-text-secondary">{formatPesos(n.total)}</span>
                  <button onClick={() => setNuevos((l) => l.filter((x) => x.key !== n.key))} aria-label="Quitar" className="rounded-lg p-1.5 text-text-muted hover:bg-negative-bg hover:text-negative">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
            {!agregando ? (
              <Button size="sm" variant="secondary" className="mt-2" onClick={abrirAgregar}>
                <Plus className="h-3.5 w-3.5" /> Agregar producto
              </Button>
            ) : (
              <SelectorProducto
                catalogo={catalogo}
                onCancelar={() => setAgregando(false)}
                onAgregar={(n) => {
                  setNuevos((l) => [...l, n]);
                  setAgregando(false);
                }}
              />
            )}
          </section>

          <dl className="space-y-1 rounded-xl bg-surface-alt px-4 py-3 text-sm">
            <div className="flex justify-between text-text-secondary">
              <dt>Subtotal</dt>
              <dd className="tabular-nums">{formatPesos(subtotal)}</dd>
            </div>
            {descuento > 0 && (
              <div className="flex justify-between text-positive">
                <dt>Descuento{p.cupon_codigo ? ` (${p.cupon_codigo})` : ''}</dt>
                <dd className="tabular-nums">−{formatPesos(descuento)}</dd>
              </div>
            )}
            {promos > 0 && (
              <div className="flex justify-between text-positive">
                <dt>Promociones</dt>
                <dd className="tabular-nums">−{formatPesos(promos)}</dd>
              </div>
            )}
            {p.tipo_entrega === 'delivery' && (
              <div className="flex justify-between text-text-secondary">
                <dt>Envío</dt>
                <dd className="tabular-nums">{envioNum ? formatPesos(envioNum) : 'Gratis'}</dd>
              </div>
            )}
            <div className="flex justify-between border-t border-border pt-1.5 font-semibold text-text-primary">
              <dt>Total nuevo</dt>
              <dd className="tabular-nums">
                {formatPesos(total)}
                {Math.round(total) !== Math.round(p.total) && <span className="ml-2 text-xs font-normal text-text-muted">(antes {formatPesos(p.total)})</span>}
              </dd>
            </div>
          </dl>
          {error && <p className="rounded-xl bg-negative-bg px-3 py-2 text-sm text-negative">{error}</p>}
        </div>

        <footer className="flex justify-end gap-2 border-t border-border px-6 py-4">
          <Button variant="secondary" onClick={onClose} disabled={guardando}>
            Cancelar
          </Button>
          <Button variant="gold" onClick={guardar} loading={guardando} disabled={quedan === 0}>
            Guardar cambios
          </Button>
        </footer>
      </div>
    </div>
  );
}

function SelectorProducto({
  catalogo,
  onAgregar,
  onCancelar,
}: {
  catalogo: CategoriaTienda[] | null;
  onAgregar: (n: NuevoLocal) => void;
  onCancelar: () => void;
}) {
  const [busqueda, setBusqueda] = useState('');
  const [prod, setProd] = useState<ProductoTienda | null>(null);
  const [presentacion, setPresentacion] = useState<string | null>(null);
  const [sel, setSel] = useState<Record<string, number>>({});
  const [cantidad, setCantidad] = useState(1);
  const [nota, setNota] = useState('');

  const todos = useMemo(() => (catalogo ?? []).flatMap((c) => c.productos), [catalogo]);
  const q = busqueda.trim().toLowerCase();
  const lista = q ? todos.filter((p) => p.nombre.toLowerCase().includes(q)) : todos;

  const selecciones = Object.entries(sel)
    .filter(([, c]) => c > 0)
    .map(([item_id, c]) => ({ item_id, cantidad: c }));
  const linea = prod ? calcularLinea(prod, selecciones, cantidad, { presentacionId: presentacion }) : null;

  function elegir(p: ProductoTienda) {
    setProd(p);
    setPresentacion(p.presentaciones?.length ? p.presentaciones.find((x) => !x.sin_stock)?.id ?? null : null);
    setSel({});
    setCantidad(1);
    setNota('');
  }

  if (!catalogo) return <div className="mt-2 h-24 animate-pulse rounded-xl bg-surface-sunken" />;

  return (
    <div className="mt-2 rounded-xl border border-gold/40 bg-surface-alt p-3">
      {!prod ? (
        <>
          <label className="relative block">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
            <input autoFocus value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar producto" className={`${input} pl-9`} />
          </label>
          <ul className="mt-2 max-h-56 overflow-y-auto">
            {lista.map((p) => (
              <li key={p.id}>
                <button onClick={() => elegir(p)} disabled={p.sin_stock} className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-2 text-left text-sm hover:bg-surface disabled:opacity-40">
                  <span className="truncate text-text-primary">{p.nombre}</span>
                  <span className="shrink-0 tabular-nums text-text-muted">{p.sin_stock ? 'Sin stock' : formatPesos(p.precio_oferta ?? p.precio)}</span>
                </button>
              </li>
            ))}
            {lista.length === 0 && <li className="px-2 py-3 text-xs text-text-muted">Sin resultados</li>}
          </ul>
          <button onClick={onCancelar} className="mt-1 text-xs font-semibold text-text-muted hover:text-text-primary">
            Cancelar
          </button>
        </>
      ) : (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-text-primary">{prod.nombre}</p>
            <button onClick={() => setProd(null)} className="text-xs font-semibold text-brand hover:underline">
              Cambiar
            </button>
          </div>
          {prod.presentaciones?.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {prod.presentaciones.map((pr) => (
                <button
                  key={pr.id}
                  disabled={pr.sin_stock}
                  onClick={() => setPresentacion(pr.id)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-semibold disabled:opacity-40 ${presentacion === pr.id ? 'border-ink bg-ink text-white' : 'border-border text-text-secondary'}`}
                >
                  {pr.nombre} · {formatPesos(pr.precio_oferta ?? pr.precio)}
                </button>
              ))}
            </div>
          )}
          {prod.opciones.map((o) => (
            <div key={o.id}>
              <p className="mb-1 text-xs font-semibold text-text-secondary">
                {o.nombre}
                <span className="ml-1 font-normal text-text-muted">
                  {o.min_sel > 0 ? `(obligatorio, mín. ${o.min_sel})` : o.max_sel ? `(hasta ${o.max_sel})` : '(opcional)'}
                </span>
              </p>
              <div className="flex flex-wrap gap-1.5">
                {o.items.map((it) => {
                  const c = sel[it.id] ?? 0;
                  return o.permite_cantidad ? (
                    <span key={it.id} className="flex items-center gap-1 rounded-lg border border-border bg-surface px-2 py-1 text-xs">
                      {it.nombre}
                      {it.precio > 0 && <span className="text-text-muted">+{formatPesos(it.precio)}</span>}
                      <Paso valor={c} min={0} onChange={(n) => setSel((m) => ({ ...m, [it.id]: n }))} />
                    </span>
                  ) : (
                    <button
                      key={it.id}
                      disabled={it.sin_stock}
                      onClick={() =>
                        setSel((m) => {
                          const nuevo = { ...m };
                          if (o.max_sel === 1) for (const x of o.items) delete nuevo[x.id];
                          nuevo[it.id] = c ? 0 : 1;
                          return nuevo;
                        })
                      }
                      className={`rounded-lg border px-2.5 py-1 text-xs disabled:opacity-40 ${c ? 'border-ink bg-ink text-white' : 'border-border bg-surface text-text-secondary'}`}
                    >
                      {it.nombre}
                      {it.precio > 0 && ` +${formatPesos(it.precio)}`}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <Paso valor={cantidad} onChange={setCantidad} />
            <input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Nota (opcional)" className={`${input} max-w-xs flex-1`} />
          </div>
          {linea && !linea.ok && <p className="text-xs text-negative">{linea.error}</p>}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={onCancelar}>
              Cancelar
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!linea?.ok}
              onClick={() =>
                linea?.ok &&
                onAgregar({
                  key: `${prod.id}-${Date.now()}`,
                  producto_id: prod.id,
                  presentacion_id: presentacion,
                  selecciones,
                  cantidad,
                  nota: nota || undefined,
                  nombre: linea.presentacion ? `${prod.nombre} · ${linea.presentacion.nombre}` : prod.nombre,
                  total: linea.total,
                  detalle: linea.opciones.map((o) => (o.cantidad > 1 ? `${o.cantidad}× ${o.nombre}` : o.nombre)).join(' · '),
                })
              }
            >
              Agregar {linea?.ok ? formatPesos(linea.total) : ''}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
