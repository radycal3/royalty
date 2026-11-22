// Identidad de marca: corona dorada + wordmark ROYALTY.

export function CrownMark({ className = 'h-8 w-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="royalty-gold" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#f0d78c" />
          <stop offset="45%" stopColor="#c9a14a" />
          <stop offset="100%" stopColor="#8f6f27" />
        </linearGradient>
      </defs>
      <path
        d="M6 29.5 4 13.2a1 1 0 0 1 1.6-.92l7.03 5.4 6.5-10.04a1 1 0 0 1 1.68 0l6.5 10.04 7.03-5.4a1 1 0 0 1 1.6.92L34 29.5H6Z"
        fill="url(#royalty-gold)"
      />
      <rect x="6" y="31.2" width="28" height="3.4" rx="1.4" fill="url(#royalty-gold)" />
      <circle cx="20" cy="6.2" r="1.9" fill="#f0d78c" />
      <circle cx="4.6" cy="11.6" r="1.6" fill="#e6c879" />
      <circle cx="35.4" cy="11.6" r="1.6" fill="#e6c879" />
    </svg>
  )
}

export function Wordmark({ dark = true, sub }: { dark?: boolean; sub?: string }) {
  return (
    <div className="flex items-center gap-3">
      <CrownMark className="h-8 w-8 drop-shadow-[0_2px_6px_rgb(201_161_74/0.35)]" />
      <div className="leading-none">
        <div className={`text-[15px] font-bold tracking-[0.32em] ${dark ? 'text-white' : 'text-text-primary'}`}>ROYALTY</div>
        <div className={`mt-1 font-display italic text-[13px] ${dark ? 'text-gold/90' : 'text-gold-dark'}`}>{sub ?? 'Burgers'}</div>
      </div>
    </div>
  )
}
