'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Pause, Play, RotateCcw } from 'lucide-react';
import { Button, Card, EmptyState, PageHeader, Skeleton } from '@/components/ui';
import { calcularRuta, distanciaM, rumbo, type Ruta } from '@/lib/tienda/rutas';
import { moverCadete, obtenerCadetesConViaje, type CadeteSim } from './actions';

const Mapa = dynamic(() => import('@/components/tienda/Mapa'), { ssr: false, loading: () => <Skeleton className="h-[420px] rounded-2xl" /> });

// Punto a `metros` recorridos sobre la polilínea
function puntoEn(geo: [number, number][], metros: number): { lat: number; lng: number; rumbo: number } | null {
  let acum = 0;
  for (let i = 1; i < geo.length; i++) {
    const a = { lat: geo[i - 1][0], lng: geo[i - 1][1] };
    const b = { lat: geo[i][0], lng: geo[i][1] };
    const d = distanciaM(a, b);
    if (acum + d >= metros) {
      const k = d > 0 ? (metros - acum) / d : 0;
      return { lat: a.lat + (b.lat - a.lat) * k, lng: a.lng + (b.lng - a.lng) * k, rumbo: rumbo(a, b) };
    }
    acum += d;
  }
  return null;
}

export default function SimuladorPage() {
  const [datos, setDatos] = useState<{ cadetes: CadeteSim[]; local: { lat: number; lng: number } } | null>(null);
  const [cadeteId, setCadeteId] = useState<string>('');
  const [ruta, setRuta] = useState<Ruta | null>(null);
  const [andando, setAndando] = useState(false);
  const [recorrido, setRecorrido] = useState(0);
  const [velocidad, setVelocidad] = useState(4); // multiplicador sobre 25 km/h
  const [pos, setPos] = useState<{ lat: number; lng: number; rumbo: number } | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  const cargar = useCallback(async () => {
    const d = await obtenerCadetesConViaje();
    setDatos(d);
    setCadeteId((prev) => prev || d.cadetes[0]?.id || '');
  }, []);
  useEffect(() => {
    cargar();
  }, [cargar]);

  const cadete = useMemo(() => datos?.cadetes.find((c) => c.id === cadeteId) ?? null, [datos, cadeteId]);

  useEffect(() => {
    if (!cadete || !datos) return;
    const puntos = [datos.local, ...cadete.paradas.filter((p) => p.lat != null && p.lng != null).map((p) => ({ lat: p.lat!, lng: p.lng! }))];
    calcularRuta(puntos).then((r) => {
      setRuta(r);
      setRecorrido(0);
      setPos({ ...datos.local, rumbo: 0 });
    });
  }, [cadete, datos]);

  useEffect(() => {
    if (!andando || !ruta || !cadete) return;
    const pasoMs = 3000;
    timer.current = setInterval(() => {
      setRecorrido((m) => {
        const nuevo = m + (25 / 3.6) * (pasoMs / 1000) * velocidad;
        const p = puntoEn(ruta.geometria, nuevo);
        if (!p) {
          setAndando(false);
          return m;
        }
        setPos(p);
        moverCadete(cadete.id, p.lat, p.lng, p.rumbo).catch(() => undefined);
        return nuevo;
      });
    }, pasoMs);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [andando, ruta, cadete, velocidad]);

  return (
    <div className="space-y-6 pb-16">
      <PageHeader
        eyebrow="Tienda online · herramienta de prueba"
        title="Simulador de cadete"
        description="Mueve a un cadete por la ruta real de su viaje para probar la moto en el mapa y el seguimiento del cliente sin salir a la calle. Escribe posiciones de verdad: usalo solo para probar."
      />
      {!datos ? (
        <Skeleton className="h-[420px] rounded-2xl" />
      ) : datos.cadetes.length === 0 ? (
        <Card>
          <EmptyState
            title="Ningún cadete tiene pedidos en camino"
            description="Despachá uno o más pedidos con un cadete desde el Centro de pedidos y volvé acá."
            action={<Button variant="secondary" onClick={cargar}>Actualizar</Button>}
          />
        </Card>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[320px_1fr]">
          <Card className="space-y-4">
            <label className="block text-sm font-semibold text-text-primary">
              Cadete
              <select
                value={cadeteId}
                onChange={(e) => {
                  setAndando(false);
                  setCadeteId(e.target.value);
                }}
                className="mt-1 w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm"
              >
                {datos.cadetes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nombre} · {c.paradas.length} parada{c.paradas.length > 1 ? 's' : ''}
                  </option>
                ))}
              </select>
            </label>
            <ol className="space-y-1.5 text-sm">
              {cadete?.paradas.map((p, i) => (
                <li key={p.id} className="flex gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-ink text-xs font-bold text-white">{i + 1}</span>
                  <span className="text-text-secondary">
                    #{p.numero} {p.cliente_nombre} — {p.direccion}
                    <a href={`/seguimiento/${p.codigo}`} target="_blank" rel="noreferrer" className="ml-1 text-xs font-semibold text-brand hover:underline">
                      ver como cliente
                    </a>
                  </span>
                </li>
              ))}
            </ol>
            <label className="block text-sm text-text-secondary">
              Velocidad ×{velocidad}
              <input type="range" min={1} max={12} value={velocidad} onChange={(e) => setVelocidad(Number(e.target.value))} className="w-full accent-[var(--color-gold-dark)]" />
            </label>
            <div className="flex gap-2">
              <Button variant="gold" onClick={() => setAndando((a) => !a)} disabled={!ruta}>
                {andando ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />} {andando ? 'Pausar' : 'Arrancar'}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setAndando(false);
                  setRecorrido(0);
                  if (datos) setPos({ ...datos.local, rumbo: 0 });
                }}
              >
                <RotateCcw className="h-4 w-4" /> Reiniciar
              </Button>
            </div>
            {ruta && (
              <p className="text-xs text-text-muted">
                Ruta {(ruta.metros / 1000).toFixed(1)} km · {Math.round(ruta.segundos / 60)} min reales{ruta.aproximada ? ' (aproximada)' : ''} · recorrido{' '}
                {(recorrido / 1000).toFixed(2)} km
              </p>
            )}
          </Card>
          <Mapa
            centro={datos.local}
            zoom={13}
            className="h-[460px] w-full"
            encuadrar
            seguir="moto"
            rutas={ruta ? [{ id: 'r', puntos: ruta.geometria }] : []}
            marcadores={[
              { id: 'local', lat: datos.local.lat, lng: datos.local.lng, tipo: 'local' },
              ...(cadete?.paradas.filter((p) => p.lat != null).map((p, i) => ({ id: p.id, lat: p.lat!, lng: p.lng!, tipo: 'parada' as const, numero: i + 1, etiqueta: `#${p.numero} ${p.cliente_nombre}` })) ?? []),
              ...(pos ? [{ id: 'moto', lat: pos.lat, lng: pos.lng, tipo: 'moto' as const, rumbo: pos.rumbo }] : []),
            ]}
          />
        </div>
      )}
    </div>
  );
}
