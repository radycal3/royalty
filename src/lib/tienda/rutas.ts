// Rutas de reparto sobre calles reales con OSRM (el ruteador libre de
// OpenStreetMap, servidor público, sin clave). Isomórfico: funciona en el
// navegador y en el servidor. Si OSRM no responde, cae a un cálculo propio
// (línea recta + vecino más cercano) para que la app nunca se quede sin ruta.
//
// Uso moderado: se cachea en memoria y los llamadores deben recalcular solo
// cuando cambian las paradas o la moto se movió bastante.

export type Punto = { lat: number; lng: number };

export type Ruta = {
  geometria: [number, number][];   // [lat, lng] para dibujar
  tramos: { segundos: number; metros: number }[]; // uno por tramo entre puntos consecutivos
  segundos: number;
  metros: number;
  aproximada: boolean;             // true = sin OSRM (línea recta)
};

const OSRM = 'https://router.project-osrm.org';
const VELOCIDAD_MOTO_KMH = 24;     // ciudad, para el plan B
const FACTOR_CALLE = 1.35;         // la calle siempre es más larga que la recta

const cache = new Map<string, { t: number; v: unknown }>();
const TTL = 60_000;
function cacheado<T>(clave: string): T | undefined {
  const c = cache.get(clave);
  if (c && Date.now() - c.t < TTL) return c.v as T;
  return undefined;
}
function guardar(clave: string, v: unknown) {
  if (cache.size > 200) cache.clear();
  cache.set(clave, { t: Date.now(), v });
}

const coord = (p: Punto) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`;

export function distanciaM(a: Punto, b: Punto): number {
  const R = 6371000;
  const r = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Rumbo en grados (0 = norte, 90 = este). */
export function rumbo(a: Punto, b: Punto): number {
  const r = (x: number) => (x * Math.PI) / 180;
  const y = Math.sin(r(b.lng - a.lng)) * Math.cos(r(b.lat));
  const x = Math.cos(r(a.lat)) * Math.sin(r(b.lat)) - Math.sin(r(a.lat)) * Math.cos(r(b.lat)) * Math.cos(r(b.lng - a.lng));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

function rutaAproximada(puntos: Punto[]): Ruta {
  const tramos = puntos.slice(1).map((p, i) => {
    const metros = distanciaM(puntos[i], p) * FACTOR_CALLE;
    return { metros, segundos: (metros / 1000 / VELOCIDAD_MOTO_KMH) * 3600 };
  });
  return {
    geometria: puntos.map((p) => [p.lat, p.lng]),
    tramos,
    segundos: tramos.reduce((a, t) => a + t.segundos, 0),
    metros: tramos.reduce((a, t) => a + t.metros, 0),
    aproximada: true,
  };
}

async function pedir(url: string, ms = 6000): Promise<any | null> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!r.ok) return null;
    const j = await r.json();
    return j?.code === 'Ok' ? j : null;
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/** Ruta por calles pasando por los puntos en el orden dado. */
export async function calcularRuta(puntos: Punto[]): Promise<Ruta> {
  if (puntos.length < 2) return { geometria: puntos.map((p) => [p.lat, p.lng]), tramos: [], segundos: 0, metros: 0, aproximada: true };
  const clave = 'r:' + puntos.map(coord).join(';');
  const c = cacheado<Ruta>(clave);
  if (c) return c;
  const j = await pedir(`${OSRM}/route/v1/driving/${puntos.map(coord).join(';')}?overview=full&geometries=geojson&steps=false`);
  const ruta: Ruta = j?.routes?.[0]
    ? {
        geometria: (j.routes[0].geometry.coordinates as [number, number][]).map(([lng, lat]) => [lat, lng]),
        tramos: (j.routes[0].legs as any[]).map((l) => ({ segundos: l.duration, metros: l.distance })),
        segundos: j.routes[0].duration,
        metros: j.routes[0].distance,
        aproximada: false,
      }
    : rutaAproximada(puntos);
  guardar(clave, ruta);
  return ruta;
}

/**
 * Orden óptimo para repartir: sale de `inicio` (local o posición del cadete),
 * visita todas las paradas y termina en la última (no vuelve). Devuelve los
 * índices de `paradas` en el orden de visita.
 */
export async function optimizarParadas(inicio: Punto, paradas: Punto[]): Promise<number[]> {
  if (paradas.length <= 1) return paradas.map((_, i) => i);
  const clave = 'o:' + [inicio, ...paradas].map(coord).join(';');
  const c = cacheado<number[]>(clave);
  if (c) return c;
  let orden: number[] | null = null;
  if (paradas.length <= 10) {
    const j = await pedir(
      `${OSRM}/trip/v1/driving/${[inicio, ...paradas].map(coord).join(';')}?source=first&roundtrip=false&destination=any&overview=false`
    );
    if (j?.waypoints) {
      // waypoint_index = posición en el viaje; el 0 es el inicio
      const pos = (j.waypoints as any[]).map((w, i) => ({ i, k: w.waypoint_index as number }));
      orden = pos
        .filter((p) => p.i > 0)
        .sort((a, b) => a.k - b.k)
        .map((p) => p.i - 1);
    }
  }
  if (!orden) {
    // Plan B: vecino más cercano
    const restantes = paradas.map((_, i) => i);
    orden = [];
    let actual = inicio;
    while (restantes.length) {
      restantes.sort((a, b) => distanciaM(actual, paradas[a]) - distanciaM(actual, paradas[b]));
      const sig = restantes.shift()!;
      orden.push(sig);
      actual = paradas[sig];
    }
  }
  guardar(clave, orden);
  return orden;
}

export function minutos(segundos: number): number {
  return Math.max(1, Math.round(segundos / 60));
}

/** Tiempo que se demora el cadete en cada entrega (estacionar, tocar timbre, cobrar). */
export const SEGUNDOS_POR_ENTREGA = 150;
