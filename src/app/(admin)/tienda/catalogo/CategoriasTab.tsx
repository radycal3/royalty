'use client';

import { useState } from 'react';
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2 } from 'lucide-react';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, SidePanel } from '@/components/ui';
import { FilaToggle, SelectorImagen, Toggle } from '@/components/tienda/admin-ui';
import { eliminarCategoria, guardarCategoria, reordenar } from './actions';
import type { CategoriaAdmin, CategoriaInput, CtxCatalogo } from './tipos';

export default function CategoriasTab({ catalogo, recargar, toast, subir }: CtxCatalogo) {
  const [editando, setEditando] = useState<CategoriaInput | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [aBorrar, setABorrar] = useState<CategoriaAdmin | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const cats = catalogo.categorias;

  async function mover(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= cats.length) return;
    const ids = cats.map((c) => c.id);
    [ids[i], ids[j]] = [ids[j], ids[i]];
    setOcupado(true);
    const r = await reordenar('categorias', ids);
    setOcupado(false);
    if (!r.ok) return toast(r.mensaje, 'error');
    await recargar();
  }

  async function activar(c: CategoriaAdmin, v: boolean) {
    setOcupado(true);
    const r = await guardarCategoria({ id: c.id, nombre: c.nombre, imagen_url: c.imagen_url, activa: v });
    setOcupado(false);
    if (!r.ok) return toast(r.mensaje, 'error');
    await recargar();
  }

  async function guardar() {
    if (!editando) return;
    setGuardando(true);
    const r = await guardarCategoria(editando);
    setGuardando(false);
    if (!r.ok) return toast(r.mensaje, 'error');
    toast(editando.id ? 'Categoría actualizada' : 'Categoría creada');
    setEditando(null);
    await recargar();
  }

  async function borrar() {
    if (!aBorrar) return;
    const r = await eliminarCategoria(aBorrar.id);
    setABorrar(null);
    if (!r.ok) return toast(r.mensaje, 'error');
    toast('Categoría eliminada');
    await recargar();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-text-secondary">El orden de acá es el orden de las pestañas en la tienda.</p>
        <Button variant="gold" onClick={() => setEditando({ nombre: '', imagen_url: null, activa: true })}>
          <Plus className="h-4 w-4" /> Nueva categoría
        </Button>
      </div>

      {cats.length === 0 ? (
        <Card>
          <EmptyState title="Sin categorías" description="Creá la primera, por ejemplo «Burgers»." />
        </Card>
      ) : (
        <Card padded={false} className="divide-y divide-border/60 overflow-hidden">
          {cats.map((c, i) => (
            <div key={c.id} className="flex items-center gap-3 px-4 py-3">
              <div className="flex flex-col">
                <button onClick={() => mover(i, -1)} disabled={i === 0 || ocupado} aria-label={`Subir ${c.nombre}`} className="rounded p-0.5 text-text-muted hover:text-text-primary disabled:opacity-25">
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => mover(i, 1)}
                  disabled={i === cats.length - 1 || ocupado}
                  aria-label={`Bajar ${c.nombre}`}
                  className="rounded p-0.5 text-text-muted hover:text-text-primary disabled:opacity-25"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="h-12 w-16 shrink-0 overflow-hidden rounded-lg bg-surface-sunken">
                {c.imagen_url && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={c.imagen_url} alt="" className="h-full w-full object-cover" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-text-primary">{c.nombre}</p>
                <p className="text-xs text-text-muted">{c.cantidad_productos} productos</p>
              </div>
              {!c.activa && <Badge color="gray">Oculta</Badge>}
              <Toggle size="sm" checked={c.activa} disabled={ocupado} onChange={(v) => activar(c, v)} label={`Visible: ${c.nombre}`} />
              <button
                onClick={() => setEditando({ id: c.id, nombre: c.nombre, imagen_url: c.imagen_url, activa: c.activa })}
                aria-label={`Editar ${c.nombre}`}
                className="rounded-lg p-2 text-text-muted hover:bg-surface-alt hover:text-text-primary"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button onClick={() => setABorrar(c)} aria-label={`Eliminar ${c.nombre}`} className="rounded-lg p-2 text-text-muted hover:bg-negative-bg hover:text-negative">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </Card>
      )}

      <SidePanel open={!!editando} onClose={() => !guardando && setEditando(null)} title={editando?.id ? 'Editar categoría' : 'Nueva categoría'}>
        {editando && (
          <div className="space-y-5">
            <Field label="Nombre">
              <Input value={editando.nombre} onChange={(e) => setEditando({ ...editando, nombre: e.target.value })} maxLength={60} />
            </Field>
            <Field label="Imagen de portada">
              <SelectorImagen
                url={editando.imagen_url}
                onChange={(u) => setEditando({ ...editando, imagen_url: u })}
                subir={(f) => subir(f, 'categorias')}
                aspecto="aspect-[16/9]"
              />
            </Field>
            <div className="rounded-xl border border-border px-4">
              <FilaToggle titulo="Visible en la tienda" checked={editando.activa} onChange={(v) => setEditando({ ...editando, activa: v })} />
            </div>
            <div className="flex justify-end gap-2">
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
        {aBorrar?.cantidad_productos ? 'Tiene productos: movelos a otra categoría antes de eliminarla.' : 'La categoría está vacía.'}
      </Modal>
    </div>
  );
}
