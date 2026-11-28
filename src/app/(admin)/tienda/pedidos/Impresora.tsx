'use client';

// Impresora térmica conectada directo (ESC/POS) y helper para imprimir un
// pedido: si hay impresora conectada en este navegador imprime al instante;
// si no, abre la versión para imprimir desde el navegador.

import { useEffect, useState } from 'react';
import { Bluetooth, Cable, Printer, Usb } from 'lucide-react';
import { Button, Modal } from '@/components/ui';
import {
  conectar,
  desconectar,
  guardarConfig,
  leerConfig,
  reconectar,
  soporte,
  suscribir,
  type ConfigImpresora,
  type EstadoImpresora,
  type TipoConexion,
} from '@/lib/impresion/impresora';
import { comanda, imprimirDirecto, paginaPrueba, ticket, type PedidoImprimible } from '@/lib/impresion/formatos';

export type FormatoImpresion = 'comanda' | 'ticket';

export function useImpresora() {
  const [estado, setEstado] = useState<EstadoImpresora>({ conectada: false, tipo: null, nombre: null, error: null });
  useEffect(() => {
    const quitar = suscribir(setEstado);
    reconectar();
    return () => {
      quitar();
    };
  }, []);
  return estado;
}

/**
 * Imprime un pedido. Devuelve 'directo' si salió por la térmica conectada,
 * 'navegador' si abrió la página de impresión.
 */
export async function imprimirPedido(
  p: PedidoImprimible & { id: string },
  formato: FormatoImpresion,
  tienda: string,
  ventana?: Window | null
): Promise<{ via: 'directo' | 'navegador'; error?: string }> {
  const { conectada } = await import('@/lib/impresion/impresora');
  if (conectada()) {
    const r = await imprimirDirecto(formato === 'ticket' ? ticket(p, tienda) : comanda(p, tienda));
    if (r.ok) {
      if (ventana && !ventana.closed) ventana.close();
      return { via: 'directo' };
    }
    // Si falló la térmica, cae al navegador para no perder la comanda
    abrirPaginaImpresion(p.id, formato, ventana);
    return { via: 'navegador', error: r.mensaje };
  }
  abrirPaginaImpresion(p.id, formato, ventana);
  return { via: 'navegador' };
}

/**
 * Abre la comanda en una ventana INDEPENDIENTE (noopener): así el diálogo de
 * impresión no congela el centro de pedidos y se puede seguir trabajando.
 * `esperar`: la ventana espera un instante a que se guarde el cambio de estado
 * y solo imprime si el pedido llegó (o pasó) a ese estado.
 */
export function abrirPaginaImpresion(id: string, formato: FormatoImpresion, ventana?: Window | null, esperar?: string) {
  const q = new URLSearchParams();
  if (formato === 'ticket') q.set('formato', 'ticket');
  if (esperar) q.set('si', esperar);
  const url = `/tienda/pedidos/${id}/imprimir${q.toString() ? `?${q}` : ''}`;
  if (ventana && !ventana.closed) ventana.close();
  window.open(url, '_blank', 'noopener,width=420,height=680');
}

const TIPOS: { key: TipoConexion; label: string; desc: string; icon: typeof Usb }[] = [
  { key: 'usb', label: 'USB', desc: 'Impresora enchufada por USB a esta compu', icon: Usb },
  { key: 'serial', label: 'Puerto serie', desc: 'USB-serie, RS232 o Bluetooth emparejado como puerto COM', icon: Cable },
  { key: 'bluetooth', label: 'Bluetooth', desc: 'Impresoras portátiles (BLE), ideal desde el celular', icon: Bluetooth },
];

export function BotonImpresora() {
  const estado = useImpresora();
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <button
        onClick={() => setAbierto(true)}
        className={`flex items-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition-colors ${
          estado.conectada ? 'border-positive/40 bg-positive-bg text-positive' : 'border-border bg-surface text-text-secondary hover:text-text-primary'
        }`}
      >
        <span className={`h-2 w-2 rounded-full ${estado.conectada ? 'bg-positive' : 'bg-text-muted/50'}`} />
        <Printer className="h-4 w-4" />
        {estado.conectada ? 'Impresora' : 'Conectar impresora'}
      </button>
      <ModalImpresora abierto={abierto} onClose={() => setAbierto(false)} estado={estado} />
    </>
  );
}

function ModalImpresora({ abierto, onClose, estado }: { abierto: boolean; onClose: () => void; estado: EstadoImpresora }) {
  const [cfg, setCfg] = useState<ConfigImpresora>(leerConfig());
  const [tipo, setTipo] = useState<TipoConexion>('usb');
  const [conectando, setConectando] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [sop, setSop] = useState({ usb: false, serial: false, bluetooth: false });

  useEffect(() => {
    if (!abierto) return;
    const c = leerConfig();
    setCfg(c);
    if (c.tipo) setTipo(c.tipo);
    setSop(soporte());
    setMsg(null);
  }, [abierto]);

  function cambiar(p: Partial<ConfigImpresora>) {
    setCfg(guardarConfig(p));
  }

  async function onConectar() {
    setConectando(true);
    setMsg(null);
    const e = await conectar(tipo);
    setConectando(false);
    setMsg(e.conectada ? `Conectada: ${e.nombre}` : e.error);
  }

  async function onPrueba() {
    const r = await imprimirDirecto(paginaPrueba());
    setMsg(r.ok ? 'Prueba enviada. Si no salió bien, probá cambiar el ancho o la tabla de caracteres.' : r.mensaje);
  }

  const ningunSoporte = !sop.usb && !sop.serial && !sop.bluetooth;

  return (
    <Modal
      open={abierto}
      onClose={onClose}
      title="Impresora térmica"
      footer={
        <>
          {estado.conectada && (
            <Button variant="ghost" onClick={() => desconectar()}>
              Desconectar
            </Button>
          )}
          <Button variant="secondary" onClick={onPrueba} disabled={!estado.conectada}>
            Imprimir prueba
          </Button>
          <Button variant="gold" onClick={onConectar} loading={conectando} disabled={!sop[tipo]}>
            {estado.conectada ? 'Cambiar impresora' : 'Conectar'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div
          className={`flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm ${
            estado.conectada ? 'bg-positive-bg text-positive' : 'bg-surface-alt text-text-secondary'
          }`}
        >
          <span className={`h-2.5 w-2.5 rounded-full ${estado.conectada ? 'bg-positive' : 'bg-text-muted/50'}`} />
          {estado.conectada ? `Conectada · ${estado.nombre}` : 'Sin impresora: se imprime con el diálogo del navegador'}
        </div>

        {ningunSoporte ? (
          <p className="rounded-xl bg-warning-bg px-3 py-2.5 text-sm text-warning">
            Este navegador no permite conectar impresoras directo. Usá Chrome o Edge en la compu (o Chrome en Android). En iPhone/iPad sigue
            funcionando la impresión normal del navegador.
          </p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-3">
            {TIPOS.map((t) => {
              const Icon = t.icon;
              const ok = sop[t.key];
              return (
                <button
                  key={t.key}
                  disabled={!ok}
                  onClick={() => setTipo(t.key)}
                  className={`rounded-xl border p-3 text-left transition-colors disabled:opacity-40 ${
                    tipo === t.key ? 'border-ink bg-ink text-white' : 'border-border hover:border-border-strong'
                  }`}
                >
                  <Icon className={`h-4 w-4 ${tipo === t.key ? 'text-gold-light' : 'text-gold-dark'}`} />
                  <p className="mt-1.5 text-sm font-semibold">{t.label}</p>
                  <p className={`text-[11px] leading-snug ${tipo === t.key ? 'text-white/70' : 'text-text-muted'}`}>{ok ? t.desc : 'No disponible acá'}</p>
                </button>
              );
            })}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-sm text-text-secondary">
            <span className="mb-1 block text-xs font-medium">Ancho del papel</span>
            <select
              value={cfg.ancho}
              onChange={(e) => cambiar({ ancho: Number(e.target.value) as 58 | 80 })}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:border-gold focus:outline-none"
            >
              <option value={58}>58 mm (32 caracteres)</option>
              <option value={80}>80 mm (48 caracteres)</option>
            </select>
          </label>
          <label className="text-sm text-text-secondary">
            <span className="mb-1 block text-xs font-medium">Copias por impresión</span>
            <select
              value={cfg.copias}
              onChange={(e) => cambiar({ copias: Number(e.target.value) })}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:border-gold focus:outline-none"
            >
              {[1, 2, 3].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {tipo === 'serial' && (
            <label className="text-sm text-text-secondary">
              <span className="mb-1 block text-xs font-medium">Velocidad (baudios)</span>
              <select
                value={cfg.baudios}
                onChange={(e) => cambiar({ baudios: Number(e.target.value) })}
                className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:border-gold focus:outline-none"
              >
                {[9600, 19200, 38400, 115200].map((b) => (
                  <option key={b} value={b}>
                    {b}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="text-sm text-text-secondary">
            <span className="mb-1 block text-xs font-medium">Tabla de caracteres</span>
            <select
              value={cfg.tabla}
              onChange={(e) => cambiar({ tabla: e.target.value as 'pc858' | 'pc850' })}
              className="w-full rounded-xl border border-border bg-surface px-3 py-2 text-sm focus:border-gold focus:outline-none"
            >
              <option value="pc858">PC858 (recomendada)</option>
              <option value="pc850">PC850 (si salen mal los acentos)</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-sm text-text-secondary sm:col-span-2">
            <input type="checkbox" checked={cfg.cajon} onChange={(e) => cambiar({ cajon: e.target.checked })} className="h-4 w-4 accent-[var(--color-gold-dark)]" />
            Abrir el cajón de dinero al imprimir un ticket en efectivo
          </label>
        </div>

        {msg && <p className="rounded-xl bg-surface-alt px-3 py-2 text-sm text-text-secondary">{msg}</p>}
        {estado.error && !msg && <p className="rounded-xl bg-negative-bg px-3 py-2 text-sm text-negative">{estado.error}</p>}

        <p className="text-[11px] leading-snug text-text-muted">
          Funciona en Chrome y Edge de computadora y en Chrome de Android, con impresoras ESC/POS (Epson, Xprinter, 3nStar, Gadnic y la mayoría
          de las térmicas). La conexión se recuerda en este navegador. Si en Windows la impresora USB está instalada como impresora del
          sistema, puede hacer falta el driver WinUSB (Zadig) o usar la opción de puerto serie.
        </p>
      </div>
    </Modal>
  );
}
