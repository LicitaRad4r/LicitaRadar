import { describe, expect, it } from 'vitest'
import type { Edital, RegistroScore } from '../../src/dominio/edital.js'
import type { RecalculoRepo } from '../../src/perfil/recalculo.js'
import { recalcularScoresDaEmpresa } from '../../src/perfil/recalculo.js'

const agora = new Date('2026-11-03T13:00:00Z')

function editaisMock(sobrescrever: Partial<Edital>[] = []): Edital[] {
  const base: Edital = {
    id: 'e-1',
    objeto: 'aquisição de notebooks para laboratório',
    descricao: '',
    orgao: 'Ministério X',
    uf: 'DF',
    municipio: 'Brasília',
    modalidade: 'pregao_eletronico',
    segmento: null,
    valorEstimado: 100_000,
    dataPublicacao: '2026-11-01T12:00:00.000Z',
    dataLimite: '2026-11-20T12:00:00.000Z',
  }
  return sobrescrever.length > 0
    ? sobrescrever.map((s, i) => ({ ...base, id: `e-${i + 1}`, ...s }))
    : [base]
}

function repoMemoria(editaisAbertos: Edital[]) {
  const scores = new Map<string, RegistroScore>()
  const removidos: string[] = []
  const repo: RecalculoRepo = {
    editaisAbertos: async () => editaisAbertos,
    gravarScores: async (lista) => lista.forEach((s) => scores.set(`${s.empresaId}_${s.editalId}`, s)),
    removerScores: async (pares) => pares.forEach((p) => removidos.push(`${p.empresaId}_${p.editalId}`)),
  }
  return { repo, scores, removidos }
}

describe('recalcularScoresDaEmpresa (US08)', () => {
  it('grava o score de um edital que casa com o perfil', async () => {
    const { repo, scores } = repoMemoria(editaisMock())
    const r = await recalcularScoresDaEmpresa(
      'emp-a',
      { ufs: [], termosChave: ['notebook'], segmentos: [], modalidades: [], valorMinimo: null, valorMaximo: null, prazoMinimoDiasUteis: null },
      repo,
      agora,
    )
    expect(r.editaisConsultados).toBe(1)
    expect(r.scoresGravados).toBe(1)
    expect(r.scoresRemovidos).toBe(0)
    expect(scores.has('emp-a_e-1')).toBe(true)
  })

  it('registra a remoção de um edital que não casa com o perfil', async () => {
    const { repo, scores, removidos } = repoMemoria(editaisMock())
    const r = await recalcularScoresDaEmpresa(
      'emp-b',
      { ufs: [], termosChave: ['pavimentação'], segmentos: [], modalidades: [], valorMinimo: null, valorMaximo: null, prazoMinimoDiasUteis: null },
      repo,
      agora,
    )
    expect(r.scoresGravados).toBe(0)
    expect(r.scoresRemovidos).toBe(1)
    expect(scores.size).toBe(0)
    expect(removidos).toContain('emp-b_e-1')
  })

  it('perfil inválido retorna zeros sem chamar o repo', async () => {
    const { repo, scores, removidos } = repoMemoria(editaisMock())
    const r = await recalcularScoresDaEmpresa('emp-c', { ufs: ['xx'] } as never, repo, agora)
    expect(r).toEqual({ editaisConsultados: 0, scoresGravados: 0, scoresRemovidos: 0 })
    expect(scores.size).toBe(0)
    expect(removidos).toHaveLength(0)
  })

  it('sem editais abertos, o resultado é zerado', async () => {
    const { repo } = repoMemoria([])
    const r = await recalcularScoresDaEmpresa(
      'emp-d',
      { ufs: [], termosChave: ['notebook'], segmentos: [], modalidades: [], valorMinimo: null, valorMaximo: null, prazoMinimoDiasUteis: null },
      repo,
      agora,
    )
    expect(r).toEqual({ editaisConsultados: 0, scoresGravados: 0, scoresRemovidos: 0 })
  })
})

describe('PUT /v1/perfil recalcula os scores (US08)', () => {
  it('salvar um novo termo faz o edital aparecer no GET /v1/feed seguinte', async () => {
    // Integração via buildApp com RecalculoRepo em memória
    const { buildApp } = await import('../../src/app.js')
    // Edital com prazo no futuro relativo ao agora do teste
    const agoraTeste = new Date('2026-11-03T13:00:00Z')
    const editaisTeste = editaisMock()
    const scores = new Map<string, RegistroScore>()
    const recalculo: RecalculoRepo = {
      editaisAbertos: async () => editaisTeste,
      gravarScores: async (lista) => lista.forEach((s) => scores.set(`${s.empresaId}_${s.editalId}`, s)),
      removerScores: async () => {},
    }
    const app = buildApp({
      logger: false,
      agora: () => agoraTeste,
      feed: {
        // O feed lê os melhores scores da empresa e só os editais deles (mesmo contrato do Firestore).
        melhoresScores: async (id, limite) => [...scores.values()].filter((s) => s.empresaId === id).sort((a, b) => b.nota - a.nota).slice(0, limite),
        editaisPorId: async (ids) => editaisTeste.filter((e) => ids.includes(e.id)),
        contarEditaisAbertos: async (agora) => editaisTeste.filter((e) => new Date(e.dataLimite).getTime() >= agora.getTime()).length,
      },
      perfis: { ler: async () => null, salvar: async () => {}, criar: async () => 'emp-novo' },
      recalculo,
      definirClaims: async () => {},
      verificarToken: async () => ({ uid: 'u1', empresaId: 'emp-novo', role: 'decisor' as const }),
      certidoes: { listar: async () => [], obter: async () => null, salvar: async () => {} },
      arquivos: { salvar: async () => {} },
    })

    // Antes de salvar o perfil, o feed está vazio
    const feedAntes = await app.inject({ method: 'GET', url: '/v1/feed', headers: { authorization: 'Bearer t' } })
    expect(feedAntes.json().itens).toHaveLength(0)

    // Salva o perfil com o termo correto
    await app.inject({
      method: 'PUT',
      url: '/v1/perfil',
      headers: { authorization: 'Bearer t' },
      payload: { termosChave: ['notebook'], ufs: [], segmentos: [], modalidades: [] },
    })

    // O feed agora mostra o edital
    const feedDepois = await app.inject({ method: 'GET', url: '/v1/feed', headers: { authorization: 'Bearer t' } })
    expect(feedDepois.json().itens).toHaveLength(1)
  })
})
