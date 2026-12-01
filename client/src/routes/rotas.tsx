import type { RouteObject } from 'react-router'
import { PaginaLogin } from '@/features/acesso/PaginaLogin'
import { Layout, PaginaNaoEncontrada } from './Layout'
import {
  PaginaAcessoNegado,
  PaginaAcompanhamento,
  PaginaCertidoes,
  PaginaDetalheEdital,
  PaginaFeed,
  PaginaPerfil,
} from './paginas'

/**
 * Rotas da aplicação. O login fica fora do Layout; tudo dentro dele exige sessão.
 * Cada jornada nova entra como mais um filho do Layout.
 */
export const rotas: RouteObject[] = [
  { path: 'login', element: <PaginaLogin /> },
  {
    element: <Layout />,
    children: [
      { index: true, element: <PaginaFeed /> },
      { path: 'editais/:editalId', element: <PaginaDetalheEdital /> },
      { path: 'perfil', element: <PaginaPerfil /> },
      { path: 'acompanhamento', element: <PaginaAcompanhamento /> },
      { path: 'certidoes', element: <PaginaCertidoes /> },
      { path: 'acesso-negado', element: <PaginaAcessoNegado /> },
      { path: '*', element: <PaginaNaoEncontrada /> },
    ],
  },
]
