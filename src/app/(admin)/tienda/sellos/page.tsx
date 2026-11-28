'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Gift, MessageCircle } from 'lucide-react';
import { Badge, Button, Card, Field, Input, PageHeader, Skeleton, StatCard, useToast } from '@/components/ui';
import TarjetaSellos from '@/app/pedir/TarjetaSellos';
import '@/app/pedir/tienda.css';
import { formatPesos, linkWhatsApp } from '@/lib/tienda/calculo';
import { guardarClub, obtenerClub, type DatosClub } from './actions';

const fecha = (iso: string) => new Date(iso).toLocaleDateString('es-AR', { day: 'numeric', month: 'short', timeZone: 'America/Argentina/Buenos_Aires' });

export default function ClubSellosPage() {
  const { show, Toast } = useToast();
  const [d, setD] = useState<DatosClub | null>(null);
  const [activo, setActivo] = useState(true);
  const [meta, setMeta] = useState(7);
  const [premios, setPremios] = useState<string[]>([]);
  const [minimo, setMinimo] = useState(0);
  const [desde, setDesde] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [buscar, setBuscar] = useState('');
  const [ejemplo, setEjemplo] = useState(4);

  const cargar = useCallback(async () => {
    const r = await obtenerClub();
    setD(r);
    setActivo(r.activo);
    setMeta(r.meta);
    setPremios(r.premios);
    setMinimo(r.minimo);
    setDesde(r.desde);
  }, []);
  useEffect(() => {
    cargar();
  }, [cargar]);

  const cambios =
    d && (activo !== d.activo || meta !== d.meta || minimo !== d.minimo || desde !== d.desde || premios.join() !== d.premios.join());

  const clientes = useMemo(() => {
    const q = buscar.trim().toLowerCase();
    const qd = q.replace(/\D/g, '');
    return (d?.clientes || []).filter((c) => !q || c.nombre.toLowerCase().includes(q) || (qd && c.telefono.includes(qd)));
  }, [d, buscar]);

  async function guardar() {
    setGuardando(true);
    const r = await guardarClub({ activo, meta, premios, minimo, desde });
    setGuardando(false);
    if (!r.ok) return show(r.mensaje, 'error');
    show('Club de sellos guardado');
    cargar();
  }

  const ej = Math.min(ejemplo, meta - 1);

  return (
    <div className="space-y-6 pb-16">
      <Toast />
      <PageHeader
        eyebrow="Tienda online"
        title="Club de sellos"
        description="Cada pedido entregado suma un sello en la tarjeta del cliente (se reconoce por su WhatsApp, sin registrarse). Al llegar al pedido con regalo, elige su burger en el checkout y va sin cargo dentro de ese pedido. Después la tarjeta vuelve a empezar."
        actions={
          <Button variant="gold" onClick={guardar} loading={guardando} disabled={!cambios}>
            Guardar cambios
          </Button>
        }
      />

      {!d ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            <StatCard label="Clientes con sellos" value={d.totales.clientes} />
            <StatCard label="Con regalo listo" value={d.totales.conPremio} tone="gold" hint="lo pueden pedir ya" />
            <StatCard label="A un pedido" value={d.totales.aUnPedido} hint="del regalo" />
            <StatCard label="Regalos entregados" value={d.totales.canjes} />
          </div>

          <div className="grid gap-6 lg:grid-cols-[1.1fr_1fr]">
            <Card className="space-y-5">
              <label className="flex items-center justify-between gap-4">
                <span>
                  <span className="block font-semibold text-text-primary">Club activo</span>
                  <span className="block text-xs text-text-muted">Si lo apagás, la tarjeta desaparece de la tienda. Los sellos no se pierden.</span>
                </span>
                <input type="checkbox" checked={activo} onChange={(e) => setActivo(e.target.checked)} className="h-5 w-5 accent-[#b8903b]" />
              </label>

              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Pedido con regalo" hint={`${meta - 1} sellos + el ${meta}° pedido trae el regalo`}>
                  <Input type="number" min={2} max={30} value={meta} onChange={(e) => setMeta(Math.max(2, Math.min(30, Number(e.target.value) || 2)))} />
                </Field>
                <Field label="Mínimo para sumar sello" hint="0 = cualquier pedido">
                  <Input
                    inputMode="numeric"
                    value={minimo ? minimo.toLocaleString('es-AR') : '0'}
                    onChange={(e) => setMinimo(Number(e.target.value.replace(/\D/g, '')) || 0)}
                  />
                </Field>
                <Field label="Cuentan pedidos desde" hint="Antes de esta fecha no suman">
                  <Input type="date" value={desde} onChange={(e) => setDesde(e.target.value)} />
                </Field>
              </div>

              <div>
                <p className="mb-1.5 text-[13px] font-medium text-text-secondary">Burgers que puede elegir de regalo</p>
                <div className="grid max-h-80 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                  {d.productos.map((p) => {
                    const sel = premios.includes(p.id);
                    return (
                      <label
                        key={p.id}
                        className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-sm transition-colors ${
                          sel ? 'border-gold bg-gold-bg' : 'border-border hover:border-border-strong'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={sel}
                          onChange={() => setPremios((l) => (sel ? l.filter((x) => x !== p.id) : [...l, p.id]))}
                          className="accent-[#b8903b]"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-text-primary">{p.nombre}</span>
                          <span className="text-xs text-text-muted">
                            {p.categoria} · {formatPesos(p.precio)}
                          </span>
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </Card>

            <div className="space-y-3">
              <div className="rb-tienda rounded-3xl p-4 before:hidden after:hidden">
                <p className="mb-3 text-center text-[11px] font-semibold uppercase tracking-[0.2em] text-text-muted">Así lo ve el cliente</p>
                <TarjetaSellos
                  d={{ meta, sellos: ej, enCamino: ej < meta - 1 ? 1 : 0, premioDisponible: ej >= meta - 1, premioEnCurso: false }}
                  subtitulo={ej >= meta - 1 ? 'Elegí tu burger: va en este pedido, sin cargo.' : 'Este pedido suma un sello cuando te llegue.'}
                />
              </div>
              <div className="flex items-center gap-3 px-1">
                <span className="text-xs text-text-muted">Ejemplo:</span>
                <input type="range" min={0} max={meta - 1} value={ej} onChange={(e) => setEjemplo(Number(e.target.value))} className="flex-1 accent-[#b8903b]" />
                <span className="w-16 text-right text-xs tabular-nums text-text-secondary">{ej} sellos</span>
              </div>
            </div>
          </div>

          <Card padded={false}>
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
              <h2 className="text-lg text-text-primary">Clientes</h2>
              <Input placeholder="Buscar por nombre o WhatsApp" value={buscar} onChange={(e) => setBuscar(e.target.value)} className="max-w-xs" />
            </div>
            {clientes.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-text-muted">
                {d.clientes.length ? 'Nadie coincide con la búsqueda.' : 'Todavía no hay pedidos entregados desde la tienda propia. Los sellos se suman solos a partir del primero.'}
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {clientes.map((c) => (
                  <li key={c.telefono} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-3">
                    <div className="min-w-[10rem] flex-1">
                      <p className="font-medium text-text-primary">{c.nombre}</p>
                      <p className="text-xs text-text-muted">
                        +{c.telefono} · {c.pedidos} entregado{c.pedidos === 1 ? '' : 's'} · último {fecha(c.ultimo)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1" aria-label={`${c.sellos} de ${d.meta - 1} sellos`}>
                      {Array.from({ length: d.meta - 1 }, (_, i) => (
                        <span
                          key={i}
                          className={`h-3 w-3 rounded-full ${i < c.sellos ? 'bg-gold' : i < c.sellos + c.enCamino ? 'border border-dashed border-gold' : 'bg-surface-sunken'}`}
                        />
                      ))}
                      <Gift className={`ml-1 h-4 w-4 ${c.premioDisponible ? 'text-gold-dark' : 'text-text-muted/50'}`} />
                    </div>
                    <div className="flex w-full items-center gap-2 sm:w-auto">
                      {c.premioDisponible ? <Badge color="gold">Regalo listo</Badge> : <span className="text-xs text-text-muted">{c.sellos}/{d.meta - 1}</span>}
                      {c.canjes > 0 && <Badge>{c.canjes} canje{c.canjes === 1 ? '' : 's'}</Badge>}
                      {c.premioDisponible && (
                        <a
                          href={linkWhatsApp(c.telefono, `¡Hola ${c.nombre.split(' ')[0]}! 👑 Completaste tu tarjeta del Club Royalty: tu próximo pedido trae una burger doble de regalo. Pedí en ${typeof window !== 'undefined' ? window.location.origin : ''}/pedir y elegila al confirmar.`)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-positive hover:bg-positive-bg"
                        >
                          <MessageCircle className="h-3.5 w-3.5" /> Avisarle
                        </a>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
