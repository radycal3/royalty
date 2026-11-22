import Sidebar from '@/components/layout/Sidebar'
import AdminHeader from '@/components/layout/AdminHeader'
import CommandPalette from '@/components/layout/CommandPalette'

export default function AdminLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <div className="min-h-screen bg-grain">
      <Sidebar />
      {/* print:ml-0 resetea el margen del sidebar en impresión */}
      <div className="lg:ml-64 print:ml-0">
        <AdminHeader />
        <main className="mx-auto w-full max-w-[1400px] px-4 py-6 sm:px-6 sm:py-8 lg:px-8 print:p-0">{children}</main>
      </div>
      <CommandPalette />
    </div>
  )
}
