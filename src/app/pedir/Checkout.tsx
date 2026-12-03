'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Banknote, Bike, CreditCard, Landmark, Loader2, Sparkles, Store, Tag, X } from 'lucide-react';
import { medir } from './tracking';
import Sheet from './Sheet';
import DireccionPicker, { type ValorDireccion } from './DireccionPicker';
import { consultarSellos, cotizarEnvioPublico, crearPedido, validarCupon, type CotizacionPublica, type SellosPublicos } from './actions';
import TarjetaSellos from './TarjetaSellos';
import { Check, Gift } from 'lucide-react';
import {
  calcularPromos,
  calcularTotales,
  camposParaEntrega,
  entregaDisponible,
  errorCondiciones,
  formatPesos,
  lineasParaPromos,
  subtotalCarrito,
  telefonoValido,
  validarCampos,
  type CuponAplicable,
} from '@/lib/tienda/calculo';
import type { ItemCarrito, MedioPago, ProductoTienda, Promocion, TiendaConfig, TipoEntrega, Zona } from '@/lib/tienda/tipos';

const CLAVE_CLIENTE = 'rb_cliente_v1';

type DatosCliente = {
  nombre: string;
  telefono: string;
  direccion: string;
  lat: number | null;
  lng: number | null;
  referencia: string;
  tipo: TipoEntrega;
  edificio?: 'casa' | 'edificio';
  pisoDepto?: string;
  medio?: MedioPago;
};

function leerCliente(): Partial<DatosCliente> {
  try {
    return JSON.parse(localStorage.getItem(CLAVE_CLIENTE) || '{}');
  } catch {
    return {};
  }
}

function Campo({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-text-primary">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-text-muted">{hint}</span>}
    </label>
  );
}

const inputCls =
  'h-12 w-full rounded-2xl border border-border bg-surface-alt px-4 text-[15px] text-text-primary placeholder:text-text-muted focus:border-gold focus:bg-surface focus:outline-none focus:ring-2 focus:ring-gold/30 focus:ring-2 focus:ring-gold/30';

export default function Checkout({
  abierto,
  onCerrar,
  config,
  zonas,
  items,
  productos,
  mostrador,
  prueba = null,
  onExito,
  promos = [],
}: {
  abierto: boolean;
  onCerrar: () => void;
  config: TiendaConfig;
  zonas: Zona[];
  items: ItemCarrito[];
  productos: Map<string, ProductoTienda>;
  mostrador: boolean;
  prueba?: string | null;
  onExito: () => void;
  promos?: Promocion[];
}) {
  const router = useRouter();
  const tiposHabilitados: TipoEntrega[] = [
    ...(config.delivery_habilitado ? (['delivery'] as const) : []),
    ...(config.retiro_habilitado ? (['retiro'] as const) : []),
  ];
  // Disponibilidad por horario de cada forma de entrega (el mostrador no tiene restricción)
  const dispo = (t: TipoEntrega) => (mostrador || prueba || config.aceptar_fuera_horario ? { ok: true } : entregaDisponible(config, t));
  const tiposDisponibles = tiposHabilitados.filter((t) => dispo(t).ok);
  const medios: { key: MedioPago; label: string; detalle: string; icon: typeof Banknote }[] = [
    ...(config.pago_efectivo ? [{ key: 'efectivo' as const, label: 'Efectivo', detalle: 'Pagás al recibir', icon: Banknote }] : []),
    ...(config.pago_transferencia ? [{ key: 'transferencia' as const, label: 'Transferencia', detalle: config.transferencia_alias || config.transferencia_cbu ? 'Te mostramos el alias al confirmar' : 'Te pasamos el alias por WhatsApp', icon: Landmark }] : []),
    ...(config.pago_mercadopago ? [{ key: 'mercadopago' as const, label: 'MercadoPago', detalle: 'Tarjeta o dinero en cuenta', icon: CreditCard }] : []),
  ];

  const [tipo, setTipo] = useState<TipoEntrega>(tiposDisponibles[0] || tiposHabilitados[0] || 'retiro');
  const [camposValores, setCamposValores] = useState<Record<string, string>>({});
  const [nombre, setNombre] = useState('');
  const [telefono, setTelefono] = useState('');
  const [dir, setDir] = useState<ValorDireccion>({ direccion: '', lat: null, lng: null });
  const [referencia, setReferencia] = useState('');
  const [edificio, setEdificio] = useState<'casa' | 'edificio'>('casa');
  const [pisoDepto, setPisoDepto] = useState('');
  const [medio, setMedio] = useState<MedioPago | null>(medios.length === 1 ? medios[0].key : null);
  const [pagaCon, setPagaCon] = useState('');
  const [nota, setNota] = useState('');
  const [website, setWebsite] = useState('');
  const [cuponTexto, setCuponTexto] = useState('');
  const [cupon, setCupon] = useState<(CuponAplicable & { descripcion: string | null }) | null>(null);
  const [cuponMsg, setCuponMsg] = useState<string | null>(null);
  const [validandoCupon, setValidandoCupon] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [intento, setIntento] = useState(false);
  // Club Royalty: sellos de este WhatsApp y burger elegida de regalo
  const [sellos, setSellos] = useState<SellosPublicos | null>(null);
  const [premioId, setPremioId] = useState<string | null>(null);
  const [recarga, setRecarga] = useState(0);
  useEffect(() => {
    if (!abierto || !config.sellos_activo || !telefonoValido(telefono)) {
      setSellos(null);
      return;
    }
    let vivo = true;
    const t = setTimeout(async () => {
      const s = await consultarSellos(telefono, prueba);
      if (!vivo) return;
      setSellos(s?.activo ? s : null);
      setPremioId((prev) => (s?.premioDisponible ? (s.premios.some((x) => x.id === prev) ? prev : s.premios[0]?.id ?? null) : null));
    }, 450);
    return () => {
      vivo = false;
      clearTimeout(t);
    };
  }, [abierto, telefono, prueba, config.sellos_activo, recarga]);
  const premioElegido = sellos?.premioDisponible ? sellos.premios.find((x) => x.id === premioId) ?? null : null;

  // Datos guardados de la última compra
  useEffect(() => {
    if (!abierto) return;
    // Pedido de WhatsApp: cada cliente es otro, el formulario arranca vacío
    const c: Partial<DatosCliente> = mostrador ? {} : leerCliente();
    if (c.nombre) setNombre(c.nombre);
    if (c.telefono) setTelefono(c.telefono);
    if (c.direccion || c.lat != null) setDir({ direccion: c.direccion || '', lat: c.lat ?? null, lng: c.lng ?? null });
    if (c.referencia) setReferencia(c.referencia);
    if (c.edificio) setEdificio(c.edificio);
    if (c.pisoDepto) setPisoDepto(c.pisoDepto);
    if (c.medio && medios.some((m) => m.key === c.medio)) setMedio(c.medio);
    if (c.tipo && tiposDisponibles.includes(c.tipo)) setTipo(c.tipo);
    else if (!tiposDisponibles.includes(tipo) && tiposDisponibles[0]) setTipo(tiposDisponibles[0]);
    setError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [abierto]);

  const subtotal = useMemo(() => subtotalCarrito(items, productos), [items, productos]);
  // Envío por distancia de ruta: lo cotiza el servidor cada vez que se ubica la casa
  const [cot, setCot] = useState<CotizacionPublica | null>(null);
  const [cotizando, setCotizando] = useState(false);
  useEffect(() => {
    if (tipo !== 'delivery' || dir.lat == null || dir.lng == null) {
      setCot(null);
      setCotizando(false);
      return;
    }
    let vivo = true;
    setCotizando(true);
    const t = setTimeout(async () => {
      const r = await cotizarEnvioPublico(dir.lat!, dir.lng!).catch(() => null);
      if (!vivo) return;
      setCot(r ?? { ok: false, mensaje: 'No pudimos calcular el envío. Probá de nuevo.', km: null });
      setCotizando(false);
    }, 350);
    return () => {
      vivo = false;
      clearTimeout(t);
    };
  }, [tipo, dir.lat, dir.lng]);
  const zona: Zona | null =
    cot && cot.ok
      ? { id: cot.zonaId, nombre: cot.tramo, radio_km: cot.km, costo: cot.costo, minimo: cot.minimo, envio_gratis_desde: cot.envioGratisDesde, viajes: 0 }
      : null;
  const promosAplicadas = useMemo(() => calcularPromos(lineasParaPromos(items, productos), promos, tipo).aplicadas, [items, productos, promos, tipo]);
  const tot = calcularTotales({ subtotal, tipo, zona, minimoTienda: mostrador || prueba ? 0 : config.minimo_compra, cupon, promos: promosAplicadas });
  const camposVisibles = camposParaEntrega(config.campos_checkout || [], tipo);
  // Medios de pago que algún producto del carrito no acepta
  const productosCarrito = items.map((it) => productos.get(it.producto_id)).filter((p): p is ProductoTienda => !!p);
  const pagoBloqueado = (m: MedioPago) => productosCarrito.find((p) => errorCondiciones(p, null, m));

  // Si cambia el subtotal y el cupón deja de cumplir el mínimo, se avisa
  const cuponNoAplica = cupon && subtotal < cupon.minimo;

  async function aplicarCupon() {
    if (!cuponTexto.trim()) return;
    setValidandoCupon(true);
    setCuponMsg(null);
    const r = await validarCupon(cuponTexto.trim(), subtotal, telefonoValido(telefono) ? telefono : undefined);
    setValidandoCupon(false);
    if (r.ok) {
      setCupon({ codigo: r.codigo, tipo: r.tipo, valor: r.valor, minimo: r.minimo, descripcion: r.descripcion });
      setCuponTexto('');
    } else setCuponMsg(r.mensaje);
  }

  const errores: string[] = [];
  if (!tiposDisponibles.includes(tipo)) errores.push(dispo(tipo).motivo || 'Esa forma de entrega no está disponible ahora');
  for (const p of productosCarrito) {
    const e = errorCondiciones(p, tipo, medio);
    if (e) {
      errores.push(e);
      break;
    }
  }
  if (nombre.trim().length < 2) errores.push('Ingresá tu nombre');
  if (!telefonoValido(telefono)) errores.push('Revisá tu WhatsApp (código de área + número, ej. 341 555 1234)');
  if (tipo === 'delivery') {
    if (!dir.direccion.trim()) errores.push('Ingresá tu dirección');
    if (edificio === 'edificio' && !pisoDepto.trim()) errores.push('Contanos piso y depto');
    if (dir.lat == null) errores.push('Marcá tu casa en el mapa');
    else if (cotizando) errores.push('Estamos calculando el envío…');
    else if (!zona) errores.push(cot && !cot.ok ? cot.mensaje : 'Tu dirección está fuera de la zona de delivery');
  }
  if (!medio) errores.push('Elegí cómo vas a pagar');
  const validCampos = validarCampos(config.campos_checkout || [], camposValores, tipo);
  if (!validCampos.ok) errores.push(validCampos.error);
  if (tot.cuponBloqueado) errores.push('Tu cupón no se combina con una promo del carrito. Sacá el cupón para aprovechar la promo.');
  if (tot.faltaParaMinimo > 0) errores.push(`El pedido mínimo es de ${formatPesos(tot.minimo)}`);
  const pagaConNum = Number(pagaCon.replace(/\D/g, '')) || 0;
  if (medio === 'efectivo' && pagaConNum > 0 && pagaConNum < tot.total) errores.push('El monto con el que pagás es menor al total');

  async function confirmar() {
    setIntento(true);
    setError(null);
    if (errores.length || !medio) return;
    setEnviando(true);
    try {
      if (!mostrador) localStorage.setItem(
        CLAVE_CLIENTE,
        JSON.stringify({ nombre: nombre.trim(), telefono, direccion: dir.direccion, lat: dir.lat, lng: dir.lng, referencia, tipo, edificio, pisoDepto, medio } satisfies DatosCliente)
      );
    } catch {
      /* modo privado: no se recuerdan los datos */
    }
    const r = await crearPedido({
      items,
      tipo_entrega: tipo,
      cliente_nombre: nombre,
      cliente_telefono: telefono,
      direccion: tipo === 'delivery' ? dir.direccion : undefined,
      // El cadete ve todo junto: tipo de vivienda, piso/depto y referencias
      referencia: [edificio === 'edificio' ? `Edificio · ${pisoDepto.trim()}` : '', referencia.trim()].filter(Boolean).join(' · ') || undefined,
      lat: tipo === 'delivery' ? dir.lat : null,
      lng: tipo === 'delivery' ? dir.lng : null,
      medio_pago: medio,
      paga_con: medio === 'efectivo' && pagaConNum > 0 ? pagaConNum : null,
      cupon: cupon && !cuponNoAplica ? cupon.codigo : null,
      nota: nota || undefined,
      campos_extra: camposValores,
      website,
      mostrador,
      prueba: prueba ?? undefined,
      premio_producto_id: premioElegido?.id ?? null,
    });
    if (!r.ok) {
      setEnviando(false);
      setError(r.mensaje);
      setRecarga((n) => n + 1);
      return;
    }
    if (!mostrador && !prueba) await medir('compra', { pedido_id: r.id, valor: r.total });
    onExito();
    // Pedido de WhatsApp: vuelve al panel (desde la tarjeta se comparte el seguimiento)
    if (mostrador) {
      router.push('/tienda/pedidos');
      return;
    }
    if (r.redirigirA) window.location.href = r.redirigirA;
    else router.push(`/seguimiento/${r.codigo}?nuevo=1`);
  }

  return (
    <Sheet
      abierto={abierto}
      onCerrar={() => !enviando && onCerrar()}
      titulo={mostrador ? 'Pedido de WhatsApp' : 'Finalizar pedido'}
      ancho="max-w-xl"
      pie={
        <div className="space-y-3">
          {intento && errores.length > 0 && (
            <p role="alert" className="rounded-xl bg-negative-bg px-4 py-2.5 text-sm text-negative">
              {errores[0]}
            </p>
          )}
          {error && (
            <p role="alert" className="rounded-xl bg-negative-bg px-4 py-2.5 text-sm text-negative">
              {error}
            </p>
          )}
          <button
            type="button"
            onClick={confirmar}
            disabled={enviando || items.length === 0}
            className="rb-oro flex min-h-14 w-full items-center justify-between rounded-full px-6 py-3 text-base font-extrabold tracking-wide transition-all active:scale-[0.98] disabled:opacity-50"
          >
            <span className="flex items-center gap-2">
              {enviando && <Loader2 className="h-4 w-4 animate-spin" />}
              {enviando ? 'Enviando…' : medio === 'mercadopago' ? 'Ir a pagar' : 'Confirmar pedido'}
            </span>
            <span className="font-display text-xl font-normal leading-none tabular-nums">{formatPesos(tot.total)}</span>
          </button>
          {!mostrador && (
            <p className="text-center text-[11px] leading-snug text-text-muted">
              {medio === 'mercadopago'
                ? 'Pagás seguro con MercadoPago y seguís tu pedido en vivo.'
                : 'No pagás nada ahora: confirmás por WhatsApp y seguís tu pedido en vivo.'}
            </p>
          )}
        </div>
      }
    >
      <div className="space-y-7">
        {/* Entrega */}
        {tiposHabilitados.length > 1 && (
          <div>
            <div className="grid grid-cols-2 gap-2 rounded-2xl bg-surface-alt p-1" role="radiogroup" aria-label="Forma de entrega">
              {tiposHabilitados.map((t) => {
                const ok = tiposDisponibles.includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={tipo === t}
                    disabled={!ok}
                    onClick={() => setTipo(t)}
                    className={`flex h-11 items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-all disabled:opacity-40 ${
                      tipo === t ? 'rb-oro' : 'text-text-secondary hover:text-text-primary'
                    }`}
                  >
                    {t === 'delivery' ? <Bike className="h-4 w-4" /> : <Store className="h-4 w-4" />}
                    {t === 'delivery' ? 'Delivery' : 'Retiro en el local'}
                  </button>
                );
              })}
            </div>
            {tiposHabilitados
              .filter((t) => !tiposDisponibles.includes(t))
              .map((t) => (
                <p key={t} className="mt-1.5 text-xs text-text-muted">
                  {dispo(t).motivo}
                </p>
              ))}
          </div>
        )}

        <section className="space-y-4">
          <h3 className="font-display text-xl text-text-primary">Tus datos</h3>
          <Campo label="Nombre">
            <input value={nombre} onChange={(e) => setNombre(e.target.value)} autoComplete="name" placeholder="¿A nombre de quién?" className={inputCls} />
          </Campo>
          <Campo label="WhatsApp" hint="Te escribimos solo por tu pedido.">
            <input
              value={telefono}
              onChange={(e) => setTelefono(e.target.value)}
              inputMode="tel"
              autoComplete="tel"
              placeholder="341 555 1234"
              className={inputCls}
            />
          </Campo>
          {/* honeypot: invisible para personas */}
          <input
            tabIndex={-1}
            autoComplete="off"
            aria-hidden="true"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
            name="website"
            className="absolute -left-[9999px] h-0 w-0 opacity-0"
          />
          {sellos && (
            <div className="space-y-3">
              <TarjetaSellos
                d={sellos}
                compacta
                subtitulo={
                  sellos.premioDisponible
                    ? 'Elegí tu burger: va en este pedido, sin cargo.'
                    : 'Este pedido suma un sello cuando te llegue.'
                }
              />
              {sellos.premioDisponible && (
                <div className="grid gap-2" role="radiogroup" aria-label="Burger de regalo">
                  {sellos.premios.map((p) => {
                    const sel = premioId === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        role="radio"
                        aria-checked={sel}
                        onClick={() => setPremioId(p.id)}
                        className={`flex items-center gap-3 rounded-2xl border p-2 pr-4 text-left transition-all ${
                          sel ? 'border-gold/70 bg-gold/[0.10] ring-1 ring-gold/40' : 'border-border hover:border-border-strong'
                        }`}
                      >
                        {p.imagen_url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={p.imagen_url} alt="" className="h-14 w-14 shrink-0 rounded-xl object-cover" />
                        ) : (
                          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-gold-bg text-gold-dark">
                            <Gift className="h-5 w-5" />
                          </span>
                        )}
                        <span className="min-w-0 flex-1">
                          <span className="block text-[15px] font-semibold text-text-primary">{p.nombre}</span>
                          <span className="block text-xs font-semibold text-gold-dark">De regalo · $0</span>
                        </span>
                        <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${sel ? 'rb-oro' : 'border border-border-strong'}`}>
                          {sel && <Check className="h-3.5 w-3.5" />}
                        </span>
                      </button>
                    );
                  })}
                  <button type="button" onClick={() => setPremioId(null)} className={`text-left text-xs ${premioId ? 'text-text-muted underline' : 'font-semibold text-text-secondary'}`}>
                    {premioId ? 'Prefiero guardarlo para otro pedido' : 'Guardado para el próximo pedido ✓'}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>

        {tipo === 'delivery' ? (
          <section className="space-y-4">
            <h3 className="font-display text-xl text-text-primary">¿Dónde te lo llevamos?</h3>
            <DireccionPicker origen={{ lat: config.lat, lng: config.lng }} valor={dir} onChange={setDir} cotizacion={cot} cotizando={cotizando} google={config.google_activo} />
            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Tipo de vivienda">
              {(
                [
                  ['casa', 'Casa'],
                  ['edificio', 'Edificio / depto'],
                ] as const
              ).map(([k, l]) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={edificio === k}
                  onClick={() => setEdificio(k)}
                  className={`rounded-2xl border px-4 py-3 text-sm font-semibold transition-colors ${
                    edificio === k ? 'rb-oro border-transparent' : 'border-border bg-surface text-text-primary hover:border-gold'
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>
            {edificio === 'edificio' && (
              <Campo label="Piso y depto">
                <input value={pisoDepto} onChange={(e) => setPisoDepto(e.target.value.slice(0, 40))} placeholder="Ej: 4° B · Torre 2" className={inputCls} />
              </Campo>
            )}
            <Campo label="Referencias (opcional)">
              <input
                value={referencia}
                onChange={(e) => setReferencia(e.target.value.slice(0, 200))}
                placeholder="Timbre, portón negro, entre calles…"
                className={inputCls}
              />
            </Campo>
          </section>
        ) : (
          <section className="rounded-2xl border border-border bg-surface-alt p-4">
            <p className="text-sm font-semibold text-text-primary">Retirás en {config.direccion}</p>
            <p className="mt-0.5 text-xs text-text-muted">Te avisamos cuando esté listo. Demora estimada: {config.demora_min} min.</p>
          </section>
        )}

        {/* Pago */}
        <section className="space-y-3">
          <h3 className="font-display text-xl text-text-primary">¿Cómo pagás?</h3>
          <div className="space-y-2" role="radiogroup" aria-label="Medio de pago">
            {medios.map((m) => {
              const Icon = m.icon;
              const activo = medio === m.key;
              const bloqueo = pagoBloqueado(m.key);
              return (
                <button
                  key={m.key}
                  type="button"
                  role="radio"
                  aria-checked={activo}
                  disabled={!!bloqueo}
                  onClick={() => setMedio(m.key)}
                  className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left transition-all disabled:opacity-45 ${
                    activo ? 'border-gold/70 bg-gold/[0.10] text-text-primary ring-1 ring-gold/40' : 'border-border hover:border-border-strong'
                  }`}
                >
                  <Icon className={`h-5 w-5 ${activo ? 'text-gold' : 'text-gold-dark'}`} />
                  <span className="flex-1">
                    <span className="block text-[15px] font-semibold">{m.label}</span>
                    <span className={`block text-xs ${activo ? 'text-text-secondary' : 'text-text-muted'}`}>
                      {bloqueo ? `No disponible: ${bloqueo.nombre} no se paga así` : m.detalle}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
          {medio === 'efectivo' && (
            <Campo label="¿Con cuánto pagás? (opcional)" hint="Así el cadete lleva el cambio justo.">
              <input
                value={pagaCon ? Number(pagaCon.replace(/\D/g, '')).toLocaleString('es-AR') : ''}
                onChange={(e) => setPagaCon(e.target.value.replace(/\D/g, '').slice(0, 9))}
                inputMode="numeric"
                placeholder={`Ej: ${(Math.ceil(tot.total / 10000) * 10000).toLocaleString('es-AR')}`}
                className={inputCls}
              />
            </Campo>
          )}
        </section>

        {/* Cupón */}
        <section className="space-y-2">
          {cupon ? (
            <div className="flex items-center justify-between rounded-2xl border border-gold/40 bg-gold/[0.08] px-4 py-3">
              <span className="flex items-center gap-2 text-sm">
                <Tag className="h-4 w-4 text-gold-dark" />
                <span>
                  <strong className="text-text-primary">{cupon.codigo}</strong>
                  <span className="block text-xs text-text-muted">
                    {cuponNoAplica ? `Aplica desde ${formatPesos(cupon.minimo)}` : cupon.descripcion || 'Cupón aplicado'}
                  </span>
                </span>
              </span>
              <button type="button" onClick={() => setCupon(null)} aria-label="Quitar cupón" className="rounded-full p-1.5 text-text-muted hover:bg-surface">
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="flex gap-2">
              <label htmlFor="rb-cupon" className="sr-only">
                Cupón de descuento
              </label>
              <input
                id="rb-cupon"
                value={cuponTexto}
                onChange={(e) => setCuponTexto(e.target.value.toUpperCase())}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), aplicarCupon())}
                placeholder="¿Tenés un cupón?"
                className={`${inputCls} flex-1 uppercase`}
              />
              <button
                type="button"
                onClick={aplicarCupon}
                disabled={!cuponTexto.trim() || validandoCupon}
                className="h-12 rounded-2xl border border-border px-4 text-sm font-semibold text-text-primary transition-colors hover:border-gold disabled:opacity-40"
              >
                {validandoCupon ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Aplicar'}
              </button>
            </div>
          )}
          {cuponMsg && <p className="text-xs font-medium text-negative">{cuponMsg}</p>}
        </section>

        {camposVisibles.length > 0 && (
          <section className="space-y-4">
            <h3 className="font-display text-xl text-text-primary">Un par de datos más</h3>
            {camposVisibles.map((c) => (
              <Campo key={c.id} label={`${c.etiqueta}${c.obligatorio ? '' : ' (opcional)'}`}>
                {c.tipo === 'opciones' ? (
                  <select
                    value={camposValores[c.id] || ''}
                    onChange={(e) => setCamposValores((v) => ({ ...v, [c.id]: e.target.value }))}
                    className={inputCls}
                  >
                    <option value="">Elegí una opción</option>
                    {(c.opciones || []).map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    value={camposValores[c.id] || ''}
                    onChange={(e) => setCamposValores((v) => ({ ...v, [c.id]: e.target.value.slice(0, 300) }))}
                    inputMode={c.tipo === 'numero' ? 'decimal' : 'text'}
                    className={inputCls}
                  />
                )}
              </Campo>
            ))}
          </section>
        )}

        <Campo label="Nota para el local (opcional)">
          <textarea
            value={nota}
            onChange={(e) => setNota(e.target.value.replace(/\s*\n\s*/g, ' ').slice(0, 90))}
            maxLength={90}
            rows={2}
            placeholder="Algo que tengamos que saber"
            className="w-full resize-none rounded-2xl border border-border bg-surface-alt px-4 py-3 text-[15px] text-text-primary placeholder:text-text-muted focus:border-gold focus:bg-surface focus:outline-none focus:ring-2 focus:ring-gold/30 focus:ring-2 focus:ring-gold/30"
          />
        </Campo>

        {/* Resumen */}
        <section className="rounded-2xl bg-surface-alt p-4 text-[15px]">
          <div className="flex justify-between py-1">
            <span className="text-text-secondary">Productos</span>
            <span className="tabular-nums">{formatPesos(tot.subtotal)}</span>
          </div>
          {promosAplicadas.map((pr) => (
            <div key={pr.id} className="flex justify-between py-1 text-positive">
              <span className="flex items-center gap-1.5">
                <Sparkles className="h-4 w-4" /> {pr.nombre}
              </span>
              <span className="tabular-nums">−{formatPesos(pr.descuento)}</span>
            </div>
          ))}
          {tot.descuento > 0 && (
            <div className="flex justify-between py-1 text-positive">
              <span>Cupón</span>
              <span className="tabular-nums">−{formatPesos(tot.descuento)}</span>
            </div>
          )}
          {premioElegido && (
            <div className="flex justify-between gap-3 py-1 text-gold-dark">
              <span className="flex min-w-0 items-center gap-1.5">
                <Gift className="h-4 w-4 shrink-0" /> <span className="truncate">Regalo · {premioElegido.nombre}</span>
              </span>
              <span className="shrink-0 font-semibold">Gratis</span>
            </div>
          )}
          {tipo === 'delivery' && (
            <div className="flex justify-between py-1">
              <span className="text-text-secondary">Envío{zona && cot?.ok ? ` · ${cot.km.toLocaleString('es-AR', { maximumFractionDigits: 1 })} km` : ''}</span>
              <span className="tabular-nums">{zona ? (tot.envio === 0 ? 'Gratis' : formatPesos(tot.envio)) : '—'}</span>
            </div>
          )}
          <div className="mt-2 flex justify-between border-t border-border pt-3 text-lg font-semibold">
            <span>Total</span>
            <span className="tabular-nums">{formatPesos(tot.total)}</span>
          </div>
          {tot.faltaParaMinimo > 0 && (
            <p className="mt-2 text-xs text-warning">
              Te faltan {formatPesos(tot.faltaParaMinimo)} para el mínimo de {formatPesos(tot.minimo)}.
            </p>
          )}
        </section>
      </div>
    </Sheet>
  );
}
