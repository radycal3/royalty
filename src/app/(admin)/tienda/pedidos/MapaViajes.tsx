'use client';

// Mapa en vivo de los viajes de reparto (estilo apps de delivery): cada cadete
// es una motito que se desliza por el mapa, con su ruta por calles hasta las
// paradas que le quedan, numeradas en orden. Lo usan el centro de pedidos y
// /tienda/cadetes. Las rutas se calculan con OSRM con moderación: solo si
// cambian las paradas o la moto se movió más de 150 m, y como mucho cada 30 s.

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { calcularRuta, distanciaM, minutos, rumbo as calcRumbo, SEGUNDOS_POR_ENTREGA, type Ruta } from '@/lib/tienda/rutas';
import type { MarcadorMapa, RutaMapa } from '@/components/tienda/Mapa';

const Mapa = dynamic(() => import('@/components/tienda/Mapa'), {
  ssr: false,
  loading: () => <div className="h-96 w-full animate-pulse rounded-2xl bg-surface-sunken" />,
});

export type ParadaMapa = {
  id: string;
  numero: number;
  orden_ruta: number | null;
  cliente_nombre: string;
  direccion: string | null;
  lat: number | null;
  lng: number | null;
};

export type ViajeMapa = {
  cadete_id: string;
  nombre: string;
  posicion: { lat: number; lng: number; rumbo: number | null; actualizado_at: string } | null;
  paradas: ParadaMapa[];
  /** estado del cadete (en el local / volviendo) cuando no lleva pedidos */
  estado?: 'en_ruta' | 'volviendo' | 'en_local' | 'sin_actividad';
};

export type RutaViaje = {
  ruta: Ruta;
  desdeMoto: boolean;
  /** segundos hasta cada parada (en el orden de `paradas`), con la demora por entrega */
  etaParadas: Record<string, number>;
  /** segundos hasta terminar el viaje */
  etaTotal: number;
};

export const COLORES_VIAJE = ['#c9a14a', '#2f6fd6', '#c2312b', '#1f9d6b', '#8a4fd1', '#e07b1a'];
const FRESCA_MS = 10 * 60 * 1000;

export function posicionFresca(v: ViajeMapa, ahora = Date.now()) {
  return !!v.posicion && ahora - new Date(v.posicion.actualizado_at).getTime() < FRESCA_MS;
}

export function colorDe(viajes: ViajeMapa[], cadeteId: string) {
  const orden = [...viajes].map((v) => v.cadete_id).sort();
  return COLORES_VIAJE[Math.max(0, orden.indexOf(cadeteId)) % COLORES_VIAJE.length];
}

/** Calcula (con moderación) la ruta y las demoras de cada viaje. */
export function useRutasViajes(viajes: ViajeMapa[], local: { lat: number; lng: number }): Record<string, RutaViaje> {
  const [rutas, setRutas] = useState<Record<string, RutaViaje>>({});
  const ultimo = useRef<Record<string, { firma: string; desde: { lat: number; lng: number }; t: number }>>({});

  useEffect(() => {
    let cancelado = false;
    const ahora = Date.now();
    const vivos = new Set(viajes.map((v) => v.cadete_id));
    (async () => {
      for (const v of viajes) {
        const paradas = v.paradas.filter((p) => p.lat != null && p.lng != null);
        if (paradas.length === 0) continue;
        const fresca = posicionFresca(v, ahora);
        const desde = fresca ? { lat: v.posicion!.lat, lng: v.posicion!.lng } : local;
        const firma = paradas.map((p) => `${p.id}@${p.lat!.toFixed(5)},${p.lng!.toFixed(5)}`).join('|') + (fresca ? '|m' : '|l');
        const prev = ultimo.current[v.cadete_id];
        const movido = prev ? distanciaM(prev.desde, desde) : Infinity;
        const necesita = !prev || prev.firma !== firma || (movido > 150 && ahora - prev.t > 30_000);
        if (!necesita) continue;
        ultimo.current[v.cadete_id] = { firma, desde, t: ahora };
        const ruta = await calcularRuta([desde, ...paradas.map((p) => ({ lat: p.lat!, lng: p.lng! }))]);
        if (cancelado) return;
        const etaParadas: Record<string, number> = {};
        let acc = 0;
        paradas.forEach((p, i) => {
          acc += (ruta.tramos[i]?.segundos ?? 0) + (i > 0 ? SEGUNDOS_POR_ENTREGA : 0);
          etaParadas[p.id] = acc;
        });
        setRutas((r) => ({ ...r, [v.cadete_id]: { ruta, desdeMoto: fresca, etaParadas, etaTotal: acc } }));
      }
      // Viajes que terminaron
      setRutas((r) => {
        const n = { ...r };
        let cambio = false;
        for (const k of Object.keys(n)) {
          const v = viajes.find((x) => x.cadete_id === k);
          if (!vivos.has(k) || !v || v.paradas.length === 0) {
            delete n[k];
            delete ultimo.current[k];
            cambio = true;
          }
        }
        return cambio ? n : r;
      });
    })();
    return () => {
      cancelado = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(viajes), local.lat, local.lng]);

  return rutas;
}

/** Rumbo de cada moto: el que manda el celular o, si no, el del último movimiento. */
function useRumbos(viajes: ViajeMapa[]) {
  const prev = useRef<Record<string, { lat: number; lng: number; rumbo: number | null }>>({});
  return useMemo(() => {
    const out: Record<string, number | null> = {};
    for (const v of viajes) {
      if (!v.posicion) continue;
      const p = prev.current[v.cadete_id];
      let r = v.posicion.rumbo;
      if (r == null && p) r = distanciaM(p, v.posicion) > 15 ? calcRumbo(p, v.posicion) : p.rumbo;
      out[v.cadete_id] = r ?? null;
      if (!p || distanciaM(p, v.posicion) > 15) prev.current[v.cadete_id] = { lat: v.posicion.lat, lng: v.posicion.lng, rumbo: r ?? null };
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(viajes.map((v) => v.posicion))]);
}

export default function MapaViajes({
  local,
  viajes,
  rutas,
  pendientes = [],
  className = 'h-96 w-full',
  ahora = Date.now(),
}: {
  local: { lat: number; lng: number };
  viajes: ViajeMapa[];
  rutas: Record<string, RutaViaje>;
  /** pedidos listos sin cadete (se muestran como destino) */
  pendientes?: { id: string; lat: number; lng: number; etiqueta: string }[];
  className?: string;
  ahora?: number;
}) {
  const rumbos = useRumbos(viajes);

  const marcadores: MarcadorMapa[] = [{ id: 'local', lat: local.lat, lng: local.lng, tipo: 'local', etiqueta: 'Royalty' }];
  const lineas: RutaMapa[] = [];
  for (const v of viajes) {
    const color = colorDe(viajes, v.cadete_id);
    const fresca = posicionFresca(v, ahora);
    if (fresca) {
      const hace = Math.max(0, Math.round((ahora - new Date(v.posicion!.actualizado_at).getTime()) / 60000));
      marcadores.push({
        id: `moto-${v.cadete_id}`,
        lat: v.posicion!.lat,
        lng: v.posicion!.lng,
        tipo: 'moto',
        rumbo: rumbos[v.cadete_id] ?? null,
        etiqueta: `${v.nombre}${hace ? ` · hace ${hace} min` : ' · ahora'}`,
      });
    }
    v.paradas.forEach((p, i) => {
      if (p.lat == null || p.lng == null) return;
      marcadores.push({
        id: `parada-${p.id}`,
        lat: p.lat,
        lng: p.lng,
        tipo: 'parada',
        numero: p.orden_ruta ?? i + 1,
        etiqueta: `${p.orden_ruta ?? i + 1}. #${p.numero} ${p.cliente_nombre} · ${v.nombre}`,
      });
    });
    const r = rutas[v.cadete_id];
    if (r && r.ruta.geometria.length > 1) lineas.push({ id: `ruta-${v.cadete_id}`, puntos: r.ruta.geometria, color, punteada: !r.desdeMoto || r.ruta.aproximada });
  }
  for (const p of pendientes) marcadores.push({ id: `pend-${p.id}`, lat: p.lat, lng: p.lng, tipo: 'destino', etiqueta: p.etiqueta });

  const conViaje = viajes.filter((v) => v.paradas.length > 0 || posicionFresca(v, ahora));

  return (
    <div>
      <Mapa centro={local} zoom={13} marcadores={marcadores} rutas={lineas} encuadrar className={className} />
      <ul className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 px-1 text-xs text-text-secondary">
        {conViaje.length === 0 ? (
          <li>Nadie está repartiendo ahora. Al despachar un viaje, la moto aparece sola cuando el cadete abre su link.</li>
        ) : (
          conViaje.map((v) => {
            const r = rutas[v.cadete_id];
            const fresca = posicionFresca(v, ahora);
            return (
              <li key={v.cadete_id} className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: colorDe(viajes, v.cadete_id) }} />
                <span className="font-semibold text-text-primary">{v.nombre}</span>
                <span>
                  {v.paradas.length === 0
                    ? v.estado === 'en_local'
                      ? 'en el local'
                      : 'volviendo al local'
                    : `${v.paradas.length} parada${v.paradas.length === 1 ? '' : 's'}${r ? ` · termina en ~${minutos(r.etaTotal)} min` : ''}`}
                </span>
                {!fresca && v.paradas.length > 0 && <span className="text-warning">· sin GPS (que abra su link)</span>}
              </li>
            );
          })
        )}
      </ul>
    </div>
  );
}
