import { cn } from '@/lib/utils'

type Fundo = 'claro' | 'escuro'

/**
 * Símbolo do LicitaRadar: o "L" com os arcos do radar e o ponto verde do edital encontrado.
 * As cores são fixas porque são as da marca; o mesmo desenho está em public/favicon.svg.
 */
export function SimboloLicitaRadar({ fundo = 'claro', className }: { fundo?: Fundo; className?: string }) {
  return (
    <svg viewBox="0 0 48 48" aria-hidden className={cn('shrink-0', className)}>
      <rect width="48" height="48" rx="11" fill={fundo === 'escuro' ? '#1e2a52' : '#111a33'} />
      <path d="M14 36 L36.5 36 A22.5 22.5 0 0 0 35.1 28.2 Z" fill="#34d58c" opacity="0.55" />
      <path d="M14 26 A10 10 0 0 1 24 36" fill="none" stroke="#7d86e8" strokeWidth="2.5" />
      <path d="M14 19 A17 17 0 0 1 31 36" fill="none" stroke="#5a64c8" strokeWidth="2.5" opacity="0.8" />
      <circle cx="27" cy="20" r="6" fill="none" stroke="#34d58c" strokeWidth="1.5" opacity="0.35" />
      <circle cx="27" cy="20" r="3.2" fill="#34d58c" />
      <path d="M14 11 V36 H36" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** Símbolo com o nome. Leitores de tela leem "LicitaRadar"; o desenho em minúsculas é só visual. */
export function Logo({ fundo = 'claro', className }: { fundo?: Fundo; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      <SimboloLicitaRadar fundo={fundo} className="size-8" />
      <span className="sr-only">LicitaRadar</span>
      <span aria-hidden className="text-xl leading-none font-semibold tracking-tight">
        <span className={fundo === 'escuro' ? 'text-white' : 'text-tinta'}>licita</span>
        <span className={fundo === 'escuro' ? 'text-sinal' : 'text-sinal-escuro'}>radar</span>
      </span>
    </span>
  )
}
