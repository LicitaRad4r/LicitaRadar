import { StrictMode, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { temSessaoLembrada } from '@/lib/sessaoLembrada'
import { PaginaApresentacao } from '@/features/apresentacao/PaginaApresentacao'

const raiz = createRoot(document.getElementById('root')!)

function desenhar(conteudo: ReactNode) {
  raiz.render(<StrictMode>{conteudo}</StrictMode>)
}

// Visitante na raiz vê a apresentação, que abre sem o Firebase e sem as telas internas.
// Quem já entrou neste navegador segue direto para o feed.
if (window.location.pathname === '/' && !temSessaoLembrada()) {
  desenhar(<PaginaApresentacao />)
} else {
  void import('./iniciarAplicacao').then(({ iniciarAplicacao }) => iniciarAplicacao(desenhar))
}
