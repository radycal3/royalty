'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Bike,
  Calculator,
  ChevronRight,
  Coins,
  HandCoins,
  History,
  Lock,
  Printer,
  Receipt,
  Trash2,
  Unlock,
  Wallet,
} from 'lucide-react';
import { Badge, Button, Card, EmptyState, Modal, PageHeader, Skeleton, StatCard, useToast } from '@/components/ui';
import { formatPesos } from '@/lib/tienda/calculo';
import { MEDIO_LABEL, TIPO_LABEL, type MedioCaja, type TipoMovimiento } from '@/lib/tienda/caja';
import {
  abrirCaja,
  anularMovimiento,
  cerrarCaja,
  cobrarPedido,
  obtenerCaja,
  obtenerHistorialCajas,
  registrarMovimiento,
  type EstadoCaja,
  type TurnoVista,
} from './actions';

// ─── Helpers ─────────────────────────────────────────────────────────────

const TZ = 'America/Argentina/Buenos_Aires';
const hora = (iso: string) => new Intl.DateTimeFormat('es-AR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
const fechaHora = (iso: string) =>
  new Intl.DateTimeFormat('es-AR', { timeZone: TZ, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(iso));
const soloDigitos = (s: string) => s.replace(/\D/g, '').slice(0, 10);
const conMiles = (d: string) => (d ? Number(d).toLocaleString('es-AR') : '');

const DENOMINACIONES = [20000, 10000, 2000, 1000, 500, 200, 100];

const MOTIVOS: Record<'ingreso' | 'egreso' | 'retiro' | 'propina', string[]> = {
  retiro: ['Retiro del dueño', 'Depósito en banco', 'Pago a cadetes', 'Otro'],
  ingreso: ['Cambio inicial extra', 'Aporte del dueño', 'Venta fuera del sistema', 'Otro'],
  egreso: ['Compra de insumos', 'Gas / hielo', 'Packaging', 'Pago a proveedor', 'Otro'],
  propina: ['Propina para el equipo', 'Otro'],
};

const TIPOS_MANUALES: { key: 'retiro' | 'ingreso' | 'egreso' | 'propina'; label: string; desc: string; signo: '+' | '−' }[] = [
  { key: 'retiro', label: 'Retiro', desc: 'Sale plata del cajón', signo: '−' },
  { key: 'ingreso', label: 'Ingreso', desc: 'Entra plata al cajón', signo: '+' },
  { key: 'egreso', label: 'Gasto', desc: 'Pagaste algo con la caja', signo: '−' },
  { key: 'propina', label: 'Propina', desc: 'Para el equipo, aparte de lo vendido', signo: '+' },
];

function InputPesos({ value, onChange, autoFocus, id, placeholder = '0' }: { value: string; onChange: (v: string) => void; autoFocus?: boolean; id?: string; placeholder?: string }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-text-muted">$</span>
      <input
        id={id}
        autoFocus={autoFocus}
        inputMode="numeric"
        value={conMiles(value)}
        onChange={(e) => onChange(soloDigitos(e.target.value))}
        placeholder={placeholder}
        className="w-full rounded-xl border border-border bg-surface py-2.5 pl-7 pr-3 text-right text-base font-semibold tabular-nums focus:border-gold focus:outline-none"
      />
    </div>
  );
}

// ─── Página ──────────────────────────────────────────────────────────────

export default function CajaPage() {
  const { show: showToast, Toast } = useToast();
  const [estado, setEstado] = useState<EstadoCaja | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [abriendo, setAbriendo] = useState(false);
  const [movAbierto, setMovAbierto] = useState(false);
  const [cerrando, setCerrando] = useState(false);
  const [historial, setHistorial] = useState<TurnoVista[] | null>(null);
  const [verHistorial, setVerHistorial] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);

  const cargar = useCallback(async () => {
    try {
      setEstado(await obtenerCaja());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Error al cargar la caja');
    }
  }, []);

  useEffect(() => {
    cargar();
    const iv = setInterval(() => document.visibilityState === 'visible' && cargar(), 15000);
    return () => clearInterval(iv);
  }, [cargar]);

  async function abrirHistorial() {
    setVerHistorial(true);
    try {
      setHistorial(await obtenerHistorialCajas(40));
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Error', 'error');
    }
  }

  async function ejecutar(clave: string, fn: () => Promise<{ ok: boolean; mensaje?: string }>, exito: string) {
    setOcupado(clave);
    try {
      const r = await fn();
      if (!r.ok) showToast(r.mensaje || 'No se pudo completar', 'error');
      else {
        showToast(exito);
        await cargar();
      }
      return r.ok;
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Error', 'error');
      return false;
    } finally {
      setOcupado(null);
    }
  }

  const t = estado?.turno ?? null;
  const r = estado?.resumen ?? null;

  return (
    <div className="space-y-6 pb-12">
      <Toast />
      <PageHeader
        eyebrow="Tienda online"
        title="Caja y pagos"
        description="Abrí la caja al empezar el turno, registrá retiros y gastos, y cerrala con el arqueo: la app te dice cuánto debería haber en el cajón."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={abrirHistorial}>
              <History className="h-4 w-4" /> Historial de cajas
            </Button>
            <Link href="/tienda/pedidos">
              <Button variant="secondary">
                <Receipt className="h-4 w-4" /> Pedidos
              </Button>
            </Link>
          </div>
        }
      />

      {error && <div className="rounded-2xl border border-negative/20 bg-negative-bg px-4 py-3 text-sm text-negative">{error}</div>}

      {!estado ? (
        <div className="space-y-4">
          <Skeleton className="h-36 rounded-2xl" />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-[104px] rounded-2xl" />
            ))}
          </div>
        </div>
      ) : (
        <>
          {/* Estado */}
          <div className="relative overflow-hidden rounded-3xl bg-ink px-6 py-6 text-white shadow-[var(--shadow-pop)]">
            <div className="pointer-events-none absolute -right-16 -top-20 h-64 w-64 rounded-full bg-gold/15 blur-3xl" />
            <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-4">
                <span className={`flex h-14 w-14 items-center justify-center rounded-2xl ${t ? 'bg-gold text-ink' : 'bg-white/10 text-white/70'}`}>
                  {t ? <Unlock className="h-6 w-6" /> : <Lock className="h-6 w-6" />}
                </span>
                <div>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-gold-light">{t ? 'Caja abierta' : 'Caja cerrada'}</p>
                  {t ? (
                    <>
                      <p className="font-display text-3xl">{formatPesos(r?.efectivoEsperado ?? 0)}</p>
                      <p className="text-sm text-white/60">
                        efectivo que debería haber · abierta {fechaHora(t.abierto_at)}
                        {t.abierto_por_nombre ? ` por ${t.abierto_por_nombre}` : ''}
                      </p>
                    </>
                  ) : estado.ultimoCierre ? (
                    <>
                      <p className="font-display text-3xl">{formatPesos(estado.ultimoCierre.deja_para_proximo ?? 0)}</p>
                      <p className="text-sm text-white/60">
                        quedó en caja al último cierre · {fechaHora(estado.ultimoCierre.cerrado_at)}
                        {estado.ultimoCierre.cerrado_por_nombre ? ` · ${estado.ultimoCierre.cerrado_por_nombre}` : ''}
                        {estado.ultimoCierre.diferencia ? ` · diferencia ${formatPesos(estado.ultimoCierre.diferencia)}` : ' · sin diferencias'}
                      </p>
                    </>
                  ) : (
                    <>
                      <p className="font-display text-3xl">Todavía no abriste ninguna caja</p>
                      <p className="text-sm text-white/60">Con la caja cerrada los cobros igual quedan registrados, pero fuera de arqueo.</p>
                    </>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {t ? (
                  <>
                    <Button variant="secondary" onClick={() => setMovAbierto(true)}>
                      <Coins className="h-4 w-4" /> Registrar movimiento
                    </Button>
                    <Button variant="gold" onClick={() => setCerrando(true)}>
                      <Calculator className="h-4 w-4" /> Cerrar caja
                    </Button>
                  </>
                ) : (
                  <>
                    <Button variant="secondary" onClick={() => setMovAbierto(true)}>
                      <Coins className="h-4 w-4" /> Movimiento
                    </Button>
                    <Button variant="gold" onClick={() => setAbriendo(true)}>
                      <Unlock className="h-4 w-4" /> Abrir caja
                    </Button>
                  </>
                )}
              </div>
            </div>
          </div>

          {t && r && (
            <>
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 stagger">
                <StatCard label="Cobros" value={formatPesos(r.totalCobros)} hint="pedidos cobrados en este turno" tone="positive" icon={<HandCoins className="h-5 w-5" />} />
                <StatCard
                  label="Ingresos extra"
                  value={formatPesos(Object.values(r.porMedio).reduce((a, m) => a + m.ingresos, 0) + r.rendiciones)}
                  hint={r.rendiciones ? `incluye ${formatPesos(r.rendiciones)} de cadetes` : 'manuales y rendiciones'}
                  icon={<ArrowDownCircle className="h-5 w-5" />}
                />
                <StatCard
                  label="Egresos"
                  value={formatPesos(Object.values(r.porMedio).reduce((a, m) => a + m.egresos + m.retiros + m.devoluciones, 0))}
                  hint="gastos, retiros y devoluciones"
                  tone="negative"
                  icon={<ArrowUpCircle className="h-5 w-5" />}
                />
                <StatCard label="Propinas" value={formatPesos(r.totalPropinas)} hint="aparte de lo vendido" tone="gold" icon={<Wallet className="h-5 w-5" />} />
              </div>

              {/* Por medio */}
              <Card padded={false} className="overflow-hidden">
                <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
                  <h2 className="font-display text-xl text-text-primary">Por medio de pago</h2>
                  <span className="text-xs text-text-muted">Saldo inicial {formatPesos(r.saldoInicial)}</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[620px] text-sm">
                    <thead>
                      <tr className="border-b border-border bg-surface-alt text-left">
                        <th className="px-5 py-2.5">Medio</th>
                        <th className="px-3 py-2.5 text-right">Cobros</th>
                        <th className="px-3 py-2.5 text-right">Ingresos</th>
                        <th className="px-3 py-2.5 text-right">Propinas</th>
                        <th className="px-3 py-2.5 text-right">Gastos</th>
                        <th className="px-3 py-2.5 text-right">Retiros</th>
                        <th className="px-3 py-2.5 text-right">Devol.</th>
                        <th className="px-5 py-2.5 text-right">Esperado</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(['efectivo', 'transferencia', 'mercadopago', 'otro'] as MedioCaja[]).map((m) => {
                        const v = r.porMedio[m];
                        const esperado = m === 'efectivo' ? r.efectivoEsperado : v.neto;
                        const vacio = !v.cobros && !v.ingresos && !v.egresos && !v.retiros && !v.propinas && !v.devoluciones && m !== 'efectivo';
                        if (vacio) return null;
                        return (
                          <tr key={m} className="border-b border-border/60 last:border-0">
                            <td className="px-5 py-2.5 font-semibold text-text-primary">{MEDIO_LABEL[m]}</td>
                            {[v.cobros, v.ingresos, v.propinas, v.egresos, v.retiros, v.devoluciones].map((x, i) => (
                              <td key={i} className={`px-3 py-2.5 text-right tabular-nums ${x ? (i >= 3 ? 'text-negative' : 'text-text-primary') : 'text-text-muted'}`}>
                                {x ? `${i >= 3 ? '−' : ''}${formatPesos(x)}` : '—'}
                              </td>
                            ))}
                            <td className="px-5 py-2.5 text-right font-semibold tabular-nums text-text-primary">{formatPesos(esperado)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="border-t border-border bg-surface-alt px-5 py-2.5 text-xs text-text-muted">
                  Efectivo esperado = inicial + cobros + ingresos + propinas + rendiciones de cadetes − gastos − retiros − devoluciones (todo en efectivo).
                </p>
              </Card>
            </>
          )}

          {/* Cadetes y sin cobrar */}
          <div className="grid gap-4 lg:grid-cols-2">
            <Card>
              <h2 className="mb-1 font-display text-xl text-text-primary">Entregados sin cobrar</h2>
              <p className="mb-3 text-xs text-text-muted">Pedidos de retiro/mostrador o digitales ya entregados que no figuran cobrados. No frenan el cierre.</p>
              {estado.sinCobrar.length === 0 ? (
                <p className="rounded-xl bg-positive-bg px-3 py-2 text-sm text-positive">Todo cobrado 👌</p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {estado.sinCobrar.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                      <span className="text-sm">
                        <span className="font-semibold text-text-primary">#{p.numero}</span> · {p.cliente_nombre}
                        <span className="ml-1 text-xs text-text-muted">({p.medio_pago === 'mercadopago' ? 'MP' : p.medio_pago})</span>
                      </span>
                      <span className="flex items-center gap-2">
                        <span className="text-sm font-semibold tabular-nums">{formatPesos(p.total)}</span>
                        <Button size="sm" variant="secondary" loading={ocupado === p.id} onClick={() => ejecutar(p.id, () => cobrarPedido(p.id, p.medio_pago), `Pedido #${p.numero} cobrado`)}>
                          Cobrar
                        </Button>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card>
              <h2 className="mb-1 flex items-center gap-2 font-display text-xl text-text-primary">
                <Bike className="h-5 w-5 text-gold-dark" /> Efectivo de cadetes
              </h2>
              <p className="mb-3 text-xs text-text-muted">
                Lo que cobraron en efectivo en sus envíos. Lo que traen en cada vuelta entra como ingreso en efectivo («Recibí el efectivo» en el centro de pedidos); el resto entra con su rendición de la noche (cobrado − entregado − su pago, puede ser negativa).
              </p>
              {estado.efectivoCadetes.length === 0 && estado.rendiciones.length === 0 ? (
                <p className="text-sm text-text-muted">Sin envíos en efectivo en este turno.</p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {estado.efectivoCadetes.map((c) => (
                    <li key={`${c.equipo_id}-${c.fecha}`} className="flex items-center justify-between gap-2 py-2.5 text-sm">
                      <span>
                        <span className="font-semibold text-text-primary">{c.nombre}</span>
                        <span className="ml-1 text-xs text-text-muted">
                          {c.pedidos} envío{c.pedidos === 1 ? '' : 's'} · cobró {formatPesos(c.efectivo)}
                          {c.entregado > 0 ? ` · ya entregó ${formatPesos(c.entregado)}` : ''}
                        </span>
                      </span>
                      {c.rendido != null ? (
                        <Badge color="green">{c.rendido < 0 ? `Se le pagó ${formatPesos(-c.rendido)}` : `Rindió ${formatPesos(c.rendido)}`}</Badge>
                      ) : (
                        <Badge color="yellow">Sin rendir</Badge>
                      )}
                    </li>
                  ))}
                  {estado.rendiciones
                    .filter((r2) => !estado.efectivoCadetes.some((c) => c.equipo_id === r2.equipo_id && c.fecha === r2.fecha))
                    .map((r2) => (
                      <li key={`r-${r2.equipo_id}-${r2.fecha}`} className="flex items-center justify-between py-2.5 text-sm">
                        <span className="font-semibold text-text-primary">{r2.nombre}</span>
                        <Badge color="green">{r2.rendido < 0 ? `Se le pagó ${formatPesos(-r2.rendido)}` : `Rindió ${formatPesos(r2.rendido)}`}</Badge>
                      </li>
                    ))}
                </ul>
              )}
              <Link href="/tienda/cadetes" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline">
                Hacer la rendición de cadetes <ChevronRight className="h-3 w-3" />
              </Link>
            </Card>
          </div>

          {/* Movimientos */}
          <Card padded={false} className="overflow-hidden">
            <div className="border-b border-border px-5 py-3.5">
              <h2 className="font-display text-xl text-text-primary">{t ? 'Movimientos del turno' : 'Movimientos fuera de caja (últimos 3 días)'}</h2>
            </div>
            <ListaMovimientos
              movs={t ? estado.movimientos : estado.fueraDeCaja}
              puedeAnular={!!t}
              ocupado={ocupado}
              onAnular={(id) => ejecutar(id, () => anularMovimiento(id), 'Movimiento anulado')}
            />
          </Card>
        </>
      )}

      <ModalAbrir
        abierto={abriendo}
        sugerido={estado?.sugerenciaInicial ?? 0}
        onClose={() => setAbriendo(false)}
        onConfirmar={async (monto) => {
          if (await ejecutar('abrir', () => abrirCaja(monto), 'Caja abierta')) setAbriendo(false);
        }}
        cargando={ocupado === 'abrir'}
      />
      <ModalMovimiento
        abierto={movAbierto}
        cajaAbierta={!!t}
        onClose={() => setMovAbierto(false)}
        cargando={ocupado === 'mov'}
        onConfirmar={async (m) => {
          if (await ejecutar('mov', () => registrarMovimiento(m), `${TIPO_LABEL[m.tipo]} registrado`)) setMovAbierto(false);
        }}
      />
      {t && r && (
        <ModalCerrar
          abierto={cerrando}
          estado={estado!}
          onClose={() => setCerrando(false)}
          cargando={ocupado === 'cerrar'}
          onConfirmar={async (datos) => {
            if (await ejecutar('cerrar', () => cerrarCaja(datos), 'Caja cerrada')) {
              setCerrando(false);
              window.open(`/tienda/caja/${t.id}/imprimir`, '_blank');
            }
          }}
        />
      )}
      <ModalHistorial abierto={verHistorial} historial={historial} onClose={() => setVerHistorial(false)} />
    </div>
  );
}

// ─── Lista de movimientos ────────────────────────────────────────────────

function ListaMovimientos({
  movs,
  puedeAnular,
  ocupado,
  onAnular,
}: {
  movs: EstadoCaja['movimientos'];
  puedeAnular: boolean;
  ocupado: string | null;
  onAnular: (id: string) => void;
}) {
  if (movs.length === 0) return <EmptyState icon={<Coins />} title="Sin movimientos" description="Los cobros de pedidos y los movimientos manuales aparecen acá." />;
  return (
    <ul className="divide-y divide-border/60">
      {movs.map((m) => {
        const negativo = m.tipo === 'egreso' || m.tipo === 'retiro' || m.tipo === 'devolucion';
        return (
          <li key={m.id} className="flex items-center gap-3 px-5 py-3">
            <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${negativo ? 'bg-negative-bg text-negative' : 'bg-positive-bg text-positive'}`}>
              {negativo ? <ArrowUpCircle className="h-4 w-4" /> : <ArrowDownCircle className="h-4 w-4" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-text-primary">
                {TIPO_LABEL[m.tipo]}
                {m.motivo ? <span className="font-normal text-text-secondary"> · {m.motivo}</span> : null}
              </p>
              <p className="text-xs text-text-muted">
                {hora(m.created_at)} · {MEDIO_LABEL[m.medio]}
                {m.registrado_por_nombre ? ` · ${m.registrado_por_nombre}` : m.tipo === 'cobro' ? ' · automático' : ''}
              </p>
            </div>
            <span className={`text-sm font-semibold tabular-nums ${negativo ? 'text-negative' : 'text-text-primary'}`}>
              {negativo ? '−' : '+'}
              {formatPesos(m.monto)}
            </span>
            {puedeAnular && ['ingreso', 'egreso', 'retiro', 'propina'].includes(m.tipo) && (
              <button
                onClick={() => window.confirm('¿Anular este movimiento?') && onAnular(m.id)}
                disabled={ocupado === m.id}
                aria-label="Anular movimiento"
                className="rounded-lg p-1.5 text-text-muted hover:bg-negative-bg hover:text-negative disabled:opacity-40"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

// ─── Abrir ───────────────────────────────────────────────────────────────

function ModalAbrir({ abierto, sugerido, onClose, onConfirmar, cargando }: { abierto: boolean; sugerido: number; onClose: () => void; onConfirmar: (m: number) => void; cargando: boolean }) {
  const [monto, setMonto] = useState('');
  useEffect(() => {
    if (abierto) setMonto(sugerido ? String(Math.round(sugerido)) : '');
  }, [abierto, sugerido]);
  return (
    <Modal
      open={abierto}
      onClose={onClose}
      title="Abrir caja"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="gold" loading={cargando} onClick={() => onConfirmar(Number(monto || 0))}>
            <Unlock className="h-4 w-4" /> Abrir
          </Button>
        </>
      }
    >
      <label htmlFor="saldo-inicial" className="mb-1.5 block text-sm text-text-secondary">
        ¿Con cuánto efectivo arranca el cajón?
      </label>
      <InputPesos id="saldo-inicial" value={monto} onChange={setMonto} autoFocus />
      {sugerido > 0 && <p className="mt-2 text-xs text-text-muted">Sugerido: lo que quedó al último cierre ({formatPesos(sugerido)}).</p>}
    </Modal>
  );
}

// ─── Movimiento ──────────────────────────────────────────────────────────

function ModalMovimiento({
  abierto,
  cajaAbierta,
  onClose,
  onConfirmar,
  cargando,
}: {
  abierto: boolean;
  cajaAbierta: boolean;
  onClose: () => void;
  onConfirmar: (m: { tipo: TipoMovimiento; medio: MedioCaja; monto: number; motivo: string }) => void;
  cargando: boolean;
}) {
  const [tipo, setTipo] = useState<'retiro' | 'ingreso' | 'egreso' | 'propina'>('retiro');
  const [medio, setMedio] = useState<MedioCaja>('efectivo');
  const [monto, setMonto] = useState('');
  const [motivo, setMotivo] = useState('');
  const [otro, setOtro] = useState('');
  useEffect(() => {
    if (abierto) {
      setTipo('retiro');
      setMedio('efectivo');
      setMonto('');
      setMotivo('');
      setOtro('');
    }
  }, [abierto]);
  useEffect(() => {
    setMotivo('');
    if (tipo === 'retiro') setMedio('efectivo');
  }, [tipo]);
  const motivoFinal = motivo === 'Otro' ? otro.trim() : motivo;
  return (
    <Modal
      open={abierto}
      onClose={onClose}
      title="Registrar movimiento"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" loading={cargando} disabled={!Number(monto) || !motivoFinal} onClick={() => onConfirmar({ tipo, medio, monto: Number(monto), motivo: motivoFinal })}>
            Guardar movimiento
          </Button>
        </>
      }
    >
      {!cajaAbierta && (
        <p className="mb-3 rounded-xl bg-warning-bg px-3 py-2 text-xs text-warning">No hay ninguna caja abierta: el movimiento se registra igual, pero queda fuera de caja y no entra en ningún arqueo.</p>
      )}
      <div className="grid grid-cols-2 gap-2">
        {TIPOS_MANUALES.map((x) => (
          <button
            key={x.key}
            onClick={() => setTipo(x.key)}
            className={`rounded-xl border px-3 py-2.5 text-left transition-colors ${tipo === x.key ? 'border-ink bg-ink text-white' : 'border-border hover:border-border-strong'}`}
          >
            <span className="block text-sm font-semibold">
              {x.signo} {x.label}
            </span>
            <span className={`block text-[11px] ${tipo === x.key ? 'text-white/60' : 'text-text-muted'}`}>{x.desc}</span>
          </button>
        ))}
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <label className="text-xs font-medium text-text-secondary">
          Medio
          <select
            value={medio}
            disabled={tipo === 'retiro'}
            onChange={(e) => setMedio(e.target.value as MedioCaja)}
            className="mt-1 w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm focus:border-gold focus:outline-none disabled:opacity-60"
          >
            {(['efectivo', 'transferencia', 'mercadopago', 'otro'] as MedioCaja[]).map((m) => (
              <option key={m} value={m}>
                {MEDIO_LABEL[m]}
              </option>
            ))}
          </select>
        </label>
        <div className="text-xs font-medium text-text-secondary">
          Monto
          <div className="mt-1">
            <InputPesos value={monto} onChange={setMonto} />
          </div>
        </div>
      </div>
      <p className="mb-1.5 mt-4 text-xs font-medium text-text-secondary">Motivo</p>
      <div className="flex flex-wrap gap-1.5">
        {MOTIVOS[tipo].map((m) => (
          <button
            key={m}
            onClick={() => setMotivo(m)}
            className={`rounded-full border px-3 py-1 text-xs font-medium ${motivo === m ? 'border-ink bg-ink text-white' : 'border-border text-text-secondary hover:border-border-strong'}`}
          >
            {m}
          </button>
        ))}
      </div>
      {motivo === 'Otro' && (
        <input
          autoFocus
          value={otro}
          onChange={(e) => setOtro(e.target.value)}
          placeholder="Contá en qué se usó"
          className="mt-2 w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:border-gold focus:outline-none"
        />
      )}
    </Modal>
  );
}

// ─── Cerrar con arqueo ───────────────────────────────────────────────────

function ModalCerrar({
  abierto,
  estado,
  onClose,
  onConfirmar,
  cargando,
}: {
  abierto: boolean;
  estado: EstadoCaja;
  onClose: () => void;
  onConfirmar: (d: Parameters<typeof cerrarCaja>[0]) => void;
  cargando: boolean;
}) {
  const r = estado.resumen!;
  const [usarBilletes, setUsarBilletes] = useState(false);
  const [billetes, setBilletes] = useState<Record<number, string>>({});
  const [contado, setContado] = useState('');
  const [medios, setMedios] = useState<Record<string, string>>({});
  const [deja, setDeja] = useState('');
  const [nota, setNota] = useState('');

  useEffect(() => {
    if (abierto) {
      setUsarBilletes(false);
      setBilletes({});
      setContado('');
      setMedios({});
      setDeja('');
      setNota('');
    }
  }, [abierto]);

  const totalBilletes = useMemo(() => DENOMINACIONES.reduce((a, d) => a + d * (Number(billetes[d]) || 0), 0), [billetes]);
  const efectivo = usarBilletes ? totalBilletes : Number(contado || 0);
  const hayEfectivo = usarBilletes ? totalBilletes > 0 || Object.values(billetes).some((v) => v !== '') : contado !== '';
  const difEfectivo = Math.round(efectivo - r.efectivoEsperado);
  const digitales = (['transferencia', 'mercadopago', 'otro'] as const).filter((m) => r.porMedio[m].neto !== 0);
  const difDigital = digitales.map((m) => (medios[m] === undefined || medios[m] === '' ? 0 : Math.round(Number(medios[m]) - r.porMedio[m].neto)));
  const hayDiferencia = (hayEfectivo && difEfectivo !== 0) || difDigital.some((x) => x !== 0);
  const dejaNum = Number(deja || 0);

  return (
    <Modal
      open={abierto}
      onClose={onClose}
      title="Cerrar caja · arqueo"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Volver
          </Button>
          <Button
            variant="gold"
            loading={cargando}
            disabled={!hayEfectivo || (hayDiferencia && !nota.trim()) || dejaNum > efectivo}
            onClick={() =>
              onConfirmar({
                efectivoContado: efectivo,
                billetes: usarBilletes ? Object.fromEntries(DENOMINACIONES.map((d) => [String(d), Number(billetes[d]) || 0])) : undefined,
                medios: Object.fromEntries(digitales.map((m) => [m, medios[m] === undefined || medios[m] === '' ? null : Number(medios[m])])),
                dejaParaProximo: dejaNum,
                nota,
              })
            }
          >
            <Lock className="h-4 w-4" /> Confirmar cierre
          </Button>
        </>
      }
    >
      <div className="max-h-[62vh] space-y-4 overflow-y-auto pr-1">
        <div className="rounded-xl bg-surface-alt px-3.5 py-3">
          <div className="flex items-center justify-between">
            <span className="text-sm text-text-secondary">Efectivo esperado</span>
            <span className="text-lg font-semibold tabular-nums text-text-primary">{formatPesos(r.efectivoEsperado)}</span>
          </div>
          <p className="mt-0.5 text-[11px] text-text-muted">Contá el cajón sin mirar este número y después compará.</p>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <span className="text-sm font-medium text-text-primary">Efectivo contado</span>
            <button onClick={() => setUsarBilletes((v) => !v)} className="text-xs font-semibold text-brand hover:underline">
              {usarBilletes ? 'Ingresar el total' : 'Contar por billete'}
            </button>
          </div>
          {usarBilletes ? (
            <div className="space-y-1.5">
              {DENOMINACIONES.map((d) => (
                <div key={d} className="flex items-center gap-3 text-sm">
                  <span className="w-20 tabular-nums text-text-secondary">{formatPesos(d)}</span>
                  <span className="text-text-muted">×</span>
                  <input
                    inputMode="numeric"
                    value={billetes[d] ?? ''}
                    onChange={(e) => setBilletes((b) => ({ ...b, [d]: e.target.value.replace(/\D/g, '').slice(0, 4) }))}
                    placeholder="0"
                    aria-label={`Billetes de ${d}`}
                    className="w-20 rounded-lg border border-border bg-surface px-2 py-1 text-right tabular-nums focus:border-gold focus:outline-none"
                  />
                  <span className="ml-auto tabular-nums text-text-primary">{formatPesos(d * (Number(billetes[d]) || 0))}</span>
                </div>
              ))}
              <div className="flex justify-between border-t border-border pt-1.5 text-sm font-semibold">
                <span>Total</span>
                <span className="tabular-nums">{formatPesos(totalBilletes)}</span>
              </div>
            </div>
          ) : (
            <InputPesos value={contado} onChange={setContado} autoFocus />
          )}
          {hayEfectivo && (
            <p className={`mt-1.5 text-sm font-semibold ${difEfectivo === 0 ? 'text-positive' : difEfectivo > 0 ? 'text-warning' : 'text-negative'}`}>
              {difEfectivo === 0 ? 'Cierra justo ✓' : difEfectivo > 0 ? `Sobran ${formatPesos(difEfectivo)}` : `Faltan ${formatPesos(-difEfectivo)}`}
            </p>
          )}
        </div>

        {digitales.length > 0 && (
          <div className="space-y-2">
            <p className="text-sm font-medium text-text-primary">Medios digitales (lo que realmente entró)</p>
            {digitales.map((m, i) => (
              <div key={m} className="grid grid-cols-[1fr_140px] items-center gap-3">
                <span className="text-sm text-text-secondary">
                  {MEDIO_LABEL[m]} <span className="text-xs text-text-muted">· esperado {formatPesos(r.porMedio[m].neto)}</span>
                  {medios[m] !== undefined && medios[m] !== '' && difDigital[i] !== 0 && (
                    <span className={`ml-1 text-xs font-semibold ${difDigital[i] > 0 ? 'text-warning' : 'text-negative'}`}>
                      ({difDigital[i] > 0 ? '+' : '−'}
                      {formatPesos(Math.abs(difDigital[i]))})
                    </span>
                  )}
                </span>
                <InputPesos value={medios[m] ?? ''} onChange={(v) => setMedios((x) => ({ ...x, [m]: v }))} placeholder="sin verificar" />
              </div>
            ))}
            <p className="text-[11px] text-text-muted">Si lo dejás vacío queda “sin verificar”.</p>
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-sm font-medium text-text-primary">Dejar en el cajón para el próximo turno</label>
          <InputPesos value={deja} onChange={setDeja} />
          {dejaNum > efectivo && <p className="mt-1 text-xs text-negative">No podés dejar más de lo que contaste.</p>}
          {dejaNum > 0 && dejaNum <= efectivo && <p className="mt-1 text-xs text-text-muted">Te llevás {formatPesos(efectivo - dejaNum)}.</p>}
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium text-text-primary">
            Comentario {hayDiferencia && <span className="text-negative">(obligatorio: hay diferencias)</span>}
          </label>
          <textarea
            value={nota}
            onChange={(e) => setNota(e.target.value)}
            rows={2}
            placeholder={hayDiferencia ? '¿Qué pasó? Ej: vuelto mal dado, gasto sin registrar…' : 'Opcional'}
            className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:border-gold focus:outline-none"
          />
        </div>
        <p className="text-[11px] text-text-muted">Una caja cerrada no se puede reabrir ni editar.</p>
      </div>
    </Modal>
  );
}

// ─── Historial ───────────────────────────────────────────────────────────

function ModalHistorial({ abierto, historial, onClose }: { abierto: boolean; historial: TurnoVista[] | null; onClose: () => void }) {
  return (
    <Modal open={abierto} onClose={onClose} title="Historial de cajas">
      {!historial ? (
        <Skeleton className="h-40" />
      ) : historial.length === 0 ? (
        <p className="text-sm text-text-muted">Todavía no cerraste ninguna caja.</p>
      ) : (
        <ul className="max-h-[60vh] divide-y divide-border/60 overflow-y-auto">
          {historial.map((t) => (
            <li key={t.id}>
              <a href={`/tienda/caja/${t.id}/imprimir`} target="_blank" rel="noopener noreferrer" className="flex items-center justify-between gap-3 py-2.5 hover:bg-surface-alt">
                <span>
                  <span className="block text-sm font-semibold capitalize text-text-primary">{fechaHora(t.abierto_at)}</span>
                  <span className="block text-xs text-text-muted">
                    cerró {t.cerrado_at ? hora(t.cerrado_at) : ''}
                    {t.cerrado_por_nombre ? ` · ${t.cerrado_por_nombre}` : ''} · contado {formatPesos(t.efectivo_contado ?? 0)}
                  </span>
                </span>
                <span className="flex items-center gap-2">
                  {t.diferencia ? (
                    <Badge color={t.diferencia > 0 ? 'yellow' : 'red'}>
                      {t.diferencia > 0 ? '+' : '−'}
                      {formatPesos(Math.abs(t.diferencia))}
                    </Badge>
                  ) : (
                    <Badge color="green">Sin diferencias</Badge>
                  )}
                  <Printer className="h-4 w-4 text-text-muted" />
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
