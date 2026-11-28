'use client';

// Dirección del cliente: búsqueda (OpenStreetMap/Nominatim), "usar mi
// ubicación" y un pin arrastrable para dejar la casa exacta. La zona y el
// costo de envío salen de la posición del pin, no del texto.

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Loader2, LocateFixed, MapPin, Search } from 'lucide-react';
import { distanciaKm, formatPesos, zonaPara } from '@/lib/tienda/calculo';
import type { Zona } from '@/lib/tienda/tipos';

const Mapa = dynamic(() => import('@/components/tienda/Mapa'), {
  ssr: false,
  loading: () => <div className="h-64 w-full animate-pulse rounded-2xl bg-surface-sunken" />,
});

const COLORES = ['#c9a14a', '#7a9a5b', '#4f7fae', '#d27a4b', '#b4475e', '#7c5cb0'];

type Sugerencia = { id: string; principal: string; secundaria: string; lat: number; lng: number; texto: string; exacta: boolean };

export type ValorDireccion = { direccion: string; lat: number | null; lng: number | null };

function formatear(r: any): { principal: string; secundaria: string } {
  const a = r.address || {};
  const calle = [a.road || a.pedestrian || a.footway || r.name, a.house_number].filter(Boolean).join(' ');
  const barrio = a.suburb || a.neighbourhood || a.city_district || '';
  const ciudad = a.city || a.town || a.village || '';
  return {
    principal: calle || String(r.display_name || '').split(',')[0],
    secundaria: [barrio, ciudad].filter(Boolean).join(', '),
  };
}

const ABREVIATURAS: [RegExp, string][] = [
  [/\b(bv|blvd|bvard)\.?\s/gi, 'Bulevar '],
  [/\bav(da)?\.?\s/gi, 'Avenida '],
  [/\bpje\.?\s/gi, 'Pasaje '],
  [/\bgral\.?\s/gi, 'General '],
  [/\bpte\.?\s/gi, 'Presidente '],
];

/** Expande abreviaturas y separa calle y altura ("Bv. Oroño 1200"). */
function prepararBusqueda(texto: string) {
  let t = ` ${texto} `;
  for (const [re, rep] of ABREVIATURAS) t = t.replace(re, rep);
  t = t.trim().replace(/\s+/g, ' ');
  const m = /^(.*?\D)\s*(\d{1,5})(?:\b.*)?$/.exec(t.replace(/,.*$/, ''));
  const calle = m ? m[1].replace(/[,\s]+$/, '').trim() : null;
  const altura = m ? m[2] : null;
  const consulta = /rosario|funes|baigorria|villa gobernador|perez|pérez/i.test(t) ? t : `${t}, Rosario`;
  return { consulta, calle, altura };
}

export default function DireccionPicker({
  origen,
  zonas,
  valor,
  onChange,
}: {
  origen: { lat: number; lng: number };
  zonas: Zona[];
  valor: ValorDireccion;
  onChange: (v: ValorDireccion) => void;
}) {
  const [q, setQ] = useState(valor.direccion);
  const [sugerencias, setSugerencias] = useState<Sugerencia[]>([]);
  const [buscando, setBuscando] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const [ubicando, setUbicando] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [centro, setCentro] = useState(valor.lat != null && valor.lng != null ? { lat: valor.lat, lng: valor.lng } : origen);
  const [enfocar, setEnfocar] = useState(false);
  const seq = useRef(0);
  const elegido = useRef(valor.direccion);

  // Búsqueda con debounce
  useEffect(() => {
    const texto = q.trim();
    if (texto.length < 4 || texto === elegido.current) {
      setSugerencias([]);
      return;
    }
    const id = ++seq.current;
    const t = setTimeout(async () => {
      setBuscando(true);
      try {
        const { consulta, calle, altura } = prepararBusqueda(texto);
        const base =
          'https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&countrycodes=ar&limit=5&accept-language=es';
        const pedidos = [
          fetch(`${base}&viewbox=-60.85,-32.80,-60.55,-33.10&bounded=1&q=${encodeURIComponent(consulta)}`).then((r) => r.json()),
        ];
        // Con altura, la búsqueda estructurada respeta mucho mejor el número
        if (calle && altura) {
          pedidos.unshift(
            fetch(`${base}&viewbox=-60.85,-32.80,-60.55,-33.10&bounded=1&street=${encodeURIComponent(`${altura} ${calle}`)}&city=Rosario&state=Santa%20Fe&country=Argentina`).then((r) => r.json())
          );
        }
        const listas = await Promise.all(pedidos.map((p) => p.catch(() => [])));
        if (id !== seq.current) return;
        const vistos = new Set<string>();
        const todas: Sugerencia[] = [];
        for (const r of listas.flat() as any[]) {
          if (!r || vistos.has(String(r.place_id))) continue;
          vistos.add(String(r.place_id));
          const f = formatear(r);
          const tieneNumero = !!r.address?.house_number;
          const exacta = !altura || (tieneNumero && String(r.address.house_number).startsWith(altura));
          // Calle sin la altura exacta: se muestra con el número tipeado, pero
          // el pin no se pone solo (el centro de una avenida puede estar a km).
          const principal = !exacta && altura && !tieneNumero ? `${f.principal} ${altura}` : f.principal;
          todas.push({ id: String(r.place_id), principal, secundaria: exacta ? f.secundaria : `${f.secundaria ? f.secundaria + ' · ' : ''}ubicá tu casa en el mapa`, lat: Number(r.lat), lng: Number(r.lon), texto: principal, exacta, rosario: /rosario/i.test(String(r.address?.city || r.address?.town || '')), km: distanciaKm(origen, { lat: Number(r.lat), lng: Number(r.lon) }) } as Sugerencia & { rosario: boolean; km: number });
        }
        // Primero exactas, después Rosario ciudad, después lo más cerca del local
        todas.sort((a: any, b: any) => Number(b.exacta) - Number(a.exacta) || Number(b.rosario) - Number(a.rosario) || a.km - b.km);
        setSugerencias(todas.slice(0, 6));
        setAbierto(true);
      } catch {
        if (id === seq.current) setSugerencias([]);
      } finally {
        if (id === seq.current) setBuscando(false);
      }
    }, 600);
    return () => clearTimeout(t);
  }, [q]);

  function elegir(s: Sugerencia) {
    elegido.current = s.principal;
    setQ(s.principal);
    setAbierto(false);
    setSugerencias([]);
    setCentro({ lat: s.lat, lng: s.lng });
    if (s.exacta) {
      setAviso('Mové el pin si tu casa no quedó justo en el lugar.');
      onChange({ direccion: s.principal, lat: s.lat, lng: s.lng });
    } else {
      setEnfocar(true);
      setAviso(null);
      onChange({ direccion: s.principal, lat: null, lng: null });
    }
  }

  function usarUbicacion() {
    if (!navigator.geolocation) {
      setAviso('Tu navegador no permite compartir la ubicación. Buscá la dirección.');
      return;
    }
    setUbicando(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setCentro(p);
        let dir = q.trim();
        try {
          const res = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&accept-language=es&lat=${p.lat}&lon=${p.lng}`,
            { headers: { Accept: 'application/json' } }
          );
          const r = await res.json();
          const f = formatear(r);
          if (f.principal) dir = f.principal;
        } catch {
          /* sin dirección sugerida: el cliente la escribe */
        }
        elegido.current = dir;
        setQ(dir);
        setAviso('Revisá que el número de la calle sea el correcto.');
        onChange({ direccion: dir, ...p });
        setUbicando(false);
      },
      () => {
        setUbicando(false);
        setAviso('No pudimos obtener tu ubicación. Buscá la dirección o tocá el mapa.');
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 }
    );
  }

  const pin = valor.lat != null && valor.lng != null ? { lat: valor.lat, lng: valor.lng } : null;
  const resultado = pin ? zonaPara(pin, origen, zonas) : null;

  return (
    <div className="space-y-3">
      <div className="relative">
        <label htmlFor="rb-direccion" className="sr-only">
          Dirección
        </label>
        <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-text-muted" />
        <input
          id="rb-direccion"
          value={q}
          autoComplete="street-address"
          onChange={(e) => {
            setQ(e.target.value);
            onChange({ direccion: e.target.value, lat: valor.lat, lng: valor.lng });
          }}
          onFocus={() => sugerencias.length && setAbierto(true)}
          onBlur={() => setTimeout(() => setAbierto(false), 150)}
          placeholder="Calle y número"
          className="h-12 w-full rounded-2xl border border-border bg-surface-alt pl-11 pr-10 text-[15px] text-text-primary placeholder:text-text-muted focus:border-gold focus:bg-surface focus:outline-none"
        />
        {buscando && <Loader2 className="absolute right-4 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-text-muted" />}
        {abierto && sugerencias.length > 0 && (
          <ul className="absolute left-0 right-0 top-[calc(100%+6px)] z-[1000] overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--shadow-pop)]" role="listbox">
            {sugerencias.map((s) => (
              <li key={s.id}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => elegir(s)}
                  className="flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-surface-alt"
                >
                  <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-gold-dark" />
                  <span>
                    <span className="block text-[15px] text-text-primary">{s.principal}</span>
                    {s.secundaria && <span className="block text-xs text-text-muted">{s.secundaria}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <button
        type="button"
        onClick={usarUbicacion}
        disabled={ubicando}
        className="inline-flex items-center gap-2 rounded-full border border-border px-4 py-2 text-sm font-medium text-text-primary transition-colors hover:border-gold hover:bg-gold-bg/40 disabled:opacity-50"
      >
        {ubicando ? <Loader2 className="h-4 w-4 animate-spin" /> : <LocateFixed className="h-4 w-4 text-gold-dark" />}
        Usar mi ubicación
      </button>

      <div className="relative">
        <Mapa
          centro={centro}
          zoom={pin || enfocar ? 16 : 13}
          className="h-64 w-full"
          marcadores={[{ id: 'local', lat: origen.lat, lng: origen.lng, tipo: 'local', etiqueta: 'Royalty Burgers' }]}
          circulos={zonas.map((z, i) => ({ id: z.id, lat: origen.lat, lng: origen.lng, radioKm: z.radio_km, color: COLORES[i % COLORES.length], etiqueta: `${z.nombre} · ${formatPesos(z.costo)}` }))}
          pin={pin}
          onPinChange={(p) => {
            setEnfocar(false);
            setAviso('Listo. Podés mover el pin si hace falta.');
            onChange({ direccion: q, lat: p.lat, lng: p.lng });
          }}
        />
        {!pin && (
          <p className="pointer-events-none absolute inset-x-3 bottom-3 z-[500] rounded-xl bg-ink/85 px-3 py-2 text-center text-xs text-white backdrop-blur">
            {enfocar ? 'No encontramos la altura exacta: tocá el mapa justo en tu casa' : 'Buscá tu dirección o tocá el mapa donde está tu casa'}
          </p>
        )}
      </div>

      {aviso && pin && <p className="text-xs text-text-muted">{aviso}</p>}

      {resultado &&
        (resultado.zona ? (
          <p className="flex items-center justify-between rounded-xl bg-positive-bg px-4 py-2.5 text-sm text-positive">
            <span>
              Llegamos · {resultado.zona.nombre} ({resultado.km.toFixed(1)} km)
            </span>
            <strong className="tabular-nums">Envío {formatPesos(resultado.zona.costo)}</strong>
          </p>
        ) : (
          <p className="rounded-xl bg-negative-bg px-4 py-2.5 text-sm text-negative">
            Esa ubicación queda fuera de nuestra zona de delivery ({resultado.km.toFixed(1)} km). Podés elegir retiro en el local.
          </p>
        ))}
    </div>
  );
}
