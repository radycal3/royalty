'use client';

// Piezas chicas compartidas por las pantallas de "Tienda online" del panel.

import { useRef, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, ImagePlus, Loader2, Trash2 } from 'lucide-react';

export function Toggle({
  checked,
  onChange,
  label,
  disabled,
  size = 'md',
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
}) {
  const w = size === 'sm' ? 'h-5 w-9' : 'h-6 w-11';
  const k = size === 'sm' ? 'h-4 w-4' : 'h-5 w-5';
  const t = size === 'sm' ? 'translate-x-4' : 'translate-x-5';
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex ${w} shrink-0 items-center rounded-full p-0.5 transition-colors duration-200 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-gold/25 disabled:opacity-40 ${
        checked ? 'bg-gold-dark' : 'bg-border-strong'
      }`}
    >
      <span className={`${k} rounded-full bg-white shadow transition-transform duration-200 ${checked ? t : 'translate-x-0'}`} />
    </button>
  );
}

export function FilaToggle({
  titulo,
  descripcion,
  checked,
  onChange,
  disabled,
}: {
  titulo: string;
  descripcion?: ReactNode;
  checked: boolean;
  onChange: (v: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium text-text-primary">{titulo}</p>
        {descripcion && <p className="mt-0.5 text-xs leading-relaxed text-text-muted">{descripcion}</p>}
      </div>
      <Toggle checked={checked} onChange={onChange} label={titulo} disabled={disabled} />
    </div>
  );
}

export function SeccionTitulo({ children, accion }: { children: ReactNode; accion?: ReactNode }) {
  return (
    <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
      <h2 className="font-display text-2xl text-text-primary">{children}</h2>
      {accion}
    </div>
  );
}

/** Campo de dinero con separador de miles (guarda número). */
export function InputPesos({
  value,
  onChange,
  placeholder = '0',
  id,
  ariaLabel,
}: {
  value: number | null;
  onChange: (v: number | null) => void;
  placeholder?: string;
  id?: string;
  ariaLabel?: string;
}) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-text-muted">$</span>
      <input
        id={id}
        aria-label={ariaLabel}
        type="text"
        inputMode="numeric"
        value={value == null ? '' : Math.round(value).toLocaleString('es-AR')}
        onChange={(e) => {
          const d = e.target.value.replace(/\D/g, '').slice(0, 10);
          onChange(d ? Number(d) : null);
        }}
        placeholder={placeholder}
        className="w-full rounded-xl border border-border bg-surface py-2.5 pl-7 pr-3.5 text-sm tabular-nums text-text-primary placeholder:text-text-muted transition-all hover:border-border-strong focus:border-gold focus:outline-none focus:ring-4 focus:ring-gold/15"
      />
    </div>
  );
}

// ─── Compresión de imágenes en el navegador ─────────────────────────────────
// Vercel rechaza cuerpos de más de 4,5 MB, y una foto de celular pesa 5-10 MB.
// Antes de subir: lado largo máx. 1600 px, JPEG ~0,82 (objetivo < 1 MB). Un PNG
// chico con transparencia se deja como está (es un logo). El servidor igual
// valida 5 MB como red de seguridad.

const LADO_MAX = 1600;
const OBJETIVO = 1024 * 1024;

function cargarImagen(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('No se pudo leer la imagen'));
    };
    img.src = url;
  });
}

function tieneTransparencia(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  const { data } = ctx.getImageData(0, 0, w, h);
  for (let i = 3; i < data.length; i += 16) if (data[i] < 250) return true;
  return false;
}

export async function comprimirImagen(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const img = await cargarImagen(file);
    const escala = Math.min(1, LADO_MAX / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * escala));
    const h = Math.max(1, Math.round(img.naturalHeight * escala));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, w, h);

    // PNG con transparencia y liviano (logos): se respeta el formato
    if (file.type === 'image/png' && file.size < 600 * 1024 && escala === 1 && tieneTransparencia(ctx, w, h)) return file;

    // JPEG sobre fondo blanco (si había transparencia, no queda negro)
    const fondo = document.createElement('canvas');
    fondo.width = w;
    fondo.height = h;
    const fctx = fondo.getContext('2d')!;
    fctx.fillStyle = '#ffffff';
    fctx.fillRect(0, 0, w, h);
    fctx.drawImage(canvas, 0, 0);

    const aBlob = (q: number) => new Promise<Blob | null>((res) => fondo.toBlob((b) => res(b), 'image/jpeg', q));
    let calidad = 0.82;
    let blob = await aBlob(calidad);
    while (blob && blob.size > OBJETIVO && calidad > 0.5) {
      calidad -= 0.1;
      blob = await aBlob(calidad);
    }
    if (!blob) return file;
    if (blob.size >= file.size && file.type === 'image/jpeg' && escala === 1) return file;
    const nombre = file.name.replace(/\.[^.]+$/, '') + '.jpg';
    return new File([blob], nombre, { type: 'image/jpeg' });
  } catch {
    return file; // si el navegador no puede, sube el original (el servidor valida tamaño)
  }
}

/** Selector de imagen: vista previa + subir + quitar. `subir` devuelve la URL pública. */
export function SelectorImagen({
  url,
  onChange,
  subir,
  aspecto = 'aspect-[4/3]',
}: {
  url: string | null;
  onChange: (url: string | null) => void;
  subir: (file: File) => Promise<string | null>;
  aspecto?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [subiendo, setSubiendo] = useState(false);
  return (
    <div className="flex items-start gap-4">
      <div className={`relative w-32 shrink-0 overflow-hidden rounded-xl border border-border bg-surface-sunken ${aspecto}`}>
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt="" className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-text-muted">
            <ImagePlus className="h-6 w-6" />
          </div>
        )}
        {subiendo && (
          <div className="absolute inset-0 flex items-center justify-center bg-ink/40">
            <Loader2 className="h-5 w-5 animate-spin text-white" />
          </div>
        )}
      </div>
      <div className="flex flex-col gap-2">
        <button
          type="button"
          onClick={() => ref.current?.click()}
          disabled={subiendo}
          className="inline-flex items-center gap-2 rounded-xl border border-border bg-surface px-3 py-2 text-sm font-medium text-text-primary transition-colors hover:bg-surface-alt disabled:opacity-50"
        >
          <ImagePlus className="h-4 w-4" /> {url ? 'Cambiar foto' : 'Subir foto'}
        </button>
        {url && (
          <button
            type="button"
            onClick={() => onChange(null)}
            className="inline-flex items-center gap-2 rounded-xl px-3 py-2 text-sm text-text-muted transition-colors hover:bg-negative-bg hover:text-negative"
          >
            <Trash2 className="h-4 w-4" /> Quitar
          </button>
        )}
        <p className="text-[11px] text-text-muted">JPG, PNG o WebP · se optimiza sola al subir</p>
        <input
          ref={ref}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="hidden"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setSubiendo(true);
            try {
              const u = await subir(await comprimirImagen(f));
              if (u) onChange(u);
            } finally {
              setSubiendo(false);
            }
          }}
        />
      </div>
    </div>
  );
}

/** Galería de fotos extra: subir varias, reordenar y quitar. */
export function SelectorGaleria({
  urls,
  onChange,
  subir,
  max = 8,
}: {
  urls: string[];
  onChange: (urls: string[]) => void;
  subir: (file: File) => Promise<string | null>;
  max?: number;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [subiendo, setSubiendo] = useState(0);
  const mover = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= urls.length) return;
    const n = [...urls];
    [n[i], n[j]] = [n[j], n[i]];
    onChange(n);
  };
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {urls.map((u, i) => (
          <div key={u + i} className="group relative h-20 w-20 overflow-hidden rounded-xl border border-border bg-surface-sunken">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={u} alt={`Foto ${i + 2}`} className="h-full w-full object-cover" />
            <div className="absolute inset-0 flex items-end justify-between bg-gradient-to-t from-ink/70 to-transparent p-1 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100">
              <button type="button" aria-label="Mover a la izquierda" onClick={() => mover(i, -1)} className="rounded-md p-0.5 text-white hover:bg-white/20">
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <button type="button" aria-label="Quitar foto" onClick={() => onChange(urls.filter((_, k) => k !== i))} className="rounded-md p-0.5 text-white hover:bg-white/20">
                <Trash2 className="h-3.5 w-3.5" />
              </button>
              <button type="button" aria-label="Mover a la derecha" onClick={() => mover(i, 1)} className="rounded-md p-0.5 text-white hover:bg-white/20">
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ))}
        {Array.from({ length: subiendo }).map((_, i) => (
          <div key={`s${i}`} className="flex h-20 w-20 items-center justify-center rounded-xl border border-border bg-surface-sunken">
            <Loader2 className="h-5 w-5 animate-spin text-text-muted" />
          </div>
        ))}
        {urls.length + subiendo < max && (
          <button
            type="button"
            onClick={() => ref.current?.click()}
            className="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-border text-[11px] text-text-muted transition-colors hover:border-gold hover:text-text-primary"
          >
            <ImagePlus className="h-5 w-5" /> Agregar
          </button>
        )}
      </div>
      <input
        ref={ref}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={async (e) => {
          const files = Array.from(e.target.files || []).slice(0, Math.max(0, max - urls.length));
          e.target.value = '';
          if (!files.length) return;
          setSubiendo(files.length);
          const nuevas: string[] = [];
          for (const f of files) {
            const u = await subir(await comprimirImagen(f));
            if (u) nuevas.push(u);
            setSubiendo((n) => Math.max(0, n - 1));
          }
          if (nuevas.length) onChange([...urls, ...nuevas]);
        }}
      />
    </div>
  );
}

export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return (
    <textarea
      {...props}
      className={`w-full rounded-xl border border-border bg-surface px-3.5 py-2.5 text-sm text-text-primary placeholder:text-text-muted transition-all hover:border-border-strong focus:border-gold focus:outline-none focus:ring-4 focus:ring-gold/15 ${props.className ?? ''}`}
    />
  );
}
