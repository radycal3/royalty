'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  Bike,
  CalendarCheck,
  Check,
  FileSpreadsheet,
  Lock,
  Megaphone,
  Plus,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { Badge, Button, Card, EmptyState, Modal, PageHeader, Skeleton, StatCard, useToast } from '@/components/ui';
import { formatARS, formatPercent } from '@/lib/utils/format';
import { buildRangoSemana } from '@/lib/dashboard/rangos';
import DestinosCampanas, { campanasDe, type MapaDestinos } from '@/components/gastos/DestinosCampanas';
import { sugerirDestinos } from '../gastos/actions-meta-ads';
import { parseMetaAdsCsvPorSemana, type MetaAdsSemana } from '@/lib/utils/meta-ads-parser';
import {
  guardarGastosLote,
  importarMetaAdsLote,
  previsualizarCierres,
  cerrarSemanasLote,
  type TableroAlDia,
  type SemanaEstado,
  type PreviewCierre,
} from './actions';
import { CATEGORIAS_LOTE, type CategoriaLote } from './tipos';

// ─── Helpers ─────────────────────────────────────────────────────────────

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function labelCorto(viernes: string) {
  const v = new Date(viernes + 'T12:00:00');
  const d = new Date(v);
  d.setDate(v.getDate() + 2);
  return v.getMonth() === d.getMonth()
    ? `${v.getDate()}–${d.getDate()} ${MESES[v.getMonth()]}`
    : `${v.getDate()} ${MESES[v.getMonth()]}–${d.getDate()} ${MESES[d.getMonth()]}`;
}

function soloDigitos(s: string) {
  return s.replace(/\D/g, '').slice(0, 11);
}

function conMiles(digitos: string) {
  return digitos ? Number(digitos).toLocaleString('es-AR') : '';
}

const tienePublicidad = (s: SemanaEstado) => !!s.metaAds || (s.gastos.publicidad || 0) > 0;
const tieneSueldos = (s: SemanaEstado) => (s.gastos.sueldos || 0) > 0;
const tieneCadetes = (s: SemanaEstado) => s.jornadasCadetes > 0;
const tienePedix = (s: SemanaEstado) => s.pedidos > 0;
const completa = (s: SemanaEstado) => tienePedix(s) && tieneCadetes(s) && tieneSueldos(s) && tienePublicidad(s);

function scrollA(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ─── Celda de estado del tablero ─────────────────────────────────────────

function Celda({
  ok,
  na,
  texto,
  href,
  onClick,
}: {
  ok: boolean;
  na?: boolean;
  texto?: string;
  href?: string;
  onClick?: () => void;
}) {
  if (na) return <span className="text-text-muted">—</span>;
  if (ok) {
    return (
      <span className="inline-flex items-center gap-1.5 text-positive">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-positive-bg">
          <Check className="h-3 w-3" strokeWidth={3} />
        </span>
        {texto && <span className="text-xs font-medium text-text-secondary tabular-nums">{texto}</span>}
      </span>
    );
  }
  const cls =
    'inline-flex items-center gap-1 rounded-full border border-negative/25 bg-negative-bg px-2.5 py-1 text-xs font-semibold text-negative transition-colors hover:border-negative/50';
  if (href) {
    return (
      <Link href={href} className={cls}>
        Falta <ArrowRight className="h-3 w-3" />
      </Link>
    );
  }
  return (
    <button onClick={onClick} className={cls}>
      Falta <ArrowRight className="h-3 w-3" />
    </button>
  );
}

// ─── Página ──────────────────────────────────────────────────────────────

export function AlDiaVista({
  tablero,
  cargando,
  error,
  cargar,
}: {
  tablero: TableroAlDia | null;
  cargando: boolean;
  error: string | null;
  cargar: () => Promise<void>;
}) {
  const { show: showToast, Toast } = useToast();
  const abiertas = useMemo(() => (tablero?.semanas || []).filter((s) => !s.cerrada), [tablero]);
  const terminadasAbiertas = useMemo(() => abiertas.filter((s) => !s.enCurso), [abiertas]);

  const pasos = useMemo(() => {
    const t = terminadasAbiertas;
    const todas = (f: (s: SemanaEstado) => boolean) => t.length > 0 && t.every(f);
    const conPedidos = t.filter(tienePedix);
    return [
      { n: 1, titulo: 'Pedix', detalle: 'Un solo Excel con todas las semanas', ok: todas(tienePedix), icon: Upload, href: '/importar' },
      {
        n: 2,
        titulo: 'Cadetes',
        detalle: 'Grilla Vie/Sáb/Dom de cada semana',
        ok: conPedidos.length > 0 && conPedidos.every(tieneCadetes),
        icon: Bike,
        target: 'tablero',
      },
      { n: 3, titulo: 'Sueldos y fijos', detalle: 'Todas las semanas en una grilla', ok: todas(tieneSueldos), icon: Wallet, target: 'gastos' },
      { n: 4, titulo: 'Meta Ads', detalle: 'Un CSV con desglose por día', ok: todas(tienePublicidad), icon: Megaphone, target: 'meta' },
      { n: 5, titulo: 'Cerrar', detalle: 'Todas las semanas completas juntas', ok: t.length === 0, icon: Lock, target: 'cierre' },
    ];
  }, [terminadasAbiertas]);

  return (
    <div className="space-y-6 pb-16">
      <Toast />
      <PageHeader
        eyebrow="Carga semanal"
        title="Ponerse al día"
        description="Cuando se acumulan semanas sin cargar: ves de un vistazo qué falta en cada una y cargás todo en lote, sin ir semana por semana."
      />

      {error && <div className="rounded-2xl border border-negative/20 bg-negative-bg px-4 py-3 text-sm text-negative">{error}</div>}

      {cargando && !tablero ? (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-[104px] rounded-2xl" />
            ))}
          </div>
          <Skeleton className="h-72 rounded-2xl" />
        </div>
      ) : tablero ? (
        <>
          {/* ── Resumen ─────────────────────────────────────────────── */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 stagger">
            <div className="col-span-2 lg:col-span-1">
              <StatCard
                emphasis
                label="Semanas sin cerrar"
                value={tablero.pendientes}
                hint={tablero.pendientes === 0 ? 'Todo al día' : 'ya terminadas, listas para completar'}
                icon={<CalendarCheck className="h-5 w-5" />}
              />
            </div>
            <StatCard
              label="Completas para cerrar"
              value={terminadasAbiertas.filter(completa).length}
              hint="Pedix, cadetes, sueldos y Meta"
              tone="positive"
            />
            <StatCard
              label="Última semana cerrada"
              value={tablero.ultimaCerrada ? labelCorto(tablero.ultimaCerrada) : '—'}
              hint={tablero.ultimaCerrada ? 'último snapshot guardado' : 'ninguna todavía'}
            />
          </div>

          {/* ── Orden recomendado ──────────────────────────────────── */}
          <Card>
            <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-gold-dark">Orden recomendado</p>
            <div className="mt-3 grid gap-2 sm:grid-cols-5">
              {pasos.map((p) => {
                const Icon = p.icon;
                const contenido = (
                  <>
                    <div className="flex items-center justify-between">
                      <span
                        className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${
                          p.ok ? 'bg-positive text-white' : 'bg-ink text-white'
                        }`}
                      >
                        {p.ok ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : p.n}
                      </span>
                      <Icon className={`h-4 w-4 ${p.ok ? 'text-positive' : 'text-gold-dark'}`} />
                    </div>
                    <p className="mt-2.5 text-sm font-semibold text-text-primary">{p.titulo}</p>
                    <p className="text-xs leading-snug text-text-muted">{p.detalle}</p>
                  </>
                );
                const cls = `block rounded-xl border p-3 text-left transition-all hover:-translate-y-0.5 hover:shadow-[var(--shadow-card)] ${
                  p.ok ? 'border-positive/20 bg-positive-bg/50' : 'border-border bg-surface-alt'
                }`;
                return p.href ? (
                  <Link key={p.n} href={p.href} className={cls}>
                    {contenido}
                  </Link>
                ) : (
                  <button key={p.n} onClick={() => scrollA(p.target!)} className={cls}>
                    {contenido}
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-text-muted">
              Para Pedix bajá un único Excel desde la última semana cargada hasta hoy: cada pedido cae en su semana por fecha y los
              repetidos se ignoran solos.
            </p>
          </Card>

          {/* ── Tablero ─────────────────────────────────────────────── */}
          <section id="tablero" className="scroll-mt-24">
            <h2 className="mb-3 font-display text-2xl text-text-primary">Estado de cada semana</h2>
            <Card padded={false} className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead>
                    <tr className="border-b border-border bg-surface-alt text-left">
                      <th className="px-4 py-3">Semana</th>
                      <th className="px-3 py-3">Pedix</th>
                      <th className="px-3 py-3">Cadetes</th>
                      <th className="px-3 py-3">Sueldos</th>
                      <th className="px-3 py-3">Meta Ads</th>
                      <th className="px-3 py-3">Consumo</th>
                      <th className="px-4 py-3 text-right">Estado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...tablero.semanas].reverse().map((s) => {
                      const sinVentas = !tienePedix(s);
                      return (
                        <tr key={s.viernes} className={`border-b border-border/60 last:border-0 ${s.cerrada ? 'opacity-55' : ''}`}>
                          <td className="px-4 py-3">
                            <p className="font-semibold text-text-primary">{labelCorto(s.viernes)}</p>
                            <p className="text-[11px] text-text-muted">{s.label}</p>
                          </td>
                          <td className="px-3 py-3">
                            <Celda ok={tienePedix(s)} na={(s.cerrada || s.enCurso) && sinVentas} texto={`${s.pedidos} ped.`} href="/importar" />
                          </td>
                          <td className="px-3 py-3">
                            {s.cerrada || !sinVentas || tieneCadetes(s) ? (
                              tieneCadetes(s) ? (
                                <Link href={`/cadetes?semana=${s.viernes}`} className="hover:opacity-80">
                                  <Celda ok texto={`${s.viajes} viajes`} />
                                </Link>
                              ) : (
                                <Celda ok={false} na={s.cerrada} href={`/cadetes?semana=${s.viernes}`} />
                              )
                            ) : (
                              <span className="text-text-muted">—</span>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <Celda
                              ok={tieneSueldos(s)}
                              na={(s.cerrada || s.enCurso) && !tieneSueldos(s)}
                              texto={tieneSueldos(s) ? formatARS(s.gastos.sueldos) : undefined}
                              onClick={() => scrollA('gastos')}
                            />
                          </td>
                          <td className="px-3 py-3">
                            <Celda
                              ok={tienePublicidad(s)}
                              na={(s.cerrada || s.enCurso) && !tienePublicidad(s)}
                              texto={
                                s.metaAds
                                  ? `US$ ${s.metaAds.gastoUsd.toLocaleString('es-AR')}`
                                  : s.gastos.publicidad
                                    ? formatARS(s.gastos.publicidad)
                                    : undefined
                              }
                              onClick={() => scrollA('meta')}
                            />
                          </td>
                          <td className="px-3 py-3 text-xs text-text-secondary">
                            {s.consumos > 0 ? (
                              `${s.consumos} carga${s.consumos > 1 ? 's' : ''}`
                            ) : s.cerrada ? (
                              '—'
                            ) : (
                              <Link href="/consumo-interno" className="text-text-muted underline-offset-2 hover:text-text-primary hover:underline">
                                opcional
                              </Link>
                            )}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {s.cerrada ? (
                              <Badge color="gray">
                                <Lock className="mr-1 inline h-3 w-3" />
                                Cerrada
                              </Badge>
                            ) : s.enCurso ? (
                              <Badge color="yellow">En curso</Badge>
                            ) : completa(s) ? (
                              <Badge color="green">Lista para cerrar</Badge>
                            ) : (
                              <Badge color="red">Incompleta</Badge>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          </section>

          <GastosLote tablero={tablero} abiertas={abiertas} onGuardado={cargar} showToast={showToast} />
          <MetaAdsLote tablero={tablero} onImportado={cargar} showToast={showToast} />
          <CierreLote semanas={terminadasAbiertas} onCerrado={cargar} showToast={showToast} />
        </>
      ) : null}
    </div>
  );
}

type ShowToast = (m: string, t?: 'success' | 'error') => void;

// ─── Gastos fijos en lote ────────────────────────────────────────────────

function GastosLote({
  tablero,
  abiertas,
  onGuardado,
  showToast,
}: {
  tablero: TableroAlDia;
  abiertas: SemanaEstado[];
  onGuardado: () => Promise<void>;
  showToast: ShowToast;
}) {
  const [columnas, setColumnas] = useState<CategoriaLote[]>(tablero.categoriasUsadas);
  const [valores, setValores] = useState<Record<string, string>>({});
  const [guardando, setGuardando] = useState(false);
  const [menuAgregar, setMenuAgregar] = useState(false);
  const inicializado = useRef<string>('');

  // Precarga: sueldos de la última semana en cada semana terminada sin
  // sueldos. Se recalcula solo cuando cambia el conjunto de semanas.
  useEffect(() => {
    const firma = abiertas.map((s) => s.viernes + (tieneSueldos(s) ? 's' : '')).join(',');
    if (firma === inicializado.current) return;
    inicializado.current = firma;
    const v: Record<string, string> = {};
    const sug = tablero.sugerenciaGastos.sueldos;
    for (const s of abiertas) {
      if (!s.enCurso && !tieneSueldos(s) && sug) v[`${s.viernes}|sueldos`] = String(Math.round(sug));
    }
    setValores(v);
  }, [abiertas, tablero.sugerenciaGastos.sueldos]);

  const filas = useMemo(() => {
    const out: { viernes: string; categoria: CategoriaLote; monto: number }[] = [];
    for (const [k, val] of Object.entries(valores)) {
      const [viernes, categoria] = k.split('|') as [string, CategoriaLote];
      const monto = Number(val);
      if (monto > 0 && columnas.includes(categoria)) out.push({ viernes, categoria, monto });
    }
    return out;
  }, [valores, columnas]);
  const total = filas.reduce((a, f) => a + f.monto, 0);

  async function guardar() {
    setGuardando(true);
    try {
      const r = await guardarGastosLote(filas);
      if (!r.ok) {
        showToast(r.mensaje, 'error');
        return;
      }
      showToast(`Listo: ${r.creados} gasto${r.creados > 1 ? 's' : ''} cargado${r.creados > 1 ? 's' : ''}`);
      inicializado.current = '';
      await onGuardado();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Error al guardar', 'error');
    } finally {
      setGuardando(false);
    }
  }

  const disponibles = CATEGORIAS_LOTE.filter((c) => !columnas.includes(c.key));

  return (
    <section id="gastos" className="scroll-mt-24">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl text-text-primary">Sueldos y gastos fijos</h2>
          <p className="text-sm text-text-secondary">
            Todas las semanas abiertas en una grilla. Los sueldos vienen precargados con los de tu última semana: corregí solo lo que
            cambió. La publicidad va abajo, con Meta Ads.
          </p>
        </div>
      </div>

      {abiertas.length === 0 ? (
        <Card>
          <p className="text-sm text-text-secondary">No hay semanas abiertas.</p>
        </Card>
      ) : (
        <Card padded={false} className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-alt text-left">
                  <th className="px-4 py-3">Semana</th>
                  {columnas.map((c) => (
                    <th key={c} className="px-3 py-3">
                      <span className="inline-flex items-center gap-1">
                        {CATEGORIAS_LOTE.find((x) => x.key === c)?.label}
                        {c !== 'sueldos' && (
                          <button
                            onClick={() => setColumnas((cols) => cols.filter((x) => x !== c))}
                            aria-label="Quitar columna"
                            className="rounded p-0.5 text-text-muted hover:text-text-primary"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </span>
                    </th>
                  ))}
                  <th className="px-3 py-3">
                    {disponibles.length > 0 && (
                      <div className="relative">
                        <button
                          onClick={() => setMenuAgregar((m) => !m)}
                          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold normal-case tracking-normal text-brand hover:bg-gold-bg"
                        >
                          <Plus className="h-3.5 w-3.5" /> Columna
                        </button>
                        {menuAgregar && (
                          <div className="absolute right-0 z-20 mt-1 w-40 rounded-xl border border-border bg-surface p-1 shadow-[var(--shadow-pop)]">
                            {disponibles.map((c) => (
                              <button
                                key={c.key}
                                onClick={() => {
                                  setColumnas((cols) => [...cols, c.key]);
                                  setMenuAgregar(false);
                                }}
                                className="block w-full rounded-lg px-3 py-2 text-left text-sm normal-case tracking-normal text-text-primary hover:bg-surface-alt"
                              >
                                {c.label}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...abiertas].reverse().map((s) => (
                  <tr key={s.viernes} className="border-b border-border/60 last:border-0">
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-text-primary">{labelCorto(s.viernes)}</p>
                      {s.enCurso && <p className="text-[11px] text-warning">en curso</p>}
                    </td>
                    {columnas.map((c) => {
                      const existente = s.gastos[c] || 0;
                      const k = `${s.viernes}|${c}`;
                      if (existente > 0) {
                        return (
                          <td key={c} className="px-3 py-2.5">
                            <Link href="/gastos" className="inline-flex items-center gap-1.5 text-xs text-text-secondary hover:text-text-primary">
                              <Check className="h-3.5 w-3.5 text-positive" strokeWidth={3} />
                              <span className="tabular-nums">{formatARS(existente)}</span>
                            </Link>
                          </td>
                        );
                      }
                      const sugerido = c === 'sueldos' && !!valores[k] && Number(valores[k]) === Math.round(tablero.sugerenciaGastos.sueldos || -1);
                      return (
                        <td key={c} className="px-3 py-2.5">
                          <div className="relative">
                            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-text-muted">$</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={conMiles(valores[k] || '')}
                              onChange={(e) => setValores((v) => ({ ...v, [k]: soloDigitos(e.target.value) }))}
                              placeholder="0"
                              className={`w-36 rounded-xl border bg-surface py-2 pl-6 pr-3 text-right text-sm tabular-nums transition-colors focus:border-gold focus:outline-none ${
                                sugerido ? 'border-gold/40 bg-gold-bg/40' : 'border-border'
                              }`}
                            />
                          </div>
                        </td>
                      );
                    })}
                    <td />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface-alt px-4 py-3">
            <p className="text-xs text-text-muted">
              {tablero.sugerenciaGastos.sueldos ? (
                <>
                  <span className="mr-1 inline-block h-2.5 w-2.5 rounded-sm border border-gold/40 bg-gold-bg align-middle" /> precargado con{' '}
                  {formatARS(tablero.sugerenciaGastos.sueldos)} de tu última semana · lo ya cargado aparece con ✓
                </>
              ) : (
                'Lo ya cargado aparece con ✓ (se edita en Gastos)'
              )}
            </p>
            <div className="flex items-center gap-3">
              {filas.length > 0 && (
                <span className="text-sm text-text-secondary">
                  {filas.length} gasto{filas.length > 1 ? 's' : ''} · <strong className="text-text-primary">{formatARS(total)}</strong>
                </span>
              )}
              <Button variant="gold" onClick={guardar} loading={guardando} disabled={filas.length === 0}>
                Guardar gastos
              </Button>
            </div>
          </div>
        </Card>
      )}
    </section>
  );
}

// ─── Meta Ads en lote ────────────────────────────────────────────────────

function MetaAdsLote({
  tablero,
  onImportado,
  showToast,
}: {
  tablero: TableroAlDia;
  onImportado: () => Promise<void>;
  showToast: ShowToast;
}) {
  const [archivo, setArchivo] = useState<string | null>(null);
  const [semanas, setSemanas] = useState<MetaAdsSemana[] | null>(null);
  const [incluir, setIncluir] = useState<Record<string, boolean>>({});
  const [tc, setTc] = useState<Record<string, string>>({});
  const [audiencias, setAudiencias] = useState<Record<string, 'caliente' | 'fría'>>({});
  const [destinos, setDestinos] = useState<MapaDestinos>({});
  const [errorArchivo, setErrorArchivo] = useState<string | null>(null);
  const [importando, setImportando] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const estado = useMemo(() => new Map(tablero.semanas.map((s) => [s.viernes, s])), [tablero]);

  function leer(file: File) {
    setErrorArchivo(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const r = parseMetaAdsCsvPorSemana(String(reader.result));
        // Las semanas cerradas no se tocan: se excluyen de entrada.
        const inc: Record<string, boolean> = {};
        const t: Record<string, string> = {};
        const base = tablero.tipoCambioSugerido ? String(tablero.tipoCambioSugerido) : '';
        for (const s of r) {
          const e = estado.get(s.viernes);
          inc[s.viernes] = !e?.cerrada && !e?.metaAds;
          t[s.viernes] = base;
        }
        const aud: Record<string, 'caliente' | 'fría'> = {};
        for (const s of r) {
          for (const c of s.parse.conjuntosDetectados) {
            if (tablero.audienciasConocidas[c]) aud[c] = tablero.audienciasConocidas[c];
          }
        }
        setSemanas(r);
        setIncluir(inc);
        setTc(t);
        setAudiencias(aud);
        setDestinos({});
        sugerirDestinos(campanasDe(r.flatMap((s) => s.parse.filas)))
          .then((s) => setDestinos((d) => ({ ...s, ...d })))
          .catch(() => undefined);
        setArchivo(file.name);
      } catch (e) {
        setSemanas(null);
        setErrorArchivo(e instanceof Error ? e.message : 'No pude leer el archivo');
      }
    };
    reader.readAsText(file);
  }

  const seleccionadas = (semanas || []).filter((s) => incluir[s.viernes] && !estado.get(s.viernes)?.cerrada);
  const conjuntos = Array.from(new Set(seleccionadas.flatMap((s) => s.parse.conjuntosDetectados)));
  const filas = seleccionadas.flatMap((s) => s.parse.filas);
  const faltanDestinos = campanasDe(filas).filter((c) => !destinos[c]);
  const faltanAudiencias = conjuntos.filter((c) => !audiencias[c]);
  const tcInvalido = seleccionadas.some((s) => !(parseFloat(tc[s.viernes]) > 0));
  const totalArs = seleccionadas.reduce((a, s) => a + s.parse.gastoUsd * (parseFloat(tc[s.viernes]) || 0), 0);

  function aplicarTcATodas(valor: string) {
    setTc((prev) => Object.fromEntries(Object.keys(prev).map((k) => [k, valor])));
  }

  async function importar() {
    setImportando(true);
    try {
      const { resultados } = await importarMetaAdsLote({
        semanas: seleccionadas.map((s) => ({ semana: s, tipoCambio: parseFloat(tc[s.viernes]) })),
        nombreArchivo: archivo,
        tipoAudienciaMap: audiencias,
        destinoMap: destinos,
      });
      const ok = resultados.filter((r) => r.ok).length;
      const fallas = resultados.filter((r) => !r.ok);
      if (fallas.length) {
        showToast(`${ok} semana(s) importadas. Fallaron: ${fallas.map((f) => `${labelCorto(f.viernes)} (${f.mensaje})`).join(', ')}`, 'error');
      } else {
        showToast(`Meta Ads importado en ${ok} semana${ok > 1 ? 's' : ''}`);
        setSemanas(null);
        setArchivo(null);
        if (inputRef.current) inputRef.current.value = '';
      }
      await onImportado();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Error al importar', 'error');
    } finally {
      setImportando(false);
    }
  }

  return (
    <section id="meta" className="scroll-mt-24">
      <h2 className="font-display text-2xl text-text-primary">Meta Ads de varias semanas</h2>
      <p className="mb-3 text-sm text-text-secondary">
        Un solo CSV para todo el período. La app reparte el gasto en cada semana (viernes a jueves) y lo pasa a pesos.
      </p>

      <Card>
        <div className="grid gap-4 lg:grid-cols-[1fr_1.1fr]">
          <ol className="space-y-2 text-sm text-text-secondary">
            {[
              <>En Ads Manager elegí el rango de fechas desde la última semana importada hasta hoy.</>,
              <>
                En <strong className="text-text-primary">Desglose → Por tiempo</strong> elegí <strong className="text-text-primary">Día</strong>.
              </>,
              <>Exportá como CSV en USD (igual que siempre) y subilo acá.</>,
            ].map((t, i) => (
              <li key={i} className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gold-bg text-xs font-bold text-gold-dark">{i + 1}</span>
                <span className="pt-0.5">{t}</span>
              </li>
            ))}
          </ol>
          <label
            className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-border bg-surface-alt px-4 py-6 text-center transition-colors hover:border-gold/60 hover:bg-gold-bg/30"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) leer(f);
            }}
          >
            <FileSpreadsheet className="h-7 w-7 text-gold-dark" />
            <span className="text-sm font-semibold text-text-primary">{archivo ?? 'Elegí o arrastrá el CSV de Meta'}</span>
            <span className="text-xs text-text-muted">.csv con desglose por día</span>
            <input
              ref={inputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) leer(f);
              }}
            />
          </label>
        </div>

        {errorArchivo && <div className="mt-4 rounded-xl border border-negative/20 bg-negative-bg px-4 py-3 text-sm text-negative">{errorArchivo}</div>}

        {semanas && (
          <div className="mt-5 space-y-4 animate-fade-up">
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[620px] text-sm">
                <thead>
                  <tr className="border-b border-border bg-surface-alt text-left">
                    <th className="w-10 px-3 py-2.5" />
                    <th className="px-3 py-2.5">Semana</th>
                    <th className="px-3 py-2.5 text-right">USD</th>
                    <th className="px-3 py-2.5">Tipo de cambio</th>
                    <th className="px-3 py-2.5 text-right">En pesos</th>
                    <th className="px-3 py-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {semanas.map((s) => {
                    const e = estado.get(s.viernes);
                    const cerrada = !!e?.cerrada;
                    const t = parseFloat(tc[s.viernes]) || 0;
                    return (
                      <tr key={s.viernes} className={`border-b border-border/60 last:border-0 ${cerrada ? 'opacity-50' : ''}`}>
                        <td className="px-3 py-2">
                          <input
                            type="checkbox"
                            disabled={cerrada}
                            checked={!!incluir[s.viernes] && !cerrada}
                            onChange={(ev) => setIncluir((m) => ({ ...m, [s.viernes]: ev.target.checked }))}
                            className="h-4 w-4 accent-[var(--color-gold-dark)]"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <p className="font-semibold text-text-primary">{labelCorto(s.viernes)}</p>
                          <p className="text-[11px] text-text-muted">{buildRangoSemana(new Date(s.viernes + 'T12:00:00')).label}</p>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{s.parse.gastoUsd.toLocaleString('es-AR')}</td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            disabled={cerrada}
                            value={tc[s.viernes] ?? ''}
                            onChange={(ev) => setTc((m) => ({ ...m, [s.viernes]: ev.target.value }))}
                            className="w-28 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm tabular-nums focus:border-gold focus:outline-none"
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">{t > 0 ? formatARS(s.parse.gastoUsd * t) : '—'}</td>
                        <td className="px-3 py-2 text-right">
                          {cerrada ? (
                            <Badge color="gray">Cerrada</Badge>
                          ) : e?.metaAds ? (
                            <Badge color="yellow">Ya importada · reemplaza</Badge>
                          ) : !e ? (
                            <Badge color="gray">Fuera del tablero</Badge>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
              <span>Mismo tipo de cambio para todas:</span>
              <input
                type="number"
                step="0.01"
                min="0"
                placeholder={tablero.tipoCambioSugerido ? String(tablero.tipoCambioSugerido) : 'ej. 1600'}
                onChange={(e) => e.target.value && aplicarTcATodas(e.target.value)}
                className="w-28 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-sm tabular-nums focus:border-gold focus:outline-none"
              />
              {tablero.tipoCambioSugerido && <span>(precargado con el último que usaste)</span>}
            </div>

            <DestinosCampanas filas={filas} valor={destinos} onChange={setDestinos} />

            {conjuntos.length > 0 && (
              <div className="rounded-xl border border-border bg-surface-alt p-4">
                <p className="text-sm font-semibold text-text-primary">Tipo de audiencia por conjunto</p>
                <p className="mb-3 text-xs text-text-muted">Los que ya conocías vienen marcados. Solo completá los nuevos.</p>
                <div className="space-y-2">
                  {conjuntos.map((c) => (
                    <div key={c} className="flex flex-wrap items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-sm text-text-primary">{c}</span>
                      <div className="flex gap-1 rounded-xl border border-border bg-surface p-0.5">
                        {(['caliente', 'fría'] as const).map((t) => (
                          <button
                            key={t}
                            onClick={() => setAudiencias((a) => ({ ...a, [c]: t }))}
                            className={`rounded-lg px-3 py-1 text-xs font-semibold capitalize transition-colors ${
                              audiencias[c] === t ? 'bg-ink text-white' : 'text-text-secondary hover:text-text-primary'
                            }`}
                          >
                            {t}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-text-secondary">
                {seleccionadas.length} semana{seleccionadas.length !== 1 ? 's' : ''}
                {totalArs > 0 && (
                  <>
                    {' '}
                    · <strong className="text-text-primary">{formatARS(totalArs)}</strong> de publicidad
                  </>
                )}
                {faltanAudiencias.length > 0 && <span className="text-warning"> · faltan {faltanAudiencias.length} audiencias</span>}
                {faltanDestinos.length > 0 && <span className="text-warning"> · faltan {faltanDestinos.length} campañas</span>}
              </p>
              <Button
                variant="gold"
                onClick={importar}
                loading={importando}
                disabled={seleccionadas.length === 0 || tcInvalido || faltanAudiencias.length > 0 || faltanDestinos.length > 0}
              >
                Importar {seleccionadas.length > 0 ? seleccionadas.length : ''} semana{seleccionadas.length !== 1 ? 's' : ''}
              </Button>
            </div>
          </div>
        )}
      </Card>
    </section>
  );
}

// ─── Cierre en lote ──────────────────────────────────────────────────────

function CierreLote({
  semanas,
  onCerrado,
  showToast,
}: {
  semanas: SemanaEstado[];
  onCerrado: () => Promise<void>;
  showToast: ShowToast;
}) {
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [preview, setPreview] = useState<PreviewCierre[] | null>(null);
  const [revisando, setRevisando] = useState(false);
  const [cerrando, setCerrando] = useState(false);
  const firma = useRef('');

  // Por defecto: se tildan las completas.
  useEffect(() => {
    const f = semanas.map((s) => s.viernes + (completa(s) ? '1' : '0')).join(',');
    if (f === firma.current) return;
    firma.current = f;
    setSel(Object.fromEntries(semanas.map((s) => [s.viernes, completa(s)])));
  }, [semanas]);

  const elegidas = semanas.filter((s) => sel[s.viernes]);

  async function revisar() {
    setRevisando(true);
    try {
      setPreview(await previsualizarCierres(elegidas.map((s) => s.viernes)));
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Error al calcular', 'error');
    } finally {
      setRevisando(false);
    }
  }

  async function confirmar() {
    if (!preview) return;
    setCerrando(true);
    try {
      const { resultados } = await cerrarSemanasLote(preview.filter((p) => !p.yaCerrada).map((p) => p.viernes));
      const ok = resultados.filter((r) => r.ok);
      const fallas = resultados.filter((r) => !r.ok);
      if (fallas.length) {
        showToast(`${ok.length} cerrada(s). No se pudo: ${fallas.map((f) => `${labelCorto(f.viernes)} (${f.mensaje})`).join(', ')}`, 'error');
      } else {
        showToast(`${ok.length} semana${ok.length > 1 ? 's' : ''} cerrada${ok.length > 1 ? 's' : ''}, con detalle de productos y gastos`);
      }
      setPreview(null);
      firma.current = '';
      await onCerrado();
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Error al cerrar', 'error');
    } finally {
      setCerrando(false);
    }
  }

  const faltantes = (s: SemanaEstado) =>
    [
      !tienePedix(s) && 'Pedix',
      tienePedix(s) && !tieneCadetes(s) && 'cadetes',
      !tieneSueldos(s) && 'sueldos',
      !tienePublicidad(s) && 'Meta Ads',
    ].filter(Boolean) as string[];

  return (
    <section id="cierre" className="scroll-mt-24">
      <h2 className="font-display text-2xl text-text-primary">Cerrar semanas</h2>
      <p className="mb-3 text-sm text-text-secondary">
        Cierra cada semana igual que el botón del Dashboard: congela sus números y su detalle. Antes de confirmar ves el resultado de
        cada una.
      </p>

      {semanas.length === 0 ? (
        <Card>
          <EmptyState
            icon={<CalendarCheck className="h-6 w-6" />}
            title="Estás al día"
            description="No hay semanas terminadas sin cerrar."
          />
        </Card>
      ) : (
        <Card padded={false} className="overflow-hidden">
          <ul className="divide-y divide-border/60">
            {[...semanas].reverse().map((s) => {
              const falta = faltantes(s);
              return (
                <li key={s.viernes}>
                  <label className="flex cursor-pointer items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-alt">
                    <input
                      type="checkbox"
                      checked={!!sel[s.viernes]}
                      onChange={(e) => setSel((m) => ({ ...m, [s.viernes]: e.target.checked }))}
                      className="h-4 w-4 accent-[var(--color-gold-dark)]"
                    />
                    <span className="flex-1">
                      <span className="block font-semibold text-text-primary">{labelCorto(s.viernes)}</span>
                      <span className="block text-xs text-text-muted">{s.pedidos} pedidos · {s.viajes} viajes</span>
                    </span>
                    {falta.length === 0 ? (
                      <Badge color="green">Completa</Badge>
                    ) : (
                      <span className="text-right text-xs text-negative">Falta {falta.join(', ')}</span>
                    )}
                  </label>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface-alt px-4 py-3">
            <p className="text-xs text-text-muted">
              {elegidas.some((s) => !completa(s))
                ? 'Ojo: elegiste semanas incompletas. Cerradas no se pueden corregir.'
                : 'Solo se tildan solas las semanas completas.'}
            </p>
            <Button onClick={revisar} loading={revisando} disabled={elegidas.length === 0}>
              Revisar y cerrar {elegidas.length || ''}
            </Button>
          </div>
        </Card>
      )}

      <Modal
        open={!!preview}
        onClose={() => !cerrando && setPreview(null)}
        title={`Cerrar ${preview?.filter((p) => !p.yaCerrada).length ?? 0} semana(s)`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPreview(null)} disabled={cerrando}>
              Cancelar
            </Button>
            <Button variant="gold" onClick={confirmar} loading={cerrando} disabled={!preview?.some((p) => !p.yaCerrada)}>
              Confirmar cierre
            </Button>
          </>
        }
      >
        <p className="mb-3 text-sm text-text-secondary">
          Estos números quedan congelados. Si algo no cierra, cancelá y revisalo en el Dashboard.
        </p>
        <div className="max-h-[50vh] space-y-2 overflow-y-auto">
          {(preview || []).map((p) => (
            <div key={p.viernes} className="rounded-xl border border-border p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-text-primary">{labelCorto(p.viernes)}</p>
                {p.yaCerrada ? (
                  <Badge color="gray">Ya cerrada · se omite</Badge>
                ) : (
                  <span className={`text-sm font-semibold tabular-nums ${p.beneficioNeto >= 0 ? 'text-positive' : 'text-negative'}`}>
                    {formatARS(p.beneficioNeto)}
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-text-muted">
                {p.pedidos} pedidos · ventas {formatARS(p.ventas)} · margen neto {formatPercent(p.margenNeto)}
              </p>
              {p.advertencias.map((a, i) => (
                <p key={i} className="mt-1.5 rounded-lg bg-warning-bg px-2.5 py-1.5 text-xs text-warning">
                  {a}
                </p>
              ))}
            </div>
          ))}
        </div>
      </Modal>
    </section>
  );
}
