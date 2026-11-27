'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { MapPin, Pencil, Plus, Trash2 } from 'lucide-react';
import { Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, SidePanel, Skeleton, useToast } from '@/components/ui';
import { FilaToggle, InputPesos, SeccionTitulo } from '@/components/tienda/admin-ui';
import Mapa from '@/components/tienda/Mapa';
import { zonaPara } from '@/lib/tienda/calculo';
import { formatARS } from '@/lib/utils/format';
import { eliminarZona, guardarZona, obtenerEnvios } from './actions';
import { COLORES_ZONA, type DatosEnvios, type ZonaAdmin } from './tipos';

type Edicion = Omit<ZonaAdmin, 'id'> & { id?: string };

export default function EnviosTiendaPage() {
  const { show, Toast } = useToast();
  const [datos, setDatos] = useState<DatosEnvios | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editando, setEditando] = useState<Edicion | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [aBorrar, setABorrar] = useState<ZonaAdmin | null>(null);
  const [prueba, setPrueba] = useState<{ lat: number; lng: number } | null>(null);

  const cargar = useCallback(async () => {
    try {
      setDatos(await obtenerEnvios());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron cargar las zonas');
    }
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  // Zonas que se dibujan: las guardadas, con la que se edita reemplazada en vivo
  const zonasVista = useMemo(() => {
    if (!datos) return [];
    const base = datos.zonas.filter((z) => z.id !== editando?.id);
    const lista = editando ? [...base, { ...editando, id: editando.id ?? '__nueva__' } as ZonaAdmin] : base;
    return [...lista].sort((a, b) => a.radio_km - b.radio_km);
  }, [datos, editando]);

  const colorDe = useMemo(() => {
    const m = new Map<string, string>();
    zonasVista.forEach((z, i) => m.set(z.id, COLORES_ZONA[i % COLORES_ZONA.length]));
    return m;
  }, [zonasVista]);

  const resultadoPrueba = useMemo(() => {
    if (!prueba || !datos) return null;
    const activas = zonasVista.filter((z) => z.activa);
    return zonaPara(prueba, datos.local, activas);
  }, [prueba, datos, zonasVista]);

  async function guardar() {
    if (!editando) return;
    setGuardando(true);
    const r = await guardarZona(editando);
    setGuardando(false);
    if (!r.ok) return show(r.mensaje, 'error');
    show(editando.id ? 'Zona actualizada' : 'Zona creada');
    setEditando(null);
    await cargar();
  }

  async function borrar() {
    if (!aBorrar) return;
    const r = await eliminarZona(aBorrar.id);
    setABorrar(null);
    if (!r.ok) return show(r.mensaje, 'error');
    show('Zona eliminada');
    await cargar();
  }

  function nueva() {
    const ult = datos?.zonas[datos.zonas.length - 1];
    setEditando({
      nombre: `Zona ${(datos?.zonas.length ?? 0) + 1}`,
      radio_km: ult ? Math.round((ult.radio_km + 1.5) * 10) / 10 : 2.5,
      costo: ult ? ult.costo + 2000 : 2500,
      minimo: 0,
      envio_gratis_desde: null,
      viajes: ult ? ult.viajes + 1 : 1,
      activa: true,
    });
  }

  return (
    <div className="space-y-6 pb-16">
      <Toast />
      <PageHeader
        eyebrow="Tienda online"
        title="Zonas de envío"
        description="Círculos alrededor del local. El cliente marca su casa en el mapa y la app le cobra el envío de la zona más chica que lo contiene."
        actions={
          <Button variant="gold" onClick={nueva} disabled={!datos}>
            <Plus className="h-4 w-4" /> Nueva zona
          </Button>
        }
      />

      {error && <div className="rounded-2xl border border-negative/20 bg-negative-bg px-4 py-3 text-sm text-negative">{error}</div>}

      {!datos ? (
        <Skeleton className="h-[420px] rounded-2xl" />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <div className="space-y-3">
            <Mapa
              centro={datos.local}
              zoom={12}
              className="h-[380px] w-full sm:h-[460px]"
              marcadores={[{ id: 'local', tipo: 'local', lat: datos.local.lat, lng: datos.local.lng, etiqueta: datos.local.direccion }]}
              circulos={zonasVista
                .filter((z) => z.activa)
                .map((z) => ({
                  id: z.id,
                  lat: datos.local.lat,
                  lng: datos.local.lng,
                  radioKm: z.radio_km,
                  color: colorDe.get(z.id) || '#c9a14a',
                  etiqueta: `${z.nombre} · ${formatARS(z.costo)}`,
                }))}
              pin={prueba}
              onPinChange={setPrueba}
            />
            <Card className="!p-4">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gold-bg text-gold-dark">
                  <MapPin className="h-4 w-4" />
                </span>
                {!prueba ? (
                  <p className="text-sm text-text-secondary">
                    <strong className="text-text-primary">Probá una dirección:</strong> tocá cualquier punto del mapa y te muestro qué zona y qué envío le toca.
                  </p>
                ) : resultadoPrueba?.zona ? (
                  <div className="text-sm">
                    <p className="font-semibold text-text-primary">
                      {resultadoPrueba.zona.nombre} · envío {formatARS(resultadoPrueba.zona.costo)}
                    </p>
                    <p className="text-text-muted">
                      A {resultadoPrueba.km.toFixed(1)} km del local · {resultadoPrueba.zona.viajes} viaje{resultadoPrueba.zona.viajes === 1 ? '' : 's'} para el cadete
                      {resultadoPrueba.zona.minimo > 0 && ` · mínimo ${formatARS(resultadoPrueba.zona.minimo)}`}
                    </p>
                  </div>
                ) : (
                  <div className="text-sm">
                    <p className="font-semibold text-negative">Fuera de zona</p>
                    <p className="text-text-muted">A {resultadoPrueba?.km.toFixed(1)} km. El cliente solo podría elegir retiro en el local.</p>
                  </div>
                )}
              </div>
            </Card>
          </div>

          <div>
            <SeccionTitulo>Zonas</SeccionTitulo>
            {!datos.deliveryHabilitado && (
              <div className="mb-3 rounded-xl border border-warning/25 bg-warning-bg px-4 py-3 text-xs text-warning">
                El delivery está apagado en Configuración: la tienda solo ofrece retiro.
              </div>
            )}
            {datos.zonas.length === 0 ? (
              <Card>
                <EmptyState title="Sin zonas" description="Sin zonas no se puede pedir delivery. Creá la primera." />
              </Card>
            ) : (
              <Card padded={false} className="divide-y divide-border/60 overflow-hidden">
                {datos.zonas.map((z) => (
                  <div key={z.id} className={`flex items-center gap-3 px-4 py-3 ${!z.activa ? 'opacity-55' : ''}`}>
                    <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: colorDe.get(z.id) }} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-text-primary">
                        {z.nombre} <span className="font-normal text-text-muted">· hasta {z.radio_km.toLocaleString('es-AR')} km</span>
                      </p>
                      <p className="text-xs text-text-muted">
                        Envío <strong className="text-text-primary">{formatARS(z.costo)}</strong> · {z.viajes} viaje{z.viajes === 1 ? '' : 's'}
                        {z.minimo > 0 && ` · mín. ${formatARS(z.minimo)}`}
                        {z.envio_gratis_desde ? ` · gratis desde ${formatARS(z.envio_gratis_desde)}` : ''}
                      </p>
                    </div>
                    {!z.activa && <Badge color="gray">Apagada</Badge>}
                    <button onClick={() => setEditando({ ...z })} aria-label={`Editar ${z.nombre}`} className="rounded-lg p-2 text-text-muted hover:bg-surface-alt hover:text-text-primary">
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button onClick={() => setABorrar(z)} aria-label={`Eliminar ${z.nombre}`} className="rounded-lg p-2 text-text-muted hover:bg-negative-bg hover:text-negative">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </Card>
            )}
            <p className="mt-3 text-xs leading-relaxed text-text-muted">
              <strong className="text-text-secondary">Viajes</strong> = unidades de distancia que se le pagan al cadete (Zona 1 = 1 viaje, Zona 2 = 2 viajes…). Con esto la app calcula sola los viajes de cada cadete en la noche.
            </p>
          </div>
        </div>
      )}

      <SidePanel open={!!editando} onClose={() => !guardando && setEditando(null)} title={editando?.id ? 'Editar zona' : 'Nueva zona'} subtitle="El círculo se actualiza en el mapa mientras editás">
        {editando && (
          <div className="space-y-5">
            <Field label="Nombre" hint="Solo lo ves vos.">
              <Input value={editando.nombre} onChange={(e) => setEditando({ ...editando, nombre: e.target.value })} maxLength={40} />
            </Field>
            <Field label={`Radio: ${editando.radio_km.toLocaleString('es-AR')} km`}>
              <input
                type="range"
                min={0.5}
                max={20}
                step={0.1}
                value={editando.radio_km}
                onChange={(e) => setEditando({ ...editando, radio_km: Number(e.target.value) })}
                className="w-full accent-[var(--color-gold-dark)]"
                aria-label="Radio en kilómetros"
              />
              <Input
                type="number"
                step="0.1"
                min={0.1}
                className="mt-2"
                value={editando.radio_km}
                onChange={(e) => setEditando({ ...editando, radio_km: Number(e.target.value) || 0 })}
                aria-label="Radio exacto en kilómetros"
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Costo del envío">
                <InputPesos value={editando.costo} onChange={(v) => setEditando({ ...editando, costo: v ?? 0 })} ariaLabel="Costo del envío" />
              </Field>
              <Field label="Viajes (cadete)" hint="Unidades a pagar">
                <Input type="number" min={0} max={20} value={editando.viajes} onChange={(e) => setEditando({ ...editando, viajes: Math.max(0, Number(e.target.value) || 0) })} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Pedido mínimo" hint="Opcional">
                <InputPesos value={editando.minimo || null} onChange={(v) => setEditando({ ...editando, minimo: v ?? 0 })} placeholder="Sin mínimo" ariaLabel="Pedido mínimo" />
              </Field>
              <Field label="Envío gratis desde" hint="Opcional">
                <InputPesos value={editando.envio_gratis_desde} onChange={(v) => setEditando({ ...editando, envio_gratis_desde: v })} placeholder="Nunca" ariaLabel="Envío gratis desde" />
              </Field>
            </div>
            <div className="rounded-xl border border-border px-4">
              <FilaToggle titulo="Zona activa" checked={editando.activa} onChange={(v) => setEditando({ ...editando, activa: v })} />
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
        Los pedidos ya hechos conservan su envío. Si solo querés pausarla, editala y apagala.
      </Modal>
    </div>
  );
}
