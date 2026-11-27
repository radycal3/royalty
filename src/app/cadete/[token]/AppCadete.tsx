'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Bike,
  CheckCircle2,
  Crown,
  Loader2,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  Radio,
  Package,
} from 'lucide-react';
import { CrownMark } from '@/components/layout/Brand';
import { formatPesos, linkWhatsApp } from '@/lib/tienda/calculo';
import {
  marcarEntregado,
  obtenerEstadoCadete,
  reportarPosicion,
  salirConPedido,
  tomarPedido,
  type EstadoCadete,
  type PedidoCadete,
} from './actions';

type EstadoGps = 'inactivo' | 'buscando' | 'activo' | 'denegado' | 'no_disponible';

const INTERVALO_ENVIO_MS = 8000;

// ─── GPS + pantalla encendida mientras haya pedidos en camino ────────────

function useSeguimiento(token: string, activo: boolean) {
  const [gps, setGps] = useState<EstadoGps>('inactivo');
  const [precision, setPrecision] = useState<number | null>(null);
  const ultimoEnvio = useRef(0);
  const pendiente = useRef<GeolocationPosition | null>(null);
  const wakeLock = useRef<any>(null);

  const enviar = useCallback(
    async (pos: GeolocationPosition) => {
      ultimoEnvio.current = Date.now();
      const c = pos.coords;
      try {
        await reportarPosicion(token, c.latitude, c.longitude, c.accuracy ?? null, c.heading ?? null, c.speed ?? null);
      } catch {
        // sin señal: se reintenta con la próxima posición
        ultimoEnvio.current = 0;
      }
    },
    [token]
  );

  useEffect(() => {
    if (!activo) {
      setGps('inactivo');
      return;
    }
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGps('no_disponible');
      return;
    }
    setGps('buscando');
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        setGps('activo');
        setPrecision(Math.round(pos.coords.accuracy));
        pendiente.current = pos;
        if (Date.now() - ultimoEnvio.current >= INTERVALO_ENVIO_MS) enviar(pos);
      },
      (err) => {
        setGps(err.code === err.PERMISSION_DENIED ? 'denegado' : 'buscando');
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
    );
    // Si el cadete está quieto, watchPosition puede no disparar: reenviar la última
    const iv = setInterval(() => {
      if (pendiente.current && Date.now() - ultimoEnvio.current >= INTERVALO_ENVIO_MS) enviar(pendiente.current);
    }, INTERVALO_ENVIO_MS);
    return () => {
      navigator.geolocation.clearWatch(id);
      clearInterval(iv);
    };
  }, [activo, enviar]);

  // Wake Lock: evita que la pantalla se apague (si se apaga, el navegador frena el GPS)
  useEffect(() => {
    if (!activo || typeof navigator === 'undefined' || !('wakeLock' in navigator)) return;
    let cancelado = false;
    const pedir = async () => {
      try {
        if (document.visibilityState !== 'visible') return;
        wakeLock.current = await (navigator as any).wakeLock.request('screen');
      } catch {
        /* el navegador puede negarlo (batería baja); seguimos igual */
      }
    };
    pedir();
    const onVis = () => {
      if (!cancelado && document.visibilityState === 'visible') pedir();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelado = true;
      document.removeEventListener('visibilitychange', onVis);
      wakeLock.current?.release?.().catch?.(() => {});
      wakeLock.current = null;
    };
  }, [activo]);

  return { gps, precision };
}

// ─── App ─────────────────────────────────────────────────────────────────

export default function AppCadete({ token }: { token: string }) {
  const [estado, setEstado] = useState<EstadoCadete | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; tipo: 'ok' | 'error' } | null>(null);
  const [confirmando, setConfirmando] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    try {
      setEstado(await obtenerEstadoCadete(token));
    } catch {
      setAviso({ texto: 'Sin conexión. Reintentando…', tipo: 'error' });
    }
  }, [token]);

  useEffect(() => {
    cargar();
    const iv = setInterval(() => document.visibilityState === 'visible' && cargar(), 6000);
    const onVis = () => document.visibilityState === 'visible' && cargar();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(iv);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [cargar]);

  useEffect(() => {
    if (!aviso) return;
    const t = setTimeout(() => setAviso(null), 3500);
    return () => clearTimeout(t);
  }, [aviso]);

  const listo = estado && estado.ok ? estado : null;
  const enCamino = !!listo?.mios.some((p) => p.estado === 'en_camino');
  const { gps, precision } = useSeguimiento(token, enCamino);

  async function accion(id: string, fn: () => Promise<{ ok: boolean; mensaje?: string }>, exito: string) {
    setOcupado(id);
    setConfirmando(null);
    try {
      const r = await fn();
      setAviso(r.ok ? { texto: exito, tipo: 'ok' } : { texto: r.mensaje || 'No se pudo', tipo: 'error' });
      if (r.ok && 'vibrate' in navigator) navigator.vibrate?.(60);
      await cargar();
    } catch {
      setAviso({ texto: 'Sin conexión, probá de nuevo', tipo: 'error' });
    } finally {
      setOcupado(null);
    }
  }

  // ── Estados de carga / error ──
  if (!estado) {
    return (
      <Pantalla>
        <div className="flex min-h-[70vh] items-center justify-center">
          <Loader2 className="h-8 w-8 animate-spin text-[#d9b560]" />
        </div>
      </Pantalla>
    );
  }
  if (!estado.ok) {
    return (
      <Pantalla>
        <div className="flex min-h-[70vh] flex-col items-center justify-center px-6 text-center">
          <AlertTriangle className="h-10 w-10 text-[#f0a35e]" />
          <p className="mt-4 text-lg font-semibold text-white">Link no válido</p>
          <p className="mt-2 text-sm text-white/60">{estado.mensaje}</p>
        </div>
      </Pantalla>
    );
  }

  const { cadete, mios, disponibles, noche } = estado;

  return (
    <Pantalla>
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-white/[0.06] bg-[#0d0b09]/90 px-4 pb-3 pt-[max(env(safe-area-inset-top),12px)] backdrop-blur-md">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <CrownMark className="h-7 w-7" />
            <div className="leading-tight">
              <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-[#d9b560]/80">Cadete</p>
              <p className="text-base font-semibold text-white">{cadete.nombre}</p>
            </div>
          </div>
          <EstadoGpsChip gps={gps} enCamino={enCamino} />
        </div>
      </header>

      <main className="space-y-6 px-4 pb-[max(env(safe-area-inset-bottom),24px)] pt-4">
        {/* Banner de seguimiento */}
        {enCamino && (
          <div
            className={`rounded-2xl border p-4 ${
              gps === 'denegado' || gps === 'no_disponible' ? 'border-[#e5534b]/40 bg-[#e5534b]/10' : 'border-[#d9b560]/30 bg-[#d9b560]/10'
            }`}
            role="status"
          >
            {gps === 'denegado' ? (
              <>
                <p className="flex items-center gap-2 font-semibold text-[#ff8b84]">
                  <AlertTriangle className="h-5 w-5" /> No tenemos permiso de ubicación
                </p>
                <p className="mt-1 text-sm text-white/70">
                  El cliente no te puede ver en el mapa. Activá la ubicación para este sitio en la configuración del navegador y recargá la página.
                </p>
              </>
            ) : gps === 'no_disponible' ? (
              <p className="text-sm text-white/80">Este celular no permite compartir ubicación desde el navegador.</p>
            ) : (
              <>
                <p className="flex items-center gap-2 font-semibold text-[#e8c873]">
                  <Radio className="h-5 w-5 animate-pulse" /> Compartiendo ubicación
                </p>
                <p className="mt-1 text-sm text-white/70">
                  Dejá esta pantalla abierta mientras repartís: si la cerrás o bloqueás el celular, el cliente deja de verte.
                  {precision != null && <span className="text-white/40"> · precisión ±{precision} m</span>}
                </p>
              </>
            )}
          </div>
        )}

        {/* Mis pedidos */}
        <section>
          <h2 className="mb-3 flex items-center justify-between text-xs font-semibold uppercase tracking-[0.2em] text-white/40">
            <span>Mis pedidos</span>
            <span className="tabular-nums">{mios.length}</span>
          </h2>
          {mios.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 px-4 py-8 text-center text-sm text-white/50">
              No tenés pedidos asignados. Cuando haya uno listo, aparece abajo para que lo tomes.
            </div>
          ) : (
            <div className="space-y-3">
              {mios.map((p) => (
                <TarjetaMia
                  key={p.id}
                  p={p}
                  ocupado={ocupado === p.id}
                  confirmando={confirmando === p.id}
                  onSalir={() => accion(p.id, () => salirConPedido(token, p.id), `Saliste con el #${p.numero}. ¡Buen viaje!`)}
                  onEntregar={() => {
                    if (confirmando !== p.id) {
                      setConfirmando(p.id);
                      return;
                    }
                    accion(p.id, () => marcarEntregado(token, p.id), `#${p.numero} entregado ✓`);
                  }}
                  onCancelarConfirmacion={() => setConfirmando(null)}
                />
              ))}
            </div>
          )}
        </section>

        {/* Disponibles */}
        {disponibles.length > 0 && (
          <section>
            <h2 className="mb-3 flex items-center justify-between text-xs font-semibold uppercase tracking-[0.2em] text-white/40">
              <span>Listos para salir</span>
              <span className="tabular-nums">{disponibles.length}</span>
            </h2>
            <div className="space-y-2.5">
              {disponibles.map((p) => (
                <div key={p.id} className="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3.5">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold text-white">
                      #{p.numero} <span className="font-normal text-white/50">· {p.zona_nombre}</span>
                    </p>
                    <p className="truncate text-sm text-white/60">{p.direccion}</p>
                  </div>
                  <button
                    onClick={() => accion(p.id, () => tomarPedido(token, p.id), `Tomaste el #${p.numero}`)}
                    disabled={ocupado === p.id}
                    className="shrink-0 rounded-xl bg-gradient-to-b from-[#e3c06a] to-[#b8903b] px-4 py-3 text-sm font-bold text-[#15120e] active:scale-95 disabled:opacity-50"
                  >
                    {ocupado === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Lo llevo yo'}
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Mi noche */}
        <section className="rounded-3xl border border-white/[0.08] bg-gradient-to-br from-white/[0.06] to-white/[0.02] p-5">
          <h2 className="font-display text-2xl text-white">Mi noche</h2>
          <div className="mt-4 grid grid-cols-3 gap-3">
            <Dato label="Entregas" valor={String(noche.entregas)} />
            <Dato label="Viajes" valor={String(noche.viajes)} />
            <Dato
              label="Royals"
              valor={String(noche.royals)}
              icono={<Crown className="h-3.5 w-3.5 text-[#d9b560]" />}
              nota={`cada ${noche.viajesPorRoyal}`}
            />
          </div>
          <dl className="mt-5 space-y-2.5 text-sm">
            <div className="flex items-baseline justify-between">
              <dt className="text-white/60">Tu pago estimado</dt>
              <dd className="text-lg font-semibold tabular-nums text-white">{formatPesos(noche.pagoEstimado)}</dd>
            </div>
            <p className="-mt-1 text-xs text-white/40">
              {noche.entregas === 0
                ? 'Se calcula a medida que entregás.'
                : noche.viajes * noche.valorViaje >= noche.baseMinima
                  ? `${noche.viajes} viajes × ${formatPesos(noche.valorViaje)}`
                  : `Base mínima de la noche (${noche.viajes} viajes × ${formatPesos(noche.valorViaje)} no llega)`}
            </p>
            <div className="flex items-baseline justify-between">
              <dt className="flex items-center gap-1.5 text-white/60">
                <Banknote className="h-4 w-4" /> Efectivo cobrado
              </dt>
              <dd className="font-semibold tabular-nums text-white">{formatPesos(noche.efectivoCobrado)}</dd>
            </div>
            <div className="mt-2 rounded-2xl bg-black/30 p-3.5">
              <div className="flex items-baseline justify-between">
                <dt className="font-semibold text-white">{noche.saldo >= 0 ? 'Rendís al local' : 'El local te paga'}</dt>
                <dd className={`text-xl font-bold tabular-nums ${noche.saldo >= 0 ? 'text-[#e8c873]' : 'text-[#6fdc8c]'}`}>
                  {formatPesos(Math.abs(noche.saldo))}
                </dd>
              </div>
              <p className="mt-1 text-xs text-white/45">
                Efectivo que cobraste menos tu pago. {noche.saldo >= 0 ? 'Te quedás con tu pago y entregás el resto.' : 'Lo cobrado no alcanza para tu pago: el local te completa la diferencia.'}{' '}
                Es una estimación; la cuenta final la cierra el encargado.
              </p>
            </div>
          </dl>
        </section>
      </main>

      {/* Aviso flotante */}
      {aviso && (
        <div className="pointer-events-none fixed inset-x-0 bottom-[max(env(safe-area-inset-bottom),16px)] z-30 flex justify-center px-4">
          <div
            role="status"
            className={`animate-toast-in rounded-2xl px-4 py-3 text-sm font-semibold shadow-2xl ring-1 ${
              aviso.tipo === 'ok' ? 'bg-[#d9b560] text-[#15120e] ring-black/10' : 'bg-[#2a1614] text-[#ff8b84] ring-[#e5534b]/40'
            }`}
          >
            {aviso.texto}
          </div>
        </div>
      )}
    </Pantalla>
  );
}

// ─── Piezas ──────────────────────────────────────────────────────────────

function Pantalla({ children }: { children: React.ReactNode }) {
  return <div className="min-h-[100dvh] bg-[#0d0b09] text-white antialiased [color-scheme:dark]">{children}</div>;
}

function EstadoGpsChip({ gps, enCamino }: { gps: EstadoGps; enCamino: boolean }) {
  if (!enCamino) {
    return <span className="rounded-full bg-white/[0.06] px-3 py-1.5 text-xs font-semibold text-white/50">En el local</span>;
  }
  const mapa: Record<EstadoGps, { t: string; c: string }> = {
    inactivo: { t: 'GPS apagado', c: 'bg-white/[0.06] text-white/50' },
    buscando: { t: 'Buscando GPS…', c: 'bg-[#f0a35e]/15 text-[#f0a35e]' },
    activo: { t: 'En vivo', c: 'bg-[#6fdc8c]/15 text-[#6fdc8c]' },
    denegado: { t: 'Sin permiso', c: 'bg-[#e5534b]/15 text-[#ff8b84]' },
    no_disponible: { t: 'Sin GPS', c: 'bg-[#e5534b]/15 text-[#ff8b84]' },
  };
  const m = mapa[gps];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold ${m.c}`}>
      {gps === 'activo' && <span className="h-2 w-2 animate-pulse rounded-full bg-[#6fdc8c]" />}
      {m.t}
    </span>
  );
}

function Dato({ label, valor, icono, nota }: { label: string; valor: string; icono?: React.ReactNode; nota?: string }) {
  return (
    <div className="rounded-2xl bg-black/25 px-3 py-2.5">
      <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/45">
        {icono}
        {label}
      </p>
      <p className="mt-0.5 text-2xl font-bold tabular-nums text-white">{valor}</p>
      {nota && <p className="text-[10px] text-white/35">{nota}</p>}
    </div>
  );
}

function TarjetaMia({
  p,
  ocupado,
  confirmando,
  onSalir,
  onEntregar,
  onCancelarConfirmacion,
}: {
  p: PedidoCadete;
  ocupado: boolean;
  confirmando: boolean;
  onSalir: () => void;
  onEntregar: () => void;
  onCancelarConfirmacion: () => void;
}) {
  const enCamino = p.estado === 'en_camino';
  const navegar =
    p.lat != null && p.lng != null
      ? `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}&travelmode=driving`
      : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent((p.direccion || '') + ', Rosario')}`;
  const tel = p.cliente_telefono.replace(/\D/g, '');
  const nombre = p.cliente_nombre.split(' ')[0];

  return (
    <article
      className={`overflow-hidden rounded-3xl border ${
        enCamino ? 'border-[#d9b560]/40 bg-[#d9b560]/[0.07]' : 'border-white/[0.09] bg-white/[0.035]'
      }`}
    >
      <div className="p-4">
        <div className="flex items-center justify-between">
          <span className="text-xl font-bold text-white">#{p.numero}</span>
          <span
            className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider ${
              enCamino ? 'bg-[#d9b560] text-[#15120e]' : 'bg-[#6fdc8c]/15 text-[#6fdc8c]'
            }`}
          >
            {enCamino ? 'En camino' : 'Listo para salir'}
          </span>
        </div>
        <p className="mt-2 text-base font-semibold text-white">{p.cliente_nombre}</p>
        <p className="mt-1 flex items-start gap-1.5 text-[15px] text-white/85">
          <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#d9b560]" />
          <span>
            {p.direccion}
            {p.referencia && <span className="block text-sm text-white/55">{p.referencia}</span>}
          </span>
        </p>
        <p className="mt-1.5 flex items-center gap-3 text-xs text-white/45">
          <span>{p.zona_nombre}</span>
          <span>
            {p.viajes} viaje{p.viajes === 1 ? '' : 's'}
          </span>
          <span className="inline-flex items-center gap-1">
            <Package className="h-3 w-3" /> {p.unidades} producto{p.unidades === 1 ? '' : 's'}
          </span>
        </p>
        {p.nota && <p className="mt-2 rounded-xl bg-[#f0a35e]/10 px-3 py-2 text-sm text-[#f5bd85]">“{p.nota}”</p>}

        {/* Cobro */}
        <div className="mt-3 rounded-2xl bg-black/30 px-3.5 py-3">
          {p.pagado ? (
            <p className="flex items-center gap-2 font-semibold text-[#6fdc8c]">
              <CheckCircle2 className="h-5 w-5" /> Ya pagado — no cobrar
            </p>
          ) : p.medio_pago === 'efectivo' ? (
            <>
              <p className="flex items-baseline justify-between">
                <span className="flex items-center gap-1.5 text-sm text-white/60">
                  <Banknote className="h-4 w-4" /> Cobrar en efectivo
                </span>
                <span className="text-2xl font-bold tabular-nums text-white">{formatPesos(p.total)}</span>
              </p>
              {p.paga_con && (
                <p className="mt-1 text-sm text-[#e8c873]">
                  Paga con {formatPesos(p.paga_con)} → llevá {formatPesos(p.paga_con - p.total)} de vuelto
                </p>
              )}
            </>
          ) : (
            <p className="flex items-baseline justify-between">
              <span className="text-sm text-[#f0a35e]">
                {p.medio_pago === 'transferencia' ? 'Transferencia — verificar con el local' : 'MercadoPago — pendiente'}
              </span>
              <span className="font-semibold tabular-nums text-white">{formatPesos(p.total)}</span>
            </p>
          )}
        </div>
      </div>

      {/* Acciones */}
      <div className="grid grid-cols-3 border-t border-white/[0.07]">
        <a href={navegar} target="_blank" rel="noopener noreferrer" className="flex flex-col items-center gap-1 py-3 text-xs font-semibold text-white/80 active:bg-white/5">
          <Navigation className="h-5 w-5 text-[#d9b560]" /> Navegar
        </a>
        <a href={`tel:+${tel}`} className="flex flex-col items-center gap-1 border-x border-white/[0.07] py-3 text-xs font-semibold text-white/80 active:bg-white/5">
          <Phone className="h-5 w-5 text-[#d9b560]" /> Llamar
        </a>
        <a
          href={linkWhatsApp(tel, `Hola ${nombre}, soy el cadete de Royalty con tu pedido #${p.numero} 🛵`)}
          target="_blank"
          rel="noopener noreferrer"
          className="flex flex-col items-center gap-1 py-3 text-xs font-semibold text-white/80 active:bg-white/5"
        >
          <MessageCircle className="h-5 w-5 text-[#6fdc8c]" /> WhatsApp
        </a>
      </div>
      <div className="p-3 pt-0">
        {!enCamino ? (
          <button
            onClick={onSalir}
            disabled={ocupado}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#e3c06a] to-[#b8903b] py-4 text-base font-bold text-[#15120e] shadow-lg active:scale-[0.98] disabled:opacity-50"
          >
            {ocupado ? <Loader2 className="h-5 w-5 animate-spin" /> : <Bike className="h-5 w-5" />}
            Salí con el pedido
          </button>
        ) : confirmando ? (
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <button
              onClick={onEntregar}
              disabled={ocupado}
              className="flex items-center justify-center gap-2 rounded-2xl bg-[#3fb865] py-4 text-base font-bold text-white active:scale-[0.98] disabled:opacity-50"
            >
              {ocupado ? <Loader2 className="h-5 w-5 animate-spin" /> : <CheckCircle2 className="h-5 w-5" />}
              Sí, lo entregué
            </button>
            <button onClick={onCancelarConfirmacion} className="rounded-2xl bg-white/[0.08] px-4 text-sm font-semibold text-white/70">
              No
            </button>
          </div>
        ) : (
          <button
            onClick={onEntregar}
            disabled={ocupado}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-white py-4 text-base font-bold text-[#15120e] active:scale-[0.98] disabled:opacity-50"
          >
            <CheckCircle2 className="h-5 w-5" /> Entregado
          </button>
        )}
      </div>
    </article>
  );
}
