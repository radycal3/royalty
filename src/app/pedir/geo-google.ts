'use server';

// Búsqueda de direcciones con Google (Places API New + Geocoding) cuando hay
// GOOGLE_MAPS_API_KEY en el servidor. La clave nunca llega al navegador.
//
// Costo: todo cae en SKUs "Essentials" con 10.000 usos gratis por mes cada
// uno (Autocomplete, Place Details con location/formattedAddress, Geocoding).
// Con el volumen de una hamburguesería queda en $0; igual conviene ponerle
// topes diarios a cada API en Google Cloud para que nunca pueda cobrar.
//
// Las sugerencias usan "session token": Google agrupa lo que el cliente tipea
// + el detalle elegido como una sola sesión.

const KEY = () => process.env.GOOGLE_MAPS_API_KEY || '';
const ROSARIO = { low: { latitude: -33.1, longitude: -60.85 }, high: { latitude: -32.8, longitude: -60.55 } };

export type SugerenciaGoogle = { placeId: string; principal: string; secundaria: string };

async function conTimeout<T>(fn: (s: AbortSignal) => Promise<T>, ms = 5000): Promise<T | null> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    return await fn(c.signal);
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

export async function googleDisponible(): Promise<boolean> {
  return !!KEY();
}

export async function autocompletarDireccion(texto: string, sesion: string): Promise<SugerenciaGoogle[]> {
  const q = (texto || '').trim().slice(0, 120);
  if (!KEY() || q.length < 3 || !/^[a-z0-9-]{8,64}$/i.test(sesion)) return [];
  const r = await conTimeout(async (signal) => {
    const res = await fetch('https://places.googleapis.com/v1/places:autocomplete', {
      method: 'POST',
      signal,
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': KEY() },
      body: JSON.stringify({
        input: q,
        sessionToken: sesion,
        includedRegionCodes: ['ar'],
        locationRestriction: { rectangle: ROSARIO },
        languageCode: 'es',
      }),
    });
    if (!res.ok) return null;
    return res.json();
  });
  const sugs: SugerenciaGoogle[] = (r?.suggestions || [])
    .map((s: any) => s.placePrediction)
    .filter(Boolean)
    .slice(0, 6)
    .map((p: any) => ({
      placeId: p.placeId,
      principal: p.structuredFormat?.mainText?.text || p.text?.text || '',
      secundaria: p.structuredFormat?.secondaryText?.text || '',
    }));
  if (sugs.length) return sugs;

  // Esquinas ("3 de Febrero y Francia") y textos raros: Geocoding las resuelve
  const g = await geocodificarTexto(q);
  return g ? [{ placeId: `geo:${g.lat},${g.lng}`, principal: g.direccion, secundaria: 'Rosario' }] : [];
}

export async function detalleDireccion(placeId: string, sesion: string): Promise<{ lat: number; lng: number; direccion: string } | null> {
  if (!KEY() || typeof placeId !== 'string' || placeId.length > 300) return null;
  if (placeId.startsWith('geo:')) {
    const [lat, lng] = placeId.slice(4).split(',').map(Number);
    return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng, direccion: '' } : null;
  }
  const r = await conTimeout(async (signal) => {
    const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?sessionToken=${encodeURIComponent(sesion)}&languageCode=es`, {
      signal,
      headers: { 'X-Goog-Api-Key': KEY(), 'X-Goog-FieldMask': 'location,formattedAddress,shortFormattedAddress' },
    });
    if (!res.ok) return null;
    return res.json();
  });
  if (!r?.location) return null;
  return {
    lat: r.location.latitude,
    lng: r.location.longitude,
    direccion: String(r.shortFormattedAddress || r.formattedAddress || '').replace(/, Santa Fe.*$/, ''),
  };
}

async function geocodificarTexto(q: string): Promise<{ lat: number; lng: number; direccion: string } | null> {
  const texto = /rosario/i.test(q) ? q : `${q}, Rosario, Santa Fe`;
  const r = await conTimeout(async (signal) => {
    const res = await fetch(
      `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(texto)}&region=ar&language=es&bounds=-33.1,-60.85|-32.8,-60.55&key=${KEY()}`,
      { signal }
    );
    if (!res.ok) return null;
    return res.json();
  });
  const res = r?.results?.[0];
  if (!res?.geometry?.location) return null;
  const tipos: string[] = res.types || [];
  // Descartar resultados que son solo "la ciudad" (no sirven para entregar)
  if (tipos.includes('locality') || tipos.includes('administrative_area_level_1')) return null;
  return { lat: res.geometry.location.lat, lng: res.geometry.location.lng, direccion: String(res.formatted_address || q).replace(/, Santa Fe.*$/, '') };
}
