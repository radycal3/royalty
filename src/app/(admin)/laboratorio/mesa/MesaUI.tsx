'use client';

import { useState } from 'react';
import { Check, ChevronDown, Search, Globe, ThumbsUp, ThumbsDown, AlertTriangle, FlaskConical, Gavel, CircleCheck, CircleX } from 'lucide-react';
import { Button } from '@/components/ui';
import Markdown from '../Markdown';
import { ASIENTOS_POR_ID, PRESIDENTE, type Asiento } from '@/lib/mesa/asientos';
import type { IntervencionVista, PropuestaVista } from '../mesa-actions';

export const ETIQUETA_TOOL: Record<string, string> = {
  comparar_periodos: 'Comparó semanas',
  detalle_dia: 'Miró un día',
  detalle_producto: 'Evolución de un producto',
  listar_clientes_segmento: 'Segmento de clientes',
  antes_y_despues: 'Antes y después',
  adquisicion_semana: 'Clientes de una semana',
  simular_escenario: 'Simuló un escenario',
  detalle_gastos_semana: 'Gastos de una semana',
  matriz_carta: 'Matriz de la carta',
  noches_cadetes: 'Noches de cadetes',
  historial_precios: 'Historial de precios',
  web_search: 'Buscó en la web',
};

export const FASES: Record<string, { titulo: string; sub: string }> = {
  encuadre: { titulo: 'Apertura', sub: 'La presidenta encuadra la discusión' },
  analisis: { titulo: 'Ronda 1 · Análisis', sub: 'Cada especialista mira los datos desde su área, sin leer a los demás' },
  debate: { titulo: 'Ronda 2 · Debate', sub: 'Se leen entre ellos y discuten' },
  replica: { titulo: 'Ronda extra', sub: 'La mesa le responde a tu intervención' },
  respuesta: { titulo: 'Respuesta directa', sub: 'Te responde quien le preguntaste' },
  propuestas: { titulo: 'Propuestas y votación', sub: 'La presidenta convierte el debate en propuestas y la mesa vota' },
  votacion: { titulo: 'Votación', sub: 'Cada integrante vota cada propuesta' },
  veredicto: { titulo: 'Acta de la mesa', sub: 'La recomendación final para que decidas' },
  evaluacion: { titulo: 'Evaluación de resultados', sub: '¿Funcionó lo que se decidió?' },
};

export function infoAsiento(id: string): { nombre: string; rol: string; iniciales: string; color: string } {
  if (id === 'lucas') return { nombre: 'Vos', rol: 'Dueño', iniciales: 'L', color: '#15120e' };
  const a = ASIENTOS_POR_ID[id];
  return a ? { nombre: a.nombre, rol: a.rol, iniciales: a.iniciales, color: a.color } : { nombre: id, rol: '', iniciales: '?', color: '#888' };
}

// ─── Avatar ───────────────────────────────────────────────────────────────

export function Avatar({ id, size = 40, hablando = false, apagado = false }: { id: string; size?: number; hablando?: boolean; apagado?: boolean }) {
  const a = infoAsiento(id);
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {hablando && (
        <span className="absolute -inset-1 animate-ping rounded-full opacity-40" style={{ backgroundColor: a.color }} aria-hidden />
      )}
      <span
        className={`relative inline-flex h-full w-full items-center justify-center rounded-full font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.25),0_2px_6px_rgb(0_0_0/0.18)] transition-opacity ${apagado ? 'opacity-30 grayscale' : ''}`}
        style={{ backgroundColor: a.color, fontSize: Math.max(10, size * 0.34), boxShadow: hablando ? `0 0 0 3px #fff, 0 0 0 5px ${a.color}` : undefined }}
      >
        {a.iniciales}
      </span>
    </span>
  );
}

// ─── La mesa redonda ──────────────────────────────────────────────────────

export type EstadoAsiento = 'esperando' | 'hablando' | 'listo' | 'fuera';

export function MesaRedonda({
  asientos,
  estados = {},
  onToggle,
  compacta = false,
}: {
  asientos: string[];
  estados?: Record<string, EstadoAsiento>;
  onToggle?: (id: string) => void;
  compacta?: boolean;
}) {
  // Presidenta en la cabecera (arriba), los demás alrededor.
  const n = asientos.length;
  const radioX = 42;
  const radioY = compacta ? 36 : 38;
  const avatar = compacta ? 38 : 50;
  const presEstado = estados.presidente ?? 'esperando';
  return (
    <div className={`relative mx-auto w-full ${compacta ? 'max-w-[560px]' : 'max-w-[680px]'}`} style={{ aspectRatio: compacta ? '2.1 / 1' : '1.65 / 1' }}>
      {/* La mesa */}
      <div
        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-[50%] border border-[#e8c873]/40 bg-[radial-gradient(ellipse_at_30%_25%,#5a4220_0%,#2b1f10_55%,#1a130a_100%)] shadow-[inset_0_2px_18px_rgb(0_0_0/0.55),0_18px_40px_-18px_rgb(0_0_0/0.6)]"
        style={{ width: '58%', height: '46%' }}
      >
        <div className="absolute inset-[7%] rounded-[50%] border border-[#e8c873]/20" />
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="font-display text-[clamp(14px,2.6vw,22px)] tracking-[0.25em] text-[#e8c873]">ROYALTY</span>
          <span className="mt-0.5 text-[clamp(8px,1.2vw,10px)] uppercase tracking-[0.35em] text-[#e8c873]/60">Mesa de socios</span>
        </div>
      </div>

      {/* Presidenta, en la cabecera */}
      <Puesto id="presidente" x={50} y={6} avatar={avatar} estado={presEstado} compacta={compacta} />

      {asientos.map((id, i) => {
        // Arco de ~300° evitando la cabecera
        const ang = (-90 + 30 + (300 * (i + 0.5)) / n) * (Math.PI / 180);
        const x = 50 + radioX * Math.cos(ang);
        const y = 50 + radioY * Math.sin(ang) * 1.18;
        return (
          <Puesto
            key={id}
            id={id}
            x={x}
            y={Math.min(94, Math.max(8, y))}
            avatar={avatar}
            estado={estados[id] ?? 'esperando'}
            onClick={onToggle ? () => onToggle(id) : undefined}
            compacta={compacta}
          />
        );
      })}
    </div>
  );
}

function Puesto({
  id,
  x,
  y,
  avatar,
  estado,
  onClick,
  compacta,
}: {
  id: string;
  x: number;
  y: number;
  avatar: number;
  estado: EstadoAsiento;
  onClick?: () => void;
  compacta: boolean;
}) {
  const a = infoAsiento(id);
  const contenido = (
    <>
      <span className="relative">
        <Avatar id={id} size={avatar} hablando={estado === 'hablando'} apagado={estado === 'fuera'} />
        {estado === 'listo' && (
          <span className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-positive text-white ring-2 ring-surface">
            <Check className="h-2.5 w-2.5" strokeWidth={3} />
          </span>
        )}
      </span>
      <span className={`mt-1 block whitespace-nowrap text-center font-semibold leading-tight text-text-primary ${compacta ? 'text-[10px]' : 'text-[11px]'} ${estado === 'fuera' ? 'opacity-40' : ''}`}>
        {a.nombre.split(' ')[0]}
      </span>
      {!compacta && <span className={`block whitespace-nowrap text-center text-[9.5px] leading-tight text-text-muted ${estado === 'fuera' ? 'opacity-40' : ''}`}>{a.rol}</span>}
      {estado === 'hablando' && (
        <span className="mt-0.5 flex gap-0.5" aria-label="escribiendo">
          {[0, 1, 2].map((k) => (
            <span key={k} className="h-1 w-1 animate-bounce rounded-full" style={{ backgroundColor: a.color, animationDelay: `${k * 120}ms` }} />
          ))}
        </span>
      )}
    </>
  );
  const cls = 'absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center';
  return onClick ? (
    <button type="button" onClick={onClick} className={`${cls} rounded-xl p-1 transition-transform hover:scale-105`} style={{ left: `${x}%`, top: `${y}%` }} title={`${a.nombre} · ${a.rol}`}>
      {contenido}
    </button>
  ) : (
    <div className={cls} style={{ left: `${x}%`, top: `${y}%` }} title={`${a.nombre} · ${a.rol}`}>
      {contenido}
    </div>
  );
}

// ─── Intervención ─────────────────────────────────────────────────────────

export function separarPostura(texto: string): { cuerpo: string; postura: string | null } {
  const m = texto.match(/\n?\s*\**POSTURA:?\**:?\s*(.+?)\s*$/i);
  if (!m || m.index === undefined) return { cuerpo: texto, postura: null };
  return { cuerpo: texto.slice(0, m.index).trim(), postura: m[1].replace(/\*+/g, '').trim() };
}

export function TarjetaIntervencion({ i, plegable = false }: { i: IntervencionVista; plegable?: boolean }) {
  const a = infoAsiento(i.asiento);
  const escribiendo = i.estado === 'escribiendo';
  const { cuerpo, postura } = separarPostura(i.contenido);
  const [abierta, setAbierta] = useState(!plegable);
  const verCompleto = abierta || escribiendo;
  const tools = [...new Set(i.herramientas)];
  return (
    <article
      className="group relative overflow-hidden rounded-2xl border border-border bg-surface shadow-[0_1px_2px_rgb(21_18_14/0.04)] transition-shadow hover:shadow-[0_8px_24px_-12px_rgb(21_18_14/0.18)]"
      style={{ borderTopColor: a.color, borderTopWidth: 3 }}
    >
      <header className="flex items-start gap-3 px-4 pt-3.5">
        <Avatar id={i.asiento} size={38} hablando={escribiendo} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-tight text-text-primary">{a.nombre}</p>
          <p className="text-[11px] font-medium uppercase tracking-[0.12em]" style={{ color: a.color }}>
            {a.rol}
            {i.dirigidoA === 'lucas' && <span className="ml-1.5 normal-case tracking-normal text-text-muted">· te responde</span>}
          </p>
        </div>
        {escribiendo && <span className="mt-1 text-[11px] font-medium text-text-muted">escribiendo…</span>}
        {i.estado === 'error' && <span className="mt-1 text-[11px] font-medium text-negative">no pudo hablar</span>}
      </header>

      {tools.length > 0 && (
        <div className="flex flex-wrap gap-1.5 px-4 pt-2.5">
          {tools.map((t) => (
            <span key={t} className="inline-flex items-center gap-1 rounded-full bg-surface-sunken px-2 py-0.5 text-[10.5px] font-medium text-text-secondary">
              {t === 'web_search' ? <Globe className="h-3 w-3" /> : <Search className="h-3 w-3" />}
              {ETIQUETA_TOOL[t] ?? t}
            </span>
          ))}
        </div>
      )}

      {postura && !escribiendo && (
        <blockquote className="mx-4 mt-3 rounded-xl px-3.5 py-2.5 text-[13.5px] font-semibold leading-snug text-text-primary" style={{ backgroundColor: `${a.color}14`, borderLeft: `3px solid ${a.color}` }}>
          {postura}
        </blockquote>
      )}

      <div className="px-4 pb-4 pt-2.5">
        {verCompleto ? (
          <div className={escribiendo ? 'rb-cursor' : ''}>
            <Markdown texto={escribiendo ? i.contenido : cuerpo} />
          </div>
        ) : (
          <p className="line-clamp-3 text-sm leading-relaxed text-text-secondary">{cuerpo.replace(/\*\*/g, '').replace(/\n+/g, ' ')}</p>
        )}
        {!escribiendo && !i.contenido && i.estado !== 'error' && <p className="text-sm text-text-muted">Pensando…</p>}
        {plegable && !escribiendo && cuerpo.length > 260 && (
          <button type="button" onClick={() => setAbierta((v) => !v)} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-gold-dark hover:underline">
            {abierta ? 'Ver menos' : 'Leer completo'} <ChevronDown className={`h-3.5 w-3.5 transition-transform ${abierta ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>
    </article>
  );
}

export function MensajeLucas({ i }: { i: IntervencionVista }) {
  const destino = i.dirigidoA === 'mesa' ? 'a toda la mesa' : `a ${infoAsiento(i.dirigidoA || '').nombre}`;
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] rounded-2xl rounded-br-md bg-ink px-4 py-3 text-white shadow-[0_8px_24px_-12px_rgb(21_18_14/0.5)]">
        <p className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#e8c873]">Vos · {destino}</p>
        <p className="whitespace-pre-wrap text-sm leading-relaxed">{i.contenido}</p>
      </div>
    </div>
  );
}

export function Acta({ i, titulo = 'Acta de la mesa' }: { i: IntervencionVista; titulo?: string }) {
  const escribiendo = i.estado === 'escribiendo';
  return (
    <article className="relative overflow-hidden rounded-3xl border border-[#e8c873]/60 bg-[linear-gradient(180deg,#fffaf0_0%,#ffffff_60%)] p-5 shadow-[0_18px_48px_-24px_rgb(184_144_59/0.55)] sm:p-6">
      <div className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-[radial-gradient(circle,#e8c873_0%,transparent_70%)] opacity-25" />
      <header className="mb-3 flex items-center gap-3">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-b from-[#d9b560] to-[#b8903b] text-ink shadow-[inset_0_1px_0_rgb(255_255_255/0.4)]">
          <Gavel className="h-5 w-5" />
        </span>
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-gold-dark">{titulo}</p>
          <p className="text-sm font-semibold text-text-primary">
            {PRESIDENTE.nombre} · {PRESIDENTE.rol}
          </p>
        </div>
        {escribiendo && <span className="ml-auto text-[11px] font-medium text-text-muted">redactando…</span>}
      </header>
      <div className={escribiendo ? 'rb-cursor' : ''}>
        <Markdown texto={i.contenido || 'Redactando…'} />
      </div>
    </article>
  );
}

// ─── Propuestas con votación ──────────────────────────────────────────────

type VotoFila = { asiento: string; voto: 'a_favor' | 'con_condiciones' | 'en_contra'; comentario: string };

const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-AR')}`;

export function TarjetaPropuesta({
  p,
  indice,
  votos,
  votando,
  onAprobar,
  onDescartar,
  ocupado,
}: {
  p: PropuestaVista;
  indice: number;
  votos: VotoFila[];
  votando: boolean;
  onAprobar?: () => void;
  onDescartar?: () => void;
  ocupado?: boolean;
}) {
  const [verVotos, setVerVotos] = useState(false);
  const favor = votos.filter((v) => v.voto === 'a_favor').length;
  const cond = votos.filter((v) => v.voto === 'con_condiciones').length;
  const contra = votos.filter((v) => v.voto === 'en_contra').length;
  const total = Math.max(1, votos.length);
  const aprobada = p.estado === 'aprobada';
  const descartada = p.estado === 'descartada';
  return (
    <article
      className={`relative overflow-hidden rounded-2xl border bg-surface transition-all ${
        aprobada ? 'border-positive/50 ring-2 ring-positive/20' : descartada ? 'border-border opacity-55' : 'border-border shadow-[0_10px_30px_-18px_rgb(21_18_14/0.35)]'
      }`}
    >
      <div className="flex items-start gap-3 p-4 pb-3 sm:p-5 sm:pb-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-ink font-display text-sm text-[#e8c873]">{indice}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-full bg-surface-sunken px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-[0.1em] text-text-secondary">{p.area}</span>
            {p.esExperimento && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#eef3ff] px-2 py-0.5 text-[10.5px] font-semibold text-[#3d6fd1]">
                <FlaskConical className="h-3 w-3" /> Experimento
              </span>
            )}
            {aprobada && <span className="rounded-full bg-positive-bg px-2 py-0.5 text-[10.5px] font-semibold text-positive">Aprobada · en seguimiento</span>}
            {descartada && <span className="rounded-full bg-surface-sunken px-2 py-0.5 text-[10.5px] font-semibold text-text-muted">Descartada</span>}
          </div>
          <h3 className="mt-1.5 text-[17px] font-semibold leading-snug text-text-primary">{p.titulo}</h3>
          <p className="mt-1 text-sm leading-relaxed text-text-secondary">{p.accion}</p>
        </div>
        <div className="hidden shrink-0 text-right sm:block">
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-text-muted">Impacto</p>
          <p className={`font-display text-2xl leading-tight ${p.impactoSemanal != null && p.impactoSemanal < 0 ? 'text-negative' : 'text-text-primary'}`}>
            {p.impactoSemanal != null ? pesos(p.impactoSemanal) : '—'}
          </p>
          <p className="text-[11px] text-text-muted">{p.impactoSemanal != null ? 'por semana (estimado)' : 'no estimable'}</p>
        </div>
      </div>

      <div className="grid gap-x-5 gap-y-2.5 border-t border-border px-4 py-3 text-[13px] sm:grid-cols-2 sm:px-5">
        <Dato titulo="Por qué" texto={p.porQue} />
        <Dato titulo="La cuenta" texto={p.calculo} />
        <Dato titulo="Riesgo" texto={p.riesgo} icono={<AlertTriangle className="h-3.5 w-3.5 text-warning" />} />
        <Dato titulo="Inversión" texto={p.inversion} />
        {p.experimento && <Dato titulo="Cómo se prueba" texto={`${p.experimento.semanas} semana(s) · ${p.experimento.comparacion}. Funciona si: ${p.experimento.exito}`} />}
        <Dato titulo="Cómo se mide" texto={`${p.metrica} · revisar en ${p.revisarEnSemanas} semana${p.revisarEnSemanas === 1 ? '' : 's'}`} />
        <div className="sm:hidden">
          <Dato titulo="Impacto" texto={p.impactoSemanal != null ? `${pesos(p.impactoSemanal)} por semana (estimado)` : 'No estimable'} />
        </div>
      </div>

      {/* Votación */}
      <div className="border-t border-border bg-surface-alt/60 px-4 py-3 sm:px-5">
        {votos.length === 0 ? (
          <p className="text-xs font-medium text-text-muted">{votando ? 'La mesa está votando…' : 'Sin votos todavía'}</p>
        ) : (
          <>
            <button type="button" onClick={() => setVerVotos((v) => !v)} className="flex w-full items-center gap-3 text-left">
              <div className="flex h-2.5 flex-1 overflow-hidden rounded-full bg-surface-sunken">
                <span className="bg-positive transition-all" style={{ width: `${(favor / total) * 100}%` }} />
                <span className="bg-warning transition-all" style={{ width: `${(cond / total) * 100}%` }} />
                <span className="bg-negative transition-all" style={{ width: `${(contra / total) * 100}%` }} />
              </div>
              <span className="whitespace-nowrap text-xs font-semibold text-text-secondary">
                <span className="text-positive">{favor} a favor</span> · <span className="text-warning">{cond} con condiciones</span> · <span className="text-negative">{contra} en contra</span>
              </span>
              <ChevronDown className={`h-4 w-4 text-text-muted transition-transform ${verVotos ? 'rotate-180' : ''}`} />
            </button>
            <div className="mt-2 flex -space-x-1.5">
              {votos.map((v) => (
                <span key={v.asiento} className="relative" title={`${infoAsiento(v.asiento).nombre}: ${v.comentario}`}>
                  <Avatar id={v.asiento} size={24} />
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-surface ${v.voto === 'a_favor' ? 'bg-positive' : v.voto === 'en_contra' ? 'bg-negative' : 'bg-warning'}`}
                  />
                </span>
              ))}
            </div>
            {verVotos && (
              <ul className="mt-3 space-y-2">
                {votos.map((v) => (
                  <li key={v.asiento} className="flex items-start gap-2.5">
                    <Avatar id={v.asiento} size={26} />
                    <div className="min-w-0 flex-1">
                      <p className="text-xs">
                        <span className="font-semibold text-text-primary">{infoAsiento(v.asiento).nombre.split(' ')[0]}</span>{' '}
                        <span className={`font-semibold ${v.voto === 'a_favor' ? 'text-positive' : v.voto === 'en_contra' ? 'text-negative' : 'text-warning'}`}>
                          {v.voto === 'a_favor' ? 'a favor' : v.voto === 'en_contra' ? 'en contra' : 'con condiciones'}
                        </span>
                      </p>
                      <p className="text-[13px] leading-snug text-text-secondary">{v.comentario}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
        {p.objeciones?.length > 0 && !verVotos && (
          <p className="mt-2 text-xs text-text-muted">
            <span className="font-semibold text-text-secondary">Objeción de {infoAsiento(p.objeciones[0].asiento).nombre.split(' ')[0]}:</span> {p.objeciones[0].objecion}
          </p>
        )}
      </div>

      {(onAprobar || onDescartar) && !aprobada && !descartada && (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border px-4 py-3 sm:px-5">
          {onDescartar && (
            <Button variant="ghost" size="sm" onClick={onDescartar} disabled={ocupado}>
              <CircleX className="h-4 w-4" /> Descartar
            </Button>
          )}
          {onAprobar && (
            <Button variant="gold" size="sm" onClick={onAprobar} loading={ocupado}>
              <CircleCheck className="h-4 w-4" /> Aprobar y hacer seguimiento
            </Button>
          )}
        </div>
      )}
    </article>
  );
}

function Dato({ titulo, texto, icono }: { titulo: string; texto: string; icono?: React.ReactNode }) {
  if (!texto) return null;
  return (
    <div>
      <p className="mb-0.5 flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-[0.12em] text-text-muted">
        {icono}
        {titulo}
      </p>
      <p className="leading-snug text-text-secondary">{texto}</p>
    </div>
  );
}

export function iconoVoto(v: string) {
  return v === 'a_favor' ? <ThumbsUp className="h-3.5 w-3.5" /> : v === 'en_contra' ? <ThumbsDown className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />;
}

export type { Asiento };
