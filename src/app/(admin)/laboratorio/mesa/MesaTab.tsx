'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Send,
  Users,
  Repeat,
  Trash2,
  Square,
  RotateCcw,
  CalendarClock,
  ClipboardCheck,
  Sparkles,
  Clock,
  CircleDollarSign,
  ChevronRight,
  History,
} from 'lucide-react';
import { Button, useToast } from '@/components/ui';
import { ASIENTOS_DEFECTO } from '@/lib/mesa/asientos';
import {
  convocarMesa,
  convocarRevision,
  obtenerSesionMesa,
  listarSesionesMesa,
  hablarALaMesa,
  otraRondaDeDebate,
  reintentarSesion,
  cancelarSesion,
  eliminarSesion,
  aprobarPropuesta,
  descartarPropuesta,
  obtenerSeguimientoMesa,
  guardarAutoSemanal,
  guardarTopeMesa,
  type SesionVista,
  type SesionResumen,
  type DecisionMesa,
  type IntervencionVista,
} from '../mesa-actions';
import { Acta, Avatar, FASES, MensajeLucas, MesaRedonda, TarjetaIntervencion, TarjetaPropuesta, infoAsiento, type EstadoAsiento } from './MesaUI';
import Markdown from '../Markdown';

const SUGERENCIAS = [
  '¿Cómo llegamos al punto de equilibrio todas las semanas?',
  '¿Sigo con la promo 2x1 o la cambio por otra?',
  '¿Qué hamburguesa nueva conviene sacar con lo que ya compramos?',
  '¿Cómo bajo el costo de cadetería sin empeorar las entregas?',
  '¿Subo precios? ¿Cuáles y cuánto?',
  'Plan para vender más en diciembre y las fiestas',
];

export default function MesaTab() {
  const [sesionId, setSesionId] = useState<string | null>(null);
  return sesionId ? (
    <SesionEnVivo id={sesionId} onVolver={() => setSesionId(null)} onAbrir={setSesionId} />
  ) : (
    <InicioMesa onAbrir={setSesionId} />
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// Inicio
// ═══════════════════════════════════════════════════════════════════════════

function InicioMesa({ onAbrir }: { onAbrir: (id: string) => void }) {
  const { show, Toast } = useToast();
  const [tema, setTema] = useState('');
  const [fuera, setFuera] = useState<Set<string>>(new Set());
  const [convocando, setConvocando] = useState(false);
  const [eleccionAuto, setEleccionAuto] = useState(true);
  const [modelo, setModelo] = useState<'opus' | 'sonnet'>('opus');
  const [topeTxt, setTopeTxt] = useState('');
  const [sesiones, setSesiones] = useState<SesionResumen[] | null>(null);
  const [seg, setSeg] = useState<Awaited<ReturnType<typeof obtenerSeguimientoMesa>> | null>(null);
  const [revisando, setRevisando] = useState(false);

  useEffect(() => {
    listarSesionesMesa().then(setSesiones).catch(() => setSesiones([]));
    obtenerSeguimientoMesa()
      .then((r) => {
        setSeg(r);
        setModelo(r.modelo);
        setTopeTxt(String(r.topeUsd));
      })
      .catch(() => {});
  }, []);

  const asientos = ASIENTOS_DEFECTO.filter((a) => !fuera.has(a));
  const estados: Record<string, EstadoAsiento> = Object.fromEntries(ASIENTOS_DEFECTO.map((a) => [a, fuera.has(a) ? 'fuera' : 'esperando']));

  async function convocar() {
    setConvocando(true);
    const r = await convocarMesa({ tema, asientos, eleccionAuto, modelo });
    setConvocando(false);
    if ('error' in r) return show(r.error, 'error');
    onAbrir(r.id);
  }

  async function revisar() {
    setRevisando(true);
    const r = await convocarRevision();
    setRevisando(false);
    if ('error' in r) return show(r.error, 'error');
    onAbrir(r.id);
  }

  const costoProm = useMemo(() => {
    const t = (sesiones || []).filter((s) => s.estado === 'terminada' && s.costoUsd > 0);
    return t.length ? t.reduce((a, s) => a + s.costoUsd, 0) / t.length : null;
  }, [sesiones]);
  // Estimación según quiénes se sientan y el modelo (medido en la prueba real)
  const sentados = eleccionAuto ? Math.min(6, asientos.length) : asientos.length;
  const porTurno = modelo === 'sonnet' ? 0.055 : 0.11;
  const estimado = 0.45 + sentados * porTurno * 2.6;
  const tope = seg?.topeUsd ?? 2;

  return (
    <div className="space-y-6">
      {/* Hero: la mesa */}
      <section className="relative overflow-hidden rounded-[28px] border border-border bg-[radial-gradient(ellipse_at_top,#fffaf0_0%,#ffffff_55%)] px-4 pb-6 pt-5 shadow-[0_24px_60px_-36px_rgb(21_18_14/0.45)] sm:px-8 sm:pt-7">
        <div className="mx-auto max-w-2xl text-center">
          <p className="text-[11px] font-semibold uppercase tracking-[0.24em] text-gold-dark">Mesa de socios</p>
          <h2 className="mt-1 font-display text-[28px] leading-tight text-text-primary sm:text-[34px]">Sentate con tus especialistas</h2>
          <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-text-secondary">
            Nueve especialistas leen los números reales de Royalty, los analizan cada uno desde su área, discuten entre ellos y te traen propuestas votadas. Vos
            intervenís cuando quieras y decidís.
          </p>
        </div>

        <div className="mt-4">
          <MesaRedonda
            asientos={ASIENTOS_DEFECTO}
            estados={estados}
            onToggle={(id) =>
              setFuera((f) => {
                const n = new Set(f);
                if (n.has(id)) n.delete(id);
                else n.add(id);
                return n;
              })
            }
          />
          <p className="mt-1 text-center text-[11px] text-text-muted">Tocá a alguien para sacarlo (o volver a sentarlo) en esta sesión.</p>
        </div>

        <div className="mx-auto mt-5 max-w-2xl">
          <label className="mb-1.5 block text-sm font-semibold text-text-primary" htmlFor="tema-mesa">
            ¿Qué querés decidir hoy?
          </label>
          <textarea
            id="tema-mesa"
            value={tema}
            onChange={(e) => setTema(e.target.value)}
            rows={3}
            maxLength={2000}
            placeholder="Ej.: Las semanas flojas perdemos plata. ¿Qué hacemos para que todas las semanas den ganancia? Estoy dispuesto a cambiar la carta, los precios o la cadetería."
            className="w-full resize-none rounded-2xl border border-border bg-surface px-4 py-3 text-[15px] leading-relaxed text-text-primary shadow-[inset_0_1px_2px_rgb(21_18_14/0.04)] outline-none transition focus:border-gold focus:ring-4 focus:ring-gold/15"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && tema.trim().length >= 8 && !convocando) convocar();
            }}
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {SUGERENCIAS.map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setTema(s)}
                className="rounded-full border border-border bg-surface px-3 py-1 text-xs text-text-secondary transition hover:border-gold hover:text-text-primary"
              >
                {s}
              </button>
            ))}
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <Opciones
              titulo="Quién se sienta"
              valor={eleccionAuto ? 'auto' : 'yo'}
              onChange={(v) => setEleccionAuto(v === 'auto')}
              opciones={[
                { v: 'auto', label: 'La presidenta elige', sub: '5 o 6 según el tema · recomendado' },
                { v: 'yo', label: 'Elijo yo', sub: `Los ${asientos.length} que dejaste en la mesa` },
              ]}
            />
            <Opciones
              titulo="Especialistas"
              valor={modelo}
              onChange={(v) => setModelo(v as 'opus' | 'sonnet')}
              opciones={[
                { v: 'opus', label: 'Opus', sub: 'Máxima calidad' },
                { v: 'sonnet', label: 'Sonnet', sub: 'La mitad de precio' },
              ]}
            />
          </div>
          <p className="mt-2 text-[11px] leading-snug text-text-muted">
            {eleccionAuto ? 'Valeria (finanzas), Andrés (datos) y Martín (abogado del diablo) van siempre; la presidenta suma 2 o 3 más según el tema. ' : ''}
            La presidenta usa siempre Opus para armar las propuestas y el acta.
          </p>
          <div className="mt-4 flex flex-col items-center gap-2 sm:flex-row sm:justify-between">
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3.5 w-3.5" /> 4 a 7 minutos
              </span>
              <span className="inline-flex items-center gap-1">
                <CircleDollarSign className="h-3.5 w-3.5" /> ~US$ {estimado.toFixed(2)} · tope US$ {tope.toFixed(2)}
              </span>
              <span className="inline-flex items-center gap-1">
                <Users className="h-3.5 w-3.5" /> {eleccionAuto ? '5 o 6' : asientos.length} + presidenta
              </span>
              {costoProm != null && <span>Promedio real: US$ {costoProm.toFixed(2)}</span>}
            </p>
            <Button variant="gold" size="lg" onClick={convocar} loading={convocando} disabled={tema.trim().length < 8 || asientos.length < 3}>
              <Sparkles className="h-4 w-4" /> Convocar a la mesa
            </Button>
          </div>
          {convocando && <p className="mt-2 text-center text-xs text-text-muted">Preparando los números del negocio para la mesa…</p>}
        </div>
      </section>

      {/* Seguimiento */}
      {seg && (seg.paraRevisar.length > 0 || seg.enCurso.length > 0 || seg.evaluadas.length > 0) && (
        <section className="space-y-3">
          <TituloSeccion icono={<ClipboardCheck className="h-4 w-4" />} titulo="Seguimiento de decisiones" sub="Lo que aprobaste en la mesa y cómo viene" />
          {seg.paraRevisar.length > 0 && (
            <div className="rounded-2xl border border-warning/40 bg-warning-bg/60 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-text-primary">
                    {seg.paraRevisar.length === 1 ? 'Hay 1 decisión para revisar' : `Hay ${seg.paraRevisar.length} decisiones para revisar`}
                  </p>
                  <p className="text-xs text-text-secondary">Llegó la fecha: la mesa mira el antes y después y te dice si funcionó.</p>
                </div>
                <Button variant="primary" size="sm" onClick={revisar} loading={revisando}>
                  Convocar revisión
                </Button>
              </div>
              <ul className="mt-3 space-y-1.5">
                {seg.paraRevisar.map((d) => (
                  <FilaDecision key={d.id} d={d} />
                ))}
              </ul>
            </div>
          )}
          {seg.enCurso.length > 0 && (
            <div className="rounded-2xl border border-border bg-surface p-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">En marcha</p>
              <ul className="space-y-1.5">
                {seg.enCurso.map((d) => (
                  <FilaDecision key={d.id} d={d} />
                ))}
              </ul>
            </div>
          )}
          {seg.evaluadas.length > 0 && (
            <div className="rounded-2xl border border-border bg-surface p-4">
              <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">Lo que aprendimos</p>
              <ul className="space-y-2.5">
                {seg.evaluadas.slice(0, 8).map((d) => (
                  <li key={d.id} className="text-sm">
                    <p className="font-semibold text-text-primary">{d.decision}</p>
                    <p className="text-[13px] leading-snug text-text-secondary">{d.resultado}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      {/* Historial */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <TituloSeccion icono={<History className="h-4 w-4" />} titulo="Sesiones" sub="Cada reunión queda guardada con su acta" />
          {seg && (
            <label className="flex cursor-pointer items-center gap-2 text-xs text-text-secondary">
              <input
                type="checkbox"
                className="h-4 w-4 accent-[#b8903b]"
                checked={seg.autoSemanal}
                onChange={async (e) => {
                  const v = e.target.checked;
                  setSeg({ ...seg, autoSemanal: v });
                  await guardarAutoSemanal(v);
                  show(v ? 'La mesa se va a reunir sola cada vez que cierres una semana.' : 'Listo: la mesa ya no se reúne sola.');
                }}
              />
              <CalendarClock className="h-3.5 w-3.5" /> Reunión automática al cerrar cada semana
            </label>
          )}
          {seg && (
            <label className="flex items-center gap-2 text-xs text-text-secondary">
              <CircleDollarSign className="h-3.5 w-3.5" /> Tope por sesión US$
              <input
                type="number"
                min={0.5}
                max={20}
                step={0.5}
                value={topeTxt}
                onChange={(e) => setTopeTxt(e.target.value)}
                onBlur={async () => {
                  const r = await guardarTopeMesa(parseFloat(topeTxt));
                  setTopeTxt(String(r.tope));
                  setSeg({ ...seg, topeUsd: r.tope });
                  show(`Tope por sesión: US$ ${r.tope.toFixed(2)}. Si se acerca, la mesa abrevia y cierra igual con propuestas y acta.`);
                }}
                className="w-16 rounded-lg border border-border bg-surface px-2 py-1 text-xs text-text-primary outline-none focus:border-gold"
              />
            </label>
          )}
        </div>
        {sesiones === null ? (
          <div className="h-20 animate-pulse rounded-2xl bg-surface-sunken" />
        ) : sesiones.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-text-muted">Todavía no hubo reuniones. Convocá la primera arriba.</p>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface">
            {sesiones.map((s) => (
              <li key={s.id}>
                <button type="button" onClick={() => onAbrir(s.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-surface-alt">
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      s.estado === 'en_curso' ? 'animate-pulse bg-gold' : s.estado === 'error' ? 'bg-negative' : !s.visto ? 'bg-gold' : 'bg-transparent'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-text-primary">{s.titulo}</p>
                    <p className="text-xs text-text-muted">
                      {new Date(s.createdAt).toLocaleString('es-AR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      {' · '}
                      {s.tipo === 'semanal' ? 'Automática semanal' : s.tipo === 'revision' ? 'Revisión' : 'Decisión'}
                      {s.estado === 'en_curso' && ' · reunida ahora'}
                      {s.estado === 'error' && ' · se interrumpió'}
                      {s.estado === 'cancelada' && ' · cancelada'}
                      {s.propuestas > 0 && ` · ${s.propuestas} propuestas${s.aprobadas ? `, ${s.aprobadas} aprobada${s.aprobadas > 1 ? 's' : ''}` : ''}`}
                      {s.costoUsd > 0 && ` · US$ ${s.costoUsd.toFixed(2)}`}
                    </p>
                  </div>
                  <ChevronRight className="h-4 w-4 text-text-muted" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
      <Toast />
    </div>
  );
}

function Opciones({
  titulo,
  valor,
  onChange,
  opciones,
}: {
  titulo: string;
  valor: string;
  onChange: (v: string) => void;
  opciones: { v: string; label: string; sub: string }[];
}) {
  return (
    <div>
      <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted">{titulo}</p>
      <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-surface-sunken p-1">
        {opciones.map((o) => (
          <button
            key={o.v}
            type="button"
            onClick={() => onChange(o.v)}
            className={`rounded-xl px-3 py-2 text-left transition ${valor === o.v ? 'bg-surface shadow-[0_1px_3px_rgb(21_18_14/0.12)]' : 'hover:bg-surface/60'}`}
          >
            <span className={`block text-sm font-semibold ${valor === o.v ? 'text-text-primary' : 'text-text-secondary'}`}>{o.label}</span>
            <span className="block text-[11px] leading-tight text-text-muted">{o.sub}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function TituloSeccion({ icono, titulo, sub }: { icono: React.ReactNode; titulo: string; sub: string }) {
  return (
    <div>
      <h3 className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
        <span className="text-gold-dark">{icono}</span> {titulo}
      </h3>
      <p className="text-xs text-text-muted">{sub}</p>
    </div>
  );
}

function FilaDecision({ d }: { d: DecisionMesa }) {
  return (
    <li className="flex flex-wrap items-baseline gap-x-2 text-sm">
      <span className="font-medium text-text-primary">{d.decision}</span>
      <span className="text-xs text-text-muted">
        {d.area}
        {d.metrica ? ` · mide: ${d.metrica}` : ''}
        {d.fechaRevision ? ` · revisar el ${d.fechaRevision.slice(8, 10)}/${d.fechaRevision.slice(5, 7)}` : ''}
        {d.impactoEstimado != null ? ` · estimado $${Math.round(d.impactoEstimado).toLocaleString('es-AR')}/sem` : ''}
      </span>
    </li>
  );
}

// ═══════════════════════════════════════════════════════════════════════════
// Sesión en vivo
// ═══════════════════════════════════════════════════════════════════════════

const NOMBRE_PASO: Record<string, string> = {
  encuadre: 'Apertura',
  analisis: 'Análisis',
  debate: 'Debate',
  replica: 'Ronda extra',
  respuesta: 'Respuesta',
  propuestas: 'Propuestas',
  votacion: 'Votación',
  veredicto: 'Acta',
  evaluacion: 'Evaluación',
};

function SesionEnVivo({ id, onVolver }: { id: string; onVolver: () => void; onAbrir: (id: string) => void }) {
  const { show, Toast } = useToast();
  const [s, setS] = useState<SesionVista | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [texto, setTexto] = useState('');
  const [destino, setDestino] = useState('mesa');
  const [enviando, setEnviando] = useState(false);
  const [ocupadoProp, setOcupadoProp] = useState<string | null>(null);
  const [ahora, setAhora] = useState(Date.now());
  const ultimoEmpujon = useRef(0);
  const finRef = useRef<HTMLDivElement>(null);
  const [seguirAbajo, setSeguirAbajo] = useState(true);

  const cargar = useCallback(async () => {
    try {
      const r = await obtenerSesionMesa(id);
      if (!r) return setError('No llegó la respuesta del servidor. Recargá la página.');
      if ('error' in r) setError(r.error);
      else setS(r);
    } catch (e) {
      console.error('mesa cargar', e);
      setError(e instanceof Error ? e.message : 'No se pudo cargar la sesión');
    }
  }, [id]);

  // Polling mientras la mesa está reunida
  useEffect(() => {
    cargar();
  }, [cargar]);
  useEffect(() => {
    if (!s) return;
    const enCurso = s.estado === 'en_curso';
    const t = setInterval(() => {
      setAhora(Date.now());
      if (enCurso) cargar();
    }, enCurso ? 1500 : 30_000);
    return () => clearInterval(t);
  }, [s?.estado, cargar]); // eslint-disable-line react-hooks/exhaustive-deps

  // Si la cadena del servidor se cortó, la pantalla la empuja.
  useEffect(() => {
    if (!s || s.estado !== 'en_curso') return;
    const quieto = Date.now() - new Date(s.updatedAt).getTime();
    const latido = s.latidoAt ? Date.now() - new Date(s.latidoAt).getTime() : Infinity;
    const trabado = (!s.corriendo && quieto > 12_000) || (s.corriendo && latido > 340_000);
    if (trabado && Date.now() - ultimoEmpujon.current > 20_000) {
      ultimoEmpujon.current = Date.now();
      fetch('/api/mesa/avanzar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sesionId: s.id }) }).catch(() => {});
    }
  }, [s]);

  // Auto-scroll mientras hablan (si el usuario no subió a leer)
  useEffect(() => {
    const onScroll = () => {
      const abajo = window.innerHeight + window.scrollY >= document.body.scrollHeight - 400;
      setSeguirAbajo(abajo);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);
  const largoTotal = s?.intervenciones.reduce((a, i) => a + i.contenido.length, 0) ?? 0;
  useEffect(() => {
    if (s?.estado === 'en_curso' && seguirAbajo) finRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [largoTotal, s?.intervenciones.length]); // eslint-disable-line react-hooks/exhaustive-deps

  if (error) {
    return (
      <div className="space-y-3">
        <Button variant="ghost" size="sm" onClick={onVolver}>
          <ArrowLeft className="h-4 w-4" /> Volver
        </Button>
        <p className="text-sm text-negative">{error}</p>
      </div>
    );
  }
  if (!s) return <div className="h-96 animate-pulse rounded-3xl bg-surface-sunken" />;

  const enCurso = s.estado === 'en_curso';
  const pasoActual = enCurso ? s.plan[s.pasoIdx] ?? null : null;
  const tipoActual = pasoActual?.split(':')[0] ?? null;

  // Estado de cada asiento en la mesa redonda
  const estados: Record<string, EstadoAsiento> = {};
  for (const a of s.asientos) estados[a] = 'esperando';
  estados.presidente = 'esperando';
  const delPaso = s.intervenciones.filter((i) => i.paso === s.pasoIdx && i.asiento !== 'lucas');
  for (const i of delPaso) estados[i.asiento] = i.estado === 'escribiendo' ? 'hablando' : i.estado === 'listo' ? 'listo' : 'esperando';
  if (!enCurso) for (const k of Object.keys(estados)) estados[k] = 'esperando';
  if (enCurso && tipoActual && ['propuestas', 'veredicto', 'evaluacion', 'encuadre'].includes(tipoActual) && !delPaso.some((i) => i.estado === 'listo')) estados.presidente = 'hablando';
  if (enCurso && tipoActual === 'votacion') for (const a of s.asientos) if (!delPaso.some((i) => i.asiento === a && i.estado === 'listo')) estados[a] = 'hablando';

  // Agrupar por paso
  const grupos: { paso: number; fase: string; items: IntervencionVista[] }[] = [];
  for (const i of s.intervenciones) {
    const fase = i.fase === 'voto' ? 'votacion' : i.fase;
    const g = grupos[grupos.length - 1];
    if (g && g.paso === i.paso && (g.fase === fase || i.fase === 'lucas' || g.fase === 'lucas')) {
      if (g.fase === 'lucas' && i.fase !== 'lucas') g.fase = fase;
      g.items.push(i);
    } else grupos.push({ paso: i.paso, fase, items: [i] });
  }

  // Votos por propuesta (de la última votación de cada versión)
  const votosPorPropuesta = new Map<string, { asiento: string; voto: any; comentario: string }[]>();
  for (const i of s.intervenciones) {
    if (i.fase !== 'voto' || !i.datos?.votos) continue;
    for (const v of i.datos.votos) votosPorPropuesta.set(v.propuestaId, [...(votosPorPropuesta.get(v.propuestaId) || []).filter((x) => x.asiento !== i.asiento), { asiento: i.asiento, voto: v.voto, comentario: v.comentario }]);
  }
  const votandoAhora = tipoActual === 'votacion';

  const minutos = Math.max(0, Math.round(((enCurso ? ahora : new Date(s.updatedAt).getTime()) - new Date(s.createdAt).getTime()) / 60000));
  const pasosVisibles = s.plan.map((p) => p.split(':')[0]);

  async function enviar() {
    if (!s || !texto.trim()) return;
    setEnviando(true);
    const r = await hablarALaMesa({ sesionId: s.id, texto, a: destino });
    setEnviando(false);
    if ('error' in r) return show(r.error, 'error');
    setTexto('');
    setSeguirAbajo(true);
    cargar();
  }

  async function aprobar(pid: string) {
    if (!s) return;
    setOcupadoProp(pid);
    const r = await aprobarPropuesta({ sesionId: s.id, propuestaId: pid });
    setOcupadoProp(null);
    if ('error' in r) return show(r.error, 'error');
    show('Aprobada. Queda en seguimiento y la mesa la va a revisar en la fecha.');
    cargar();
  }
  async function descartar(pid: string) {
    if (!s) return;
    setOcupadoProp(pid);
    await descartarPropuesta({ sesionId: s.id, propuestaId: pid });
    setOcupadoProp(null);
    cargar();
  }

  return (
    <div className="space-y-5 pb-40">
      {/* Encabezado */}
      <div className="flex flex-wrap items-start gap-3">
        <Button variant="ghost" size="sm" onClick={onVolver}>
          <ArrowLeft className="h-4 w-4" /> La mesa
        </Button>
        <div className="ml-auto flex items-center gap-2">
          {enCurso && (
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                if (!confirm('¿Cortar la reunión acá? Lo que ya se dijo queda guardado.')) return;
                await cancelarSesion(s.id);
                cargar();
              }}
            >
              <Square className="h-3.5 w-3.5" /> Terminar reunión
            </Button>
          )}
          {!enCurso && (
            <Button
              variant="ghost"
              size="sm"
              onClick={async () => {
                if (!confirm('¿Borrar esta sesión y todo lo que se dijo? Las decisiones aprobadas se mantienen.')) return;
                const r = await eliminarSesion(s.id);
                if ('error' in r && r.error) return show(r.error, 'error');
                onVolver();
              }}
            >
              <Trash2 className="h-3.5 w-3.5" /> Borrar
            </Button>
          )}
        </div>
      </div>

      <section className="overflow-hidden rounded-[28px] border border-border bg-[radial-gradient(ellipse_at_top,#fffaf0_0%,#ffffff_60%)] px-4 pb-4 pt-5 shadow-[0_24px_60px_-40px_rgb(21_18_14/0.45)] sm:px-7">
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-gold-dark">
          {s.tipo === 'semanal' ? 'Reunión semanal automática' : s.tipo === 'revision' ? 'Revisión de resultados' : 'Mesa de socios'}
          {enCurso && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-negative px-2 py-0.5 text-[10px] tracking-[0.12em] text-white">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" /> EN VIVO
            </span>
          )}
        </div>
        <h2 className="mt-1 text-[19px] font-semibold leading-snug text-text-primary sm:text-[22px]">{s.titulo}</h2>
        {s.tipo === 'decision' && s.tema.length > s.titulo.length && <p className="mt-1 text-sm text-text-secondary">{s.tema}</p>}
        <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-text-muted">
          <span className="inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5" /> {minutos} min
          </span>
          <span className={`inline-flex items-center gap-1 ${s.costoUsd > s.topeUsd ? 'text-warning' : ''}`}>
            <CircleDollarSign className="h-3.5 w-3.5" /> US$ {s.costoUsd.toFixed(2)} de {s.topeUsd.toFixed(2)}
          </span>
          <span>Especialistas: {s.modeloEspecialistas.includes('sonnet') ? 'Sonnet' : 'Opus'}</span>
          {enCurso && pasoActual && <span className="font-medium text-text-secondary">Ahora: {FASES[tipoActual!]?.titulo ?? tipoActual}</span>}
          {s.estado === 'terminada' && <span className="font-medium text-positive">Reunión terminada</span>}
          {s.estado === 'cancelada' && <span className="font-medium text-text-secondary">Reunión cortada</span>}
        </p>

        <div className="mt-3">
          <MesaRedonda asientos={s.asientos} estados={estados} compacta />
        </div>

        {/* Progreso */}
        <ol className="mt-3 flex flex-wrap items-center justify-center gap-1.5">
          {pasosVisibles.map((p, idx) => {
            const hecho = idx < s.pasoIdx || (!enCurso && s.estado === 'terminada');
            const actual = enCurso && idx === s.pasoIdx;
            return (
              <li key={idx} className="flex items-center gap-1.5">
                <span
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                    actual ? 'bg-ink text-[#e8c873] shadow-[0_6px_16px_-8px_rgb(21_18_14/0.6)]' : hecho ? 'bg-gold-bg text-brand' : 'bg-surface-sunken text-text-muted'
                  }`}
                >
                  {NOMBRE_PASO[p] ?? p}
                </span>
                {idx < pasosVisibles.length - 1 && <span className="h-px w-2.5 bg-border" />}
              </li>
            );
          })}
        </ol>
      </section>

      {s.estado === 'error' && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-negative/40 bg-negative-bg/60 p-4">
          <p className="min-w-0 flex-1 text-sm text-negative">
            La reunión se interrumpió{s.errorPaso ? `: ${s.errorPaso.includes('credit balance') ? 'se terminó el crédito de la API de Anthropic (cargá saldo en console.anthropic.com → Billing)' : s.errorPaso}` : ''}. Lo que ya se dijo quedó guardado.
          </p>
          <Button
            size="sm"
            variant="primary"
            onClick={async () => {
              await reintentarSesion(s.id);
              cargar();
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Seguir desde ahí
          </Button>
        </div>
      )}

      {/* Tema */}
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-2xl rounded-br-md bg-ink px-4 py-3 text-white">
          <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#e8c873]">{s.tipo === 'decision' ? 'Vos · el tema' : 'El tema'}</p>
          <div className="text-sm leading-relaxed [&_*]:!text-white">
            <Markdown texto={s.tema} />
          </div>
        </div>
      </div>

      {/* La conversación */}
      {grupos.map((g, gi) => {
        const info = FASES[g.fase];
        const esRonda = ['analisis', 'debate', 'replica'].includes(g.fase);
        const lucas = g.items.filter((i) => i.asiento === 'lucas');
        const resto = g.items.filter((i) => i.asiento !== 'lucas');
        return (
          <section key={`${g.paso}-${g.fase}-${gi}`} className="space-y-3">
            {lucas.map((i) => (
              <MensajeLucas key={i.id} i={i} />
            ))}
            {resto.length > 0 && info && g.fase !== 'votacion' && (
              <header className="flex items-center gap-3 pt-2">
                <span className="h-px flex-1 bg-gradient-to-r from-transparent to-border" />
                <div className="text-center">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-gold-dark">{info.titulo}</p>
                  <p className="text-xs text-text-muted">{info.sub}</p>
                </div>
                <span className="h-px flex-1 bg-gradient-to-l from-transparent to-border" />
              </header>
            )}
            {g.fase === 'nota' ? (
              resto.map((i) => (
                <p key={i.id} className="mx-auto max-w-2xl rounded-full bg-gold-bg/70 px-4 py-2 text-center text-xs font-medium text-brand">
                  {i.contenido}
                </p>
              ))
            ) : g.fase === 'propuestas' ? (
              resto.map((i) =>
                i.datos?.propuestas ? (
                  <div key={i.id} className="space-y-3">
                    {(i.datos.propuestas as any[]).map((p0, idx) => {
                      const p = s.propuestas?.items.find((x) => x.id === p0.id) ?? p0;
                      const esUltima = s.propuestas?.version === i.datos.version;
                      return (
                        <TarjetaPropuesta
                          key={p.id}
                          p={p}
                          indice={idx + 1}
                          votos={votosPorPropuesta.get(p.id) || []}
                          votando={votandoAhora && esUltima}
                          onAprobar={esUltima && s.tipo !== 'revision' ? () => aprobar(p.id) : undefined}
                          onDescartar={esUltima ? () => descartar(p.id) : undefined}
                          ocupado={ocupadoProp === p.id}
                        />
                      );
                    })}
                  </div>
                ) : (
                  <TarjetaIntervencion key={i.id} i={i} />
                )
              )
            ) : g.fase === 'votacion' ? null : g.fase === 'veredicto' ? (
              resto.map((i) => <Acta key={i.id} i={i} />)
            ) : g.fase === 'evaluacion' ? (
              resto.map((i) => <Acta key={i.id} i={i} titulo="Evaluación de resultados" />)
            ) : (
              <div className={esRonda ? 'grid gap-3 lg:grid-cols-2' : 'space-y-3'}>
                {resto.map((i) => (
                  <TarjetaIntervencion key={i.id} i={i} plegable={esRonda && s.estado !== 'en_curso'} />
                ))}
              </div>
            )}
          </section>
        );
      })}

      {enCurso && (
        <div className="flex items-center justify-center gap-2 py-4 text-sm text-text-muted">
          <span className="flex gap-1">
            {[0, 1, 2].map((k) => (
              <span key={k} className="h-1.5 w-1.5 animate-bounce rounded-full bg-gold" style={{ animationDelay: `${k * 140}ms` }} />
            ))}
          </span>
          {tipoActual === 'votacion' ? 'La mesa está votando…' : tipoActual === 'propuestas' ? 'La presidenta está redactando las propuestas…' : 'La mesa está trabajando. Podés cerrar esta pantalla: sigue sola.'}
        </div>
      )}
      <div ref={finRef} />

      {/* Hablarle a la mesa */}
      {s.estado !== 'cancelada' && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 px-3 py-3 backdrop-blur lg:left-64">
          <div className="mx-auto flex max-w-[1100px] flex-col gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <span className="shrink-0 text-[11px] font-semibold uppercase tracking-[0.12em] text-text-muted">Hablarle a</span>
              <Destino id="mesa" activo={destino === 'mesa'} onClick={() => setDestino('mesa')} />
              {s.asientos.map((a) => (
                <Destino key={a} id={a} activo={destino === a} onClick={() => setDestino(a)} />
              ))}
            </div>
            <div className="flex items-end gap-2">
              <textarea
                value={texto}
                onChange={(e) => setTexto(e.target.value)}
                rows={1}
                maxLength={3000}
                placeholder={
                  destino === 'mesa'
                    ? 'Intervení: un dato que la mesa no sabe, una duda, una idea tuya… (todos responden)'
                    : `Preguntale algo directo a ${infoAsiento(destino).nombre.split(' ')[0]}…`
                }
                className="max-h-40 min-h-[44px] flex-1 resize-y rounded-2xl border border-border bg-surface px-4 py-2.5 text-sm text-text-primary outline-none transition focus:border-gold focus:ring-4 focus:ring-gold/15"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    enviar();
                  }
                }}
              />
              <Button variant="primary" onClick={enviar} loading={enviando} disabled={!texto.trim()} aria-label="Enviar">
                <Send className="h-4 w-4" />
              </Button>
              {s.tipo !== 'revision' && (
                <Button
                  variant="secondary"
                  title="La mesa vuelve a debatir y se vota de nuevo"
                  onClick={async () => {
                    const r = await otraRondaDeDebate(s.id);
                    if ('error' in r) show(r.error, 'error');
                    else {
                      setSeguirAbajo(true);
                      cargar();
                    }
                  }}
                >
                  <Repeat className="h-4 w-4" /> <span className="hidden sm:inline">Otra ronda</span>
                </Button>
              )}
            </div>
            {enCurso && <p className="text-[11px] text-text-muted">Si escribís mientras debaten, tu mensaje entra en la próxima ronda.</p>}
          </div>
        </div>
      )}
      <Toast />
    </div>
  );
}

function Destino({ id, activo, onClick }: { id: string; activo: boolean; onClick: () => void }) {
  const esMesa = id === 'mesa';
  const a = esMesa ? null : infoAsiento(id);
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-1 text-xs font-medium transition ${
        activo ? 'border-ink bg-ink text-white' : 'border-border bg-surface text-text-secondary hover:border-border-strong'
      }`}
    >
      {esMesa ? (
        <>
          <Users className="h-3.5 w-3.5" /> Toda la mesa
        </>
      ) : (
        <>
          <Avatar id={id} size={18} /> {a!.nombre.split(' ')[0]}
        </>
      )}
    </button>
  );
}

