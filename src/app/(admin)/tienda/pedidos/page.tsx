'use client';

import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Ban,
  BellRing,
  ChefHat,
  CheckCheck,
  PackageCheck,
  GripVertical,
  Bike,
  Check,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Map as MapIcon,
  Pencil,
  SquareCheck,
  Tag,
  Wallet,
  MapPin,
  MessageCircle,
  Plus,
  Printer,
  RefreshCw,
  Route,
  Share2,
  ShoppingBag,
  Store,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import Calendario from '@/components/ui/Calendario';
import { Badge, Button, Modal, PageHeader, SidePanel, Skeleton, useToast } from '@/components/ui';
import { formatPesos, linkWhatsApp } from '@/lib/tienda/calculo';
import { ESTADOS_LABEL, type EstadoPedido } from '@/lib/tienda/tipos';
import {
  asignarCadete,
  marcarUber,
  cambiarEstado,
  despacharViaje,
  duplicarPedido,
  guardarEtiquetas,
  guardarNotaInterna,
  deshacerEfectivoCadete,
  marcarConfirmado,
  marcarPagado,
  moverPedidos,
  recibirEfectivoCadete,
  obtenerTablero,
  pedidosPorNoche,
  reintentarVolcado,
  type CadeteActivo,
  type PedidoTablero,
  type Tablero,
} from './actions';
import { cobrarPedido, devolverCobro } from '../caja/actions';
import { ModalEditar } from './EditarPedido';
import { ModalExportar } from './ExportarPedidos';
import { BarraFiltros, FILTROS_VACIOS, filtrarPedidos, type Filtros } from './Filtros';
import { AutoImpresionConfig, leerAutoImpresion, prepararImpresion } from './AutoImpresion';
import { BotonImpresora, imprimirPedido } from './Impresora';
import { ModalArmarViaje, ModalAvisarClientes, estadoCadeteTexto, ordenarCadetes } from './ArmarViaje';
import { ModalLinkCadete, SelectCadete, UBER } from './SelectCadete';
import MapaViajes, { colorDe, useRutasViajes, type ViajeMapa } from './MapaViajes';
import { conectada as impresoraConectada } from '@/lib/impresion/impresora';
import { minutos } from '@/lib/tienda/rutas';
import { avisarSistema, useCampana, usePermisoAvisos, useTickerFondo } from './Campana';
import PanelEfectivoCadetes, { ConfirmacionCtx, efectivoDelViaje } from './EfectivoCadetes';


// ─── Helpers ─────────────────────────────────────────────────────────────

function sumarDias(fecha: string, dias: number) {
  const d = new Date(fecha + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function labelNoche(fecha: string) {
  const d = new Date(fecha + 'T12:00:00');
  return `${DIAS[d.getDay()]} ${d.getDate()} ${MESES[d.getMonth()]}`;
}

function hora(iso: string | null) {
  if (!iso) return '';
  return new Intl.DateTimeFormat('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false }).format(
    new Date(iso)
  );
}

function minutosDesde(iso: string, ahora: number) {
  return Math.max(0, Math.floor((ahora - new Date(iso).getTime()) / 60000));
}

const MOTIVOS = [
  'Cliente se arrepintió',
  'Cliente no responde',
  'Demora: no quiso esperar',
  'Sin stock',
  'Fuera de zona / dirección inválida',
  'No estaba en el domicilio',
  'No se recibió el pago',
  'Pedido duplicado',
  'Error al tomar el pedido',
  'Otro',
];

type Columna = { key: EstadoPedido; titulo: string; sub: string; tono: string; color: string; icon: typeof Check };
// Cada etapa con su color e ícono propios: se distingue de un vistazo
const COLUMNAS: Columna[] = [
  { key: 'nuevo', titulo: 'Nuevos', sub: 'Por aceptar', tono: 'bg-gold', color: '#c9a04a', icon: BellRing },
  { key: 'preparando', titulo: 'En preparación', sub: 'En la plancha', tono: 'bg-warning', color: '#e07a2e', icon: ChefHat },
  { key: 'listo', titulo: 'Listos', sub: 'Para despachar', tono: 'bg-positive', color: '#2e9a68', icon: PackageCheck },
  { key: 'en_camino', titulo: 'En camino', sub: 'Con el cadete', tono: 'bg-brand', color: '#3a76d1', icon: Bike },
  { key: 'entregado', titulo: 'Entregados', sub: 'Terminados', tono: 'bg-text-muted', color: '#8a8173', icon: CheckCheck },
  { key: 'cancelado', titulo: 'Cancelados', sub: 'Siempre con motivo', tono: 'bg-negative', color: '#c2413a', icon: Ban },
];

const ORDEN_ESTADOS: EstadoPedido[] = ['nuevo', 'preparando', 'listo', 'en_camino', 'entregado'];
// Volver una etapa atrás (las mismas que permite el servidor)
const ATRAS: Partial<Record<EstadoPedido, EstadoPedido[]>> = {
  preparando: ['nuevo'],
  listo: ['preparando'],
  en_camino: ['listo'],
  entregado: ['en_camino', 'listo'],
};

/** Pasos para llevar un pedido a otra columna arrastrándolo (null = no se puede). */
function pasosHasta(p: PedidoTablero, destino: EstadoPedido, esAdmin = false): EstadoPedido[] | null {
  if (destino === p.estado || p.estado === 'cancelado') return null;
  // Cancelar: se pide el motivo (un pedido ya entregado lo anula solo el admin)
  if (destino === 'cancelado') return p.estado === 'entregado' && !esAdmin ? null : ['cancelado'];
  if (destino === 'en_camino' && p.tipo_entrega !== 'delivery') return null;
  const i = ORDEN_ESTADOS.indexOf(p.estado);
  const j = ORDEN_ESTADOS.indexOf(destino);
  if (j < i) return ATRAS[p.estado]?.includes(destino) ? [destino] : null;
  // Hacia adelante: etapa por etapa (en camino solo si es el destino)
  return ORDEN_ESTADOS.slice(i + 1, j + 1).filter((e) => e !== 'en_camino' || destino === 'en_camino');
}

/** Demora por etapa (se marca en rojo en la tarjeta). null = va bien. */
function demoraDe(p: PedidoTablero, ahora: number, requiereConf: boolean): string | null {
  if (p.estado === 'nuevo') {
    // Si todavía espera el OK del cliente por WhatsApp no es demora del local
    const esperaOk = requiereConf && p.origen !== 'mostrador' && !p.confirmado_at;
    if (esperaOk) return null;
    const m = minutosDesde(p.confirmado_at || p.created_at, ahora);
    return m >= 5 ? `Sin aceptar hace ${m}′` : null;
  }
  if (p.estado === 'preparando') {
    const m = minutosDesde(p.aceptado_at || p.created_at, ahora);
    return m >= 25 ? `Demorado en cocina · ${m}′` : null;
  }
  if (p.estado === 'listo' && p.tipo_entrega === 'delivery') {
    const m = minutosDesde(p.listo_at || p.created_at, ahora);
    return m >= 12 ? `Esperando cadete hace ${m}′` : null;
  }
  if (p.estado === 'listo' && p.tipo_entrega === 'retiro') {
    const m = minutosDesde(p.listo_at || p.created_at, ahora);
    return m >= 20 ? `Listo hace ${m}′, no lo retiraron` : null;
  }
  return null;
}

function siguiente(p: PedidoTablero): { estado: EstadoPedido; label: string } | null {
  switch (p.estado) {
    case 'nuevo':
      return { estado: 'preparando', label: 'Aceptar' };
    case 'preparando':
      return { estado: 'listo', label: 'Listo' };
    case 'listo':
      return p.tipo_entrega === 'delivery' ? { estado: 'en_camino', label: 'Despachar' } : { estado: 'entregado', label: 'Entregado' };
    case 'en_camino':
      return { estado: 'entregado', label: 'Entregado' };
    default:
      return null;
  }
}

function mensajeEstado(p: PedidoTablero, origen: string) {
  const link = `${origen}/seguimiento/${p.codigo}`;
  const nombre = p.cliente_nombre.split(' ')[0];
  const textos: Partial<Record<EstadoPedido, string>> = {
    nuevo: `¡Hola ${nombre}! Recibimos tu pedido #${p.numero} 👑`,
    preparando: `¡Hola ${nombre}! Tu pedido #${p.numero} ya está en preparación 🍔`,
    listo:
      p.tipo_entrega === 'retiro'
        ? `¡Hola ${nombre}! Tu pedido #${p.numero} está listo para retirar 👑`
        : `¡Hola ${nombre}! Tu pedido #${p.numero} está listo y sale en unos minutos 🛵`,
    en_camino: `¡Hola ${nombre}! Tu pedido #${p.numero} va en camino${p.cadete_nombre ? ` con ${p.cadete_nombre}` : ''} 🛵 Seguilo en vivo acá:`,
    entregado: `¡Gracias ${nombre}! Esperamos que disfrutes tu pedido #${p.numero} 👑`,
  };
  return `${textos[p.estado] ?? `Pedido #${p.numero}`}\n${link}`;
}

// ─── Página ──────────────────────────────────────────────────────────────

export default function CentroPedidosPage() {
  const { show: showToast, Toast } = useToast();
  const [tablero, setTablero] = useState<Tablero | null>(null);
  const [fecha, setFecha] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ahora, setAhora] = useState(() => Date.now());
  const [abierto, setAbierto] = useState<string | null>(null);
  const [cancelando, setCancelando] = useState<PedidoTablero | null>(null);
  const [uberDe, setUberDe] = useState<PedidoTablero | null>(null);
  const [verMapa, setVerMapa] = useState(false);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [sonidoOn, setSonidoOn] = useState(true);
  const [sinVer, setSinVer] = useState<string[]>([]);
  const [filtros, setFiltros] = useState<Filtros>(FILTROS_VACIOS);
  const [seleccionando, setSeleccionando] = useState(false);
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  const [editando, setEditando] = useState<PedidoTablero | null>(null);
  const [exportando, setExportando] = useState(false);
  const [moviendo, setMoviendo] = useState(false);
  const [armando, setArmando] = useState(false);
  const [preArmar, setPreArmar] = useState<string[]>([]);
  const [avisar, setAvisar] = useState<string[]>([]);
  const [linkDe, setLinkDe] = useState<string | null>(null);
  const vistos = useRef<Set<string> | null>(null);
  const reqId = useRef(0);
  const { sonar, activar, bloqueado } = useCampana();
  const { permiso, pedir: pedirAvisos } = usePermisoAvisos();
  // Arrastrar pedidos entre columnas
  const [arrastrando, setArrastrando] = useState<PedidoTablero | null>(null);
  const [sobre, setSobre] = useState<EstadoPedido | null>(null);

  const cargar = useCallback(
    async (f: string | null) => {
      const id = ++reqId.current;
      try {
        const t = await obtenerTablero(f ?? undefined);
        if (id !== reqId.current) return;
        setTablero(t);
        setError(null);
        // Detectar pedidos nuevos (solo mirando la noche actual)
        if (t.fecha === t.hoy) {
          const nuevos = t.pedidos.filter((p) => p.estado === 'nuevo').map((p) => p.id);
          if (vistos.current === null) {
            // primera carga: lo que ya estaba no suena
            vistos.current = new Set(t.pedidos.map((p) => p.id));
          } else {
            const recien = nuevos.filter((x) => !vistos.current!.has(x));
            if (recien.length) {
              recien.forEach((x) => vistos.current!.add(x));
              const ps = t.pedidos.filter((p) => recien.includes(p.id));
              avisarSistema(
                ps.length === 1 ? `🔔 Pedido nuevo #${ps[0].numero}` : `🔔 ${ps.length} pedidos nuevos`,
                ps.map((p) => `${p.cliente_nombre} · ${formatPesos(p.total)} · ${p.tipo_entrega === 'retiro' ? 'Retira' : 'Delivery'}`).join('\n')
              );
              setSinVer((s) => Array.from(new Set([...s, ...recien])));
            }
          }
          // Si ya se aceptaron/cancelaron, dejan de alertar
          setSinVer((s) => s.filter((x) => nuevos.includes(x)));
        }
      } catch (e) {
        if (id !== reqId.current) return;
        setError(e instanceof Error ? e.message : 'Error al cargar los pedidos');
      }
    },
    []
  );

  // Carga inicial + revisión cada 4s, también con la pestaña en segundo plano
  // (ticker en un worker: Chrome no lo frena) para que la campana suene igual.
  useEffect(() => {
    cargar(fecha);
    const onVis = () => document.visibilityState === 'visible' && cargar(fecha);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [fecha, cargar]);
  useTickerFondo(() => cargar(fecha), 4000);

  // Reloj para los minutos transcurridos
  useEffect(() => {
    const iv = setInterval(() => setAhora(Date.now()), 20000);
    return () => clearInterval(iv);
  }, []);

  // Campana: suena una vez por cada pedido que entra. Si no estás mirando la
  // pestaña (oculta o en otra ventana), repite cada 7 s hasta que vuelvas.
  const prevSinVer = useRef(0);
  const repetir = useRef(false);
  useEffect(() => {
    const subio = sinVer.length > prevSinVer.current;
    prevSinVer.current = sinVer.length;
    if (!sinVer.length) repetir.current = false;
    if (!subio || !sonidoOn) return;
    sonar();
    if (document.hidden || !document.hasFocus()) repetir.current = true;
  }, [sinVer.length, sonidoOn, sonar]);
  useEffect(() => {
    const volvio = () => {
      if (!document.hidden && document.hasFocus()) repetir.current = false;
    };
    document.addEventListener('visibilitychange', volvio);
    window.addEventListener('focus', volvio);
    return () => {
      document.removeEventListener('visibilitychange', volvio);
      window.removeEventListener('focus', volvio);
    };
  }, []);
  useTickerFondo(() => {
    if (!repetir.current || !sonidoOn) return;
    if (!document.hidden && document.hasFocus()) {
      repetir.current = false;
      return;
    }
    sonar();
  }, 7000);

  // Título de la pestaña
  useEffect(() => {
    const base = 'Pedidos · Royalty';
    document.title = sinVer.length ? `(${sinVer.length}) Nuevo${sinVer.length > 1 ? 's' : ''} pedido${sinVer.length > 1 ? 's' : ''}` : base;
    return () => {
      document.title = base;
    };
  }, [sinVer.length]);

  const pedidos = tablero?.pedidos ?? [];
  // Pedidos de noches anteriores que quedaron sin cerrar: van aparte, no se mezclan con los de hoy
  const deOtraNoche = useMemo(
    () => (tablero ? pedidos.filter((p) => p.fecha_operativa !== tablero.fecha && p.estado !== 'entregado' && p.estado !== 'cancelado') : []),
    [pedidos, tablero]
  );
  const visibles = useMemo(
    () => filtrarPedidos(tablero ? pedidos.filter((p) => p.fecha_operativa === tablero.fecha) : pedidos, filtros),
    [pedidos, filtros, tablero]
  );
  const etiquetasUsadas = useMemo(() => Array.from(new Set(pedidos.flatMap((p) => p.etiquetas))).sort(), [pedidos]);
  const porEstado = useMemo(() => {
    const m = new Map<EstadoPedido, PedidoTablero[]>();
    for (const c of [...COLUMNAS.map((c) => c.key), 'cancelado' as EstadoPedido]) m.set(c, []);
    for (const p of visibles) m.get(p.estado)?.push(p);
    // Entregados: lo último arriba
    m.get('entregado')?.sort((a, b) => (b.entregado_at || '').localeCompare(a.entregado_at || ''));
    return m;
  }, [visibles]);
  const detalle = pedidos.find((p) => p.id === abierto) ?? null;

  // Viajes en curso: paradas de cada cadete en orden de entrega
  const viajes: ViajeMapa[] = useMemo(() => {
    if (!tablero) return [];
    const out: ViajeMapa[] = [];
    for (const c of tablero.cadetes) {
      const paradas = tablero.pedidos
        .filter((p) => p.estado === 'en_camino' && p.cadete_id === c.id)
        .sort((a, b) => (a.orden_ruta ?? 999) - (b.orden_ruta ?? 999) || (a.salio_at || '').localeCompare(b.salio_at || ''))
        .map((p) => ({ id: p.id, numero: p.numero, orden_ruta: p.orden_ruta, cliente_nombre: p.cliente_nombre, direccion: p.direccion, lat: p.lat, lng: p.lng }));
      const fresca = c.posicion && Date.now() - new Date(c.posicion.actualizado_at).getTime() < 10 * 60000;
      if (paradas.length || fresca) out.push({ cadete_id: c.id, nombre: c.nombre, posicion: c.posicion, paradas, estado: c.estado });
    }
    return out;
  }, [tablero]);
  const rutasViajes = useRutasViajes(viajes, tablero?.local ?? { lat: 0, lng: 0 });
  const candidatosViaje = useMemo(
    () => pedidos.filter((p) => p.tipo_entrega === 'delivery' && (p.estado === 'listo' || p.estado === 'preparando')),
    [pedidos]
  );
  const listosDelivery = candidatosViaje.filter((p) => p.estado === 'listo').length;
  const nombreTienda = tablero?.nombreTienda ?? 'Royalty Burgers';

  async function ejecutar(id: string, fn: () => Promise<{ ok: boolean; mensaje?: string }>, exito?: string): Promise<boolean> {
    setOcupado(id);
    try {
      const r = await fn();
      if (!r.ok) showToast(r.mensaje || 'No se pudo completar', 'error');
      else if (exito) showToast(exito);
      await cargar(fecha);
      return r.ok;
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Error', 'error');
      return false;
    } finally {
      setOcupado(null);
    }
  }

  /** Mueve la tarjeta en pantalla sin esperar al servidor (descarta recargas en vuelo). */
  function moverLocal(id: string, estado: EstadoPedido) {
    reqId.current++;
    setTablero((t) => (t ? { ...t, pedidos: t.pedidos.map((x) => (x.id === id ? { ...x, estado } : x)) } : t));
  }

  /**
   * Cambio de estado + impresión automática configurada en este dispositivo.
   * La tarjeta se mueve al instante; se guarda por detrás y si falla, vuelve.
   */
  async function moverConImpresion(p: PedidoTablero, estado: EstadoPedido, extra: { cadeteId?: string | null; motivo?: string } = {}) {
    const imp = estado === 'cancelado' ? null : prepararImpresion(estado, p, nombreTienda);
    moverLocal(p.id, estado);
    let ok = false;
    try {
      const r = await cambiarEstado(p.id, estado, extra);
      ok = r.ok;
      if (!r.ok) showToast(r.mensaje || 'No se pudo completar', 'error');
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Error', 'error');
    }
    if (ok) imp?.imprimir(p.id);
    else imp?.cancelar();
    void cargar(fecha);
    return ok;
  }

  function alternarSeleccion(id: string) {
    setSeleccion((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }

  async function moverSeleccion(estado: EstadoPedido) {
    setMoviendo(true);
    try {
      const r = await moverPedidos(Array.from(seleccion), estado);
      if (r.errores.length) {
        showToast(
          `${r.movidos} movido${r.movidos === 1 ? '' : 's'}. No se pudo: ${r.errores.map((e) => `${e.numero ? '#' + e.numero : ''} ${e.mensaje}`).join('; ')}`,
          'error'
        );
      } else {
        showToast(`${r.movidos} pedido${r.movidos === 1 ? '' : 's'} movido${r.movidos === 1 ? '' : 's'} a ${ESTADOS_LABEL[estado]}`);
      }
      setSeleccion(new Set());
      setSeleccionando(false);
      await cargar(fecha);
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Error', 'error');
    } finally {
      setMoviendo(false);
    }
  }

  function avanzar(p: PedidoTablero, cadeteId?: string) {
    const sig = siguiente(p);
    if (!sig) return;
    if (sig.estado === 'en_camino' && !(cadeteId || p.cadete_id) && !p.uber) {
      showToast('Elegí un cadete para despacharlo', 'error');
      return;
    }
    setSinVer((s) => s.filter((x) => x !== p.id));
    if (sig.estado === 'en_camino' && p.uber && !cadeteId) {
      moverConImpresion(p, 'en_camino', {});
      return;
    }
    if (sig.estado === 'en_camino') {
      despachar(cadeteId || p.cadete_id!, [p.id]);
      return;
    }
    moverConImpresion(p, sig.estado, { cadeteId: cadeteId || p.cadete_id });
  }

  const finArrastre = useCallback(() => {
    setArrastrando(null);
    setSobre(null);
  }, []);

  /** Soltar un pedido en otra columna: recorre las etapas intermedias. */
  async function soltarEn(p: PedidoTablero, destino: EstadoPedido) {
    const pasos = pasosHasta(p, destino, tablero?.esAdmin);
    if (!pasos) {
      showToast(
        destino === 'cancelado'
          ? 'Un pedido entregado lo cancela solo el admin'
          : destino === 'en_camino' && p.tipo_entrega !== 'delivery'
          ? 'Es para retirar: no sale con cadete'
          : `No se puede pasar de “${ESTADOS_LABEL[p.estado]}” a “${ESTADOS_LABEL[destino]}”`,
        'error'
      );
      return;
    }
    setSinVer((s) => s.filter((x) => x !== p.id));
    if (destino === 'cancelado') {
      setCancelando(p);
      return;
    }
    let actual = p;
    for (const e of pasos) {
      if (e === 'en_camino') {
        if (actual.uber) await moverConImpresion(actual, 'en_camino', {});
        else if (actual.cadete_id) await despachar(actual.cadete_id, [actual.id]);
        else {
          // Sin cadete: se abre "Armar viaje" con este pedido elegido
          setPreArmar([actual.id]);
          setArmando(true);
        }
        return;
      }
      const ok = await moverConImpresion(actual, e, { cadeteId: actual.cadete_id });
      if (!ok) return;
      actual = { ...actual, estado: e };
    }
  }

  /** Despacha uno o varios pedidos con un cadete (orden óptimo) y ofrece avisar. */
  async function despachar(cadeteId: string, ids: string[]): Promise<boolean> {
    const uno = ids.length === 1 ? pedidos.find((x) => x.id === ids[0]) : undefined;
    // Con un solo pedido se respeta la auto-impresión (también por navegador);
    // con varios, solo si hay térmica conectada (no abrir N ventanas).
    const imp = uno ? prepararImpresion('en_camino', uno, nombreTienda) : null;
    setOcupado(ids[0]);
    try {
      const r = await despacharViaje(cadeteId, ids);
      if (!r.ok) {
        imp?.cancelar();
        showToast(r.mensaje, 'error');
        return false;
      }
      if (uno) imp?.imprimir(uno.id);
      else {
        const formato = leerAutoImpresion().en_camino;
        if (formato && impresoraConectada()) {
          for (const id of r.orden) {
            const ped = pedidos.find((x) => x.id === id);
            if (ped && ids.includes(id)) await imprimirPedido(ped, formato, nombreTienda);
          }
        }
      }
      showToast(ids.length > 1 ? `Viaje despachado: ${ids.length} pedidos en orden de entrega` : 'Pedido despachado');
      await cargar(fecha);
      setAvisar(ids);
      return true;
    } catch (e) {
      imp?.cancelar();
      showToast(e instanceof Error ? e.message : 'Error', 'error');
      return false;
    } finally {
      setOcupado(null);
    }
  }

  async function imprimir(p: PedidoTablero, formato: 'comanda' | 'ticket') {
    const r = await imprimirPedido(p, formato, nombreTienda);
    if (r.via === 'directo') showToast(formato === 'ticket' ? 'Ticket impreso' : 'Comanda impresa');
    else if (r.error) showToast(`${r.error} Se abrió la impresión del navegador.`, 'error');
  }

  function verNuevos() {
    setSinVer([]);
    document.getElementById('col-nuevo')?.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
  }

  const r = tablero?.resumen;
  const esHoy = !!tablero && tablero.fecha === tablero.hoy;

  return (
    <ConfirmacionCtx.Provider value={tablero?.requiereConfirmacion ?? true}>
    <div className="space-y-5 pb-10">
      <Toast />
      <PageHeader
        eyebrow="Tienda online"
        title="Centro de pedidos"
        description="Los pedidos de la tienda llegan solos, con sonido. Aceptá, despachá con un cadete y avisale al cliente por WhatsApp."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-2xl border border-border bg-surface p-1 shadow-[var(--shadow-card)]">
              <button
                onClick={() => tablero && setFecha(sumarDias(tablero.fecha, -1))}
                aria-label="Noche anterior"
                className="rounded-xl p-2 text-text-secondary hover:bg-surface-alt hover:text-text-primary"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              {tablero ? (
                <Calendario
                  modo="dia"
                  desde={tablero.fecha}
                  hasta={tablero.fecha}
                  max={tablero.hoy}
                  contar={pedidosPorNoche}
                  onElegir={(f) => setFecha(f === tablero.hoy ? null : f)}
                  className="flex min-w-[150px] items-center justify-center gap-2 rounded-xl px-2 py-1 hover:bg-surface-alt"
                >
                  <CalendarDays className="h-4 w-4 text-gold-dark" />
                  <span className="text-left">
                    <span className="block text-xs text-text-secondary">{esHoy ? 'Esta noche' : 'Noche'}</span>
                    <span className="block text-sm font-semibold capitalize text-text-primary">{labelNoche(tablero.fecha)}</span>
                  </span>
                </Calendario>
              ) : (
                <span className="min-w-[150px] text-center text-sm">—</span>
              )}
              <button
                onClick={() => tablero && setFecha(sumarDias(tablero.fecha, 1))}
                disabled={esHoy}
                aria-label="Noche siguiente"
                className="rounded-xl p-2 text-text-secondary hover:bg-surface-alt hover:text-text-primary disabled:opacity-30"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              {!esHoy && tablero && (
                <button onClick={() => setFecha(null)} className="rounded-xl px-3 py-2 text-xs font-semibold text-brand hover:bg-gold-bg">
                  Hoy
                </button>
              )}
            </div>
            <button
              onClick={() => (bloqueado ? activar() : setSonidoOn((s) => !s))}
              aria-label={sonidoOn ? 'Silenciar' : 'Activar sonido'}
              className={`flex items-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors ${
                bloqueado
                  ? 'animate-pulse border-gold bg-gold-bg text-gold-dark'
                  : sonidoOn
                    ? 'border-border bg-surface text-text-secondary hover:text-text-primary'
                    : 'border-negative/30 bg-negative-bg text-negative'
              }`}
            >
              {sonidoOn && !bloqueado ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />}
              {bloqueado ? 'Activar sonido' : sonidoOn ? 'Sonido' : 'Silenciado'}
            </button>
            {permiso !== 'granted' && permiso !== 'no-soportado' && (
              <button
                onClick={async () => {
                  await activar();
                  await pedirAvisos();
                }}
                title="Muestra un aviso del sistema y suena aunque Chrome esté minimizado o en otra ventana"
                className={`flex items-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold ${
                  permiso === 'denied' ? 'border-negative/30 bg-negative-bg text-negative' : 'animate-pulse border-gold bg-gold-bg text-gold-dark'
                }`}
              >
                <BellRing className="h-4 w-4" />
                {permiso === 'denied' ? 'Avisos bloqueados en Chrome' : 'Activar avisos en segundo plano'}
              </button>
            )}
            <button
              onClick={async () => {
                await activar();
                sonar();
              }}
              className="rounded-xl border border-border bg-surface px-3 py-2.5 text-xs font-semibold text-text-secondary hover:text-text-primary"
            >
              Probar campana
            </button>
            <AutoImpresionConfig />
            <BotonImpresora />
            <Button
              variant="secondary"
              onClick={() => {
                setPreArmar([]);
                setArmando(true);
              }}
              disabled={!tablero || candidatosViaje.length === 0}
            >
              <Route className="h-4 w-4" /> Armar viaje{listosDelivery ? ` (${listosDelivery})` : ''}
            </Button>
            <Button variant="secondary" onClick={() => setVerMapa((v) => !v)}>
              <MapIcon className="h-4 w-4" /> {verMapa ? 'Ocultar mapa' : 'Mapa en vivo'}
            </Button>
            <Button variant="secondary" onClick={() => setExportando(true)} disabled={!tablero}>
              <Download className="h-4 w-4" /> Excel
            </Button>
            <Link href="/tienda/caja">
              <Button variant="secondary">
                <Wallet className="h-4 w-4" /> Caja
              </Button>
            </Link>
            <a href="/pedir?mostrador=1" target="_blank" rel="noopener noreferrer">
              <Button variant="gold">
                <Plus className="h-4 w-4" /> Cargar pedido de WhatsApp
              </Button>
            </a>
          </div>
        }
      />

      {error && <div className="rounded-2xl border border-negative/20 bg-negative-bg px-4 py-3 text-sm text-negative">{error}</div>}

      {/* Alerta de pedidos nuevos */}
      {sinVer.length > 0 && (
        <button
          onClick={verNuevos}
          className="animate-fade-up flex w-full items-center gap-3 rounded-2xl bg-ink px-5 py-4 text-left text-white shadow-[var(--shadow-pop)] ring-1 ring-gold/40"
        >
          <span className="flex h-10 w-10 shrink-0 animate-pulse items-center justify-center rounded-full bg-gold text-ink">
            <BellRing className="h-5 w-5" />
          </span>
          <span className="flex-1">
            <span className="block font-display text-xl">
              {sinVer.length === 1 ? '¡Entró un pedido nuevo!' : `¡Entraron ${sinVer.length} pedidos nuevos!`}
            </span>
            <span className="text-sm text-white/60">Tocá para verlos</span>
          </span>
          <span className="rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-ink">Ver</span>
        </button>
      )}

      {/* Resumen */}
      {!tablero ? (
        <Skeleton className="h-20 rounded-2xl" />
      ) : (
        r && (
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-border bg-border sm:grid-cols-3 lg:grid-cols-6">
            {[
              { l: 'Pedidos', v: String(r.pedidos), h: `${r.delivery} delivery · ${r.retiro} retiro` },
              { l: 'Ventas', v: formatPesos(r.ventas), h: r.cancelados ? `${r.cancelados} cancelado${r.cancelados > 1 ? 's' : ''}` : 'sin cancelados' },
              { l: 'Ticket promedio', v: formatPesos(r.ticket), h: 'por pedido' },
              {
                l: 'Efectivo',
                v: formatPesos(r.efectivo),
                h:
                  r.propinas || r.cambio
                    ? `+ ${formatPesos(r.propinas)} propinas · ${formatPesos(r.cambio)} cambio`
                    : 'a cobrar / cobrado',
              },
              { l: 'Transf. / MP', v: formatPesos(r.digital), h: 'pagos digitales' },
              {
                l: 'Sin confirmar pago',
                v: String(r.pendientesCobro),
                h: r.pendientesCobro ? formatPesos(r.montoPendiente) : 'todo al día',
                alerta: r.pendientesCobro > 0,
              },
            ].map((s) => (
              <div key={s.l} className="bg-surface px-4 py-3">
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-text-muted">{s.l}</p>
                <p className={`mt-0.5 text-lg font-semibold tabular-nums ${s.alerta ? 'text-warning' : 'text-text-primary'}`}>{s.v}</p>
                <p className="text-[11px] text-text-muted">{s.h}</p>
              </div>
            ))}
          </div>
        )
      )}

      {/* Mapa en vivo */}
      {verMapa && tablero && (
        <div className="animate-fade-up rounded-2xl border border-border bg-surface p-3">
          <MapaViajes
            local={tablero.local}
            viajes={viajes}
            rutas={rutasViajes}
            ahora={ahora}
            pendientes={pedidos
              .filter((p) => p.tipo_entrega === 'delivery' && p.estado === 'listo' && p.lat != null && p.lng != null)
              .map((p) => ({ id: p.id, lat: p.lat!, lng: p.lng!, etiqueta: `#${p.numero} ${p.cliente_nombre} · esperando cadete` }))}
          />
          <div className="mt-1 flex justify-end px-1">
            <Link href="/tienda/cadetes" className="text-xs font-semibold text-brand hover:underline">
              Links de cadetes y rendición
            </Link>
          </div>
        </div>
      )}

      {/* Efectivo que traen los cadetes al volver */}
      {tablero && (
        <PanelEfectivoCadetes
          pedidos={tablero.pedidos}
          cadetes={tablero.cadetes}
          ahora={ahora}
          noche={tablero.fecha}
          ocupado={ocupado === 'efectivo'}
          onRecibir={(cadeteId, ids, monto, propina) =>
            void ejecutar('efectivo', () => recibirEfectivoCadete(cadeteId, ids, monto, propina), `Recibiste ${formatPesos(monto)} ✓`)
          }
          onDeshacer={(ids) => void ejecutar('efectivo', () => deshacerEfectivoCadete(ids), 'Recepción deshecha')}
        />
      )}

      {/* Viajes de cada cadete en la noche (para responder rápido o reportar) */}
      {tablero && <ViajesDeLaNoche pedidos={tablero.pedidos} noche={tablero.fecha} />}

      {/* Búsqueda, filtros y selección */}
      {tablero && (
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
          <div className="flex-1">
            <BarraFiltros
              filtros={filtros}
              onChange={setFiltros}
              cadetes={tablero.cadetes}
              etiquetas={etiquetasUsadas}
              visibles={visibles.length}
              total={pedidos.length}
            />
          </div>
          <Button
            variant={seleccionando ? 'primary' : 'secondary'}
            onClick={() => {
              setSeleccionando((v) => !v);
              setSeleccion(new Set());
            }}
          >
            <SquareCheck className="h-4 w-4" /> {seleccionando ? 'Listo' : 'Seleccionar'}
          </Button>
        </div>
      )}

      {/* Quedaron abiertos de noches anteriores */}
      {deOtraNoche.length > 0 && (
        <section className="rounded-2xl border border-negative/40 bg-negative-bg/50 p-3">
          <p className="text-sm font-semibold text-negative">
            {deOtraNoche.length === 1 ? 'Quedó 1 pedido sin cerrar' : `Quedaron ${deOtraNoche.length} pedidos sin cerrar`} de una noche anterior. Cerralos así no se
            mezclan con los de hoy (cuentan para su noche, también los viajes del cadete).
          </p>
          <ul className="mt-2 space-y-1.5">
            {deOtraNoche.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-surface px-3 py-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="font-semibold text-text-primary">#{p.numero}</span> {p.cliente_nombre} · {ESTADOS_LABEL[p.estado]}
                  {p.cadete_nombre ? ` · ${p.cadete_nombre}` : ''}
                  <span className="text-text-muted"> · noche del {p.fecha_operativa.slice(8, 10)}/{p.fecha_operativa.slice(5, 7)}</span>
                </span>
                <Button size="sm" variant="secondary" onClick={() => setAbierto(p.id)}>
                  Ver
                </Button>
                {p.estado === 'en_camino' || p.estado === 'listo' ? (
                  <Button size="sm" variant="gold" loading={ocupado === p.id} onClick={() => moverConImpresion(p, 'entregado')}>
                    Entregado
                  </Button>
                ) : null}
                <Button size="sm" variant="secondary" onClick={() => setCancelando(p)}>
                  Cancelar
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* Kanban */}
      {!tablero ? (
        <div className="grid gap-3 lg:grid-cols-6">
          {COLUMNAS.map((c) => (
            <Skeleton key={c.key} className="h-96 rounded-2xl" />
          ))}
        </div>
      ) : (
        <>
        {/* Atajos a cada columna (en celular se deslizan de a una; en la compu, para llegar a Cancelados sin buscar la barra) */}
        <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
          {COLUMNAS.map((c) => {
            const n = porEstado.get(c.key)?.length ?? 0;
            return (
              <button
                key={c.key}
                onClick={() => document.getElementById(`col-${c.key}`)?.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' })}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border bg-surface px-3 py-1.5 text-xs font-semibold text-text-secondary transition-colors hover:border-border-strong hover:text-text-primary ${c.key === 'cancelado' && n ? 'border-negative/40' : 'border-border'}`}
              >
                <span className="h-2 w-2 rounded-full" style={{ background: c.color }} />
                {c.titulo}
                <span className={`tabular-nums ${n ? 'text-text-primary' : 'text-text-muted'}`}>{n}</span>
              </button>
            );
          })}
        </div>
        <div className="-mx-4 snap-x snap-mandatory overflow-x-auto scroll-px-4 px-4 pb-2 sm:mx-0 sm:px-0 lg:snap-none">
          <div className="flex gap-3 lg:grid lg:min-w-[1180px] lg:grid-cols-[repeat(5,minmax(0,1fr))_minmax(0,0.8fr)] 2xl:min-w-0">
            {COLUMNAS.map((c) => {
              const lista = porEstado.get(c.key) || [];
              const Icono = c.icon;
              const valido = !!arrastrando && !!pasosHasta(arrastrando, c.key, tablero?.esAdmin);
              const encima = valido && sobre === c.key;
              const total = lista.reduce((a, p) => a + p.total, 0);
              return (
                <section
                  key={c.key}
                  id={`col-${c.key}`}
                  onDragOver={(e) => {
                    if (!valido) return;
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (sobre !== c.key) setSobre(c.key);
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) setSobre((x) => (x === c.key ? null : x));
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const p = arrastrando;
                    setArrastrando(null);
                    setSobre(null);
                    if (p && valido) soltarEn(p, c.key);
                  }}
                  style={{
                    ['--c' as string]: c.color,
                    background: `linear-gradient(180deg, color-mix(in srgb, ${c.color} ${encima ? 16 : 7}%, transparent) 0%, color-mix(in srgb, ${c.color} 2%, transparent) 220px)`,
                  }}
                  className={`relative flex min-h-[460px] w-[86vw] shrink-0 snap-start flex-col overflow-hidden rounded-2xl border transition-all duration-200 sm:w-[340px] lg:w-auto ${
                    encima
                      ? 'scale-[1.01] border-[var(--c)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--c)_30%,transparent),0_20px_40px_-20px_var(--c)]'
                      : arrastrando && !valido
                        ? 'border-border opacity-45'
                        : 'border-border'
                  }`}
                >
                  <div className="h-1 w-full" style={{ background: `linear-gradient(90deg, ${c.color}, color-mix(in srgb, ${c.color} 40%, transparent))` }} />
                  <header className="flex items-center gap-3 px-3.5 pb-3 pt-3">
                    <span
                      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white shadow-sm"
                      style={{ background: `linear-gradient(160deg, color-mix(in srgb, ${c.color} 80%, white), ${c.color})` }}
                    >
                      <Icono className="h-[18px] w-[18px]" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-semibold leading-tight text-text-primary">{c.titulo}</span>
                      <span className="block text-[11px] text-text-muted">
                        {c.sub}
                        {lista.length > 0 && c.key !== 'entregado' ? ` · ${formatPesos(total)}` : ''}
                      </span>
                    </span>
                    <span
                      className={`flex h-8 min-w-8 items-center justify-center rounded-full px-2 font-display text-lg tabular-nums ${
                        lista.length ? 'text-white' : 'bg-surface text-text-muted ring-1 ring-border'
                      } ${c.key === 'nuevo' && lista.length && sinVer.length ? 'animate-pulse' : ''}`}
                      style={lista.length ? { background: c.color } : undefined}
                    >
                      {lista.length}
                    </span>
                  </header>
                  {encima && (
                    <div className="pointer-events-none absolute inset-x-3 top-[68px] z-10 rounded-xl border-2 border-dashed border-[var(--c)] bg-surface/90 py-3 text-center text-xs font-semibold text-[var(--c)] backdrop-blur">
                      {c.key === 'cancelado' ? 'Soltá acá → te pide el motivo' : `Soltá acá → ${c.titulo}`}
                    </div>
                  )}
                  <div className="flex-1 space-y-2.5 p-2.5">
                    {lista.length === 0 ? (
                      <p className="px-2 py-8 text-center text-xs text-text-muted">
                        {c.key === 'nuevo' && esHoy ? 'Esperando pedidos…' : c.key === 'cancelado' ? 'Ningún cancelado 🙌' : 'Nada por acá'}
                      </p>
                    ) : c.key === 'en_camino' ? (
                      <ColumnaEnCamino
                        lista={lista}
                        viajes={viajes}
                        rutas={rutasViajes}
                        render={(p, extra) => (
                          <Arrastrable key={p.id} p={p} activo={!seleccionando} onInicio={setArrastrando} onFin={finArrastre} arrastrado={arrastrando?.id === p.id}>
                          <TarjetaPedido
                            p={p}
                            ahora={ahora}
                            cadetes={tablero.cadetes}
                            destacado={false}
                            ocupado={ocupado === p.id}
                            seleccionable={seleccionando}
                            seleccionado={seleccion.has(p.id)}
                            onSeleccionar={() => alternarSeleccion(p.id)}
                            onAbrir={() => (seleccionando ? alternarSeleccion(p.id) : setAbierto(p.id))}
                            onAvanzar={(cad) => avanzar(p, cad)}
                            parada={extra.parada}
                            etaMin={extra.etaMin}
                            onCompartir={() => setAvisar([p.id])}
                          />
                          </Arrastrable>
                        )}
                      />
                    ) : (
                      lista.map((p) => (
                        <Arrastrable key={p.id} p={p} activo={!seleccionando} onInicio={setArrastrando} onFin={finArrastre} arrastrado={arrastrando?.id === p.id}>
                        <TarjetaPedido
                          p={p}
                          ahora={ahora}
                          cadetes={tablero.cadetes}
                          destacado={sinVer.includes(p.id)}
                          ocupado={ocupado === p.id}
                          seleccionable={seleccionando}
                          seleccionado={seleccion.has(p.id)}
                          onSeleccionar={() => alternarSeleccion(p.id)}
                          onAbrir={() => {
                            if (seleccionando) {
                              alternarSeleccion(p.id);
                              return;
                            }
                            setAbierto(p.id);
                            setSinVer((s) => s.filter((x) => x !== p.id));
                          }}
                          onAvanzar={(cad) => avanzar(p, cad)}
                        />
                        </Arrastrable>
                      ))
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </div>
        </>
      )}

      <DetallePedido
        p={detalle}
        cadetes={tablero?.cadetes ?? []}
        esAdmin={!!tablero?.esAdmin}
        ocupado={!!detalle && ocupado === detalle.id}
        onClose={() => setAbierto(null)}
        onAvanzar={(cad) => detalle && avanzar(detalle, cad)}
        onEstado={(estado) => detalle && moverConImpresion(detalle, estado)}
        onCadete={async (cad) => {
          if (!detalle) return;
          const ok = await ejecutar(detalle.id, () => asignarCadete(detalle.id, cad), cad ? 'Cadete asignado' : 'Cadete quitado');
          if (ok && cad) setLinkDe(cad);
        }}
        onUber={() => detalle && setUberDe(detalle)}
        onPagado={(v) => detalle && ejecutar(detalle.id, () => marcarPagado(detalle.id, v), v ? 'Marcado como pagado' : 'Marcado como no pagado')}
        onNota={(t) => detalle && ejecutar(detalle.id, () => guardarNotaInterna(detalle.id, t), 'Nota guardada')}
        onReintentar={() => detalle && ejecutar(detalle.id, () => reintentarVolcado(detalle.id), 'Pedido pasado al sistema')}
        onCancelar={() => detalle && setCancelando(detalle)}
        onEditar={() => detalle && setEditando(detalle)}
        onDuplicar={() =>
          detalle &&
          ejecutar(detalle.id, async () => {
            const r = await duplicarPedido(detalle.id);
            if (r.ok) showToast(`Copia creada: pedido #${r.numero}`);
            return r;
          })
        }
        onCobrar={(medio) => detalle && ejecutar(detalle.id, () => cobrarPedido(detalle.id, medio), 'Cobro registrado en caja')}
        onDevolver={() => detalle && ejecutar(detalle.id, () => devolverCobro(detalle.id), 'Devolución registrada en caja')}
        onEtiquetas={(lista) => detalle && ejecutar(detalle.id, () => guardarEtiquetas(detalle.id, lista))}
        onConfirmar={() => detalle && ejecutar(detalle.id, () => marcarConfirmado(detalle.id), 'Pedido confirmado')}
        onImprimir={(formato) => detalle && imprimir(detalle, formato)}
        onCompartir={() => detalle && setAvisar([detalle.id])}
        totalParadas={detalle?.cadete_id ? viajes.find((v) => v.cadete_id === detalle.cadete_id)?.paradas.length ?? 0 : 0}
        etaMin={
          detalle?.cadete_id && rutasViajes[detalle.cadete_id]?.etaParadas[detalle.id] != null
            ? minutos(rutasViajes[detalle.cadete_id].etaParadas[detalle.id])
            : null
        }
      />

      <ModalArmarViaje
        abierto={armando}
        candidatos={candidatosViaje}
        preseleccion={preArmar}
        cadetes={tablero?.cadetes ?? []}
        local={tablero?.local ?? { lat: 0, lng: 0 }}
        onClose={() => setArmando(false)}
        onDespachar={async (cad, ids) => {
          const ok = await despachar(cad, ids);
          if (ok) {
            setSeleccion(new Set());
            setSeleccionando(false);
          }
          return ok;
        }}
      />

      <ModalAvisarClientes pedidos={pedidos.filter((p) => avisar.includes(p.id))} onClose={() => setAvisar([])} />
      <ModalLinkCadete cadeteId={linkDe} onClose={() => setLinkDe(null)} />

      <ModalEditar
        p={editando}
        onClose={() => setEditando(null)}
        onGuardado={async (msg) => {
          setEditando(null);
          showToast(msg);
          await cargar(fecha);
        }}
      />

      <ModalExportar abierto={exportando} noche={tablero?.fecha ?? ''} onClose={() => setExportando(false)} onError={(m) => showToast(m, 'error')} />

      {/* Barra de acciones en lote */}
      {seleccionando && seleccion.size > 0 && (
        <div className="animate-fade-up fixed inset-x-0 bottom-4 z-40 mx-auto flex w-[min(96vw,760px)] flex-wrap items-center gap-2 rounded-2xl bg-ink px-4 py-3 text-white shadow-[var(--shadow-pop)] ring-1 ring-gold/30 print:hidden">
          <span className="mr-1 text-sm font-semibold">
            {seleccion.size} seleccionado{seleccion.size === 1 ? '' : 's'} · Mover a:
          </span>
          {(['preparando', 'listo', 'en_camino', 'entregado'] as EstadoPedido[]).map((e) => (
            <button
              key={e}
              disabled={moviendo}
              onClick={() => moverSeleccion(e)}
              className="rounded-xl bg-white/10 px-3 py-1.5 text-xs font-semibold hover:bg-gold hover:text-ink disabled:opacity-40"
            >
              {ESTADOS_LABEL[e]}
            </button>
          ))}
          {candidatosViaje.some((p) => seleccion.has(p.id)) && (
            <button
              onClick={() => {
                setPreArmar(candidatosViaje.filter((p) => seleccion.has(p.id)).map((p) => p.id));
                setArmando(true);
              }}
              className="inline-flex items-center gap-1 rounded-xl bg-gold px-3 py-1.5 text-xs font-semibold text-ink hover:brightness-105"
            >
              <Route className="h-3.5 w-3.5" /> Armar viaje
            </button>
          )}
          <button onClick={() => setSeleccion(new Set())} className="ml-auto text-xs text-white/60 hover:text-white">
            Limpiar
          </button>
        </div>
      )}

      <ModalUber
        p={uberDe}
        onClose={() => setUberDe(null)}
        onConfirmar={async (costo) => {
          const p = uberDe;
          if (!p) return;
          setUberDe(null);
          await ejecutar(p.id, () => marcarUber(p.id, costo), p.estado === 'entregado' ? `Pedido #${p.numero}: figura en Uber` : `Pedido #${p.numero} en Uber`);
        }}
      />

      <ModalCancelar
        p={cancelando}
        onClose={() => setCancelando(null)}
        onConfirmar={async (motivo, devolver, cuentaViaje) => {
          const p = cancelando;
          if (!p) return;
          setCancelando(null);
          const ok = await ejecutar(
            p.id,
            () => cambiarEstado(p.id, 'cancelado', { motivo, cuentaViaje }),
            cuentaViaje ? `Pedido #${p.numero} cancelado · viaje contado a ${p.cadete_nombre}` : `Pedido #${p.numero} cancelado`
          );
          if (ok && devolver) await ejecutar(p.id, () => devolverCobro(p.id), 'Devolución registrada en caja');
        }}
      />
    </div>
    </ConfirmacionCtx.Provider>
  );
}

// ─── Viajes de la noche ──────────────────────────────────────────────────
function ViajesDeLaNoche({ pedidos, noche }: { pedidos: PedidoTablero[]; noche: string }) {
  const filas = useMemo(() => {
    const m = new Map<string, { nombre: string; viajes: number; entregas: number; enRuta: number }>();
    for (const p of pedidos) {
      if (!p.cadete_id || p.tipo_entrega !== 'delivery' || p.fecha_operativa !== noche) continue;
      const f = m.get(p.cadete_id) ?? { nombre: (p.cadete_nombre ?? 'Cadete').replace(/^Prueba\s*·\s*/, ''), viajes: 0, entregas: 0, enRuta: 0 };
      if (p.estado === 'entregado') {
        f.viajes += p.viajes || 0;
        f.entregas++;
      } else if (p.estado === 'en_camino') f.enRuta++;
      m.set(p.cadete_id, f);
    }
    return [...m.values()].filter((f) => f.entregas || f.enRuta).sort((a, b) => b.viajes - a.viajes || a.nombre.localeCompare(b.nombre));
  }, [pedidos, noche]);
  if (!filas.length) return null;
  const total = filas.reduce((a, f) => a + f.viajes, 0);
  return (
    <section className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-surface px-4 py-3">
      <p className="mr-1 flex items-center gap-1.5 text-sm font-semibold text-text-primary">
        <Bike className="h-4 w-4 text-gold-dark" /> Viajes de la noche
        <span className="font-normal text-text-muted">· {total} en total</span>
      </p>
      {filas.map((f) => (
        <span
          key={f.nombre}
          title={`${f.entregas} entrega${f.entregas === 1 ? '' : 's'}${f.enRuta ? ` · ${f.enRuta} en camino` : ''}`}
          className="inline-flex items-center gap-1.5 rounded-full bg-surface-alt px-3 py-1 text-xs text-text-secondary"
        >
          <span className="font-semibold text-text-primary">{f.nombre}</span>
          <span className="font-display text-sm tabular-nums text-gold-dark">{f.viajes}</span>
          <span className="text-text-muted">
            viaje{f.viajes === 1 ? '' : 's'} · {f.entregas} entr.{f.enRuta ? ` · ${f.enRuta} en camino` : ''}
          </span>
        </span>
      ))}
    </section>
  );
}

// ─── Tarjeta ─────────────────────────────────────────────────────────────

// ─── Tarjeta arrastrable (escritorio): se suelta en otra columna ─────────
function Arrastrable({
  p,
  activo,
  arrastrado,
  onInicio,
  onFin,
  children,
}: {
  p: PedidoTablero;
  activo: boolean;
  arrastrado: boolean;
  onInicio: (p: PedidoTablero) => void;
  onFin: () => void;
  children: React.ReactNode;
}) {
  const puede = activo && p.estado !== 'cancelado';
  return (
    <div
      draggable={puede}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', p.id);
        onInicio(p);
      }}
      onDragEnd={onFin}
      className={`group/arr relative transition-all duration-200 ${puede ? 'cursor-grab active:cursor-grabbing' : ''} ${
        arrastrado ? 'rotate-[1.5deg] scale-[0.97] opacity-40' : ''
      }`}
    >
      {puede && (
        <GripVertical
          aria-hidden
          className="pointer-events-none absolute -left-0.5 top-1/2 z-10 h-4 w-4 -translate-y-1/2 text-text-muted opacity-0 transition-opacity group-hover/arr:opacity-60"
        />
      )}
      {children}
    </div>
  );
}

function BadgePago({ p }: { p: PedidoTablero }) {
  if (p.pagado) return <Badge color="green">Pagado</Badge>;
  if (p.medio_pago === 'efectivo') return <Badge color="gray">Efectivo{p.paga_con ? ` · paga con ${formatPesos(p.paga_con)}` : ''}</Badge>;
  if (p.medio_pago === 'transferencia') return <Badge color="yellow">Transferencia pendiente</Badge>;
  return <Badge color="yellow">MercadoPago pendiente</Badge>;
}

function TarjetaPedido({
  p,
  ahora,
  cadetes,
  destacado,
  ocupado,
  seleccionable,
  seleccionado,
  onSeleccionar,
  onAbrir,
  onAvanzar,
  parada,
  etaMin,
  onCompartir,
}: {
  p: PedidoTablero;
  ahora: number;
  cadetes: CadeteActivo[];
  destacado: boolean;
  ocupado: boolean;
  seleccionable: boolean;
  seleccionado: boolean;
  onSeleccionar: () => void;
  onAbrir: () => void;
  onAvanzar: (cadeteId?: string) => void;
  parada?: number | null;
  etaMin?: number | null;
  onCompartir?: () => void;
}) {
  const [cadeteSel, setCadeteSel] = useState<string>(p.cadete_id ?? '');
  useEffect(() => setCadeteSel(p.cadete_id ?? ''), [p.cadete_id]);
  const sig = siguiente(p);
  const abiertoAun = p.estado !== 'entregado' && p.estado !== 'cancelado';
  const min = minutosDesde(p.created_at, ahora);
  const tonoMin = !abiertoAun ? 'text-text-muted' : min > 25 ? 'text-negative' : min > 15 ? 'text-warning' : 'text-text-muted';
  const unidades = p.items.reduce((a, i) => a + i.cantidad, 0);
  const pideCadete = sig?.estado === 'en_camino';
  const requiereConf = useContext(ConfirmacionCtx);
  const esperandoOk = requiereConf && !p.confirmado_at && p.origen !== 'mostrador' && (p.estado === 'nuevo' || p.estado === 'preparando');
  const demora = demoraDe(p, ahora, requiereConf);

  return (
    <article
      className={`group rounded-xl border bg-surface shadow-[var(--shadow-card)] transition-all ${
        seleccionado
          ? 'border-ink ring-2 ring-ink/30'
          : destacado
            ? 'animate-glow border-gold ring-2 ring-gold/40'
            : 'border-border hover:border-border-strong'
      }`}
    >
      <button onClick={onAbrir} className="block w-full px-3.5 pt-3 text-left">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-[15px] font-bold text-text-primary">
            {seleccionable && (
              <input
                type="checkbox"
                checked={seleccionado}
                onChange={onSeleccionar}
                onClick={(e) => e.stopPropagation()}
                aria-label={`Seleccionar pedido ${p.numero}`}
                className="h-4 w-4 accent-[var(--color-ink)]"
              />
            )}
            {parada != null && (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-ink px-1 text-[11px] font-bold text-white" title="Parada en el viaje">
                {parada}
              </span>
            )}
            #{p.numero}
            {p.origen === 'mostrador' && <Store className="h-3.5 w-3.5 text-text-muted" aria-label="Mostrador" />}
            {p.es_prueba && (
              <span className="rounded-full bg-[#c2312b] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white" title={p.expira_at ? 'Tienda de pruebas: se borra solo' : undefined}>
                Prueba{p.expira_at ? ` · se borra en ${Math.max(0, Math.ceil((new Date(p.expira_at).getTime() - ahora) / 60000))}′` : ''}
              </span>
            )}
            {p.premio_sello && (
              <span className="rounded-full bg-gold px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-ink" title="Club Royalty: lleva una burger de regalo">
                🎁 Regalo
              </span>
            )}
          </span>
          <span className={`flex items-center gap-1 text-xs font-semibold tabular-nums ${tonoMin}`}>
            <Clock className="h-3 w-3" />
            {abiertoAun ? `${min} min` : hora(p.entregado_at || p.created_at)}
          </span>
        </div>
        {p.estado === 'en_camino' && etaMin != null && (
          <p className="mt-0.5 text-[11px] font-semibold text-brand">Llega en ~{etaMin} min</p>
        )}
        {demora && (
          <p className="mt-1 flex items-center gap-1 rounded-lg bg-negative px-2 py-1 text-[11px] font-bold text-white">
            <AlertTriangle className="h-3 w-3" /> {demora}
          </p>
        )}
        {p.estado === 'cancelado' && (
          <p className="mt-1 rounded-lg bg-negative-bg px-2 py-1 text-[11px] font-semibold leading-snug text-negative">
            <Ban className="mr-1 inline h-3 w-3" />
            {p.cancelado_motivo || 'Sin motivo'}
            {p.cuenta_viaje && p.cadete_nombre ? ` · viaje contado a ${p.cadete_nombre}` : ''}
          </p>
        )}
        <p className="mt-0.5 truncate text-sm font-medium text-text-primary">{p.cliente_nombre}</p>
        <p className="mt-1 flex items-center gap-1.5 text-xs text-text-secondary">
          {p.tipo_entrega === 'delivery' ? (
            <>
              <Bike className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                {p.zona_nombre ?? 'Delivery'}
                {p.direccion ? ` · ${p.direccion}` : ''}
              </span>
            </>
          ) : (
            <>
              <ShoppingBag className="h-3.5 w-3.5 shrink-0" /> Retira en el local
            </>
          )}
        </p>
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-xs text-text-muted">
            {unidades} {unidades === 1 ? 'producto' : 'productos'}
          </span>
          <span className="text-[15px] font-semibold tabular-nums text-text-primary">{formatPesos(p.total)}</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {p.estado !== 'cancelado' && <BadgePago p={p} />}
          {esperandoOk && (
            <span className="inline-flex items-center gap-1 rounded-full bg-warning-bg px-2 py-0.5 text-[11px] font-semibold text-warning" title="Todavía no mandó el WhatsApp de confirmación">
              <Clock className="h-3 w-3" /> Esperando OK
            </span>
          )}
          {requiereConf && p.confirmado_at && p.origen !== 'mostrador' && abiertoAun && (
            <span className="inline-flex items-center gap-1 rounded-full bg-positive-bg px-2 py-0.5 text-[11px] font-semibold text-positive" title={`Confirmó ${p.confirmado_por === 'panel' ? 'desde el panel' : 'por WhatsApp'} a las ${hora(p.confirmado_at)}`}>
              <Check className="h-3 w-3" strokeWidth={3} /> Confirmó
            </span>
          )}
          {p.cadete_nombre && (
            <span className="inline-flex items-center gap-1 rounded-full bg-gold-bg px-2 py-0.5 text-[11px] font-semibold text-gold-dark">
              <Bike className="h-3 w-3" /> {p.cadete_nombre}
            </span>
          )}
          {p.nota && <span className="rounded-full bg-warning-bg px-2 py-0.5 text-[11px] font-semibold text-warning">Con nota</span>}
          {p.etiquetas.map((t) => (
            <span key={t} className="inline-flex items-center gap-1 rounded-full bg-ink px-2 py-0.5 text-[11px] font-semibold text-white">
              <Tag className="h-2.5 w-2.5" /> {t}
            </span>
          ))}
          {p.aviso_volcado && (
            <span className="inline-flex items-center gap-1 rounded-full bg-negative-bg px-2 py-0.5 text-[11px] font-semibold text-negative">
              <AlertTriangle className="h-3 w-3" /> Revisar
            </span>
          )}
        </div>
      </button>

      {sig && !seleccionable && (
        <div className="mt-3 space-y-2 border-t border-border/70 px-3.5 py-2.5">
          {esperandoOk && p.estado === 'nuevo' && (
            <p className="text-[11px] text-warning">Todavía no confirmó por WhatsApp</p>
          )}
          {pideCadete && (
            <SelectCadete
              cadetes={cadetes}
              value={cadeteSel}
              onChange={setCadeteSel}
              vacio="Elegí cadete…"
              className="w-full rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs focus:border-gold focus:outline-none"
            />
          )}
          <Button
            size="sm"
            variant={p.estado === 'nuevo' ? 'gold' : 'primary'}
            className="w-full"
            loading={ocupado}
            disabled={pideCadete && !cadeteSel}
            onClick={() => onAvanzar(pideCadete ? cadeteSel : undefined)}
          >
            {sig.label}
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>
      )}
      {p.estado === 'en_camino' && onCompartir && !seleccionable && (
        <div className="-mt-1 px-3.5 pb-2.5">
          <button
            onClick={onCompartir}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-text-secondary hover:border-positive/40 hover:text-positive"
          >
            <Share2 className="h-3.5 w-3.5" /> Compartir seguimiento
          </button>
        </div>
      )}
      {(!sig || seleccionable) && <div className="h-3" />}
    </article>
  );
}

// ─── En camino agrupado por viaje ────────────────────────────────────────

function ColumnaEnCamino({
  lista,
  viajes,
  rutas,
  render,
}: {
  lista: PedidoTablero[];
  viajes: ViajeMapa[];
  rutas: ReturnType<typeof useRutasViajes>;
  render: (p: PedidoTablero, extra: { parada: number | null; etaMin: number | null }) => React.ReactNode;
}) {
  const grupos = new Map<string, PedidoTablero[]>();
  for (const p of lista) {
    const k = p.cadete_id ?? (p.uber ? 'uber' : 'sin');
    grupos.set(k, [...(grupos.get(k) || []), p]);
  }
  return (
    <>
      {Array.from(grupos.entries()).map(([cad, ps]) => {
        const orden = [...ps].sort((a, b) => (a.orden_ruta ?? 999) - (b.orden_ruta ?? 999));
        const r = cad !== 'sin' && cad !== 'uber' ? rutas[cad] : undefined;
        const nombre = ps[0].cadete_nombre ?? 'Sin cadete';
        const ef = efectivoDelViaje(ps);
        return (
          <div key={cad} className="space-y-2">
            <div className="flex items-center justify-between gap-2 px-1 pt-1">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-text-primary">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: cad !== 'sin' ? colorDe(viajes, cad) : 'var(--color-text-muted)' }} />
                <Bike className="h-3.5 w-3.5" /> {nombre}
              </span>
              <span className="text-[11px] text-text-muted">
                {ps.length} parada{ps.length === 1 ? '' : 's'}
                {r ? ` · ~${minutos(r.etaTotal)} min` : ''}
              </span>
            </div>
            {ef.cobra > 0 && (
              <p className="mx-1 flex items-center gap-1.5 rounded-lg bg-gold-bg/70 px-2 py-1 text-[11px] font-semibold text-gold-dark">
                <Wallet className="h-3 w-3" /> Cobra en efectivo {formatPesos(ef.cobra)}
                {ef.cambio > 0 ? ` · lleva cambio ${formatPesos(ef.cambio)}` : ''}
              </p>
            )}
            {orden.map((p, i) =>
              render(p, {
                parada: p.orden_ruta ?? (orden.length > 1 ? i + 1 : null),
                etaMin: r?.etaParadas[p.id] != null ? minutos(r.etaParadas[p.id]) : null,
              })
            )}
          </div>
        );
      })}
    </>
  );
}

// ─── Detalle ─────────────────────────────────────────────────────────────

const ETIQUETA_EVENTO: Record<string, string> = {
  ...ESTADOS_LABEL,
  cadete: 'Cadete',
  pago: 'Pago',
  error_volcado: 'Error al pasar al sistema',
  aviso_volcado: 'Aviso del sistema',
  volcado_ok: 'Pasado al sistema',
  editado: 'Editado',
  pagado: 'Pagado (MercadoPago)',
};

const ETIQUETAS_RAPIDAS = ['VIP', 'Reclamo', 'Demora', 'Regalo', 'Cliente nuevo'];

function DetallePedido({
  p,
  cadetes,
  ocupado,
  onClose,
  onAvanzar,
  onEstado,
  onCadete,
  onUber,
  onPagado,
  onNota,
  onReintentar,
  onCancelar,
  onEditar,
  onDuplicar,
  onCobrar,
  onDevolver,
  onEtiquetas,
  onConfirmar,
  onImprimir,
  onCompartir,
  totalParadas,
  etaMin,
  esAdmin,
}: {
  p: PedidoTablero | null;
  cadetes: CadeteActivo[];
  esAdmin: boolean;
  ocupado: boolean;
  onClose: () => void;
  onAvanzar: (cadeteId?: string) => void;
  onEstado: (e: EstadoPedido) => void;
  onCadete: (id: string | null) => void;
  onUber: () => void;
  onPagado: (v: boolean) => void;
  onNota: (t: string) => void;
  onReintentar: () => void;
  onCancelar: () => void;
  onEditar: () => void;
  onDuplicar: () => void;
  onCobrar: (medio: 'efectivo' | 'transferencia' | 'mercadopago') => void;
  onDevolver: () => void;
  onEtiquetas: (lista: string[]) => void;
  onConfirmar: () => void;
  onImprimir: (formato: 'comanda' | 'ticket') => void;
  onCompartir: () => void;
  totalParadas: number;
  etaMin: number | null;
}) {
  const [copiado, setCopiado] = useState(false);
  const [nota, setNota] = useState('');
  const [etiquetaNueva, setEtiquetaNueva] = useState('');
  const [origen, setOrigen] = useState('');
  useEffect(() => setNota(p?.notas_internas ?? ''), [p?.id, p?.notas_internas]);
  useEffect(() => setOrigen(window.location.origin), []);
  const requiereConf = useContext(ConfirmacionCtx);

  // Conservar el último pedido mientras se anima el cierre
  const ultimo = useRef<PedidoTablero | null>(null);
  if (p) ultimo.current = p;
  const d = p ?? ultimo.current;
  if (!d) return <SidePanel open={false} onClose={onClose} title="">{null}</SidePanel>;

  const sig = siguiente(d);
  const cerrado = d.estado === 'entregado' || d.estado === 'cancelado';
  const telefonoVisible = d.cliente_telefono.replace(/^549/, '');
  const mapsUrl =
    d.lat != null && d.lng != null
      ? `https://www.google.com/maps/search/?api=1&query=${d.lat},${d.lng}`
      : d.direccion
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(d.direccion + ', Rosario')}`
        : null;

  return (
    <SidePanel
      open={!!p}
      onClose={onClose}
      title={`Pedido #${d.numero}`}
      subtitle={`${ESTADOS_LABEL[d.estado]} · ${hora(d.created_at)} hs${d.origen === 'mostrador' ? ' · mostrador' : ''}`}
    >
      <div className="space-y-6">
        {d.aviso_volcado && (
          <div className="rounded-xl border border-negative/25 bg-negative-bg p-3 text-sm text-negative">
            <p className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="h-4 w-4" /> Revisar
            </p>
            <p className="mt-1 text-xs">{d.aviso_volcado}</p>
            {!d.volcado && (
              <Button size="sm" variant="secondary" className="mt-2" onClick={onReintentar} loading={ocupado}>
                <RefreshCw className="h-3.5 w-3.5" /> Reintentar
              </Button>
            )}
          </div>
        )}

        {/* Confirmación del cliente por WhatsApp */}
        {d.origen !== 'mostrador' && d.estado !== 'cancelado' && (requiereConf || d.confirmado_at) && (
          d.confirmado_at ? (
            <p className="flex items-center gap-2 rounded-xl border border-positive/25 bg-positive-bg px-3.5 py-2.5 text-sm text-positive">
              <Check className="h-4 w-4" strokeWidth={3} />
              Confirmó {d.confirmado_por === 'panel' ? 'desde el panel' : 'por WhatsApp'} a las {hora(d.confirmado_at)}
            </p>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-warning/30 bg-warning-bg px-3.5 py-2.5">
              <p className="flex items-center gap-2 text-sm font-semibold text-warning">
                <Clock className="h-4 w-4" /> Esperando el OK por WhatsApp
              </p>
              <Button size="sm" variant="secondary" loading={ocupado} onClick={onConfirmar}>
                <Check className="h-3.5 w-3.5" /> Marcar confirmado
              </Button>
            </div>
          )
        )}

        {/* Acción principal */}
        {sig && (
          <div className="rounded-2xl border border-border bg-surface-alt p-4">
            {d.estado === 'nuevo' && requiereConf && !d.confirmado_at && d.origen !== 'mostrador' && (
              <p className="mb-2 text-xs text-warning">Todavía no confirmó por WhatsApp. Podés aceptarlo igual.</p>
            )}
            {sig.estado === 'en_camino' && !d.cadete_id && !d.uber && <p className="mb-2 text-xs text-warning">Asigná un cadete para despacharlo.</p>}
            <Button
              variant={d.estado === 'nuevo' ? 'gold' : 'primary'}
              className="w-full"
              size="lg"
              loading={ocupado}
              disabled={sig.estado === 'en_camino' && !d.cadete_id && !d.uber}
              onClick={() => onAvanzar()}
            >
              {sig.label} <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
        )}

        {/* Etiquetas */}
        <section>
          <h3 className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted">
            <Tag className="h-3 w-3" /> Etiquetas
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {Array.from(new Set([...ETIQUETAS_RAPIDAS, ...d.etiquetas])).map((t) => {
              const activa = d.etiquetas.includes(t);
              return (
                <button
                  key={t}
                  onClick={() => onEtiquetas(activa ? d.etiquetas.filter((x) => x !== t) : [...d.etiquetas, t])}
                  className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors ${
                    activa ? 'border-ink bg-ink text-white' : 'border-border text-text-secondary hover:border-border-strong'
                  }`}
                >
                  {t}
                </button>
              );
            })}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const t = etiquetaNueva.trim();
                if (t && !d.etiquetas.includes(t)) onEtiquetas([...d.etiquetas, t]);
                setEtiquetaNueva('');
              }}
            >
              <input
                value={etiquetaNueva}
                onChange={(e) => setEtiquetaNueva(e.target.value.slice(0, 24))}
                placeholder="+ Otra"
                aria-label="Nueva etiqueta"
                className="w-24 rounded-full border border-dashed border-border bg-transparent px-2.5 py-1 text-xs focus:border-gold focus:outline-none"
              />
            </form>
          </div>
        </section>

        {/* Cliente */}
        <section>
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted">Cliente</h3>
          <p className="text-base font-semibold text-text-primary">{d.cliente_nombre}</p>
          <p className="text-sm tabular-nums text-text-secondary">{telefonoVisible}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <a href={linkWhatsApp(d.cliente_telefono, mensajeEstado(d, origen))} target="_blank" rel="noopener noreferrer">
              <Button size="sm" variant="secondary">
                <MessageCircle className="h-3.5 w-3.5 text-positive" /> Avisar por WhatsApp
              </Button>
            </a>
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(`${origen}/seguimiento/${d.codigo}`);
                  setCopiado(true);
                  setTimeout(() => setCopiado(false), 1800);
                } catch {
                  /* sin portapapeles */
                }
              }}
            >
              {copiado ? <Check className="h-3.5 w-3.5 text-positive" /> : <Copy className="h-3.5 w-3.5" />} {copiado ? 'Link copiado' : 'Copiar link de seguimiento'}
            </Button>
            <a href={`${origen}/seguimiento/${d.codigo}`} target="_blank" rel="noopener noreferrer">
              <Button size="sm" variant="ghost">
                <ExternalLink className="h-3.5 w-3.5" /> Ver
              </Button>
            </a>
          </div>
          {d.estado === 'en_camino' && (
            <button onClick={onCompartir} className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-positive hover:underline">
              <Share2 className="h-3.5 w-3.5" /> Mandar “tu pedido salió” con el mapa en vivo
            </button>
          )}
        </section>

        {/* Entrega */}
        <section>
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted">Entrega</h3>
          {d.tipo_entrega === 'delivery' ? (
            <div className="space-y-1.5 text-sm">
              <p className="flex items-start gap-1.5 text-text-primary">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" />
                <span>
                  {d.direccion}
                  {d.referencia && <span className="block text-xs text-text-secondary">{d.referencia}</span>}
                </span>
              </p>
              <p className="text-xs text-text-muted">
                {d.zona_nombre} · {d.viajes} viaje{d.viajes === 1 ? '' : 's'} para el cadete
              </p>
              {mapsUrl && (
                <a href={mapsUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline">
                  Abrir en Google Maps <ExternalLink className="h-3 w-3" />
                </a>
              )}
              {!cerrado && (
                <div className="pt-2">
                  <label className="mb-1 block text-xs font-medium text-text-secondary" htmlFor="cadete-detalle">
                    Cadete
                  </label>
                  <SelectCadete
                    id="cadete-detalle"
                    cadetes={cadetes}
                    value={d.uber ? UBER : d.cadete_id ?? ''}
                    onChange={(v) => onCadete(v || null)}
                    onUber={onUber}
                    vacio="Sin asignar"
                    className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:border-gold focus:outline-none"
                  />
                </div>
              )}
              {d.estado === 'en_camino' && d.cadete_nombre && (
                <p className="rounded-lg bg-gold-bg/60 px-2.5 py-1.5 text-xs text-gold-dark">
                  Con {d.cadete_nombre}
                  {d.orden_ruta ? ` · parada ${d.orden_ruta}${totalParadas > 1 ? ` de ${totalParadas}` : ''}` : ''}
                  {etaMin != null ? ` · llega en ~${etaMin} min` : ''}
                </p>
              )}
              {d.uber && (
                <p className="flex flex-wrap items-center gap-x-2 rounded-lg bg-gold-bg/60 px-2.5 py-1.5 text-xs text-gold-dark">
                  <span>
                    En Uber · {d.uber_costo ? `costo ${formatPesos(d.uber_costo)}` : 'falta cargar el costo'}
                  </span>
                  <button onClick={onUber} className="font-semibold underline">
                    {d.uber_costo ? 'Cambiar costo' : 'Cargar costo'}
                  </button>
                </p>
              )}
              {cerrado && d.cadete_nombre && !d.uber && <p className="text-xs text-text-secondary">Llevó: {d.cadete_nombre}</p>}
              {d.estado === 'entregado' && !d.uber && (
                <button onClick={onUber} className="text-xs font-semibold text-brand hover:underline">
                  Fue en Uber (corregir)
                </button>
              )}
            </div>
          ) : (
            <p className="flex items-center gap-1.5 text-sm text-text-primary">
              <ShoppingBag className="h-4 w-4 text-text-muted" /> Retira en el local
            </p>
          )}
        </section>

        {/* Productos */}
        <section>
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted">Pedido</h3>
          <ul className="divide-y divide-border/60 rounded-xl border border-border">
            {d.items.map((it) => (
              <li key={it.id} className="px-3.5 py-2.5">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-sm font-semibold text-text-primary">
                    <span className="mr-1.5 text-gold-dark">{it.cantidad}×</span>
                    {it.nombre}
                  </p>
                  <span className="text-sm tabular-nums text-text-secondary">{formatPesos(it.total)}</span>
                </div>
                {it.opciones.length > 0 && (
                  <ul className="mt-1 flex flex-wrap gap-1 pl-6">
                    {it.opciones.map((o, i) => (
                      <li key={i} className="rounded-md bg-warning-bg px-2 py-0.5 text-xs font-bold uppercase text-warning">
                        + 
                        {o.cantidad > 1 ? `${o.cantidad}× ` : ''}
                        {o.nombre}
                        {o.precio > 0 && <span className="text-text-muted"> (+{formatPesos(o.precio * o.cantidad)})</span>}
                      </li>
                    ))}
                  </ul>
                )}
                {it.nota && <p className="ml-6 mt-1 rounded-md bg-ink px-2 py-1 text-xs font-bold uppercase text-white">» {it.nota}</p>}
              </li>
            ))}
          </ul>
          {d.nota && (
            <p className="mt-2 rounded-xl bg-warning-bg px-3 py-2 text-sm text-warning">
              <span className="font-semibold">Nota del cliente:</span> {d.nota}
            </p>
          )}
          {d.campos_extra.length > 0 && (
            <dl className="mt-2 space-y-1 rounded-xl border border-border px-3 py-2 text-sm">
              {d.campos_extra.map((c, i) => (
                <div key={i} className="flex justify-between gap-3">
                  <dt className="text-text-muted">{c.etiqueta}</dt>
                  <dd className="text-right font-medium text-text-primary">{c.valor}</dd>
                </div>
              ))}
            </dl>
          )}
          <dl className="mt-3 space-y-1 text-sm">
            <div className="flex justify-between text-text-secondary">
              <dt>Subtotal</dt>
              <dd className="tabular-nums">{formatPesos(d.subtotal)}</dd>
            </div>
            {d.descuento > 0 && (
              <div className="flex justify-between text-positive">
                <dt>Descuento{d.cupon_codigo ? ` (${d.cupon_codigo})` : ''}</dt>
                <dd className="tabular-nums">−{formatPesos(d.descuento)}</dd>
              </div>
            )}
            {d.promos.length > 0
              ? d.promos.map((pr, i) => (
                  <div key={i} className="flex justify-between text-positive">
                    <dt>{pr.nombre}</dt>
                    <dd className="tabular-nums">−{formatPesos(pr.descuento)}</dd>
                  </div>
                ))
              : d.descuento_promos > 0 && (
                  <div className="flex justify-between text-positive">
                    <dt>Promociones</dt>
                    <dd className="tabular-nums">−{formatPesos(d.descuento_promos)}</dd>
                  </div>
                )}
            {d.tipo_entrega === 'delivery' && (
              <div className="flex justify-between text-text-secondary">
                <dt>Envío</dt>
                <dd className="tabular-nums">{d.envio > 0 ? formatPesos(d.envio) : 'Gratis'}</dd>
              </div>
            )}
            <div className="flex justify-between border-t border-border pt-1.5 text-base font-semibold text-text-primary">
              <dt>Total</dt>
              <dd className="tabular-nums">{formatPesos(d.total)}</dd>
            </div>
          </dl>
        </section>

        {/* Pago y caja */}
        <section>
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted">Pago</h3>
          <div className="space-y-3 rounded-xl border border-border px-3.5 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold capitalize text-text-primary">{d.medio_pago === 'mercadopago' ? 'MercadoPago' : d.medio_pago}</p>
                {d.medio_pago === 'efectivo' && d.paga_con && (
                  <p className="text-xs text-text-secondary">
                    Paga con {formatPesos(d.paga_con)} · vuelto {formatPesos(d.paga_con - d.total)}
                  </p>
                )}
              </div>
              {d.pagado ? <Badge color="green">Pagado</Badge> : <Badge color="yellow">Sin cobrar</Badge>}
            </div>

            {d.cobra_cadete && d.estado !== 'cancelado' ? (
              <p className="flex items-start gap-1.5 rounded-lg bg-surface-alt px-2.5 py-2 text-xs text-text-secondary">
                <Bike className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {d.efectivo_recibido_at
                  ? `El cadete ya entregó este efectivo (${formatPesos(d.efectivo_recibido ?? d.total)} a las ${hora(d.efectivo_recibido_at)}).`
                  : 'El efectivo lo cobra el cadete. Cuando vuelva, confirmalo en "Efectivo para recibir" arriba del tablero.'}
              </p>
            ) : d.cobro ? (
              <p className="flex items-center gap-1.5 text-xs text-text-secondary">
                <Wallet className="h-3.5 w-3.5 text-positive" />
                En caja: {formatPesos(d.cobro.monto)} por {d.cobro.medio === 'mercadopago' ? 'MercadoPago' : d.cobro.medio}
                {d.cobro.turno_cerrado ? ' · caja ya cerrada' : ''}
              </p>
            ) : null}

            {d.estado !== 'cancelado' && !d.pagado && !d.cobra_cadete && (
              <div>
                <p className="mb-1.5 text-xs font-medium text-text-secondary">Cobrar con:</p>
                <div className="grid grid-cols-3 gap-1.5">
                  {(['efectivo', 'transferencia', 'mercadopago'] as const).map((m) => (
                    <Button key={m} size="sm" variant={m === d.medio_pago ? 'gold' : 'secondary'} onClick={() => onCobrar(m)} loading={ocupado}>
                      {m === 'mercadopago' ? 'MP' : m === 'efectivo' ? 'Efectivo' : 'Transf.'}
                    </Button>
                  ))}
                </div>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {d.estado !== 'cancelado' && (
                <Button size="sm" variant="ghost" onClick={() => onPagado(!d.pagado)} loading={ocupado}>
                  {d.pagado ? 'Desmarcar pagado' : d.cobra_cadete ? 'Marcar pagado' : 'Marcar pagado sin pasar por caja'}
                </Button>
              )}
              {d.estado === 'cancelado' && (d.cobro || (d.pagado && !d.cobra_cadete)) && !d.devuelto && (
                <Button size="sm" variant="secondary" onClick={onDevolver} loading={ocupado}>
                  Registrar devolución en caja
                </Button>
              )}
              {d.devuelto && <Badge color="gray">Devolución registrada</Badge>}
            </div>
          </div>
        </section>

        {/* Notas internas */}
        <section>
          <label htmlFor="nota-interna" className="mb-2 block text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted">
            Notas internas
          </label>
          <textarea
            id="nota-interna"
            value={nota}
            onChange={(e) => setNota(e.target.value)}
            rows={2}
            placeholder="Solo las ve el equipo"
            className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:border-gold focus:outline-none"
          />
          {nota !== (d.notas_internas ?? '') && (
            <Button size="sm" variant="secondary" className="mt-1.5" onClick={() => onNota(nota)}>
              Guardar nota
            </Button>
          )}
        </section>

        {/* Historial */}
        <section>
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted">Historial</h3>
          <ol className="space-y-2 border-l-2 border-border pl-4">
            {d.eventos.map((e, i) => (
              <li key={i} className="relative text-sm">
                <span className="absolute -left-[21px] top-1.5 h-2 w-2 rounded-full bg-gold" />
                <span className="font-medium text-text-primary">{ETIQUETA_EVENTO[e.estado] ?? e.estado}</span>
                <span className="ml-2 text-xs tabular-nums text-text-muted">{hora(e.created_at)}</span>
                {e.detalle && !['web', 'panel', 'mostrador'].includes(e.detalle) && (
                  <span className="block text-xs text-text-secondary">{e.detalle}</span>
                )}
              </li>
            ))}
          </ol>
        </section>

        {/* Acciones secundarias */}
        <section className="flex flex-wrap gap-2 border-t border-border pt-4">
          {['nuevo', 'preparando', 'listo'].includes(d.estado) && (
            <Button size="sm" variant="secondary" onClick={onEditar}>
              <Pencil className="h-3.5 w-3.5" /> Editar
            </Button>
          )}
          <Button size="sm" variant="secondary" onClick={onDuplicar} loading={ocupado}>
            <Copy className="h-3.5 w-3.5" /> Duplicar
          </Button>
          <Button size="sm" variant="secondary" onClick={() => onImprimir('comanda')}>
            <Printer className="h-3.5 w-3.5" /> Comanda
          </Button>
          <Button size="sm" variant="secondary" onClick={() => onImprimir('ticket')}>
            <Printer className="h-3.5 w-3.5" /> Ticket
          </Button>
          {d.estado === 'entregado' && (
            <Button size="sm" variant="ghost" onClick={() => onEstado(d.tipo_entrega === 'delivery' ? 'en_camino' : 'listo')} loading={ocupado}>
              Deshacer entregado
            </Button>
          )}
          {(!cerrado || (d.estado === 'entregado' && esAdmin)) && (
            <Button size="sm" variant="ghost" className="text-negative hover:bg-negative-bg hover:text-negative" onClick={onCancelar}>
              <X className="h-3.5 w-3.5" /> Cancelar pedido
            </Button>
          )}
        </section>
        {d.estado === 'cancelado' && d.cancelado_motivo && (
          <p className="rounded-xl bg-negative-bg px-3 py-2 text-sm text-negative">
            Cancelado: {d.cancelado_motivo}
            {d.cuenta_viaje && d.cadete_nombre ? ` · el viaje se le cuenta a ${d.cadete_nombre}` : ''}
          </p>
        )}
        {d.estado === 'entregado' && (
          <p className="text-xs text-text-muted">
            {d.volcado ? '✓ Ya figura en el dashboard, costos y stock.' : 'Todavía no figura en el dashboard.'}
          </p>
        )}
      </div>
    </SidePanel>
  );
}

// ─── Cancelar ────────────────────────────────────────────────────────────

function ModalUber({ p, onClose, onConfirmar }: { p: PedidoTablero | null; onClose: () => void; onConfirmar: (costo: number | null) => void }) {
  const [costo, setCosto] = useState('');
  useEffect(() => setCosto(p?.uber_costo ? String(p.uber_costo) : ''), [p?.id, p?.uber_costo]);
  const n = Number(costo.replace(/\D/g, '')) || 0;
  return (
    <Modal
      open={!!p}
      onClose={onClose}
      title={p ? `Pedido #${p.numero} en Uber` : 'Uber'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Volver
          </Button>
          <Button variant="gold" onClick={() => onConfirmar(n > 0 ? n : null)}>
            {p?.estado === 'preparando' || p?.estado === 'listo' ? 'Sale en Uber' : 'Guardar'}
          </Button>
        </>
      }
    >
      <label className="block text-sm font-semibold text-text-primary" htmlFor="uber-costo">
        ¿Cuánto costó el Uber?
      </label>
      <input
        id="uber-costo"
        autoFocus
        inputMode="numeric"
        value={costo}
        onChange={(e) => setCosto(e.target.value)}
        placeholder="Ej: 4500 (si todavía no sabés, dejalo vacío)"
        className="mt-1.5 w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:border-gold focus:outline-none"
      />
      <p className="mt-3 text-xs leading-relaxed text-text-muted">
        No se asigna a ningún cadete: no suma viajes ni Royals.
        {p?.cadete_nombre && !p.uber ? ` Se le saca el viaje a ${p.cadete_nombre}.` : ''} El costo no sale de la caja de la noche: solo resta en el
        resultado del delivery del dashboard.
      </p>
    </Modal>
  );
}

function ModalCancelar({ p, onClose, onConfirmar }: { p: PedidoTablero | null; onClose: () => void; onConfirmar: (motivo: string, devolver: boolean, cuentaViaje: boolean) => void }) {
  const [motivo, setMotivo] = useState('');
  const [otro, setOtro] = useState('');
  const puedeDevolver = !!p && !p.devuelto && (!!p.cobro || (p.pagado && !p.cobra_cadete));
  const [devolver, setDevolver] = useState(true);
  // Si el pedido tiene cadete, se pregunta si el viaje le cuenta igual
  const conCadete = !!p && p.tipo_entrega === 'delivery' && !p.uber && !!p.cadete_id;
  const [cuentaViaje, setCuentaViaje] = useState<boolean | null>(null);
  useEffect(() => {
    setMotivo('');
    setOtro('');
    setDevolver(true);
    setCuentaViaje(null);
  }, [p?.id]);
  // "Otro" exige contar qué pasó; en el resto el detalle es opcional
  const final = motivo === 'Otro' ? (otro.trim() ? `Otro: ${otro.trim()}` : '') : motivo ? (otro.trim() ? `${motivo} · ${otro.trim()}` : motivo) : '';
  return (
    <Modal
      open={!!p}
      onClose={onClose}
      tone="danger"
      title={p ? `Cancelar pedido #${p.numero}` : 'Cancelar pedido'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Volver
          </Button>
          <Button variant="danger" disabled={!final || (conCadete && cuentaViaje === null)} onClick={() => onConfirmar(final, puedeDevolver && devolver, conCadete && !!cuentaViaje)}>
            Cancelar pedido
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-text-secondary">
        {p?.medio_pago !== 'efectivo' && p?.pagado
          ? 'Ojo: figura como pagado. La devolución del dinero hay que hacerla por el mismo medio.'
          : 'El pedido deja de contar en las ventas.'}
      </p>
      <div className="grid grid-cols-2 gap-2">
        {MOTIVOS.map((m) => (
          <button
            key={m}
            onClick={() => setMotivo(m)}
            className={`rounded-xl border px-3 py-2 text-left text-sm transition-colors ${
              motivo === m ? 'border-ink bg-ink text-white' : 'border-border text-text-secondary hover:border-border-strong'
            }`}
          >
            {m}
          </button>
        ))}
      </div>
      {conCadete && (
        <div className="mt-3 rounded-xl border border-border px-3 py-2.5">
          <p className="text-sm font-semibold text-text-primary">¿Le contamos el viaje a {p!.cadete_nombre}?</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {[
              { v: true, t: 'Sí, hizo el viaje' },
              { v: false, t: 'No, no lo cuenta' },
            ].map((o) => (
              <button
                key={String(o.v)}
                onClick={() => setCuentaViaje(o.v)}
                className={`rounded-xl border px-3 py-2 text-left text-sm transition-colors ${
                  cuentaViaje === o.v ? 'border-ink bg-ink text-white' : 'border-border text-text-secondary hover:border-border-strong'
                }`}
              >
                {o.t}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-text-muted">
            Si le cuenta, suma el viaje en su noche (pago y Royals) aunque el pedido no sea venta.
          </p>
        </div>
      )}
      {puedeDevolver && (
        <label className="mt-3 flex items-start gap-2 rounded-xl border border-border px-3 py-2.5 text-sm text-text-secondary">
          <input type="checkbox" checked={devolver} onChange={(e) => setDevolver(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--color-gold-dark)]" />
          <span>
            Registrar la devolución en la caja ({formatPesos(p!.cobro?.monto ?? p!.total)}). Anota la salida de plata; la devolución real hacela por el mismo medio.
          </span>
        </label>
      )}
      {motivo && (
        <input
          key={motivo}
          autoFocus
          value={otro}
          maxLength={150}
          onChange={(e) => setOtro(e.target.value)}
          placeholder={motivo === 'Otro' ? 'Contá qué pasó (obligatorio)' : 'Detalle (opcional)'}
          className="mt-3 w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:border-gold focus:outline-none"
        />
      )}
      <p className="mt-3 text-xs text-text-muted">
        Los pedidos no se borran: queda en la columna Cancelados con el motivo, quién lo canceló y a qué hora.
      </p>
    </Modal>
  );
}
