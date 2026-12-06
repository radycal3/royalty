'use client';

// Selector de cadete con "+ Nuevo cadete…" al final: si justo viene alguien
// que no está cargado, el tomador lo crea ahí mismo (queda guardado en Equipo)
// y le aparece el link de la app del cadete para mandárselo.

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, MessageCircle, UserPlus } from 'lucide-react';
import { Button, Input, Modal } from '@/components/ui';
import { linkWhatsApp } from '@/lib/tienda/calculo';
import { crearCadeteRapido, linkCadete, type CadeteActivo } from './actions';
import { estadoCadeteTexto, ordenarCadetes } from './ArmarViaje';

const NUEVO = '__nuevo__';
export const UBER = '__uber__';

export function SelectCadete({
  cadetes,
  value,
  onChange,
  vacio,
  className,
  id,
  onUber,
}: {
  cadetes: CadeteActivo[];
  value: string;
  onChange: (id: string) => void;
  /** texto de la opción vacía ("Elegí cadete…", "Sin asignar") */
  vacio: string;
  className?: string;
  id?: string;
  /** si viene, aparece la opción "Uber" (sale sin cadete) */
  onUber?: () => void;
}) {
  // Recién creados que todavía no llegaron en la próxima actualización del tablero
  const [extra, setExtra] = useState<{ id: string; nombre: string }[]>([]);
  const [abierto, setAbierto] = useState(false);
  const lista = ordenarCadetes(cadetes);
  const faltan = extra.filter((e) => !cadetes.some((c) => c.id === e.id));

  return (
    <>
      <select
        id={id}
        aria-label="Cadete"
        value={value}
        onChange={(e) => (e.target.value === NUEVO ? setAbierto(true) : e.target.value === UBER ? onUber?.() : onChange(e.target.value))}
        className={className}
      >
        <option value="">{vacio}</option>
        {lista.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nombre}
            {estadoCadeteTexto(c)}
          </option>
        ))}
        {faltan.map((c) => (
          <option key={c.id} value={c.id}>
            {c.nombre} · nuevo
          </option>
        ))}
        {onUber && <option value={UBER}>Uber (sin cadete)</option>}
        <option value={NUEVO}>+ Nuevo cadete…</option>
      </select>
      {abierto &&
        typeof document !== 'undefined' &&
        createPortal(
          // Fuera de la tarjeta (que se arrastra y abre el detalle al tocarla)
          <div onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
            <ModalNuevoCadete
              open
              onClose={() => setAbierto(false)}
              onCreado={(c) => {
                setExtra((x) => [...x.filter((e) => e.id !== c.id), c]);
                onChange(c.id);
              }}
            />
          </div>,
          document.body
        )}
    </>
  );
}

function ModalNuevoCadete({
  open,
  onClose,
  onCreado,
}: {
  open: boolean;
  onClose: () => void;
  onCreado: (c: { id: string; nombre: string }) => void;
}) {
  const [nombre, setNombre] = useState('');
  const [telefono, setTelefono] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [creado, setCreado] = useState<{ nombre: string; link: string; telefono: string | null; existia: boolean } | null>(null);
  useEffect(() => {
    if (open) {
      setNombre('');
      setTelefono('');
      setError(null);
      setCreado(null);
    }
  }, [open]);

  async function crear() {
    setGuardando(true);
    setError(null);
    try {
      const r = await crearCadeteRapido(nombre, telefono);
      if (!r.ok) {
        setError(r.mensaje);
        return;
      }
      const link = `${window.location.origin}/cadete/${r.token}`;
      setCreado({ nombre: r.nombre, link, telefono: r.telefono, existia: r.existia });
      onCreado({ id: r.id, nombre: r.nombre });
    } catch {
      setError('No se pudo crear. Probá de nuevo.');
    } finally {
      setGuardando(false);
    }
  }


  return (
    <Modal
      open={open}
      onClose={onClose}
      title={creado ? `Listo: ${creado.nombre}` : 'Nuevo cadete'}
      footer={
        creado ? (
          <Button variant="secondary" onClick={onClose}>
            Listo
          </Button>
        ) : (
          <>
            <Button variant="secondary" onClick={onClose}>
              Cancelar
            </Button>
            <Button variant="gold" onClick={crear} loading={guardando} disabled={nombre.trim().length < 2}>
              <UserPlus className="h-4 w-4" /> Crear y asignar
            </Button>
          </>
        )
      }
    >
      {creado ? (
        <div className="space-y-3">
          <p className="text-sm text-text-secondary">
            {creado.existia ? 'Ya estaba cargado: lo reactivamos y quedó asignado.' : 'Quedó guardado y asignado a este pedido.'} Mandale su link para que
            vea sus pedidos y el cliente lo vea moverse:
          </p>
          <BotonesLink nombre={creado.nombre} link={creado.link} telefono={creado.telefono} />
        </div>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (nombre.trim().length >= 2 && !guardando) void crear();
          }}
        >
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-secondary">Nombre</span>
            <Input autoFocus value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={60} placeholder="Ej. Juan Pérez" />
          </label>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-text-secondary">WhatsApp (opcional, para mandarle el link)</span>
            <Input value={telefono} onChange={(e) => setTelefono(e.target.value)} inputMode="tel" placeholder="341 555 1234" />
          </label>
          {error && <p className="rounded-lg bg-negative-bg px-3 py-2 text-sm text-negative">{error}</p>}
          <button type="submit" hidden />
        </form>
      )}
    </Modal>
  );
}

function mensajeLink(nombre: string, link: string) {
  return `¡Hola ${nombre}! Este es tu link de Royalty para llevar los pedidos: ${link}\n\nAbrilo, tocá "Permitir" cuando te pida la ubicación y dejalo abierto mientras repartís.`;
}

/** Link + "Copiar" + "Mandar por WhatsApp" (con el mensaje ya armado). */
function BotonesLink({ nombre, link, telefono, compacto }: { nombre: string; link: string; telefono: string | null; compacto?: boolean }) {
  const [copiado, setCopiado] = useState(false);
  async function copiar() {
    try {
      await navigator.clipboard.writeText(link);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 1800);
    } catch {
      /* sin portapapeles */
    }
  }
  const msg = mensajeLink(nombre, link);
  return (
    <div className="space-y-2">
      {!compacto && <div className="break-all rounded-xl border border-border bg-surface-alt px-3 py-2.5 font-mono text-sm text-text-primary">{link}</div>}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" size={compacto ? 'sm' : undefined} onClick={copiar}>
          {copiado ? <Check className="h-4 w-4 text-positive" /> : <Copy className="h-4 w-4" />}
          {copiado ? 'Copiado' : 'Copiar link'}
        </Button>
        <a
          href={telefono ? linkWhatsApp(telefono, msg) : `https://wa.me/?text=${encodeURIComponent(msg)}`}
          target="_blank"
          rel="noopener noreferrer"
          className={`inline-flex items-center justify-center gap-2 rounded-xl bg-[#1f9d55] font-semibold text-white hover:bg-[#188a49] ${compacto ? 'px-3 py-1.5 text-xs' : 'px-4 py-2 text-sm'}`}
        >
          <MessageCircle className="h-4 w-4" /> {compacto ? 'WhatsApp' : 'Mandar por WhatsApp'}
        </a>
      </div>
    </div>
  );
}

/** Busca (o crea) el link del cadete y lo muestra para mandárselo. */
export function LinkDelCadete({ cadeteId, compacto }: { cadeteId: string; compacto?: boolean }) {
  const [datos, setDatos] = useState<{ nombre: string; link: string; telefono: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    setDatos(null);
    setError(null);
    linkCadete(cadeteId)
      .then((r) => {
        if (!vivo) return;
        if (r.ok) setDatos({ nombre: r.nombre, link: `${window.location.origin}/cadete/${r.token}`, telefono: r.telefono });
        else setError(r.mensaje);
      })
      .catch(() => vivo && setError('No se pudo obtener el link'));
    return () => {
      vivo = false;
    };
  }, [cadeteId]);
  if (error) return <p className="text-xs text-negative">{error}</p>;
  if (!datos) return <p className="text-xs text-text-muted">Buscando el link del cadete…</p>;
  return (
    <div className="rounded-xl border border-gold/40 bg-gold-bg/40 p-3">
      <p className="mb-2 text-sm font-semibold text-text-primary">Mandale el link a {datos.nombre}</p>
      <BotonesLink nombre={datos.nombre} link={datos.link} telefono={datos.telefono} compacto={compacto} />
    </div>
  );
}

/** Ventanita con el link del cadete (al asignarlo desde el detalle). */
export function ModalLinkCadete({ cadeteId, onClose }: { cadeteId: string | null; onClose: () => void }) {
  return (
    <Modal
      open={!!cadeteId}
      onClose={onClose}
      title="Cadete asignado"
      footer={
        <Button variant="secondary" onClick={onClose}>
          Listo
        </Button>
      }
    >
      {cadeteId && <LinkDelCadete cadeteId={cadeteId} />}
    </Modal>
  );
}
