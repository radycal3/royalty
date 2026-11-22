import Link from 'next/link'
import { createClient } from '@/lib/supabase/server'
import { MobileMenuButton, SearchButton } from './HeaderControls'

// Semana operativa = Vie a Jue, arranca el viernes (principio 2.3).
// Se calcula en hora Argentina: el server de Vercel corre en UTC.
function semanaOperativaActual() {
  const hoy = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
  const d = new Date(hoy + 'T12:00:00')
  const dow = d.getDay() // 0=dom … 5=vie
  const viernes = new Date(d)
  viernes.setDate(d.getDate() - ((dow - 5 + 7) % 7))
  const iso = (x: Date) =>
    `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`
  const domingo = new Date(viernes)
  domingo.setDate(viernes.getDate() + 2)
  const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
  const label =
    viernes.getMonth() === domingo.getMonth()
      ? `${viernes.getDate()}–${domingo.getDate()} ${meses[viernes.getMonth()]}`
      : `${viernes.getDate()} ${meses[viernes.getMonth()]} – ${domingo.getDate()} ${meses[domingo.getMonth()]}`
  const enFinde = dow === 5 || dow === 6 || dow === 0
  return { viernes: iso(viernes), label, enFinde }
}

function saludo() {
  const h = Number(
    new Intl.DateTimeFormat('en-US', { timeZone: 'America/Argentina/Buenos_Aires', hour: 'numeric', hour12: false }).format(new Date())
  )
  if (h >= 5 && h < 13) return 'Buen día'
  if (h >= 13 && h < 20) return 'Buenas tardes'
  return 'Buenas noches'
}

export default async function AdminHeader() {
  const supabase = await createClient()
  const semana = semanaOperativaActual()

  const {
    data: { user },
  } = await supabase.auth.getUser()

  const [{ data: usuario }, { data: cierre }] = await Promise.all([
    supabase.from('usuarios').select('nombre').eq('id', user?.id).single(),
    supabase.from('periodos').select('id').eq('tipo', 'semana').eq('desde', semana.viernes).maybeSingle(),
  ])

  const nombre: string = usuario?.nombre ?? user?.email ?? ''
  const primerNombre = nombre.split(/[\s@]/)[0]
  const iniciales = nombre
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p: string) => p[0]?.toUpperCase())
    .join('')

  const estado = cierre
    ? { texto: 'Cerrada', clase: 'bg-surface-sunken text-text-secondary ring-border', punto: 'bg-text-muted' }
    : semana.enFinde
      ? { texto: 'En curso', clase: 'bg-positive-bg text-positive ring-positive/15', punto: 'bg-positive animate-pulse' }
      : { texto: 'Por cerrar', clase: 'bg-gold-bg text-brand ring-gold/30', punto: 'bg-gold' }

  return (
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-3 border-b border-border/80 bg-surface-alt/80 px-4 backdrop-blur-xl sm:px-6 lg:px-8 print:hidden">
      <div className="flex min-w-0 items-center gap-3">
        <MobileMenuButton />
        <Link
          href="/dashboard"
          className="group flex min-w-0 items-center gap-2.5 rounded-xl px-2 py-1 -ml-2 transition-colors hover:bg-surface"
          title="Ir al dashboard de la semana"
        >
          <span className="hidden text-[11px] font-semibold uppercase tracking-[0.16em] text-text-muted sm:inline">Semana</span>
          <span className="truncate text-sm font-semibold text-text-primary">{semana.label}</span>
          <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ${estado.clase}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${estado.punto}`} />
            {estado.texto}
          </span>
        </Link>
      </div>

      <div className="flex items-center gap-3">
        <SearchButton />
        <div className="hidden text-right leading-tight md:block">
          <p className="text-[11px] text-text-muted">{saludo()},</p>
          <p className="text-sm font-medium text-text-primary">{primerNombre}</p>
        </div>
        <div
          className="flex h-9 w-9 items-center justify-center rounded-full bg-ink text-xs font-semibold tracking-wide text-gold ring-2 ring-gold/30"
          title={nombre}
        >
          {iniciales || '·'}
        </div>
      </div>
    </header>
  )
}
