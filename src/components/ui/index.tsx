'use client'

import { ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { X, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react'

// API pública (compatibilidad con todas las pantallas existentes):
//   SidePanel, Field, Input, Select, Button, Badge, EmptyState, Tabs, useToast
// Nuevos: Card, PageHeader, StatCard, Skeleton, Modal, Kbd
//
// Badge usa prop "color" (green/yellow/red/gray/gold), NO "variant".
// Button usa "variant" (primary/secondary/danger/ghost/gold) y "size" (sm/md/lg).

// ─── Tabs (con indicador deslizante) ───

export function Tabs({
  tabs,
  activeTab,
  onChange,
}: {
  tabs: { key: string; label: string }[]
  activeTab: string
  onChange: (key: string) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null)

  useLayoutEffect(() => {
    const el = ref.current?.querySelector<HTMLButtonElement>(`[data-key="${CSS.escape(activeTab)}"]`)
    if (el) setPill({ left: el.offsetLeft, width: el.offsetWidth })
  }, [activeTab, tabs.length])

  return (
    <div ref={ref} className="relative flex gap-1 bg-surface-sunken/70 rounded-xl p-1 w-fit max-w-full overflow-x-auto">
      {pill && (
        <span
          aria-hidden
          className="absolute top-1 bottom-1 rounded-lg bg-surface shadow-[0_1px_3px_rgb(21_18_14/0.10)] transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ left: pill.left, width: pill.width }}
        />
      )}
      {tabs.map((t) => (
        <button
          key={t.key}
          data-key={t.key}
          onClick={() => onChange(t.key)}
          className={`relative z-10 whitespace-nowrap px-4 py-2 text-sm font-medium rounded-lg transition-colors ${
            activeTab === t.key ? 'text-text-primary' : 'text-text-secondary hover:text-text-primary'
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

// ─── Hook: montar/desmontar con animación de salida ───

function usePresence(open: boolean, ms = 260) {
  const [render, setRender] = useState(open)
  const [visible, setVisible] = useState(open)
  useEffect(() => {
    if (open) {
      setRender(true)
      const id = requestAnimationFrame(() => requestAnimationFrame(() => setVisible(true)))
      return () => cancelAnimationFrame(id)
    }
    setVisible(false)
    const t = setTimeout(() => setRender(false), ms)
    return () => clearTimeout(t)
  }, [open, ms])
  return { render, visible }
}

// Bloqueo de scroll con contador global: con overlays anidados (Modal sobre
// SidePanel) que se cierran juntos, guardar/restaurar el "prev" de cada uno
// dejaba el body en overflow:hidden y la rueda del mouse dejaba de andar.
let scrollLocks = 0
function lockScroll() {
  scrollLocks++
  document.body.style.overflow = 'hidden'
}
function unlockScroll() {
  scrollLocks = Math.max(0, scrollLocks - 1)
  if (scrollLocks === 0) document.body.style.overflow = ''
}

function useEscape(active: boolean, onClose: () => void) {
  const cb = useRef(onClose)
  cb.current = onClose
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cb.current()
    }
    window.addEventListener('keydown', onKey)
    lockScroll()
    return () => {
      window.removeEventListener('keydown', onKey)
      unlockScroll()
    }
  }, [active])
}

// ─── Side Panel ───

export function SidePanel({
  open,
  onClose,
  title,
  children,
  subtitle,
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  subtitle?: string
}) {
  const { render, visible } = usePresence(open, 320)
  useEscape(open, onClose)
  if (!render) return null
  return (
    <div className="fixed inset-0 z-50 flex justify-end print:hidden" role="dialog" aria-modal="true" aria-label={title}>
      <div
        className={`absolute inset-0 bg-ink/30 backdrop-blur-[2px] transition-opacity duration-300 ${visible ? 'opacity-100' : 'opacity-0'}`}
        onClick={onClose}
      />
      <div
        className={`relative w-full sm:max-w-lg bg-surface sm:border-l border-border shadow-[var(--shadow-pop)] overflow-y-auto transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          visible ? 'translate-x-0' : 'translate-x-full'
        }`}
      >
        <div className="sticky top-0 bg-surface/90 backdrop-blur-md border-b border-border px-6 py-4 flex items-start justify-between gap-4 z-10">
          <div className="min-w-0">
            <h2 className="font-display text-2xl leading-tight text-text-primary">{title}</h2>
            {subtitle && <p className="text-sm text-text-muted mt-0.5">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            aria-label="Cerrar"
            className="p-2 -mr-2 rounded-lg hover:bg-surface-alt text-text-muted hover:text-text-primary transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="p-6">{children}</div>
      </div>
    </div>
  )
}

// ─── Modal (confirmaciones) ───

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  tone = 'default',
}: {
  open: boolean
  onClose: () => void
  title: string
  children?: ReactNode
  footer?: ReactNode
  tone?: 'default' | 'danger'
}) {
  const { render, visible } = usePresence(open, 200)
  useEscape(open, onClose)
  if (!render) return null
  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-4 print:hidden" role="dialog" aria-modal="true" aria-label={title}>
      <div
        className={`absolute inset-0 bg-ink/35 backdrop-blur-[2px] transition-opacity duration-200 ${visible ? 'opacity-100' : 'opacity-0'}`}
        onClick={onClose}
      />
      <div
        className={`relative w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-[var(--shadow-pop)] transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          visible ? 'opacity-100 scale-100 translate-y-0' : 'opacity-0 scale-95 translate-y-2'
        }`}
      >
        <div className="flex items-start gap-3">
          {tone === 'danger' && (
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-negative-bg text-negative">
              <AlertCircle className="h-5 w-5" />
            </span>
          )}
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-semibold text-text-primary">{title}</h3>
            {children && <div className="mt-2 text-sm text-text-secondary leading-relaxed">{children}</div>}
          </div>
        </div>
        {footer && <div className="mt-6 flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  )
}

// ─── Form Field ───

export function Field({
  label,
  children,
  hint,
  error,
}: {
  label: string
  children: ReactNode
  hint?: string
  error?: string
}) {
  return (
    <div>
      <label className="block text-[13px] font-medium text-text-secondary mb-1.5">{label}</label>
      {children}
      {hint && <p className="text-xs text-text-muted mt-1.5 leading-relaxed">{hint}</p>}
      {error && <p className="text-xs text-negative mt-1.5">{error}</p>}
    </div>
  )
}

const controlBase =
  'w-full px-3.5 py-2.5 rounded-xl border border-border bg-surface text-text-primary placeholder:text-text-muted shadow-[inset_0_1px_1px_rgb(21_18_14/0.03)] hover:border-border-strong focus:outline-none focus:ring-4 focus:ring-gold/15 focus:border-gold transition-all text-sm'

// ─── Input ───

export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={`${controlBase} ${props.className ?? ''}`} />
}

// ─── Select ───

export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement> & { children: ReactNode }) {
  return (
    <select {...props} className={`${controlBase} pr-9 ${props.className ?? ''}`}>
      {props.children}
    </select>
  )
}

// ─── Button ───

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  children,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'gold'
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
  children: ReactNode
}) {
  const base =
    'relative font-medium rounded-xl transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] disabled:opacity-45 disabled:cursor-not-allowed inline-flex items-center justify-center gap-2 active:scale-[0.97] select-none whitespace-nowrap'
  const sizes = { sm: 'px-3 py-1.5 text-xs', md: 'px-4 py-2.5 text-sm', lg: 'px-6 py-3 text-[15px]' }
  const variants = {
    primary:
      'bg-ink text-white shadow-[0_1px_2px_rgb(21_18_14/0.2),inset_0_1px_0_rgb(255_255_255/0.08)] hover:bg-ink-soft hover:shadow-[0_8px_20px_-8px_rgb(21_18_14/0.45)]',
    gold:
      'bg-gradient-to-b from-[#d9b560] to-[#b8903b] text-ink shadow-[0_1px_2px_rgb(21_18_14/0.15),inset_0_1px_0_rgb(255_255_255/0.35)] hover:brightness-105 hover:shadow-[0_8px_22px_-8px_rgb(184_144_59/0.6)]',
    secondary:
      'bg-surface text-text-primary border border-border shadow-[0_1px_2px_rgb(21_18_14/0.04)] hover:border-border-strong hover:bg-surface-alt',
    danger: 'bg-negative text-white hover:brightness-110 hover:shadow-[0_8px_20px_-8px_rgb(194_49_43/0.5)]',
    ghost: 'text-text-secondary hover:text-text-primary hover:bg-surface-sunken/70',
  }
  return (
    <button
      {...props}
      disabled={props.disabled || loading}
      className={`${base} ${sizes[size]} ${variants[variant]} ${props.className ?? ''}`}
    >
      {loading && <Loader2 className="w-4 h-4 animate-spin" />}
      {children}
    </button>
  )
}

// ─── Badge ───

export function Badge({
  children,
  color = 'gray',
}: {
  children: ReactNode
  color?: 'gray' | 'green' | 'red' | 'yellow' | 'gold'
}) {
  const colors = {
    gray: 'bg-surface-sunken text-text-secondary ring-border',
    green: 'bg-positive-bg text-positive ring-positive/15',
    red: 'bg-negative-bg text-negative ring-negative/15',
    yellow: 'bg-warning-bg text-warning ring-warning/15',
    gold: 'bg-gold-bg text-brand ring-gold/30',
  }
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full ring-1 ring-inset ${colors[color]}`}>
      {children}
    </span>
  )
}

// ─── Kbd ───

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-border bg-surface px-1.5 font-sans text-[10px] font-semibold text-text-muted shadow-[0_1px_0_rgb(21_18_14/0.06)]">
      {children}
    </kbd>
  )
}

// ─── Empty State ───

export function EmptyState({
  message,
  title,
  description,
  icon,
  action,
}: {
  message?: string
  title?: string
  description?: string
  icon?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="text-center py-14 px-6 animate-fade-in">
      {icon && (
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-gold-bg text-gold-dark ring-1 ring-inset ring-gold/25 [&_svg]:h-6 [&_svg]:w-6">
          {icon}
        </div>
      )}
      {title && <p className="font-display text-xl text-text-primary">{title}</p>}
      {description && <p className="text-sm text-text-muted mt-1.5 max-w-sm mx-auto leading-relaxed">{description}</p>}
      {message && <p className="text-sm text-text-muted">{message}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  )
}

// ─── Card ───

export function Card({
  children,
  className = '',
  padded = true,
}: {
  children: ReactNode
  className?: string
  padded?: boolean
}) {
  return (
    <div className={`rounded-2xl border border-border bg-surface ${padded ? 'p-5 sm:p-6' : ''} ${className}`}>
      {children}
    </div>
  )
}

// ─── Page Header ───

export function PageHeader({
  title,
  eyebrow,
  description,
  actions,
}: {
  title: string
  eyebrow?: string
  description?: ReactNode
  actions?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between animate-fade-up">
      <div className="min-w-0">
        {eyebrow && (
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-gold-dark">{eyebrow}</p>
        )}
        <h1 className="text-[2rem] sm:text-[2.25rem] text-text-primary">{title}</h1>
        {description && <p className="mt-2 text-sm text-text-secondary max-w-2xl leading-relaxed">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

// ─── Stat Card ───

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'default',
  emphasis = false,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon?: ReactNode
  tone?: 'default' | 'positive' | 'negative' | 'gold'
  emphasis?: boolean
}) {
  const toneText = {
    default: 'text-text-primary',
    positive: 'text-positive',
    negative: 'text-negative',
    gold: 'text-brand',
  }[tone]
  if (emphasis) {
    return (
      <div className="relative overflow-hidden rounded-2xl bg-ink p-5 text-white shadow-[var(--shadow-card-hover)]">
        <div className="pointer-events-none absolute -right-10 -top-10 h-36 w-36 rounded-full bg-gold/20 blur-2xl" />
        <div className="relative flex items-center justify-between">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-white/55">{label}</p>
          {icon && <span className="text-gold">{icon}</span>}
        </div>
        <p className="relative mt-2 text-[28px] font-semibold tracking-tight tabular-nums">{value}</p>
        {hint && <div className="relative mt-1 text-xs text-white/55">{hint}</div>}
      </div>
    )
  }
  return (
    <div className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-text-muted">{label}</p>
        {icon && <span className="text-gold-dark">{icon}</span>}
      </div>
      <p className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums ${toneText}`}>{value}</p>
      {hint && <div className="mt-1 text-xs text-text-muted">{hint}</div>}
    </div>
  )
}

// ─── Skeleton ───

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} />
}

// ─── Toast ───
// const { show, Toast } = useToast(); — <Toast /> debe montarse en el JSX.

type ToastState = { id: number; message: string; type: 'success' | 'error' }

export function useToast() {
  const [toast, setToast] = useState<ToastState | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const seq = useRef(0)

  const show = useCallback((message: string, type: 'success' | 'error' = 'success') => {
    if (timer.current) clearTimeout(timer.current)
    seq.current += 1
    setToast({ id: seq.current, message, type })
    timer.current = setTimeout(() => setToast(null), type === 'error' ? 5000 : 3200)
  }, [])

  const Toast = useCallback(
    function Toast() {
      if (!toast) return null
      const ok = toast.type === 'success'
      return (
        <div
          role="status"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 sm:left-auto sm:right-6 sm:translate-x-0 z-[70] print:hidden"
        >
          <div
            key={toast.id}
            className="animate-toast-in flex max-w-[92vw] sm:max-w-md items-start gap-3 rounded-2xl bg-ink px-4 py-3 text-sm text-white shadow-[var(--shadow-pop)] ring-1 ring-white/10"
          >
            {ok ? (
              <CheckCircle2 className="mt-0.5 h-[18px] w-[18px] shrink-0 text-gold" />
            ) : (
              <AlertCircle className="mt-0.5 h-[18px] w-[18px] shrink-0 text-[#f08a84]" />
            )}
            <span className="leading-snug">{toast.message}</span>
            <button onClick={() => setToast(null)} aria-label="Cerrar aviso" className="-mr-1 ml-1 rounded-md p-0.5 text-white/50 hover:text-white">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )
    },
    [toast]
  )

  return { show, Toast }
}
