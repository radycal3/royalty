'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, Pause, Play, Plus, Share2, Trash2 } from 'lucide-react';
import { Badge, Button, Card, Field, Input, PageHeader, Skeleton, useToast } from '@/components/ui';
import { FilaToggle, InputPesos, SeccionTitulo, SelectorImagen, Textarea, Toggle } from '@/components/tienda/admin-ui';
import Mapa from '@/components/tienda/Mapa';
import { describirHorario, enPausa, estaAbierta, linkWhatsApp } from '@/lib/tienda/calculo';
import type { CampoCheckout, DiaSemana, Horarios, TiendaConfig } from '@/lib/tienda/tipos';
import { cambiarEstadoManual, guardarConfigTienda, obtenerConfigTienda, pausarPedidos } from './actions';
import { subirImagen } from '../catalogo/actions';
import { comprimirImagen } from '@/components/tienda/admin-ui';

const DIAS: { d: DiaSemana; l: string }[] = [
  { d: 1, l: 'Lun' },
  { d: 2, l: 'Mar' },
  { d: 3, l: 'Mié' },
  { d: 4, l: 'Jue' },
  { d: 5, l: 'Vie' },
  { d: 6, l: 'Sáb' },
  { d: 0, l: 'Dom' },
];

/** Editor de días + turnos (se usa para el horario general y los de cada entrega). */
function EditorHorario({ valor, onChange }: { valor: Horarios; onChange: (h: Horarios) => void }) {
  return (
    <div className="space-y-4">
      <div>
        <p className="mb-2 text-[13px] font-medium text-text-secondary">Días</p>
        <div className="flex flex-wrap gap-2">
          {DIAS.map(({ d, l }) => {
            const on = valor.dias.includes(d);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                onClick={() => onChange({ ...valor, dias: on ? valor.dias.filter((x) => x !== d) : [...valor.dias, d] })}
                className={`h-10 w-12 rounded-xl text-sm font-semibold transition-colors ${on ? 'bg-ink text-white' : 'border border-border text-text-secondary hover:border-border-strong'}`}
              >
                {l}
              </button>
            );
          })}
        </div>
      </div>
      <div>
        <p className="mb-2 text-[13px] font-medium text-text-secondary">Turnos</p>
        <div className="space-y-2">
          {valor.turnos.map((tr, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input type="time" value={tr.desde} aria-label="Desde" onChange={(e) => onChange({ ...valor, turnos: valor.turnos.map((x, j) => (j === i ? { ...x, desde: e.target.value } : x)) })} />
              <span className="text-sm text-text-muted">a</span>
              <Input type="time" value={tr.hasta} aria-label="Hasta" onChange={(e) => onChange({ ...valor, turnos: valor.turnos.map((x, j) => (j === i ? { ...x, hasta: e.target.value } : x)) })} />
              <button
                type="button"
                aria-label="Quitar turno"
                onClick={() => onChange({ ...valor, turnos: valor.turnos.filter((_, j) => j !== i) })}
                className="rounded-lg p-2 text-text-muted hover:bg-negative-bg hover:text-negative"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
        <Button variant="secondary" size="sm" className="mt-2" onClick={() => onChange({ ...valor, turnos: [...valor.turnos, { desde: '12:00', hasta: '15:00' }] })}>
          <Plus className="h-3.5 w-3.5" /> Agregar turno
        </Button>
      </div>
    </div>
  );
}

const campoNuevo = (n: number): CampoCheckout => ({ id: `campo_${Date.now().toString(36)}_${n}`, etiqueta: '', tipo: 'texto', obligatorio: false, solo_entregas: null });

export default function ConfiguracionTiendaPage() {
  const { show, Toast } = useToast();
  const [original, setOriginal] = useState<TiendaConfig | null>(null);
  const [c, setC] = useState<TiendaConfig | null>(null);
  const [mpCred, setMpCred] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [cambiandoEstado, setCambiandoEstado] = useState(false);
  const [ahora, setAhora] = useState(() => new Date());
  const [origen, setOrigen] = useState('');
  const [copiado, setCopiado] = useState(false);
  const [motivoPausa, setMotivoPausa] = useState('');
  const [pausando, setPausando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const r = await obtenerConfigTienda();
      setOriginal(r.config);
      setC(r.config);
      setMpCred(r.mpCredenciales);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo cargar la configuración');
    }
  }, []);

  useEffect(() => {
    cargar();
    setOrigen(window.location.origin);
    const t = setInterval(() => setAhora(new Date()), 30000);
    return () => clearInterval(t);
  }, [cargar]);

  const hayCambios = useMemo(() => !!c && !!original && JSON.stringify(c) !== JSON.stringify(original), [c, original]);

  useEffect(() => {
    if (!hayCambios) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [hayCambios]);

  const set = <K extends keyof TiendaConfig>(k: K, v: TiendaConfig[K]) => setC((prev) => (prev ? { ...prev, [k]: v } : prev));

  async function estado(nuevo: TiendaConfig['estado_manual']) {
    setCambiandoEstado(true);
    const r = await cambiarEstadoManual(nuevo);
    setCambiandoEstado(false);
    if (!r.ok) return show(r.mensaje, 'error');
    set('estado_manual', nuevo);
    setOriginal((o) => (o ? { ...o, estado_manual: nuevo } : o));
    show(nuevo === 'abierta' ? 'Tienda abierta' : nuevo === 'cerrada' ? 'Tienda cerrada' : 'Tienda en modo automático');
  }

  async function pausar(min: number | null) {
    setPausando(true);
    const r = await pausarPedidos(min, motivoPausa);
    setPausando(false);
    if (!r.ok) return show(r.mensaje, 'error');
    const motivo = r.hasta ? motivoPausa.trim() || null : null;
    setC((prev) => (prev ? { ...prev, pausa_hasta: r.hasta, pausa_motivo: motivo } : prev));
    setOriginal((o) => (o ? { ...o, pausa_hasta: r.hasta, pausa_motivo: motivo } : o));
    setMotivoPausa('');
    show(r.hasta ? `Pedidos pausados hasta las ${new Date(r.hasta).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}` : 'Pedidos reanudados');
  }

  async function subirSeo(f: File): Promise<string | null> {
    const fd = new FormData();
    fd.append('archivo', await comprimirImagen(f));
    fd.append('carpeta', 'seo');
    const r = await subirImagen(fd);
    if (!r.ok) {
      show(r.mensaje, 'error');
      return null;
    }
    return r.data ?? null;
  }

  async function guardar() {
    if (!c) return;
    setGuardando(true);
    const r = await guardarConfigTienda(c);
    setGuardando(false);
    if (!r.ok) return show(r.mensaje, 'error');
    show('Configuración guardada');
    await cargar();
  }

  const linkTienda = origen ? `${origen}/pedir` : '';

  if (!c) {
    return (
      <div className="space-y-6">
        <PageHeader eyebrow="Tienda online" title="Configuración de la tienda" />
        {error ? (
          <div className="rounded-2xl border border-negative/20 bg-negative-bg px-4 py-3 text-sm text-negative">{error}</div>
        ) : (
          <div className="space-y-4">
            <Skeleton className="h-40 rounded-2xl" />
            <Skeleton className="h-72 rounded-2xl" />
          </div>
        )}
      </div>
    );
  }

  const abierta = estaAbierta(c, ahora);
  const pausada = enPausa(c, ahora);
  const dentro = estaAbierta({ estado_manual: 'auto', horarios: c.horarios }, ahora);

  return (
    <div className="space-y-8 pb-32">
      <Toast />
      <PageHeader
        eyebrow="Tienda online"
        title="Configuración de la tienda"
        description="Horarios, envíos, pagos y lo que ve el cliente al entrar."
      />

      {/* ── Estado ─────────────────────────────────────────────── */}
      <div className="relative overflow-hidden rounded-2xl bg-ink p-6 text-white shadow-[var(--shadow-card-hover)]">
        <div className={`pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full blur-3xl ${abierta ? 'bg-positive/30' : 'bg-negative/25'}`} />
        <div className="relative flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-white/55">Estado ahora</p>
            <p className="mt-1 flex items-center gap-3 font-display text-4xl">
              <span className={`relative flex h-3.5 w-3.5`}>
                {abierta && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-positive opacity-60" />}
                <span className={`relative inline-flex h-3.5 w-3.5 rounded-full ${abierta ? 'bg-positive' : 'bg-negative'}`} />
              </span>
              {pausada ? 'En pausa' : abierta ? 'Abierta' : 'Cerrada'}
            </p>
            {pausada && (
              <p className="mt-1 text-sm text-gold-light">
                Hasta las {new Date(c.pausa_hasta!).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}
                {c.pausa_motivo ? ` · ${c.pausa_motivo}` : ''}
              </p>
            )}
            <p className="mt-1 text-sm text-white/60">
              {c.estado_manual === 'auto'
                ? `Automático · ${describirHorario(c.horarios)}`
                : c.estado_manual === 'abierta'
                  ? `Abierta a mano${dentro ? '' : ' (fuera del horario)'}`
                  : `Cerrada a mano${dentro ? ' (en horario de atención)' : ''}`}
            </p>
            {!abierta && c.aceptar_fuera_horario && <p className="mt-1 text-xs text-gold">Acepta pedidos fuera de horario</p>}
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Estado de la tienda">
            {([
              { k: 'abierta', l: 'Abrir ahora' },
              { k: 'cerrada', l: 'Cerrar ahora' },
              { k: 'auto', l: 'Automático' },
            ] as const).map((o) => (
              <button
                key={o.k}
                onClick={() => estado(o.k)}
                disabled={cambiandoEstado || c.estado_manual === o.k}
                aria-pressed={c.estado_manual === o.k}
                className={`rounded-xl px-4 py-2.5 text-sm font-semibold transition-all disabled:cursor-default ${
                  c.estado_manual === o.k ? 'bg-gradient-to-b from-[#d9b560] to-[#b8903b] text-ink' : 'bg-white/[0.06] text-white ring-1 ring-white/10 hover:bg-white/10'
                }`}
              >
                {c.estado_manual === o.k && <Check className="mr-1 inline h-3.5 w-3.5" />}
                {o.l}
              </button>
            ))}
          </div>
        </div>
        <div className="relative mt-5 flex flex-wrap items-center gap-2 border-t border-white/10 pt-4">
          {pausada ? (
            <button
              onClick={() => pausar(null)}
              disabled={pausando}
              className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-b from-[#d9b560] to-[#b8903b] px-4 py-2 text-sm font-semibold text-ink disabled:opacity-50"
            >
              <Play className="h-4 w-4" /> Reanudar pedidos
            </button>
          ) : (
            <>
              <span className="mr-1 flex items-center gap-1.5 text-sm text-white/60">
                <Pause className="h-4 w-4" /> ¿Cocina explotada? Pausá pedidos:
              </span>
              {[15, 30, 60].map((m) => (
                <button
                  key={m}
                  onClick={() => pausar(m)}
                  disabled={pausando}
                  className="rounded-xl bg-white/[0.06] px-3 py-2 text-sm font-semibold text-white ring-1 ring-white/10 hover:bg-white/10 disabled:opacity-50"
                >
                  {m} min
                </button>
              ))}
              <input
                value={motivoPausa}
                onChange={(e) => setMotivoPausa(e.target.value.slice(0, 120))}
                placeholder="Motivo (opcional, lo ve el cliente)"
                aria-label="Motivo de la pausa"
                className="min-w-[200px] flex-1 rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2 text-sm text-white placeholder:text-white/35 focus:border-gold focus:outline-none"
              />
            </>
          )}
        </div>
      </div>

      {/* ── Link de la tienda ─────────────────────────────────── */}
      <Card>
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
          {linkTienda && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`https://api.qrserver.com/v1/create-qr-code/?size=300x300&margin=8&data=${encodeURIComponent(linkTienda)}`}
              alt="Código QR de la tienda"
              className="h-32 w-32 shrink-0 rounded-xl border border-border bg-white p-1"
            />
          )}
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-gold-dark">Link de tu tienda</p>
            <p className="mt-1 break-all font-mono text-sm text-text-primary">{linkTienda || '…'}</p>
            <p className="mt-1 text-xs text-text-muted">Ponelo en la bio de Instagram, en el estado de WhatsApp o imprimí el QR para el mostrador y los flyers.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant="secondary"
                size="sm"
                onClick={async () => {
                  await navigator.clipboard.writeText(linkTienda);
                  setCopiado(true);
                  setTimeout(() => setCopiado(false), 1800);
                }}
              >
                {copiado ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />} {copiado ? 'Copiado' : 'Copiar'}
              </Button>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(`¡Pedí Royalty Burgers acá! 👑 ${linkTienda}`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-surface-alt"
              >
                <Share2 className="h-3.5 w-3.5" /> Compartir por WhatsApp
              </a>
              <a
                href={`https://api.qrserver.com/v1/create-qr-code/?size=1000x1000&margin=20&format=png&data=${encodeURIComponent(linkTienda)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-1.5 text-xs font-medium text-text-primary hover:bg-surface-alt"
              >
                QR para imprimir
              </a>
              <a href="/pedir" target="_blank" className="inline-flex items-center gap-2 rounded-xl px-3 py-1.5 text-xs font-medium text-brand hover:bg-gold-bg">
                <ExternalLink className="h-3.5 w-3.5" /> Abrir tienda
              </a>
            </div>
          </div>
        </div>
      </Card>

      <div className="grid gap-8 lg:grid-cols-2">
        {/* ── Horarios ───────────────────────────────────────── */}
        <section>
          <SeccionTitulo>Horarios de atención</SeccionTitulo>
          <Card className="space-y-5">
            <EditorHorario valor={c.horarios} onChange={(h) => set('horarios', h)} />
            <p className="text-xs text-text-muted">
              Si cerrás después de medianoche (ej. 20:00 a 01:30), la madrugada cuenta para el día anterior. Ahora: {describirHorario(c.horarios)}.
            </p>
            {(['delivery', 'retiro'] as const).map((tipo) => {
              const clave = tipo === 'delivery' ? 'horarios_delivery' : 'horarios_retiro';
              const h = c[clave];
              return (
                <div key={tipo} className="rounded-xl border border-border p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-medium text-text-primary">Horario distinto para {tipo === 'delivery' ? 'delivery' : 'retiro'}</p>
                      <p className="text-xs text-text-muted">{h ? describirHorario(h) : 'Usa el horario general.'}</p>
                    </div>
                    <Toggle
                      checked={!!h}
                      onChange={(v) => set(clave, v ? { dias: [...c.horarios.dias], turnos: c.horarios.turnos.map((x) => ({ ...x })) } : null)}
                      label={`Horario propio para ${tipo}`}
                    />
                  </div>
                  {h && (
                    <div className="mt-4">
                      <EditorHorario valor={h} onChange={(nh) => set(clave, nh)} />
                    </div>
                  )}
                </div>
              );
            })}
            <div className="divide-y divide-border/60 border-t border-border/60">
              <FilaToggle
                titulo="Aceptar pedidos fuera de horario"
                descripcion="El cliente puede dejar el pedido y lo preparás cuando abran."
                checked={c.aceptar_fuera_horario}
                onChange={(v) => set('aceptar_fuera_horario', v)}
              />
            </div>
            <Field label="Mensaje cuando está cerrada">
              <Textarea rows={2} value={c.mensaje_cerrado} onChange={(e) => set('mensaje_cerrado', e.target.value)} maxLength={300} />
            </Field>
          </Card>
        </section>

        {/* ── Pedidos y entrega ──────────────────────────────── */}
        <section>
          <SeccionTitulo>Pedidos y entrega</SeccionTitulo>
          <Card className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Pedido mínimo" hint="0 = sin mínimo">
                <InputPesos value={c.minimo_compra || null} onChange={(v) => set('minimo_compra', v ?? 0)} placeholder="Sin mínimo" ariaLabel="Pedido mínimo" />
              </Field>
              <Field label="Demora estimada (min)" hint="Se le muestra al cliente">
                <Input type="number" min={5} max={240} value={c.demora_min} onChange={(e) => set('demora_min', Number(e.target.value) || 0)} />
              </Field>
              <Field label="Avisar «Quedan N» desde" hint="Solo productos con stock controlado">
                <Input type="number" min={0} max={1000} value={c.mostrar_stock_desde} onChange={(e) => set('mostrar_stock_desde', Number(e.target.value) || 0)} />
              </Field>
            </div>
            <div className="divide-y divide-border/60 border-t border-border/60">
              <FilaToggle titulo="Delivery" descripcion="Envío a domicilio según las zonas de envío." checked={c.delivery_habilitado} onChange={(v) => set('delivery_habilitado', v)} />
              <FilaToggle titulo="Retiro en el local" checked={c.retiro_habilitado} onChange={(v) => set('retiro_habilitado', v)} />
            </div>
          </Card>

          <div className="mt-8">
            <SeccionTitulo>Medios de pago</SeccionTitulo>
          </div>
          <Card className="space-y-1">
            <FilaToggle titulo="Efectivo" descripcion="El cliente puede indicar con cuánto paga para llevar el vuelto." checked={c.pago_efectivo} onChange={(v) => set('pago_efectivo', v)} />
            <div className="border-t border-border/60">
              <FilaToggle
                titulo="Transferencia"
                descripcion="Al confirmar, el cliente ve estos datos para transferir."
                checked={c.pago_transferencia}
                onChange={(v) => set('pago_transferencia', v)}
              />
              {c.pago_transferencia && (
                <div className="grid gap-3 pb-4 sm:grid-cols-2">
                  <Field label="Alias">
                    <Input value={c.transferencia_alias || ''} onChange={(e) => set('transferencia_alias', e.target.value)} maxLength={60} placeholder="royalty.burgers" />
                  </Field>
                  <Field label="CBU / CVU">
                    <Input value={c.transferencia_cbu || ''} onChange={(e) => set('transferencia_cbu', e.target.value.replace(/\D/g, ''))} inputMode="numeric" maxLength={22} />
                  </Field>
                  <div className="sm:col-span-2">
                    <Field label="Titular">
                      <Input value={c.transferencia_titular || ''} onChange={(e) => set('transferencia_titular', e.target.value)} maxLength={80} />
                    </Field>
                  </div>
                </div>
              )}
            </div>
            <div className="border-t border-border/60">
              <FilaToggle
                titulo="MercadoPago"
                descripcion={
                  <>
                    El cliente paga con tarjeta o dinero en cuenta y el pedido queda marcado como pagado solo.{' '}
                    {mpCred ? (
                      <Badge color="green">Credenciales cargadas en el servidor</Badge>
                    ) : (
                      <Badge color="yellow">Faltan credenciales en el servidor</Badge>
                    )}
                  </>
                }
                checked={c.pago_mercadopago}
                onChange={(v) => set('pago_mercadopago', v)}
              />
              {!mpCred && (
                <p className="mb-3 rounded-xl bg-surface-alt px-3 py-2.5 text-xs leading-relaxed text-text-secondary">
                  Para activarlo: en MercadoPago → <em>Tu negocio → Configuración → Credenciales</em> copiá el <strong>Access Token de producción</strong> y cargalo en Vercel
                  (Project → Settings → Environment Variables) como <code className="rounded bg-surface px-1">MP_ACCESS_TOKEN</code>. Después volvé a publicar la app. Mientras no esté, la opción no se muestra en la tienda aunque la actives acá.
                </p>
              )}
            </div>
          </Card>
        </section>

        {/* ── Confirmación ──────────────────────────────────── */}
        <section>
          <SeccionTitulo>Confirmación del pedido</SeccionTitulo>
          <Card>
            <FilaToggle
              titulo="Pedir confirmación por WhatsApp"
              descripcion="Después de pedir, el cliente ve un botón para mandarte el pedido por WhatsApp (con su link de seguimiento y, si transfiere, el alias). En el centro de pedidos ves quién ya confirmó."
              checked={c.requiere_confirmacion}
              onChange={(v) => set('requiere_confirmacion', v)}
            />
          </Card>
        </section>

        {/* ── Anuncio ───────────────────────────────────────── */}
        <section>
          <SeccionTitulo>Anuncio en la tienda</SeccionTitulo>
          <Card className="space-y-4">
            <FilaToggle
              titulo="Mostrar anuncio"
              descripcion="Un cartel arriba de la tienda: promos, cambios de horario, novedades."
              checked={c.anuncio_activo}
              onChange={(v) => set('anuncio_activo', v)}
            />
            <Field label="Título">
              <Input value={c.anuncio_titulo || ''} onChange={(e) => set('anuncio_titulo', e.target.value)} maxLength={80} placeholder="¡2x1 en ROYAL este domingo!" />
            </Field>
            <Field label="Texto">
              <Textarea rows={3} value={c.anuncio_texto || ''} onChange={(e) => set('anuncio_texto', e.target.value)} maxLength={400} />
            </Field>
            {c.anuncio_activo && (c.anuncio_titulo || c.anuncio_texto) && (
              <div className="rounded-xl bg-ink px-4 py-3 text-white">
                <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-gold">Vista previa</p>
                {c.anuncio_titulo && <p className="mt-1 font-semibold">{c.anuncio_titulo}</p>}
                {c.anuncio_texto && <p className="mt-0.5 text-sm text-white/70">{c.anuncio_texto}</p>}
              </div>
            )}
          </Card>
        </section>

        {/* ── Campos personalizados ─────────────────────────── */}
        <section>
          <SeccionTitulo>Datos extra en el checkout</SeccionTitulo>
          <Card className="space-y-3">
            <p className="text-xs text-text-muted">Preguntas que el cliente completa al pedir (ej. «¿Querés cubiertos?», «Piso y depto», «¿Cómo nos conociste?»). Aparecen en el pedido.</p>
            {(c.campos_checkout || []).map((campo, i) => {
              const setCampo = (cambio: Partial<CampoCheckout>) =>
                set('campos_checkout', c.campos_checkout.map((x, j) => (j === i ? { ...x, ...cambio } : x)));
              return (
                <div key={campo.id} className="space-y-2 rounded-xl border border-border bg-surface-alt/60 p-3">
                  <div className="flex items-center gap-2">
                    <Input value={campo.etiqueta} onChange={(e) => setCampo({ etiqueta: e.target.value })} placeholder="Pregunta" aria-label="Pregunta" maxLength={60} />
                    <select
                      value={campo.tipo}
                      onChange={(e) => setCampo({ tipo: e.target.value as CampoCheckout['tipo'], opciones: e.target.value === 'opciones' ? campo.opciones || ['Sí', 'No'] : undefined })}
                      aria-label="Tipo de respuesta"
                      className="rounded-xl border border-border bg-surface px-2 py-2.5 text-sm"
                    >
                      <option value="texto">Texto</option>
                      <option value="numero">Número</option>
                      <option value="opciones">Opciones</option>
                    </select>
                    <button
                      type="button"
                      aria-label="Quitar campo"
                      onClick={() => set('campos_checkout', c.campos_checkout.filter((_, j) => j !== i))}
                      className="rounded-lg p-2 text-text-muted hover:bg-negative-bg hover:text-negative"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                  {campo.tipo === 'opciones' && (
                    <Input
                      value={(campo.opciones || []).join(', ')}
                      onChange={(e) => setCampo({ opciones: e.target.value.split(',').map((x) => x.trimStart()) })}
                      placeholder="Opciones separadas por coma"
                      aria-label="Opciones"
                    />
                  )}
                  <div className="flex flex-wrap items-center gap-4 text-xs text-text-secondary">
                    <label className="flex items-center gap-2">
                      <Toggle size="sm" checked={campo.obligatorio} onChange={(v) => setCampo({ obligatorio: v })} label="Obligatorio" /> Obligatorio
                    </label>
                    <label className="flex items-center gap-2">
                      Mostrar en
                      <select
                        value={campo.solo_entregas?.[0] ?? 'todos'}
                        onChange={(e) => setCampo({ solo_entregas: e.target.value === 'todos' ? null : [e.target.value as 'delivery' | 'retiro'] })}
                        className="rounded-lg border border-border bg-surface px-2 py-1"
                      >
                        <option value="todos">Delivery y retiro</option>
                        <option value="delivery">Solo delivery</option>
                        <option value="retiro">Solo retiro</option>
                      </select>
                    </label>
                  </div>
                </div>
              );
            })}
            <Button variant="secondary" size="sm" onClick={() => set('campos_checkout', [...(c.campos_checkout || []), campoNuevo((c.campos_checkout || []).length)])}>
              <Plus className="h-3.5 w-3.5" /> Agregar pregunta
            </Button>
          </Card>
        </section>

        {/* ── SEO ───────────────────────────────────────────── */}
        <section>
          <SeccionTitulo>Google y redes</SeccionTitulo>
          <Card className="space-y-4">
            <p className="text-xs text-text-muted">Cómo se ve tu link cuando lo compartís por WhatsApp o Instagram, y en Google.</p>
            <Field label="Título" hint="Hasta 70 caracteres">
              <Input value={c.seo_titulo || ''} onChange={(e) => set('seo_titulo', e.target.value)} maxLength={70} placeholder="Pedí online · Royalty Burgers" />
            </Field>
            <Field label="Descripción" hint="Hasta 200 caracteres">
              <Textarea rows={2} value={c.seo_descripcion || ''} onChange={(e) => set('seo_descripcion', e.target.value)} maxLength={200} placeholder="Smash burgers premium en Rosario. Delivery y retiro." />
            </Field>
            <Field label="Imagen al compartir" hint="Ideal 1200×630. Si no cargás, se usa el logo.">
              <SelectorImagen url={c.og_imagen} onChange={(u) => set('og_imagen', u)} subir={subirSeo} aspecto="aspect-[1200/630]" />
            </Field>
            <div className="overflow-hidden rounded-xl border border-border">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={c.og_imagen || '/carta/logo.png'} alt="" className="aspect-[1200/630] w-full bg-surface-sunken object-cover" />
              <div className="bg-surface-alt px-3 py-2">
                <p className="truncate text-sm font-semibold text-text-primary">{c.seo_titulo || 'Pedí online · Royalty Burgers'}</p>
                <p className="line-clamp-2 text-xs text-text-muted">{c.seo_descripcion || 'Hacé tu pedido de Royalty Burgers: smash burgers premium en Rosario. Delivery y retiro.'}</p>
              </div>
            </div>
          </Card>
        </section>

        {/* ── Datos del local ───────────────────────────────── */}
        <section>
          <SeccionTitulo>Datos del local</SeccionTitulo>
          <Card className="space-y-4">
            <Field label="Nombre">
              <Input value={c.nombre} onChange={(e) => set('nombre', e.target.value)} maxLength={60} />
            </Field>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="WhatsApp del local" hint="Con 549 + característica, sin espacios">
                <Input value={c.whatsapp} onChange={(e) => set('whatsapp', e.target.value.replace(/\D/g, ''))} inputMode="numeric" maxLength={15} />
              </Field>
              <Field label="Instagram">
                <Input value={c.instagram || ''} onChange={(e) => set('instagram', e.target.value)} placeholder="https://instagram.com/…" maxLength={200} />
              </Field>
            </div>
            {c.whatsapp && (
              <a href={linkWhatsApp(c.whatsapp, 'Prueba desde el panel de Royalty')} target="_blank" rel="noopener noreferrer" className="inline-block text-xs font-medium text-brand hover:underline">
                Probar el WhatsApp →
              </a>
            )}
            <Field label="Dirección">
              <Input value={c.direccion} onChange={(e) => set('direccion', e.target.value)} maxLength={200} />
            </Field>
            <div>
              <p className="mb-1.5 text-[13px] font-medium text-text-secondary">Ubicación exacta del local</p>
              <Mapa
                centro={{ lat: c.lat, lng: c.lng }}
                zoom={15}
                className="h-60 w-full"
                pin={{ lat: c.lat, lng: c.lng }}
                onPinChange={(p) => setC((prev) => (prev ? { ...prev, lat: p.lat, lng: p.lng } : prev))}
              />
              <p className="mt-1.5 text-xs text-text-muted">Arrastrá el pin. Desde acá se miden las zonas de envío.</p>
            </div>
            <Field label="Facebook Pixel (ID)" hint="Opcional. Solo el número, para medir ventas de tus anuncios.">
              <Input value={c.facebook_pixel || ''} onChange={(e) => set('facebook_pixel', e.target.value.replace(/\D/g, ''))} inputMode="numeric" maxLength={20} />
            </Field>
          </Card>
        </section>
      </div>

      {/* ── Barra de guardado ─────────────────────────────────── */}
      <div
        className={`fixed inset-x-0 bottom-0 z-30 transition-transform duration-300 lg:left-64 ${hayCambios ? 'translate-y-0' : 'translate-y-full'}`}
        aria-hidden={!hayCambios}
      >
        <div className="mx-4 mb-4 flex max-w-3xl items-center justify-between gap-3 rounded-2xl bg-ink px-5 py-3 text-white shadow-[var(--shadow-pop)] ring-1 ring-white/10 sm:mx-auto">
          <p className="text-sm text-white/75">Tenés cambios sin guardar</p>
          <div className="flex gap-2">
            <button onClick={() => setC(original)} className="rounded-xl px-3 py-2 text-sm text-white/70 hover:bg-white/10 hover:text-white">
              Descartar
            </button>
            <Button variant="gold" onClick={guardar} loading={guardando}>
              Guardar
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
