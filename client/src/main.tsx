import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { configurarToken } from '@/services/http'
import { Provedores } from '@/components/Provedores'
import { configurarSessao, sessao } from '@/lib/sessao'
import { ErroDeConfiguracao } from '@/lib/configFirebase'
import { PaginaSemConfiguracao } from '@/features/acesso/PaginaSemConfiguracao'

function desenhar(conteudo: ReactNode) {
  createRoot(document.getElementById('root')!).render(<StrictMode>{conteudo}</StrictMode>)
}

async function iniciar() {
  // A comparação direta com a variável (sem passar pelo API_MOCK) deixa o Vite trocá-la por true ou false
  // no build e descartar o import do mock no build de produção.
  if (import.meta.env.VITE_API_MOCK === 'true') {
    const [{ worker }, { criarSessaoMock }] = await Promise.all([import('./mocks/browser'), import('./mocks/sessao')])
    await worker.start({ onUnhandledFrame: 'bypass' })
    configurarSessao(criarSessaoMock())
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

void iniciar()
