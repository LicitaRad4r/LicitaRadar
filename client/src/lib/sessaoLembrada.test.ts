import { describe, expect, it } from 'vitest'
import { criarSessaoMock, SENHA_DEMO, USUARIOS_DEMO } from '@/mocks/sessao'
import { configurarSessao, sessao } from './sessao'
import { temSessaoLembrada } from './sessaoLembrada'

describe('sessão lembrada (decide entre apresentação e feed sem carregar o Firebase)', () => {
  it('fica marcada enquanto alguém está logado e some ao sair', async () => {
    configurarSessao(criarSessaoMock())
    expect(temSessaoLembrada()).toBe(true)

    await sessao.sair()
    expect(temSessaoLembrada()).toBe(false)

    await sessao.entrar(USUARIOS_DEMO[1].email, SENHA_DEMO)
    expect(temSessaoLembrada()).toBe(true)
  })

  it('sem ninguém logado ao abrir, não fica marcada', () => {
    configurarSessao(criarSessaoMock(null))
    expect(temSessaoLembrada()).toBe(false)
  })
})
