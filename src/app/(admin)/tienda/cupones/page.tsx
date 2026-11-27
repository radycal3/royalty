'use client';

import { useCallback, useEffect, useState } from 'react';
import { Pencil, Plus, Ticket, Trash2 } from 'lucide-react';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, Select, SidePanel, Skeleton, useToast } from '@/components/ui';
import { FilaToggle, InputPesos, Toggle } from '@/components/tienda/admin-ui';
import { formatARS } from '@/lib/utils/format';
import { activarCupon, eliminarCupon, guardarCupon, obtenerCupones } from './actions';
import type { CuponAdmin, CuponInput } from './tipos';

const ESTADO: Record<CuponAdmin['estado'], { l: string; c: 'green' | 'gray' | 'red' | 'yellow' }> = {
  activo: { l: 'Activo', c: 'green' },
  inactivo: { l: 'Inactivo', c: 'gray' },
  vencido: { l: 'Vencido', c: 'red' },
  agotado: { l: 'Agotado', c: 'yellow' },
  programado: { l: 'Programado', c: 'yellow' },
};

function describir(c: Pick<CuponAdmin, 'tipo' | 'valor' | 'minimo'>) {
  const base = c.tipo === 'porcentaje' ? `${c.valor}% OFF` : c.tipo === 'monto' ? `${formatARS(c.valor)} de descuento` : 'Envío gratis';
  return c.minimo > 0 ? `${base} · desde ${formatARS(c.minimo)}` : base;
}

function fecha(s: string | null) {
  if (!s) return null;
  const [y, m, d] = s.split('-');
  return `${d}/${m}/${y.slice(2)}`;
}

const nuevo = (): CuponInput => ({
  codigo: '',
  descripcion: '',
  tipo: 'porcentaje',
  valor: 10,
  minimo: 0,
  desde: null,
  hasta: null,
  usos_max: null,
  un_uso_por_cliente: false,
  activo: true,
});

export default function CuponesPage() {
  const { show, Toast } = useToast();
  const [cupones, setCupones] = useState<CuponAdmin[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editando, setEditando] = useState<CuponInput | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [aBorrar, setABorrar] = useState<CuponAdmin | null>(null);

  const cargar = useCallback(async () => {
    try {
      setCupones(await obtenerCupones());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron cargar los cupones');
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  async function guardar() {
    if (!editando) return;
    setGuardando(true);
    const r = await guardarCupon(editando);
    setGuardando(false);
    if (!r.ok) return show(r.mensaje, 'error');
    show(editando.id ? 'Cupón actualizado' : 'Cupón creado');
    setEditando(null);
    await cargar();
  }

  async function toggle(c: CuponAdmin, v: boolean) {
    const r = await activarCupon(c.id, v);
    if (!r.ok) return show(r.mensaje, 'error');
    await cargar();
  }

  async function borrar() {
    if (!aBorrar) return;
    const r = await eliminarCupon(aBorrar.id);
    setABorrar(null);
    if (!r.ok) return show(r.mensaje, 'error');
    show('Cupón eliminado');
    await cargar();
  }

  return (
    <div className="space-y-6 pb-16">
      <Toast />
      <PageHeader
        eyebrow="Tienda online"
        title="Cupones"
        description="Códigos de descuento para recuperar clientes, llenar una noche floja o premiar a la Royal Family. El cliente lo escribe al confirmar el pedido."
        actions={
          <Button variant="gold" onClick={() => setEditando(nuevo())}>
            <Plus className="h-4 w-4" /> Nuevo cupón
          </Button>
        }
      />

      {error && <div className="rounded-2xl border border-negative/20 bg-negative-bg px-4 py-3 text-sm text-negative">{error}</div>}

      {!cupones ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-20 rounded-2xl" />
          ))}
        </div>
      ) : cupones.length === 0 ? (
        <Card>
          <EmptyState icon={<Ticket />} title="Sin cupones" description="Creá el primero, por ejemplo VUELVE15: 15% para clientes que hace un mes no piden." />
        </Card>
      ) : (
        <Card padded={false} className="divide-y divide-border/60 overflow-hidden">
          {cupones.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-4">
              <span className="rounded-lg border border-dashed border-gold/60 bg-gold-bg/60 px-3 py-1.5 font-mono text-sm font-semibold tracking-wider text-brand">{c.codigo}</span>
              <div className="min-w-[180px] flex-1">
                <p className="text-sm font-semibold text-text-primary">{describir(c)}</p>
                <p className="text-xs text-text-muted">
                  {[
                    c.descripcion,
                    c.desde || c.hasta ? `${fecha(c.desde) ?? 'hoy'} → ${fecha(c.hasta) ?? 'sin fin'}` : null,
                    c.un_uso_por_cliente ? '1 por cliente' : null,
                  ]
                    .filter(Boolean)
                    .join(' · ') || 'Sin restricciones'}
                </p>
              </div>
              <div className="text-right text-xs">
                <p className="font-semibold text-text-primary tabular-nums">
                  {c.usos}
                  {c.usos_max != null && <span className="text-text-muted"> / {c.usos_max}</span>} usos
                </p>
                {c.descuento_total > 0 && <p className="text-text-muted tabular-nums">{formatARS(c.descuento_total)} descontados</p>}
              </div>
              <Badge color={ESTADO[c.estado].c}>{ESTADO[c.estado].l}</Badge>
              <Toggle size="sm" checked={c.activo} onChange={(v) => toggle(c, v)} label={`Activo: ${c.codigo}`} />
              <button
                onClick={() => {
                  // eslint-disable-next-line @typescript-eslint/no-unused-vars
                  const { usos, estado, descuento_total, pedidos, ...resto } = c;
                  setEditando(resto);
                }}
                aria-label={`Editar ${c.codigo}`}
                className="rounded-lg p-2 text-text-muted hover:bg-surface-alt hover:text-text-primary"
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button onClick={() => setABorrar(c)} aria-label={`Eliminar ${c.codigo}`} className="rounded-lg p-2 text-text-muted hover:bg-negative-bg hover:text-negative">
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </Card>
      )}

      <SidePanel open={!!editando} onClose={() => !guardando && setEditando(null)} title={editando?.id ? 'Editar cupón' : 'Nuevo cupón'}>
        {editando && (
          <div className="space-y-5">
            <Field label="Código" hint="Lo que escribe el cliente. Sin espacios.">
              <Input
                value={editando.codigo}
                onChange={(e) => setEditando({ ...editando, codigo: e.target.value.toUpperCase().replace(/\s/g, '') })}
                maxLength={30}
                className="font-mono tracking-wider"
                placeholder="VUELVE15"
              />
            </Field>
            <Field label="Descripción interna" hint="Opcional, para acordarte para qué era.">
              <Input value={editando.descripcion || ''} onChange={(e) => setEditando({ ...editando, descripcion: e.target.value })} maxLength={120} />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Tipo">
                <Select value={editando.tipo} onChange={(e) => setEditando({ ...editando, tipo: e.target.value as CuponInput['tipo'] })}>
                  <option value="porcentaje">Porcentaje</option>
                  <option value="monto">Monto fijo</option>
                  <option value="envio_gratis">Envío gratis</option>
                </Select>
              </Field>
              {editando.tipo === 'porcentaje' ? (
                <Field label="Porcentaje">
                  <div className="relative">
                    <Input type="number" min={1} max={100} value={editando.valor} onChange={(e) => setEditando({ ...editando, valor: Number(e.target.value) || 0 })} className="pr-8" />
                    <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-sm text-text-muted">%</span>
                  </div>
                </Field>
              ) : editando.tipo === 'monto' ? (
                <Field label="Descuento">
                  <InputPesos value={editando.valor} onChange={(v) => setEditando({ ...editando, valor: v ?? 0 })} ariaLabel="Monto del descuento" />
                </Field>
              ) : (
                <div />
              )}
            </div>
            <Field label="Compra mínima" hint="Se mide sobre los productos, sin el envío.">
              <InputPesos value={editando.minimo || null} onChange={(v) => setEditando({ ...editando, minimo: v ?? 0 })} placeholder="Sin mínimo" ariaLabel="Compra mínima" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Desde">
                <Input type="date" value={editando.desde || ''} onChange={(e) => setEditando({ ...editando, desde: e.target.value || null })} />
              </Field>
              <Field label="Hasta (inclusive)">
                <Input type="date" value={editando.hasta || ''} onChange={(e) => setEditando({ ...editando, hasta: e.target.value || null })} />
              </Field>
            </div>
            <Field label="Usos máximos" hint="Vacío = sin límite. Cuenta todos los clientes.">
              <Input
                type="number"
                min={1}
                value={editando.usos_max ?? ''}
                onChange={(e) => setEditando({ ...editando, usos_max: e.target.value === '' ? null : Math.max(1, Number(e.target.value) || 1) })}
              />
            </Field>
            <div className="divide-y divide-border/60 rounded-xl border border-border px-4">
              <FilaToggle
                titulo="Un uso por cliente"
                descripcion="Se controla por número de WhatsApp."
                checked={editando.un_uso_por_cliente}
                onChange={(v) => setEditando({ ...editando, un_uso_por_cliente: v })}
              />
              <FilaToggle titulo="Activo" checked={editando.activo} onChange={(v) => setEditando({ ...editando, activo: v })} />
            </div>
            <div className="rounded-xl bg-surface-alt px-4 py-3 text-sm text-text-secondary">
              <span className="font-mono font-semibold text-brand">{editando.codigo || 'CODIGO'}</span> → {describir(editando)}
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
        title={`¿Eliminar ${aBorrar?.codigo ?? ''}?`}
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
        Solo se pueden borrar cupones que nunca se usaron. Si ya se usó, desactivalo.
      </Modal>
    </div>
  );
}
