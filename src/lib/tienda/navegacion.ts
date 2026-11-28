// Navegación giro a giro para la app del cadete, sobre OSRM (OpenStreetMap).
// La idea: que el cadete no tenga que irse a Google Maps. Mientras la app
// está en pantalla el GPS sigue mandando y el cliente lo ve moverse en vivo.

import { distanciaM, type Punto } from './rutas';

const OSRM = 'https://router.project-osrm.org';

export type Paso = {
  tipo: string;          // turn, depart, arrive, roundabout, ...
  modificador: string;   // left, right, slight left, straight, uturn...
  calle: string;
  salida: number | null; // rotondas
  lat: number;
  lng: number;
  /** metros recorridos desde el inicio de la ruta hasta esta maniobra */
  acumulado: number;
};

export type RutaNav = {
  geometria: [number, number][];
  acumulados: number[]; // metros desde el inicio hasta cada vértice
  pasos: Paso[];
  metros: number;
  segundos: number;
};

export async function rutaNavegacion(origen: Punto, destino: Punto): Promise<RutaNav | null> {
  const coord = (p: Punto) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 8000);
  try {
    const r = await fetch(`${OSRM}/route/v1/driving/${coord(origen)};${coord(destino)}?overview=full&geometries=geojson&steps=true`, {
      signal: ctrl.signal,
    });
    if (!r.ok) return null;
    const j = await r.json();
    const ruta = j?.routes?.[0];
    if (j?.code !== 'Ok' || !ruta) return null;
    const geometria = (ruta.geometry.coordinates as [number, number][]).map(([lng, lat]) => [lat, lng] as [number, number]);
    const acumulados: number[] = [0];
    for (let i = 1; i < geometria.length; i++) {
      acumulados.push(acumulados[i - 1] + distanciaM({ lat: geometria[i - 1][0], lng: geometria[i - 1][1] }, { lat: geometria[i][0], lng: geometria[i][1] }));
    }
    let desde = 0;
    const pasos: Paso[] = [];
    for (const s of ruta.legs[0].steps as any[]) {
      const [lng, lat] = s.maneuver.location as [number, number];
      // vértice más cercano a la maniobra, avanzando (la ruta no vuelve atrás)
      let mejor = desde;
      let dMin = Infinity;
      for (let i = desde; i < geometria.length; i++) {
        const d = distanciaM({ lat, lng }, { lat: geometria[i][0], lng: geometria[i][1] });
        if (d < dMin) {
          dMin = d;
          mejor = i;
        }
        if (d > dMin + 300) break;
      }
      desde = mejor;
      pasos.push({
        tipo: s.maneuver.type,
        modificador: s.maneuver.modifier ?? '',
        calle: s.name || s.ref || '',
        salida: s.maneuver.exit ?? null,
        lat,
        lng,
        acumulado: acumulados[mejor] ?? 0,
      });
    }
    return { geometria, acumulados, pasos, metros: ruta.distance, segundos: ruta.duration };
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/**
 * Dónde está el cadete sobre la ruta: metros recorridos y a cuánto está de la
 * línea (para saber si se desvió). `desdeIndice` acota la búsqueda hacia adelante.
 */
export function progresoEnRuta(r: RutaNav, p: Punto, desdeIndice = 0): { recorrido: number; desvio: number; indice: number } {
  let mejor = { recorrido: 0, desvio: Infinity, indice: desdeIndice };
  const inicio = Math.max(0, desdeIndice - 5);
  for (let i = inicio; i < r.geometria.length - 1; i++) {
    const a = { lat: r.geometria[i][0], lng: r.geometria[i][1] };
    const b = { lat: r.geometria[i + 1][0], lng: r.geometria[i + 1][1] };
    // proyección aproximada sobre el segmento (en metros locales)
    const kx = 111320 * Math.cos((a.lat * Math.PI) / 180);
    const ky = 110540;
    const bx = (b.lng - a.lng) * kx;
    const by = (b.lat - a.lat) * ky;
    const px = (p.lng - a.lng) * kx;
    const py = (p.lat - a.lat) * ky;
    const largo2 = bx * bx + by * by;
    const t = largo2 > 0 ? Math.max(0, Math.min(1, (px * bx + py * by) / largo2)) : 0;
    const dx = px - t * bx;
    const dy = py - t * by;
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d < mejor.desvio) mejor = { recorrido: r.acumulados[i] + t * Math.sqrt(largo2), desvio: d, indice: i };
  }
  return mejor;
}

/** Punto sobre la ruta a `metros` del inicio (para estimar dónde va la moto). */
export function puntoEnRuta(geometria: [number, number][], metros: number): { lat: number; lng: number; rumbo: number | null } | null {
  if (geometria.length === 0) return null;
  let resto = Math.max(0, metros);
  for (let i = 0; i < geometria.length - 1; i++) {
    const a = { lat: geometria[i][0], lng: geometria[i][1] };
    const b = { lat: geometria[i + 1][0], lng: geometria[i + 1][1] };
    const d = distanciaM(a, b);
    if (resto <= d || i === geometria.length - 2) {
      const t = d > 0 ? Math.min(1, resto / d) : 0;
      const r = (x: number) => (x * Math.PI) / 180;
      const y = Math.sin(r(b.lng - a.lng)) * Math.cos(r(b.lat));
      const x = Math.cos(r(a.lat)) * Math.sin(r(b.lat)) - Math.sin(r(a.lat)) * Math.cos(r(b.lat)) * Math.cos(r(b.lng - a.lng));
      const rumbo = d > 0 ? ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360 : null;
      return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t, rumbo };
    }
    resto -= d;
  }
  const u = geometria[geometria.length - 1];
  return { lat: u[0], lng: u[1], rumbo: null };
}

const LADO: Record<string, string> = {
  left: 'a la izquierda',
  right: 'a la derecha',
  'slight left': 'levemente a la izquierda',
  'slight right': 'levemente a la derecha',
  'sharp left': 'bien cerrado a la izquierda',
  'sharp right': 'bien cerrado a la derecha',
};

/** Indicación en castellano rioplatense, corta y clara. */
export function textoPaso(p: Paso, nombreDestino?: string): string {
  const por = p.calle ? ` por ${p.calle}` : '';
  const m = p.modificador;
  switch (p.tipo) {
    case 'depart':
      return p.calle ? `Salí por ${p.calle}` : 'Arrancá el recorrido';
    case 'arrive':
      return nombreDestino ? `Llegaste a lo de ${nombreDestino}` : 'Llegaste al destino';
    case 'roundabout':
    case 'rotary':
    case 'roundabout turn':
      return `En la rotonda, tomá la ${p.salida ? `${p.salida}ª salida` : 'salida'}${por}`;
    case 'exit roundabout':
    case 'exit rotary':
      return `Salí de la rotonda${por}`;
    case 'fork':
      return `En la bifurcación, mantenete ${LADO[m] ?? 'derecho'}${por}`;
    case 'merge':
      return `Incorporate${por}`;
    case 'end of road':
      return `Al final de la calle, doblá ${LADO[m] ?? ''}${por}`.replace('  ', ' ');
    case 'new name':
    case 'continue':
      if (m === 'uturn') return 'Pegá la vuelta en U';
      if (LADO[m] && !m.startsWith('slight')) return `Doblá ${LADO[m]}${por}`;
      return p.calle ? `Seguí por ${p.calle}` : 'Seguí derecho';
    default:
      if (m === 'uturn') return 'Pegá la vuelta en U';
      if (m === 'straight') return p.calle ? `Seguí derecho por ${p.calle}` : 'Seguí derecho';
      if (LADO[m]) return `Doblá ${LADO[m]}${por}`;
      return p.calle ? `Seguí por ${p.calle}` : 'Seguí derecho';
  }
}

/** "En 200 metros" / "En 1,2 km" / "Ahora". */
export function textoDistancia(m: number): string {
  if (m < 25) return 'Ahora';
  if (m < 1000) return `En ${Math.round(m / 10) * 10} metros`;
  return `En ${(m / 1000).toFixed(1).replace('.', ',')} km`;
}
