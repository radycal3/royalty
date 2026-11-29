// Recepción de ubicación en segundo plano desde la app gratuita Traccar Client
// (Android / iOS). Con el celular bloqueado, una página web no puede mandar el
// GPS; Traccar Client sí, y la envía a esta URL.
//
// Solo se guarda mientras el cadete reparte (pedidos en camino o volviendo).
//
// Configuración en el celular del cadete:
//   Identificador del dispositivo = su código personal (el token de su link)
//   URL del servidor             = https://www.royaltyburgers.club/api/gps
//   Frecuencia                   = 10 segundos · Precisión: alta
//
// Acepta los dos formatos de Traccar Client:
//   - Protocolo OsmAnd: ?id=..&lat=..&lon=..&speed=(nudos)&bearing=..&accuracy=..
//     (por query o form-urlencoded, GET o POST)
//   - JSON (versiones nuevas): { device_id, location: { coords: { latitude,
//     longitude, accuracy, speed (m/s), heading } } }

import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

type Lectura = { id: string | null; lat: number; lng: number; precision: number | null; rumbo: number | null; velocidad: number | null };

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? parseFloat(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : null;
};

function desdeParams(p: URLSearchParams): Lectura | null {
  const lat = num(p.get('lat'));
  const lng = num(p.get('lon') ?? p.get('lng'));
  if (lat == null || lng == null) return null;
  const nudos = num(p.get('speed'));
  return {
    id: p.get('id') || p.get('deviceid'),
    lat,
    lng,
    precision: num(p.get('accuracy')),
    rumbo: num(p.get('bearing') ?? p.get('heading')),
    velocidad: nudos == null ? null : nudos * 0.514444, // nudos → m/s
  };
}

function desdeJson(j: any): Lectura | null {
  const loc = Array.isArray(j?.location) ? j.location[0] : j?.location;
  const c = loc?.coords ?? j?.coords;
  const lat = num(c?.latitude);
  const lng = num(c?.longitude);
  if (lat == null || lng == null) return null;
  const rumbo = num(c?.heading);
  return {
    id: j?.device_id ?? j?.deviceId ?? j?.id ?? null,
    lat,
    lng,
    precision: num(c?.accuracy),
    rumbo: rumbo != null && rumbo >= 0 ? rumbo : null,
    velocidad: num(c?.speed),
  };
}

async function guardar(l: Lectura | null): Promise<NextResponse> {
  if (!l || !l.id || typeof l.id !== 'string' || l.id.length < 16 || l.id.length > 128) {
    return new NextResponse('bad request', { status: 400 });
  }
  if (Math.abs(l.lat) > 90 || Math.abs(l.lng) > 180) return new NextResponse('bad request', { status: 400 });
  const admin = createAdminClient();
  const { data: cad } = await admin.from('equipo').select('id, rol, activo').eq('acceso_token', l.id).maybeSingle();
  // 200 igual ante un código inválido: no le damos pistas a quien pruebe códigos
  if (!cad || cad.rol !== 'cadete' || !cad.activo) return new NextResponse('ok', { status: 200 });
  // Solo mientras trabaja: con pedidos en camino o volviendo (hasta 45 min de su
  // última entrega). Así puede dejar la app prendida siempre sin que se guarde
  // dónde está fuera del reparto.
  const [{ count: enCamino }, { data: ultima }] = await Promise.all([
    admin.from('tienda_pedidos').select('id', { count: 'exact', head: true }).eq('cadete_id', cad.id).eq('estado', 'en_camino'),
    admin
      .from('tienda_pedidos')
      .select('entregado_at')
      .eq('cadete_id', cad.id)
      .eq('estado', 'entregado')
      .order('entregado_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const volviendo = !!ultima?.entregado_at && Date.now() - new Date(ultima.entregado_at).getTime() < 45 * 60000;
  if (!enCamino && !volviendo) return new NextResponse('ok', { status: 200 });
  await admin.from('cadetes_posicion').upsert(
    {
      equipo_id: cad.id,
      lat: l.lat,
      lng: l.lng,
      precision_m: l.precision,
      rumbo: l.rumbo,
      velocidad: l.velocidad,
      fuente: 'traccar',
      actualizado_at: new Date().toISOString(),
    },
    { onConflict: 'equipo_id' }
  );
  return new NextResponse('ok', { status: 200 });
}

export async function GET(req: NextRequest) {
  return guardar(desdeParams(req.nextUrl.searchParams));
}

export async function POST(req: NextRequest) {
  // Puede venir por query, form-urlencoded o JSON
  const q = desdeParams(req.nextUrl.searchParams);
  if (q) return guardar(q);
  const tipo = req.headers.get('content-type') || '';
  try {
    if (tipo.includes('application/json')) return guardar(desdeJson(await req.json()));
    const texto = await req.text();
    if (texto.trim().startsWith('{')) return guardar(desdeJson(JSON.parse(texto)));
    return guardar(desdeParams(new URLSearchParams(texto)));
  } catch {
    return new NextResponse('bad request', { status: 400 });
  }
}
