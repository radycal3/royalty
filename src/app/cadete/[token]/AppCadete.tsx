'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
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
  RefreshCw,
  Route as RouteIcon,
  Check,
} from 'lucide-react';
import { CrownMark } from '@/components/layout/Brand';
import { formatPesos, linkWhatsApp } from '@/lib/tienda/calculo';
import {
  llegueAlLocal,
  marcarEntregado,
  obtenerEstadoCadete,
  reportarPosicion,
  recalcularRuta,
  salirConVarios,
  tomarPedido,
  type EstadoCadete,
  type PedidoCadete,
} from './actions';

import { calcularRuta, distanciaM, minutos as aMinutos, rumbo as calcRumbo, SEGUNDOS_POR_ENTREGA, type Ruta } from '@/lib/tienda/rutas';
import type { MarcadorMapa } from '@/components/tienda/Mapa';

const Mapa = dynamic(() => import('@/components/tienda/Mapa'), {
  ssr: false,
  loading: () => <div className="h-72 w-full animate-pulse rounded-3xl bg-white/[0.04]" />,
});

type EstadoGps = 'inactivo' | 'buscando' | 'activo' | 'denegado' | 'no_disponible';
type Posicion = { lat: number; lng: number; rumbo: number | null };

const INTERVALO_ENVIO_MS = 8000;

// ─── GPS + pantalla encendida mientras haya pedidos en camino ────────────

function useSeguimiento(token: string, activo: boolean) {
  const [gps, setGps] = useState<EstadoGps>('inactivo');
  const [precision, setPrecision] = useState<number | null>(null);
  const [posicion, setPosicion] = useState<Posicion | null>(null);
  const ultimaPos = useRef<Posicion | null>(null);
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
        // Rumbo: el del GPS si se está moviendo; si no, el de las dos últimas posiciones
        const c = pos.coords;
        const actual = { lat: c.latitude, lng: c.longitude };
        const previa = ultimaPos.current;
        let r: number | null = previa?.rumbo ?? null;
        if (c.heading != null && Number.isFinite(c.heading) && (c.speed ?? 0) > 1) r = c.heading;
        else if (previa && distanciaM(previa, actual) > 10) r = calcRumbo(previa, actual);
        if (!previa || distanciaM(previa, actual) > 5 || r !== previa.rumbo) {
          ultimaPos.current = { ...actual, rumbo: r };
          setPosicion(ultimaPos.current);
        }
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

  return { gps, precision, posicion };
}

// ─── Ruta del recorrido (desde la moto por todas las paradas pendientes) ──
// Se recalcula por calles solo si cambian las paradas o la moto avanzó más
// de 120 m (y pasaron 20 s). Así no se abusa del ruteador público.

function useRutaRecorrido(origen: { lat: number; lng: number } | null, paradas: PedidoCadete[]) {
  const [ruta, setRuta] = useState<Ruta | null>(null);
  const [calculadaAt, setCalculadaAt] = useState(0);
  const ultimo = useRef<{ lat: number; lng: number; firma: string; t: number } | null>(null);
  const pedido = useRef(0);
  const conUbicacion = paradas.filter((p) => p.lat != null && p.lng != null);
  const firma = conUbicacion.map((p) => `${p.id}@${p.lat},${p.lng}`).join('|');

  useEffect(() => {
    if (!origen || conUbicacion.length === 0) {
      setRuta(null);
      ultimo.current = null;
      return;
    }
    const ahora = Date.now();
    const u = ultimo.current;
    const cambio = !u || u.firma !== firma;
    const avanzo = !!u && distanciaM(u, origen) > 120 && ahora - u.t >= 20_000;
    if (!cambio && !avanzo) return;
    ultimo.current = { ...origen, firma, t: ahora };
    const id = ++pedido.current;
    calcularRuta([origen, ...conUbicacion.map((p) => ({ lat: p.lat as number, lng: p.lng as number }))])
      .then((r) => {
        if (id !== pedido.current) return;
        setRuta(r);
        setCalculadaAt(Date.now());
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origen?.lat, origen?.lng, firma]);

  // ETA acumulada por parada: tramos + tiempo de cada entrega anterior
  const etas = useMemo(() => {
    const m = new Map<string, number>();
    if (!ruta) return m;
    let acc = 0;
    conUbicacion.forEach((p, i) => {
      acc += (ruta.tramos[i]?.segundos ?? 0) + (i > 0 ? SEGUNDOS_POR_ENTREGA : 0);
      m.set(p.id, acc);
    });
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ruta, firma]);

  return { ruta, calculadaAt, etas };
}

// ─── Aviso sonoro ───────────────────────────────────────────────────────────

let ctxAudio: AudioContext | null = null;
function desbloquearAudio() {
  try {
    if (!ctxAudio) {
      const AC = window.AudioContext || (window as any).webkitAudioContext;
      if (AC) ctxAudio = new AC();
    }
    if (ctxAudio?.state === 'suspended') ctxAudio.resume().catch(() => {});
  } catch {
    /* sin audio */
  }
}
function avisoPedidoNuevo() {
  try {
    navigator.vibrate?.([300, 120, 300, 120, 300]);
  } catch {
    /* sin vibración */
  }
  try {
    desbloquearAudio();
    const ctx = ctxAudio;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime + 0.02;
    [880, 1175, 1568].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t + i * 0.16);
      g.gain.exponentialRampToValueAtTime(0.35, t + i * 0.16 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.16 + 0.35);
      o.connect(g).connect(ctx.destination);
      o.start(t + i * 0.16);
      o.stop(t + i * 0.16 + 0.4);
    });
  } catch {
    /* sin audio */
  }
}

// ─── App ─────────────────────────────────────────────────────────────────

export default function AppCadete({ token }: { token: string }) {
  const [estado, setEstado] = useState<EstadoCadete | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [aviso, setAviso] = useState<{ texto: string; tipo: 'ok' | 'error' } | null>(null);
  const [confirmando, setConfirmando] = useState<string | null>(null);
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  const [ahora, setAhora] = useState(() => Date.now());
  const vistosListos = useRef<Set<string>>(new Set());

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
  const { gps, precision, posicion } = useSeguimiento(token, enCamino);

  const paradas = useMemo(() => (listo ? listo.mios.filter((p) => p.estado === 'en_camino') : []), [listo]);
  const misListos = useMemo(() => (listo ? listo.mios.filter((p) => p.estado === 'listo') : []), [listo]);
  const origen = posicion ?? (listo && enCamino ? { lat: listo.local.lat, lng: listo.local.lng } : null);
  const { ruta, calculadaAt, etas } = useRutaRecorrido(origen, paradas);

  // Pedido nuevo asignado por el encargado: vibra, suena y avisa (salvo que lo
  // haya tomado él mismo recién)
  const vistosMios = useRef<Set<string> | null>(null);
  const [asignados, setAsignados] = useState<number[]>([]);
  const ultimaAccion = useRef(0);
  useEffect(() => {
    if (!listo) return;
    const ids = listo.mios.map((p) => p.id);
    if (vistosMios.current === null) {
      vistosMios.current = new Set(ids);
      return;
    }
    const nuevos = listo.mios.filter((p) => !vistosMios.current!.has(p.id));
    for (const id of ids) vistosMios.current.add(id);
    if (!nuevos.length || Date.now() - ultimaAccion.current < 10_000) return;
    avisoPedidoNuevo();
    // Queda fijo arriba hasta que lo toque: no se pierde aunque mire para otro lado
    setAsignados((prev) => Array.from(new Set([...prev, ...nuevos.map((p) => p.numero)])));
  }, [listo]);

  // Los pedidos que el encargado te asignó quedan preseleccionados para salir
  useEffect(() => {
    const nuevos = misListos.filter((p) => !vistosListos.current.has(p.id));
    if (nuevos.length === 0) return;
    for (const p of nuevos) vistosListos.current.add(p.id);
    setSeleccion((prev) => new Set([...prev, ...nuevos.map((p) => p.id)]));
  }, [misListos]);

  // Limpiar de la selección lo que ya no está disponible
  useEffect(() => {
    if (!listo) return;
    const validos = new Set([...misListos.map((p) => p.id), ...listo.disponibles.map((p) => p.id)]);
    setSeleccion((prev) => {
      const n = new Set([...prev].filter((id) => validos.has(id)));
      return n.size === prev.size ? prev : n;
    });
  }, [listo, misListos]);

  useEffect(() => {
    if (!enCamino) return;
    const iv = setInterval(() => setAhora(Date.now()), 15_000);
    return () => clearInterval(iv);
  }, [enCamino]);

  // Segundos restantes hasta cada parada, descontando lo que pasó desde el cálculo
  const etaDe = (id: string) => {
    const e = etas.get(id);
    if (e == null || !calculadaAt) return null;
    return Math.max(60, e - (ahora - calculadaAt) / 1000);
  };

  function alternar(id: string) {
    setSeleccion((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function accion(id: string, fn: () => Promise<{ ok: boolean; mensaje?: string }>, exito: string) {
    ultimaAccion.current = Date.now();
    desbloquearAudio();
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

  const { cadete, disponibles, noche } = estado;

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

      <main className={`space-y-6 px-4 pt-4 ${seleccion.size > 0 ? 'pb-32' : 'pb-[max(env(safe-area-inset-bottom),24px)]'}`}>
        {/* Pedido nuevo asignado: bien grande hasta que lo confirme */}
        {asignados.length > 0 && (
          <button
            onClick={() => setAsignados([])}
            className="w-full animate-pulse rounded-3xl bg-gradient-to-b from-[#e3c06a] to-[#b8903b] p-5 text-left text-[#15120e] shadow-[0_10px_40px_rgba(217,181,96,.35)]"
          >
            <p className="text-xs font-bold uppercase tracking-[0.2em]">🛵 Pedido nuevo para vos</p>
            <p className="mt-1 font-display text-3xl leading-tight">
              {asignados.length === 1 ? `#${asignados[0]}` : asignados.map((n) => `#${n}`).join(' · ')}
            </p>
            <p className="mt-2 inline-flex rounded-full bg-black/80 px-4 py-2 text-sm font-bold text-[#e8c873]">Entendido</p>
          </button>
        )}

        {/* Próxima parada */}
        {paradas.length > 0 && (
          <section>
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.2em] text-white/40">Próxima parada</h2>
            <TarjetaMia
              p={paradas[0]}
              numeroParada={1}
              eta={etaDe(paradas[0].id)}
              ocupado={ocupado === paradas[0].id}
              confirmando={confirmando === paradas[0].id}
              onSalir={() => undefined}
              onEntregar={() => {
                const p = paradas[0];
                if (confirmando !== p.id) {
                  setConfirmando(p.id);
                  return;
                }
                accion(p.id, () => marcarEntregado(token, p.id), paradas.length > 1 ? `#${p.numero} entregado ✓ · vamos con la próxima` : `#${p.numero} entregado ✓ · ¡recorrido terminado!`);
              }}
              onCancelarConfirmacion={() => setConfirmando(null)}
            />
          </section>
        )}

        {/* Banner de seguimiento */}
        {enCamino && (
          <div
            className={`rounded-2xl border ${gps === 'denegado' || gps === 'no_disponible' ? 'p-4' : 'px-4 py-2.5'} ${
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
              <p className="flex items-center gap-2 text-sm font-semibold text-[#e8c873]">
                <Radio className="h-4 w-4 shrink-0 animate-pulse" /> Ubicación activa · no cierres esta pantalla
              </p>
            )}
          </div>
        )}


        {/* Resto del recorrido */}
        {paradas.length > 1 && (
          <section>
            <h2 className="mb-3 flex items-center justify-between text-xs font-semibold uppercase tracking-[0.2em] text-white/40">
              <span>Después</span>
              <span className="tabular-nums">{paradas.length - 1}</span>
            </h2>
            <ol className="space-y-2">
              {paradas.slice(1).map((p, i) => (
                <ParadaCompacta key={p.id} p={p} numero={i + 2} eta={etaDe(p.id)} />
              ))}
            </ol>
          </section>
        )}

        {/* Mi recorrido */}
        {paradas.length > 0 && (
          <Recorrido
            local={listo!.local}
            posicion={posicion}
            paradas={paradas}
            ruta={ruta}
            etaDe={etaDe}
            onRecalcular={() => accion('ruta', () => recalcularRuta(token), 'Ruta recalculada desde donde estás')}
            recalculando={ocupado === 'ruta'}
          />
        )}

        {/* Efectivo: se entrega al volver, con el recorrido terminado */}
        {enCamino && noche.efectivoCobrado - noche.entregado > 0 && (
          <p className="flex items-center gap-2 rounded-2xl bg-white/[0.04] px-4 py-3 text-sm text-white/60">
            <Banknote className="h-4 w-4 shrink-0 text-[#d9b560]" />
            Llevás cobrados {formatPesos(noche.efectivoCobrado - noche.entregado)}. Los entregás cuando vuelvas al local.
          </p>
        )}
        {!enCamino && noche.volviendo && misListos.length === 0 && seleccion.size === 0 && (
          <div className="rounded-3xl border border-[#d9b560]/35 bg-gradient-to-br from-[#d9b560]/15 to-transparent p-5" role="status">
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.2em] text-[#e8c873]">
              <CheckCircle2 className="h-4 w-4" /> Recorrido terminado
            </p>
            <p className="mt-2 font-display text-2xl text-white">
              {noche.efectivoCobrado - noche.entregado > 0
                ? `Volvé al local y entregá ${formatPesos(noche.efectivoCobrado - noche.entregado)}`
                : 'Volvé al local'}
            </p>
            <button
              onClick={() => accion('local', () => llegueAlLocal(token), 'Listo, el local ya sabe que llegaste 👑')}
              disabled={ocupado === 'local'}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#e3c06a] to-[#b8903b] py-3.5 text-base font-bold text-[#15120e] active:scale-[0.98] disabled:opacity-50"
            >
              {ocupado === 'local' ? <Loader2 className="h-5 w-5 animate-spin" /> : <MapPin className="h-5 w-5" />} Ya llegué al local
            </button>
          </div>
        )}
        {!enCamino && !noche.volviendo && noche.efectivoCobrado - noche.entregado > 0 && (
          <p className="flex items-center gap-2 rounded-2xl border border-[#d9b560]/30 bg-[#d9b560]/10 px-4 py-3 text-sm font-semibold text-[#e8c873]">
            <Banknote className="h-4 w-4 shrink-0" /> Entregale {formatPesos(noche.efectivoCobrado - noche.entregado)} al encargado
          </p>
        )}

        {/* Sin pedidos */}
        {listo!.mios.length === 0 && listo!.disponibles.length === 0 && (
          <div className="rounded-3xl border border-dashed border-white/10 px-5 py-10 text-center">
            <Bike className="mx-auto h-8 w-8 text-white/25" />
            <p className="mt-3 text-sm text-white/55">No tenés pedidos. Cuando haya uno listo para salir, aparece acá.</p>
          </div>
        )}

        {/* Para salir: los tuyos listos + los libres */}
        {(misListos.length > 0 || disponibles.length > 0) && (
          <section>
            <h2 className="mb-1 flex items-center justify-between text-xs font-semibold uppercase tracking-[0.2em] text-white/40">
              <span>Listos para salir</span>
              <span className="tabular-nums">{misListos.length + disponibles.length}</span>
            </h2>
            <p className="mb-3 text-xs text-white/40">
              Tocá los que llevás y salí con todos juntos: la app arma la ruta más corta.
            </p>
            <div className="space-y-2.5">
              {misListos.map((p) => (
                <FilaParaSalir
                  key={p.id}
                  p={p}
                  mio
                  marcado={seleccion.has(p.id)}
                  onAlternar={() => alternar(p.id)}
                />
              ))}
              {disponibles.map((p) => (
                <FilaParaSalir
                  key={p.id}
                  p={p}
                  marcado={seleccion.has(p.id)}
                  onAlternar={() => alternar(p.id)}
                  ocupado={ocupado === p.id}
                  onTomar={() => accion(p.id, () => tomarPedido(token, p.id), `Tomaste el #${p.numero}`)}
                />
              ))}
            </div>
          </section>
        )}

        {/* Instalar como app (una sola vez, sin viaje en curso) */}
        {!enCamino && <InstalarApp />}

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
            {noche.entregado > 0 && (
              <div className="flex items-baseline justify-between">
                <dt className="flex items-center gap-1.5 text-white/60">
                  <Check className="h-4 w-4" /> Ya entregaste al local
                </dt>
                <dd className="font-semibold tabular-nums text-white">− {formatPesos(noche.entregado)}</dd>
              </div>
            )}
            <div className="mt-2 rounded-2xl bg-black/30 p-3.5">
              <div className="flex items-baseline justify-between">
                <dt className="font-semibold text-white">{noche.saldo >= 0 ? 'Rendís al local' : 'El local te paga'}</dt>
                <dd className={`text-xl font-bold tabular-nums ${noche.saldo >= 0 ? 'text-[#e8c873]' : 'text-[#6fdc8c]'}`}>
                  {formatPesos(Math.abs(noche.saldo))}
                </dd>
              </div>
              <p className="mt-1 text-xs text-white/45">
                Efectivo que cobraste{noche.entregado > 0 ? ', menos lo que ya entregaste en cada vuelta,' : ''} menos tu pago.{' '}
                {noche.saldo >= 0 ? 'Te quedás con tu pago y entregás el resto.' : 'Lo que te queda no alcanza para tu pago: el local te completa la diferencia.'}{' '}
                Es una estimación; la cuenta final la cierra el encargado.
              </p>
            </div>
          </dl>
          {noche.detalle.length > 0 && (
            <div className="mt-5">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-white/40">Tus viajes de hoy</h3>
              <ul className="divide-y divide-white/[0.06] rounded-2xl bg-black/20 text-sm">
                {noche.detalle.map((d) => (
                  <li key={d.numero} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                    <span className="text-white/75">
                      #{d.numero}
                      {d.km != null && <span className="text-white/45"> · {d.km.toLocaleString('es-AR', { maximumFractionDigits: 1 })} km</span>}
                    </span>
                    <span className="tabular-nums text-white">
                      {d.viajes} viaje{d.viajes === 1 ? '' : 's'} <span className="text-white/45">· {formatPesos(d.pago)}</span>
                    </span>
                  </li>
                ))}
                <li className="flex items-center justify-between px-3.5 py-2.5 font-semibold text-white">
                  <span>Total</span>
                  <span className="tabular-nums">
                    {noche.viajes} viajes · {formatPesos(noche.viajes * noche.valorViaje)}
                  </span>
                </li>
              </ul>
            </div>
          )}
        </section>

        {/* Configuración única: GPS con el celular bloqueado */}
        <GpsSegundoPlano token={token} />
      </main>

      {/* Salir con los elegidos */}
      {seleccion.size > 0 && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-white/[0.06] bg-[#0d0b09]/95 px-4 pb-[max(env(safe-area-inset-bottom),12px)] pt-3 backdrop-blur-md">
          <button
            onClick={() => {
              const ids = [...seleccion];
              accion('salir', () => salirConVarios(token, ids), ids.length > 1 ? `Saliste con ${ids.length} pedidos. Ruta armada 🛵` : '¡Buen viaje! 🛵').then(() =>
                setSeleccion(new Set())
              );
            }}
            disabled={ocupado === 'salir'}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#e3c06a] to-[#b8903b] py-4 text-base font-bold text-[#15120e] shadow-[0_-8px_30px_rgba(0,0,0,.5)] active:scale-[0.98] disabled:opacity-50"
          >
            {ocupado === 'salir' ? <Loader2 className="h-5 w-5 animate-spin" /> : <Bike className="h-5 w-5" />}
            {enCamino ? `Sumar ${seleccion.size} al recorrido` : `Salir con ${seleccion.size} pedido${seleccion.size === 1 ? '' : 's'}`}
          </button>
        </div>
      )}

      {/* Aviso flotante */}
      {aviso && (
        <div className={`pointer-events-none fixed inset-x-0 z-30 flex justify-center px-4 ${seleccion.size > 0 ? 'bottom-28' : 'bottom-[max(env(safe-area-inset-bottom),16px)]'}`}>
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

// ─── Recorrido: mapa con la ruta, la moto y las paradas ──────────────────

function Recorrido({
  local,
  posicion,
  paradas,
  ruta,
  etaDe,
  onRecalcular,
  recalculando,
}: {
  local: { lat: number; lng: number; direccion: string };
  posicion: Posicion | null;
  paradas: PedidoCadete[];
  ruta: Ruta | null;
  etaDe: (id: string) => number | null;
  onRecalcular: () => void;
  recalculando: boolean;
}) {
  const ultima = paradas[paradas.length - 1];
  const etaTotal = ultima ? etaDe(ultima.id) : null;
  const marcadores: MarcadorMapa[] = [
    { id: 'local', lat: local.lat, lng: local.lng, tipo: 'local', etiqueta: 'Royalty' },
    ...paradas
      .filter((p) => p.lat != null && p.lng != null)
      .map((p, i) => ({
        id: `parada-${p.id}`,
        lat: p.lat as number,
        lng: p.lng as number,
        tipo: 'parada' as const,
        numero: i + 1,
        resaltar: i === 0,
        etiqueta: `${i + 1}. ${p.cliente_nombre.split(' ')[0]} · ${p.direccion ?? ''}`,
      })),
    ...(posicion ? [{ id: 'moto', lat: posicion.lat, lng: posicion.lng, tipo: 'moto' as const, rumbo: posicion.rumbo, etiqueta: 'Vos' }] : []),
  ];
  const sinUbicacion = paradas.filter((p) => p.lat == null || p.lng == null).length;

  return (
    <section className="overflow-hidden rounded-3xl border border-white/[0.08] bg-white/[0.03]">
      <div className="flex items-center justify-between px-4 pb-3 pt-4">
        <div>
          <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.2em] text-[#d9b560]/80">
            <RouteIcon className="h-3.5 w-3.5" /> Mi recorrido
          </p>
          <p className="mt-0.5 text-lg font-semibold text-white">
            {paradas.length} parada{paradas.length === 1 ? '' : 's'}
            {ruta && (
              <span className="font-normal text-white/55">
                {' '}
                · {(ruta.metros / 1000).toFixed(1).replace('.', ',')} km
                {etaTotal != null && ` · ~${aMinutos(etaTotal)} min`}
              </span>
            )}
          </p>
        </div>
        <button
          onClick={onRecalcular}
          disabled={recalculando}
          className="flex items-center gap-1.5 rounded-xl bg-white/[0.07] px-3 py-2 text-xs font-semibold text-white/80 active:scale-95 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${recalculando ? 'animate-spin' : ''}`} /> Recalcular
        </button>
      </div>
      {(() => {
        // Google Maps con todas las paradas en el orden del recorrido (navegación
        // giro a giro en la app que el cadete ya usa). El origen es su ubicación.
        const con = paradas.filter((p) => p.lat != null && p.lng != null);
        if (!con.length) return null;
        const fin = con[con.length - 1];
        const medio = con.slice(0, -1).map((p) => `${p.lat},${p.lng}`).join('|');
        const url =
          `https://www.google.com/maps/dir/?api=1&destination=${fin.lat},${fin.lng}&travelmode=two-wheeler` +
          (medio ? `&waypoints=${encodeURIComponent(medio)}` : '');
        return (
          <div className="px-4 pb-3">
            <a
              href={url}
              target="_blank"
              rel="noreferrer"
              className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#d9b560] px-4 py-3 text-sm font-bold text-[#15120e] active:scale-[0.98]"
            >
              <Navigation className="h-4 w-4" /> Navegar {con.length > 1 ? `las ${con.length} paradas` : 'a la parada'} en Google Maps
            </a>
          </div>
        );
      })()}
      <div className="px-2 pb-2">
        <Mapa
          centro={posicion ?? local}
          zoom={14}
          encuadrar
          marcadores={marcadores}
          rutas={ruta ? [{ id: 'recorrido', puntos: ruta.geometria, punteada: ruta.aproximada }] : []}
          seguir={posicion ? 'moto' : undefined}
          className="h-72 w-full"
        />
      </div>
      {(ruta?.aproximada || sinUbicacion > 0 || !posicion) && (
        <p className="px-4 pb-3 text-xs text-white/45">
          {!posicion
            ? 'Esperando tu GPS: la ruta sale desde el local hasta que te ubique.'
            : ruta?.aproximada
              ? 'Ruta aproximada (sin conexión con el ruteador). Usá Navegar para ir por calles.'
              : `${sinUbicacion} pedido${sinUbicacion === 1 ? '' : 's'} sin ubicación en el mapa: va${sinUbicacion === 1 ? '' : 'n'} al final.`}
        </p>
      )}
    </section>
  );
}

function ParadaCompacta({ p, numero, eta }: { p: PedidoCadete; numero: number; eta: number | null }) {
  const navegar =
    p.lat != null && p.lng != null
      ? `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}&travelmode=driving`
      : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent((p.direccion || '') + ', Rosario')}`;
  return (
    <li className="flex items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border-2 border-[#d9b560] bg-[#15120e] text-sm font-bold text-white">
        {numero}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-white">
          #{p.numero} · {p.cliente_nombre}
        </p>
        <p className="truncate text-xs text-white/55">{p.direccion}</p>
        <p className="mt-0.5 text-xs text-white/40">
          {p.pagado ? 'Pagado' : p.medio_pago === 'efectivo' ? `Cobrar ${formatPesos(p.total)}` : 'Transferencia'}
          {p.paga_con && !p.pagado ? ` · vuelto ${formatPesos(p.paga_con - p.total)}` : ''}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        {eta != null && <span className="text-sm font-bold tabular-nums text-[#e8c873]">~{aMinutos(eta)} min</span>}
        <a href={navegar} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-white/[0.07] p-2 text-[#d9b560] active:scale-95" aria-label={`Navegar a la parada ${numero}`}>
          <Navigation className="h-4 w-4" />
        </a>
      </div>
    </li>
  );
}

function FilaParaSalir({
  p,
  mio,
  marcado,
  onAlternar,
  ocupado,
  onTomar,
}: {
  p: PedidoCadete;
  mio?: boolean;
  marcado: boolean;
  onAlternar: () => void;
  ocupado?: boolean;
  onTomar?: () => void;
}) {
  return (
    <div
      className={`flex items-center gap-3 rounded-2xl border p-3.5 transition-colors ${
        marcado ? 'border-[#d9b560]/60 bg-[#d9b560]/[0.09]' : 'border-white/[0.08] bg-white/[0.03]'
      }`}
    >
      <button
        type="button"
        onClick={onAlternar}
        role="checkbox"
        aria-checked={marcado}
        aria-label={`Llevar el pedido #${p.numero}`}
        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-2 transition-colors ${
          marcado ? 'border-[#d9b560] bg-[#d9b560] text-[#15120e]' : 'border-white/25 text-transparent'
        }`}
      >
        <Check className="h-4 w-4" strokeWidth={3} />
      </button>
      <button type="button" onClick={onAlternar} className="min-w-0 flex-1 text-left">
        <p className="font-semibold text-white">
          #{p.numero} <span className="font-normal text-white/50">· {p.zona_nombre}</span>
          {mio && <span className="ml-2 rounded-full bg-[#6fdc8c]/15 px-2 py-0.5 text-[10px] font-bold uppercase text-[#6fdc8c]">tuyo</span>}
        </p>
        <p className="truncate text-sm text-white/60">{p.direccion}</p>
        <p className="text-xs text-white/40">
          {p.unidades} producto{p.unidades === 1 ? '' : 's'} · {p.pagado ? 'pagado' : p.medio_pago === 'efectivo' ? `cobrar ${formatPesos(p.total)}` : 'transferencia'}
        </p>
      </button>
      {!mio && onTomar && (
        <button
          onClick={onTomar}
          disabled={ocupado}
          className="shrink-0 rounded-xl border border-[#d9b560]/40 px-3 py-2.5 text-xs font-bold text-[#e8c873] active:scale-95 disabled:opacity-50"
        >
          {ocupado ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Lo llevo yo'}
        </button>
      )}
    </div>
  );
}

function TarjetaMia({
  p,
  numeroParada,
  eta,
  ocupado,
  confirmando,
  onSalir,
  onEntregar,
  onCancelarConfirmacion,
}: {
  p: PedidoCadete;
  numeroParada?: number;
  eta?: number | null;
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
          <span className="flex items-center gap-2.5">
            {numeroParada != null && (
              <span className="flex h-9 w-9 items-center justify-center rounded-full border-2 border-white bg-[#c2312b] text-base font-bold text-white shadow-lg">
                {numeroParada}
              </span>
            )}
            <span className="text-xl font-bold text-white">#{p.numero}</span>
          </span>
          {enCamino && eta != null ? (
            <span className="text-right leading-tight">
              <span className="block text-2xl font-bold tabular-nums text-[#e8c873]">~{aMinutos(eta)} min</span>
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-white/40">llegás</span>
            </span>
          ) : (
            <span
              className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider ${
                enCamino ? 'bg-[#d9b560] text-[#15120e]' : 'bg-[#6fdc8c]/15 text-[#6fdc8c]'
              }`}
            >
              {enCamino ? 'En camino' : 'Listo para salir'}
            </span>
          )}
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
          {p.distancia_km != null && <span>{p.distancia_km.toLocaleString('es-AR', { maximumFractionDigits: 1 })} km</span>}
          <span className="font-semibold text-[#d9b560]">
            {p.viajes} viaje{p.viajes === 1 ? '' : 's'}
            {p.pago_viajes > 0 ? ` · ${formatPesos(p.pago_viajes)} para vos` : ''}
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
                {p.medio_pago === 'transferencia'
                  ? 'Transferencia sin confirmar: pedile el comprobante antes de entregar'
                  : 'MercadoPago sin confirmar: avisá al local antes de entregar'}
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

// Instrucciones para mandar la ubicación con el celular bloqueado (Traccar Client)
function InstalarApp() {
  const [evento, setEvento] = useState<any>(null);
  const [visible, setVisible] = useState(false);
  const [ios, setIos] = useState(false);
  useEffect(() => {
    let cerrado = false;
    try {
      cerrado = localStorage.getItem('rb-cadete-instalar') === 'no';
    } catch {
      /* sin storage */
    }
    const instalada = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone;
    if (cerrado || instalada) return;
    const esIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    setIos(esIos);
    if (esIos) setVisible(true);
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setEvento(e);
      setVisible(true);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    return () => window.removeEventListener('beforeinstallprompt', onPrompt);
  }, []);
  if (!visible) return null;
  const cerrar = () => {
    setVisible(false);
    try {
      localStorage.setItem('rb-cadete-instalar', 'no');
    } catch {
      /* sin storage */
    }
  };
  return (
    <section className="rounded-3xl border border-[#d9b560]/30 bg-[#d9b560]/10 p-4">
      <p className="font-semibold text-white">📲 Tené la app en tu pantalla</p>
      {ios ? (
        <p className="mt-1 text-sm text-white/70">
          Tocá <strong className="text-white">Compartir</strong> (el cuadrado con la flecha) y después <strong className="text-white">Agregar a inicio</strong>. Así la abrís
          con un toque, sin buscar el link.
        </p>
      ) : (
        <p className="mt-1 text-sm text-white/70">Un toque y queda como una app: la abrís directo, sin buscar el link.</p>
      )}
      <div className="mt-3 flex gap-2">
        {evento && (
          <button
            onClick={async () => {
              evento.prompt();
              await evento.userChoice?.catch?.(() => null);
              cerrar();
            }}
            className="flex-1 rounded-2xl bg-gradient-to-b from-[#e3c06a] to-[#b8903b] py-3 text-sm font-bold text-[#15120e]"
          >
            Instalar app
          </button>
        )}
        <button onClick={cerrar} className="rounded-2xl px-4 py-3 text-sm font-semibold text-white/60">
          {evento ? 'Ahora no' : 'Entendido'}
        </button>
      </div>
    </section>
  );
}

function GpsSegundoPlano({ token }: { token: string }) {
  const [abierto, setAbierto] = useState(false);
  const [copiado, setCopiado] = useState<string | null>(null);
  const servidor = typeof window !== 'undefined' ? `${window.location.origin}/api/gps` : '/api/gps';
  const copiar = async (t: string, k: string) => {
    try {
      await navigator.clipboard.writeText(t);
      setCopiado(k);
      setTimeout(() => setCopiado(null), 1500);
    } catch {
      /* sin portapapeles */
    }
  };
  return (
    <section className="rounded-3xl border border-white/[0.08] bg-white/[0.03]">
      <button onClick={() => setAbierto((a) => !a)} className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left">
        <span>
          <span className="block text-sm font-semibold text-white">Ubicación con el celular bloqueado</span>
          <span className="block text-xs text-white/50">Configuralo una vez y el cliente te ve en el mapa aunque guardes el celular</span>
        </span>
        <span className="text-xs font-semibold text-[#d9b560]">{abierto ? 'Cerrar' : 'Ver cómo'}</span>
      </button>
      {abierto && (
        <ol className="space-y-3 px-4 pb-4 text-sm text-white/80">
          <li>
            1. Instalá <strong className="text-white">Traccar Client</strong> (gratis):{' '}
            <a className="text-[#d9b560] underline" href="https://play.google.com/store/apps/details?id=org.traccar.client" target="_blank" rel="noreferrer">
              Android
            </a>{' '}
            ·{' '}
            <a className="text-[#d9b560] underline" href="https://apps.apple.com/app/traccar-client/id843156974" target="_blank" rel="noreferrer">
              iPhone
            </a>
          </li>
          <li>
            2. En la app, en <strong className="text-white">Identificador del dispositivo</strong> pegá tu código:
            <button onClick={() => copiar(token, 'id')} className="mt-1 block w-full truncate rounded-xl bg-black/30 px-3 py-2 text-left font-mono text-xs text-white">
              {copiado === 'id' ? '¡Copiado!' : token}
            </button>
          </li>
          <li>
            3. En <strong className="text-white">URL del servidor</strong> pegá:
            <button onClick={() => copiar(servidor, 'url')} className="mt-1 block w-full truncate rounded-xl bg-black/30 px-3 py-2 text-left font-mono text-xs text-white">
              {copiado === 'url' ? '¡Copiado!' : servidor}
            </button>
          </li>
          <li>
            4. Poné <strong className="text-white">Frecuencia: 10</strong> segundos y <strong className="text-white">Precisión: alta</strong>. Dale permiso de ubicación
            “Siempre” (o “Permitir todo el tiempo”).
          </li>
          <li>5. Activá el servicio al empezar el turno y apagalo al terminar. Para guiarte usá Google Maps o Waze como siempre.</li>
        </ol>
      )}
    </section>
  );
}
