import { describe, expect, it } from 'vitest'
import { buildApp } from '../../src/app.js'
import type { Usuario } from '../../src/auth.js'
import type { Edital, RegistroScore } from '../../src/dominio/edital.js'
import type { DetalheEditalRepo } from '../../src/edital/repositorio.js'
import { idDoDocumento, linkDoPncp } from '../../src/edital/servico.js'
import { armazenamentoMemoria, certidaoRepoMemoria } from './memoria.js'

const ID = '00394460000141-1-000123-2026'
const edital: Edital = {
  id: ID,
  objeto: 'Aquisição de notebooks',
  descricao: 'Notebooks para a rede de ensino.',
  orgao: 'Secretaria de Educação do DF',
  uf: 'DF',
  municipio: 'Brasília',
  modalidade: 'pregao_eletronico',
  segmento: 'ti',
  valorEstimado: 180000,
  dataPublicacao: '2026-11-20T08:00:00-03:00',
  dataLimite: '2026-12-10T15:00:00-03:00',
}
const scoreA: RegistroScore = { empresaId: 'emp-a', editalId: ID, nota: 87, faixa: 'alta' }
const scoreB: RegistroScore = { empresaId: 'emp-b', editalId: ID, nota: 41, faixa: 'media' }

const usuarios: Record<string, Usuario> = {
  'tok-a': { uid: 'u-a', empresaId: 'emp-a', role: 'decisor' },
  'tok-b': { uid: 'u-b', empresaId: 'emp-b', role: 'analista' },
  'tok-sem': { uid: 'u-x', empresaId: null, role: null } as unknown as Usuario,
}
const h = (t: string) => ({ authorization: `Bearer ${t}` })

/** Repo em memória que conta as leituras: o detalhe nunca lê mais que 2 documentos. */
function criar(editais: Edital[], scores: RegistroScore[]) {
  const leituras = { editais: [] as string[], scores: [] as string[] }
  const repo: DetalheEditalRepo = {
    async edital(id) {
      leituras.editais.push(id)
      return editais.find((e) => e.id === id) ?? null
    },
    async score(empresaId, editalId) {
      leituras.scores.push(`${empresaId}_${editalId}`)
      return scores.find((s) => s.empresaId === empresaId && s.editalId === editalId) ?? null
    },
  }
  const app = buildApp({
    logger: false,
    feed: { editais: async () => [], scores: async () => [] },
    perfis: { ler: async () => null, salvar: async () => {}, criar: async () => 'x' },
    certidoes: certidaoRepoMemoria([]).repo,
    arquivos: armazenamentoMemoria().armazenamento,
    detalheEdital: repo,
    verificarToken: async (t) => {
      const u = usuarios[t]
      if (!u) throw new Error('token inválido')
      return u
    },
    definirClaims: async () => {},
  })
  return { app, leituras }
}

describe('GET /v1/editais/{editalId} (card #81)', () => {
  it('edital existente: 200 com os dados, a nota e a faixa da empresa, descrição e link do PNCP', async () => {
    const { app } = criar([edital], [scoreA, scoreB])
    const res = await app.inject({ method: 'GET', url: `/v1/editais/${ID}`, headers: h('tok-a') })
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({
      id: ID,
      titulo: 'Aquisição de notebooks',
      orgao: 'Secretaria de Educação do DF',
      uf: 'DF',
      municipio: 'Brasília',
      modalidade: 'pregao_eletronico',
      prazo: '2026-12-10T15:00:00-03:00',
      dataPublicacao: '2026-11-20T08:00:00-03:00',
      valorEstimado: 180000,
      score: 87,
      faixa: 'alta',
      descricao: 'Notebooks para a rede de ensino.',
      linkPncp: 'https://pncp.gov.br/app/editais/00394460000141/2026/123',
    })
  })

  it('também responde sem o prefixo /v1, como as outras rotas', async () => {
    const { app } = criar([edital], [scoreA])
    const res = await app.inject({ method: 'GET', url: `/editais/${ID}`, headers: h('tok-a') })
    expect(res.statusCode).toBe(200)
  })

  it('id com a barra do PNCP codificada na URL (%2F) chega no mesmo edital', async () => {
    const { app, leituras } = criar([edital], [scoreA])
    const url = `/v1/editais/${encodeURIComponent('00394460000141-1-000123/2026')}`
    expect(url).toContain('%2F')
    const res = await app.inject({ method: 'GET', url, headers: h('tok-a') })
    expect(res.statusCode).toBe(200)
    expect(res.json().id).toBe(ID)
    expect(leituras.editais).toEqual([ID])
  })

  it('id do feed (com hífen) e id com a barra decodificada dão a mesma resposta', async () => {
    const { app } = criar([edital], [scoreA])
    const a = await app.inject({ method: 'GET', url: `/v1/editais/${ID}`, headers: h('tok-a') })
    const b = await app.inject({ method: 'GET', url: `/v1/editais/00394460000141-1-000123%2F2026`, headers: h('tok-a') })
    expect(b.json()).toEqual(a.json())
  })

  it('edital inexistente: 404 NAO_ENCONTRADO no formato Erro, com requestId', async () => {
    const { app } = criar([edital], [scoreA])
    const res = await app.inject({ method: 'GET', url: '/v1/editais/nao-existe', headers: h('tok-a') })
    expect(res.statusCode).toBe(404)
    expect(res.json()).toMatchObject({ codigo: 'NAO_ENCONTRADO', mensagem: 'Edital não encontrado.' })
    expect(res.json().requestId).toEqual(expect.any(String))
  })

  it('sem token: 401, e nenhum documento é lido', async () => {
    const { app, leituras } = criar([edital], [scoreA])
    const res = await app.inject({ method: 'GET', url: `/v1/editais/${ID}` })
    expect(res.statusCode).toBe(401)
    expect(res.json().codigo).toBe('NAO_AUTENTICADO')
    expect(leituras.editais).toEqual([])
  })

  it('token de quem ainda não configurou a empresa: 403 EMPRESA_NAO_CONFIGURADA', async () => {
    const { app } = criar([edital], [scoreA])
    const res = await app.inject({ method: 'GET', url: `/v1/editais/${ID}`, headers: h('tok-sem') })
    expect(res.statusCode).toBe(403)
  })

  it('o score de outra empresa nunca aparece: cada empresa vê só a própria nota', async () => {
    const { app, leituras } = criar([edital], [scoreA, scoreB])
    const b = await app.inject({ method: 'GET', url: `/v1/editais/${ID}`, headers: h('tok-b') })
    expect(b.json()).toMatchObject({ score: 41, faixa: 'media' })
    expect(JSON.stringify(b.json())).not.toContain('87')
    expect(leituras.scores).toEqual([`emp-b_${ID}`])
  })

  it('edital que existe mas a empresa não tem score (descartado ou removido): 404, sem vazar o de outra empresa', async () => {
    const { app } = criar([edital], [scoreA])
    const res = await app.inject({ method: 'GET', url: `/v1/editais/${ID}`, headers: h('tok-b') })
    expect(res.statusCode).toBe(404)
    expect(res.json().codigo).toBe('NAO_ENCONTRADO')
  })

  it('score gravado com outra empresa ou outro edital no documento não é usado', async () => {
    const torto: DetalheEditalRepo = {
      edital: async () => edital,
      score: async () => ({ ...scoreA, empresaId: 'emp-outra' }),
    }
    const app = buildApp({
      logger: false,
      feed: { editais: async () => [], scores: async () => [] },
      perfis: { ler: async () => null, salvar: async () => {}, criar: async () => 'x' },
      certidoes: certidaoRepoMemoria([]).repo,
      arquivos: armazenamentoMemoria().armazenamento,
      detalheEdital: torto,
      verificarToken: async () => usuarios['tok-a'],
      definirClaims: async () => {},
    })
    const res = await app.inject({ method: 'GET', url: `/v1/editais/${ID}`, headers: h('tok-a') })
    expect(res.statusCode).toBe(404)
  })

  it('custo: no máximo 2 leituras por abertura (1 edital + 1 score), nunca a coleção', async () => {
    const { app, leituras } = criar([edital], [scoreA])
    await app.inject({ method: 'GET', url: `/v1/editais/${ID}`, headers: h('tok-a') })
    expect(leituras.editais.length + leituras.scores.length).toBe(2)
  })

  it('ids que não podem ser de edital respondem 404 sem ler nada', async () => {
    const { app, leituras } = criar([edital], [scoreA])
    for (const lixo of ['__reservado__', '...', '%20']) {
      const res = await app.inject({ method: 'GET', url: `/v1/editais/${lixo}`, headers: h('tok-a') })
      expect(res.statusCode).toBe(404)
    }
    expect(leituras.editais).toEqual([])
  })
})

describe('id e link do edital', () => {
  it('idDoDocumento troca / por - e recusa o que não é id', () => {
    expect(idDoDocumento('00394460000141-1-000123/2026')).toBe(ID)
    expect(idDoDocumento(ID)).toBe(ID)
    expect(idDoDocumento('')).toBeNull()
    expect(idDoDocumento('///')).toBeNull()
    expect(idDoDocumento('__x__')).toBeNull()
  })
  it('linkDoPncp monta o link do número de controle e omite quando o id não tem esse formato', () => {
    expect(linkDoPncp(ID)).toBe('https://pncp.gov.br/app/editais/00394460000141/2026/123')
    expect(linkDoPncp('golden-A')).toBeUndefined()
  })
})
