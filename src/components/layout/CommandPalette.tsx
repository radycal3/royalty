'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, CornerDownLeft, Search } from 'lucide-react'
import { navPara } from './nav'
import { EVT_OPEN_SEARCH } from './Sidebar'

// Buscador rápido: ⌘K / Ctrl+K desde cualquier pantalla admin.
// Busca por nombre, descripción y palabras clave (sin acentos).

function normalizar(s: string) {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
}

export default function CommandPalette({ rol }: { rol?: string | null }) {
  const ALL_NAV = navPara(rol)
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [idx, setIdx] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setOpen((v) => !v)
      }
    }
    const onOpen = () => setOpen(true)
    window.addEventListener('keydown', onKey)
    window.addEventListener(EVT_OPEN_SEARCH, onOpen)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener(EVT_OPEN_SEARCH, onOpen)
    }
  }, [])

  useEffect(() => {
    if (open) {
      setQ('')
      setIdx(0)
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [open])

  const resultados = useMemo(() => {
    const t = normalizar(q.trim())
    if (!t) return ALL_NAV
    const palabras = t.split(/\s+/)
    return ALL_NAV.map((item) => {
      const hay = normalizar(`${item.label} ${item.description} ${item.keywords ?? ''}`)
      const ok = palabras.every((p) => hay.includes(p))
      const score = normalizar(item.label).startsWith(t) ? 2 : normalizar(item.label).includes(t) ? 1 : 0
      return { item, ok, score }
    })
      .filter((r) => r.ok)
      .sort((a, b) => b.score - a.score)
      .map((r) => r.item)
  }, [q])

  useEffect(() => setIdx(0), [q])

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-idx="${idx}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [idx])

  function ir(href: string) {
    setOpen(false)
    router.push(href)
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center px-4 pt-[12vh] print:hidden" role="dialog" aria-modal="true" aria-label="Buscar">
      <div className="absolute inset-0 bg-ink/40 backdrop-blur-sm animate-fade-in" onClick={() => setOpen(false)} />
      <div className="relative w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--shadow-pop)] animate-scale-in">
        <div className="flex items-center gap-3 border-b border-border px-4">
          <Search className="h-5 w-5 text-text-muted" />
          <input
            ref={inputRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setIdx((i) => Math.min(i + 1, resultados.length - 1))
              } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setIdx((i) => Math.max(i - 1, 0))
              } else if (e.key === 'Enter' && resultados[idx]) {
                ir(resultados[idx].href)
              } else if (e.key === 'Escape') {
                setOpen(false)
              }
            }}
            placeholder="¿A dónde vamos? (cadetes, gastos, margen…)"
            className="h-14 flex-1 bg-transparent text-[15px] text-text-primary placeholder:text-text-muted focus:outline-none focus-visible:outline-none"
          />
          <kbd className="rounded-md border border-border px-1.5 py-0.5 text-[10px] font-semibold text-text-muted">ESC</kbd>
        </div>
        <div ref={listRef} className="max-h-[52vh] overflow-y-auto p-2">
          {resultados.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm text-text-muted">Nada con “{q}”.</p>
          ) : (
            resultados.map((item, i) => {
              const Icon = item.icon
              const activo = i === idx
              return (
                <button
                  key={item.href}
                  data-idx={i}
                  onMouseEnter={() => setIdx(i)}
                  onClick={() => ir(item.href)}
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
                    activo ? 'bg-gold-bg' : 'hover:bg-surface-alt'
                  }`}
                >
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ring-1 ring-inset transition-colors ${
                      activo ? 'bg-ink text-gold ring-ink' : 'bg-surface-alt text-text-secondary ring-border'
                    }`}
                  >
                    <Icon className="h-[18px] w-[18px]" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-text-primary">{item.label}</span>
                    <span className="block truncate text-xs text-text-muted">{item.description}</span>
                  </span>
                  {activo ? (
                    <CornerDownLeft className="h-4 w-4 text-gold-dark" />
                  ) : (
                    <ArrowRight className="h-4 w-4 text-text-muted/50" />
                  )}
                </button>
              )
            })
          )}
        </div>
        <div className="flex items-center gap-4 border-t border-border bg-surface-alt/60 px-4 py-2 text-[11px] text-text-muted">
          <span>↑↓ moverse</span>
          <span>↵ abrir</span>
          <span className="ml-auto">⌘K para abrir desde cualquier lado</span>
        </div>
      </div>
    </div>
  )
}
