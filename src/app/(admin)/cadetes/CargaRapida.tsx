'use client';

// Carga rápida: pegar "Gustavo 10, Adrián 5…" o dictarlo por voz.
// Interpreta en vivo, asocia cada nombre a un cadete (o propone crearlo) y,
// al confirmar, vuelca los viajes en la grilla. Se guardan con "Guardar semana".

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, Mic, Square, Wand2, X, UserPlus, AlertTriangle } from 'lucide-react';
import { Button } from '@/components/ui';
import {
  asociar,
  interpretar,
  normalizar,
  type CadeteBase,
  type Coincidencia,
  type Noche,
} from '@/lib/cadetes/carga-rapida';
import { listarTodosLosCadetes, prepararCadetes, type PedidoCadete } from './carga-rapida-actions';

const DIAS_LARGO = ['Viernes', 'Sábado', 'Domingo'] as const;
const NUEVO = '__nuevo__';

export type ItemCargaRapida = { equipoId: string; noche: Noche; viajes: number };

type Fila = {
  clave: string;
  dicho: string;
  noche: Noche;
  viajes: number;
  coincidencia: Coincidencia;
  eleccion: string; // id de cadete o NUEVO
  nombreNuevo: string;
};

type Override = { eleccion?: string; viajes?: number; nombreNuevo?: string };

export default function CargaRapida({
  noches,
  nocheDefault,
  onAplicar,
  onError,
}: {
  noches: [string, string, string];
  nocheDefault: Noche;
  onAplicar: (items: ItemCargaRapida[], resumen: { creados: string[]; reactivados: string[] }) => Promise<void>;
  onError: (mensaje: string) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState('');
  const [noche, setNoche] = useState<Noche>(nocheDefault);
  const [cadetes, setCadetes] = useState<CadeteBase[] | null>(null);
  const [overrides, setOverrides] = useState<Record<string, Override>>({});
  const [aplicando, setAplicando] = useState(false);
  const [grabando, setGrabando] = useState(false);
  const [parcial, setParcial] = useState('');
  const recRef = useRef<any>(null);
  const textoRef = useRef<HTMLTextAreaElement>(null);
  const [vozDisponible, setVozDisponible] = useState(false);

  useEffect(() => {
    setVozDisponible(typeof window !== 'undefined' && !!((window as any).SpeechRecognition || (window as any).webkitSpeechRecognition));
  }, []);

  useEffect(() => setNoche(nocheDefault), [nocheDefault]);

  useEffect(() => {
    if (!abierto || cadetes) return;
    listarTodosLosCadetes()
      .then(setCadetes)
      .catch((e) => onError(e instanceof Error ? e.message : 'No se pudieron leer los cadetes'));
  }, [abierto, cadetes, onError]);

  useEffect(() => () => recRef.current?.abort?.(), []);

  const { filas, sinNumero } = useMemo(() => {
    if (!cadetes) return { filas: [] as Fila[], sinNumero: [] as string[] };
    const { entradas, sinNumero } = interpretar(texto, noche);
    const vistos = new Map<string, number>();
    const filas = entradas.map((e) => {
      const base = `${e.noche}|${normalizar(e.nombre)}`;
      const n = (vistos.get(base) || 0) + 1;
      vistos.set(base, n);
      const clave = `${base}|${n}`;
      const c = asociar(e.nombre, cadetes);
      const auto = c.tipo === 'exacta' || c.tipo === 'nombre' || c.tipo === 'parecida' ? c.cadete.id : c.tipo === 'nueva' ? NUEVO : '';
      const o = overrides[clave] || {};
      return {
        clave,
        dicho: e.nombre,
        noche: e.noche,
        viajes: o.viajes ?? e.viajes,
        coincidencia: c,
        eleccion: o.eleccion ?? auto,
        nombreNuevo: o.nombreNuevo ?? e.nombre,
      } satisfies Fila;
    });
    return { filas, sinNumero };
  }, [texto, noche, cadetes, overrides]);

  const porNoche = useMemo(() => {
    const r = [0, 0, 0];
    for (const f of filas) r[f.noche] += 1;
    return r;
  }, [filas]);

  const pendientes = filas.filter((f) => !f.eleccion || (f.eleccion === NUEVO && !f.nombreNuevo.trim())).length;
  const nuevos = filas.filter((f) => f.eleccion === NUEVO).length;
  const repetidos = useMemo(() => {
    const cuenta = new Map<string, number>();
    for (const f of filas) {
      if (!f.eleccion || f.eleccion === NUEVO) continue;
      const k = `${f.eleccion}|${f.noche}`;
      cuenta.set(k, (cuenta.get(k) || 0) + 1);
    }
    return new Set([...cuenta].filter(([, n]) => n > 1).map(([k]) => k));
  }, [filas]);

  function setOverride(clave: string, cambio: Override) {
    setOverrides((prev) => ({ ...prev, [clave]: { ...prev[clave], ...cambio } }));
  }

  // ── Voz ──────────────────────────────────────────────────────────────

  function empezarGrabacion() {
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SR) return;
    const rec = new SR();
    rec.lang = 'es-AR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (ev: any) => {
      let finales = '';
      let interino = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) finales += r[0].transcript;
        else interino += r[0].transcript;
      }
      if (finales) setTexto((t) => (t.trim() ? `${t.trimEnd()}\n${finales.trim()}` : finales.trim()));
      setParcial(interino);
    };
    rec.onerror = (ev: any) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
        onError('El navegador no tiene permiso para usar el micrófono. Habilitalo en el candado de la barra de direcciones.');
      } else if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
        onError(`No se pudo grabar (${ev.error}).`);
      }
    };
    rec.onend = () => {
      setGrabando(false);
      setParcial('');
      recRef.current = null;
    };
    recRef.current = rec;
    rec.start();
    setGrabando(true);
  }

  function pararGrabacion() {
    recRef.current?.stop?.();
  }

  // ── Aplicar ──────────────────────────────────────────────────────────

  async function aplicar() {
    if (!filas.length || pendientes || aplicando) return;
    setAplicando(true);
    try {
      const pedidos: PedidoCadete[] = filas.map((f) =>
        f.eleccion === NUEVO ? { nombreNuevo: f.nombreNuevo.trim() } : { equipoId: f.eleccion }
      );
      const res = await prepararCadetes(pedidos);
      if (!res.ok) {
        onError(res.mensaje);
        return;
      }
      // Mismo cadete + misma noche dicho dos veces → se suman.
      const acc = new Map<string, ItemCargaRapida>();
      filas.forEach((f, i) => {
        const id = res.ids[i];
        const k = `${id}|${f.noche}`;
        const prev = acc.get(k);
        acc.set(k, { equipoId: id, noche: f.noche, viajes: (prev?.viajes || 0) + f.viajes });
      });
      await onAplicar([...acc.values()], { creados: res.creados, reactivados: res.reactivados });
      if (res.creados.length || res.reactivados.length) setCadetes(null); // refrescar lista
      setTexto('');
      setOverrides({});
    } catch (e) {
      onError(e instanceof Error ? e.message : 'No se pudo aplicar la carga');
    } finally {
      setAplicando(false);
    }
  }

  // ── Render ───────────────────────────────────────────────────────────

  if (!abierto) {
    return (
      <button
        onClick={() => {
          setAbierto(true);
          requestAnimationFrame(() => textoRef.current?.focus());
        }}
        className="group flex w-full items-center gap-3 rounded-2xl border border-dashed border-border-strong bg-surface/60 px-5 py-3.5 text-left transition-colors hover:border-gold hover:bg-gold-bg/50"
      >
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ink text-gold">
          <Wand2 className="h-4 w-4" />
        </span>
        <span className="min-w-0 text-sm">
          <span className="font-semibold text-text-primary">Carga rápida</span>
          <span className="text-text-secondary"> — pegá o dictá “Gustavo 10, Adrián 5…” y se completa la grilla sola.</span>
        </span>
        {vozDisponible && <Mic className="ml-auto h-4 w-4 shrink-0 text-text-muted transition-colors group-hover:text-brand" />}
      </button>
    );
  }

  return (
    <div className="rounded-2xl border border-gold/40 bg-surface shadow-[var(--shadow-card)]">
      <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink text-gold">
            <Wand2 className="h-4 w-4" />
          </span>
          <div>
            <p className="text-sm font-semibold text-text-primary">Carga rápida</p>
            <p className="text-[11px] text-text-muted">Nombre y viajes. Para varias noches, decí “viernes…”, “sábado…” antes de cada tanda.</p>
          </div>
        </div>
        <button
          onClick={() => {
            pararGrabacion();
            setAbierto(false);
          }}
          aria-label="Cerrar carga rápida"
          className="rounded-lg p-1.5 text-text-muted hover:bg-surface-alt hover:text-text-primary"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="grid gap-5 p-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        {/* Entrada */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-text-secondary">Noche:</span>
            <div className="flex gap-1 rounded-xl bg-surface-sunken/70 p-1">
              {DIAS_LARGO.map((d, i) => (
                <button
                  key={d}
                  onClick={() => setNoche(i as Noche)}
                  className={`rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${
                    noche === i ? 'bg-surface text-text-primary shadow-[var(--shadow-card)]' : 'text-text-muted hover:text-text-primary'
                  }`}
                >
                  {d.slice(0, 3)} {new Date(noches[i] + 'T12:00:00').getDate()}
                </button>
              ))}
            </div>
          </div>

          <div className="relative">
            <textarea
              ref={textoRef}
              value={texto}
              onChange={(e) => setTexto(e.target.value)}
              rows={7}
              placeholder={'Gustavo 10\nAdrián 5\nMartín 7\n\n(o todo seguido: “Gustavo 10 Adrián 5 Martín 7”)'}
              className="w-full resize-y rounded-xl border border-border bg-surface-alt/50 px-4 py-3 font-mono text-sm leading-relaxed text-text-primary placeholder:text-text-muted/70 focus:border-gold focus:bg-surface focus:outline-none"
            />
            {grabando && (
              <div className="pointer-events-none absolute inset-x-3 bottom-3 truncate rounded-lg bg-ink/85 px-3 py-1.5 text-xs text-white">
                <span className="mr-2 inline-block h-2 w-2 animate-pulse rounded-full bg-negative align-middle" />
                {parcial || 'Escuchando… decí nombre y viajes'}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {vozDisponible ? (
              grabando ? (
                <Button variant="danger" size="sm" onClick={pararGrabacion}>
                  <Square className="h-3.5 w-3.5 fill-current" /> Terminar
                </Button>
              ) : (
                <Button variant="secondary" size="sm" onClick={empezarGrabacion}>
                  <Mic className="h-4 w-4" /> Dictar
                </Button>
              )
            ) : (
              <span className="text-[11px] text-text-muted">El dictado por voz funciona en Chrome, Edge y Safari.</span>
            )}
            {texto && (
              <Button variant="ghost" size="sm" onClick={() => { setTexto(''); setOverrides({}); }}>
                Borrar texto
              </Button>
            )}
          </div>
        </div>

        {/* Vista previa */}
        <div className="min-w-0">
          {!cadetes ? (
            <p className="py-6 text-center text-sm text-text-muted">Cargando cadetes…</p>
          ) : filas.length === 0 ? (
            <div className="flex h-full min-h-[140px] items-center justify-center rounded-xl border border-dashed border-border px-4 text-center text-sm text-text-muted">
              Acá vas a ver a quién se asocia cada nombre antes de cargarlo.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="overflow-hidden rounded-xl border border-border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border bg-surface-alt/60 text-left">
                      <th className="px-3 py-2">Dicho</th>
                      <th className="px-3 py-2">Cadete</th>
                      <th className="w-20 px-3 py-2 text-right">Viajes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filas.map((f) => {
                      const c = f.coincidencia;
                      const repetido = repetidos.has(`${f.eleccion}|${f.noche}`);
                      const opciones = c.tipo === 'ambigua' ? c.opciones : null;
                      return (
                        <tr key={f.clave} className="border-b border-border/60 last:border-0 align-top">
                          <td className="px-3 py-2">
                            <p className="font-medium text-text-primary">{f.dicho}</p>
                            {porNoche.filter(Boolean).length > 1 || f.noche !== noche ? (
                              <p className="text-[11px] text-text-muted">{DIAS_LARGO[f.noche]}</p>
                            ) : null}
                          </td>
                          <td className="px-3 py-2">
                            <select
                              value={f.eleccion}
                              onChange={(e) => setOverride(f.clave, { eleccion: e.target.value })}
                              className={`w-full rounded-lg border bg-surface px-2 py-1.5 text-sm focus:border-gold focus:outline-none ${
                                !f.eleccion ? 'border-warning text-warning' : 'border-border'
                              }`}
                            >
                              {!f.eleccion && <option value="">¿Cuál {f.dicho}?</option>}
                              {opciones && (
                                <optgroup label="Coinciden">
                                  {opciones.map((o) => (
                                    <option key={o.id} value={o.id}>
                                      {o.nombre}
                                      {!o.activo ? ' (inactivo)' : ''}
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                              <option value={NUEVO}>➕ Crear cadete nuevo</option>
                              <optgroup label="Todos los cadetes">
                                {cadetes.map((o) => (
                                  <option key={o.id} value={o.id}>
                                    {o.nombre}
                                    {!o.activo ? ' (inactivo)' : ''}
                                  </option>
                                ))}
                              </optgroup>
                            </select>
                            {f.eleccion === NUEVO ? (
                              <div className="mt-1.5 flex items-center gap-1.5">
                                <UserPlus className="h-3.5 w-3.5 shrink-0 text-brand" />
                                <input
                                  value={f.nombreNuevo}
                                  onChange={(e) => setOverride(f.clave, { nombreNuevo: e.target.value })}
                                  className="w-full rounded-md border border-border bg-surface-alt/50 px-2 py-1 text-xs focus:border-gold focus:outline-none"
                                  aria-label="Nombre del cadete nuevo"
                                />
                              </div>
                            ) : c.tipo === 'parecida' && f.eleccion === c.cadete.id ? (
                              <p className="mt-1 text-[11px] text-warning">Parecido — revisá que sea este</p>
                            ) : c.tipo === 'ambigua' && !f.eleccion ? (
                              <p className="mt-1 text-[11px] text-warning">Hay {c.opciones.length} con ese nombre, elegí uno</p>
                            ) : null}
                            {repetido && <p className="mt-1 text-[11px] text-text-muted">Aparece más de una vez: se suman</p>}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <input
                              type="number"
                              min={0}
                              max={999}
                              value={f.viajes}
                              onChange={(e) => setOverride(f.clave, { viajes: Math.max(0, Math.min(999, Math.floor(Number(e.target.value) || 0))) })}
                              className="w-16 rounded-lg border border-border bg-surface px-2 py-1.5 text-right text-sm tabular-nums focus:border-gold focus:outline-none"
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {sinNumero.length > 0 && (
                <p className="flex items-center gap-1.5 text-xs text-warning">
                  <AlertTriangle className="h-3.5 w-3.5" /> “{sinNumero.join(', ')}” quedó sin cantidad de viajes y no se carga.
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-text-muted">
                  {filas.length} {filas.length === 1 ? 'cadete' : 'cadetes'}
                  {nuevos > 0 && ` · ${nuevos} nuevo${nuevos === 1 ? '' : 's'} (se dan de alta al cargar)`}
                  {pendientes > 0 && <span className="text-warning"> · {pendientes} sin elegir</span>}
                </p>
                <Button variant="gold" size="sm" onClick={aplicar} loading={aplicando} disabled={pendientes > 0}>
                  <ArrowDownToLine className="h-4 w-4" /> Pasar a la grilla
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
