import type { ReactNode } from 'react'
import App from './App.tsx'
import { configurarToken } from '@/services/http'
import { Provedores } from '@/components/Provedores'
import { configurarSessao, sessao } from '@/lib/sessao'
import { ErroDeConfiguracao } from '@/lib/configFirebase'
import { temSessaoLembrada } from '@/lib/sessaoLembrada'
import { PaginaSemConfiguracao } from '@/features/acesso/PaginaSemConfiguracao'

/** Sobe o app logado: sessão, cliente da API e rotas. A apresentação (main.tsx) não baixa nada disto. */
export async function iniciarAplicacao(desenhar: (conteudo: ReactNode) => void) {
  // A comparação direta com a variável (sem passar pelo API_MOCK) deixa o Vite trocá-la por true ou false
  // no build e descartar o import do mock no build de produção.
  if (import.meta.env.VITE_API_MOCK === 'true') {
    const [{ worker }, { criarSessaoMock }] = await Promise.all([import('./mocks/browser'), import('./mocks/sessao')])
    await worker.start({ onUnhandledFrame: 'bypass' })
    // Como no Firebase, quem saiu continua fora ao recarregar; quem não saiu volta como o decisor do seed.
    configurarSessao(criarSessaoMock(temSessaoLembrada() ? undefined : null))
  } else {
    try {
      const { sessaoFirebase } = await import('@/lib/firebase')
      configurarSessao(sessaoFirebase)
    } catch (erro) {
      if (!(erro instanceof ErroDeConfiguracao)) throw erro
      desenhar(<PaginaSemConfiguracao faltando={erro.faltando} />)
      return
    }
  }
  configurarToken(sessao.token, sessao.renovar)

  desenhar(
    <Provedores>
      <App />
    </Provedores>,
  )
}
