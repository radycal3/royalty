'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bike,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crown,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Info,
  Check,
} from 'lucide-react';
import {
  obtenerConfigCadetes,
  obtenerSemanaCadetes,
  obtenerHistorialSemanas,
  obtenerViajesTienda,
  obtenerViernesActual,
  guardarSemanaCadetes,
  type ConfigCadetes,
  type SemanaCadetes,
  type SemanaHistorial,
  type FilaCadete,
} from './actions';
import { formatARS } from '@/lib/utils/format';
import CargaRapida, { type ItemCargaRapida } from './CargaRapida';
import type { ResultadoSemana } from './carga-rapida-actions';
import { Button, EmptyState, PageHeader, Skeleton, StatCard, useToast } from '@/components/ui';

// ─── Helpers ─────────────────────────────────────────────────────────────

const DIAS = ['Vie', 'Sáb', 'Dom'] as const;
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function sumarDias(fecha: string, dias: number): string {
  const d = new Date(fecha + 'T12:00:00');
  d.setDate(d.getDate() + dias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dia(fecha: string) {
  return new Date(fecha + 'T12:00:00').getDate();
}

function labelSemana(viernes: string) {
  const v = new Date(viernes + 'T12:00:00');
  const d = new Date(sumarDias(viernes, 2) + 'T12:00:00');
  return v.getMonth() === d.getMonth()
    ? `${v.getDate()}–${d.getDate()} ${MESES[v.getMonth()]}`
    : `${v.getDate()} ${MESES[v.getMonth()]} – ${d.getDate()} ${MESES[d.getMonth()]}`;
}

function parseViajes(raw: string | undefined): number | null {
  if (raw == null || raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

function iniciales(nombre: string) {
  return nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((x) => x[0]?.toUpperCase())
    .join('');
}

// Noche que más probablemente se esté cargando: la de hoy si cae en el finde,
// si no el viernes (de lunes a jueves se carga el finde que pasó, desde el principio).
function nocheSugerida(noches: [string, string, string]): 0 | 1 | 2 {
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
  const i = noches.indexOf(hoy);
  return i >= 0 ? (i as 0 | 1 | 2) : 0;
}

type Borrador = Record<string, [string, string, string]>; // equipoId → valores de las 3 noches

function borradorDesde(semana: SemanaCadetes): Borrador {
  const b: Borrador = {};
  for (const f of semana.filas) {
    b[f.equipoId] = f.noches.map((c) => (c ? String(c.viajes) : '')) as [string, string, string];
  }
  return b;
}

// Pago / Royals de una celda según el valor tipeado. Si la jornada ya existía
// usa SUS valores congelados (igual que el servidor); si es nueva, la config vigente.
function calcularCelda(fila: FilaCadete, idx: number, viajes: number | null, config: ConfigCadetes) {
  if (!viajes || viajes <= 0) return { pago: 0, empresa: 0, royals: 0, alMinimo: false };
  const ex = fila.noches[idx];
  const base = ex ? ex.baseMinimaUsada : config.cadeteBaseMinima;
  const valor = ex ? ex.valorViajeUsado : config.cadeteValorViaje;
  const umbral = ex ? ex.viajesPorRoyalUsado : config.viajesPorRoyal;
  const empresa = ex ? ex.costoEmpresa : config.costoEmpresaCadete;
  const porViajes = viajes * valor;
  return {
    pago: Math.max(base, porViajes),
    empresa,
    royals: umbral && umbral > 0 ? Math.floor(viajes / umbral) : 0,
    alMinimo: porViajes < base,
  };
}

// ─── Coronitas ───────────────────────────────────────────────────────────

function Coronas({ n }: { n: number }) {
  if (n <= 0) return <span className="text-text-muted/50">—</span>;
  if (n > 3) {
    return (
      <span className="inline-flex items-center gap-1 font-semibold text-brand">
        <Crown className="h-3.5 w-3.5 fill-gold text-gold-dark" />×{n}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-0.5">
      {Array.from({ length: n }).map((_, i) => (
        <Crown
          key={i}
          className="h-3.5 w-3.5 fill-gold text-gold-dark animate-scale-in"
          style={{ animationDelay: `${i * 60}ms` }}
        />
      ))}
    </span>
  );
}

// ─── Página ──────────────────────────────────────────────────────────────

export default function CadetesPage() {
  const { show: showToast, Toast } = useToast();

  const [config, setConfig] = useState<ConfigCadetes | null>(null);
  const [viernes, setViernes] = useState<string | null>(null);
  const [viernesHoy, setViernesHoy] = useState<string | null>(null);
  const [semana, setSemana] = useState<SemanaCadetes | null>(null);
  const [historial, setHistorial] = useState<SemanaHistorial[]>([]);
  const [borrador, setBorrador] = useState<Borrador>({});
  const [agregados, setAgregados] = useState<Set<string>>(new Set());
  const [mostrarOtros, setMostrarOtros] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [cargando, setCargando] = useState(true);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const reqId = useRef(0);
  const mostrarError = useCallback((m: string) => showToast(m, 'error'), [showToast]);
  const gridRef = useRef<HTMLDivElement>(null);

  // Carga inicial: config + semana por defecto
  useEffect(() => {
    (async () => {
      try {
        const [cfg, v] = await Promise.all([obtenerConfigCadetes(), obtenerViernesActual()]);
        setConfig(cfg);
        setViernesHoy(v);
        // ?semana=YYYY-MM-DD (viernes) abre directo esa semana — lo usa
        // "Ponerse al día" para saltar a la semana que falta.
        const pedida = new URLSearchParams(window.location.search).get('semana');
        const valida =
          !!pedida && /^\d{4}-\d{2}-\d{2}$/.test(pedida) && new Date(pedida + 'T12:00:00').getDay() === 5 && pedida <= v;
        setViernes(valida ? pedida : v);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Error al cargar la configuración');
        setCargando(false);
      }
    })();
  }, []);

  const cargarSemana = useCallback(async (v: string) => {
    const id = ++reqId.current;
    setCargando(true);
    setError(null);
    try {
      const [s, h] = await Promise.all([obtenerSemanaCadetes(v), obtenerHistorialSemanas(v, 8)]);
      if (id !== reqId.current) return;
      setSemana(s);
      setHistorial(h);
      setBorrador(borradorDesde(s));
      setAgregados(new Set());
      setMostrarOtros(false);
      setBusqueda('');
    } catch (e) {
      if (id !== reqId.current) return;
      setError(e instanceof Error ? e.message : 'Error al cargar la semana');
    } finally {
      if (id === reqId.current) setCargando(false);
    }
  }, []);

  useEffect(() => {
    if (viernes) cargarSemana(viernes);
  }, [viernes, cargarSemana]);

  // ── Derivados ────────────────────────────────────────────────────────

  const cambios = useMemo(() => {
    if (!semana) return 0;
    let n = 0;
    for (const f of semana.filas) {
      const b = borrador[f.equipoId];
      if (!b) continue;
      f.noches.forEach((c, i) => {
        if ((c ? c.viajes : 0) !== (parseViajes(b[i]) ?? 0)) n++;
      });
    }
    return n;
  }, [semana, borrador]);

  const hayCambios = cambios > 0;

  // Filas visibles: con carga, frecuentes o agregadas a mano.
  const { visibles, otros } = useMemo(() => {
    const vis: FilaCadete[] = [];
    const resto: FilaCadete[] = [];
    for (const f of semana?.filas || []) {
      const tieneValor = borrador[f.equipoId]?.some((x) => x.trim() !== '');
      if (f.frecuente || agregados.has(f.equipoId) || tieneValor) vis.push(f);
      else resto.push(f);
    }
    return { visibles: vis, otros: resto };
  }, [semana, borrador, agregados]);

  const preview = useMemo(() => {
    const porNoche = [0, 1, 2].map(() => ({ cadetes: 0, viajes: 0, royals: 0 }));
    const porFila = new Map<string, { viajes: number; royals: number; pago: number; celdas: ReturnType<typeof calcularCelda>[] }>();
    let pagos = 0;
    let empresa = 0;
    let royals = 0;
    let viajesTot = 0;
    if (!semana || !config) return { porNoche, porFila, pagos, empresa, royals, viajes: 0, costoRoyals: 0, total: 0 };
    for (const f of semana.filas) {
      const b = borrador[f.equipoId] || ['', '', ''];
      const celdas = [0, 1, 2].map((i) => calcularCelda(f, i, parseViajes(b[i]), config));
      let v = 0;
      let r = 0;
      let p = 0;
      celdas.forEach((c, i) => {
        const viajes = parseViajes(b[i]) || 0;
        if (viajes > 0) {
          porNoche[i].cadetes++;
          porNoche[i].viajes += viajes;
          porNoche[i].royals += c.royals;
        }
        v += viajes;
        r += c.royals;
        p += c.pago;
        empresa += c.empresa;
      });
      pagos += p;
      royals += r;
      viajesTot += v;
      porFila.set(f.equipoId, { viajes: v, royals: r, pago: p, celdas });
    }
    // Costo de Royals: el real ya registrado + la diferencia valuada al costo de hoy.
    const delta = royals - semana.resumen.royals;
    const costoRoyals = Math.max(0, semana.resumen.costoRoyals + delta * (config.costoRoyalEstimado ?? 0));
    return { porNoche, porFila, pagos, empresa, royals, viajes: viajesTot, costoRoyals, total: pagos + empresa + costoRoyals };
  }, [semana, borrador, config]);

  // Avisar si se va con cambios sin guardar
  useEffect(() => {
    if (!hayCambios) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [hayCambios]);

  // ── Acciones ─────────────────────────────────────────────────────────

  function setCelda(equipoId: string, idx: number, valor: string) {
    const limpio = valor.replace(/[^\d]/g, '').slice(0, 3);
    setBorrador((prev) => {
      const nuevo = [...(prev[equipoId] || ['', '', ''])] as [string, string, string];
      nuevo[idx] = limpio;
      return { ...prev, [equipoId]: nuevo };
    });
  }

  function irASemana(v: string) {
    if (v === viernes) return;
    if (hayCambios && !window.confirm('Tenés cambios sin guardar en esta semana. ¿Descartarlos?')) return;
    setViernes(v);
  }

  function descartar() {
    if (!semana) return;
    setBorrador(borradorDesde(semana));
    setAgregados(new Set());
  }

  // Carga rápida: vuelca los viajes interpretados en el borrador. Si se
  // crearon o reactivaron cadetes, relee la semana para que tengan su fila.
  async function aplicarCargaRapida(items: ItemCargaRapida[], resumen: { creados: string[]; reactivados: string[] }) {
    if (!semana || !viernes) return;
    let filas = semana.filas;
    if (items.some((it) => !filas.some((f) => f.equipoId === it.equipoId))) {
      const s = await obtenerSemanaCadetes(viernes);
      filas = s.filas;
      setSemana(s);
    }
    const base = borradorDesde({ ...semana, filas });
    setBorrador((prev) => {
      const nuevo: Borrador = { ...base, ...prev };
      for (const it of items) {
        const fila = [...(nuevo[it.equipoId] || ['', '', ''])] as [string, string, string];
        fila[it.noche] = String(it.viajes);
        nuevo[it.equipoId] = fila;
      }
      return nuevo;
    });
    setAgregados((prev) => {
      const n = new Set(prev);
      for (const it of items) n.add(it.equipoId);
      return n;
    });
    const extras = [
      resumen.creados.length ? `alta de ${resumen.creados.join(', ')}` : '',
      resumen.reactivados.length ? `reactivados: ${resumen.reactivados.join(', ')}` : '',
    ].filter(Boolean);
    showToast(`${items.length} cargas pasadas a la grilla${extras.length ? ` (${extras.join(' · ')})` : ''}. Revisá y tocá Guardar semana.`);
  }

  function agregarCadete(id: string) {
    setAgregados((prev) => new Set(prev).add(id));
    setBusqueda('');
    requestAnimationFrame(() => {
      gridRef.current?.querySelector<HTMLInputElement>(`input[data-cadete="${id}"][data-col="0"]`)?.focus();
    });
  }

  async function traerDeTienda() {
    if (!viernes || !semana) return;
    try {
      const datos = await obtenerViajesTienda(viernes);
      if (datos.length === 0) {
        showToast('No hay pedidos entregados por cadetes en la tienda para esta semana', 'error');
        return;
      }
      const conocidos = new Set(semana.filas.map((f) => f.equipoId));
      const faltan = datos.filter((d) => !conocidos.has(d.equipoId));
      setBorrador((prev) => {
        const nuevo = { ...prev };
        for (const d of datos) {
          if (!conocidos.has(d.equipoId)) continue;
          const fila = [...(nuevo[d.equipoId] || ['', '', ''])] as [string, string, string];
          fila[d.noche] = String(d.viajes);
          nuevo[d.equipoId] = fila;
        }
        return nuevo;
      });
      setAgregados((prev) => {
        const n = new Set(prev);
        for (const d of datos) if (conocidos.has(d.equipoId)) n.add(d.equipoId);
        return n;
      });
      const total = datos.reduce((a, d) => a + d.pedidos, 0);
      showToast(
        `Precargados ${total} envíos de la tienda. Revisá y tocá Guardar semana.` +
          (faltan.length ? ` (${faltan.map((f) => f.nombre).join(', ')} no figura como cadete en Equipo)` : '')
      );
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'No se pudieron traer los viajes', 'error');
    }
  }

  // Carga rápida con fechas: ya se guardó semana por semana en el servidor.
  async function alGuardarSemanas(resultados: ResultadoSemana[], resumen: { creados: string[]; reactivados: string[] }) {
    const ok = resultados.filter((r) => r.ok);
    const mal = resultados.filter((r) => !r.ok);
    const altas = resumen.creados.length ? ` · alta de ${resumen.creados.join(', ')}` : '';
    const textoOk = ok.length
      ? `${ok.length} semana${ok.length === 1 ? '' : 's'} guardada${ok.length === 1 ? '' : 's'}: ` +
        ok.map((r) => `${labelSemana(r.viernes)} (${r.mensaje})`).join(' · ') +
        altas
      : '';
    if (mal.length) {
      const textoMal = `No se guardó ${mal.map((r) => `${labelSemana(r.viernes)}: ${r.mensaje}`).join(' · ')}`;
      showToast(textoOk ? `${textoMal}. ${textoOk}` : textoMal, 'error');
    } else if (textoOk) {
      showToast(textoOk);
    }
    if (viernes) await cargarSemana(viernes);
  }

  async function guardar() {
    if (!semana || !viernes || guardando) return;
    setGuardando(true);
    try {
      const filas = semana.filas
        .filter((f) => borrador[f.equipoId])
        .map((f) => ({
          equipoId: f.equipoId,
          viajes: borrador[f.equipoId].map((x) => parseViajes(x)) as [number | null, number | null, number | null],
        }));
      const res = await guardarSemanaCadetes(viernes, filas);
      if (!res.ok) {
        showToast(res.mensaje, 'error');
        return;
      }
      const partes = [];
      if (res.insertadas) partes.push(`${res.insertadas} nuevas`);
      if (res.actualizadas) partes.push(`${res.actualizadas} corregidas`);
      if (res.eliminadas) partes.push(`${res.eliminadas} borradas`);
      showToast(
        `Semana guardada${partes.length ? ` · ${partes.join(', ')}` : ''}${
          res.royalsSemana ? ` · ${res.royalsSemana} Royal${res.royalsSemana === 1 ? '' : 's'} para los cadetes` : ''
        }`
      );
      await cargarSemana(viernes);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Error al guardar', 'error');
    } finally {
      setGuardando(false);
    }
  }

  // Navegación con teclado entre celdas
  function onKeyCelda(e: React.KeyboardEvent<HTMLInputElement>, row: number, col: number) {
    const mover = (r: number, c: number) => {
      const el = gridRef.current?.querySelector<HTMLInputElement>(`input[data-row="${r}"][data-col="${c}"]`);
      if (el) {
        e.preventDefault();
        el.focus();
        el.select();
      }
    };
    const input = e.currentTarget;
    const todoSeleccionado = input.selectionStart === 0 && input.selectionEnd === input.value.length;
    if (e.key === 'Enter' || e.key === 'ArrowDown') mover(row + 1, col);
    else if (e.key === 'ArrowUp') mover(row - 1, col);
    else if (e.key === 'ArrowRight' && (todoSeleccionado || (input.selectionStart ?? 0) >= input.value.length)) mover(row, col + 1);
    else if (e.key === 'ArrowLeft' && (todoSeleccionado || (input.selectionStart ?? 0) === 0)) mover(row, col - 1);
    else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (hayCambios && !semana?.cerrada) guardar();
    }
  }

  const otrosFiltrados = useMemo(() => {
    const t = busqueda.trim().toLowerCase();
    return t ? otros.filter((f) => f.nombre.toLowerCase().includes(t)) : otros;
  }, [otros, busqueda]);

  const maxHist = Math.max(1, ...historial.map((h) => h.costoTotal));
  const cerrada = !!semana?.cerrada;

  // ── Render ───────────────────────────────────────────────────────────

  return (
    <div className="space-y-6 pb-28">
      <PageHeader
        eyebrow="Carga semanal"
        title="Cadetes"
        description="Cargá los viajes de viernes, sábado y domingo de una sola vez. El pago con base mínima y las Royals de premio se calculan solos, noche por noche."
        actions={
          <div className="flex items-center gap-1 rounded-2xl border border-border bg-surface p-1 shadow-[var(--shadow-card)]">
            <button
              onClick={() => viernes && irASemana(sumarDias(viernes, -7))}
              aria-label="Semana anterior"
              className="rounded-xl p-2 text-text-secondary transition-colors hover:bg-surface-alt hover:text-text-primary"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <div className="min-w-[132px] px-2 text-center">
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-text-muted">Semana</p>
              <p className="text-sm font-semibold text-text-primary">{viernes ? labelSemana(viernes) : '—'}</p>
            </div>
            <button
              onClick={() => viernes && irASemana(sumarDias(viernes, 7))}
              disabled={!!viernes && !!viernesHoy && viernes >= viernesHoy}
              aria-label="Semana siguiente"
              className="rounded-xl p-2 text-text-secondary transition-colors hover:bg-surface-alt hover:text-text-primary disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            {viernesHoy && viernes !== viernesHoy && (
              <button
                onClick={() => irASemana(viernesHoy)}
                className="ml-1 rounded-xl px-3 py-2 text-xs font-semibold text-brand transition-colors hover:bg-gold-bg"
              >
                Actual
              </button>
            )}
          </div>
        }
      />

      {error && (
        <div className="rounded-2xl border border-negative/20 bg-negative-bg px-4 py-3 text-sm text-negative">{error}</div>
      )}

      {/* ── Resumen de costo ─────────────────────────────────────────── */}
      {cargando && !semana ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className={`h-[104px] rounded-2xl ${i === 0 ? 'col-span-2 lg:col-span-1' : ''}`} />
          ))}
        </div>
      ) : semana && config ? (
        <div className={`grid grid-cols-2 gap-3 lg:grid-cols-5 stagger transition-opacity ${cargando ? 'opacity-60' : ''}`}>
          <div className="col-span-2 lg:col-span-1">
            <StatCard
              emphasis
              label="Costo cadetería"
              value={formatARS(preview.total)}
              hint={hayCambios ? 'Vista previa con tus cambios' : `${semana.resumen.jornadas} jornadas cargadas`}
              icon={<Bike className="h-4 w-4" />}
            />
          </div>
          <StatCard label="Pago a cadetes" value={formatARS(preview.pagos)} hint={`${preview.viajes} viajes`} />
          <StatCard label="Empresa" value={formatARS(preview.empresa)} hint={`${formatARS(config.costoEmpresaCadete)} por cadete/noche`} />
          <StatCard
            label="Royals de premio"
            tone="gold"
            value={formatARS(preview.costoRoyals)}
            hint={
              <span className="inline-flex items-center gap-1.5">
                <Crown className="h-3 w-3 fill-gold text-gold-dark" />
                {preview.royals} {preview.royals === 1 ? 'Royal' : 'Royals'}
                {config.costoRoyalEstimado ? ` · ~${formatARS(config.costoRoyalEstimado)} c/u` : ''}
              </span>
            }
            icon={<Crown className="h-4 w-4" />}
          />
          <StatCard
            label="Costo por viaje"
            value={preview.viajes > 0 ? formatARS(preview.total / preview.viajes) : '—'}
            hint="Todo incluido"
          />
        </div>
      ) : null}

      {/* ── Regla del premio ─────────────────────────────────────────── */}
      {config && (
        <div className="flex flex-col gap-3 rounded-2xl border border-gold/30 bg-gradient-to-r from-gold-bg via-surface to-surface px-5 py-4 sm:flex-row sm:items-center">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-ink text-gold shadow-[0_6px_16px_-6px_rgb(21_18_14/0.5)]">
            <Sparkles className="h-5 w-5" />
          </span>
          <div className="text-sm leading-relaxed text-text-secondary">
            <span className="font-semibold text-text-primary">Premio Royal:</span> por cada{' '}
            <strong className="text-text-primary">{config.viajesPorRoyal} viajes en una noche</strong>, el cadete gana una{' '}
            {config.productoRoyal?.nombre ?? 'Royal simple'} gratis ({config.viajesPorRoyal}–{config.viajesPorRoyal * 2 - 1} viajes = 1,{' '}
            {config.viajesPorRoyal * 2}–{config.viajesPorRoyal * 3 - 1} = 2…). Su costo se suma al de cadetería como renglón propio y el stock la
            descuenta sola.
            {!config.productoRoyal && (
              <span className="mt-1 block font-medium text-warning">Falta elegir el producto en Configuración → Productos de consumo.</span>
            )}
          </div>
        </div>
      )}

      {semana && config && !cerrada && (
        <CargaRapida
          noches={semana.noches}
          nocheDefault={nocheSugerida(semana.noches)}
          hayCambiosGrilla={hayCambios}
          onAplicar={aplicarCargaRapida}
          onGuardadoSemanas={alGuardarSemanas}
          onError={mostrarError}
        />
      )}

      {cerrada && (
        <div className="flex items-start gap-3 rounded-2xl border border-border bg-surface-sunken/60 px-5 py-4 text-sm text-text-secondary">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" />
          <span>
            <strong className="text-text-primary">Semana cerrada.</strong> Los números ya están congelados en el cierre. Para corregir cadetes,
            reabrí la semana desde el Dashboard.
          </span>
        </div>
      )}

      {semana && !cerrada && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface px-5 py-3 shadow-[var(--shadow-card)]">
          <p className="text-sm text-text-secondary">
            <strong className="text-text-primary">¿Usaron la tienda propia?</strong> Traé los viajes de cada cadete según las zonas que entregó.
          </p>
          <Button variant="secondary" size="sm" onClick={traerDeTienda}>
            <Bike className="h-4 w-4" /> Traer viajes de la tienda
          </Button>
        </div>
      )}

      {/* ── Grilla ───────────────────────────────────────────────────── */}
      <div className="overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--shadow-card)]" ref={gridRef}>
        {cargando && !semana ? (
          <div className="space-y-3 p-6">
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-11" />
            ))}
          </div>
        ) : !semana || !config ? null : semana.filas.length === 0 ? (
          <EmptyState
            icon={<Bike />}
            title="No hay cadetes cargados"
            description="Dalos de alta en Equipo con el rol “cadete” y van a aparecer acá."
          />
        ) : (
          <div className={`transition-opacity ${cargando ? 'opacity-50' : ''}`}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[540px] text-sm">
                <thead>
                  <tr className="border-b border-border bg-surface-alt/60">
                    <th className="sticky left-0 z-10 bg-surface-alt px-4 py-3 text-left sm:px-5">Cadete</th>
                    {semana.noches.map((n, i) => (
                      <th key={n} className="w-[88px] px-1 py-3 text-center">
                        <span className="block">{DIAS[i]}</span>
                        <span className="block text-[10px] font-medium normal-case tracking-normal text-text-muted/80">{dia(n)}</span>
                      </th>
                    ))}
                    <th className="w-16 px-2 py-3 text-right">Viajes</th>
                    <th className="w-24 px-2 py-3 text-center">Royals</th>
                    <th className="hidden w-32 px-4 py-3 text-right sm:table-cell sm:px-5">Pago</th>
                  </tr>
                </thead>
                <tbody>
                  {visibles.map((f, row) => {
                    const b = borrador[f.equipoId] || ['', '', ''];
                    const p = preview.porFila.get(f.equipoId);
                    return (
                      <tr key={f.equipoId} className="group border-b border-border/60 last:border-0">
                        <td className="sticky left-0 z-10 bg-surface px-4 py-2 transition-colors group-hover:bg-[#fbfaf7] sm:px-5">
                          <div className="flex items-center gap-2.5">
                            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-surface-sunken text-[11px] font-semibold text-text-secondary ring-1 ring-inset ring-border">
                              {iniciales(f.nombre)}
                            </span>
                            <div className="min-w-0">
                              <p className="max-w-[140px] truncate font-medium text-text-primary sm:max-w-none">{f.nombre}</p>
                              {!f.activo ? (
                                <p className="text-[11px] text-text-muted">Inactivo</p>
                              ) : f.nochesRecientes > 0 ? (
                                <p className="text-[11px] text-text-muted">{f.nochesRecientes} noches en 6 sem.</p>
                              ) : (
                                <p className="text-[11px] text-text-muted">Agregado</p>
                              )}
                            </div>
                          </div>
                        </td>
                        {[0, 1, 2].map((i) => {
                          const original = f.noches[i]?.viajes ?? 0;
                          const actual = parseViajes(b[i]);
                          const sucio = original !== (actual ?? 0);
                          const celda = p?.celdas[i];
                          return (
                            <td key={i} className="px-1 py-2 text-center align-top">
                              <input
                                inputMode="numeric"
                                pattern="[0-9]*"
                                autoComplete="off"
                                aria-label={`Viajes de ${f.nombre} el ${DIAS[i]}`}
                                data-row={row}
                                data-col={i}
                                data-cadete={f.equipoId}
                                disabled={cerrada}
                                value={b[i]}
                                placeholder="·"
                                onChange={(e) => setCelda(f.equipoId, i, e.target.value)}
                                onKeyDown={(e) => onKeyCelda(e, row, i)}
                                onFocus={(e) => e.currentTarget.select()}
                                className={`h-10 w-full max-w-[72px] rounded-xl border text-center text-[15px] font-semibold tabular-nums transition-all placeholder:text-text-muted/40 focus:outline-none focus:ring-4 disabled:cursor-not-allowed disabled:bg-surface-alt disabled:text-text-muted ${
                                  sucio
                                    ? 'border-gold bg-gold-bg text-text-primary focus:ring-gold/20'
                                    : 'border-border bg-surface text-text-primary hover:border-border-strong focus:border-gold focus:ring-gold/15'
                                }`}
                              />
                              <div className="mt-1 h-4 text-[10px] leading-4">
                                {celda && actual ? (
                                  celda.royals > 0 ? (
                                    <span className="inline-flex items-center gap-0.5 font-semibold text-brand">
                                      <Crown className="h-2.5 w-2.5 fill-gold text-gold-dark" />
                                      {celda.royals > 1 ? `×${celda.royals}` : ''}
                                    </span>
                                  ) : celda.alMinimo ? (
                                    <span className="text-text-muted" title="Con estos viajes cobra la base mínima">
                                      base
                                    </span>
                                  ) : null
                                ) : null}
                              </div>
                            </td>
                          );
                        })}
                        <td className="px-2 py-2 text-right align-top">
                          <span className="inline-block pt-2.5 font-semibold tabular-nums text-text-primary">{p?.viajes || '—'}</span>
                        </td>
                        <td className="px-2 py-2 text-center align-top">
                          <span className="inline-flex pt-2.5">
                            <Coronas n={p?.royals || 0} />
                          </span>
                        </td>
                        <td className="hidden px-4 py-2 text-right align-top sm:table-cell sm:px-5">
                          <span className="inline-block pt-2.5 tabular-nums text-text-secondary">{p?.pago ? formatARS(p.pago) : '—'}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t border-border bg-surface-alt/60 text-xs">
                    <td className="sticky left-0 z-10 bg-surface-alt px-4 py-3 font-semibold uppercase tracking-[0.12em] text-text-muted sm:px-5">
                      Total noche
                    </td>
                    {preview.porNoche.map((n, i) => (
                      <td key={i} className="px-1 py-3 text-center">
                        <p className="font-semibold tabular-nums text-text-primary">{n.viajes || '—'}</p>
                        <p className="text-[10px] text-text-muted">
                          {n.cadetes} cad.{n.royals > 0 ? ` · ${n.royals} R` : ''}
                        </p>
                      </td>
                    ))}
                    <td className="px-2 py-3 text-right font-semibold tabular-nums text-text-primary">{preview.viajes || '—'}</td>
                    <td className="px-2 py-3 text-center">
                      <Coronas n={preview.royals} />
                    </td>
                    <td className="hidden px-4 py-3 text-right font-semibold tabular-nums text-text-primary sm:table-cell sm:px-5">
                      {formatARS(preview.pagos)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Otros cadetes activos */}
            {!cerrada && otros.length > 0 && (
              <div className="border-t border-border">
                <button
                  onClick={() => setMostrarOtros((v) => !v)}
                  className="flex w-full items-center gap-2 px-5 py-3.5 text-sm font-medium text-text-secondary transition-colors hover:bg-surface-alt/60 hover:text-text-primary"
                >
                  <Plus className="h-4 w-4 text-gold-dark" />
                  Sumar otro cadete
                  <span className="hidden text-text-muted sm:inline">({otros.length} sin noches recientes)</span>
                  <ChevronDown className={`ml-auto h-4 w-4 transition-transform duration-300 ${mostrarOtros ? 'rotate-180' : ''}`} />
                </button>
                {mostrarOtros && (
                  <div className="animate-fade-in px-5 pb-5">
                    <div className="relative mb-3 max-w-sm">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
                      <input
                        autoFocus
                        value={busqueda}
                        onChange={(e) => setBusqueda(e.target.value)}
                        placeholder="Buscar por nombre…"
                        className="w-full rounded-xl border border-border bg-surface py-2 pl-9 pr-3 text-sm focus:border-gold focus:outline-none focus:ring-4 focus:ring-gold/15"
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {otrosFiltrados.slice(0, 40).map((f) => (
                        <button
                          key={f.equipoId}
                          onClick={() => agregarCadete(f.equipoId)}
                          className="inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-3 py-1.5 text-[13px] text-text-secondary transition-all hover:-translate-y-px hover:border-gold hover:bg-gold-bg hover:text-text-primary"
                        >
                          <Plus className="h-3 w-3" />
                          {f.nombre}
                        </button>
                      ))}
                      {otrosFiltrados.length === 0 && <p className="text-sm text-text-muted">Nadie con ese nombre.</p>}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {!cerrada && semana && semana.filas.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="hidden items-center gap-2 text-xs text-text-muted sm:flex">
            <Info className="h-3.5 w-3.5" />
            Enter o ↓ baja de fila · ← → cambian de noche · ⌘S guarda · Borrar el número elimina esa noche.
          </p>
          {!hayCambios && semana.resumen.jornadas > 0 && (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-positive">
              <Check className="h-3.5 w-3.5" />
              Todo guardado
            </span>
          )}
        </div>
      )}

      {/* ── Historial ────────────────────────────────────────────────── */}
      {historial.length > 0 && viernes && (
        <div className="rounded-2xl border border-border bg-surface p-5 sm:p-6">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl text-text-primary">Últimas 8 semanas</h2>
              <p className="text-sm text-text-muted">Costo de cadetería por semana. Tocá una barra para abrirla.</p>
            </div>
            <div className="flex items-center gap-4 text-xs text-text-secondary">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-ink" />
                Cadetes
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-border-strong" />
                Empresa
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-gold" />
                Royals
              </span>
            </div>
          </div>
          <div className="grid h-48 grid-cols-8 items-end gap-2 sm:gap-4">
            {historial.map((h) => {
              const alto = (h.costoTotal / maxHist) * 100;
              const actual = h.viernes === viernes;
              return (
                <button
                  key={h.viernes}
                  onClick={() => irASemana(h.viernes)}
                  className="group flex h-full flex-col items-center justify-end gap-2"
                  title={`${labelSemana(h.viernes)} · ${formatARS(h.costoTotal)} · ${h.viajes} viajes · ${h.royals} Royals`}
                >
                  <span
                    className={`text-[10px] font-semibold tabular-nums transition-colors ${
                      actual ? 'text-text-primary' : 'text-text-muted group-hover:text-text-primary'
                    }`}
                  >
                    {h.costoTotal > 0 ? `${Math.round(h.costoTotal / 1000)}k` : ''}
                  </span>
                  <div
                    className={`flex w-full max-w-[44px] flex-col-reverse overflow-hidden rounded-lg transition-all duration-500 group-hover:-translate-y-0.5 ${
                      actual ? 'ring-2 ring-gold ring-offset-2' : ''
                    } ${h.costoTotal === 0 ? 'bg-surface-sunken' : ''}`}
                    style={{ height: `${Math.max(alto, 3)}%` }}
                  >
                    {h.costoTotal > 0 && (
                      <>
                        <div className="bg-ink" style={{ height: `${(h.pagosCadetes / h.costoTotal) * 100}%` }} />
                        <div className="bg-border-strong" style={{ height: `${(h.costoEmpresa / h.costoTotal) * 100}%` }} />
                        <div className="bg-gold" style={{ height: `${(h.costoRoyals / h.costoTotal) * 100}%` }} />
                      </>
                    )}
                  </div>
                  <span className={`text-[11px] ${actual ? 'font-semibold text-text-primary' : 'text-text-muted'}`}>
                    {dia(h.viernes)}/{new Date(h.viernes + 'T12:00:00').getMonth() + 1}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Barra de guardado ────────────────────────────────────────── */}
      <div
        className={`fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-4 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] lg:pl-64 print:hidden ${
          hayCambios && !cerrada ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-[120%] opacity-0'
        }`}
      >
        <div className="flex w-full max-w-2xl items-center gap-3 rounded-2xl bg-ink px-4 py-3 text-white shadow-[var(--shadow-pop)] ring-1 ring-white/10 sm:px-5">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-gold opacity-60" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-gold" />
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <p className="text-sm font-medium">
              {cambios} {cambios === 1 ? 'cambio' : 'cambios'} sin guardar
            </p>
            <p className="truncate text-xs text-white/55">
              Semana: {formatARS(preview.total)}
              {preview.royals > 0 ? ` · ${preview.royals} Royals` : ''}
            </p>
          </div>
          <button
            onClick={descartar}
            className="inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-sm text-white/65 transition-colors hover:bg-white/10 hover:text-white"
          >
            <RotateCcw className="h-4 w-4" />
            <span className="hidden sm:inline">Descartar</span>
          </button>
          <Button variant="gold" onClick={guardar} loading={guardando}>
            {!guardando && <Save className="h-4 w-4" />}
            Guardar semana
          </Button>
        </div>
      </div>

      <Toast />
    </div>
  );
}
