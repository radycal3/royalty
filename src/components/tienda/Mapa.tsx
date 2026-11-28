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
  tipo: 'local' | 'destino' | 'cadete';
  etiqueta?: string;
};

export type CirculoMapa = {
  id: string;
  lat: number;
  lng: number;
  radioKm: number;
  color: string;
  etiqueta?: string;
};

type Props = {
  centro: { lat: number; lng: number };
  zoom?: number;
  marcadores?: MarcadorMapa[];
  circulos?: CirculoMapa[];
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

const ICONOS: Record<MarcadorMapa['tipo'], string> = {
  local: `<div style="width:38px;height:38px;border-radius:999px;background:#15120e;border:2px solid #c9a14a;display:flex;align-items:center;justify-content:center;box-shadow:0 6px 16px rgba(0,0,0,.35)"><svg viewBox="0 0 40 40" width="22" height="22"><path d="M6 29.5 4 13.2a1 1 0 0 1 1.6-.92l7.03 5.4 6.5-10.04a1 1 0 0 1 1.68 0l6.5 10.04 7.03-5.4a1 1 0 0 1 1.6.92L34 29.5H6Z" fill="#d9b560"/><rect x="6" y="31.2" width="28" height="3.4" rx="1.4" fill="#d9b560"/></svg></div>`,
  destino: `<div style="width:34px;height:34px;border-radius:999px 999px 999px 0;transform:rotate(-45deg);background:#c2312b;border:3px solid #fff;box-shadow:0 6px 16px rgba(0,0,0,.35)"></div>`,
  cadete: `<div class="rb-cadete" style="width:42px;height:42px;border-radius:999px;background:#c9a14a;border:3px solid #fff;display:flex;align-items:center;justify-content:center;box-shadow:0 0 0 6px rgba(201,161,74,.25),0 6px 16px rgba(0,0,0,.35)"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#15120e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/></svg></div>`,
};

const PIN_HTML = `<div style="position:relative;width:40px;height:52px"><div style="position:absolute;left:4px;top:0;width:32px;height:32px;border-radius:999px 999px 999px 0;transform:rotate(-45deg);background:#c9a14a;border:3px solid #15120e;box-shadow:0 8px 18px rgba(0,0,0,.35)"></div><div style="position:absolute;left:15px;top:11px;width:10px;height:10px;border-radius:999px;background:#15120e"></div></div>`;

export default function Mapa({
  centro,
  zoom = 14,
  marcadores = [],
  circulos = [],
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
        weight: 2,
        fillColor: c.color,
        fillOpacity: 0.08,
      })
        .bindTooltip(c.etiqueta || '', { sticky: true })
        .addTo(capa);
    }

    // Marcadores: se reutilizan para animar el movimiento del cadete
    const vivos = new Set<string>();
    for (const m of marcadores) {
      vivos.add(m.id);
      const existente = marcRef.current.get(m.id);
      if (existente) {
        existente.setLatLng([m.lat, m.lng]);
      } else {
        const mk = L.marker([m.lat, m.lng], {
          icon: L.divIcon({ html: ICONOS[m.tipo], className: '', iconSize: [40, 40], iconAnchor: m.tipo === 'destino' ? [17, 34] : [20, 20] }),
          zIndexOffset: m.tipo === 'cadete' ? 1000 : 0,
        }).addTo(map);
        if (m.etiqueta) mk.bindTooltip(m.etiqueta, { direction: 'top', offset: [0, -18] });
        marcRef.current.set(m.id, mk);
      }
    }
    for (const [id, mk] of marcRef.current) {
      if (!vivos.has(id)) {
        mk.remove();
        marcRef.current.delete(id);
      }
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
  }, [JSON.stringify(marcadores), JSON.stringify(circulos), pin?.lat, pin?.lng]);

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
