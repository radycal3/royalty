'use client'

import Link from 'next/link'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { LogOut, Search, X } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { NAV_CONFIG, gruposPara, isActive, type NavItem } from './nav'
import { Wordmark } from './Brand'

// Eventos globales simples (sin state manager): el header abre el menú móvil
// y el buscador disparando estos eventos.
export const EVT_TOGGLE_NAV = 'royalty:toggle-nav'
export const EVT_OPEN_SEARCH = 'royalty:open-search'

function NavLink({ item, pathname, onNavigate }: { item: NavItem; pathname: string; onNavigate?: () => void }) {
  const active = isActive(pathname, item.href)
  const Icon = item.icon
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={`group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13.5px] font-medium transition-all duration-200 ${
        active
          ? 'bg-sidebar-active text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.04)]'
          : 'text-text-sidebar hover:bg-sidebar-hover hover:text-white'
      }`}
    >
      <span
        aria-hidden
        className={`absolute left-0 top-1/2 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-gold transition-all duration-300 ${
          active ? 'opacity-100' : 'opacity-0 -translate-x-1'
        }`}
      />
      <Icon
        className={`h-[18px] w-[18px] shrink-0 transition-colors ${active ? 'text-gold' : 'text-text-sidebar/80 group-hover:text-white'}`}
        strokeWidth={1.9}
      />
      <span className="truncate">{item.label}</span>
    </Link>
  )
}

function SidebarContent({ pathname, onNavigate, rol }: { pathname: string; onNavigate?: () => void; rol?: string | null }) {
  const router = useRouter()

  async function handleLogout() {
    const supabase = createClient()
    await supabase.auth.signOut()
    router.push('/login')
    router.refresh()
  }

  return (
    <div className="relative flex h-full flex-col overflow-hidden">
      {/* Halo dorado de fondo */}
      <div className="pointer-events-none absolute -top-24 -left-16 h-64 w-64 rounded-full bg-gold/10 blur-3xl" />

      <div className="relative px-5 pt-6 pb-5">
        <Link href={rol === 'tomador' ? '/tienda/pedidos' : '/dashboard'} onClick={onNavigate} className="inline-block">
          <Wordmark />
        </Link>
      </div>

      <div className="relative px-3 pb-3">
        <button
          onClick={() => {
            onNavigate?.()
            window.dispatchEvent(new Event(EVT_OPEN_SEARCH))
          }}
          className="flex w-full items-center gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2 text-[13px] text-text-sidebar transition-colors hover:border-white/15 hover:text-white"
        >
          <Search className="h-4 w-4" />
          <span className="flex-1 text-left">Buscar o ir a…</span>
          <kbd className="rounded-md border border-white/10 bg-white/5 px-1.5 py-0.5 text-[10px] font-semibold text-white/50">⌘K</kbd>
        </button>
      </div>

      <nav className="relative flex-1 space-y-5 overflow-y-auto px-3 py-2">
        {gruposPara(rol).map((group) => (
          <div key={group.title}>
            <p className="mb-1.5 px-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/30">{group.title}</p>
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <NavLink key={item.href} item={item} pathname={pathname} onNavigate={onNavigate} />
              ))}
            </div>
          </div>
        ))}
      </nav>

      <div className="relative space-y-0.5 border-t border-white/[0.06] px-3 py-3">
        {rol !== 'tomador' && <NavLink item={NAV_CONFIG} pathname={pathname} onNavigate={onNavigate} />}
        <button
          onClick={handleLogout}
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[13.5px] font-medium text-text-sidebar transition-colors hover:bg-sidebar-hover hover:text-white"
        >
          <LogOut className="h-[18px] w-[18px] shrink-0" strokeWidth={1.9} />
          Cerrar sesión
        </button>
      </div>
    </div>
  )
}

export default function Sidebar({ rol }: { rol?: string | null }) {
  const pathname = usePathname()
  const [mobileOpen, setMobileOpen] = useState(false)

  useEffect(() => {
    const toggle = () => setMobileOpen((v) => !v)
    window.addEventListener(EVT_TOGGLE_NAV, toggle)
    return () => window.removeEventListener(EVT_TOGGLE_NAV, toggle)
  }, [])

  // Cerrar el menú móvil al navegar
  useEffect(() => {
    setMobileOpen(false)
  }, [pathname])

  useEffect(() => {
    if (!mobileOpen) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMobileOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mobileOpen])

  return (
    <>
      {/* Desktop */}
      <aside className="fixed left-0 top-0 z-30 hidden h-screen w-64 bg-sidebar lg:block print:hidden">
        <SidebarContent pathname={pathname} rol={rol} />
      </aside>

      {/* Móvil: drawer */}
      <div
        className={`fixed inset-0 z-50 lg:hidden print:hidden ${mobileOpen ? '' : 'pointer-events-none'}`}
        aria-hidden={!mobileOpen}
      >
        <div
          className={`absolute inset-0 bg-ink/50 backdrop-blur-sm transition-opacity duration-300 ${mobileOpen ? 'opacity-100' : 'opacity-0'}`}
          onClick={() => setMobileOpen(false)}
        />
        <aside
          className={`absolute left-0 top-0 h-full w-[82%] max-w-72 bg-sidebar shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            mobileOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
        >
          <button
            onClick={() => setMobileOpen(false)}
            aria-label="Cerrar menú"
            className="absolute right-3 top-5 z-10 rounded-lg p-2 text-white/60 hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
          <SidebarContent pathname={pathname} rol={rol} onNavigate={() => setMobileOpen(false)} />
        </aside>
      </div>
    </>
  )
}
