import Sidebar from '@/components/layout/Sidebar'
import AdminHeader from '@/components/layout/AdminHeader'
import CommandPalette from '@/components/layout/CommandPalette'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { asegurarConsumoEquipo } from '@/lib/consumo/equipo'
import { asegurarSueldosSemanales } from '@/lib/gastos/sueldos'
import { cancelarNuevosVencidos, entregarPendientes } from '@/lib/tienda/limpieza'

// El rol decide qué ve el menú (el tomador de pedidos ve solo su parte).
// El acceso real lo controlan el middleware y cada server action.
async function rolActual(): Promise<string | null> {
  try {
    const supabase = await createClient()
    const { data } = await supabase.auth.getUser()
    if (!data.user) return null
    const { data: u } = await supabase.from('usuarios').select('rol').eq('id', data.user.id).single()
    return u?.rol ?? null
  } catch {
    return null
  }
}

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const rol = await rolActual()
  // Cena del equipo de las noches que falten (rápido si ya está al día)
  if (rol === 'admin') await asegurarConsumoEquipo(createAdminClient())
  // Sueldos de la semana con la base guardada (se editan en Gastos)
  if (rol === 'admin') await asegurarSueldosSemanales(createAdminClient())
  // Pedidos de la tienda que nadie aceptó en 24 h → cancelados solos
  if (rol) await cancelarNuevosVencidos(createAdminClient())
  // Pedidos aceptados que quedaron abiertos después de las 2 am → entregados
  if (rol) await entregarPendientes(createAdminClient())
  return (
    <div className="min-h-screen bg-grain">
      <Sidebar rol={rol} />
      {/* print:ml-0 resetea el margen del sidebar en impresión */}
      <div className="lg:ml-64 print:ml-0">
        <AdminHeader />
        <main className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 sm:py-8 lg:px-8 print:p-0">{children}</main>
      </div>
      <CommandPalette rol={rol} />
    </div>
  )
}
