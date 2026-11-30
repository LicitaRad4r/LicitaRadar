import { describe, expect, it } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PaginaApresentacao } from './PaginaApresentacao'

describe('Apresentação (landing)', () => {
  it('explica o produto: o que faz, para quem é, como funciona e perguntas frequentes', () => {
    render(<PaginaApresentacao />)

    expect(screen.getByRole('heading', { level: 1, name: /A oportunidade certa, antes do prazo/ })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'O que é o LicitaRadar' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Para quem é' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Decisor' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Analista' })).toBeInTheDocument()

    const comoFunciona = screen.getByRole('region', { name: /Como uma licitação funciona/ })
    expect(within(comoFunciona).getAllByRole('listitem')).toHaveLength(4)

    const perguntas = screen.getAllByText(/\?$/, { selector: 'summary' }).map((p) => p.textContent)
    expect(perguntas).toEqual(
      expect.arrayContaining([
        'O que é o PNCP?',
        'Com que frequência os editais são atualizados?',
        'Como a nota de aderência é calculada?',
        'Quem da empresa pode ver o quê?',
        'Onde ficam as certidões?',
        'Tem custo?',
      ]),
    )
  })

  it('todo "Entrar" leva ao login', () => {
    render(<PaginaApresentacao />)

    const entrar = screen.getAllByRole('link', { name: 'Entrar' })
    expect(entrar.length).toBeGreaterThanOrEqual(2)
    for (const link of entrar) expect(link).toHaveAttribute('href', '/login')
  })

  // Abrir pelo teclado é do próprio <details> no navegador (o jsdom não simula); o Playwright cobre.
  it('a pergunta abre e fecha', async () => {
    render(<PaginaApresentacao />)
    const pergunta = screen.getByText('Tem custo?', { selector: 'summary' })
    const detalhes = pergunta.closest('details')!

    await userEvent.click(pergunta)
    expect(detalhes).toHaveAttribute('open')

    await userEvent.click(pergunta)
    expect(detalhes).not.toHaveAttribute('open')
  })

  it('na prévia do feed, ligar um filtro põe na frente os editais que combinam', async () => {
    render(<PaginaApresentacao />)
    const editais = () =>
      within(screen.getByRole('list', { name: 'Editais de exemplo' }))
        .getAllByRole('listitem')
        .map((item) => item.querySelector('p')!.textContent)

    expect(screen.getByRole('button', { name: 'DF' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByText('2 de 4 editais combinam com os filtros')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'SP' }))

    expect(screen.getByText('3 de 4 editais combinam com os filtros')).toBeInTheDocument()
    expect(editais()).toEqual([
      'Aquisição de notebooks',
      'Material de escritório',
      'Manutenção de rede de TI',
      'Notebooks para laboratório',
    ])
  })
})
