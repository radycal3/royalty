'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, Eye, EyeOff, Loader2 } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { CrownMark } from '@/components/layout/Brand'

export default function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [verPassword, setVerPassword] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const router = useRouter()

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)

    const supabase = createClient()
    const { error } = await supabase.auth.signInWithPassword({ email, password })

    if (error) {
      setError('Email o contraseña incorrectos')
      setLoading(false)
      return
    }

    router.push('/')
    router.refresh()
  }

  const inputClase =
    'w-full rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-[15px] text-white placeholder:text-white/30 transition-all focus:border-gold/70 focus:bg-white/[0.06] focus:outline-none focus:ring-4 focus:ring-gold/15'

  return (
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden bg-sidebar px-5 py-10">
      {/* Fondo: halos dorados + patrón sutil */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -top-40 left-1/2 h-[520px] w-[520px] -translate-x-1/2 rounded-full bg-gold/15 blur-[120px]" />
        <div className="absolute -bottom-48 -right-24 h-[420px] w-[420px] rounded-full bg-gold/10 blur-[110px]" />
        <div
          className="absolute inset-0 opacity-[0.035]"
          style={{
            backgroundImage:
              'radial-gradient(circle at 1px 1px, #fff 1px, transparent 0)',
            backgroundSize: '28px 28px',
          }}
        />
      </div>

      <div className="relative w-full max-w-[400px]">
        <div className="mb-10 flex flex-col items-center text-center animate-fade-up">
          <CrownMark className="h-16 w-16 drop-shadow-[0_6px_24px_rgb(201_161_74/0.45)]" />
          <h1 className="mt-6 text-[13px] font-bold tracking-[0.5em] text-white pl-[0.5em]">ROYALTY</h1>
          <p className="mt-2 font-display text-[34px] italic leading-none text-gold-gradient">Burgers</p>
          <div className="mt-6 flex items-center gap-3 text-[11px] uppercase tracking-[0.25em] text-white/35">
            <span className="h-px w-8 bg-white/15" />
            Centro de comando
            <span className="h-px w-8 bg-white/15" />
          </div>
        </div>

        <form
          onSubmit={handleLogin}
          className="space-y-4 rounded-3xl border border-white/[0.08] bg-white/[0.03] p-7 shadow-[0_30px_80px_-30px_rgb(0_0_0/0.8)] backdrop-blur-xl animate-fade-up [animation-delay:120ms]"
        >
          <div>
            <label htmlFor="email" className="mb-2 block text-[13px] font-medium text-white/60">
              Email
            </label>
            <input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className={inputClase}
              placeholder="tu@email.com"
            />
          </div>

          <div>
            <label htmlFor="password" className="mb-2 block text-[13px] font-medium text-white/60">
              Contraseña
            </label>
            <div className="relative">
              <input
                id="password"
                type={verPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className={`${inputClase} pr-12`}
              />
              <button
                type="button"
                onClick={() => setVerPassword((v) => !v)}
                aria-label={verPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-2 text-white/40 transition-colors hover:text-white/80"
              >
                {verPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {error && (
            <p className="animate-fade-in rounded-xl border border-[#f08a84]/20 bg-[#f08a84]/10 px-4 py-2.5 text-sm text-[#f5b3ae]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="group mt-2 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-b from-[#e2c06b] to-[#b8903b] px-4 py-3.5 text-[15px] font-semibold text-ink shadow-[0_10px_30px_-10px_rgb(201_161_74/0.6),inset_0_1px_0_rgb(255_255_255/0.4)] transition-all hover:brightness-105 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Ingresando…
              </>
            ) : (
              <>
                Ingresar
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
              </>
            )}
          </button>
        </form>

        <p className="mt-8 text-center text-[11px] tracking-wide text-white/25">Rosario · Vie · Sáb · Dom</p>
      </div>
    </div>
  )
}
