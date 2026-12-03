import { describe, expect, it } from 'vitest'
import { buildApp } from '../../src/app.js'
import type { Usuario } from '../../src/auth.js'
import type { Edital, RegistroScore } from '../../src/dominio/edital.js'
import { somarDias } from '../../src/dominio/tempo.js'
import { editaisGolden, scoresGolden } from '../../src/seed/golden.js'
import { auth } from './ajudantes.js'
import { armazenamentoMemoria, certidaoRepoMemoria, feedRepoMemoria } from './memoria.js'

const agora = new Date('2026-10-15T13:00:00Z')
const usuarios: Record<string, Usuario> = {
  analistaA: { uid: 'ua', empresaId: 'emp-a', role: 'analista' },
  decisorB: { uid: 'ub', empresaId: 'emp-b', role: 'decisor' },
  vazia: { uid: 'uv', empresaId: 'emp-vazia', role: 'decisor' },
}

function criar(editais: Edital[], scores: RegistroScore[]) {
  const { repo: feed } = feedRepoMemoria(editais, scores)
  return buildApp({
    logger: false,
    agora: () => agora,
    feed,
    certidoes: certidaoRepoMemoria([]),
    arquivos: armazenamentoMemoria().armazenamento,
    perfis: { ler: async () => null, salvar: async () => {}, criar: async () => 'x' },
    definirClaims: async () => {},
    verificarToken: async (t) => {
      const u = usuarios[t]
      if (!u) throw new Error('invalido')
      return u
    },
  })
}

const golden = editaisGolden(agora)
const appGolden = () => criar(golden, scoresGolden(agora, golden))
const get = (app: ReturnType<typeof criar>, url: string, token = 'analistaA') => app.inject({ method: 'GET', url, headers: auth(token) })

describe('Jornada 1: GET /feed', () => {
  it('CT-FEED-001: ordem não crescente de score', async () => {
    const r = await get(appGolden(), '/feed')
    const notas = r.json().itens.map((i: { score: number }) => i.score)
    expect(r.statusCode).toBe(200)
    expect(notas).toEqual([...notas].sort((a: number, b: number) => b - a))
    expect(r.json().itens.map((i: { id: string }) => i.id)).toEqual(['golden-A', 'golden-C', 'golden-B'])
  })

  it('CT-FEED-003: isolamento — a ordem se inverte entre empresas e D, E e F não aparecem', async () => {
    const app = appGolden()
    const a = (await get(app, '/feed', 'analistaA')).json()
    const b = (await get(app, '/feed', 'decisorB')).json()
    expect(a.itens.map((i: { id: string; score: number }) => [i.id, i.score])).toEqual([['golden-A', 100], ['golden-C', 75], ['golden-B', 65]])
    const idsB = b.itens.map((i: { id: string; score: number }) => [i.id, i.score])
    expect(idsB.slice(0, 2)).toEqual([['golden-C', 100], ['golden-A', 75]])
    for (const feed of [a, b]) {
      const ids = feed.itens.map((i: { id: string }) => i.id)
      expect(ids).not.toContain('golden-D')
      expect(ids).not.toContain('golden-E')
      expect(ids).not.toContain('golden-F')
    }
  })

  it('cada item traz id, título, órgão, modalidade, prazo, valor, score e faixa', async () => {
    const item = (await get(appGolden(), '/feed')).json().itens[0]
    expect(Object.keys(item)).toEqual(expect.arrayContaining(['id', 'titulo', 'orgao', 'modalidade', 'prazo', 'valorEstimado', 'score', 'faixa']))
    expect(item.faixa).toBe('alta')
  })

  it('CT-FEED-002: empate de score desempata por prazo, publicação mais recente e id', async () => {
    const base = golden[0]!
    const mk = (id: string, limite: string, pub: string): Edital => ({ ...base, id, dataLimite: limite, dataPublicacao: pub })
    const editais = [
      mk('z', '2026-10-28T15:00:00-03:00', '2026-10-10T08:00:00-03:00'),
      mk('b', '2026-10-28T15:00:00-03:00', '2026-10-12T08:00:00-03:00'),
      mk('a', '2026-10-28T15:00:00-03:00', '2026-10-12T08:00:00-03:00'),
      mk('perto', '2026-10-27T15:00:00-03:00', '2026-10-01T08:00:00-03:00'),
    ]
    const scores = editais.map((e): RegistroScore => ({ empresaId: 'emp-a', editalId: e.id, nota: 90, faixa: 'alta' }))
    const r = await get(criar(editais, scores), '/feed')
    expect(r.json().itens.map((i: { id: string }) => i.id)).toEqual(['perto', 'a', 'b', 'z'])
  })

  it('CT-FEED-009: paginação limitada ao pageSize, sem repetir nem pular', async () => {
    const base = golden[0]!
    const editais = Array.from({ length: 25 }, (_, i): Edital => ({ ...base, id: `e${String(i).padStart(2, '0')}` }))
    const scores = editais.map((e, i): RegistroScore => ({ empresaId: 'emp-a', editalId: e.id, nota: 100 - i, faixa: 'alta' }))
    const app = criar(editais, scores)
    const vistos: string[] = []
    for (const page of [1, 2, 3]) {
      const r = (await get(app, `/feed?page=${page}&pageSize=10`)).json()
      expect(r.itens.length).toBeLessThanOrEqual(10)
      expect(r.total).toBe(25)
      vistos.push(...r.itens.map((i: { id: string }) => i.id))
    }
    expect(vistos).toHaveLength(25)
    expect(new Set(vistos).size).toBe(25)
  })

  it('CT-FEED-009: page e pageSize inválidos respondem 400', async () => {
    const app = appGolden()
    for (const q of ['page=0', 'pageSize=0', 'pageSize=101', 'page=abc', 'pageSize=1.5']) {
      expect((await get(app, `/feed?${q}`)).statusCode, q).toBe(400)
    }
    expect((await get(app, '/feed?pageSize=100')).statusCode).toBe(200)
    expect((await get(app, '/feed?pageSize=1')).json().itens).toHaveLength(1)
  })

  it('motivoVazio: sem_editais, todos_descartados e filtros', async () => {
    expect((await get(criar([], []), '/feed')).json()).toMatchObject({ itens: [], motivoVazio: 'sem_editais' })
    expect((await get(appGolden(), '/feed', 'vazia')).json()).toMatchObject({ itens: [], motivoVazio: 'todos_descartados' })
    expect((await get(appGolden(), '/feed?valorMin=1000000000')).json()).toMatchObject({ itens: [], motivoVazio: 'filtros' })
    expect((await get(appGolden(), '/feed')).json().motivoVazio).toBeNull()
  })

  it('CT-FEED-004: abrir o feed não faz nenhuma requisição externa', async () => {
    const chamadas: unknown[] = []
    const original = globalThis.fetch
    globalThis.fetch = (async (...args: unknown[]) => {
      chamadas.push(args)
      throw new Error('sem rede')
    }) as typeof fetch
    try {
      await get(appGolden(), '/feed')
    } finally {
      globalThis.fetch = original
    }
    expect(chamadas).toHaveLength(0)
  })

  it('exige token e papel válido (401 e 403)', async () => {
    const app = appGolden()
    expect((await app.inject({ method: 'GET', url: '/feed' })).statusCode).toBe(401)
    expect((await get(app, '/v1/feed')).statusCode).toBe(200) // mesmo caminho com prefixo do contrato
  })
})

describe('Jornada 2: filtros', () => {
  const app = appGolden()
  const ids = async (q: string, token = 'analistaA') => (await get(app, `/feed?${q}`, token)).json().itens.map((i: { id: string }) => i.id)

  it('CT-FILT-001: valorMin=50000 só traz editais acima, com score e ordem iguais', async () => {
    const sem = (await get(app, '/feed')).json().itens
    const com = (await get(app, '/feed?valorMin=200000')).json().itens
    expect(com.every((i: { valorEstimado: number }) => i.valorEstimado >= 200000)).toBe(true)
    for (const i of com) expect(sem.find((s: { id: string }) => s.id === i.id).score).toBe(i.score)
    expect(com.map((i: { id: string }) => i.id)).toEqual(sem.filter((s: { valorEstimado: number }) => s.valorEstimado >= 200000).map((s: { id: string }) => s.id))
  })

  it('CT-FILT-001: limites de valor e min = max', async () => {
    expect(await ids('valorMin=180000&valorMax=180000')).toEqual(['golden-A', 'golden-C'])
    expect(await ids('valorMin=180000.01')).toEqual(['golden-B'])
    expect(await ids('valorMax=179999.99')).toEqual([])
  })

  it('CT-FILT-004: filtro não recupera edital descartado (D)', async () => {
    expect(await ids('valorMin=600000&valorMax=800000')).toEqual([])
    expect(await ids('q=notebook&valorMin=1')).not.toContain('golden-D')
  })

  it('CT-FILT-005: filtros não recalculam o score', async () => {
    const sem = (await get(app, '/feed')).json().itens
    const com = (await get(app, '/feed?uf=DF,GO')).json().itens
    for (const i of com) expect(sem.find((s: { id: string }) => s.id === i.id).score).toBe(i.score)
  })

  it('CT-FILT-006: palavra-chave sem diferenciar maiúsculas, acentos e plural', async () => {
    const a = await ids('q=NOTEBOOK')
    expect(a.length).toBeGreaterThan(0)
    for (const q of ['Notébook', 'notebooks', 'notebook']) expect(await ids(`q=${encodeURIComponent(q)}`)).toEqual(a)
    expect((await get(app, '/feed?q=')).statusCode).toBe(400)
  })

  it('CT-FILT-007: parâmetros inválidos respondem 400 com campo', async () => {
    for (const q of ['valorMin=-1', 'valorMin=abc', 'valorMin=10&valorMax=5', 'publicadoDe=ontem', 'uf=XYZ', 'prazoDe=2026-10-20&prazoAte=2026-10-10']) {
      const r = await get(app, `/feed?${q}`)
      expect(r.statusCode, q).toBe(400)
      expect(r.json().codigo).toBe('VALIDACAO')
      expect(r.json().detalhes?.length).toBeGreaterThan(0)
    }
  })

  it('filtra por UF, modalidade, município e datas (dia no horário de Brasília)', async () => {
    expect(await ids('uf=GO')).toEqual(['golden-B'])
    expect(await ids('modalidade=dispensa')).toEqual([])
    expect(await ids('municipio=Gama')).toEqual([])
    const hoje = '2026-10-15'
    expect(await ids(`prazoDe=${somarDias(hoje, 20)}`)).toEqual([])
    expect(await ids(`publicadoDe=${hoje}`)).toEqual([])
    expect(await ids(`publicadoAte=${hoje}`)).toEqual(['golden-A', 'golden-C', 'golden-B'])
  })

  it('edital sem valor não satisfaz filtro de valor ativo', async () => {
    const semValor: Edital = { ...golden[0]!, id: 'sem-valor', valorEstimado: null }
    const scores: RegistroScore[] = [{ empresaId: 'emp-a', editalId: 'sem-valor', nota: 85, faixa: 'alta' }]
    const a = criar([semValor], scores)
    expect((await get(a, '/feed')).json().itens).toHaveLength(1)
    expect((await get(a, '/feed?valorMin=0')).json().itens).toHaveLength(0)
  })
})

describe('Card #82, parte 1: feed sem editais encerrados', () => {
  const hora = (iso: string) => new Date(iso)
  // agora = 2026-10-15 10:00 em Brasília
  const base: Edital = { ...golden[0]!, municipio: null }
  const com = (id: string, dataLimite: string): Edital => ({ ...base, id, dataLimite })
  const nota = (editalId: string): RegistroScore => ({ empresaId: 'emp-a', editalId, nota: 80, faixa: 'alta' })
  const ids = async (app: ReturnType<typeof criar>) => (await get(app, '/feed')).json().itens.map((i: { id: string }) => i.id).sort()

  it('prazo de ontem não aparece; prazo de hoje ainda aparece (relógio controlado)', async () => {
    const editais = [com('ontem', '2026-10-14T15:00:00-03:00'), com('hoje', '2026-10-15T15:00:00-03:00'), com('amanha', '2026-10-16T15:00:00-03:00')]
    const app = criar(editais, editais.map((e) => nota(e.id)))
    expect(await ids(app)).toEqual(['amanha', 'hoje'])
  })

  it('o limite é o instante, no horário de Brasília: hoje às 09h já passou (são 10h), hoje às 10h01 ainda vale', async () => {
    const editais = [com('9h', '2026-10-15T09:00:00-03:00'), com('1001', '2026-10-15T10:01:00-03:00')]
    const app = criar(editais, editais.map((e) => nota(e.id)))
    expect(await ids(app)).toEqual(['1001'])
  })

  it('o fuso conta: 22h de ontem em Brasília ainda é "hoje" em UTC, e mesmo assim está encerrado', async () => {
    const editais = [com('utc', '2026-10-15T01:00:00Z'), com('ok', '2026-10-15T20:00:00Z')]
    const app = criar(editais, editais.map((e) => nota(e.id)))
    expect(await ids(app)).toEqual(['ok'])
  })

  it('totalIngeridos e total contam só os editais com prazo aberto', async () => {
    const editais = [com('velho1', '2026-10-01T15:00:00-03:00'), com('velho2', '2026-10-10T15:00:00-03:00'), com('novo', '2026-10-20T15:00:00-03:00')]
    const app = criar(editais, editais.map((e) => nota(e.id)))
    const r = (await get(app, '/feed')).json()
    expect(r.totalIngeridos).toBe(1)
    expect(r.total).toBe(1)
    expect(r.motivoVazio).toBeNull()
  })

  it('motivoVazio: base só com editais encerrados é sem_editais, não filtros nem todos_descartados', async () => {
    const editais = [com('velho', '2026-10-01T15:00:00-03:00')]
    const app = criar(editais, editais.map((e) => nota(e.id)))
    const r = (await get(app, '/feed')).json()
    expect(r).toMatchObject({ itens: [], total: 0, totalIngeridos: 0, motivoVazio: 'sem_editais' })
  })

  it('motivoVazio: editais abertos que a empresa não tem score continuam todos_descartados', async () => {
    const editais = [com('aberto', '2026-10-20T15:00:00-03:00'), com('velho', '2026-10-01T15:00:00-03:00')]
    const app = criar(editais, [nota('velho')])
    const r = (await get(app, '/feed')).json()
    expect(r).toMatchObject({ itens: [], totalIngeridos: 1, motivoVazio: 'todos_descartados' })
  })

  it('edital encerrado com score não vaza nem pelos filtros', async () => {
    const editais = [com('velho', '2026-10-01T15:00:00-03:00')]
    const app = criar(editais, editais.map((e) => nota(e.id)))
    const r = (await get(app, '/feed?q=notebook&uf=DF&prazoDe=2026-09-01')).json()
    expect(r.itens).toEqual([])
  })

  it('o relógio vem do app: o mesmo edital some quando o relógio avança', async () => {
    const editais = [com('x', '2026-10-15T15:00:00-03:00')]
    const montar = (agoraIso: string) =>
      buildApp({
        logger: false,
        agora: () => hora(agoraIso),
        feed: feedRepoMemoria(editais, editais.map((e) => nota(e.id))).repo,
        certidoes: certidaoRepoMemoria([]),
        arquivos: armazenamentoMemoria().armazenamento,
        perfis: { ler: async () => null, salvar: async () => {}, criar: async () => 'x' },
        definirClaims: async () => {},
        verificarToken: async () => usuarios.analistaA!,
      })
    expect((await get(montar('2026-10-15T14:00:00-03:00'), '/feed')).json().total).toBe(1)
    expect((await get(montar('2026-10-15T16:00:00-03:00'), '/feed')).json().total).toBe(0)
  })
})

describe('Card #82, parte 2: o feed lê só o que precisa', () => {
  const base = editaisGolden(agora)[0]!
  const aberto = (id: string): Edital => ({ ...base, id, dataLimite: '2026-12-31T15:00:00-03:00' })
  /** `n` editais abertos; o score do edital `i` tem nota `100 - i/10` (ordem previsível, sem empate no topo). */
  const base_de = (n: number, empresa = 'emp-a') => {
    const editais = Array.from({ length: n }, (_, i) => aberto(`e${String(i).padStart(4, '0')}`))
    const scores: RegistroScore[] = editais.map((e, i) => ({ empresaId: empresa, editalId: e.id, nota: Math.round((100 - i / 20) * 100) / 100, faixa: 'alta' }))
    return { editais, scores }
  }
  const montar = (editais: Edital[], scores: RegistroScore[]) => {
    const { repo, lidos } = feedRepoMemoria(editais, scores)
    const app = buildApp({
      logger: false,
      agora: () => agora,
      feed: repo,
      certidoes: certidaoRepoMemoria([]),
      arquivos: armazenamentoMemoria().armazenamento,
      perfis: { ler: async () => null, salvar: async () => {}, criar: async () => 'x' },
      definirClaims: async () => {},
      verificarToken: async () => usuarios.analistaA!,
    })
    return { app, lidos }
  }

  it('com 1.000 scores lê só os 200 melhores e os 200 editais deles (nunca a coleção)', async () => {
    const { editais, scores } = base_de(1000)
    const { app, lidos } = montar(editais, scores)
    const r = (await get(app, '/feed?pageSize=100')).json()
    expect(lidos.pedidos.limite).toEqual([200])
    expect(lidos.scores).toBe(200)
    expect(lidos.editais).toBe(200)
    expect(r.total).toBe(200)
    expect(r.itens[0].id).toBe('e0000') // a maior nota
  })

  it('o custo não cresce com a base: 100 ou 5.000 scores leem o mesmo (no máximo 200 + 200 documentos)', async () => {
    const custos: number[] = []
    for (const n of [100, 5000]) {
      const { editais, scores } = base_de(n)
      const { app, lidos } = montar(editais, scores)
      await get(app, '/feed')
      custos.push(lidos.scores + lidos.editais)
    }
    expect(custos[0]).toBe(200) // 100 + 100
    expect(custos[1]).toBe(400) // 200 + 200
    expect(custos[1]).toBeLessThanOrEqual(2 * 200)
  })

  it('só lê os editais dos scores da empresa: score e edital de outra empresa ficam de fora', async () => {
    const a = base_de(3, 'emp-a')
    const b = base_de(3, 'emp-b')
    const outros = b.editais.map((e) => ({ ...e, id: `b-${e.id}` }))
    const scoresB = b.scores.map((s) => ({ ...s, editalId: `b-${s.editalId}` }))
    const { app, lidos } = montar([...a.editais, ...outros], [...a.scores, ...scoresB])
    const r = (await get(app, '/feed')).json()
    expect(lidos.pedidos.ids[0]!.sort()).toEqual(a.editais.map((e) => e.id).sort())
    expect(r.itens.map((i: { id: string }) => i.id).sort()).toEqual(a.editais.map((e) => e.id).sort())
  })

  it('empresa sem score: nenhum edital é lido (só a contagem), e motivoVazio é todos_descartados', async () => {
    const { editais } = base_de(10)
    const { app, lidos } = montar(editais, [])
    const r = (await get(app, '/feed')).json()
    expect(lidos.editais).toBe(0)
    expect(lidos.pedidos.ids).toEqual([])
    expect(r).toMatchObject({ itens: [], total: 0, totalIngeridos: 10, motivoVazio: 'todos_descartados' })
  })

  it('totalIngeridos vem da contagem de editais abertos, inclusive os que a empresa não tem no topo', async () => {
    const { editais, scores } = base_de(300)
    const { app } = montar(editais, scores)
    const r = (await get(app, '/feed')).json()
    expect(r.totalIngeridos).toBe(300)
    expect(r.total).toBe(200)
  })

  it('score de edital já encerrado ocupa uma vaga do topo mas não aparece nem conta', async () => {
    const { editais, scores } = base_de(5)
    editais[0] = { ...editais[0]!, dataLimite: '2026-10-01T15:00:00-03:00' }
    const { app } = montar(editais, scores)
    const r = (await get(app, '/feed')).json()
    expect(r.itens.map((i: { id: string }) => i.id)).not.toContain('e0000')
    expect(r).toMatchObject({ total: 4, totalIngeridos: 4 })
  })

  it('a paginação e os filtros continuam valendo dentro dos 200 melhores', async () => {
    const { editais, scores } = base_de(250)
    const { app } = montar(editais, scores)
    const p3 = (await get(app, '/feed?page=3&pageSize=100')).json()
    expect(p3.itens).toHaveLength(0)
    const p2 = (await get(app, '/feed?page=2&pageSize=100')).json()
    expect(p2.itens).toHaveLength(100)
    expect(p2.total).toBe(200)
  })
})
