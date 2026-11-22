'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { LayoutDashboard, ClipboardList } from 'lucide-react'

const nav = [
  { href: '/panel', label: 'Resumen', icon: LayoutDashboard, exact: true },
  { href: '/panel/stock', label: 'Conteo de stock', icon: ClipboardList, exact: false },
]

export default function EmpleadoNav() {
  const pathname = usePathname()

  return (
    <nav className="relative mx-auto flex max-w-4xl gap-1 px-2 sm:px-4">
      {nav.map(({ href, label, icon: Icon, exact }) => {
        const active = exact ? pathname === href : pathname.startsWith(href)
        return (
          <Link
            key={href}
            href={href}
            className={`relative flex items-center gap-2 px-4 py-3 text-sm font-medium transition-colors ${
              active ? 'text-white' : 'text-white/50 hover:text-white/85'
            }`}
          >
            <Icon className={`h-4 w-4 ${active ? 'text-gold' : ''}`} />
            {label}
            <span
              className={`absolute inset-x-3 bottom-0 h-[2px] rounded-full bg-gold transition-all duration-300 ${
                active ? 'opacity-100' : 'opacity-0 scale-x-50'
              }`}
            />
          </Link>
        )
      })}
    </nav>
  )
}
