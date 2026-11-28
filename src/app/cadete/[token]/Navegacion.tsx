'use client';

// Navegación dentro de la app del cadete, con voz. Mientras esta pantalla
// está abierta el GPS sigue mandando y el cliente ve la moto moverse en vivo
// (si el cadete se va a Google Maps, el navegador frena el GPS de la página).

import { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  Banknote,
  CheckCircle2,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  Loader2,
  MessageCircle,
  Phone,
  RotateCw,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatPesos, linkWhatsApp } from '@/lib/tienda/calculo';
import { progresoEnRuta, rutaNavegacion, textoDistancia, textoPaso, type Paso, type RutaNav } from '@/lib/tienda/navegacion';
import type { PedidoCadete } from './actions';

const Mapa = dynamic(() => import('@/components/tienda/Mapa'), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-white/5" />,
});

type Posicion = { lat: number; lng: number; rumbo: number | null };

const DESVIO_M = 45;          // más lejos de la ruta que esto = recalcular
const RECALCULO_MIN_MS = 12_000;
const LLEGADA_M = 60;

function IconoPaso({ p, className }: { p: Paso | null; className?: string }) {
  if (!p) return <ArrowUp className={className} />;
  if (p.tipo === 'arrive') return <Flag className={className} />;
  if (p.tipo.includes('roundabout') || p.tipo.includes('rotary')) return <RotateCw className={className} />;
  const m = p.modificador;
  if (m === 'uturn') return <Undo2 className={className} />;
  if (m === 'left' || m === 'sharp left') return <CornerUpLeft className={className} />;
  if (m === 'right' || m === 'sharp right') return <CornerUpRight className={className} />;
  if (m === 'slight left') return <ArrowUpLeft className={className} />;
  if (m === 'slight right') return <ArrowUpRight className={className} />;
  return <ArrowUp className={className} />;
}

function hablar(texto: string) {
  try {
    const s = window.speechSynthesis;
    if (!s) return;
    s.cancel();
    const u = new SpeechSynthesisUtterance(texto);
    const voces = s.getVoices();
    const v = voces.find((x) => x.lang === 'es-AR') || voces.find((x) => x.lang.startsWith('es-4') || x.lang === 'es-US') || voces.find((x) => x.lang.startsWith('es'));
    if (v) u.voice = v;
    u.lang = v?.lang || 'es-AR';
    u.rate = 1;
    s.speak(u);
  } catch {
    /* sin voz */
  }
}

export default function Navegacion({
  parada,
  quedan,
  posicion,
  gpsActivo,
  local,
  ocupado,
  onEntregar,
  onCerrar,
}: {
  parada: PedidoCadete;
  quedan: number;
  posicion: Posicion | null;
  gpsActivo: boolean;
  local: { lat: number; lng: number };
  ocupado: boolean;
  onEntregar: () => void;
  onCerrar: () => void;
}) {
  const destino = useMemo(() => (parada.lat != null && parada.lng != null ? { lat: parada.lat, lng: parada.lng } : null), [parada.lat, parada.lng]);
  const nombre = parada.cliente_nombre.split(' ')[0];
  const [ruta, setRuta] = useState<RutaNav | null>(null);
  const [cargando, setCargando] = useState(false);
  const [voz, setVoz] = useState(true);
  const [confirmar, setConfirmar] = useState(false);
  const ultimoCalculo = useRef(0);
  const indice = useRef(0);
  const dichos = useRef<Set<string>>(new Set());
  const paradaId = useRef<string | null>(null);

  useEffect(() => {
    try {
      setVoz(localStorage.getItem('rb-nav-voz') !== 'no');
    } catch {
      /* sin storage */
    }
  }, []);

  async function calcular(desde: { lat: number; lng: number }) {
    if (!destino) return;
    ultimoCalculo.current = Date.now();
    setCargando(true);
    const r = await rutaNavegacion(desde, destino);
    setCargando(false);
    if (r) {
      indice.current = 0;
      dichos.current = new Set();
      setRuta(r);
    }
  }

  // Ruta nueva al abrir o al cambiar de parada (después de entregar)
  useEffect(() => {
    if (paradaId.current === parada.id) return;
    const primera = paradaId.current == null;
    paradaId.current = parada.id;
    setConfirmar(false);
    setRuta(null);
    calcular(posicion ?? local).then(() => undefined);
    if (voz) hablar(primera ? `Vamos a lo de ${nombre}` : `Próxima parada: ${nombre}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parada.id]);

  // Progreso, desvíos y voz con cada posición nueva
  const estado = useMemo(() => {
    if (!ruta || !posicion) return null;
    const g = progresoEnRuta(ruta, posicion, indice.current);
    return g;
  }, [ruta, posicion]);

  const restante = ruta ? Math.max(0, ruta.metros - (estado?.recorrido ?? 0)) : null;
  const siguiente = ruta ? ruta.pasos.find((p) => p.acumulado > (estado?.recorrido ?? 0) + 8) ?? ruta.pasos[ruta.pasos.length - 1] : null;
  const despues = ruta && siguiente ? ruta.pasos[ruta.pasos.indexOf(siguiente) + 1] ?? null : null;
  const aSiguiente = siguiente && estado ? Math.max(0, siguiente.acumulado - estado.recorrido) : siguiente?.acumulado ?? null;
  const directo = destino && posicion ? Math.hypot((destino.lat - posicion.lat) * 110540, (destino.lng - posicion.lng) * 93000) : null;
  const llegando = (restante != null && restante < LLEGADA_M) || (directo != null && directo < LLEGADA_M);
  const minutosRestantes = ruta && restante != null ? Math.max(1, Math.round((restante / Math.max(1, ruta.metros)) * (ruta.segundos / 60))) : null;

  useEffect(() => {
    if (!ruta || !posicion || !estado) return;
    indice.current = estado.indice;
    if (estado.desvio > DESVIO_M && Date.now() - ultimoCalculo.current > RECALCULO_MIN_MS) {
      if (voz) hablar('Recalculando');
      calcular(posicion);
      return;
    }
    if (!voz || !siguiente || aSiguiente == null) return;
    const id = `${siguiente.acumulado}`;
    if (llegando) {
      if (!dichos.current.has('llegada')) {
        dichos.current.add('llegada');
        hablar(`Llegaste a lo de ${nombre}`);
      }
      return;
    }
    if (aSiguiente <= 45 && !dichos.current.has(id + ':ya')) {
      dichos.current.add(id + ':ya');
      dichos.current.add(id + ':200');
      hablar(textoPaso(siguiente, nombre));
    } else if (aSiguiente <= 220 && aSiguiente > 60 && !dichos.current.has(id + ':200')) {
      dichos.current.add(id + ':200');
      hablar(`${textoDistancia(aSiguiente)}, ${textoPaso(siguiente, nombre).toLowerCase()}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [estado?.recorrido, estado?.desvio]);

  const cobro = parada.pagado
    ? { texto: 'Ya pagado — no cobrar', clase: 'text-[#6fdc8c]' }
    : parada.medio_pago === 'efectivo'
      ? {
          texto: `Cobrar ${formatPesos(parada.total)}${parada.paga_con ? ` · vuelto ${formatPesos(parada.paga_con - parada.total)}` : ''}`,
          clase: 'text-white',
        }
      : { texto: 'Transferencia sin confirmar: pedí el comprobante', clase: 'text-[#f0a35e]' };
  const tel = parada.cliente_telefono.replace(/\D/g, '');
  const googleMaps = destino
    ? `https://www.google.com/maps/dir/?api=1&destination=${destino.lat},${destino.lng}&travelmode=driving`
    : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent((parada.direccion || '') + ', Rosario')}`;

  const marcadores = [
    ...(posicion ? [{ id: 'moto', lat: posicion.lat, lng: posicion.lng, tipo: 'moto' as const, rumbo: posicion.rumbo }] : []),
    ...(destino ? [{ id: 'destino', lat: destino.lat, lng: destino.lng, tipo: 'destino' as const, etiqueta: nombre }] : []),
  ];

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0d0b09] text-white">
      {/* Indicación */}
      <div className="px-3 pb-2 pt-[max(env(safe-area-inset-top),10px)]">
        <div className={`flex items-center gap-3 rounded-3xl p-4 ${llegando ? 'bg-[#2e9a68]' : 'bg-gradient-to-b from-[#e3c06a] to-[#b8903b] text-[#15120e]'}`}>
          <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-black/15">
            {cargando && !ruta ? <Loader2 className="h-9 w-9 animate-spin" /> : llegando ? <Flag className="h-9 w-9" /> : <IconoPaso p={siguiente} className="h-10 w-10" />}
          </span>
          <div className="min-w-0 flex-1">
            {llegando ? (
              <>
                <p className="text-sm font-bold uppercase tracking-wide">Llegaste</p>
                <p className="font-display text-2xl leading-tight">Lo de {nombre}</p>
              </>
            ) : ruta && siguiente ? (
              <>
                <p className="text-lg font-bold">{textoDistancia(aSiguiente ?? 0)}</p>
                <p className="text-xl font-bold leading-tight">{textoPaso(siguiente, nombre)}</p>
              </>
            ) : (
              <p className="text-lg font-bold">{destino ? 'Buscando el camino…' : 'Esta dirección no tiene ubicación: usá Google Maps'}</p>
            )}
          </div>
          <button
            onClick={() => {
              const n = !voz;
              setVoz(n);
              try {
                localStorage.setItem('rb-nav-voz', n ? 'si' : 'no');
              } catch {
                /* sin storage */
              }
              if (n) hablar('Voz activada');
              else window.speechSynthesis?.cancel();
            }}
            aria-label={voz ? 'Silenciar la voz' : 'Activar la voz'}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-black/15"
          >
            {voz ? <Volume2 className="h-5 w-5" /> : <VolumeX className="h-5 w-5" />}
          </button>
        </div>
        {despues && !llegando && (
          <p className="mt-1.5 flex items-center gap-1.5 px-2 text-sm text-white/60">
            Después: <IconoPaso p={despues} className="h-4 w-4" /> {textoPaso(despues, nombre)}
          </p>
        )}
      </div>

      {/* Mapa que sigue a la moto */}
      <div className="relative min-h-0 flex-1 px-3">
        <Mapa
          centro={posicion ?? destino ?? local}
          zoom={17}
          marcadores={marcadores}
          rutas={ruta ? [{ id: 'nav', puntos: ruta.geometria, color: '#d9b560' }] : []}
          seguir="moto"
          className="h-full w-full"
        />
        {!gpsActivo && (
          <p className="absolute inset-x-6 top-3 rounded-xl bg-[#2a1614]/95 px-3 py-2 text-center text-sm font-semibold text-[#ff8b84]">Buscando tu GPS…</p>
        )}
        <button
          onClick={onCerrar}
          aria-label="Cerrar navegación"
          className="absolute right-6 top-3 flex h-11 w-11 items-center justify-center rounded-full bg-black/70 text-white"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Destino y acciones */}
      <div className="space-y-3 px-3 pb-[max(env(safe-area-inset-bottom),12px)] pt-3">
        <div className="flex items-start justify-between gap-3 px-1">
          <div className="min-w-0">
            <p className="text-lg font-bold leading-tight">
              #{parada.numero} · {parada.cliente_nombre}
            </p>
            <p className="truncate text-sm text-white/60">{parada.direccion}</p>
            {parada.referencia && <p className="truncate text-sm text-white/45">{parada.referencia}</p>}
            <p className={`mt-1 flex items-center gap-1.5 text-sm font-semibold ${cobro.clase}`}>
              <Banknote className="h-4 w-4" /> {cobro.texto}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="font-display text-2xl text-[#e8c873]">{minutosRestantes != null ? `${minutosRestantes} min` : '—'}</p>
            <p className="text-xs text-white/45">
              {restante != null ? (restante < 1000 ? `${Math.round(restante / 10) * 10} m` : `${(restante / 1000).toFixed(1).replace('.', ',')} km`) : ''}
              {quedan > 0 ? ` · después ${quedan} más` : ''}
            </p>
          </div>
        </div>

        {confirmar ? (
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <button
              onClick={() => onEntregar()}
              disabled={ocupado}
              className="flex items-center justify-center gap-2 rounded-2xl bg-[#2e9a68] py-4 text-lg font-bold text-white active:scale-[0.98] disabled:opacity-60"
            >
              {ocupado ? <Loader2 className="h-5 w-5 animate-spin" /> : <CheckCircle2 className="h-6 w-6" />} Sí, lo entregué
            </button>
            <button onClick={() => setConfirmar(false)} className="rounded-2xl bg-white/10 px-5 text-base font-semibold">
              No
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-[auto_auto_1fr] gap-2">
            <a href={`tel:+${tel}`} aria-label="Llamar al cliente" className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10">
              <Phone className="h-6 w-6 text-[#d9b560]" />
            </a>
            <a
              href={linkWhatsApp(tel, `Hola ${nombre}, soy el cadete de Royalty con tu pedido #${parada.numero} 🛵`)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="WhatsApp al cliente"
              className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10"
            >
              <MessageCircle className="h-6 w-6 text-[#6fdc8c]" />
            </a>
            <button
              onClick={() => setConfirmar(true)}
              className={`flex items-center justify-center gap-2 rounded-2xl text-lg font-bold active:scale-[0.98] ${
                llegando ? 'animate-pulse bg-[#2e9a68] text-white' : 'bg-white text-[#15120e]'
              }`}
            >
              <CheckCircle2 className="h-6 w-6" /> Entregado
            </button>
          </div>
        )}
        <a href={googleMaps} target="_blank" rel="noopener noreferrer" className="block text-center text-xs text-white/40 underline">
          Abrir en Google Maps (mientras estés ahí, el cliente no te ve moverte)
        </a>
      </div>
    </div>
  );
}
