'use client';

// Mapa genérico sobre Leaflet + OpenStreetMap (gratis, sin API key).
// Lo usan la tienda (pin de la dirección), el seguimiento (cadete en vivo),
// el panel (zonas y cadetes) y la app del cadete. Leaflet toca `window`, así
// que se carga dinámicamente en el cliente.

import { useEffect, useRef } from 'react';
import 'leaflet/dist/leaflet.css';
import type * as Leaflet from 'leaflet';

export type MarcadorMapa = {
  id: string;
  lat: number;
  lng: number;
  /**
   * moto = cadete en movimiento (se anima entre posiciones y mira hacia donde va).
   * parada = destino numerado de una ruta (numero; hecha = ya entregado).
   */
  tipo: 'local' | 'destino' | 'cadete' | 'moto' | 'parada';
  etiqueta?: string;
  rumbo?: number | null;   // grados, 0 = norte (moto)
  numero?: number;         // parada
  hecha?: boolean;         // parada entregada
  resaltar?: boolean;      // parada del cliente que mira
};

export type RutaMapa = {
  id: string;
  puntos: [number, number][]; // [lat, lng]
  color?: string;
  punteada?: boolean;
};

export type CirculoMapa = {
  id: string;
  lat: number;
  lng: number;
  radioKm: number;
  color: string;
  etiqueta?: string;
  relleno?: number; // opacidad del relleno (0-1); si viene, se dibuja sin borde (mapas de calor)
};

type Props = {
  centro: { lat: number; lng: number };
  zoom?: number;
  marcadores?: MarcadorMapa[];
  circulos?: CirculoMapa[];
  rutas?: RutaMapa[];
  /** id de un marcador que la vista sigue si se sale de pantalla (la moto). */
  seguir?: string;
  /** Pin arrastrable (dirección del cliente). */
  pin?: { lat: number; lng: number } | null;
  onPinChange?: (p: { lat: number; lng: number }) => void;
  /** Click en el mapa (mueve el pin si hay onPinChange). */
  onClick?: (p: { lat: number; lng: number }) => void;
  /** Ajusta la vista para que entren todos los marcadores. */
  encuadrar?: boolean;
  className?: string;
  interactivo?: boolean;
};

const LOCAL_HTML = `<div style="width:38px;height:38px;border-radius:999px;background:#15120e;border:2px solid #c9a14a;display:flex;align-items:center;justify-content:center;box-shadow:0 6px 16px rgba(0,0,0,.35)"><svg viewBox="0 0 40 40" width="22" height="22"><path d="M6 29.5 4 13.2a1 1 0 0 1 1.6-.92l7.03 5.4 6.5-10.04a1 1 0 0 1 1.68 0l6.5 10.04 7.03-5.4a1 1 0 0 1 1.6.92L34 29.5H6Z" fill="#d9b560"/><rect x="6" y="31.2" width="28" height="3.4" rx="1.4" fill="#d9b560"/></svg></div>`;
const DESTINO_HTML = `<div style="width:34px;height:34px;border-radius:999px 999px 999px 0;transform:rotate(-45deg);background:#c2312b;border:3px solid #fff;box-shadow:0 6px 16px rgba(0,0,0,.35)"></div>`;
const CADETE_HTML = `<div style="width:42px;height:42px;border-radius:999px;background:#c9a14a;border:3px solid #fff;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 6px rgba(201,161,74,.25),0 6px 16px rgba(0,0,0,.35)"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#15120e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/></svg></div>`;

// Lord Aurelius (la mascota de Royalty) en moto. La imagen mira a la derecha:
// se espeja cuando va hacia el oeste. Animación: se balancea como si fuera
// andando, con líneas de velocidad atrás y un brillo dorado que late.
const MASCOTA = '/carta/lord-aurelius-moto.png';
function motoHtml(rumbo: number | null | undefined) {
  const oeste = rumbo != null && rumbo > 180 && rumbo < 360;
  return `<div class="rb-moto" style="position:relative;width:84px;height:84px">
    <span style="position:absolute;left:14px;right:14px;bottom:6px;height:10px;border-radius:999px;background:rgba(0,0,0,.28);filter:blur(3px);animation:rb-sombra .55s ease-in-out infinite alternate"></span>
    <span style="position:absolute;inset:10px;border-radius:999px;background:radial-gradient(circle,rgba(217,181,96,.45),rgba(217,181,96,0) 70%);animation:rb-pulso 1.8s ease-out infinite"></span>
    <span class="rb-moto-cuerpo" style="position:absolute;inset:0;display:block;transform:scaleX(${oeste ? -1 : 1});transition:transform .4s">
      <span style="position:absolute;left:-2px;top:50px;width:22px;height:2px;border-radius:2px;background:#d9b560;animation:rb-linea .7s linear infinite"></span>
      <span style="position:absolute;left:2px;top:58px;width:16px;height:2px;border-radius:2px;background:#d9b560;animation:rb-linea .7s linear .25s infinite"></span>
      <img src="${MASCOTA}" alt="" draggable="false" style="position:absolute;inset:0;width:84px;height:84px;object-fit:contain;animation:rb-andar .55s ease-in-out infinite alternate;filter:drop-shadow(0 4px 6px rgba(0,0,0,.45)) drop-shadow(0 0 6px rgba(217,181,96,.55))"/>
    </span>
  </div>`;
}
function paradaHtml(n: number, hecha: boolean, resaltar: boolean) {
  const bg = hecha ? '#7d7466' : resaltar ? '#c2312b' : '#15120e';
  const borde = resaltar ? '#fff' : '#d9b560';
  const tam = resaltar ? 38 : 30;
  return `<div style="width:${tam}px;height:${tam}px;border-radius:999px;background:${bg};border:3px solid ${borde};color:#fff;font:700 ${resaltar ? 15 : 13}px/1 Inter,system-ui,sans-serif;display:flex;align-items:center;justify-content:center;box-shadow:0 6px 14px rgba(0,0,0,.35)">${hecha ? '✓' : n}</div>`;
}
function iconoDe(L: typeof Leaflet, m: MarcadorMapa) {
  switch (m.tipo) {
    case 'local':
      return L.divIcon({ html: LOCAL_HTML, className: '', iconSize: [40, 40], iconAnchor: [20, 20] });
    case 'destino':
      return L.divIcon({ html: DESTINO_HTML, className: '', iconSize: [40, 40], iconAnchor: [17, 34] });
    case 'cadete':
      return L.divIcon({ html: CADETE_HTML, className: '', iconSize: [42, 42], iconAnchor: [21, 21] });
    case 'moto':
      return L.divIcon({ html: motoHtml(m.rumbo), className: '', iconSize: [84, 84], iconAnchor: [42, 70] });
    case 'parada': {
      const t = m.resaltar ? 38 : 30;
      return L.divIcon({ html: paradaHtml(m.numero ?? 0, !!m.hecha, !!m.resaltar), className: '', iconSize: [t, t], iconAnchor: [t / 2, t / 2] });
    }
  }
}
const claveIcono = (m: MarcadorMapa) => `${m.tipo}|${m.numero ?? ''}|${m.hecha ? 1 : 0}|${m.resaltar ? 1 : 0}`;

/** Desliza un marcador hasta su nueva posición (la moto no "salta"). */
function animarHasta(mk: Leaflet.Marker, destino: [number, number], ms: number) {
  const ini = mk.getLatLng();
  const d = Math.abs(ini.lat - destino[0]) + Math.abs(ini.lng - destino[1]);
  const prev = (mk as any)._rbAnim as number | undefined;
  if (prev) cancelAnimationFrame(prev);
  if (d === 0 || d > 0.05) {
    mk.setLatLng(destino); // muy lejos (o igual): sin animación
    return;
  }
  const t0 = performance.now();
  const paso = (t: number) => {
    const k = Math.min(1, (t - t0) / ms);
    const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    mk.setLatLng([ini.lat + (destino[0] - ini.lat) * e, ini.lng + (destino[1] - ini.lng) * e]);
    if (k < 1) (mk as any)._rbAnim = requestAnimationFrame(paso);
  };
  (mk as any)._rbAnim = requestAnimationFrame(paso);
}

const PIN_HTML = `<div style="position:relative;width:40px;height:52px"><div style="position:absolute;left:4px;top:0;width:32px;height:32px;border-radius:999px 999px 999px 0;transform:rotate(-45deg);background:#c9a14a;border:3px solid #15120e;box-shadow:0 8px 18px rgba(0,0,0,.35)"></div><div style="position:absolute;left:15px;top:11px;width:10px;height:10px;border-radius:999px;background:#15120e"></div></div>`;

export default function Mapa({
  centro,
  zoom = 14,
  marcadores = [],
  circulos = [],
  rutas = [],
  seguir,
  pin,
  onPinChange,
  onClick,
  encuadrar = false,
  className = 'h-72 w-full',
  interactivo = true,
}: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Leaflet.Map | null>(null);
  const LRef = useRef<typeof Leaflet | null>(null);
  const capaRef = useRef<Leaflet.LayerGroup | null>(null);
  const rutaCapaRef = useRef<Leaflet.LayerGroup | null>(null);
  const iconoRef = useRef<Map<string, string>>(new Map());
  const pinRef = useRef<Leaflet.Marker | null>(null);
  const marcRef = useRef<Map<string, Leaflet.Marker>>(new Map());
  const cbRef = useRef({ onPinChange, onClick });
  cbRef.current = { onPinChange, onClick };
  const encuadradoRef = useRef(false);

  // Crear el mapa una sola vez
  useEffect(() => {
    let cancelado = false;
    (async () => {
      const L = (await import('leaflet')).default;
      if (cancelado || !ref.current || mapRef.current) return;
      LRef.current = L;
      const map = L.map(ref.current, {
        center: [centro.lat, centro.lng],
        zoom,
        zoomControl: interactivo,
        dragging: interactivo,
        scrollWheelZoom: false,
        attributionControl: true,
      });
      // Teselas estándar de OpenStreetMap: gratis y sin clave (uso moderado,
      // con atribución, según su política de uso).
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '© OpenStreetMap',
      }).addTo(map);
      capaRef.current = L.layerGroup().addTo(map);
      rutaCapaRef.current = L.layerGroup().addTo(map);
      if (!document.getElementById('rb-mapa-css')) {
        const st = document.createElement('style');
        st.id = 'rb-mapa-css';
        st.textContent = '@keyframes rb-pulso{0%{transform:scale(.6);opacity:.9}100%{transform:scale(1.5);opacity:0}}'
          + '@keyframes rb-andar{0%{transform:translateY(0) rotate(-1.2deg)}100%{transform:translateY(-3px) rotate(1.2deg)}}'
          + '@keyframes rb-sombra{0%{transform:scaleX(1);opacity:.9}100%{transform:scaleX(.85);opacity:.6}}'
          + '@keyframes rb-linea{0%{transform:translateX(6px);opacity:0}30%{opacity:.9}100%{transform:translateX(-14px);opacity:0}}'
          + '@media (prefers-reduced-motion:reduce){.rb-moto *{animation:none!important}}';
        document.head.appendChild(st);
      }
      map.on('click', (e: Leaflet.LeafletMouseEvent) => {
        const p = { lat: e.latlng.lat, lng: e.latlng.lng };
        cbRef.current.onClick?.(p);
        cbRef.current.onPinChange?.(p);
      });
      mapRef.current = map;
      // Leaflet necesita recalcular tamaño si el contenedor apareció animado
      setTimeout(() => map.invalidateSize(), 250);
      dibujar();
    })();
    return () => {
      cancelado = true;
      mapRef.current?.remove();
      mapRef.current = null;
      pinRef.current = null;
      marcRef.current.clear();
      iconoRef.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function dibujar() {
    const L = LRef.current;
    const map = mapRef.current;
    const capa = capaRef.current;
    if (!L || !map || !capa) return;

    // Círculos (se redibujan; son pocos)
    capa.clearLayers();
    for (const c of [...circulos].sort((a, b) => b.radioKm - a.radioKm)) {
      L.circle([c.lat, c.lng], {
        radius: c.radioKm * 1000,
        color: c.color,
        weight: c.relleno != null ? 0 : 2,
        fillColor: c.color,
        fillOpacity: c.relleno ?? 0.08,
      })
        .bindTooltip(c.etiqueta || '', { sticky: true })
        .addTo(capa);
    }

    // Rutas: borde oscuro + trazo de color (estilo apps de delivery)
    const rc = rutaCapaRef.current;
    if (rc) {
      rc.clearLayers();
      for (const r of rutas) {
        if (r.puntos.length < 2) continue;
        L.polyline(r.puntos, { color: '#15120e', weight: 8, opacity: 0.55, lineCap: 'round', lineJoin: 'round' }).addTo(rc);
        L.polyline(r.puntos, {
          color: r.color || '#c9a14a',
          weight: 4.5,
          opacity: 1,
          lineCap: 'round',
          lineJoin: 'round',
          dashArray: r.punteada ? '2 9' : undefined,
        }).addTo(rc);
      }
    }

    // Marcadores: se reutilizan para animar el movimiento de la moto
    const vivos = new Set<string>();
    for (const m of marcadores) {
      vivos.add(m.id);
      const existente = marcRef.current.get(m.id);
      const clave = claveIcono(m);
      if (existente) {
        if (iconoRef.current.get(m.id) !== clave) {
          existente.setIcon(iconoDe(L, m));
          iconoRef.current.set(m.id, clave);
        }
        if (m.tipo === 'moto' || m.tipo === 'cadete') {
          animarHasta(existente, [m.lat, m.lng], 2800);
          // Espejar la moto según hacia dónde va
          const cuerpo = existente.getElement()?.querySelector<HTMLElement>('.rb-moto-cuerpo');
          if (cuerpo && m.rumbo != null) cuerpo.style.transform = `scaleX(${m.rumbo > 180 && m.rumbo < 360 ? -1 : 1})`;
        } else {
          existente.setLatLng([m.lat, m.lng]);
        }
        if (m.etiqueta) existente.setTooltipContent(m.etiqueta);
      } else {
        const mk = L.marker([m.lat, m.lng], {
          icon: iconoDe(L, m),
          zIndexOffset: m.tipo === 'moto' || m.tipo === 'cadete' ? 1000 : m.tipo === 'parada' && m.resaltar ? 500 : 0,
        }).addTo(map);
        if (m.etiqueta) mk.bindTooltip(m.etiqueta, { direction: 'top', offset: [0, -18] });
        marcRef.current.set(m.id, mk);
        iconoRef.current.set(m.id, clave);
      }
    }
    for (const [id, mk] of marcRef.current) {
      if (!vivos.has(id)) {
        mk.remove();
        marcRef.current.delete(id);
        iconoRef.current.delete(id);
      }
    }

    // Seguir a la moto si se va de la vista
    if (seguir) {
      const m = marcadores.find((x) => x.id === seguir);
      if (m && !map.getBounds().pad(-0.15).contains([m.lat, m.lng])) map.panTo([m.lat, m.lng], { animate: true });
    }

    // Pin arrastrable
    if (pin) {
      if (!pinRef.current) {
        pinRef.current = L.marker([pin.lat, pin.lng], {
          draggable: !!cbRef.current.onPinChange,
          icon: L.divIcon({ html: PIN_HTML, className: '', iconSize: [40, 52], iconAnchor: [20, 46] }),
          zIndexOffset: 2000,
        }).addTo(map);
        pinRef.current.on('dragend', () => {
          const ll = pinRef.current!.getLatLng();
          cbRef.current.onPinChange?.({ lat: ll.lat, lng: ll.lng });
        });
      } else {
        pinRef.current.setLatLng([pin.lat, pin.lng]);
      }
    } else if (pinRef.current) {
      pinRef.current.remove();
      pinRef.current = null;
    }

    if (encuadrar && !encuadradoRef.current) {
      const puntos: [number, number][] = marcadores.map((m) => [m.lat, m.lng]);
      for (const r of rutas) puntos.push(...r.puntos);
      if (pin) puntos.push([pin.lat, pin.lng]);
      if (puntos.length >= 2) {
        map.fitBounds(L.latLngBounds(puntos), { padding: [48, 48], maxZoom: 16 });
        encuadradoRef.current = true;
      }
    }
  }

  // Redibujar cuando cambian los datos
  useEffect(() => {
    dibujar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(marcadores), JSON.stringify(circulos), JSON.stringify(rutas), pin?.lat, pin?.lng, seguir]);

  // Recentrar cuando cambia el centro pedido (ej. buscó una dirección)
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    // Nunca aleja: acerca hasta el zoom pedido (ej. 16 al elegir una dirección)
    map.setView([centro.lat, centro.lng], Math.max(map.getZoom(), zoom), { animate: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centro.lat, centro.lng, zoom]);

  return <div ref={ref} className={`${className} isolate overflow-hidden rounded-2xl bg-surface-sunken`} />;
}
