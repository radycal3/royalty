'use client';

// Carga rápida: pegar "Gustavo 10, Adrián 5…" o dictarlo por voz, también
// con fechas ("16 de noviembre, Gustavo 10… 17/11 Gustavo 6") para cargar
// varias semanas leyendo el reporte de WhatsApp.
//
// · Todo dentro de la semana en pantalla → "Pasar a la grilla" (se guarda
//   con "Guardar semana", como siempre).
// · Abarca otras semanas → "Guardar N semanas": guarda directo, semana por
//   semana, con las mismas reglas de pago/Royals que la grilla.

import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowDownToLine, CalendarDays, Lock, Mic, Save, Square, UserPlus, Wand2, X } from 'lucide-react';
import { Button } from '@/components/ui';
import {
  asociar,
  interpretar,
  nocheDeFecha,
  normalizar,
  viernesDe,
  type CadeteBase,
  type Coincidencia,
  type Noche,
} from '@/lib/cadetes/carga-rapida';
import {
  guardarPorFechas,
  leerEstadoFechas,
  listarTodosLosCadetes,
  prepararCadetes,
  type EstadoFechas,
  type PedidoCadete,
  type ResultadoSemana,
} from './carga-rapida-actions';

const DIAS_LARGO = ['Viernes', 'Sábado', 'Domingo'] as const;
const DOW = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const NUEVO = '__nuevo__';

export type ItemCargaRapida = { equipoId: string; noche: Noche; viajes: number };

type Fila = {
  clave: string;
  dicho: string;
  fecha: string;
  viajes: number;
  coincidencia: Coincidencia;
  eleccion: string; // id de cadete o NUEVO
  nombreNuevo: string;
  esFinde: boolean;
  cerrada: boolean;
};

type Override = { eleccion?: string; viajes?: number; nombreNuevo?: string };

function hoyAR() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date());
}

function labelFecha(f: string) {
  const d = new Date(f + 'T12:00:00');
  return `${DOW[d.getDay()]} ${d.getDate()} ${MESES[d.getMonth()]}`;
}

function labelSemana(viernes: string) {
  const v = new Date(viernes + 'T12:00:00');
  const d = new Date(v);
  d.setDate(d.getDate() + 2);
  return v.getMonth() === d.getMonth()
    ? `${v.getDate()}–${d.getDate()} ${MESES[v.getMonth()]}`
    : `${v.getDate()} ${MESES[v.getMonth()]} – ${d.getDate()} ${MESES[d.getMonth()]}`;
}

export default function CargaRapida({
  noches,
  nocheDefault,
  hayCambiosGrilla,
  onAplicar,
  onGuardadoSemanas,
  onError,
}: {
  noches: [string, string, string];
  nocheDefault: Noche;
  hayCambiosGrilla: boolean;
  onAplicar: (items: ItemCargaRapida[], resumen: { creados: string[]; reactivados: string[] }) => Promise<void>;
  onGuardadoSemanas: (resultados: ResultadoSemana[], resumen: { creados: string[]; reactivados: string[] }) => Promise<void>;
  onError: (mensaje: string) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [texto, setTexto] = useState('');
  const [noche, setNoche] = useState<Noche>(nocheDefault);
  const [cadetes, setCadetes] = useState<CadeteBase[] | null>(null);
  const [overrides, setOverrides] = useState<Record<string, Override>>({});
  const [estado, setEstado] = useState<EstadoFechas>({ existentes: [], semanasCerradas: [] });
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

  // ── Interpretación ───────────────────────────────────────────────────

  const interpretado = useMemo(() => interpretar(texto, { noches, nocheInicial: noche, hoy: hoyAR() }), [texto, noches, noche]);

  // Estado en la base de las fechas dichas (lo ya cargado y semanas cerradas).
  const fechasClave = useMemo(
    () => [...new Set(interpretado.entradas.map((e) => e.fecha))].sort().join(','),
    [interpretado]
  );
  useEffect(() => {
    if (!abierto || !fechasClave) return;
    let vigente = true;
    const t = setTimeout(() => {
      leerEstadoFechas(fechasClave.split(','))
        .then((e) => vigente && setEstado(e))
        .catch(() => {});
    }, 350);
    return () => {
      vigente = false;
      clearTimeout(t);
    };
  }, [abierto, fechasClave]);

  const filas = useMemo(() => {
    if (!cadetes) return [] as Fila[];
    const cerradas = new Set(estado.semanasCerradas);
    const vistos = new Map<string, number>();
    return interpretado.entradas.map((e) => {
      const base = `${e.fecha}|${normalizar(e.nombre)}`;
      const n = (vistos.get(base) || 0) + 1;
      vistos.set(base, n);
      const clave = `${base}|${n}`;
      const c = asociar(e.nombre, cadetes);
      const auto = c.tipo === 'exacta' || c.tipo === 'nombre' || c.tipo === 'parecida' ? c.cadete.id : c.tipo === 'nueva' ? NUEVO : '';
      const o = overrides[clave] || {};
      const esFinde = nocheDeFecha(e.fecha) != null;
      return {
        clave,
        dicho: e.nombre,
        fecha: e.fecha,
        viajes: o.viajes ?? e.viajes,
        coincidencia: c,
        eleccion: o.eleccion ?? auto,
        nombreNuevo: o.nombreNuevo ?? e.nombre,
        esFinde,
        cerrada: esFinde && cerradas.has(viernesDe(e.fecha)),
      } satisfies Fila;
    });
  }, [interpretado, cadetes, overrides, estado]);

  const cargables = filas.filter((f) => f.esFinde && !f.cerrada);
  const omitidas = filas.length - cargables.length;
  const pendientes = cargables.filter((f) => !f.eleccion || (f.eleccion === NUEVO && !f.nombreNuevo.trim())).length;
  const nuevos = new Set(cargables.filter((f) => f.eleccion === NUEVO).map((f) => normalizar(f.nombreNuevo))).size;
  const semanas = [...new Set(cargables.map((f) => viernesDe(f.fecha)))].sort();
  const soloEstaSemana = cargables.every((f) => noches.includes(f.fecha));
  const grupos = useMemo(() => {
    const m = new Map<string, Fila[]>();
    for (const f of filas) m.set(f.fecha, [...(m.get(f.fecha) || []), f]);
    return [...m];
  }, [filas]);
  const variasFechas = grupos.length > 1 || filas.some((f) => !noches.includes(f.fecha));

  const antes = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of estado.existentes) m.set(`${e.equipoId}|${e.fecha}`, e.viajes);
    return m;
  }, [estado]);

  const repetidos = useMemo(() => {
    const cuenta = new Map<string, number>();
    for (const f of cargables) {
      if (!f.eleccion || f.eleccion === NUEVO) continue;
      const k = `${f.eleccion}|${f.fecha}`;
      cuenta.set(k, (cuenta.get(k) || 0) + 1);
    }
    return new Set([...cuenta].filter(([, n]) => n > 1).map(([k]) => k));
  }, [cargables]);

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

  // ── Aplicar / guardar ────────────────────────────────────────────────

  // Da de alta / reactiva lo necesario y devuelve [id, fecha, viajes] sumando
  // repetidos (mismo cadete + misma fecha).
  async function resolver() {
    const pedidos: PedidoCadete[] = cargables.map((f) =>
      f.eleccion === NUEVO ? { nombreNuevo: f.nombreNuevo.trim() } : { equipoId: f.eleccion }
    );
    const res = await prepararCadetes(pedidos);
    if (!res.ok) {
      onError(res.mensaje);
      return null;
    }
    const acc = new Map<string, { equipoId: string; fecha: string; viajes: number }>();
    cargables.forEach((f, i) => {
      const id = res.ids[i];
      const k = `${id}|${f.fecha}`;
      acc.set(k, { equipoId: id, fecha: f.fecha, viajes: (acc.get(k)?.viajes || 0) + f.viajes });
    });
    return { items: [...acc.values()], resumen: { creados: res.creados, reactivados: res.reactivados } };
  }

  function limpiar(huboAltas: boolean) {
    if (huboAltas) setCadetes(null);
    setTexto('');
    setOverrides({});
    setEstado({ existentes: [], semanasCerradas: [] });
  }

  async function aplicar() {
    if (!cargables.length || pendientes || aplicando) return;
    setAplicando(true);
    try {
      const r = await resolver();
      if (!r) return;
      await onAplicar(
        r.items.map((x) => ({ equipoId: x.equipoId, noche: noches.indexOf(x.fecha) as Noche, viajes: x.viajes })),
        r.resumen
      );
      limpiar(!!(r.resumen.creados.length || r.resumen.reactivados.length));
    } catch (e) {
      onError(e instanceof Error ? e.message : 'No se pudo aplicar la carga');
    } finally {
      setAplicando(false);
    }
  }

  async function guardarSemanas() {
    if (!cargables.length || pendientes || aplicando || hayCambiosGrilla) return;
    setAplicando(true);
    try {
      const r = await resolver();
      if (!r) return;
      const resultados = await guardarPorFechas(r.items);
      await onGuardadoSemanas(resultados, r.resumen);
      const fallidas = new Set(resultados.filter((x) => !x.ok).map((x) => x.viernes));
      if (fallidas.size === 0) limpiar(!!(r.resumen.creados.length || r.resumen.reactivados.length));
      else setCadetes(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'No se pudo guardar');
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
          <span className="text-text-secondary">
            {' '}
            — pegá o dictá “Gustavo 10, Adrián 5…”. Con fechas (“15 de noviembre…”) cargás varias semanas de una.
          </span>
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
            <p className="text-[11px] text-text-muted">
              Nombre y viajes. Decí la fecha antes de cada tanda (“15 de noviembre…”, “22/11…”) para cargar otras semanas.
            </p>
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
            <span className="text-xs font-medium text-text-secondary">Sin fecha, va a:</span>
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
              rows={9}
              placeholder={'Gustavo 10\nAdrián 5\n\no con fechas, para varias semanas:\n14 de noviembre: Gustavo 10, Alan 5\n15/11 Gustavo 6, Alan 8'}
              className="w-full resize-y rounded-xl border border-border bg-surface-alt/50 px-4 py-3 font-mono text-sm leading-relaxed text-text-primary placeholder:text-text-muted/70 focus:border-gold focus:bg-surface focus:outline-none"
            />
            {grabando && (
              <div className="pointer-events-none absolute inset-x-3 bottom-3 truncate rounded-lg bg-ink/85 px-3 py-1.5 text-xs text-white">
                <span className="mr-2 inline-block h-2 w-2 animate-pulse rounded-full bg-negative align-middle" />
                {parcial || 'Escuchando… decí la fecha, nombres y viajes'}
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
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setTexto('');
                  setOverrides({});
                }}
              >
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
              Acá vas a ver a quién se asocia cada nombre, y en qué día, antes de cargarlo.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="max-h-[460px] overflow-y-auto rounded-xl border border-border">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 z-10">
                    <tr className="border-b border-border bg-surface-alt text-left">
                      <th className="px-3 py-2">Dicho</th>
                      <th className="px-3 py-2">Cadete</th>
                      <th className="w-20 px-3 py-2 text-right">Viajes</th>
                    </tr>
                  </thead>
                  {grupos.map(([fecha, lista]) => {
                    const g = lista[0];
                    return (
                      <tbody key={fecha}>
                        {variasFechas && (
                          <tr className="border-b border-border/60 bg-gold-bg/40">
                            <td colSpan={3} className="px-3 py-1.5 text-xs font-semibold text-text-primary">
                              <span className="inline-flex items-center gap-1.5">
                                <CalendarDays className="h-3.5 w-3.5 text-brand" />
                                {labelFecha(fecha)}
                                {g.esFinde && (
                                  <span className="font-normal text-text-muted">· semana {labelSemana(viernesDe(fecha))}</span>
                                )}
                                {!g.esFinde && (
                                  <span className="font-medium text-negative">· no es noche de reparto (vie/sáb/dom): no se carga</span>
                                )}
                                {g.cerrada && (
                                  <span className="inline-flex items-center gap-1 font-medium text-negative">
                                    · <Lock className="h-3 w-3" /> semana cerrada: no se carga
                                  </span>
                                )}
                              </span>
                            </td>
                          </tr>
                        )}
                        {lista.map((f) => {
                          const c = f.coincidencia;
                          const omitida = !f.esFinde || f.cerrada;
                          const repetido = repetidos.has(`${f.eleccion}|${f.fecha}`);
                          const opciones = c.tipo === 'ambigua' ? c.opciones : null;
                          const previo = f.eleccion && f.eleccion !== NUEVO ? antes.get(`${f.eleccion}|${f.fecha}`) : undefined;
                          return (
                            <tr key={f.clave} className={`border-b border-border/60 align-top last:border-0 ${omitida ? 'opacity-45' : ''}`}>
                              <td className="px-3 py-2">
                                <p className="font-medium text-text-primary">{f.dicho}</p>
                              </td>
                              <td className="px-3 py-2">
                                <select
                                  value={f.eleccion}
                                  disabled={omitida}
                                  onChange={(e) => setOverride(f.clave, { eleccion: e.target.value })}
                                  className={`w-full rounded-lg border bg-surface px-2 py-1.5 text-sm focus:border-gold focus:outline-none ${
                                    !f.eleccion && !omitida ? 'border-warning text-warning' : 'border-border'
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
                                {omitida ? null : f.eleccion === NUEVO ? (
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
                                {!omitida && repetido && <p className="mt-1 text-[11px] text-text-muted">Aparece más de una vez ese día: se suman</p>}
                                {!omitida && previo != null && previo !== f.viajes && (
                                  <p className="mt-1 text-[11px] text-text-muted">Ya tenía {previo}: se reemplaza</p>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right">
                                <input
                                  type="number"
                                  min={0}
                                  max={200}
                                  value={f.viajes}
                                  disabled={omitida}
                                  onChange={(e) =>
                                    setOverride(f.clave, { viajes: Math.max(0, Math.min(200, Math.floor(Number(e.target.value) || 0))) })
                                  }
                                  className="w-16 rounded-lg border border-border bg-surface px-2 py-1.5 text-right text-sm tabular-nums focus:border-gold focus:outline-none"
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    );
                  })}
                </table>
              </div>

              {interpretado.sinNumero.length > 0 && (
                <p className="flex items-center gap-1.5 text-xs text-warning">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> “{interpretado.sinNumero.join(', ')}” quedó sin cantidad de viajes y no se
                  carga.
                </p>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-xs text-text-muted">
                  {cargables.length} {cargables.length === 1 ? 'carga' : 'cargas'}
                  {!soloEstaSemana && ` en ${semanas.length} semana${semanas.length === 1 ? '' : 's'}`}
                  {nuevos > 0 && ` · ${nuevos} cadete${nuevos === 1 ? '' : 's'} nuevo${nuevos === 1 ? '' : 's'}`}
                  {omitidas > 0 && <span className="text-negative"> · {omitidas} no se cargan</span>}
                  {pendientes > 0 && <span className="text-warning"> · {pendientes} sin elegir</span>}
                </p>
                {soloEstaSemana ? (
                  <Button variant="gold" size="sm" onClick={aplicar} loading={aplicando} disabled={pendientes > 0 || !cargables.length}>
                    <ArrowDownToLine className="h-4 w-4" /> Pasar a la grilla
                  </Button>
                ) : (
                  <Button
                    variant="gold"
                    size="sm"
                    onClick={guardarSemanas}
                    loading={aplicando}
                    disabled={pendientes > 0 || !cargables.length || hayCambiosGrilla}
                  >
                    <Save className="h-4 w-4" /> Guardar {semanas.length} semana{semanas.length === 1 ? '' : 's'}
                  </Button>
                )}
              </div>
              {!soloEstaSemana && hayCambiosGrilla && (
                <p className="text-right text-xs text-warning">Primero guardá o descartá los cambios de la grilla.</p>
              )}
              {!soloEstaSemana && !hayCambiosGrilla && (
                <p className="text-right text-[11px] text-text-muted">
                  Se guarda directo: {semanas.map(labelSemana).join(' · ')}. Lo dicho reemplaza ese día de ese cadete; lo demás queda igual.
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
