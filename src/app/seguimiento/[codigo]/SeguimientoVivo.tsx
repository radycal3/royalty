'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { Bike, Check, ChefHat, Copy, CreditCard, Loader2, MessageCircle, PackageCheck, Receipt, Store, XCircle } from 'lucide-react';
import { CrownMark } from '@/components/layout/Brand';
import { formatPesos, linkWhatsApp } from '@/lib/tienda/calculo';
import { obtenerSeguimiento, type Seguimiento } from './actions';
import { obtenerLinkPagoMP } from '@/app/pedir/actions';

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

export default function SeguimientoVivo({ codigo, inicial }: { codigo: string; inicial: Seguimiento }) {
  const [s, setS] = useState(inicial);
  const [copiado, setCopiado] = useState<string | null>(null);
  const [pagando, setPagando] = useState(false);
  const [errorPago, setErrorPago] = useState<string | null>(null);
  const activo = s.estado !== 'entregado' && s.estado !== 'cancelado';
  const enCurso = useRef(false);

  // Polling cada 5 s mientras el pedido está activo y la pestaña visible
  useEffect(() => {
    if (!activo) return;
    let t: ReturnType<typeof setInterval> | null = null;
    const tick = async () => {
      if (enCurso.current || document.hidden) return;
      enCurso.current = true;
      try {
        const n = await obtenerSeguimiento(codigo);
        if (n) setS(n);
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
  const t = titulo(s);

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
  const marcadores = [
    { id: 'local', lat: s.local.lat, lng: s.local.lng, tipo: 'local' as const, etiqueta: s.local.nombre },
    ...(s.destino ? [{ id: 'destino', lat: s.destino.lat, lng: s.destino.lng, tipo: 'destino' as const, etiqueta: 'Tu casa' }] : []),
    ...(s.cadete ? [{ id: 'cadete', lat: s.cadete.lat, lng: s.cadete.lng, tipo: 'cadete' as const, etiqueta: s.cadete.nombre }] : []),
  ];

  return (
    <div className="min-h-dvh bg-surface-alt pb-16">
      {/* ── Cabecera ─────────────────────────────────────────────────── */}
      <header className="relative overflow-hidden bg-ink pb-24 text-white">
        <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-gold/20 blur-3xl" />
        <div className="relative mx-auto max-w-xl px-5 pt-6">
          <div className="flex items-center justify-between">
            <Link href="/pedir" className="flex items-center gap-2.5">
              <CrownMark className="h-7 w-7" />
              <span className="text-[13px] font-bold tracking-[0.3em]">ROYALTY</span>
            </Link>
            <span className="rounded-full bg-white/10 px-3 py-1 text-xs font-semibold text-white/80">Pedido #{s.numero}</span>
          </div>

          <div className="mt-8" aria-live="polite">
            {s.estado === 'en_camino' && s.cadete ? (
              <p className="font-display text-6xl leading-none text-gold-light">
                {s.cadete.minutos}
                <span className="ml-2 text-2xl text-white/70">min</span>
              </p>
            ) : s.estado === 'cancelado' ? (
              <XCircle className="h-12 w-12 text-negative-bg" />
            ) : s.estado === 'entregado' ? (
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-gold text-ink">
                <Check className="h-7 w-7" strokeWidth={3} />
              </span>
            ) : null}
            <h1 className="mt-3 font-display text-[34px] leading-[1.05]">{t.grande}</h1>
            <p className="mt-2 text-[15px] text-white/70">{t.chico}</p>
          </div>
        </div>
      </header>

      <div className="relative mx-auto -mt-16 max-w-xl space-y-4 px-4">
        {/* ── Pasos ──────────────────────────────────────────────────── */}
        {s.estado !== 'cancelado' && (
          <section className="rounded-3xl bg-surface p-5 shadow-[var(--shadow-pop)]">
            <ol className="space-y-0">
              {ps.map((p, i) => {
                const hecho = i <= idxActual;
                const actual = i === idxActual;
                const Icon = p.icon;
                return (
                  <li key={p.key} className="relative flex gap-4 pb-5 last:pb-0">
                    {i < ps.length - 1 && (
                      <span className={`absolute left-[17px] top-9 h-[calc(100%-28px)] w-0.5 rounded-full ${i < idxActual ? 'bg-gold' : 'bg-border'}`} aria-hidden />
                    )}
                    <span
                      className={`relative z-10 flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-all duration-500 ${
                        actual ? 'bg-ink text-gold-light ring-4 ring-gold/25' : hecho ? 'bg-gold text-ink' : 'bg-surface-sunken text-text-muted'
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
          <section className="overflow-hidden rounded-3xl bg-surface p-2 shadow-[var(--shadow-card)]">
            <Mapa centro={s.destino ?? s.local} zoom={14} encuadrar marcadores={marcadores} className="h-72 w-full" />
            <p className="px-3 py-2.5 text-xs text-text-muted">
              {s.estado === 'en_camino'
                ? s.cadete
                  ? `Ubicación actualizada a las ${hora(s.cadete.actualizado_at)}`
                  : 'Estamos esperando la ubicación del cadete.'
                : `Cuando el pedido salga vas a ver al cadete moverse en el mapa.`}
            </p>
          </section>
        )}

        {/* ── Pago pendiente ─────────────────────────────────────────── */}
        {s.transferencia && (s.transferencia.alias || s.transferencia.cbu) && (
          <section className="rounded-3xl border border-gold/30 bg-gold-bg p-5">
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
                    className="flex w-full items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-3 text-left"
                  >
                    <span className="min-w-0">
                      <span className="block text-[11px] font-semibold uppercase tracking-wider text-text-muted">{k}</span>
                      <span className="block truncate font-mono text-[15px] text-text-primary">{v}</span>
                    </span>
                    <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-gold-dark">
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
          <section className="rounded-3xl bg-surface p-5 shadow-[var(--shadow-card)]">
            <p className="font-display text-xl text-text-primary">Falta el pago</p>
            <p className="mt-1 text-sm text-text-secondary">Si ya pagaste, puede tardar unos segundos en verse acá.</p>
            <button
              type="button"
              onClick={pagar}
              disabled={pagando}
              className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-full bg-ink text-[15px] font-semibold text-white disabled:opacity-50"
            >
              {pagando ? <Loader2 className="h-4 w-4 animate-spin" /> : <CreditCard className="h-4 w-4 text-gold-light" />}
              Pagar con MercadoPago
            </button>
            {errorPago && <p className="mt-2 text-sm text-negative">{errorPago}</p>}
          </section>
        )}

        {/* ── Resumen ────────────────────────────────────────────────── */}
        <section className="rounded-3xl bg-surface p-5 shadow-[var(--shadow-card)]">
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
                <span className="shrink-0 text-[15px] tabular-nums text-text-primary">{formatPesos(it.total)}</span>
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
            <div className="flex justify-between pt-1 text-lg font-semibold text-text-primary">
              <span>Total</span>
              <span className="tabular-nums">{formatPesos(s.total)}</span>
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
          className="flex h-12 w-full items-center justify-center gap-2 rounded-full border border-border bg-surface text-[15px] font-semibold text-text-primary transition-colors hover:border-gold"
        >
          <MessageCircle className="h-4 w-4 text-positive" /> Escribinos por WhatsApp
        </a>

        {!activo && (
          <Link href="/pedir" className="flex h-12 w-full items-center justify-center rounded-full bg-ink text-[15px] font-semibold text-white">
            Hacer otro pedido
          </Link>
        )}
      </div>
    </div>
  );
}
