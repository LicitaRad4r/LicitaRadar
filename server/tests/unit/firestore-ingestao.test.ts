import { beforeEach, describe, expect, it, vi } from 'vitest'

// O Firestore é simulado: o teste confere QUAIS documentos o repositório lê e escreve (a cota é por documento),
// sem emulador e sem rede.
const docs = new Map<string, Record<string, unknown>>()
const getAll = vi.fn(async (...refs: Array<{ colecao: string; id: string }>) =>
  refs.map((r) => {
    const dado = docs.get(`${r.colecao}/${r.id}`)
    return { id: r.id, exists: dado !== undefined, data: () => dado }
  }),
)
const lotes: Array<{ sets: string[]; deletes: string[] }> = []
const batch = vi.fn(() => {
  const atual = { sets: [] as string[], deletes: [] as string[] }
  lotes.push(atual)
  return {
    set: (r: { colecao: string; id: string }) => void atual.sets.push(`${r.colecao}/${r.id}`),
    delete: (r: { colecao: string; id: string }) => void atual.deletes.push(`${r.colecao}/${r.id}`),
    commit: async () => {},
  }
})
const escritasDiretas: string[] = []
const collection = vi.fn((colecao: string) => ({
  doc: (id: string) => ({
    colecao,
    id,
    get: async () => ({ exists: docs.has(`${colecao}/${id}`), data: () => docs.get(`${colecao}/${id}`) }),
    set: async (dado: Record<string, unknown>) => {
      escritasDiretas.push(`${colecao}/${id}`)
      docs.set(`${colecao}/${id}`, dado)
    },
  }),
  get: async () => ({ docs: [] }) }))

vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => ({ collection, getAll, batch }) }))
vi.mock('../../src/infra/firebase.js', () => ({ iniciarFirebase: () => {} }))

const { ingestaoRepoFirestore } = await import('../../src/infra/firestore-ingestao.js')

beforeEach(() => {
  docs.clear()
  lotes.length = 0
  escritasDiretas.length = 0
  vi.clearAllMocks()
})

const edital = (id: string) => ({ id, objeto: 'x', descricao: '', orgao: 'o', uf: 'DF', municipio: null, modalidade: 'pregao_eletronico' as const, segmento: null, valorEstimado: null, dataPublicacao: 'a', dataLimite: 'b' })

describe('ingestaoRepoFirestore: leitura do que já existe', () => {
  it('lê só os editais pedidos com getAll e devolve o id junto dos dados; quem não existe não aparece', async () => {
    const { id: _id, ...dados } = edital('e1')
    docs.set('editais/e1', dados)
    const mapa = await ingestaoRepoFirestore().editaisExistentes(['e1', 'e2'])
    expect([...mapa.keys()]).toEqual(['e1'])
    expect(mapa.get('e1')).toEqual(edital('e1'))
    expect(getAll).toHaveBeenCalledTimes(1)
    expect(collection).not.toHaveBeenCalledWith('scores')
  })

  it('lê os scores pelo id `empresa_edital`, sem filtrar a coleção', async () => {
    docs.set('scores/emp-a_e1', { empresaId: 'emp-a', editalId: 'e1', nota: 80, faixa: 'alta' })
    const mapa = await ingestaoRepoFirestore().scoresExistentes([
      { empresaId: 'emp-a', editalId: 'e1' },
      { empresaId: 'emp-b', editalId: 'e1' },
    ])
    expect([...mapa.keys()]).toEqual(['emp-a_e1'])
    expect(mapa.get('emp-a_e1')).toMatchObject({ nota: 80 })
  })

  it('divide leituras grandes em chamadas de no máximo 400 documentos e sem nada a ler não consulta', async () => {
    const ids = Array.from({ length: 900 }, (_, i) => `e${i}`)
    await ingestaoRepoFirestore().editaisExistentes(ids)
    expect(getAll.mock.calls.map((c) => c.length)).toEqual([400, 400, 100])
    getAll.mockClear()
    await ingestaoRepoFirestore().scoresExistentes([])
    expect(getAll).not.toHaveBeenCalled()
  })
})

describe('ingestaoRepoFirestore: escrita', () => {
  it('grava e remove só o que recebe, em lotes de até 400', async () => {
    const repo = ingestaoRepoFirestore()
    await repo.gravarEditais([edital('e1'), edital('e2')])
    await repo.gravarScores(Array.from({ length: 401 }, (_, i) => ({ empresaId: 'emp-a', editalId: `e${i}`, nota: 50, faixa: 'media' as const })))
    await repo.removerScores([{ empresaId: 'emp-b', editalId: 'e9' }])
    expect(lotes.map((l) => [l.sets.length, l.deletes.length])).toEqual([[2, 0], [400, 0], [1, 0], [0, 1]])
    expect(lotes[0]!.sets).toEqual(['editais/e1', 'editais/e2'])
    expect(lotes[3]!.deletes).toEqual(['scores/emp-b_e9'])
  })

  it('sem nada para gravar não abre lote', async () => {
    const repo = ingestaoRepoFirestore()
    await repo.gravarEditais([])
    await repo.removerScores([])
    expect(batch).not.toHaveBeenCalled()
  })
})

describe('ingestaoRepoFirestore: onde a ingestão parou (card #84)', () => {
  const estado = { dataFinal: '20261203', iniciadoEm: '2026-11-03', atualizadoEm: '2026-11-03', consultas: { '6:BR': { proximaPagina: 3, totalPaginas: 5, concluida: false } } }

  it('sem documento, não há estado; com ele, lê e escreve só ingestao/estado (1 leitura, 1 escrita)', async () => {
    const repo = ingestaoRepoFirestore()
    expect(await repo.lerEstado()).toBeNull()
    await repo.gravarEstado(estado)
    expect(escritasDiretas).toEqual(['ingestao/estado'])
    expect(lotes).toHaveLength(0)
    expect(await repo.lerEstado()).toEqual(estado)
    expect(getAll).not.toHaveBeenCalled()
  })

  it('documento mal formado é tratado como sem estado (o ciclo recomeça)', async () => {
    docs.set('ingestao/estado', { dataFinal: 'lixo' })
    expect(await ingestaoRepoFirestore().lerEstado()).toBeNull()
  })
})
