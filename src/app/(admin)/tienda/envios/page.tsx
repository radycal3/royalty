'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { Loader2, MapPin, Plus, Route, Trash2 } from 'lucide-react';
import { Badge, Button, Card, PageHeader, Skeleton, useToast } from '@/components/ui';
import { distanciaKm, formatPesos } from '@/lib/tienda/calculo';
import { calcularMapaTarifas, guardarTramos, obtenerEnvios, probarEnvio, type PuntoTarifa } from './actions';
import { SIN_LIMITE, type DatosEnvios, type PruebaEnvio } from './tipos';

const Mapa = dynamic(() => import('@/components/tienda/Mapa'), { ssr: false, loading: () => <Skeleton className="h-[380px] rounded-2xl" /> });

type Fila = { key: string; hasta: string; sinLimite: boolean; costo: string; viajes: string; minimo: string; gratis: string };

const FUENTE: Record<string, string> = {
  google: 'Google Maps · moto con tráfico',
  osrm: 'Ruta más rápida (OpenStreetMap)',
  aproximada: 'Aproximada (línea recta × 1,35)',
  radio: 'Línea recta (modo radio)',
};

function aFilas(d: DatosEnvios): Fila[] {
  return d.zonas.map((z, i) => ({
    key: z.id || String(i),
    hasta: z.radio_km >= SIN_LIMITE ? '' : String(z.radio_km).replace('.', ','),
    sinLimite: z.radio_km >= SIN_LIMITE,
    costo: String(Math.round(z.costo)),
    viajes: String(z.viajes),
    minimo: z.minimo ? String(Math.round(z.minimo)) : '',
    gratis: z.envio_gratis_desde ? String(Math.round(z.envio_gratis_desde)) : '',
  }));
}
const num = (s: string) => Number(String(s).replace(/\./g, '').replace(',', '.'));
const fmtKm = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 2 });

export default function EnviosPage() {
  const { show: showToast, Toast } = useToast();
  const [datos, setDatos] = useState<DatosEnvios | null>(null);
  const [filas, setFilas] = useState<Fila[]>([]);
  const [modo, setModo] = useState<'ruta' | 'radio'>('ruta');
  const [maxKm, setMaxKm] = useState('');
  const [valorViaje, setValorViaje] = useState('');
  const [guardando, setGuardando] = useState(false);
  const [prueba, setPrueba] = useState<{ lat: number; lng: number } | null>(null);
  const [resultado, setResultado] = useState<PruebaEnvio | null>(null);
  const [midiendo, setMidiendo] = useState(false);
  const [puntos, setPuntos] = useState<PuntoTarifa[] | null>(null);
  const [calculandoMapa, setCalculandoMapa] = useState(false);
  const [verDiferencias, setVerDiferencias] = useState(false);

  const cargar = useCallback(async () => {
    const d = await obtenerEnvios();
    setDatos(d);
    setFilas(aFilas(d));
    setModo(d.modo);
    setMaxKm(d.maxKm ? String(d.maxKm).replace('.', ',') : '');
    setValorViaje(String(d.valorViaje));
  }, []);
  useEffect(() => {
    cargar().catch((e) => showToast(e instanceof Error ? e.message : 'Error al cargar', 'error'));
  }, [cargar, showToast]);

  const cambios = useMemo(() => {
    if (!datos) return false;
    return (
      JSON.stringify(filas.map(({ key, ...f }) => f)) !== JSON.stringify(aFilas(datos).map(({ key, ...f }) => f)) ||
      modo !== datos.modo ||
      maxKm !== (datos.maxKm ? String(datos.maxKm).replace('.', ',') : '') ||
      valorViaje !== String(datos.valorViaje)
    );
  }, [datos, filas, modo, maxKm, valorViaje]);

  function set(i: number, campo: keyof Fila, v: string | boolean) {
    setFilas((fs) => fs.map((f, j) => (j === i ? { ...f, [campo]: v } : f)));
  }

  function agregar() {
    setFilas((fs) => {
      const cerradas = fs.filter((f) => !f.sinLimite);
      const ultimoHasta = cerradas.length ? num(cerradas[cerradas.length - 1].hasta) : 0;
      const nueva: Fila = { key: `n${Date.now()}`, hasta: String(ultimoHasta + 1.5).replace('.', ','), sinLimite: false, costo: '', viajes: '', minimo: '', gratis: '' };
      const abierta = fs.find((f) => f.sinLimite);
      return abierta ? [...cerradas, nueva, abierta] : [...fs, nueva];
    });
  }

  async function guardar() {
    setGuardando(true);
    try {
      const r = await guardarTramos({
        tramos: filas.map((f) => ({
          hasta: f.sinLimite ? null : num(f.hasta),
          costo: num(f.costo),
          viajes: num(f.viajes),
          minimo: f.minimo ? num(f.minimo) : 0,
          envio_gratis_desde: f.gratis ? num(f.gratis) : null,
        })),
        modo,
        maxKm: maxKm ? num(maxKm) : null,
        valorViaje: num(valorViaje),
      });
      if (!r.ok) {
        showToast(r.mensaje, 'error');
        return;
      }
      showToast('Tarifas de envío guardadas');
      await cargar();
      if (prueba) medir(prueba);
    } finally {
      setGuardando(false);
    }
  }

  async function medir(p: { lat: number; lng: number }) {
    setPrueba(p);
    setMidiendo(true);
    try {
      setResultado(await probarEnvio(p.lat, p.lng));
    } catch {
      setResultado({ ok: false, mensaje: 'No se pudo medir', km: null, fuente: null });
    } finally {
      setMidiendo(false);
    }
  }

  const vv = num(valorViaje) || 0;

  // Tramos vigentes en pantalla (aunque no estén guardados) para pintar el mapa
  const limites = filas.map((f) => (f.sinLimite ? Infinity : num(f.hasta))).filter((x) => Number.isFinite(x) || x === Infinity);
  const tramoDe = (km: number) => {
    const i = limites.findIndex((l) => km <= l);
    return i === -1 ? limites.length : i;
  };
  const TONOS = ['#f1dfa8', '#e2bf68', '#c9a14a', '#9c7a2c', '#6b5219', '#3d2f0e'];
  const tono = (i: number) => (i >= limites.length ? '#8a8a8a' : TONOS[Math.min(i, TONOS.length - 1)]);

  async function calcularMapa() {
    setCalculandoMapa(true);
    try {
      const r = await calcularMapaTarifas();
      if (!r.ok) showToast(r.mensaje, 'error');
      else setPuntos(r.puntos);
    } finally {
      setCalculandoMapa(false);
    }
  }

  const resumenMapa = useMemo(() => {
    if (!puntos || !datos) return null;
    let cobraDeMenos = 0;
    for (const p of puntos) {
      const recta = distanciaKm(datos.local, p);
      if (tramoDe(p.km) > tramoDe(recta)) cobraDeMenos++;
    }
    return { total: puntos.length, cobraDeMenos };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [puntos, datos, JSON.stringify(limites)]);

  return (
    <div className="space-y-6 pb-28">
      <Toast />
      <PageHeader
        eyebrow="Tienda online"
        title="Envíos por distancia"
        description="El envío se cobra según los km de la ruta más rápida desde el local hasta la casa del cliente. Cada tramo define lo que paga el cliente y cuántos viajes cobra el cadete."
      />

      {!datos ? (
        <Skeleton className="h-96 rounded-2xl" />
      ) : (
        <>
          <Card padded={false} className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b border-border bg-surface-alt text-left">
                    <th className="px-4 py-3">Distancia de ruta</th>
                    <th className="px-3 py-3">Envío al cliente</th>
                    <th className="px-3 py-3">Viajes del cadete</th>
                    <th className="px-3 py-3">Paga al cadete</th>
                    <th className="px-3 py-3">Mínimo de compra</th>
                    <th className="px-3 py-3">Envío gratis desde</th>
                    <th className="w-10" />
                  </tr>
                </thead>
                <tbody>
                  {filas.map((f, i) => {
                    const desde = i === 0 ? 0 : filas[i - 1].sinLimite ? null : num(filas[i - 1].hasta);
                    return (
                      <tr key={f.key} className="border-b border-border/60 last:border-0">
                        <td className="px-4 py-2.5">
                          {f.sinLimite ? (
                            <span className="font-medium text-text-primary">Más de {desde != null ? fmtKm(desde) : '—'} km</span>
                          ) : (
                            <div className="flex items-center gap-2">
                              <span className="text-text-muted">Hasta</span>
                              <input
                                value={f.hasta}
                                onChange={(e) => set(i, 'hasta', e.target.value.replace(/[^\d.,]/g, ''))}
                                inputMode="decimal"
                                className="w-20 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-right tabular-nums focus:border-gold focus:outline-none"
                                aria-label="Hasta km"
                              />
                              <span className="text-text-muted">km</span>
                            </div>
                          )}
                          {i === filas.length - 1 && (
                            <label className="mt-1 flex items-center gap-1.5 text-xs text-text-muted">
                              <input type="checkbox" checked={f.sinLimite} onChange={(e) => set(i, 'sinLimite', e.target.checked)} className="accent-[var(--color-gold-dark)]" />
                              Sin límite (“más de…”)
                            </label>
                          )}
                        </td>
                        <td className="px-3 py-2.5">
                          <CampoPesos valor={f.costo} onChange={(v) => set(i, 'costo', v)} etiqueta="Envío" />
                        </td>
                        <td className="px-3 py-2.5">
                          <input
                            value={f.viajes}
                            onChange={(e) => set(i, 'viajes', e.target.value.replace(/\D/g, '').slice(0, 2))}
                            inputMode="numeric"
                            className="w-16 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-right tabular-nums focus:border-gold focus:outline-none"
                            aria-label="Viajes"
                          />
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-text-secondary">{formatPesos(num(f.viajes || '0') * vv)}</td>
                        <td className="px-3 py-2.5">
                          <CampoPesos valor={f.minimo} onChange={(v) => set(i, 'minimo', v)} etiqueta="Mínimo" placeholder="—" />
                        </td>
                        <td className="px-3 py-2.5">
                          <CampoPesos valor={f.gratis} onChange={(v) => set(i, 'gratis', v)} etiqueta="Gratis desde" placeholder="—" />
                        </td>
                        <td className="px-2">
                          {filas.length > 1 && (
                            <button onClick={() => setFilas((fs) => fs.filter((_, j) => j !== i))} aria-label="Quitar tramo" className="rounded-lg p-1.5 text-text-muted hover:bg-negative-bg hover:text-negative">
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface-alt px-4 py-3">
              <Button variant="ghost" size="sm" onClick={agregar}>
                <Plus className="h-4 w-4" /> Agregar tramo
              </Button>
              <p className="text-xs text-text-muted">Los pedidos ya hechos conservan el envío y los viajes con los que se pidieron.</p>
            </div>
          </Card>

          <div className="grid gap-6 lg:grid-cols-[1fr_1.2fr]">
            <Card className="space-y-5">
              <div>
                <p className="text-sm font-semibold text-text-primary">Valor de cada viaje para el cadete</p>
                <div className="mt-1.5 flex items-center gap-2">
                  <CampoPesos valor={valorViaje} onChange={setValorViaje} etiqueta="Valor del viaje" />
                  <span className="text-xs text-text-muted">por viaje · es el mismo valor de Configuración → Cadetería</span>
                </div>
              </div>
              <div>
                <p className="text-sm font-semibold text-text-primary">Distancia máxima de delivery</p>
                <div className="mt-1.5 flex items-center gap-2">
                  <input
                    value={maxKm}
                    onChange={(e) => setMaxKm(e.target.value.replace(/[^\d.,]/g, ''))}
                    placeholder="Sin máximo"
                    inputMode="decimal"
                    className="w-28 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-right tabular-nums focus:border-gold focus:outline-none"
                    aria-label="Distancia máxima"
                  />
                  <span className="text-xs text-text-muted">km · más lejos, el cliente solo puede elegir retiro</span>
                </div>
              </div>
              <div>
                <p className="text-sm font-semibold text-text-primary">Cómo se mide</p>
                <div className="mt-1.5 flex gap-1 rounded-xl border border-border bg-surface p-1">
                  {(
                    [
                      ['ruta', 'Por ruta (recomendado)'],
                      ['radio', 'En línea recta'],
                    ] as const
                  ).map(([k, l]) => (
                    <button
                      key={k}
                      onClick={() => setModo(k)}
                      className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${modo === k ? 'bg-ink text-white' : 'text-text-secondary hover:text-text-primary'}`}
                    >
                      {l}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-xs leading-relaxed text-text-muted">
                  {datos.googleActivo ? (
                    <>
                      <Badge color="green">Google Maps activo</Badge> Mide la ruta más rápida en moto con el tráfico del momento.
                    </>
                  ) : (
                    <>
                      Hoy mide con la ruta más rápida de OpenStreetMap. Para medir con <strong>Google Maps en moto</strong> cargá la variable{' '}
                      <code className="rounded bg-surface-sunken px-1">GOOGLE_MAPS_API_KEY</code> en Vercel (clave de Google Cloud con “Routes API” habilitada).
                    </>
                  )}
                </p>
              </div>
            </Card>

            <Card>
              <p className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                <Route className="h-4 w-4 text-gold-dark" /> Probá una dirección
              </p>
              <p className="mb-3 text-xs text-text-muted">Tocá el mapa: mide igual que el checkout del cliente{cambios ? ' (con las tarifas guardadas)' : ''}.</p>
              <Mapa
                centro={datos.local}
                zoom={13}
                className="h-[320px] w-full"
                marcadores={[{ id: 'local', lat: datos.local.lat, lng: datos.local.lng, tipo: 'local', etiqueta: 'Royalty' }]}
                pin={prueba}
                onPinChange={medir}
              />
              <div className="mt-3 min-h-[52px]">
                {midiendo ? (
                  <p className="flex items-center gap-2 text-sm text-text-secondary">
                    <Loader2 className="h-4 w-4 animate-spin" /> Midiendo la ruta…
                  </p>
                ) : resultado?.ok ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-positive-bg px-4 py-2.5 text-sm text-positive">
                    <span>
                      <strong>{fmtKm(resultado.km)} km</strong>
                      {resultado.minutos ? ` · ~${resultado.minutos} min` : ''} · {resultado.tramo}
                      <span className="block text-xs opacity-80">{FUENTE[resultado.fuente] ?? resultado.fuente}</span>
                    </span>
                    <span className="text-right">
                      Cliente paga <strong>{formatPesos(resultado.costo)}</strong>
                      <span className="block text-xs">
                        Cadete: {resultado.viajes} viaje{resultado.viajes === 1 ? '' : 's'} · {formatPesos(resultado.pagoCadete)}
                      </span>
                    </span>
                  </div>
                ) : resultado ? (
                  <p className="rounded-xl bg-negative-bg px-4 py-2.5 text-sm text-negative">{resultado.mensaje}</p>
                ) : (
                  <p className="flex items-center gap-2 text-sm text-text-muted">
                    <MapPin className="h-4 w-4" /> Tocá un punto del mapa
                  </p>
                )}
              </div>
            </Card>
          </div>
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="flex items-center gap-2 text-sm font-semibold text-text-primary">
                  <Route className="h-4 w-4 text-gold-dark" /> Mapa de tarifas por ruta real
                </p>
                <p className="text-xs text-text-muted">
                  Cada punto es una dirección medida por calles desde el local, pintada según el tramo que le toca. Más oscuro, más caro.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {puntos && (
                  <label className="flex items-center gap-1.5 text-xs text-text-secondary">
                    <input type="checkbox" checked={verDiferencias} onChange={(e) => setVerDiferencias(e.target.checked)} className="accent-[var(--color-gold-dark)]" />
                    Marcar dónde los círculos cobraban de menos
                  </label>
                )}
                <Button variant="secondary" size="sm" onClick={calcularMapa} loading={calculandoMapa}>
                  {puntos ? 'Recalcular' : 'Calcular mapa'}
                </Button>
              </div>
            </div>
            {calculandoMapa && !puntos && <p className="mt-3 text-sm text-text-secondary">Midiendo unas 800 direcciones por calles… tarda unos segundos.</p>}
            {puntos && datos && (
              <div className="mt-4 space-y-3">
                <Mapa
                  centro={datos.local}
                  zoom={12}
                  className="h-[440px] w-full"
                  marcadores={[{ id: 'local', lat: datos.local.lat, lng: datos.local.lng, tipo: 'local', etiqueta: 'Royalty' }]}
                  circulos={puntos.map((p, i) => {
                    const t = tramoDe(p.km);
                    const peor = verDiferencias && t > tramoDe(distanciaKm(datos.local, p));
                    return {
                      id: `t${i}`,
                      lat: p.lat,
                      lng: p.lng,
                      radioKm: 0.27,
                      color: verDiferencias ? (peor ? '#c2312b' : '#d8d2c4') : tono(t),
                      relleno: verDiferencias ? (peor ? 0.7 : 0.35) : 0.62,
                      etiqueta: `${fmtKm(p.km)} km por ruta · ${fmtKm(distanciaKm(datos.local, p))} km en línea recta`,
                    };
                  })}
                />
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-text-secondary">
                  {verDiferencias ? (
                    <span className="flex items-center gap-1.5">
                      <span className="h-3 w-3 rounded-sm" style={{ background: '#c2312b' }} /> Con círculos se cobraba un tramo más barato que el real
                    </span>
                  ) : (
                    filas.map((f, i) => (
                      <span key={f.key} className="flex items-center gap-1.5">
                        <span className="h-3 w-3 rounded-sm" style={{ background: tono(i) }} />
                        {f.sinLimite ? 'Más lejos' : `Hasta ${f.hasta} km`} · {formatPesos(num(f.costo || '0'))}
                      </span>
                    ))
                  )}
                </div>
                {resumenMapa && resumenMapa.cobraDeMenos > 0 && (
                  <p className="rounded-xl bg-warning-bg px-4 py-2.5 text-sm text-warning">
                    En <strong>{Math.round((resumenMapa.cobraDeMenos / resumenMapa.total) * 100)}%</strong> de las direcciones medidas, cobrar por círculo (como Pedix) daba un
                    tramo más barato que la distancia real que maneja el cadete.
                  </p>
                )}
              </div>
            )}
          </Card>
        </>
      )}

      {cambios && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-ink/95 px-4 py-3 backdrop-blur lg:left-64">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <p className="text-sm text-white/80">Tenés cambios sin guardar en las tarifas de envío.</p>
            <div className="flex gap-2">
              <Button variant="ghost" className="text-white/70 hover:text-white" onClick={() => datos && (setFilas(aFilas(datos)), setModo(datos.modo), setMaxKm(datos.maxKm ? String(datos.maxKm).replace('.', ',') : ''), setValorViaje(String(datos.valorViaje)))}>
                Descartar
              </Button>
              <Button variant="gold" onClick={guardar} loading={guardando}>
                Guardar tarifas
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function CampoPesos({ valor, onChange, etiqueta, placeholder = '0' }: { valor: string; onChange: (v: string) => void; etiqueta: string; placeholder?: string }) {
  return (
    <div className="relative w-32">
      <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-xs text-text-muted">$</span>
      <input
        value={valor ? Number(valor).toLocaleString('es-AR') : ''}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 9))}
        inputMode="numeric"
        placeholder={placeholder}
        aria-label={etiqueta}
        className="w-full rounded-lg border border-border bg-surface py-1.5 pl-6 pr-2.5 text-right tabular-nums focus:border-gold focus:outline-none"
      />
    </div>
  );
}
