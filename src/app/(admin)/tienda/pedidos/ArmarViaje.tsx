'use client';

// Armar un viaje: se eligen los pedidos que salen juntos y el cadete, la app
// propone el orden de entrega más corto por calles (vista previa con ruta y
// demoras) y al despachar se avisa a cada cliente con su link de seguimiento.

import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { Bike, Check, Copy, MessageCircle, Route } from 'lucide-react';
import { Button, Modal } from '@/components/ui';
import { formatPesos, linkWhatsApp } from '@/lib/tienda/calculo';
import { calcularRuta, minutos, optimizarParadas, SEGUNDOS_POR_ENTREGA, type Ruta } from '@/lib/tienda/rutas';
import type { MarcadorMapa } from '@/components/tienda/Mapa';
import type { CadeteActivo, PedidoTablero } from './actions';
import { LinkDelCadete, SelectCadete } from './SelectCadete';

const Mapa = dynamic(() => import('@/components/tienda/Mapa'), {
  ssr: false,
  loading: () => <div className="h-72 w-full animate-pulse rounded-2xl bg-surface-sunken" />,
});

// Primero los que están en el local, después los que vuelven, los que siguen
// repartiendo y al final el resto del plantel.
const PRIORIDAD: Record<CadeteActivo['estado'], number> = { en_local: 0, volviendo: 1, en_ruta: 2, sin_actividad: 3 };
export function ordenarCadetes(cs: CadeteActivo[]) {
  return [...cs].sort((a, b) => PRIORIDAD[a.estado] - PRIORIDAD[b.estado] || a.nombre.localeCompare(b.nombre));
}
export function estadoCadeteTexto(c: CadeteActivo) {
  const hace = c.termino_at ? Math.max(0, Math.round((Date.now() - new Date(c.termino_at).getTime()) / 60000)) : null;
  if (c.estado === 'en_local') return ' · ✓ en el local';
  if (c.estado === 'volviendo') return ` · volviendo${hace != null ? ` (terminó hace ${hace}′)` : ''}`;
  if (c.estado === 'en_ruta') return ` · en ruta, lleva ${c.en_camino}`;
  return '';
}

export function mensajeSalida(p: Pick<PedidoTablero, 'cliente_nombre' | 'numero' | 'codigo' | 'cadete_nombre' | 'orden_ruta'>, origen: string) {
  const nombre = p.cliente_nombre.split(' ')[0];
  const parada = p.orden_ruta && p.orden_ruta > 1 ? ` (sos la entrega ${p.orden_ruta} de su recorrido)` : '';
  return `¡Hola ${nombre}! Tu pedido de Royalty #${p.numero} ya salió${p.cadete_nombre ? ` con ${p.cadete_nombre}` : ''} 🛵${parada}\nSeguilo en vivo acá: ${origen}/seguimiento/${p.codigo}`;
}

export function ModalArmarViaje({
  abierto,
  candidatos,
  preseleccion,
  cadetes,
  local,
  onClose,
  onDespachar,
}: {
  abierto: boolean;
  candidatos: PedidoTablero[];
  preseleccion: string[];
  cadetes: CadeteActivo[];
  local: { lat: number; lng: number };
  onClose: () => void;
  onDespachar: (cadeteId: string, ids: string[]) => Promise<boolean>;
}) {
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [cadete, setCadete] = useState('');
  const [orden, setOrden] = useState<string[]>([]);
  const [ruta, setRuta] = useState<Ruta | null>(null);
  const [calculando, setCalculando] = useState(false);
  const [enviando, setEnviando] = useState(false);

  useEffect(() => {
    if (!abierto) return;
    const listos = candidatos.filter((p) => p.estado === 'listo').map((p) => p.id);
    setSel(new Set(preseleccion.length ? preseleccion : listos));
    setCadete('');
  }, [abierto]); // eslint-disable-line react-hooks/exhaustive-deps

  const elegidos = useMemo(() => candidatos.filter((p) => sel.has(p.id)), [candidatos, sel]);
  const firma = elegidos.map((p) => p.id).sort().join(',');

  // Orden óptimo + ruta desde el local
  useEffect(() => {
    if (!abierto) return;
    let cancelado = false;
    const conUbic = elegidos.filter((p) => p.lat != null && p.lng != null);
    const sinUbic = elegidos.filter((p) => p.lat == null || p.lng == null);
    if (conUbic.length === 0) {
      setOrden(sinUbic.map((p) => p.id));
      setRuta(null);
      return;
    }
    setCalculando(true);
    (async () => {
      const idx = await optimizarParadas(
        local,
        conUbic.map((p) => ({ lat: p.lat!, lng: p.lng! }))
      );
      const ordenados = idx.map((i) => conUbic[i]);
      const r = await calcularRuta([local, ...ordenados.map((p) => ({ lat: p.lat!, lng: p.lng! }))]);
      if (cancelado) return;
      setOrden([...ordenados.map((p) => p.id), ...sinUbic.map((p) => p.id)]);
      setRuta(r);
      setCalculando(false);
    })();
    return () => {
      cancelado = true;
    };
  }, [abierto, firma, local.lat, local.lng]); // eslint-disable-line react-hooks/exhaustive-deps

  const porId = new Map(candidatos.map((p) => [p.id, p]));
  const ordenados = orden.map((id) => porId.get(id)).filter((p): p is PedidoTablero => !!p && sel.has(p.id));
  // Mientras se recalcula, lo recién tildado va al final
  const enOrden = [...ordenados, ...elegidos.filter((p) => !orden.includes(p.id))];
  const etas: number[] = [];
  let acc = 0;
  enOrden.forEach((p, i) => {
    acc += (ruta?.tramos[i]?.segundos ?? 0) + (i > 0 ? SEGUNDOS_POR_ENTREGA : 0);
    etas.push(acc);
  });
  const cad = cadetes.find((c) => c.id === cadete);
  const hayPreparando = elegidos.some((p) => p.estado === 'preparando');

  const marcadores: MarcadorMapa[] = [
    { id: 'local', lat: local.lat, lng: local.lng, tipo: 'local', etiqueta: 'Royalty' },
    ...enOrden
      .filter((p) => p.lat != null && p.lng != null)
      .map((p, i) => ({ id: p.id, lat: p.lat!, lng: p.lng!, tipo: 'parada' as const, numero: i + 1, etiqueta: `${i + 1}. #${p.numero} ${p.cliente_nombre}` })),
  ];

  async function despachar() {
    if (!cadete || elegidos.length === 0) return;
    setEnviando(true);
    const ok = await onDespachar(cadete, enOrden.map((p) => p.id));
    setEnviando(false);
    if (ok) onClose();
  }

  return (
    <Modal
      open={abierto}
      onClose={() => !enviando && onClose()}
      title="Armar viaje"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={enviando}>
            Cancelar
          </Button>
          <Button variant="gold" onClick={despachar} loading={enviando} disabled={!cadete || elegidos.length === 0 || hayPreparando}>
            <Bike className="h-4 w-4" /> Despachar {elegidos.length > 1 ? `${elegidos.length} pedidos` : 'pedido'}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {candidatos.length === 0 ? (
          <p className="text-sm text-text-secondary">No hay pedidos de delivery listos para salir.</p>
        ) : (
          <>
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">Pedidos que salen juntos</p>
              <div className="flex flex-wrap gap-1.5">
                {candidatos.map((p) => {
                  const on = sel.has(p.id);
                  return (
                    <button
                      key={p.id}
                      onClick={() =>
                        setSel((s) => {
                          const n = new Set(s);
                          if (n.has(p.id)) n.delete(p.id);
                          else n.add(p.id);
                          return n;
                        })
                      }
                      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors ${
                        on ? 'border-ink bg-ink text-white' : 'border-border text-text-secondary hover:border-border-strong'
                      }`}
                    >
                      {on && <Check className="h-3 w-3" />}#{p.numero} · {p.cliente_nombre.split(' ')[0]}
                      {p.estado === 'preparando' && <span className={on ? 'text-gold-light' : 'text-warning'}>· en cocina</span>}
                    </button>
                  );
                })}
              </div>
              {hayPreparando && <p className="mt-1.5 text-xs text-warning">Hay pedidos que todavía están en cocina: marcalos Listo para despacharlos.</p>}
            </div>

            <label className="block">
              <span className="mb-1 block text-xs font-semibold uppercase tracking-[0.14em] text-text-muted">Cadete</span>
              <SelectCadete
                cadetes={cadetes}
                value={cadete}
                onChange={setCadete}
                vacio="Elegí quién lo lleva…"
                className="w-full rounded-xl border border-border bg-surface px-3 py-2.5 text-sm focus:border-gold focus:outline-none"
              />
              {cad && cad.en_camino > 0 && (
                <span className="mt-1 block text-xs text-text-secondary">
                  Se suman a su viaje actual y la app reordena todas las paradas desde donde está.
                </span>
              )}
            </label>

            {enOrden.length > 0 && (
              <div className="rounded-2xl border border-border p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="flex items-center gap-1.5 text-sm font-semibold text-text-primary">
                    <Route className="h-4 w-4 text-gold-dark" /> Recorrido sugerido
                  </p>
                  <p className="text-xs text-text-secondary">
                    {calculando
                      ? 'Calculando ruta…'
                      : ruta
                        ? `${(ruta.metros / 1000).toFixed(1)} km · ~${minutos(acc)} min${ruta.aproximada ? ' (aprox.)' : ''}`
                        : 'Sin ubicación para calcular'}
                  </p>
                </div>
                <Mapa
                  key={firma}
                  centro={local}
                  zoom={13}
                  marcadores={marcadores}
                  rutas={ruta ? [{ id: 'preview', puntos: ruta.geometria, color: '#c9a14a', punteada: ruta.aproximada }] : []}
                  encuadrar
                  className="h-64 w-full"
                />
                <ol className="mt-3 space-y-1.5">
                  {enOrden.map((p, i) => (
                    <li key={p.id} className="flex items-center gap-2.5 text-sm">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-[11px] font-bold text-white">{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-semibold text-text-primary">#{p.numero}</span> {p.cliente_nombre} ·{' '}
                        <span className="text-text-secondary">{p.direccion ?? 'sin dirección'}</span>
                      </span>
                      <span className="shrink-0 text-xs tabular-nums text-text-muted">
                        {ruta && p.lat != null ? `~${minutos(etas[i])} min` : ''} · {formatPesos(p.total)}
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}

export function ModalAvisarClientes({ pedidos, onClose }: { pedidos: PedidoTablero[]; onClose: () => void }) {
  const [origen, setOrigen] = useState('');
  const [avisados, setAvisados] = useState<Set<string>>(new Set());
  const [copiado, setCopiado] = useState<string | null>(null);
  useEffect(() => setOrigen(window.location.origin), []);
  useEffect(() => {
    setAvisados(new Set());
    setCopiado(null);
  }, [pedidos.map((p) => p.id).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  const lista = [...pedidos].sort((a, b) => (a.orden_ruta ?? 99) - (b.orden_ruta ?? 99));
  const cadetesDelViaje = Array.from(new Set(pedidos.map((p) => p.cadete_id).filter(Boolean))) as string[];
  const cadeteDelViaje = cadetesDelViaje.length === 1 ? cadetesDelViaje[0] : null;

  async function copiar(p: PedidoTablero) {
    try {
      await navigator.clipboard.writeText(`${origen}/seguimiento/${p.codigo}`);
      setCopiado(p.id);
      setTimeout(() => setCopiado((c) => (c === p.id ? null : c)), 1800);
    } catch {
      /* sin portapapeles */
    }
  }

  return (
    <Modal
      open={pedidos.length > 0}
      onClose={onClose}
      title={lista.length > 1 ? '¡Salió el viaje! Avisá a los clientes' : '¡Salió! Avisale al cliente'}
      footer={
        <Button variant="secondary" onClick={onClose}>
          Listo
        </Button>
      }
    >
      {cadeteDelViaje && (
        <div className="mb-4">
          <LinkDelCadete cadeteId={cadeteDelViaje} compacto />
        </div>
      )}
      <p className="mb-3 text-sm text-text-secondary">
        Cada cliente recibe su link para ver la moto en vivo y cuánto falta. Tocá WhatsApp en cada uno (se abre con el mensaje armado).
      </p>
      <ul className="divide-y divide-border/60 rounded-xl border border-border">
        {lista.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-[11px] font-bold text-white">{p.orden_ruta ?? '·'}</span>
            <span className="min-w-0 flex-1 text-sm">
              <span className="font-semibold text-text-primary">#{p.numero}</span> {p.cliente_nombre}
              {avisados.has(p.id) && <span className="ml-2 text-xs font-semibold text-positive">✓ avisado</span>}
            </span>
            <button
              onClick={() => copiar(p)}
              className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-text-secondary hover:text-text-primary"
            >
              {copiado === p.id ? <Check className="h-3.5 w-3.5 text-positive" /> : <Copy className="h-3.5 w-3.5" />}
              {copiado === p.id ? 'Copiado' : 'Link'}
            </button>
            <a
              href={linkWhatsApp(p.cliente_telefono, mensajeSalida(p, origen))}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setAvisados((s) => new Set(s).add(p.id))}
              className="inline-flex items-center gap-1 rounded-lg bg-positive px-2.5 py-1.5 text-xs font-semibold text-white hover:brightness-110"
            >
              <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
            </a>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
