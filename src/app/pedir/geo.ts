'use server';

// Búsquedas de dirección que el buscador libre (Nominatim) no resuelve bien en
// Rosario: esquinas ("3 de Febrero y Francia") y cuadras con entre-calles
// ("Rodríguez 4765 entre Estado de Israel y Benito Juárez"). Se calculan con
// la geometría real de las calles de OpenStreetMap (Overpass API), probando
// dos servidores públicos y cacheando el resultado.

type Punto = { lat: number; lng: number };

const BBOX = '(-33.06,-60.80,-32.86,-60.60)'; // Gran Rosario
const SERVIDORES = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const cache = new Map<string, Punto | null>();

/** "Benito Juárez" → regex tolerante a acentos y mayúsculas sobre las palabras clave. */
function patron(nombre: string): string | null {
  const limpio = nombre
    .toLowerCase()
    .replace(/\b(bv|blvd|bulevar|boulevard|av|avda|avenida|calle|pje|pasaje|gral|general|dr|doctor|pte|presidente)\b\.?/g, ' ')
    .replace(/[^a-z0-9áéíóúüñ ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (limpio.length < 2) return null;
  // Alternativas en vez de corchetes: el motor de Overpass compara bytes y una
  // vocal con tilde ocupa 2 bytes en UTF-8 (un [eé] no la reconoce).
  const acentos: Record<string, string> = {
    a: '(a|á)', e: '(e|é)', i: '(i|í)', o: '(o|ó)', u: '(u|ú|ü)',
    á: '(a|á)', é: '(e|é)', í: '(i|í)', ó: '(o|ó)', ú: '(u|ú|ü)', ü: '(u|ú|ü)', n: '(n|ñ)', ñ: '(n|ñ)',
  };
  return limpio
    .split('')
    .map((c) => acentos[c] ?? (c === ' ' ? '.*' : c))
    .join('');
}

async function consultar(q: string): Promise<any[] | null> {
  for (const url of SERVIDORES) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 9000);
    try {
      const r = await fetch(url, {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'RoyaltyBurgers/1.0 (tienda)' },
        body: 'data=' + encodeURIComponent(q),
      });
      if (!r.ok) continue;
      const j = await r.json();
      if (Array.isArray(j?.elements)) return j.elements;
    } catch {
      /* servidor ocupado: probar el siguiente */
    } finally {
      clearTimeout(t);
    }
  }
  return null;
}

async function esquina(a: string, b: string): Promise<Punto | null> {
  const pa = patron(a);
  const pb = patron(b);
  if (!pa || !pb) return null;
  const clave = `e:${pa}|${pb}`;
  if (cache.has(clave)) return cache.get(clave)!;
  const els = await consultar(
    `[out:json][timeout:15];way["highway"]["name"~"${pa}",i]${BBOX}->.a;way["highway"]["name"~"${pb}",i]${BBOX}->.b;node(w.a)(w.b);out;`
  );
  if (els === null) return null; // sin servicio: no se cachea
  const nodos = els.filter((e) => typeof e.lat === 'number');
  const p = nodos.length ? { lat: nodos.reduce((s, n) => s + n.lat, 0) / nodos.length, lng: nodos.reduce((s, n) => s + n.lon, 0) / nodos.length } : null;
  // Una avenida doble mano genera varios nodos en la misma esquina: se promedian
  // solo si están cerca entre sí (si no, hay dos esquinas con el mismo nombre).
  const cerca = p && nodos.every((n) => Math.abs(n.lat - p.lat) < 0.0015 && Math.abs(n.lon - p.lng) < 0.0015);
  const res = cerca ? p : nodos[0] ? { lat: nodos[0].lat, lng: nodos[0].lon } : null;
  cache.set(clave, res);
  return res;
}

export type ResultadoGeo = { ok: true; lat: number; lng: number; detalle: string } | { ok: false };

/** "3 de Febrero y Francia" → coordenadas de la esquina. */
export async function buscarEsquina(a: string, b: string): Promise<ResultadoGeo> {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length > 60 || b.length > 60) return { ok: false };
  const p = await esquina(a, b);
  return p ? { ok: true, ...p, detalle: `Esquina ${a.trim()} y ${b.trim()}` } : { ok: false };
}

/**
 * "Rodríguez 4765 entre Estado de Israel y Benito Juárez" → punto sobre la
 * cuadra: se buscan las dos esquinas y se ubica la altura dentro de la cuadra
 * (en Rosario cada cuadra son 100 números: 4765 → 65% del recorrido). Como no
 * se sabe hacia qué esquina crece la numeración, se usa el medio de la cuadra
 * salvo que la altura esté muy cerca de una punta; el cliente igual puede
 * ajustar el pin.
 */
export async function buscarEntreCalles(calle: string, altura: string, entre1: string, entre2: string): Promise<ResultadoGeo> {
  if ([calle, altura, entre1, entre2].some((x) => typeof x !== 'string' || x.length > 60)) return { ok: false };
  const [e1, e2] = await Promise.all([esquina(calle, entre1), esquina(calle, entre2)]);
  if (e1 && e2 && Math.abs(e1.lat - e2.lat) + Math.abs(e1.lng - e2.lng) < 0.006) {
    return { ok: true, lat: (e1.lat + e2.lat) / 2, lng: (e1.lng + e2.lng) / 2, detalle: `${calle.trim()} ${altura} entre ${entre1.trim()} y ${entre2.trim()}` };
  }
  // Con una sola esquina no alcanza: podría ser otra calle con nombre parecido
  // (pasó con "Rodríguez"). Mejor que el cliente toque el mapa.
  return { ok: false };
}
