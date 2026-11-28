// Cotización del envío por distancia de ruta (servidor).
//
// Proveedor de distancia, en orden:
//   1. Google Maps Routes API en moto (TWO_WHEELER, sin tráfico) si existe
//      GOOGLE_MAPS_API_KEY en el servidor.
//   2. OSRM (ruta más rápida de OpenStreetMap, gratis).
//   3. Línea recta × 1,35 si ninguno responde (aproximada).
//
// El resultado se cachea por coordenada (~11 m) para no gastar llamadas: la
// misma casa siempre cotiza igual durante la noche.

import type { SupabaseClient } from '@supabase/supabase-js';
import { cargarConfig, cargarZonas } from './datos';
import { distanciaKm } from './calculo';
import type { Zona } from './tipos';

export type FuenteDistancia = 'google' | 'osrm' | 'aproximada' | 'radio';

export type Medicion = { km: number; minutos: number | null; fuente: FuenteDistancia };

export type Cotizacion =
  | { ok: true; km: number; minutos: number | null; fuente: FuenteDistancia; zona: Zona; ultimoTramo: boolean }
  | { ok: false; km: number | null; fuente: FuenteDistancia | null; mensaje: string };

const cache = new Map<string, { t: number; v: Medicion }>();
const TTL = 60 * 60 * 1000;

async function conTimeout<T>(p: (s: AbortSignal) => Promise<T>, ms: number): Promise<T | null> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    return await p(c.signal);
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

async function medirGoogle(o: { lat: number; lng: number }, d: { lat: number; lng: number }): Promise<Medicion | null> {
  const key = process.env.GOOGLE_MAPS_API_KEY;
  if (!key) return null;
  return conTimeout(async (signal) => {
    const r = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration',
      },
      body: JSON.stringify({
        origin: { location: { latLng: { latitude: o.lat, longitude: o.lng } } },
        destination: { location: { latLng: { latitude: d.lat, longitude: d.lng } } },
        travelMode: 'TWO_WHEELER',
        // Sin tráfico: interesa la distancia de la ruta, no la demora del momento
        // (además usa el SKU más barato, dentro del cupo gratis mensual).
        routingPreference: 'TRAFFIC_UNAWARE',
        languageCode: 'es-AR',
        units: 'METRIC',
      }),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const ruta = j?.routes?.[0];
    if (!ruta?.distanceMeters) return null;
    const seg = parseInt(String(ruta.duration || '0').replace('s', ''), 10);
    return { km: ruta.distanceMeters / 1000, minutos: seg ? Math.round(seg / 60) : null, fuente: 'google' as const };
  }, 6000);
}

async function medirOSRM(o: { lat: number; lng: number }, d: { lat: number; lng: number }): Promise<Medicion | null> {
  return conTimeout(async (signal) => {
    // alternatives=true: se queda con la más RÁPIDA (menor duración), no la más corta
    const r = await fetch(
      `https://router.project-osrm.org/route/v1/driving/${o.lng},${o.lat};${d.lng},${d.lat}?overview=false&alternatives=true`,
      { signal, headers: { Accept: 'application/json' } }
    );
    if (!r.ok) return null;
    const j = await r.json();
    if (j?.code !== 'Ok' || !j.routes?.length) return null;
    const mejor = [...j.routes].sort((a: any, b: any) => a.duration - b.duration)[0];
    return { km: mejor.distance / 1000, minutos: Math.round(mejor.duration / 60), fuente: 'osrm' as const };
  }, 6000);
}

/** Distancia de la ruta más rápida desde el local hasta la casa del cliente. */
export async function medirDistancia(o: { lat: number; lng: number }, d: { lat: number; lng: number }): Promise<Medicion> {
  const clave = `${o.lat.toFixed(4)},${o.lng.toFixed(4)}>${d.lat.toFixed(4)},${d.lng.toFixed(4)}`;
  const c = cache.get(clave);
  if (c && Date.now() - c.t < TTL) return c.v;
  const v =
    (await medirGoogle(o, d)) ??
    (await medirOSRM(o, d)) ?? { km: distanciaKm(o, d) * 1.35, minutos: null, fuente: 'aproximada' as const };
  v.km = Math.round(v.km * 100) / 100;
  if (cache.size > 2000) cache.clear();
  cache.set(clave, { t: Date.now(), v });
  return v;
}

/** Tramo que corresponde a una distancia (el más chico que la cubre). */
export function tramoPara(km: number, zonas: Zona[]): Zona | null {
  return [...zonas].sort((a, b) => a.radio_km - b.radio_km).find((z) => km <= z.radio_km) ?? null;
}

export async function cotizarEnvio(admin: SupabaseClient, destino: { lat: number; lng: number }): Promise<Cotizacion> {
  if (![destino.lat, destino.lng].every((x) => typeof x === 'number' && Number.isFinite(x))) {
    return { ok: false, km: null, fuente: null, mensaje: 'Ubicación inválida' };
  }
  const [config, zonas] = await Promise.all([cargarConfig(admin), cargarZonas(admin)]);
  const origen = { lat: config.lat, lng: config.lng };

  let km: number;
  let minutos: number | null = null;
  let fuente: FuenteDistancia;
  if (config.envio_modo === 'radio') {
    km = Math.round(distanciaKm(origen, destino) * 100) / 100;
    fuente = 'radio';
  } else {
    const m = await medirDistancia(origen, destino);
    km = m.km;
    minutos = m.minutos;
    fuente = m.fuente;
  }

  if (config.envio_max_km && km > config.envio_max_km) {
    return { ok: false, km, fuente, mensaje: `Tu dirección queda a ${km.toFixed(1)} km y hacemos delivery hasta ${config.envio_max_km} km. Podés elegir retiro en el local.` };
  }
  const zona = tramoPara(km, zonas);
  if (!zona) {
    return { ok: false, km, fuente, mensaje: `Tu dirección queda a ${km.toFixed(1)} km, fuera de nuestra zona de delivery. Podés elegir retiro en el local.` };
  }
  const maxRadio = Math.max(...zonas.map((z) => z.radio_km));
  return { ok: true, km, minutos, fuente, zona, ultimoTramo: zona.radio_km === maxRadio };
}
