'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, Crown, KeyRound, Link2, MessageCircle, RefreshCw, ShieldOff } from 'lucide-react';
import { Badge, Button, Card, EmptyState, Input, Modal, PageHeader, Skeleton, StatCard, useToast } from '@/components/ui';
import { InputPesos, SeccionTitulo } from '@/components/tienda/admin-ui';
import MapaViajes, { useRutasViajes, type ViajeMapa } from '../pedidos/MapaViajes';
import { obtenerViajesVivos } from '../pedidos/actions';
import { fechaOperativa, linkWhatsApp, normalizarTelefono } from '@/lib/tienda/calculo';
import { formatARS } from '@/lib/utils/format';
import { generarAcceso, guardarRendicion, obtenerCadetesTienda, obtenerPosiciones, revocarAcceso } from './actions';
import type { CadeteAcceso, DatosCadetesTienda, FilaRendicion, PosicionCadete } from './tipos';

function haceCuanto(iso: string) {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'recién';
  return `hace ${Math.round(s / 60)} min`;
}

export default function CadetesTiendaPage() {
  const { show, Toast } = useToast();
  const [fecha, setFecha] = useState(() => fechaOperativa());
  const [datos, setDatos] = useState<DatosCadetesTienda | null>(null);
  const [posiciones, setPosiciones] = useState<PosicionCadete[]>([]);
  const [viajes, setViajes] = useState<ViajeMapa[]>([]);
  const [ahora, setAhora] = useState(() => Date.now());
  const [error, setError] = useState<string | null>(null);
  const [origen, setOrigen] = useState('');
  const [copiado, setCopiado] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [aRotar, setARotar] = useState<CadeteAcceso | null>(null);
  const [borradores, setBorradores] = useState<Record<string, { rendido: number | null; nota: string }>>({});

  const cargar = useCallback(async (f: string) => {
    try {
      const d = await obtenerCadetesTienda(f);
      setDatos(d);
      setPosiciones(d.posiciones);
      setBorradores(
        Object.fromEntries(d.rendicion.map((r) => [r.equipo_id, { rendido: r.rendicion?.rendido != null ? Math.abs(r.rendicion.rendido) : null, nota: r.rendicion?.nota ?? '' }]))
      );
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron cargar los cadetes');
    }
  }, []);

  useEffect(() => {
    setOrigen(window.location.origin);
  }, []);

  useEffect(() => {
    cargar(fecha);
  }, [fecha, cargar]);

  // Mapa en vivo: motos, rutas y paradas, cada 6 s
  useEffect(() => {
    let vivo = true;
    const tick = async () => {
      if (document.hidden) return;
      try {
        const [pos, v] = await Promise.all([obtenerPosiciones(), obtenerViajesVivos()]);
        if (!vivo) return;
        setPosiciones(pos);
        setViajes(v.viajes);
        setAhora(Date.now());
      } catch {
        /* reintenta en la próxima vuelta */
      }
    };
    tick();
    const t = setInterval(tick, 6000);
    return () => {
      vivo = false;
      clearInterval(t);
    };
  }, []);
  const rutas = useRutasViajes(viajes, datos?.local ?? { lat: 0, lng: 0 });

  const totales = useMemo(() => {
    const r = datos?.rendicion || [];
    return {
      entregas: r.reduce((a, x) => a + x.entregas, 0),
      viajes: r.reduce((a, x) => a + x.viajes, 0),
      pago: r.reduce((a, x) => a + x.pago, 0),
      efectivo: r.reduce((a, x) => a + x.efectivo, 0),
      entregado: r.reduce((a, x) => a + x.entregado, 0),
      saldo: r.reduce((a, x) => a + x.saldo, 0),
      royals: r.reduce((a, x) => a + x.royals, 0),
    };
  }, [datos]);

  const url = (token: string) => `${origen}/cadete/${token}`;

  async function acceso(c: CadeteAcceso) {
    setOcupado(c.id);
    const r = await generarAcceso(c.id);
    setOcupado(null);
    setARotar(null);
    if (!r.ok) return show(r.mensaje, 'error');
    show(c.acceso_token ? 'Link nuevo generado. El anterior ya no funciona.' : 'Link generado');
    await cargar(fecha);
  }

  async function revocar(c: CadeteAcceso) {
    setOcupado(c.id);
    const r = await revocarAcceso(c.id);
    setOcupado(null);
    if (!r.ok) return show(r.mensaje, 'error');
    show(`Acceso de ${c.nombre} desactivado`);
    await cargar(fecha);
  }

  async function copiar(token: string) {
    await navigator.clipboard.writeText(url(token));
    setCopiado(token);
    setTimeout(() => setCopiado(null), 1800);
  }

  async function rendir(f: FilaRendicion) {
    const b = borradores[f.equipo_id];
    if (!b || b.rendido == null) return show('Indicá cuánto rindió', 'error');
    setOcupado('r' + f.equipo_id);
    // El input es siempre un monto positivo; si el saldo es negativo, es lo que el local le pagó
    const r = await guardarRendicion({ equipoId: f.equipo_id, fecha, rendido: (f.saldo < 0 ? -1 : 1) * b.rendido, nota: b.nota || null });
    setOcupado(null);
    if (!r.ok) return show(r.mensaje, 'error');
    show(`Rendición de ${f.nombre} guardada`);
    await cargar(fecha);
  }

  return (
    <div className="space-y-8 pb-16">
      <Toast />
      <PageHeader
        eyebrow="Tienda online"
        title="Cadetes"
        description="Cada cadete entra a su app de entregas con un link personal: ve sus pedidos, marca «Salí» y «Entregué», y el cliente lo sigue en el mapa. Al final de la noche, acá hacés las cuentas."
      />

      {error && <div className="rounded-2xl border border-negative/20 bg-negative-bg px-4 py-3 text-sm text-negative">{error}</div>}

      {!datos ? (
        <div className="space-y-4">
          <Skeleton className="h-72 rounded-2xl" />
          <Skeleton className="h-48 rounded-2xl" />
        </div>
      ) : (
        <>
          {/* ── Mapa en vivo + accesos ─────────────────────────── */}
          <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
            <section>
              <SeccionTitulo accion={<span className="text-xs text-text-muted">En vivo · rutas por calle</span>}>En la calle ahora</SeccionTitulo>
              <MapaViajes local={datos.local} viajes={viajes} rutas={rutas} ahora={ahora} className="h-[380px] w-full" />
              <div className="mt-2 flex flex-wrap gap-2">
                {posiciones.length === 0 ? (
                  <p className="text-xs text-text-muted">Ningún cadete compartió ubicación en los últimos 10 minutos.</p>
                ) : (
                  posiciones.map((p) => (
                    <span key={p.equipo_id} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1 text-xs">
                      <span className={`h-2 w-2 rounded-full ${p.en_viaje ? 'bg-gold' : 'bg-positive'}`} />
                      <strong className="text-text-primary">{p.nombre}</strong>
                      <span className="text-text-muted">{p.en_viaje ? 'en viaje' : 'disponible'} · {haceCuanto(p.actualizado_at)}</span>
                    </span>
                  ))
                )}
              </div>
            </section>

            <section>
              <SeccionTitulo>Acceso a la app</SeccionTitulo>
              {datos.cadetes.length === 0 ? (
                <Card>
                  <EmptyState title="No hay cadetes" description="Cargalos en Equipo con el rol «cadete»." />
                </Card>
              ) : (
                <Card padded={false} className="divide-y divide-border/60 overflow-hidden">
                  {datos.cadetes.map((c) => {
                    const tel = c.telefono ? normalizarTelefono(c.telefono) : null;
                    return (
                      <div key={c.id} className="px-4 py-3">
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-semibold text-text-primary">
                            {c.nombre} {!c.activo && <Badge color="gray">Inactivo</Badge>}
                          </p>
                          {c.acceso_token ? <Badge color="green">Con acceso</Badge> : <Badge color="gray">Sin link</Badge>}
                        </div>
                        {c.acceso_token ? (
                          <>
                            <p className="mt-1 truncate font-mono text-[11px] text-text-muted">{url(c.acceso_token)}</p>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              <Button variant="secondary" size="sm" onClick={() => copiar(c.acceso_token!)}>
                                {copiado === c.acceso_token ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                                {copiado === c.acceso_token ? 'Copiado' : 'Copiar'}
                              </Button>
                              {tel && (
                                <a
                                  href={linkWhatsApp(tel, `Hola ${c.nombre}! Este es tu link para la app de entregas de Royalty 👑\n${url(c.acceso_token)}\n\nGuardalo en la pantalla de inicio y no lo compartas.`)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-surface-alt"
                                >
                                  <MessageCircle className="h-3.5 w-3.5" /> Enviar por WhatsApp
                                </a>
                              )}
                              <Button variant="ghost" size="sm" onClick={() => setARotar(c)} disabled={ocupado === c.id}>
                                <RefreshCw className="h-3.5 w-3.5" /> Nuevo link
                              </Button>
                              <Button variant="ghost" size="sm" onClick={() => revocar(c)} disabled={ocupado === c.id}>
                                <ShieldOff className="h-3.5 w-3.5" /> Quitar acceso
                              </Button>
                            </div>
                          </>
                        ) : (
                          <Button variant="secondary" size="sm" className="mt-2" onClick={() => acceso(c)} loading={ocupado === c.id}>
                            <KeyRound className="h-3.5 w-3.5" /> Generar link
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </Card>
              )}
              <p className="mt-2 flex items-start gap-1.5 text-xs text-text-muted">
                <Link2 className="mt-0.5 h-3.5 w-3.5 shrink-0" /> El link es personal: quien lo tenga entra como ese cadete. Si se pierde un celular, generá uno nuevo.
              </p>
            </section>
          </div>

          {/* ── Rendición ──────────────────────────────────────── */}
          <section>
            <SeccionTitulo
              accion={
                <label className="flex items-center gap-2 text-sm text-text-secondary">
                  Noche del
                  <Input type="date" value={fecha} max={fechaOperativa()} onChange={(e) => e.target.value && setFecha(e.target.value)} className="!w-auto !py-2" />
                </label>
              }
            >
              Rendición de la noche
            </SeccionTitulo>

            <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatCard emphasis label="A rendir (total)" value={formatARS(Math.max(0, totales.saldo))} hint={totales.saldo < 0 ? `El local paga ${formatARS(-totales.saldo)}` : 'cobrado − entregado − pagos'} />
              <StatCard label="Efectivo cobrado" value={formatARS(totales.efectivo)} hint={`${totales.entregas} entregas · ya entregado ${formatARS(totales.entregado)}`} />
              <StatCard label="Pago a cadetes" value={formatARS(totales.pago)} hint={`${totales.viajes} viajes · base ${formatARS(datos.tarifa.base)}`} />
              <StatCard label="Royals ganadas" value={totales.royals} tone="gold" icon={<Crown className="h-4 w-4" />} hint={`1 por cadete con ${datos.tarifa.viajesPorRoyal}+ viajes`} />
            </div>

            {datos.rendicion.length === 0 ? (
              <Card>
                <EmptyState title="Sin entregas esa noche" description="Cuando los cadetes marquen pedidos como entregados, acá aparecen sus cuentas." />
              </Card>
            ) : (
              <Card padded={false} className="overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[960px] text-sm">
                    <thead>
                      <tr className="border-b border-border bg-surface-alt text-left">
                        <th className="px-4 py-3">Cadete</th>
                        <th className="px-3 py-3 text-right">Entregas</th>
                        <th className="px-3 py-3 text-right">Viajes</th>
                        <th className="px-3 py-3 text-right">Pago</th>
                        <th className="px-3 py-3 text-right">Efectivo</th>
                        <th className="px-3 py-3 text-right">Ya entregó</th>
                        <th className="px-3 py-3 text-right">Saldo</th>
                        <th className="px-3 py-3">Rindió</th>
                        <th className="px-3 py-3">Nota</th>
                        <th className="px-4 py-3" />
                      </tr>
                    </thead>
                    <tbody>
                      {datos.rendicion.map((f) => {
                        const b = borradores[f.equipo_id] || { rendido: null, nota: '' };
                        const signo = f.saldo < 0 ? -1 : 1;
                        const dif = b.rendido != null ? signo * b.rendido - f.saldo : null;
                        const guardado = f.rendicion && b.rendido != null && f.rendicion.rendido === signo * b.rendido && (f.rendicion.nota || '') === b.nota;
                        return (
                          <tr key={f.equipo_id} className="border-b border-border/60 last:border-0 align-top">
                            <td className="px-4 py-3">
                              <p className="font-semibold text-text-primary">{f.nombre}</p>
                              {f.royals > 0 && (
                                <p className="mt-0.5 inline-flex items-center gap-1 text-xs text-brand">
                                  <Crown className="h-3 w-3" /> {f.royals} Royal{f.royals > 1 ? 's' : ''} de premio
                                </p>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right tabular-nums">{f.entregas}</td>
                            <td className="px-3 py-3 text-right tabular-nums">{f.viajes}</td>
                            <td className="px-3 py-3 text-right tabular-nums">{formatARS(f.pago)}</td>
                            <td className="px-3 py-3 text-right tabular-nums">{formatARS(f.efectivo)}</td>
                            <td className="px-3 py-3 text-right tabular-nums text-text-secondary">{f.entregado ? formatARS(f.entregado) : '—'}</td>
                            <td className={`px-3 py-3 text-right font-semibold tabular-nums ${f.saldo < 0 ? 'text-negative' : 'text-text-primary'}`}>
                              {f.saldo < 0 ? `El local le paga ${formatARS(-f.saldo)}` : `Rinde ${formatARS(f.saldo)}`}
                            </td>
                            <td className="w-36 px-3 py-2">
                              <InputPesos
                                value={b.rendido}
                                onChange={(v) => setBorradores((m) => ({ ...m, [f.equipo_id]: { ...b, rendido: v } }))}
                                placeholder={String(Math.round(Math.abs(f.saldo)))}
                                ariaLabel={f.saldo < 0 ? `Le pagaste a ${f.nombre}` : `Rindió ${f.nombre}`}
                              />
                              {f.saldo < 0 && <p className="mt-1 text-[11px] text-text-muted">Lo que le pagaste</p>}
                              {dif != null && Math.round(dif) !== 0 && (
                                <p className={`mt-1 text-[11px] font-semibold ${dif < 0 ? 'text-negative' : 'text-positive'}`}>
                                  {f.saldo < 0
                                    ? dif > 0
                                      ? `Falta pagarle ${formatARS(dif)}`
                                      : `Le pagaste ${formatARS(-dif)} de más`
                                    : dif < 0
                                      ? `Faltan ${formatARS(-dif)}`
                                      : `Sobran ${formatARS(dif)}`}
                                </p>
                              )}
                              {dif != null && Math.round(dif) === 0 && <p className="mt-1 text-[11px] font-semibold text-positive">Cierra justo</p>}
                            </td>
                            <td className="px-3 py-2">
                              <Input
                                value={b.nota}
                                onChange={(e) => setBorradores((m) => ({ ...m, [f.equipo_id]: { ...b, nota: e.target.value } }))}
                                placeholder="Opcional"
                                maxLength={200}
                                className="!py-2"
                                aria-label={`Nota ${f.nombre}`}
                              />
                            </td>
                            <td className="px-4 py-2 text-right">
                              <Button size="sm" variant={guardado ? 'secondary' : 'gold'} onClick={() => rendir(f)} loading={ocupado === 'r' + f.equipo_id} disabled={b.rendido == null || !!guardado}>
                                {guardado ? (
                                  <>
                                    <Check className="h-3.5 w-3.5" /> Rendido
                                  </>
                                ) : (
                                  'Guardar'
                                )}
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-border bg-surface-alt font-semibold">
                        <td className="px-4 py-3">Total</td>
                        <td className="px-3 py-3 text-right tabular-nums">{totales.entregas}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{totales.viajes}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{formatARS(totales.pago)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{formatARS(totales.efectivo)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{formatARS(totales.entregado)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{formatARS(totales.saldo)}</td>
                        <td colSpan={3} />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </Card>
            )}
            <p className="mt-3 text-xs leading-relaxed text-text-muted">
              Pago = máximo entre la base mínima ({formatARS(datos.tarifa.base)}) y viajes × {formatARS(datos.tarifa.valorViaje)}, con la tarifa vigente en Configuración. «Saldo» = efectivo cobrado − lo que ya entregó por viaje (en el centro de pedidos) − su pago. Si es negativo, el local le paga la diferencia. Para que los costos de cadetería entren al dashboard, cargá la semana en Cadetes (se puede traer desde la tienda).
            </p>
          </section>
        </>
      )}

      <Modal
        open={!!aRotar}
        onClose={() => setARotar(null)}
        title={`¿Generar un link nuevo para ${aRotar?.nombre ?? ''}?`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setARotar(null)}>
              Cancelar
            </Button>
            <Button variant="gold" onClick={() => aRotar && acceso(aRotar)} loading={!!aRotar && ocupado === aRotar.id}>
              Generar
            </Button>
          </>
        }
      >
        El link actual deja de funcionar. Vas a tener que mandarle el nuevo.
      </Modal>
    </div>
  );
}
