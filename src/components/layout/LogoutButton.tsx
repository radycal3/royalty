'use client'

import { useRouter } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { LogOut } from 'lucide-react'

export default function LogoutButton() {
  const router = useRouter()

  async function handleLogout() {
    const supabase = createClient()
    await supabase.auth.signOut()
    router.push('/login')
    router.refresh()
  }

  return (
    <button
      onClick={handleLogout}
      className="flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm text-white/60 transition-colors hover:bg-white/10 hover:text-white"
    >
      <LogOut className="h-4 w-4" />
      Salir
    </button>
  )
}
