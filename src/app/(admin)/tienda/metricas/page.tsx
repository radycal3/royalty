'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { MessageCircle } from 'lucide-react';
import { Card, PageHeader, Skeleton, StatCard } from '@/components/ui';
import { formatPesos, linkWhatsApp } from '@/lib/tienda/calculo';
import { obtenerMetricas, type Metricas } from './actions';
import AnunciosMeta from './AnunciosMeta';

const Mapa = dynamic(() => import('@/components/tienda/Mapa'), { ssr: false, loading: () => <Skeleton className="h-80 rounded-2xl" /> });

// ─── Fechas ──────────────────────────────────────────────────────────────

function hoyAR() {
  const d = new Date(Date.now() - 6 * 3600e3);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(d);
}
function menos(f: string, n: number) {
  const d = new Date(f + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() - n);
  return d.toISOString().slice(0, 10);
}
const RANGOS = [
  { key: '7', label: '7 días', dias: 7 },
  { key: '30', label: '30 días', dias: 30 },
  { key: '90', label: '90 días', dias: 90 },
];
const DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);
const fmtFecha = (f: string) => {
  const d = new Date(f + 'T12:00:00');
  return `${d.getDate()}/${d.getMonth() + 1}`;
};

// ─── Piezas de gráficos (un solo tono: magnitud) ─────────────────────────

function Titulo({ children, sub }: { children: React.ReactNode; sub?: string }) {
  return (
    <div className="mb-4">
      <h2 className="font-display text-2xl text-text-primary">{children}</h2>
      {sub && <p className="text-sm text-text-secondary">{sub}</p>}
    </div>
  );
}

function Columnas({ datos, valor, formato, titulo }: { datos: Metricas['diario']; valor: (d: Metricas['diario'][number]) => number; formato: (n: number) => string; titulo: string }) {
  const max = Math.max(1, ...datos.map(valor));
  const etiquetaCada = Math.ceil(datos.length / 10);
  return (
    <div>
      <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">{titulo}</p>
      <div className="flex h-36 items-end gap-[2px]" role="img" aria-label={titulo}>
        {datos.map((d, i) => {
          const v = valor(d);
          return (
            <div key={d.fecha} className="group relative flex h-full flex-1 items-end">
              <div
                className="w-full rounded-t-[4px] bg-gold transition-colors group-hover:bg-gold-dark"
                style={{ height: `${Math.max(v > 0 ? 3 : 0, (v / max) * 100)}%` }}
              />
              <div className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-lg bg-ink px-2 py-1 text-[11px] text-white shadow-lg group-hover:block">
                {fmtFecha(d.fecha)} · {formato(v)}
              </div>
              {i % etiquetaCada === 0 && <span className="absolute -bottom-5 left-0 text-[10px] text-text-muted">{fmtFecha(d.fecha)}</span>}
            </div>
          );
        })}
      </div>
      <div className="h-5" />
    </div>
  );
}

function Barras({ filas, max }: { filas: { etiqueta: string; valor: number; detalle?: string }[]; max?: number }) {
  const m = max ?? Math.max(1, ...filas.map((f) => f.valor));
  if (filas.length === 0) return <p className="text-sm text-text-muted">Sin datos en este período.</p>;
  return (
    <ul className="space-y-2.5">
      {filas.map((f) => (
        <li key={f.etiqueta} title={`${f.etiqueta}: ${f.detalle ?? f.valor}`}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="truncate font-medium capitalize text-text-primary">{f.etiqueta}</span>
            <span className="shrink-0 tabular-nums text-text-secondary">{f.detalle ?? f.valor}</span>
          </div>
          <div className="h-2 rounded-full bg-surface-sunken">
            <div className="h-2 rounded-full bg-gold" style={{ width: `${(f.valor / m) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

function Embudo({ pasos }: { pasos: Metricas['embudo'] }) {
  const base = pasos[0]?.sesiones || 0;
  return (
    <ol className="space-y-3">
      {pasos.map((p, i) => {
        const prev = i > 0 ? pasos[i - 1].sesiones : p.sesiones;
        const caida = i > 0 && prev > 0 ? 100 - pct(p.sesiones, prev) : 0;
        return (
          <li key={p.paso}>
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="font-medium text-text-primary">
                {i + 1}. {p.paso}
              </span>
              <span className="tabular-nums text-text-secondary">
                <strong className="text-text-primary">{p.sesiones.toLocaleString('es-AR')}</strong> · {pct(p.sesiones, base)}%
                {i > 0 && caida > 0 && <span className="ml-2 text-xs text-negative">−{Math.round(caida)}% en este paso</span>}
              </span>
            </div>
            <div className="h-7 rounded-lg bg-surface-sunken">
              <div className="h-7 rounded-lg bg-gradient-to-r from-gold to-gold-dark" style={{ width: `${base ? Math.max(2, pct(p.sesiones, base)) : 0}%` }} />
            </div>
          </li>
        );
      })}
    </ol>
  );
}

function MapaCalor({ calor }: { calor: number[][] }) {
  const max = Math.max(1, ...calor.flat());
  // Solo las horas con actividad (más 1 de margen) para no mostrar 24 columnas vacías
  const horasActivas = calor[0].map((_, h) => calor.some((d) => d[h] > 0));
  let desde = horasActivas.indexOf(true);
  let hasta = horasActivas.lastIndexOf(true);
  if (desde === -1) {
    desde = 18;
    hasta = 23;
  }
  const horas: number[] = [];
  for (let h = Math.max(0, desde - 1); h <= Math.min(23, hasta + 1); h++) horas.push(h);
  return (
    <div className="overflow-x-auto">
      <table className="border-separate border-spacing-[3px] text-xs">
        <thead>
          <tr>
            <th />
            {horas.map((h) => (
              <th key={h} className="px-0 text-center font-medium text-text-muted">
                {h}h
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {calor.map((fila, d) => (
            <tr key={d}>
              <th className="pr-2 text-left font-medium text-text-secondary">{DIAS[d]}</th>
              {horas.map((h) => {
                const v = fila[h];
                return (
                  <td
                    key={h}
                    title={`${DIAS[d]} ${h}:00 · ${v} pedido${v === 1 ? '' : 's'}`}
                    className="h-8 w-10 rounded-md text-center tabular-nums"
                    style={{
                      background: v ? `color-mix(in oklab, var(--color-gold-dark) ${15 + (v / max) * 85}%, var(--color-surface))` : 'var(--color-surface-sunken)',
                      color: v / max > 0.55 ? 'white' : 'var(--color-text-secondary)',
                    }}
                  >
                    {v || ''}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Tabla({ cabeceras, filas, alinear }: { cabeceras: string[]; filas: React.ReactNode[][]; alinear?: ('l' | 'r')[] }) {
  if (filas.length === 0) return <p className="text-sm text-text-muted">Sin datos en este período.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left">
            {cabeceras.map((c, i) => (
              <th key={c} className={`px-3 py-2 ${alinear?.[i] === 'r' ? 'text-right' : ''}`}>
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {filas.map((f, i) => (
            <tr key={i} className="border-b border-border/50 last:border-0">
              {f.map((c, j) => (
                <td key={j} className={`px-3 py-2 ${alinear?.[j] === 'r' ? 'text-right tabular-nums' : ''}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const minTxt = (m: number | null) => (m == null ? '—' : `${Math.round(m)} min`);

// ─── Página ──────────────────────────────────────────────────────────────

export default function MetricasTiendaPage() {
  const hoy = useMemo(hoyAR, []);
  const [rango, setRango] = useState<string>('30');
  const [desde, setDesde] = useState(menos(hoy, 29));
  const [hasta, setHasta] = useState(hoy);
  const [m, setM] = useState<Metricas | null>(null);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const cargar = useCallback(async (d: string, h: string) => {
    setCargando(true);
    setError(null);
    try {
      setM(await obtenerMetricas(d, h));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudieron calcular las métricas');
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar(desde, hasta);
  }, [desde, hasta, cargar]);

  function elegir(key: string, dias: number) {
    setRango(key);
    setDesde(menos(hoy, dias - 1));
    setHasta(hoy);
  }

  const k = m?.kpis;
  const sinTrafico = m && m.kpis.sesiones === 0;

  return (
    <div className="space-y-8 pb-16">
      <PageHeader
        eyebrow="Tienda online"
        title="Métricas de la tienda"
        description="Visitas, conversión y de dónde llegan tus clientes, cruzado con tus pedidos reales. Las ventas y el beneficio completo siguen en el Dashboard."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-xl border border-border bg-surface p-1">
              {RANGOS.map((r) => (
                <button
                  key={r.key}
                  onClick={() => elegir(r.key, r.dias)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${rango === r.key ? 'bg-ink text-white' : 'text-text-secondary hover:text-text-primary'}`}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <input
              type="date"
              value={desde}
              max={hasta}
              onChange={(e) => {
                setRango('custom');
                setDesde(e.target.value);
              }}
              className="rounded-xl border border-border bg-surface px-2.5 py-1.5 text-xs"
              aria-label="Desde"
            />
            <input
              type="date"
              value={hasta}
              min={desde}
              max={hoy}
              onChange={(e) => {
                setRango('custom');
                setHasta(e.target.value);
              }}
              className="rounded-xl border border-border bg-surface px-2.5 py-1.5 text-xs"
              aria-label="Hasta"
            />
          </div>
        }
      />

      {error && <div className="rounded-2xl border border-negative/20 bg-negative-bg px-4 py-3 text-sm text-negative">{error}</div>}

      {!m ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-[104px] rounded-2xl" />
          ))}
        </div>
      ) : (
        <div className={`space-y-8 transition-opacity ${cargando ? 'opacity-60' : ''}`}>
          {/* KPIs */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 stagger">
            <StatCard emphasis label="Ventas tienda" value={formatPesos(k!.ventas)} hint={`${k!.pedidos} pedidos · ticket ${formatPesos(k!.ticket)}`} />
            <StatCard label="Conversión" value={k!.conversion == null ? '—' : `${k!.conversion}%`} hint="de las visitas terminan en compra" tone="gold" />
            <StatCard label="Visitantes" value={k!.visitantes.toLocaleString('es-AR')} hint={`${k!.sesiones.toLocaleString('es-AR')} visitas · rebote ${k!.rebote ?? '—'}%`} />
            <StatCard label="Clientes" value={k!.clientes} hint={`${k!.clientesNuevos} nuevos · ${k!.clientes - k!.clientesNuevos} que vuelven`} />
            <StatCard label="Envíos cobrados" value={formatPesos(k!.envioCobrado)} />
            <StatCard label="Descuentos" value={formatPesos(k!.descuentos)} hint="cupones y promos" />
            <StatCard label="Cancelados" value={k!.cancelados} tone={k!.cancelados > 0 ? 'negative' : 'default'} />
            <StatCard label="Demora total promedio" value={minTxt(m.tiempos.total)} hint="del pedido a la entrega (delivery)" />
          </div>

          {sinTrafico && (
            <Card>
              <p className="text-sm text-text-secondary">
                Todavía no hay visitas medidas en este rango. Las métricas de tráfico arrancan cuando la tienda nueva empieza a recibir gente.
              </p>
            </Card>
          )}

          {/* Embudo + fuentes */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <Titulo sub="Cuántas visitas llegan a cada paso. Donde más se cae, ahí hay que mejorar.">Embudo de compra</Titulo>
              <Embudo pasos={m.embudo} />
            </Card>
            <Card>
              <Titulo sub="Visitas por origen y cuántas terminan en compra.">De dónde llegan</Titulo>
              <Tabla
                cabeceras={['Origen', 'Visitas', 'Compras', 'Conv.', 'Ventas']}
                alinear={['l', 'r', 'r', 'r', 'r']}
                filas={m.fuentes.slice(0, 10).map((f) => [
                  <span key="f" className="capitalize">{f.fuente}</span>,
                  f.sesiones,
                  f.compras,
                  `${pct(f.compras, f.sesiones)}%`,
                  formatPesos(f.ventas),
                ])}
              />
              <div className="mt-5">
                <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">Dispositivo</p>
                <Barras filas={m.dispositivos.map((d) => ({ etiqueta: d.dispositivo, valor: d.sesiones, detalle: `${d.sesiones} visitas · ${pct(d.compras, d.sesiones)}% conv.` }))} />
              </div>
            </Card>
          </div>

          {/* Anuncios de Meta → pedidos reales */}
          <AnunciosMeta desde={desde} hasta={hasta} />

          {/* Evolución */}
          <Card>
            <Titulo sub="Cada barra es una noche operativa.">Evolución</Titulo>
            <div className="grid gap-8 lg:grid-cols-3">
              <Columnas datos={m.diario} valor={(d) => d.ventas} formato={formatPesos} titulo="Ventas" />
              <Columnas datos={m.diario} valor={(d) => d.pedidos} formato={(n) => `${n} pedidos`} titulo="Pedidos" />
              <Columnas datos={m.diario} valor={(d) => d.sesiones} formato={(n) => `${n} visitas`} titulo="Visitas" />
            </div>
          </Card>

          {/* Calor + mapa */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <Titulo sub="Pedidos por día y hora: para armar turnos y saber cuándo pautar.">Cuándo te piden</Titulo>
              <MapaCalor calor={m.calor} />
            </Card>
            <Card>
              <Titulo sub={`${m.puntos.length} pedidos con ubicación. Cada punto es un pedido.`}>Dónde te piden</Titulo>
              <Mapa
                centro={m.local}
                zoom={12}
                className="h-80 w-full"
                marcadores={[{ id: 'local', lat: m.local.lat, lng: m.local.lng, tipo: 'local', etiqueta: 'Royalty' }]}
                circulos={m.puntos.map((p, i) => ({ id: `p${i}`, lat: p.lat, lng: p.lng, radioKm: 0.09, color: '#b8903b', etiqueta: formatPesos(p.total) }))}
              />
            </Card>
          </div>

          {/* Productos */}
          <Card>
            <Titulo sub="Qué miran, qué agregan y qué compran. Un producto muy visto y poco vendido merece mejor foto, precio o descripción.">Productos</Titulo>
            <Tabla
              cabeceras={['Producto', 'Vistas', 'Al carrito', 'Vendidos', 'Ventas', 'Vista → compra']}
              alinear={['l', 'r', 'r', 'r', 'r', 'r']}
              filas={m.productos.slice(0, 30).map((p) => [
                <span key="n" className="font-medium text-text-primary">{p.nombre}</span>,
                p.vistas,
                p.agregados,
                p.vendidos,
                formatPesos(p.ventas),
                p.vistas ? `${Math.min(100, pct(p.vendidos, p.vistas))}%` : '—',
              ])}
            />
          </Card>

          {/* Clientes */}
          <Card>
            <Titulo sub="Los que más gastaron en el período. Un mensaje a tiempo los hace volver.">Mejores clientes</Titulo>
            <Tabla
              cabeceras={['Cliente', 'Pedidos', 'Gastado', 'Último', '']}
              alinear={['l', 'r', 'r', 'r', 'r']}
              filas={m.clientesTop.map((c) => [
                <span key="n" className="font-medium text-text-primary">
                  {c.nombre} {c.nuevo && <span className="ml-1 rounded-full bg-gold-bg px-2 py-0.5 text-[10px] font-bold uppercase text-gold-dark">nuevo</span>}
                </span>,
                c.pedidos,
                formatPesos(c.gastado),
                fmtFecha(c.ultimo),
                <a
                  key="w"
                  href={linkWhatsApp(c.telefono, `¡Hola ${c.nombre.split(' ')[0]}! Gracias por elegir Royalty 👑`)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline"
                >
                  <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                </a>,
              ])}
            />
          </Card>

          {/* Operación */}
          <div className="grid gap-6 lg:grid-cols-2">
            <Card>
              <Titulo sub="Promedios del período.">Tiempos de la operación</Titulo>
              <Barras
                max={Math.max(1, m.tiempos.total || 0, m.tiempos.cocina || 0)}
                filas={[
                  { etiqueta: 'Aceptar el pedido', valor: m.tiempos.aceptar || 0, detalle: minTxt(m.tiempos.aceptar) },
                  { etiqueta: 'Cocina (aceptado → listo)', valor: m.tiempos.cocina || 0, detalle: minTxt(m.tiempos.cocina) },
                  { etiqueta: 'Esperando cadete', valor: m.tiempos.esperaDespacho || 0, detalle: minTxt(m.tiempos.esperaDespacho) },
                  { etiqueta: 'Viaje del cadete', valor: m.tiempos.viaje || 0, detalle: minTxt(m.tiempos.viaje) },
                  { etiqueta: 'Total delivery', valor: m.tiempos.total || 0, detalle: minTxt(m.tiempos.total) },
                  { etiqueta: 'Retiro: hasta estar listo', valor: m.tiempos.retiroListo || 0, detalle: minTxt(m.tiempos.retiroListo) },
                ]}
              />
            </Card>
            <Card>
              <Titulo sub="Entregas, viajes (unidades de distancia) y tiempo de viaje promedio.">Cadetes</Titulo>
              <Tabla
                cabeceras={['Cadete', 'Entregas', 'Viajes', 'Viaje prom.']}
                alinear={['l', 'r', 'r', 'r']}
                filas={m.cadetes.map((c) => [c.nombre, c.entregas, c.viajes, minTxt(c.viajeProm)])}
              />
            </Card>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <Card>
              <Titulo>Medios de pago</Titulo>
              <Barras filas={m.pagos.map((p) => ({ etiqueta: p.medio, valor: p.ventas, detalle: `${p.pedidos} · ${formatPesos(p.ventas)}` }))} />
            </Card>
            <Card>
              <Titulo>Forma de entrega</Titulo>
              <Barras filas={m.entregas.map((p) => ({ etiqueta: p.tipo, valor: p.pedidos, detalle: `${p.pedidos} · ${formatPesos(p.ventas)}` }))} />
              <div className="mt-5">
                <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">Por zona</p>
                <Barras filas={m.zonas.map((z) => ({ etiqueta: z.zona, valor: z.pedidos, detalle: `${z.pedidos} · envío ${formatPesos(z.envio)}` }))} />
              </div>
            </Card>
            <Card>
              <Titulo>Cupones y cancelaciones</Titulo>
              <Tabla
                cabeceras={['Cupón', 'Usos', 'Descuento']}
                alinear={['l', 'r', 'r']}
                filas={m.cupones.map((c) => [c.codigo, c.usos, formatPesos(c.descuento)])}
              />
              <div className="mt-5">
                <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">Motivos de cancelación</p>
                <Barras filas={m.cancelaciones.map((c) => ({ etiqueta: c.motivo, valor: c.pedidos }))} />
              </div>
              {m.canceladoPor.length > 0 && (
                <div className="mt-5">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">Quién canceló</p>
                  <Barras filas={m.canceladoPor.map((c) => ({ etiqueta: c.nombre, valor: c.pedidos }))} />
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
