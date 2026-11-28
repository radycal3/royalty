'use client';

// Conexión directa con la impresora térmica desde el navegador (como Pedix):
//   - USB (WebUSB): impresoras USB "de verdad" (no las que Windows tomó como
//     impresora del sistema; en Windows puede hacer falta el driver WinUSB con Zadig).
//   - Serie (Web Serial): USB-serie / RS232, y Bluetooth clásico emparejado
//     como puerto COM en Windows.
//   - Bluetooth (Web Bluetooth, BLE): las portátiles de 58 mm.
// Funciona en Chrome y Edge de escritorio y en Chrome de Android. No en
// iPhone/iPad ni en Safari/Firefox: ahí queda la impresión por el navegador.
//
// Se recuerda el dispositivo elegido en este navegador y se reconecta solo al
// abrir el centro de pedidos (USB y serie; Bluetooth requiere tocar "Conectar"
// una vez por sesión en la mayoría de los navegadores).

export type TipoConexion = 'usb' | 'serial' | 'bluetooth';

export type ConfigImpresora = {
  tipo: TipoConexion | null;
  ancho: 58 | 80;
  copias: number;
  baudios: number;
  tabla: 'pc858' | 'pc850';
  cajon: boolean; // abrir cajón al imprimir ticket
  dispositivo: { vendorId?: number; productId?: number; nombre?: string } | null;
};

export type EstadoImpresora = {
  conectada: boolean;
  tipo: TipoConexion | null;
  nombre: string | null;
  error: string | null;
};

const CLAVE = 'rb_impresora_v1';
const DEFECTO: ConfigImpresora = { tipo: null, ancho: 58, copias: 1, baudios: 9600, tabla: 'pc858', cajon: false, dispositivo: null };

const BLE_SERVICIOS = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ae30-0000-1000-8000-00805f9b34fb',
];

const nav = (): any => (typeof navigator === 'undefined' ? {} : navigator);

export function soporte() {
  const n = nav();
  return { usb: !!n.usb, serial: !!n.serial, bluetooth: !!n.bluetooth };
}

export function leerConfig(): ConfigImpresora {
  try {
    return { ...DEFECTO, ...(JSON.parse(localStorage.getItem(CLAVE) || '{}') as Partial<ConfigImpresora>) };
  } catch {
    return { ...DEFECTO };
  }
}

export function guardarConfig(c: Partial<ConfigImpresora>) {
  const nueva = { ...leerConfig(), ...c };
  try {
    localStorage.setItem(CLAVE, JSON.stringify(nueva));
  } catch {
    /* sin almacenamiento */
  }
  return nueva;
}

// ─── Estado compartido (una conexión por pestaña) ──────────────────────────

type Escritor = { escribir: (b: Uint8Array) => Promise<void>; cerrar: () => Promise<void>; nombre: string };

let escritor: Escritor | null = null;
let estado: EstadoImpresora = { conectada: false, tipo: null, nombre: null, error: null };
const oyentes = new Set<(e: EstadoImpresora) => void>();

function emitir(parcial: Partial<EstadoImpresora>) {
  estado = { ...estado, ...parcial };
  for (const o of oyentes) o(estado);
}

export function estadoActual(): EstadoImpresora {
  return estado;
}

export function suscribir(fn: (e: EstadoImpresora) => void): () => void {
  oyentes.add(fn);
  fn(estado);
  return () => oyentes.delete(fn);
}

export function conectada() {
  return !!escritor;
}

// ─── USB ───────────────────────────────────────────────────────────────────

async function abrirUsb(device: any): Promise<Escritor> {
  await device.open();
  if (device.configuration === null) await device.selectConfiguration(1);
  let iface: any = null;
  let endpoint: any = null;
  for (const i of device.configuration.interfaces) {
    for (const alt of i.alternates) {
      const ep = alt.endpoints.find((e: any) => e.direction === 'out' && e.type === 'bulk');
      if (ep) {
        iface = i;
        endpoint = ep;
        break;
      }
    }
    if (endpoint) break;
  }
  if (!iface || !endpoint) throw new Error('La impresora USB no tiene una salida de datos compatible');
  await device.claimInterface(iface.interfaceNumber);
  return {
    nombre: device.productName || 'Impresora USB',
    async escribir(b) {
      for (let i = 0; i < b.length; i += 8192) await device.transferOut(endpoint.endpointNumber, b.slice(i, i + 8192));
    },
    async cerrar() {
      try {
        await device.close();
      } catch {
        /* ya cerrada */
      }
    },
  };
}

// ─── Serie ─────────────────────────────────────────────────────────────────

async function abrirSerial(port: any, baudios: number): Promise<Escritor> {
  if (!port.writable) await port.open({ baudRate: baudios });
  const info = port.getInfo?.() || {};
  return {
    nombre: info.usbVendorId ? `Puerto serie (${info.usbVendorId.toString(16)})` : 'Puerto serie',
    async escribir(b) {
      const w = port.writable.getWriter();
      try {
        await w.write(b);
      } finally {
        w.releaseLock();
      }
    },
    async cerrar() {
      try {
        await port.close();
      } catch {
        /* ya cerrado */
      }
    },
  };
}

// ─── Bluetooth (BLE) ───────────────────────────────────────────────────────

async function abrirBluetooth(device: any): Promise<Escritor> {
  const server = await device.gatt.connect();
  let car: any = null;
  for (const uuid of BLE_SERVICIOS) {
    try {
      const svc = await server.getPrimaryService(uuid);
      const chars = await svc.getCharacteristics();
      car = chars.find((c: any) => c.properties.writeWithoutResponse || c.properties.write);
      if (car) break;
    } catch {
      /* este servicio no está */
    }
  }
  if (!car) throw new Error('No encontré cómo enviarle datos a esa impresora Bluetooth');
  const sinRespuesta = !!car.properties.writeWithoutResponse;
  return {
    nombre: device.name || 'Impresora Bluetooth',
    async escribir(b) {
      for (let i = 0; i < b.length; i += 180) {
        const trozo = b.slice(i, i + 180);
        if (sinRespuesta && car.writeValueWithoutResponse) {
          await car.writeValueWithoutResponse(trozo);
          await new Promise((r) => setTimeout(r, 18)); // no saturar el buffer
        } else {
          await car.writeValue(trozo);
        }
      }
    },
    async cerrar() {
      try {
        device.gatt.disconnect();
      } catch {
        /* ya desconectada */
      }
    },
  };
}

// ─── API ───────────────────────────────────────────────────────────────────

function mensajeError(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e);
  if (/No device selected|cancel|chooser/i.test(m)) return 'No se eligió ninguna impresora';
  if (/Access denied|claimInterface|Unable to claim/i.test(m))
    return 'La compu ya tiene esta impresora instalada y no la suelta. No hace falta conectarla acá: dejá la conexión directa sin usar y las comandas se imprimen igual por la impresora instalada (desde la ventana de impresión).';
  if (/already open/i.test(m)) return 'El puerto ya está abierto en otra pestaña';
  return m || 'No se pudo conectar';
}

/** Pide al usuario elegir la impresora (requiere un clic) y conecta. */
export async function conectar(tipo: TipoConexion): Promise<EstadoImpresora> {
  const cfg = leerConfig();
  const n = nav();
  try {
    await desconectar(false);
    if (tipo === 'usb') {
      if (!n.usb) throw new Error('Este navegador no permite USB directo');
      const d = await n.usb.requestDevice({ filters: [] });
      escritor = await abrirUsb(d);
      guardarConfig({ tipo, dispositivo: { vendorId: d.vendorId, productId: d.productId, nombre: d.productName } });
    } else if (tipo === 'serial') {
      if (!n.serial) throw new Error('Este navegador no permite puertos serie');
      const port = await n.serial.requestPort();
      escritor = await abrirSerial(port, cfg.baudios);
      const info = port.getInfo?.() || {};
      guardarConfig({ tipo, dispositivo: { vendorId: info.usbVendorId, productId: info.usbProductId } });
    } else {
      if (!n.bluetooth) throw new Error('Este navegador no permite Bluetooth');
      const d = await n.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BLE_SERVICIOS });
      escritor = await abrirBluetooth(d);
      guardarConfig({ tipo, dispositivo: { nombre: d.name } });
    }
    emitir({ conectada: true, tipo, nombre: escritor.nombre, error: null });
  } catch (e) {
    escritor = null;
    emitir({ conectada: false, tipo, nombre: null, error: mensajeError(e) });
  }
  return estado;
}

/** Reconecta sin preguntar a la impresora ya autorizada en este navegador. */
export async function reconectar(): Promise<EstadoImpresora> {
  if (escritor) return estado;
  const cfg = leerConfig();
  const n = nav();
  if (!cfg.tipo) return estado;
  try {
    if (cfg.tipo === 'usb' && n.usb) {
      const lista: any[] = await n.usb.getDevices();
      const d =
        lista.find((x) => x.vendorId === cfg.dispositivo?.vendorId && x.productId === cfg.dispositivo?.productId) ?? (lista.length === 1 ? lista[0] : null);
      if (d) escritor = await abrirUsb(d);
    } else if (cfg.tipo === 'serial' && n.serial) {
      const lista: any[] = await n.serial.getPorts();
      const p = lista.find((x) => (x.getInfo?.() || {}).usbVendorId === cfg.dispositivo?.vendorId) ?? (lista.length === 1 ? lista[0] : null);
      if (p) escritor = await abrirSerial(p, cfg.baudios);
    } else if (cfg.tipo === 'bluetooth' && n.bluetooth?.getDevices) {
      const lista: any[] = await n.bluetooth.getDevices();
      const d = lista.find((x) => x.name === cfg.dispositivo?.nombre);
      if (d) escritor = await abrirBluetooth(d);
    }
    if (escritor) emitir({ conectada: true, tipo: cfg.tipo, nombre: escritor.nombre, error: null });
  } catch (e) {
    escritor = null;
    emitir({ conectada: false, tipo: cfg.tipo, nombre: null, error: mensajeError(e) });
  }
  return estado;
}

export async function desconectar(olvidar = true) {
  const e = escritor;
  escritor = null;
  if (e) await e.cerrar();
  if (olvidar) guardarConfig({ tipo: null, dispositivo: null });
  emitir({ conectada: false, nombre: null, error: null, ...(olvidar ? { tipo: null } : {}) });
}

/** Envía bytes ESC/POS. Si se cortó la conexión, intenta reconectar una vez. */
export async function enviar(bytes: Uint8Array): Promise<{ ok: true } | { ok: false; mensaje: string }> {
  if (!escritor) await reconectar();
  if (!escritor) return { ok: false, mensaje: 'No hay impresora conectada' };
  try {
    await escritor.escribir(bytes);
    return { ok: true };
  } catch (e) {
    // Reintento tras reconectar (ej. se apagó y prendió la impresora)
    escritor = null;
    await reconectar();
    if (escritor) {
      try {
        await (escritor as Escritor).escribir(bytes);
        return { ok: true };
      } catch {
        /* cae al error */
      }
    }
    emitir({ conectada: false, error: mensajeError(e) });
    return { ok: false, mensaje: 'Se perdió la conexión con la impresora. Revisá que esté prendida y volvé a conectar.' };
  }
}
