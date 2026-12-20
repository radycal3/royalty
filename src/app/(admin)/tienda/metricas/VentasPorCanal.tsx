'use client';

import { useEffect, useState } from 'react';
import { ChevronDown, CircleCheck, CirclePlay, Clock, Globe, Link2, Megaphone, MessageCircle, MousePointerClick, PencilLine, Send, Share2, TriangleAlert, type LucideIcon } from 'lucide-react';
import { Card, Skeleton } from '@/components/ui';
import { formatPesos } from '@/lib/tienda/calculo';
import { CANALES, LINKS_CANAL, type CanalKey, type GrupoCanal } from '@/lib/tienda/canales';
import { obtenerCanales, type FilaCanal, type PedidoCanal, type ResumenCanales } from './canales';

const PARAMETROS = 'utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.name}}&utm_term={{adset.name}}&utm_content={{ad.name}}';
const ESTADOS: Record<string, string> = { nuevo: 'Nuevo', preparando: 'En cocina', listo: 'Listo', en_camino: 'En camino', entregado: 'Entregado', cancelado: 'Cancelado' };

// Regla para decidir sobre una campaña
const TOPE_USD = 3; // costo por venta hasta el que conviene seguir invirtiendo
const GASTO_MINIMO_USD = 30; // con menos gasto, el costo todavía es azar
const GASTO_LIMITE_USD = 60; // hasta acá se le da tiempo a una campaña dudosa

const GRUPOS: Record<GrupoCanal, { nombre: string; color: string }> = {
  pago: { nombre: 'Publicidad paga', color: '#b5832a' },
  propio: { nombre: 'Tus links gratis', color: '#2c6e8f' },
  sin: { nombre: 'Sin origen identificado', color: '#c9c2b5' },
};
const ORDEN: GrupoCanal[] = ['pago', 'propio', 'sin'];

const ICONOS: Record<CanalKey, LucideIcon> = {
  'meta-web': Megaphone,
  'wa-anuncio': Megaphone,
  'wa-masivo': Send,
  'ig-bio': Link2,
  'ig-historias': CirclePlay,
  'ig-wa': MessageCircle,
  'wa-sin': MessageCircle,
  'redes-sin': Share2,
  otros: Globe,
  directo: MousePointerClick,
  mano: PencilLine,
};

const usd = (n: number) => `US$ ${n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const cant = (n: number, uno: string, varios: string) => `${n.toLocaleString('es-AR')} ${n === 1 ? uno : varios}`;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

// ─── Veredicto de una campaña ────────────────────────────────────────────

type Tono = 'bien' | 'mal' | 'espera';
function veredicto(canal: CanalKey, f: FilaCanal | undefined): { tono: Tono; titulo: string; detalle: string } {
  const ventas = f?.pedidosConGasto ?? 0;
  const gasto = f?.gastoUsd;
  if (gasto == null) {
    const n = f?.pedidos ?? 0;
    return {
      tono: 'espera',
      titulo: 'Falta cargar el gasto',
      detalle: n > 0 ? `Con ${cant(n, 'venta', 'ventas')}, conviene si gastaste hasta ${usd(n * TOPE_USD)}.` : 'Todavía no trajo ventas en este período.',
    };
  }
  const costo = ventas > 0 ? gasto / ventas : null;
  if (gasto < GASTO_MINIMO_USD) return { tono: 'espera', titulo: 'Es pronto para decidir', detalle: `Gastaste ${usd(gasto)}. Con ${usd(GASTO_MINIMO_USD)} el dato ya es confiable.` };
  if (costo != null && costo <= TOPE_USD) return { tono: 'bien', titulo: 'Conviene mantenerla', detalle: 'Podés subirle el presupuesto de a poco.' };
  if (costo != null && costo <= TOPE_USD * 2 && gasto < GASTO_LIMITE_USD) return { tono: 'espera', titulo: 'Dale un poco más', detalle: `Está cara, pero cerca. Volvé a mirarla a los ${usd(GASTO_LIMITE_USD)} de gasto.` };
  // En WhatsApp parte de las ventas se carga a mano y no se ve: no alcanza para mandar a pausar
  if (canal === 'wa-anuncio') return { tono: 'espera', titulo: 'Parece cara, revisala', detalle: 'Puede haber ventas cargadas a mano que acá no se ven.' };
  return { tono: 'mal', titulo: 'Pausala o cambiá el anuncio', detalle: costo == null ? `Gastaste ${usd(gasto)} sin ventas.` : `Cada venta te cuesta más de ${usd(TOPE_USD)}.` };
}
const TONOS: Record<Tono, { clase: string; Icono: LucideIcon }> = {
  bien: { clase: 'bg-positive-bg text-positive', Icono: CircleCheck },
  mal: { clase: 'bg-negative-bg text-negative', Icono: TriangleAlert },
  espera: { clase: 'bg-surface-sunken text-text-secondary', Icono: Clock },
};

function Medidor({ costo }: { costo: number }) {
  const max = TOPE_USD * 2;
  return (
    <div className="mt-4">
      <div className="relative h-2.5 rounded-full" style={{ background: 'linear-gradient(to right, var(--color-positive-bg) 50%, var(--color-negative-bg) 50%)' }}>
        <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-border-strong" />
        <span
          className={`absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-surface shadow-card-hover ${costo <= TOPE_USD ? 'bg-positive' : 'bg-negative'}`}
          style={{ left: `${Math.min(97, Math.max(3, (costo / max) * 100))}%` }}
        />
      </div>
      <div className="relative mt-2 flex justify-between text-xs text-text-secondary">
        <span>Conviene</span>
        <span className="absolute left-1/2 -translate-x-1/2 font-semibold">US$ {TOPE_USD}</span>
        <span>Cara</span>
      </div>
    </div>
  );
}

function Campana({ canal, fila }: { canal: CanalKey; fila: FilaCanal | undefined }) {
  const v = veredicto(canal, fila);
  const { clase, Icono } = TONOS[v.tono];
  return (
    <div className="rounded-2xl border border-border p-5">
      <p className="text-sm font-semibold text-text-primary">{CANALES[canal].nombre}</p>
      <div className={`mt-3 flex items-start gap-2.5 rounded-xl px-3.5 py-3 ${clase}`}>
        <Icono size={18} className="mt-0.5 shrink-0" />
        <div>
          <p className="font-semibold">{v.titulo}</p>
          <p className="text-sm text-text-secondary">{v.detalle}</p>
        </div>
      </div>
      {fila?.costoUsd != null ? (
        <>
          <div className="mt-4 flex items-end justify-between gap-4">
            <div>
              <p className="text-sm text-text-secondary">Te cuesta cada venta</p>
              <p className="text-3xl font-semibold text-text-primary">{usd(fila.costoUsd)}</p>
            </div>
            <p className="text-right text-sm text-text-secondary">
              <span className="block font-semibold text-text-primary">{cant(fila.pedidos, 'venta', 'ventas')}</span>
              {formatPesos(fila.ventas)}
            </p>
          </div>
          <Medidor costo={fila.costoUsd} />
        </>
      ) : (
        <div className="mt-4">
          <p className="text-3xl font-semibold text-text-primary">{cant(fila?.pedidos ?? 0, 'venta', 'ventas')}</p>
          <p className="text-sm text-text-secondary">
            {formatPesos(fila?.ventas ?? 0)} · entraron {cant(fila?.personas ?? 0, 'persona', 'personas')}
          </p>
        </div>
      )}
    </div>
  );
}

// ─── Detalle al abrir un canal ───────────────────────────────────────────

function Pasos({ f, color }: { f: FilaCanal; color: string }) {
  const pasos = [
    { n: f.personas, t: 'Entraron' },
    { n: f.agregaron, t: 'Agregaron al carrito' },
    { n: f.pedidos, t: 'Pedidos' },
  ];
  const max = Math.max(1, ...pasos.map((p) => p.n));
  return (
    <ul className="space-y-2">
      {pasos.map((p) => (
        <li key={p.t} className="flex items-center gap-3 text-sm">
          <span className="w-40 shrink-0 text-text-secondary">{p.t}</span>
          <span className="h-3 flex-1">
            <span className="block h-3 rounded-r-[4px]" style={{ width: `${p.n ? Math.max(1.5, (p.n / max) * 100) : 0}%`, background: color }} />
          </span>
          <span className="w-12 shrink-0 text-right font-semibold tabular-nums text-text-primary">{p.n.toLocaleString('es-AR')}</span>
        </li>
      ))}
    </ul>
  );
}

function Detalle({ canal, anuncios, pedidos, color }: { canal: FilaCanal; anuncios: FilaCanal[]; pedidos: PedidoCanal[]; color: string }) {
  return (
    <div className="space-y-5 rounded-xl bg-surface-alt p-4">
      {canal.personas > 0 && <Pasos f={canal} color={color} />}
      {anuncios.length > 0 && (
        <div>
          <p className="mb-2 text-sm font-semibold text-text-primary">Por anuncio</p>
          <ul className="divide-y divide-border">
            {anuncios.map((a) => (
              <li key={a.key} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-sm">
                <span className="min-w-0">
                  <span className="font-medium text-text-primary">{a.nombre}</span>
                  {a.detalle && <span className="block text-xs text-text-secondary">{a.detalle}</span>}
                </span>
                <span className="tabular-nums text-text-secondary">
                  {cant(a.personas, 'persona', 'personas')} · <strong className="text-text-primary">{cant(a.pedidos, 'venta', 'ventas')}</strong> · {formatPesos(a.ventas)}
                  {a.costoUsd != null && ` · ${usd(a.costoUsd)} por venta`}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <p className="mb-2 text-sm font-semibold text-text-primary">Pedidos</p>
        {pedidos.length === 0 ? (
          <p className="text-sm text-text-secondary">Ninguno en este período.</p>
        ) : (
          <ul className="max-h-80 divide-y divide-border overflow-y-auto">
            {pedidos.map((p) => (
              <li key={p.id} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-sm">
                <span>
                  <span className="font-medium text-text-primary">#{p.numero} {p.cliente}</span>
                  <span className="block text-xs text-text-secondary">
                    {[p.nuevo ? 'Cliente nuevo' : 'Ya había comprado', p.anuncio && `anuncio ${p.anuncio}`, p.porTelefono && 'reconocido por su teléfono'].filter(Boolean).join(' · ')}
                  </span>
                </span>
                <span className={`tabular-nums ${p.estado === 'cancelado' ? 'text-negative' : 'text-text-secondary'}`}>
                  {p.fecha.split('-').reverse().slice(0, 2).join('/')} · {formatPesos(p.total)} · {ESTADOS[p.estado] || p.estado}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Copiable({ texto }: { texto: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button
      onClick={() =>
        navigator.clipboard
          .writeText(texto)
          .then(() => {
            setOk(true);
            setTimeout(() => setOk(false), 1500);
          })
          .catch(() => undefined)
      }
      className="shrink-0 rounded-lg border border-border bg-surface px-3 py-1.5 text-xs font-semibold text-text-primary hover:border-gold"
    >
      {ok ? 'Copiado' : 'Copiar'}
    </button>
  );
}

// ─── Vista (separada de la carga de datos) ───────────────────────────────

export function VistaCanales({ d }: { d: ResumenCanales }) {
  const [abierto, setAbierto] = useState<string | null>(null);

  const fila = (k: CanalKey) => d.canales.find((c) => c.key === k);
  const grupos = ORDEN.map((g) => {
    const cs = d.canales.filter((c) => CANALES[c.key].grupo === g);
    return { g, ventas: cs.reduce((a, c) => a + c.ventas, 0), pedidos: cs.reduce((a, c) => a + c.pedidos, 0) };
  });
  const lista = d.canales.filter((c) => c.pedidos > 0 || c.cancelados > 0 || c.personas > 0).sort((a, b) => b.ventas - a.ventas || b.personas - a.personas);
  const max = Math.max(1, ...lista.map((c) => c.ventas));
  const mejor = lista.find((c) => CANALES[c.key].etiquetado && c.pedidos > 0);
  // El último es el resto, así los tres suman 100
  const partes = [pct(grupos[0].ventas, d.total.ventas), pct(grupos[1].ventas, d.total.ventas)];
  if (d.total.ventas > 0) partes.push(100 - partes[0] - partes[1]);
  else partes.push(0);
  const sinOrigen = partes[2];

  return (
    <div className="space-y-9">
      {/* De dónde vino la plata */}
      <div>
        <p className="text-4xl font-semibold text-text-primary">{formatPesos(d.total.ventas)}</p>
        <p className="mt-1 text-sm text-text-secondary">
          en {cant(d.total.pedidos, 'pedido', 'pedidos')}
          {d.total.cancelados > 0 && `. Otros ${d.total.cancelados} se cancelaron y no suman`}
        </p>
        {d.total.ventas > 0 && (
          <div className="mt-5 flex h-9 gap-[2px] overflow-hidden rounded-lg" role="img" aria-label={grupos.map((x, i) => `${GRUPOS[x.g].nombre} ${partes[i]}%`).join(', ')}>
            {grupos
              .filter((x) => x.ventas > 0)
              .map((x) => (
                <div key={x.g} title={`${GRUPOS[x.g].nombre}: ${formatPesos(x.ventas)}`} style={{ flexGrow: x.ventas, flexBasis: 0, minWidth: 4, background: GRUPOS[x.g].color }} />
              ))}
          </div>
        )}
        <ul className="mt-4 grid gap-4 sm:grid-cols-3">
          {grupos.map((x, i) => (
            <li key={x.g} className="flex gap-2.5">
              <span className="mt-1 h-3 w-3 shrink-0 rounded-[3px]" style={{ background: GRUPOS[x.g].color }} />
              <span className="text-sm text-text-secondary">
                {GRUPOS[x.g].nombre}
                <span className="block text-lg font-semibold text-text-primary">{partes[i]}% · {formatPesos(x.ventas)}</span>
                {cant(x.pedidos, 'pedido', 'pedidos')}
              </span>
            </li>
          ))}
        </ul>
        {(mejor || sinOrigen >= 50) && (
          <p className="mt-5 rounded-xl bg-gold-bg px-4 py-3 text-sm text-text-primary">
            {mejor && (
              <>
                De lo que se puede identificar, lo que más vendió fue <strong>{mejor.nombre}</strong>.{' '}
              </>
            )}
            {sinOrigen >= 50 && 'Más de la mitad de las ventas no tiene origen identificado. Usar siempre tus links achica esa parte.'}
          </p>
        )}
      </div>

      {/* Publicidad */}
      <div>
        <h3 className="text-lg font-semibold text-text-primary">¿Conviene la publicidad?</h3>
        <div className="mt-3 grid gap-4 lg:grid-cols-2">
          <Campana canal="meta-web" fila={fila('meta-web')} />
          <Campana canal="wa-anuncio" fila={fila('wa-anuncio')} />
        </div>
        <p className="mt-3 text-xs text-text-secondary">
          El gasto se carga en Gastos, al importar Meta Ads. Cuenta semanas completas desde el 18/12, cuando empezó la medición. En WhatsApp solo se ven las ventas hechas con tu link.
        </p>
      </div>

      {/* Ranking */}
      <div>
        <h3 className="text-lg font-semibold text-text-primary">Cuánto vendió cada canal</h3>
        <p className="text-sm text-text-secondary">Tocá uno para ver sus pedidos.</p>
        {lista.length === 0 && <p className="mt-4 text-sm text-text-secondary">Todavía no hay visitas ni pedidos en este período.</p>}
        <ul className="mt-3 divide-y divide-border/60">
          {lista.map((c) => {
            const { grupo, ayuda } = CANALES[c.key];
            const color = GRUPOS[grupo].color;
            const Icono = ICONOS[c.key];
            const esta = abierto === c.key;
            return (
              <li key={c.key} className="py-1">
                <button onClick={() => setAbierto(esta ? null : c.key)} aria-expanded={esta} className="flex w-full items-center gap-3 rounded-xl px-2 py-3 text-left transition-colors hover:bg-surface-alt">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-surface-sunken text-text-primary">
                    <Icono size={18} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="font-semibold text-text-primary">{c.nombre}</span>
                      <span className="shrink-0 text-lg font-semibold tabular-nums text-text-primary">{formatPesos(c.ventas)}</span>
                    </span>
                    <span className="my-1.5 block h-3">
                      <span className="block h-3 rounded-r-[4px]" style={{ width: `${c.ventas ? Math.max(1, (c.ventas / max) * 100) : 0}%`, background: color }} />
                    </span>
                    <span className="flex flex-wrap justify-between gap-x-4 text-sm text-text-secondary">
                      <span>{ayuda}</span>
                      <span className="tabular-nums">
                        {cant(c.pedidos, 'pedido', 'pedidos')}
                        {c.nuevos > 0 && ` · ${cant(c.nuevos, 'cliente nuevo', 'clientes nuevos')}`}
                        {c.cancelados > 0 && <span className="text-negative"> · {cant(c.cancelados, 'cancelado', 'cancelados')}</span>}
                      </span>
                    </span>
                  </span>
                  <ChevronDown size={18} className={`shrink-0 text-text-muted transition-transform ${esta ? 'rotate-180' : ''}`} />
                </button>
                {esta && <Detalle canal={c} anuncios={c.anuncios} pedidos={d.pedidos.filter((p) => p.canal === c.key)} color={color} />}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

export default function VentasPorCanal({ desde, hasta }: { desde: string; hasta: string }) {
  const [d, setD] = useState<ResumenCanales | null>(null);
  const [error, setError] = useState(false);
  const [origen, setOrigen] = useState('');

  useEffect(() => setOrigen(window.location.origin), []);
  useEffect(() => {
    let vivo = true;
    setError(false);
    obtenerCanales(desde, hasta)
      .then((r) => vivo && setD(r))
      .catch(() => vivo && setError(true));
    return () => {
      vivo = false;
    };
  }, [desde, hasta]);

  const links = [
    ...LINKS_CANAL.map((l) => ({ ruta: `/ir/${l.slug}`, titulo: l.titulo, uso: l.uso })),
    { ruta: '/ir/whatsapp', titulo: 'Botón de WhatsApp en Instagram', uso: 'Abre el chat con "Vengo de Instagram" ya escrito. A esos respondeles con el link /ir/chat.' },
  ];

  return (
    <Card>
      <h2 className="mb-5 font-display text-2xl text-text-primary">Ventas por canal</h2>

      {error && <p className="text-sm text-negative">No se pudieron cargar los canales.</p>}
      {!d && !error && <Skeleton className="h-96 rounded-2xl" />}
      {d && !error && <VistaCanales d={d} />}

      <details className="mt-8 rounded-xl border border-border bg-surface-alt p-4">
        <summary className="cursor-pointer text-sm font-semibold text-text-primary">Tus links para cada lugar</summary>
        <ul className="mt-3 divide-y divide-border/60">
          {links.map((l) => (
            <li key={l.ruta} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-text-primary">{l.titulo}</p>
                <p className="text-xs text-text-secondary">{l.uso}</p>
                <code className="text-xs text-text-muted">{origen.replace(/^https?:\/\//, '')}{l.ruta}</code>
              </div>
              <Copiable texto={`${origen}${l.ruta}`} />
            </li>
          ))}
          <li className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-text-primary">Anuncios de venta directa</p>
              <p className="text-xs text-text-secondary">En Meta, en cada anuncio → Seguimiento → Parámetros de URL.</p>
              <code className="break-all text-xs text-text-muted">{PARAMETROS}</code>
            </div>
            <Copiable texto={PARAMETROS} />
          </li>
        </ul>
        <p className="mt-3 text-xs text-text-secondary">Cada pedido va al último link con el que entró el cliente en los 7 días previos.</p>
      </details>
    </Card>
  );
}
