import { lazy } from 'react'

// Cada página vira um arquivo próprio no build e só é baixada quando abre. O login fica fora daqui:
// é a primeira tela de quem não entrou e vai junto com o pacote principal.
export const PaginaAcessoNegado = lazy(() =>
  import('@/features/acesso/PaginaAcessoNegado').then((m) => ({ default: m.PaginaAcessoNegado })),
)
export const PaginaFeed = lazy(() => import('@/features/feed/PaginaFeed').then((m) => ({ default: m.PaginaFeed })))
export const PaginaDetalheEdital = lazy(() =>
  import('@/features/editais/PaginaDetalheEdital').then((m) => ({ default: m.PaginaDetalheEdital })),
)
export const PaginaPerfil = lazy(() => import('@/features/perfil/PaginaPerfil').then((m) => ({ default: m.PaginaPerfil })))
export const PaginaAcompanhamento = lazy(() =>
  import('@/features/acompanhamento/PaginaAcompanhamento').then((m) => ({ default: m.PaginaAcompanhamento })),
)
export const PaginaCertidoes = lazy(() =>
  import('@/features/certidoes/PaginaCertidoes').then((m) => ({ default: m.PaginaCertidoes })),
)
