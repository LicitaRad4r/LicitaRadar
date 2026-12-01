import type { ReactNode } from 'react'
import { ArrowRight, Check } from 'lucide-react'
import { cn } from '@/lib/utils'

const foco = 'outline-none focus-visible:ring-3 focus-visible:ring-radar/60 focus-visible:ring-offset-2'

/**
 * "Entrar" é um link comum, não do router: a apresentação roda fora do app, e o login precisa
 * carregar a parte com sessão (Firebase) que a apresentação deixou de fora.
 */
export function LinkEntrar({ destaque = false, className }: { destaque?: boolean; className?: string }) {
  return (
    <a
      href="/login"
      className={cn(
        'inline-flex h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors',
        foco,
        destaque ? 'bg-sinal text-tinta hover:bg-sinal/85' : 'border border-current/20 hover:bg-current/5',
        className,
      )}
    >
      Entrar
      {destaque && <ArrowRight aria-hidden className="size-4" />}
    </a>
  )
}

export function LinkSecundario({ para, children, className }: { para: string; children: ReactNode; className?: string }) {
  return (
    <a
      href={para}
      className={cn(
        'inline-flex h-10 items-center justify-center rounded-lg border border-current/20 px-4 text-sm font-semibold transition-colors hover:bg-current/5',
        foco,
        className,
      )}
    >
      {children}
    </a>
  )
}

/** Rótulo em fonte mono acima do título de cada seção ("01 · O que é"). */
export function Rotulo({ numero, children, sobreFundoEscuro = false }: { numero?: string; children: string; sobreFundoEscuro?: boolean }) {
  return (
    <p
      className={cn(
        'flex items-center gap-3 font-mono text-xs tracking-[0.2em] uppercase',
        sobreFundoEscuro ? 'text-radar-claro' : 'text-radar',
      )}
    >
      <span aria-hidden className="h-px w-6 bg-current" />
      {numero ? `${numero} · ${children}` : children}
    </p>
  )
}

export function ListaDeVantagens({ itens }: { itens: string[] }) {
  return (
    <ul className="space-y-2.5">
      {itens.map((item) => (
        <li key={item} className="flex items-start gap-2.5 text-sm">
          <Check aria-hidden className="mt-0.5 size-4 shrink-0 rounded bg-radar-suave p-0.5 text-radar" />
          {item}
        </li>
      ))}
    </ul>
  )
}

/** Moldura das demonstrações: parece uma tela do app, mas é só ilustração. */
export function Moldura({ titulo, children, className }: { titulo: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('rounded-2xl border bg-card p-4 shadow-xl shadow-tinta/5', className)}>
      <p className="mb-3 font-mono text-[0.7rem] tracking-[0.15em] text-muted-foreground uppercase">{titulo}</p>
      {children}
    </div>
  )
}
