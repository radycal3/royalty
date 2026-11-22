import { createClient } from '@/lib/supabase/server'
import LogoutButton from '@/components/layout/LogoutButton'
import EmpleadoNav from '@/components/layout/EmpleadoNav'
import { Wordmark } from '@/components/layout/Brand'

export default async function EmpleadoLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  const { data: usuario } = await supabase
    .from('usuarios')
    .select('nombre')
    .eq('id', user?.id)
    .single()

  const nombre: string = usuario?.nombre ?? user?.email ?? ''

  return (
    <div className="min-h-screen bg-surface-alt bg-grain">
      <header className="relative overflow-hidden bg-sidebar">
        <div className="pointer-events-none absolute -top-20 left-10 h-48 w-48 rounded-full bg-gold/15 blur-3xl" />
        <div className="relative mx-auto flex h-16 max-w-4xl items-center justify-between px-4 sm:px-6">
          <Wordmark sub="Panel del equipo" />
          <div className="flex items-center gap-4">
            <span className="hidden text-sm text-white/60 sm:inline">{nombre}</span>
            <LogoutButton />
          </div>
        </div>
        <EmpleadoNav />
      </header>
      <main className="mx-auto max-w-4xl px-4 py-6 sm:p-6 animate-fade-up">{children}</main>
    </div>
  )
}
