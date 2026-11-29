'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Bike, Check, ChefHat, Copy, CreditCard, Loader2, MessageCircle, PackageCheck, Receipt, Store, XCircle } from 'lucide-react';
import { CrownMark } from '@/components/layout/Brand';
import { formatPesos, linkWhatsApp, normalizarTelefono } from '@/lib/tienda/calculo';
import { marcarConfirmacionWhatsapp, obtenerSeguimiento, type Seguimiento } from './actions';
import { obtenerLinkPagoMP } from '@/app/pedir/actions';
import { calcularRuta, distanciaM, minutos as aMinutos, rumbo as calcRumbo, SEGUNDOS_POR_ENTREGA, type Ruta } from '@/lib/tienda/rutas';
import { puntoEnRuta } from '@/lib/tienda/navegacion';
import type { MarcadorMapa } from '@/components/tienda/Mapa';
import TarjetaSellos from '@/app/pedir/TarjetaSellos';

const Mapa = dynamic(() => import('@/components/tienda/Mapa'), {
  ssr: false,
  loading: () => <div className="h-72 w-full animate-pulse rounded-3xl bg-surface-sunken" />,
});

const hora = (iso: string | null) =>
  iso ? new Date(iso).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' }) : null;

type Paso = { key: string; label: string; at: string | null; icon: typeof Check };

function pasos(s: Seguimiento): Paso[] {
  if (s.tipo_entrega === 'retiro') {
    return [
      { key: 'nuevo', label: 'Recibido', at: s.creado_at, icon: Receipt },
      { key: 'preparando', label: 'En preparación', at: s.aceptado_at, icon: ChefHat },
      { key: 'listo', label: 'Listo para retirar', at: s.listo_at, icon: Store },
      { key: 'entregado', label: 'Retirado', at: s.entregado_at, icon: PackageCheck },
    ];
  }
  return [
    { key: 'nuevo', label: 'Recibido', at: s.creado_at, icon: Receipt },
    { key: 'preparando', label: 'En preparación', at: s.aceptado_at, icon: ChefHat },
    { key: 'listo', label: 'Listo', at: s.listo_at, icon: PackageCheck },
    { key: 'en_camino', label: 'En camino', at: s.salio_at, icon: Bike },
    { key: 'entregado', label: 'Entregado', at: s.entregado_at, icon: Check },
  ];
}

function titulo(s: Seguimiento): { grande: string; chico: string } {
  const nombre = s.cliente_nombre ? `, ${s.cliente_nombre}` : '';
  switch (s.estado) {
    case 'nuevo':
      return { grande: `¡Recibimos tu pedido${nombre}!`, chico: 'En un momento lo confirmamos y arrancamos.' };
    case 'preparando':
      return {
        grande: 'Estamos preparando tu pedido',
        chico: s.tipo_entrega === 'delivery' ? `Llega aproximadamente a las ${hora(s.estimado_at)}.` : `Estaría listo cerca de las ${hora(s.estimado_at)}.`,
      };
    case 'listo':
      return s.tipo_entrega === 'retiro'
        ? { grande: '¡Tu pedido está listo!', chico: `Te esperamos en ${s.local.direccion}.` }
        : { grande: 'Tu pedido está listo', chico: 'Sale con el cadete en unos minutos.' };
    case 'en_camino':
      return s.cadete
        ? { grande: `${s.cadete.nombre} está en camino`, chico: `A ${s.cadete.km_restantes.toString().replace('.', ',')} km de tu casa.` }
        : { grande: 'Tu pedido está en camino', chico: 'Ya salió del local.' };
    case 'entregado':
      return { grande: '¡Que lo disfrutes!', chico: s.tipo_entrega === 'retiro' ? 'Gracias por elegir Royalty.' : 'Tu pedido fue entregado. Gracias por elegir Royalty.' };
    case 'cancelado':
      return { grande: 'Tu pedido fue cancelado', chico: s.cancelado_motivo || 'Escribinos si tenés alguna duda.' };
  }
}

// ─── Ruta en vivo (moto → paradas previas → tu casa) ─────────────────────
// Se recalcula por calles solo cuando cambian las paradas o la moto avanzó
// más de 120 m (y pasaron 20 s desde la última). Entre recálculos, la demora
// baja sola con el reloj.

const RECALCULO_MS = 20_000;
const RECALCULO_M = 120;

function useRutaCliente(s: Seguimiento) {
  const [ruta, setRuta] = useState<Ruta | null>(null);
  const [calculadaAt, setCalculadaAt] = useState(0);
  const ultimo = useRef<{ lat: number; lng: number; firma: string; t: number } | null>(null);
  const pedido = useRef(0);
  const etaInicial = useRef<number | null>(null);

  const activo = s.estado === 'en_camino' && !!s.cadete && !!s.destino;
  const firma = `${s.viaje?.previas.map((p) => `${p.lat},${p.lng}`).join('|') ?? ''}>${s.destino?.lat},${s.destino?.lng}`;
  const lat = s.cadete?.lat;
  const lng = s.cadete?.lng;

  useEffect(() => {
    if (!activo || lat == null || lng == null || !s.destino) {
      if (!activo) {
        setRuta(null);
        etaInicial.current = null;
        ultimo.current = null;
      }
      return;
    }
    const ahora = Date.now();
    const u = ultimo.current;
    const cambioParadas = !u || u.firma !== firma;
    const avanzo = !!u && distanciaM(u, { lat, lng }) > RECALCULO_M && ahora - u.t >= RECALCULO_MS;
    if (!cambioParadas && !avanzo) return;
    ultimo.current = { lat, lng, firma, t: ahora };
    const id = ++pedido.current;
    calcularRuta([{ lat, lng }, ...(s.viaje?.previas ?? []), s.destino])
      .then((r) => {
        if (id !== pedido.current) return; // llegó una más nueva
        setRuta(r);
        setCalculadaAt(Date.now());
        const total = r.segundos + (s.viaje?.antes ?? 0) * SEGUNDOS_POR_ENTREGA;
        if (etaInicial.current == null || total > etaInicial.current) etaInicial.current = total;
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activo, lat, lng, firma]);

  return { ruta, calculadaAt, etaInicial: etaInicial.current };
}

/** Rumbo de la moto: el del GPS o, si no viene, el de las dos últimas posiciones. */
function useRumbo(s: Seguimiento): number | null {
  const prev = useRef<{ lat: number; lng: number } | null>(null);
  const [r, setR] = useState<number | null>(null);
  const c = s.cadete;
  useEffect(() => {
    if (!c) {
      prev.current = null;
      return;
    }
    if (c.rumbo != null) {
      setR(c.rumbo);
    } else if (prev.current && distanciaM(prev.current, c) > 15) {
      setR(calcRumbo(prev.current, c));
    }
    if (!prev.current || distanciaM(prev.current, c) > 15) prev.current = { lat: c.lat, lng: c.lng };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c?.lat, c?.lng, c?.rumbo]);
  return r;
}

/** La ruta desde `metros` en adelante (lo ya recorrido no se dibuja). */
function recortarRuta(g: [number, number][], metros: number): [number, number][] {
  const inicio = puntoEnRuta(g, metros);
  if (!inicio) return g;
  let acc = 0;
  for (let i = 0; i < g.length - 1; i++) {
    const d = distanciaM({ lat: g[i][0], lng: g[i][1] }, { lat: g[i + 1][0], lng: g[i + 1][1] });
    if (acc + d >= metros) return [[inicio.lat, inicio.lng], ...g.slice(i + 1)];
    acc += d;
  }
  return g;
}

function hace(iso: string, ahora: number): string {
  const seg = Math.max(0, Math.round((ahora - new Date(iso).getTime()) / 1000));
  if (seg < 10) return 'recién';
  if (seg < 60) return `hace ${seg} s`;
  const m = Math.round(seg / 60);
  return `hace ${m} min`;
}

export default function SeguimientoVivo({ codigo, inicial }: { codigo: string; inicial: Seguimiento }) {
  const [s, setS] = useState(inicial);
  const [copiado, setCopiado] = useState<string | null>(null);
  const [pagando, setPagando] = useState(false);
  const [errorPago, setErrorPago] = useState<string | null>(null);
  const activo = s.estado !== 'entregado' && s.estado !== 'cancelado';
  const enCurso = useRef(false);
  const { ruta, calculadaAt, etaInicial } = useRutaCliente(s);
  const rumboMoto = useRumbo(s);
  const [ahora, setAhora] = useState(() => Date.now());

  // Reloj de 1 s mientras está en camino (demora y "hace X s")
  useEffect(() => {
    if (s.estado !== 'en_camino') return;
    const iv = setInterval(() => setAhora(Date.now()), 1000);
    return () => clearInterval(iv);
  }, [s.estado]);

  // Polling cada 5 s mientras el pedido está activo y la pestaña visible
  useEffect(() => {
    if (!activo) return;
    let t: ReturnType<typeof setInterval> | null = null;
    const tick = async () => {
      if (enCurso.current || document.hidden) return;
      enCurso.current = true;
      try {
        const n = await obtenerSeguimiento(codigo);
        // La confirmación optimista no se pierde si el servidor todavía no la registró
        if (n) setS((x) => ({ ...n, confirmado_at: n.confirmado_at ?? x.confirmado_at }));
      } catch {
        /* sin conexión: se reintenta en el próximo ciclo */
      } finally {
        enCurso.current = false;
      }
    };
    t = setInterval(tick, 5000);
    const onVis = () => !document.hidden && tick();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      if (t) clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [activo, codigo]);

  const ps = pasos(s);
  const idxActual = s.estado === 'cancelado' ? -1 : ps.findIndex((p) => p.key === s.estado);
  const tBase = titulo(s);
  const antes = s.viaje?.antes ?? 0;
  // Moto estimada: si el GPS no se actualiza (el cadete está en otra app o con
  // el celular guardado), avanza por la ruta a velocidad de moto desde el último
  // punto conocido, sin pasarse de la próxima parada. Con el GPS nuevo, se corrige.
  const edadGps = s.cadete ? (ahora - new Date(s.cadete.actualizado_at).getTime()) / 1000 : 0;
  const estimando = s.estado === 'en_camino' && !!s.cadete && !!ruta && ruta.geometria.length > 1 && edadGps > 25;
  let avance = 0;
  let motoEstimada: { lat: number; lng: number; rumbo: number | null } | null = null;
  // La estimación ya "llegó" a donde podía llegar: no sabemos más hasta que vuelva el GPS
  let sinDatos = false;
  if (estimando && ruta) {
    // Moto en ciudad (semáforos, esquinas): más lenta que el auto de OSRM
    const velocidad = ruta.segundos > 0 ? (ruta.metros / ruta.segundos) * 0.75 : 5; // m/s
    const tope = (ruta.tramos[0]?.metros ?? ruta.metros) * 0.85;
    const crudo = Math.max(0, edadGps - 15) * velocidad;
    avance = Math.min(tope, crudo);
    sinDatos = crudo >= tope;
    motoEstimada = puntoEnRuta(ruta.geometria, avance);
  }
  // Hace cuánto (y desde dónde) tenemos la ubicación real
  const gpsFresco = !!s.cadete && edadGps <= 60;
  const etaSeg =
    s.estado === 'en_camino' && ruta && calculadaAt
      ? estimando
        ? Math.max(120, ((ruta.metros - avance) / Math.max(1, ruta.metros)) * ruta.segundos + antes * SEGUNDOS_POR_ENTREGA)
        : Math.max(60, ruta.segundos + antes * SEGUNDOS_POR_ENTREGA - (ahora - calculadaAt) / 1000)
      : null;
  // Sin datos nuevos no inventamos minutos: se muestra "En breve" en vez de "~1 min" eterno
  const etaMin = sinDatos ? null : etaSeg != null ? aMinutos(etaSeg) : s.cadete ? s.cadete.minutos : null;
  // "Llegando" solo con ubicación REAL y reciente, cerca de verdad
  const llegandoDeVerdad = gpsFresco && !estimando && ((etaMin != null && etaMin <= 1) || (ruta != null && ruta.metros < 250));
  const salioHace = s.salio_at ? Math.max(1, Math.round((ahora - new Date(s.salio_at).getTime()) / 60000)) : null;
  const progreso = etaSeg != null && etaInicial ? Math.min(0.97, Math.max(0.04, 1 - etaSeg / etaInicial)) : null;
  const kmRuta = ruta ? Math.round((Math.max(0, ruta.metros - avance) / 1000) * 10) / 10 : s.cadete?.km_restantes ?? null;
  const textoAntes = antes > 0 ? `Antes entrega ${antes} pedido${antes === 1 ? '' : 's'}` : 'Sos la próxima entrega';
  const t =
    s.estado === 'en_camino'
      ? s.cadete
        ? {
            grande: llegandoDeVerdad ? `¡${s.cadete.nombre} está llegando!` : `${s.cadete.nombre} viene en camino`,
            chico: sinDatos
              ? `${textoAntes}${salioHace ? ` · salió hace ${salioHace} min` : ''}`
              : `${textoAntes}${kmRuta != null ? ` · a ${kmRuta.toString().replace('.', ',')} km` : ''}`,
          }
        : {
            grande: 'Tu pedido está en camino',
            chico: `Ya salió del local. Llega aproximadamente a las ${hora(s.estimado_at)}.`,
          }
      : tBase;

  async function copiar(texto: string, cual: string) {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado(cual);
      setTimeout(() => setCopiado(null), 1800);
    } catch {
      /* el navegador no permite copiar */
    }
  }

  async function pagar() {
    setPagando(true);
    setErrorPago(null);
    const r = await obtenerLinkPagoMP(codigo);
    if (r.ok) window.location.href = r.url;
    else {
      setErrorPago(r.mensaje);
      setPagando(false);
    }
  }

  const mostrarMapa = s.tipo_entrega === 'delivery' && s.destino && s.estado !== 'cancelado' && s.estado !== 'entregado';
  const enViaje = s.estado === 'en_camino' && !!s.viaje && s.viaje.orden != null;
  const marcadores: MarcadorMapa[] = [
    { id: 'local', lat: s.local.lat, lng: s.local.lng, tipo: 'local', etiqueta: s.local.nombre },
    // Paradas previas del cadete: solo un número, sin datos de otros clientes
    ...(enViaje ? s.viaje!.previas.map((p, i) => ({ id: `previa-${i}`, lat: p.lat, lng: p.lng, tipo: 'parada' as const, numero: i + 1 })) : []),
    ...(s.destino
      ? [
          enViaje
            ? { id: 'destino', lat: s.destino.lat, lng: s.destino.lng, tipo: 'parada' as const, numero: antes + 1, resaltar: true, etiqueta: 'Tu casa' }
            : { id: 'destino', lat: s.destino.lat, lng: s.destino.lng, tipo: 'destino' as const, etiqueta: 'Tu casa' },
        ]
      : []),
    ...(s.cadete
      ? [
          motoEstimada
            ? { id: 'moto', lat: motoEstimada.lat, lng: motoEstimada.lng, tipo: 'moto' as const, rumbo: motoEstimada.rumbo, etiqueta: s.cadete.nombre }
            : { id: 'moto', lat: s.cadete.lat, lng: s.cadete.lng, tipo: 'moto' as const, rumbo: rumboMoto, etiqueta: s.cadete.nombre },
        ]
      : []),
  ];
  // La línea arranca donde está (o se estima que está) la moto
  const geometriaVisible = ruta && avance > 0 ? recortarRuta(ruta.geometria, avance) : ruta?.geometria ?? [];
  const rutas = s.estado === 'en_camino' && ruta ? [{ id: 'ruta', puntos: geometriaVisible, punteada: ruta.aproximada }] : [];

  return (
    <div className="min-h-dvh pb-16">
      {/* ── Cabecera ─────────────────────────────────────────────────── */}
      <header className="relative isolate overflow-hidden bg-ink pb-24 text-white">
        <div className="absolute inset-0 -z-10 overflow-hidden" aria-hidden>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/carta/cat-burgers.jpg" alt="" fetchPriority="high" decoding="async" className="rb-kenburns h-full w-full object-cover opacity-25" />
          <div className="absolute inset-0 bg-gradient-to-b from-[#050403]/70 via-[#050403]/85 to-[#0d0b08]" />
        </div>
        <div className="rb-halo pointer-events-none absolute -right-24 -top-24 -z-10 h-80 w-80 rounded-full bg-[radial-gradient(circle,rgb(217_181_96/0.3)_0%,transparent_70%)]" aria-hidden />
        <div className="relative mx-auto max-w-xl px-5 pt-6">
          <div className="flex items-center justify-between">
            <Link href="/pedir" className="flex min-h-11 items-center gap-2.5">
              <CrownMark className="h-7 w-7" />
              <span className="rb-texto-oro text-[13px] font-bold tracking-[0.34em]">ROYALTY</span>
            </Link>
            <span className="rounded-full border border-gold/30 bg-black/40 px-3 py-1 text-xs font-semibold tracking-wide text-gold-light backdrop-blur-md">Pedido #{s.numero}</span>
          </div>

          <div className="mt-8" aria-live="polite">
            {s.estado === 'en_camino' && s.cadete && sinDatos ? (
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.3em] text-gold">Llega</p>
                <p className="rb-texto-oro mt-1 font-display text-[64px] leading-[0.95]">en breve</p>
              </div>
            ) : s.estado === 'en_camino' && s.cadete && etaMin != null ? (
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.3em] text-gold">Llega en</p>
                <p className="rb-texto-oro mt-1 font-display text-[88px] leading-[0.9] tabular-nums">
                  ~{etaMin}
                  <span className="ml-2 text-3xl text-white/70 [-webkit-text-fill-color:currentColor]">min</span>
                </p>
                {progreso != null && (
                  <div className="mt-5 h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-white/10 ring-1 ring-gold/15" role="progressbar" aria-valuenow={Math.round(progreso * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Avance del envío">
                    <div className="h-full rounded-full bg-gradient-to-r from-[#9a7a30] via-gold to-[#f3dc9c] shadow-[0_0_12px_rgb(217_181_96/0.7)] transition-[width] duration-1000 ease-out" style={{ width: `${progreso * 100}%` }} />
                  </div>
                )}
              </div>
            ) : s.estado === 'cancelado' ? (
              <span className="flex h-14 w-14 items-center justify-center rounded-full border border-white/15 bg-white/5">
                <XCircle className="h-7 w-7 text-white/60" />
              </span>
            ) : s.estado === 'entregado' ? (
              <Entregado />
            ) : null}
            <h1 className={`mt-3 font-display text-[36px] leading-[1.05] ${s.estado === 'cancelado' ? 'text-white/85' : 'text-[#f5ecd9]'}`}>{t.grande}</h1>
            <p className="mt-2 text-[15px] text-white/70">{t.chico}</p>
          </div>
        </div>
        <div className="pointer-events-none absolute inset-x-8 bottom-0 h-px bg-gradient-to-r from-transparent via-gold/50 to-transparent" aria-hidden />
      </header>

      <div className="relative mx-auto -mt-16 max-w-xl space-y-4 px-4">
        {/* ── Confirmación por WhatsApp ──────────────────────────────── */}
        {s.requiere_confirmacion && s.estado !== 'cancelado' && s.estado !== 'entregado' && (
          <ConfirmarWhatsapp s={s} codigo={codigo} onConfirmado={(at) => setS((x) => ({ ...x, confirmado_at: x.confirmado_at ?? at }))} />
        )}

        {/* ── Pasos ──────────────────────────────────────────────────── */}
        {s.estado !== 'cancelado' && (
          <section className="rounded-3xl border border-border bg-surface p-5 shadow-[var(--shadow-pop)]">
            <ol className="space-y-0">
              {ps.map((p, i) => {
                const hecho = i <= idxActual;
                const actual = i === idxActual;
                const Icon = p.icon;
                return (
                  <li key={p.key} className="relative flex gap-4 pb-5 last:pb-0">
                    {i < ps.length - 1 && (
                      <span className={`absolute left-[17px] top-9 h-[calc(100%-28px)] w-0.5 rounded-full ${i < idxActual ? 'bg-gradient-to-b from-gold to-gold/60' : 'bg-border'}`} aria-hidden />
                    )}
                    <span
                      className={`relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-all duration-500 ${
                        actual ? 'rb-oro ring-4 ring-gold/20' : hecho ? 'border border-gold/50 bg-gold/15 text-gold-light' : 'border border-border bg-surface-sunken text-text-muted'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </span>
                    <div className="flex flex-1 items-center justify-between pt-1.5">
                      <span className={`text-[15px] ${actual ? 'font-semibold text-text-primary' : hecho ? 'text-text-primary' : 'text-text-muted'}`}>
                        {p.label}
                        {actual && s.estado !== 'entregado' && <span className="ml-2 inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-gold align-middle" />}
                      </span>
                      <span className="text-xs tabular-nums text-text-muted">{hecho ? hora(p.at) : ''}</span>
                    </div>
                  </li>
                );
              })}
            </ol>
          </section>
        )}

        {/* ── Mapa en vivo ───────────────────────────────────────────── */}
        {mostrarMapa && (
          <section className="overflow-hidden rounded-3xl border border-border bg-surface p-2 shadow-[var(--shadow-card)]">
            <div className="overflow-hidden rounded-[20px] ring-1 ring-gold/40">
            <Mapa
              centro={s.destino ?? s.local}
              zoom={14}
              encuadrar
              marcadores={marcadores}
              rutas={rutas}
              seguir={s.cadete ? 'moto' : undefined}
              className={`${s.estado === 'en_camino' ? 'h-80' : 'h-72'} w-full`}
            />
            </div>
            <div className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs text-text-muted">
              {s.estado === 'en_camino' ? (
                s.cadete ? (
                  <>
                    <span className="flex items-center gap-1.5">
                      <span className="h-2 w-2 animate-pulse rounded-full bg-positive" aria-hidden />
                      {estimando ? 'En camino a tu casa' : `Ubicación ${hace(s.cadete.actualizado_at, ahora)}`}
                    </span>
                    {enViaje && <span className="font-medium text-text-secondary">{textoAntes}</span>}
                  </>
                ) : (
                  <span>Estamos esperando la ubicación del cadete. Apenas la comparta, lo vas a ver moverse acá.</span>
                )
              ) : (
                <span>Cuando el pedido salga vas a ver al cadete moverse en el mapa.</span>
              )}
            </div>
          </section>
        )}

        {/* ── Pago pendiente ─────────────────────────────────────────── */}
        {s.transferencia && s.estado !== 'cancelado' && (s.transferencia.alias || s.transferencia.cbu) && (
          <section className="rounded-3xl border border-gold/30 bg-gradient-to-br from-gold-bg to-surface p-5">
            <p className="font-display text-xl text-text-primary">Transferí {formatPesos(s.total)}</p>
            <p className="mt-1 text-sm text-text-secondary">Mandanos el comprobante por WhatsApp así confirmamos el pago.</p>
            <div className="mt-4 space-y-2">
              {[
                ['Alias', s.transferencia.alias],
                ['CBU/CVU', s.transferencia.cbu],
              ]
                .filter(([, v]) => v)
                .map(([k, v]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => copiar(v as string, k as string)}
                    className="flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border border-border bg-black/30 px-4 py-3 text-left transition-colors hover:border-gold/50"
                  >
                    <span className="min-w-0">
                      <span className="block text-[11px] font-semibold uppercase tracking-wider text-text-muted">{k}</span>
                      <span className="block truncate font-mono text-[15px] text-text-primary">{v}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-gold">
                      {copiado === k ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                      {copiado === k ? 'Copiado' : 'Copiar'}
                    </span>
                  </button>
                ))}
              {s.transferencia.titular && <p className="px-1 text-xs text-text-muted">Titular: {s.transferencia.titular}</p>}
            </div>
          </section>
        )}

        {s.medio_pago === 'mercadopago' && !s.pagado && s.estado !== 'cancelado' && (
          <section className="rounded-3xl border border-border bg-surface p-5 shadow-[var(--shadow-card)]">
            <p className="font-display text-xl text-text-primary">Falta el pago</p>
            <p className="mt-1 text-sm text-text-secondary">Si ya pagaste, puede tardar unos segundos en verse acá.</p>
            <button
              type="button"
              onClick={pagar}
              disabled={pagando}
              className="rb-oro mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-full text-[15px] font-bold disabled:opacity-50"
            >
              {pagando ? <Loader2 className="h-4 w-4 animate-spin" /> : <CreditCard className="h-4 w-4" />}
              Pagar con MercadoPago
            </button>
            {errorPago && <p className="mt-2 text-sm text-negative">{errorPago}</p>}
          </section>
        )}

        {/* ── Club Royalty ───────────────────────────────────────────── */}
        {s.club && <ClubSeguimiento s={s} />}

        {/* ── Resumen ────────────────────────────────────────────────── */}
        <section className="rounded-3xl border border-border bg-surface p-5 shadow-[var(--shadow-card)]">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-display text-xl text-text-primary">Tu pedido</h2>
            <span
              className={`rounded-full px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${
                s.pagado ? 'bg-positive-bg text-positive' : 'bg-surface-sunken text-text-secondary'
              }`}
            >
              {s.pagado ? 'Pagado' : s.medio_pago === 'efectivo' ? 'Pagás en efectivo' : s.medio_pago === 'transferencia' ? 'Transferencia' : 'MercadoPago'}
            </span>
          </div>
          <ul className="divide-y divide-border">
            {s.items.map((it, i) => (
              <li key={i} className="flex justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-[15px] text-text-primary">
                    <span className="font-semibold">{it.cantidad}×</span> {it.nombre}
                  </p>
                  {it.opciones.length > 0 && <p className="text-xs text-text-muted">{it.opciones.join(' · ')}</p>}
                  {it.nota && <p className="text-xs italic text-text-muted">“{it.nota}”</p>}
                </div>
                <span className={`shrink-0 text-[15px] tabular-nums ${it.es_premio ? 'font-semibold text-gold-dark' : 'text-text-primary'}`}>
                  {it.es_premio ? 'Regalo' : formatPesos(it.total)}
                </span>
              </li>
            ))}
          </ul>
          <div className="mt-2 space-y-1 border-t border-border pt-3 text-sm">
            {s.descuento > 0 && (
              <div className="flex justify-between text-positive">
                <span>Descuento{s.cupon ? ` (${s.cupon})` : ''}</span>
                <span className="tabular-nums">−{formatPesos(s.descuento)}</span>
              </div>
            )}
            {s.tipo_entrega === 'delivery' && (
              <div className="flex justify-between text-text-secondary">
                <span>Envío</span>
                <span className="tabular-nums">{s.envio === 0 ? 'Gratis' : formatPesos(s.envio)}</span>
              </div>
            )}
            <div className="flex items-baseline justify-between pt-1 text-lg font-semibold text-text-primary">
              <span>Total</span>
              <span className="font-display text-2xl font-normal tabular-nums text-gold-light">{formatPesos(s.total)}</span>
            </div>
            {s.medio_pago === 'efectivo' && s.paga_con && s.paga_con > s.total && (
              <p className="text-xs text-text-muted">
                Pagás con {formatPesos(s.paga_con)} · vuelto {formatPesos(s.paga_con - s.total)}
              </p>
            )}
          </div>
          {s.direccion && <p className="mt-3 rounded-2xl bg-surface-alt px-4 py-3 text-sm text-text-secondary">Entrega en {s.direccion}</p>}
        </section>

        <a
          href={linkWhatsApp(s.local.whatsapp, `Hola! Consulto por mi pedido #${s.numero}`)}
          target="_blank"
          rel="noreferrer"
          className="flex h-12 w-full items-center justify-center gap-2 rounded-full border border-gold/30 bg-surface text-[15px] font-semibold text-text-primary transition-colors hover:border-gold"
        >
          <MessageCircle className="h-4 w-4 text-positive" /> Escribinos por WhatsApp
        </a>

        {!activo && (
          <Link href="/pedir" className="rb-oro flex h-12 w-full items-center justify-center rounded-full text-[15px] font-bold">
            Hacer otro pedido
          </Link>
        )}
      </div>
    </div>
  );
}


// ─── Club Royalty en el seguimiento ──────────────────────────────────────
function ClubSeguimiento({ s }: { s: Seguimiento }) {
  const c = s.club!;
  const entregado = s.estado === 'entregado';
  let titulo: string;
  let sub: string;
  let nuevo: number | null = null;
  if (c.esPremio) {
    titulo = entregado ? '¡Disfrutá tu regalo! 👑' : 'Este pedido trae tu burger de regalo 🎁';
    sub = entregado ? 'Arrancás una tarjeta nueva: tu próximo pedido ya suma el primer sello.' : `Completaste los ${c.meta - 1} sellos. ¡Gracias por elegirnos!`;
  } else if (entregado) {
    nuevo = c.sellos;
    titulo = c.premioDisponible ? `¡Completaste la tarjeta! Tu próximo pedido trae burger doble de regalo` : `¡Sumaste tu sello ${c.sellos}!`;
    sub = c.premioDisponible ? 'Al pedir, la elegís en el checkout.' : `Te faltan ${c.meta - 1 - c.sellos} para tu burger doble de regalo.`;
  } else {
    const n = Math.min(c.sellos + Math.max(c.enCamino, 1), c.meta - 1);
    titulo = `Cuando te llegue, sumás tu sello ${n}`;
    sub = n >= c.meta - 1 ? '¡Y el próximo pedido trae burger doble de regalo!' : `Al ${c.meta}° pedido te regalamos una burger doble.`;
  }
  return <TarjetaSellos d={{ ...c, premioEnCurso: c.esPremio && !entregado }} titulo={titulo} subtitulo={sub} nuevo={nuevo} />;
}

// ─── Confirmación por WhatsApp ───────────────────────────────────────────

/** Mensaje armado con el detalle del pedido y el link de seguimiento. */
function mensajeConfirmacion(s: Seguimiento, codigo: string): string {
  const origen = typeof window !== 'undefined' ? window.location.origin : '';
  const lineas: string[] = [];
  lineas.push(`¡Hola ${s.local.nombre}! Soy ${s.cliente_nombre}. Confirmo mi pedido #${s.numero} 👑${s.es_prueba ? ' (PRUEBA)' : ''}`);
  lineas.push('');
  for (const it of s.items) {
    lineas.push(`${it.es_premio ? '🎁' : '•'} ${it.cantidad}× ${it.nombre}${it.opciones.length ? ` (${it.opciones.join(', ')})` : ''}`);
  }
  lineas.push('');
  lineas.push(s.tipo_entrega === 'delivery' ? `🛵 Envío a ${s.direccion ?? 'mi dirección'}` : `🏪 Lo retiro en el local`);
  lineas.push(`💰 Total: ${formatPesos(s.total)}`);
  if (s.medio_pago === 'efectivo') {
    lineas.push(`Pago en efectivo${s.paga_con ? ` (pago con ${formatPesos(s.paga_con)})` : ''}`);
  } else if (s.medio_pago === 'transferencia') {
    const d = s.transferencia_datos;
    const dest = [d.alias ? `alias ${d.alias}` : null, d.cbu ? `CBU ${d.cbu}` : null].filter(Boolean).join(' / ');
    lineas.push(`Te transfiero ${formatPesos(s.total)}${dest ? ` a ${dest}` : ''} y te mando el comprobante.`);
  } else if (s.medio_pago === 'mercadopago') {
    lineas.push(s.pagado ? 'Pagado con MercadoPago ✓' : 'Pago con MercadoPago');
  }
  lineas.push('');
  lineas.push(`Seguimiento: ${origen}/seguimiento/${codigo}`);
  return lineas.join('\n');
}

function ConfirmarWhatsapp({ s, codigo, onConfirmado }: { s: Seguimiento; codigo: string; onConfirmado: (at: string) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [recien, setRecien] = useState(false);
  const url = linkWhatsApp(normalizarTelefono(s.local.whatsapp), mensajeConfirmacion(s, codigo));

  // Recién pedido (?nuevo=1): llevar la vista a la tarjeta. Si ya había
  // tocado confirmar en este celular pero no quedó registrado, se reintenta.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      if (!s.confirmado_at && localStorage.getItem(`rb_conf_${codigo}`)) {
        void marcarConfirmacionWhatsapp(codigo).catch(() => undefined);
      }
    } catch {
      /* sin almacenamiento */
    }
    if (new URLSearchParams(window.location.search).get('nuevo') === '1' && !s.confirmado_at) {
      setRecien(true);
      setTimeout(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 300);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function confirmar() {
    // Se abre WhatsApp en el mismo gesto (si no, el navegador lo bloquea) y
    // el registro se manda sin esperar.
    const ahora = new Date().toISOString();
    try {
      localStorage.setItem(`rb_conf_${codigo}`, ahora);
    } catch {
      /* sin almacenamiento */
    }
    onConfirmado(ahora);
    void marcarConfirmacionWhatsapp(codigo).catch(() => undefined);
    window.location.href = url;
  }

  if (s.confirmado_at) {
    return (
      <p className="flex flex-wrap items-center justify-center gap-x-2 rounded-2xl bg-positive-bg px-4 py-2.5 text-center text-sm text-positive">
        <Check className="h-4 w-4" strokeWidth={3} /> Confirmaste por WhatsApp
        <a href={url} className="text-xs font-semibold underline underline-offset-2">
          ¿No se envió? Volver a abrir WhatsApp
        </a>
      </p>
    );
  }

  return (
    <section
      ref={ref}
      className={`relative overflow-hidden rounded-3xl border border-[#25d366]/45 bg-gradient-to-br from-[#0f2417] via-surface to-surface p-5 shadow-[var(--shadow-pop)] ${recien ? 'animate-fade-up' : ''}`}
    >
      <span aria-hidden className="pointer-events-none absolute -right-16 -top-16 h-44 w-44 rounded-full bg-[radial-gradient(circle,rgb(37_211_102/0.22)_0%,transparent_70%)]" />
      <p className="relative text-[11px] font-bold uppercase tracking-[0.24em] text-[#5fe39a]">
        Último paso{s.es_prueba ? ' · modo prueba' : ''}
      </p>
      <h2 className="relative mt-1 font-display text-[28px] leading-tight text-text-primary">Confirmá tu pedido por WhatsApp</h2>
      <p className="relative mt-1.5 text-sm text-text-secondary">
        Empezamos a prepararlo cuando nos llega tu OK. El mensaje ya va armado con tu pedido
        {s.medio_pago === 'transferencia' ? ', y por ahí nos mandás el comprobante' : ''} y tu link de seguimiento: solo tocá enviar.
      </p>
      <button
        type="button"
        onClick={confirmar}
        className="rb-respirar relative mt-4 flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#25d366] px-5 py-4 text-base font-extrabold text-[#062b14] transition-transform active:scale-[0.98]"
      >
        <MessageCircle className="h-5 w-5" /> Confirmar por WhatsApp
      </button>
    </section>
  );
}

// ─── Momento "entregado": estallido de coronas + Lord Aurelius ───────────

const CORONAS = Array.from({ length: 10 }, (_, i) => {
  const ang = (i / 10) * Math.PI * 2;
  const r = 70 + (i % 3) * 18;
  return { dx: `${Math.round(Math.cos(ang) * r)}px`, dy: `${Math.round(Math.sin(ang) * r - 10)}px`, rot: `${(i % 2 ? 1 : -1) * (20 + i * 9)}deg`, d: `${(i % 4) * 0.06}s` };
});

function Entregado() {
  return (
    <div className="relative flex items-center gap-4">
      <span className="relative flex h-16 w-16 items-center justify-center">
        {CORONAS.map((c, i) => (
          <span
            key={i}
            aria-hidden
            className="rb-corona -ml-2 -mt-2 text-gold"
            style={{ '--dx': c.dx, '--dy': c.dy, '--rot': c.rot, '--d': c.d } as React.CSSProperties}
          >
            <CrownMark className="h-4 w-4" />
          </span>
        ))}
        <span className="rb-oro relative flex h-16 w-16 items-center justify-center rounded-full animate-scale-in">
          <Check className="h-8 w-8" strokeWidth={3} />
        </span>
      </span>
      <span aria-hidden className="rb-lord pointer-events-none w-28">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/carta/lord-aurelius-moto.png" alt="" decoding="async" className="w-full" />
      </span>
    </div>
  );
}
