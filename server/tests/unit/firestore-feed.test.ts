import { beforeEach, describe, expect, it, vi } from 'vitest'

// O Firestore é simulado: o teste confere a forma das consultas do feed (a cota é por documento), sem emulador e sem rede.
const chamadas: string[] = []
const docs = new Map<string, Record<string, unknown>>()
const getAll = vi.fn(async (...refs: Array<{ id: string }>) => refs.map((r) => ({ id: r.id, exists: docs.has(r.id), data: () => docs.get(r.id) })))

function consulta(colecao: string) {
  const q = {
    where: (campo: string, op: string, valor: unknown) => (chamadas.push(`${colecao}.where(${campo} ${op} ${String(valor)})`), q),
    orderBy: (campo: string, dir: string) => (chamadas.push(`${colecao}.orderBy(${campo} ${dir})`), q),
    limit: (n: number) => (chamadas.push(`${colecao}.limit(${n})`), q),
    get: async () => ({ docs: [{ data: () => ({ empresaId: 'emp-a', editalId: 'e1', nota: 90, faixa: 'alta' }) }] }),
    count: () => (chamadas.push(`${colecao}.count()`), { get: async () => ({ data: () => ({ count: 7 }) }) }),
    doc: (id: string) => ({ id }),
  }
  return q
}
vi.mock('firebase-admin/firestore', () => ({ getFirestore: () => ({ collection: consulta, getAll }) }))
vi.mock('../../src/infra/firebase.js', () => ({ iniciarFirebase: () => {} }))

const { feedRepoFirestore } = await import('../../src/infra/firestore-feed.js')

beforeEach(() => {
  chamadas.length = 0
  docs.clear()
  vi.clearAllMocks()
})

describe('feedRepoFirestore', () => {
  it('melhores scores: filtra a empresa, ordena por nota e id e limita (índice empresaId, nota desc, editalId)', async () => {
    const r = await feedRepoFirestore().melhoresScores('emp-a', 200)
    expect(chamadas).toEqual(['scores.where(empresaId == emp-a)', 'scores.orderBy(nota desc)', 'scores.orderBy(editalId asc)', 'scores.limit(200)'])
    expect(r).toEqual([{ empresaId: 'emp-a', editalId: 'e1', nota: 90, faixa: 'alta' }])
  })

  it('editais por id: getAll só dos ids pedidos, com o id junto dos dados; quem não existe não vem', async () => {
    docs.set('e1', { objeto: 'x' })
    const r = await feedRepoFirestore().editaisPorId(['e1', 'e2'])
    expect(r).toEqual([{ objeto: 'x', id: 'e1' }])
    expect(getAll).toHaveBeenCalledTimes(1)
  })

  it('editais por id: em blocos de no máximo 400 e sem ids não consulta', async () => {
    await feedRepoFirestore().editaisPorId(Array.from({ length: 900 }, (_, i) => `e${i}`))
    expect(getAll.mock.calls.map((c) => c.length)).toEqual([400, 400, 100])
    getAll.mockClear()
    await feedRepoFirestore().editaisPorId([])
    expect(getAll).not.toHaveBeenCalled()
  })

  it('conta os editais abertos com count() (sem ler documentos), por dataLimite em UTC', async () => {
    const n = await feedRepoFirestore().contarEditaisAbertos(new Date('2026-10-15T13:00:00Z'))
    expect(n).toBe(7)
    expect(chamadas).toEqual(['editais.where(dataLimite >= 2026-10-15T13:00:00.000Z)', 'editais.count()'])
  })
})
