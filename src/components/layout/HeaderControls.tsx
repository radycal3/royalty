'use client'

import { Menu, Search } from 'lucide-react'
import { EVT_OPEN_SEARCH, EVT_TOGGLE_NAV } from './Sidebar'
import { CrownMark } from './Brand'

export function MobileMenuButton() {
  return (
    <div className="flex items-center gap-2 lg:hidden">
      <button
        onClick={() => window.dispatchEvent(new Event(EVT_TOGGLE_NAV))}
        aria-label="Abrir menú"
        className="-ml-2 rounded-xl p-2 text-text-secondary transition-colors hover:bg-surface-alt hover:text-text-primary"
      >
        <Menu className="h-5 w-5" />
      </button>
      <CrownMark className="h-6 w-6" />
    </div>
  )
}

export function SearchButton() {
  return (
    <button
      onClick={() => window.dispatchEvent(new Event(EVT_OPEN_SEARCH))}
      aria-label="Buscar"
      className="flex items-center gap-2 rounded-xl border border-border bg-surface px-2.5 py-1.5 text-sm text-text-muted shadow-[0_1px_2px_rgb(21_18_14/0.04)] transition-all hover:border-border-strong hover:text-text-primary sm:pr-2"
    >
      <Search className="h-4 w-4" />
      <span className="hidden md:inline">Buscar</span>
      <kbd className="hidden rounded-md border border-border bg-surface-alt px-1.5 py-0.5 text-[10px] font-semibold md:inline">⌘K</kbd>
    </button>
  )
}
