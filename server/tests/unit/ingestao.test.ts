import { readFileSync } from 'node:fs'
import { Writable } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { buildApp } from '../../src/app.js'
import type { Usuario } from '../../src/auth.js'
import type { Edital, RegistroScore } from '../../src/dominio/edital.js'
import { criarFontePncp, opcoesPncpDoAmbiente } from '../../src/ingestao/cliente-pncp.js'
import { contratacoesFixture, fonteFixture } from '../../src/ingestao/fixtures.js'
import { dataComFuso, idDoEdital, normalizarContratacao } from '../../src/ingestao/pncp.js'
import { lerEstadoSeguro, type EstadoIngestao } from '../../src/ingestao/estado.js'
import { criarExecutor, EXECUCAO_PRESA_MS } from '../../src/ingestao/execucao.js'
import { buscaPorPerfilDoAmbiente, executarIngestao, MAX_EDITAIS_PADRAO, maxEditaisDoAmbiente, type IngestaoRepo, type ResultadoIngestao } from '../../src/ingestao/servico.js'
import { PerfilEntrada, type PerfilDados } from '../../src/perfil/schema.js'
import { EMPRESAS } from '../../src/seed/golden.js'
import { auth } from './ajudantes.js'

/** Ingestão do PNCP: adapter, cliente HTTP, serviço (editais + scores), rota do job e saúde da API. */
const agora = new Date('2026-11-03T13:00:00Z') // terça-feira, 10h em Brasília
const lerJson = (nome: string) => JSON.parse(readFileSync(new URL(`../fixtures/pncp/${nome}`, import.meta.url), 'utf8'))
const pagina1 = lerJson('proposta-pregao-pagina-1.json')
const pagina2 = lerJson('proposta-pregao-pagina-2.json')

describe('adapter do PNCP', () => {
  it('converte data sem fuso para Brasília (UTC-03:00) e respeita fuso explícito', () => {
    expect(dataComFuso('2026-11-20T09:00:00')).toBe('2026-11-20T12:00:00.000Z')
    expect(dataComFuso('2026-11-25T14:00:00-03:00')).toBe('2026-11-25T17:00:00.000Z')
    expect(dataComFuso('2026-11-20T12:00:00Z')).toBe('2026-11-20T12:00:00.000Z')
    expect(dataComFuso('2026-11-02')).toBe('2026-11-02T03:00:00.000Z')
    expect(dataComFuso('lixo')).toBeNull()
    expect(dataComFuso(null)).toBeNull()
  })

  it('o id do edital não tem "/" (vira id de documento e parâmetro de rota)', () => {
    expect(idDoEdital('00394460000141-1-000321/2026')).toBe('00394460000141-1-000321-2026')
  })

  it('normaliza uma contratação completa para o Edital do domínio', () => {
    const r = normalizarContratacao(pagina1.data[0], agora)
    expect(r).toEqual({
      edital: {
        id: '00394460000141-1-000321-2026',
        objeto: 'Aquisição de notebooks para laboratórios de informática',
        descricao: 'Garantia mínima de 36 meses.',
        orgao: 'Universidade de Brasília',
        uf: 'DF',
        municipio: 'Brasília',
        modalidade: 'pregao_eletronico',
        segmento: null,
        valorEstimado: 180000.5,
        dataPublicacao: '2026-11-02T03:00:00.000Z',
        dataLimite: '2026-11-20T12:00:00.000Z',
      },
    })
  })

  it('valor 0 (sigiloso) vira null; sem razão social usa o nome da unidade; sem município vira null', () => {
    const r = normalizarContratacao(pagina1.data[1], agora)
    expect(r).toMatchObject({ edital: { valorEstimado: null, orgao: 'Prefeitura de Goiânia', descricao: '' } })
    const sem = normalizarContratacao({ ...pagina2.data[0], unidadeOrgao: { ufSigla: 'rs' } }, agora)
    expect(sem).toMatchObject({ edital: { uf: 'RS', municipio: null } })
  })

  it('lê o órgão em `razaoSocial` (resposta real do PNCP) e em `razaosocial` (manual)', () => {
    const real = {
      numeroControlePNCP: '08761140000194-1-000040/2025',
      objetoCompra: 'REGISTRO DE PREÇOS PARA AQUISIÇÃO DE EQUIPAMENTOS DE SEGURANÇA',
      informacaoComplementar: 'EQUIPAMENTOS DE SEGURANÇA PARA GAR',
      modalidadeId: 6,
      valorTotalEstimado: 9732643.43,
      dataPublicacaoPncp: '2025-03-13T14:10:37',
      dataEncerramentoProposta: '2026-11-09T23:59:59',
      orgaoEntidade: { cnpj: '08761140000194', razaoSocial: 'SECRETARIA DE ESTADO DA ADMINISTRACAO', poderId: 'E', esferaId: 'E' },
      unidadeOrgao: { ufSigla: 'PB', municipioNome: 'João Pessoa', nomeUnidade: 'UNIDADE X' },
    }
    expect(normalizarContratacao(real, agora)).toMatchObject({
      edital: { id: '08761140000194-1-000040-2025', orgao: 'SECRETARIA DE ESTADO DA ADMINISTRACAO', uf: 'PB', modalidade: 'pregao_eletronico' },
    })
    const manual = { ...real, orgaoEntidade: { razaosocial: 'ORGAO DO MANUAL' } }
    expect(normalizarContratacao(manual, agora)).toMatchObject({ edital: { orgao: 'ORGAO DO MANUAL' } })
  })

  it('mapeia as modalidades suportadas e ignora as demais', () => {
    const modalidade = (id: number) => normalizarContratacao({ ...pagina2.data[0], modalidadeId: id }, agora)
    expect(modalidade(6)).toMatchObject({ edital: { modalidade: 'pregao_eletronico' } })
    expect(modalidade(4)).toMatchObject({ edital: { modalidade: 'concorrencia' } })
    expect(modalidade(5)).toMatchObject({ edital: { modalidade: 'concorrencia' } })
    expect(modalidade(8)).toMatchObject({ edital: { modalidade: 'dispensa' } })
    for (const id of [1, 7, 9, 12]) expect(modalidade(id)).toEqual({ ignorada: 'modalidade' })
  })

  it('ignora: sem prazo, proposta já encerrada, sem UF e registro inválido', () => {
    const base = pagina2.data[0]
    expect(normalizarContratacao({ ...base, dataEncerramentoProposta: null }, agora)).toEqual({ ignorada: 'sem_prazo' })
    expect(normalizarContratacao({ ...base, dataEncerramentoProposta: '2026-11-03T09:59:00' }, agora)).toEqual({ ignorada: 'encerrada' })
    expect(normalizarContratacao({ ...base, unidadeOrgao: { ufSigla: '' } }, agora)).toEqual({ ignorada: 'sem_uf' })
    expect(normalizarContratacao({ ...base, unidadeOrgao: null }, agora)).toEqual({ ignorada: 'sem_uf' })
    expect(normalizarContratacao({ ...base, objetoCompra: '   ' }, agora)).toEqual({ ignorada: 'invalida' })
    expect(normalizarContratacao({ modalidadeId: 6 }, agora)).toEqual({ ignorada: 'invalida' })
    expect(normalizarContratacao(null, agora)).toEqual({ ignorada: 'invalida' })
  })
})

describe('opções do PNCP pelo ambiente', () => {
  it('lê as variáveis, usa o padrão quando faltam e recusa valor inválido', () => {
    expect(opcoesPncpDoAmbiente({})).toEqual({ baseUrl: undefined, diasAFrente: undefined, maxPaginas: undefined, intervaloMs: undefined })
    expect(opcoesPncpDoAmbiente({ PNCP_MAX_PAGINAS: '2', PNCP_INTERVALO_MS: '8000', PNCP_DIAS_A_FRENTE: '15', PNCP_BASE_URL: 'http://x' })).toEqual({
      baseUrl: 'http://x', diasAFrente: 15, maxPaginas: 2, intervaloMs: 8000,
    })
    expect(() => opcoesPncpDoAmbiente({ PNCP_MAX_PAGINAS: 'abc' })).toThrow(/PNCP_MAX_PAGINAS inválida/)
  })
})

describe('cliente do PNCP', () => {
  const resposta = (corpo: unknown, status = 200) =>
    status === 204 ? new Response(null, { status }) : new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } })
  const semEspera = async () => {}

  it('consulta propostas em aberto por modalidade, pagina até acabar e não repete modalidade vazia (204)', async () => {
    const urls: string[] = []
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const u = new URL(String(url))
      urls.push(String(url))
      if (u.searchParams.get('codigoModalidadeContratacao') !== '6') return resposta(null, 204)
      return resposta(u.searchParams.get('pagina') === '1' ? pagina1 : pagina2)
    })
    const busca = await criarFontePncp({ fetchImpl: fetchImpl as unknown as typeof fetch, esperar: semEspera })(agora)

    expect(busca.contratacoes).toHaveLength(3)
    expect(busca.falhas).toEqual([])
    const u6 = urls.filter((u) => u.includes('codigoModalidadeContratacao=6'))
    expect(u6).toHaveLength(2) // páginas 1 e 2
    const primeira = new URL(u6[0]!)
    expect(primeira.origin + primeira.pathname).toBe('https://pncp.gov.br/api/consulta/v1/contratacoes/proposta')
    expect(primeira.searchParams.get('dataFinal')).toBe('20261203') // hoje (03/11) + 30 dias
    expect(primeira.searchParams.get('pagina')).toBe('1')
    expect(primeira.searchParams.get('tamanhoPagina')).toBe('50')
    expect(primeira.searchParams.has('dataInicial')).toBe(false)
    // As outras 3 modalidades (4, 5, 8) responderam 204 e pararam na 1ª página.
    expect(urls).toHaveLength(2 + 3)
  })

  it('repete em 503 e 429 e depois segue; não repete em 400 nem 422', async () => {
    const esperar = vi.fn(async () => {})
    let chamadas = 0
    const instavel = vi.fn(async () => (++chamadas === 1 ? resposta({}, 503) : chamadas === 2 ? resposta({}, 429) : resposta(pagina2)))
    const ok = await criarFontePncp({ modalidades: [6], fetchImpl: instavel as unknown as typeof fetch, esperar })(agora)
    expect(ok.contratacoes).toHaveLength(1)
    expect(instavel).toHaveBeenCalledTimes(3)
    expect(esperar).toHaveBeenCalledTimes(2)

    for (const status of [400, 422]) {
      const ruim = vi.fn(async () => resposta({}, status))
      await expect(criarFontePncp({ modalidades: [6], fetchImpl: ruim as unknown as typeof fetch, esperar })(agora)).rejects.toThrow()
      expect(ruim, String(status)).toHaveBeenCalledTimes(1)
    }
  })

  it('429: respeita o Retry-After, espera cada vez mais (limite de taxa do PNCP) e segue com o que já coletou se as falhas vierem depois', async () => {
    const esperas: number[] = []
    const esperar = async (ms: number) => void esperas.push(ms)
    let n = 0
    const limitado = vi.fn(async () => {
      n++
      if (n === 1) return new Response('{}', { status: 429, headers: { 'retry-after': '7' } })
      if (n <= 3) return new Response('{}', { status: 429 })
      return resposta(pagina2)
    })
    const ok = await criarFontePncp({ modalidades: [6], fetchImpl: limitado as unknown as typeof fetch, esperar })(agora)
    expect(ok.contratacoes).toHaveLength(1)
    expect(esperas).toEqual([7000, 10_000, 20_000]) // Retry-After; sem ele, 429 espera 10 s e 20 s (5 s × 2^n)

    // Padrões: pausa de 5 s entre requisições e 3 páginas por modalidade (o PNCP aceita poucas chamadas por minuto).
    const padrao: number[] = []
    const vazio = vi.fn(async () => resposta(null, 204))
    await criarFontePncp({ modalidades: [6, 4], fetchImpl: vazio as unknown as typeof fetch, esperar: async (ms) => void padrao.push(ms) })(agora)
    expect(padrao).toEqual([5000])

    // Pausa entre requisições (páginas e modalidades): 1ª sem pausa, as demais com `intervaloMs`.
    const pausas: number[] = []
    const fetchImpl = vi.fn(async () => resposta(null, 204))
    await criarFontePncp({ modalidades: [6, 4, 5], intervaloMs: 123, fetchImpl: fetchImpl as unknown as typeof fetch, esperar: async (ms) => void pausas.push(ms) })(agora)
    expect(pausas).toEqual([123, 123])

    // Páginas já coletadas não se perdem se a modalidade falha depois (todas falhando = só erro se nada veio).
    let k = 0
    const meio = vi.fn(async () => (++k === 1 ? resposta({ ...pagina1, paginasRestantes: 1 }) : resposta({}, 429)))
    const parcial = await criarFontePncp({ modalidades: [6], tentativas: 1, fetchImpl: meio as unknown as typeof fetch, esperar: semEspera })(agora)
    expect(parcial.contratacoes.length).toBeGreaterThan(0)
    expect(parcial.falhas).toEqual(['modalidade 6: HTTP 429'])
  })

  it('uma modalidade que falha não derruba as outras; se todas falham, dá erro', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) =>
      new URL(String(url)).searchParams.get('codigoModalidadeContratacao') === '4' ? resposta({}, 500) : resposta(pagina2),
    )
    const parcial = await criarFontePncp({ modalidades: [6, 4], tentativas: 2, fetchImpl: fetchImpl as unknown as typeof fetch, esperar: semEspera })(agora)
    expect(parcial.contratacoes).toHaveLength(1)
    expect(parcial.falhas).toEqual(['modalidade 4: HTTP 500'])

    const rede = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })
    await expect(criarFontePncp({ modalidades: [6], tentativas: 2, fetchImpl: rede as unknown as typeof fetch, esperar: semEspera })(agora)).rejects.toThrow(/Nenhuma modalidade/)
    // O erro final diz o porquê (tipo/código de rede), sem a mensagem original nem a URL.
    await expect(criarFontePncp({ modalidades: [6], tentativas: 1, fetchImpl: rede as unknown as typeof fetch, esperar: semEspera })(agora)).rejects.toThrow(/modalidade 6: sem resposta \(/)
  })

  it('com filtro dos perfis: uma consulta por modalidade e por UF, com o parâmetro `uf`', async () => {
    const urls: URL[] = []
    const fetchImpl = vi.fn(async (url: string | URL | Request) => (urls.push(new URL(String(url))), resposta(null, 204)))
    await criarFontePncp({ fetchImpl: fetchImpl as unknown as typeof fetch, esperar: semEspera })(agora, { ufs: ['DF', 'GO'], modalidades: [6, 8] })
    expect(urls.map((u) => `${u.searchParams.get('codigoModalidadeContratacao')}/${u.searchParams.get('uf')}`)).toEqual(['6/DF', '6/GO', '8/DF', '8/GO'])
  })

  it('com filtro nacional (ufs nulo): sem o parâmetro `uf`; só as modalidades pedidas (as do padrão do cliente não entram)', async () => {
    const urls: URL[] = []
    const fetchImpl = vi.fn(async (url: string | URL | Request) => (urls.push(new URL(String(url))), resposta(null, 204)))
    await criarFontePncp({ modalidades: [4, 5, 6, 8], fetchImpl: fetchImpl as unknown as typeof fetch, esperar: semEspera })(agora, { ufs: null, modalidades: [8] })
    expect(urls).toHaveLength(1)
    expect(urls[0]!.searchParams.get('codigoModalidadeContratacao')).toBe('8')
    expect(urls[0]!.searchParams.has('uf')).toBe(false)
  })

  it('sem filtro, mantém o comportamento de antes (modalidades do padrão, sem `uf`)', async () => {
    const urls: URL[] = []
    const fetchImpl = vi.fn(async (url: string | URL | Request) => (urls.push(new URL(String(url))), resposta(null, 204)))
    await criarFontePncp({ fetchImpl: fetchImpl as unknown as typeof fetch, esperar: semEspera })(agora)
    expect(urls.map((u) => u.searchParams.get('codigoModalidadeContratacao'))).toEqual(['4', '5', '6', '8'])
    expect(urls.every((u) => !u.searchParams.has('uf'))).toBe(true)
  })

  it('a falha de uma UF indica modalidade e UF e não derruba as outras; se todas as consultas falham, dá erro', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => (new URL(String(url)).searchParams.get('uf') === 'GO' ? resposta({}, 500) : resposta(pagina2)))
    const parcial = await criarFontePncp({ tentativas: 1, fetchImpl: fetchImpl as unknown as typeof fetch, esperar: semEspera })(agora, { ufs: ['DF', 'GO'], modalidades: [6] })
    expect(parcial.contratacoes).toHaveLength(1)
    expect(parcial.falhas).toEqual(['modalidade 6 (GO): HTTP 500'])

    const ruim = vi.fn(async () => resposta({}, 500))
    await expect(criarFontePncp({ tentativas: 1, fetchImpl: ruim as unknown as typeof fetch, esperar: semEspera })(agora, { ufs: ['DF', 'GO'], modalidades: [6] })).rejects.toThrow(/Nenhuma modalidade/)
  })

  it('respeita o teto de páginas por modalidade', async () => {
    const infinita = vi.fn(async () => resposta({ ...pagina1, paginasRestantes: 99 }))
    const busca = await criarFontePncp({ modalidades: [6], maxPaginas: 3, fetchImpl: infinita as unknown as typeof fetch, esperar: semEspera })(agora)
    expect(infinita).toHaveBeenCalledTimes(3)
    expect(busca.contratacoes).toHaveLength(6)
  })
})


describe('ingestão que retoma de onde parou (card #84)', () => {
  const total = 5 // o PNCP tem 5 páginas de uma contratação cada
  const contratacao = (n: number) => ({ numeroControlePNCP: `00394460000141-1-${String(n).padStart(6, '0')}/2026`, n })
  const resposta = (corpo: unknown, status = 200) =>
    status === 204 ? new Response(null, { status }) : new Response(JSON.stringify(corpo), { status, headers: { 'content-type': 'application/json' } })
  const semEspera = async () => {}

  /** PNCP de mentira com 5 páginas na modalidade 6; `falhar` faz a página falhar (500) enquanto estiver definida. */
  function pncp(falhar: { pagina?: number } = {}) {
    const pedidas: Array<{ pagina: number; dataFinal: string }> = []
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const u = new URL(String(url))
      const pagina = Number(u.searchParams.get('pagina'))
      pedidas.push({ pagina, dataFinal: u.searchParams.get('dataFinal')! })
      if (falhar.pagina === pagina) return resposta({}, 500)
      if (pagina > total) return resposta(null, 204)
      return resposta({ data: [contratacao(pagina)], totalPaginas: total, paginasRestantes: total - pagina })
    })
    return { fetchImpl: fetchImpl as unknown as typeof fetch, pedidas }
  }
  const fonteDe = (p: ReturnType<typeof pncp>, extra: object = {}) =>
    criarFontePncp({ modalidades: [6], maxPaginas: 2, tentativas: 1, fetchImpl: p.fetchImpl, esperar: semEspera, ...extra })
  const numeros = (b: { contratacoes: unknown[] }) => b.contratacoes.map((c) => (c as { n: number }).n)

  it('5 páginas com teto de 2 por execução: 3 execuções leem 1-2, 3-4 e 5, sem repetir página', async () => {
    const p = pncp()
    const fonte = fonteDe(p)
    const filtro = { ufs: null, modalidades: [6] }

    const e1 = await fonte(agora, filtro, null)
    expect(numeros(e1)).toEqual([1, 2])
    expect(e1.retomou).toBe(false)
    expect(e1.estado!.consultas['6:BR']).toEqual({ proximaPagina: 3, totalPaginas: 5, concluida: false })

    const e2 = await fonte(agora, filtro, e1.estado)
    expect(numeros(e2)).toEqual([3, 4])
    expect(e2.retomou).toBe(true)

    const e3 = await fonte(agora, filtro, e2.estado)
    expect(numeros(e3)).toEqual([5])
    expect(e3.estado!.consultas['6:BR']).toMatchObject({ proximaPagina: 6, concluida: true })

    expect(p.pedidas.map((x) => x.pagina)).toEqual([1, 2, 3, 4, 5])
  })

  it('falha na página 3: guarda que leu até a 2 e a execução seguinte recomeça na 3', async () => {
    const falha = { pagina: 3 as number | undefined }
    const p = pncp(falha)
    const fonte = fonteDe(p, { maxPaginas: 5 })
    const filtro = { ufs: null, modalidades: [6] }

    const e1 = await fonte(agora, filtro, null)
    expect(numeros(e1)).toEqual([1, 2]) // as páginas lidas antes da falha não se perdem
    expect(e1.falhas).toEqual(['modalidade 6: HTTP 500'])
    expect(e1.estado!.consultas['6:BR']).toEqual({ proximaPagina: 3, totalPaginas: 5, concluida: false })

    falha.pagina = undefined
    p.pedidas.length = 0
    const e2 = await fonte(agora, filtro, e1.estado)
    expect(p.pedidas.map((x) => x.pagina)).toEqual([3, 4, 5]) // não volta à 1
    expect(numeros(e2)).toEqual([3, 4, 5])
    expect(e2.falhas).toEqual([])
  })

  it('consulta concluída não é lida de novo enquanto outra do ciclo não terminou; terminado o ciclo, recomeça na página 1', async () => {
    const pedidas: string[] = []
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const u = new URL(String(url))
      const cod = u.searchParams.get('codigoModalidadeContratacao')
      const pagina = Number(u.searchParams.get('pagina'))
      pedidas.push(`${cod}/${pagina}`)
      // modalidade 8 tem 1 página; a 6 tem 3.
      const paginas = cod === '8' ? 1 : 3
      return resposta({ data: [contratacao(pagina)], totalPaginas: paginas, paginasRestantes: paginas - pagina })
    })
    const fonte = criarFontePncp({ maxPaginas: 2, tentativas: 1, fetchImpl: fetchImpl as unknown as typeof fetch, esperar: semEspera })
    const filtro = { ufs: null, modalidades: [6, 8] }

    const e1 = await fonte(agora, filtro, null)
    expect(pedidas).toEqual(['6/1', '6/2', '8/1'])
    expect(e1.estado!.consultas['8:BR']!.concluida).toBe(true)

    pedidas.length = 0
    const e2 = await fonte(agora, filtro, e1.estado)
    expect(pedidas).toEqual(['6/3']) // a 8 já terminou neste ciclo
    expect(e2.estado!.consultas['6:BR']!.concluida).toBe(true)

    pedidas.length = 0
    const e3 = await fonte(agora, filtro, e2.estado) // tudo concluído: ciclo novo
    expect(e3.retomou).toBe(false)
    expect(pedidas).toEqual(['6/1', '6/2', '8/1'])
  })

  it('o ciclo mantém a mesma dataFinal; um ciclo novo usa a data do dia', async () => {
    const p = pncp()
    const fonte = fonteDe(p)
    const filtro = { ufs: null, modalidades: [6] }
    const e1 = await fonte(agora, filtro, null)
    const amanha = new Date(agora.getTime() + 24 * 3600_000)
    await fonte(amanha, filtro, e1.estado)
    expect(new Set(p.pedidas.map((x) => x.dataFinal))).toEqual(new Set(['20261203'])) // a de amanhã (20261204) não entra no meio do ciclo
    const fim = await fonte(amanha, filtro, (await fonte(amanha, filtro, e1.estado)).estado)
    expect(fim.estado!.dataFinal).toBe('20261203')
    const novo = await fonte(amanha, filtro, fim.estado)
    expect(novo.estado!.dataFinal).toBe('20261204')
  })

  it('ciclo velho (mais de 7 dias) recomeça da página 1', async () => {
    const p = pncp()
    const fonte = fonteDe(p)
    const filtro = { ufs: null, modalidades: [6] }
    const e1 = await fonte(agora, filtro, null)
    const depois = new Date(agora.getTime() + 8 * 24 * 3600_000)
    const e2 = await fonte(depois, filtro, e1.estado)
    expect(e2.retomou).toBe(false)
    expect(numeros(e2)).toEqual([1, 2])
  })

  it('consulta nova (perfil passou a pedir outra UF) começa na página 1 sem mexer nas que já andaram', async () => {
    const p = pncp()
    const fonte = fonteDe(p)
    const e1 = await fonte(agora, { ufs: ['DF'], modalidades: [6] }, null)
    p.pedidas.length = 0
    const e2 = await fonte(agora, { ufs: ['DF', 'GO'], modalidades: [6] }, e1.estado)
    expect(p.pedidas.map((x) => x.pagina)).toEqual([3, 4, 1, 2]) // DF continua na 3; GO começa na 1
    expect(Object.keys(e2.estado!.consultas).sort()).toEqual(['6:DF', '6:GO'])
  })
})

/** Repositório em memória que também conta o que foi lido e escrito (a cota do Firestore é por documento). */
function repoMemoria(empresas: Array<{ id: string; perfil: PerfilDados }> = EMPRESAS.map((e) => ({ id: e.id, perfil: e.perfil }))) {
  const editais = new Map<string, Edital>()
  const scores = new Map<string, RegistroScore>()
  const chamadas = { editaisGravados: [] as string[], scoresGravados: [] as string[], scoresRemovidos: [] as string[], lidos: { editais: [] as string[], scores: [] as string[] } }
  const estadoGuardado = { atual: null as EstadoIngestao | null, gravacoes: 0 }
  const repo: IngestaoRepo = {
    empresas: async () => empresas,
    lerEstado: async () => estadoGuardado.atual,
    gravarEstado: async (e) => {
      estadoGuardado.atual = structuredClone(e)
      estadoGuardado.gravacoes++
    },
    editaisExistentes: async (ids) => {
      chamadas.lidos.editais.push(...ids)
      return new Map(ids.flatMap((id) => (editais.has(id) ? [[id, editais.get(id)!] as const] : [])))
    },
    scoresExistentes: async (pares) => {
      const chaves = pares.map((p) => `${p.empresaId}_${p.editalId}`)
      chamadas.lidos.scores.push(...chaves)
      return new Map(chaves.flatMap((c) => (scores.has(c) ? [[c, scores.get(c)!] as const] : [])))
    },
    gravarEditais: async (lista) => lista.forEach((e) => (chamadas.editaisGravados.push(e.id), editais.set(e.id, e))),
    gravarScores: async (lista) => lista.forEach((s) => (chamadas.scoresGravados.push(`${s.empresaId}_${s.editalId}`), scores.set(`${s.empresaId}_${s.editalId}`, s))),
    removerScores: async (pares) =>
      pares.forEach((p) => {
        // O serviço só pode remover o que existe: apagar score inexistente também gasta escrita.
        expect(scores.has(`${p.empresaId}_${p.editalId}`), 'removerScores só com score existente').toBe(true)
        chamadas.scoresRemovidos.push(`${p.empresaId}_${p.editalId}`)
        scores.delete(`${p.empresaId}_${p.editalId}`)
      }),
  }
  return { repo, editais, scores, chamadas, estadoGuardado }
}

const ID = (n: number) => `00394460000141-1-${String(n).padStart(6, '0')}-2026`

describe('serviço de ingestão', () => {
  it('grava os editais e calcula o score de cada empresa; ignora e descarta o que não serve', async () => {
    const { repo, editais, scores } = repoMemoria()
    const r = await executarIngestao({ fonte: fonteFixture, repo, agora: () => agora, buscaPorPerfil: true })

    expect(r).toEqual({
      recebidas: 10,
      ignoradas: { invalida: 0, modalidade: 1, sem_prazo: 1, sem_uf: 0, encerrada: 0 },
      foraDaJanela: 1, // 108: prazo de 1 dia útil, abaixo do mínimo (3) das duas empresas
      descartadosPeloTeto: 0,
      falhasPncp: [],
      busca: { ufs: ['DF', 'GO', 'RS'], modalidades: [6] },
      ondeParou: null, // a fonte da demo não pagina
      empresas: 2,
      editaisLidos: 7,
      editaisGravados: 7,
      editaisSemMudanca: 0,
      scoresLidos: 14, // 2 empresas × 7 editais
      scoresGravados: 6,
      scoresSemMudanca: 0,
      scoresRemovidos: 0, // nenhum descartado existia antes: nada para apagar
      leituras: 2 + 1 + 7 + 14,
      escritas: 7 + 6,
    })
    expect(editais.size).toBe(7)
    const nota = (empresa: string, n: number) => scores.get(`${empresa}_${ID(n)}`)
    // Empresa A (DF/GO, notebook/impressora): notebooks no DF = 100; TI em GO com notebook só na descrição = 75; RS fora da UF = 75.
    expect(nota('emp-a', 101)).toMatchObject({ nota: 100, faixa: 'alta' })
    expect(nota('emp-a', 102)).toMatchObject({ nota: 75, faixa: 'media' })
    expect(nota('emp-a', 103)).toMatchObject({ nota: 75, faixa: 'media' })
    // Empresa B (RS, só notebook): o do RS = 100; o do DF perde os 25 pontos de UF.
    expect(nota('emp-b', 103)).toMatchObject({ nota: 100, faixa: 'alta' })
    expect(nota('emp-b', 101)).toMatchObject({ nota: 75, faixa: 'media' })
    // Descartados pelo funil: valor 10%+ acima (107), modalidade fora do perfil (104, 105), sem termo (106).
    for (const n of [104, 105, 106, 107]) {
      expect(nota('emp-a', n), `emp-a ${n}`).toBeUndefined()
      expect(nota('emp-b', n), `emp-b ${n}`).toBeUndefined()
    }
    expect(editais.has(ID(108))).toBe(false)
  })

  it('segunda execução com os mesmos dados não grava nada (só lê)', async () => {
    const { repo, chamadas } = repoMemoria()
    await executarIngestao({ fonte: fonteFixture, repo, agora: () => agora, buscaPorPerfil: true })
    const antes = structuredClone({ e: chamadas.editaisGravados, s: chamadas.scoresGravados, r: chamadas.scoresRemovidos })
    const r2 = await executarIngestao({ fonte: fonteFixture, repo, agora: () => agora, buscaPorPerfil: true })

    expect(chamadas.editaisGravados).toEqual(antes.e)
    expect(chamadas.scoresGravados).toEqual(antes.s)
    expect(chamadas.scoresRemovidos).toEqual(antes.r)
    expect(r2).toMatchObject({ editaisGravados: 0, editaisSemMudanca: 7, scoresGravados: 0, scoresSemMudanca: 6, scoresRemovidos: 0, escritas: 0 })
  })

  it('edital alterado grava só ele; o score que deixa de servir é removido e o que continua igual não é regravado', async () => {
    const { repo, editais, scores, chamadas } = repoMemoria()
    await executarIngestao({ fonte: fonteFixture, repo, agora: () => agora, buscaPorPerfil: true })
    chamadas.editaisGravados.length = chamadas.scoresGravados.length = chamadas.scoresRemovidos.length = 0

    // O edital 101 teve o valor corrigido para fora da faixa das duas empresas: o score antigo some.
    const alterado = contratacoesFixture(agora).map((c) => (c.numeroControlePNCP.includes('000101') ? { ...c, valorTotalEstimado: 900000 } : c))
    const r = await executarIngestao({ fonte: async () => ({ contratacoes: alterado, falhas: [] }), repo, agora: () => agora, buscaPorPerfil: true })

    expect(chamadas.editaisGravados).toEqual([ID(101)])
    expect(chamadas.scoresGravados).toEqual([])
    expect(chamadas.scoresRemovidos.sort()).toEqual([`emp-a_${ID(101)}`, `emp-b_${ID(101)}`])
    expect(scores.has(`emp-a_${ID(101)}`)).toBe(false)
    expect(scores.has(`emp-b_${ID(101)}`)).toBe(false)
    expect(editais.get(ID(101))?.valorEstimado).toBe(900000)
    expect(r).toMatchObject({ editaisGravados: 1, editaisSemMudanca: 6, scoresGravados: 0, scoresSemMudanca: 4, scoresRemovidos: 2, escritas: 3 })
  })

  it('só remove score que existe: descartado que nunca foi gravado não gera exclusão', async () => {
    const { repo, chamadas } = repoMemoria()
    await executarIngestao({ fonte: fonteFixture, repo, agora: () => agora }) // o mock falha se removerScores receber score inexistente
    expect(chamadas.scoresRemovidos).toEqual([])
  })

  it('score com nota nova é regravado; o que tem a mesma nota e faixa não', async () => {
    const { repo, scores, chamadas } = repoMemoria()
    await executarIngestao({ fonte: fonteFixture, repo, agora: () => agora })
    chamadas.scoresGravados.length = 0
    scores.set(`emp-a_${ID(101)}`, { empresaId: 'emp-a', editalId: ID(101), nota: 10, faixa: 'baixa' }) // gravado com nota velha
    await executarIngestao({ fonte: fonteFixture, repo, agora: () => agora })
    expect(chamadas.scoresGravados).toEqual([`emp-a_${ID(101)}`])
    expect(scores.get(`emp-a_${ID(101)}`)).toMatchObject({ nota: 100, faixa: 'alta' })
  })

  it('só lê os editais e scores do lote (nunca a coleção inteira) e não repete o mesmo edital', async () => {
    const { repo, chamadas } = repoMemoria()
    const [a] = contratacoesFixture(agora)
    const r = await executarIngestao({ fonte: async () => ({ contratacoes: [a, a], falhas: ['modalidade 4: HTTP 500'] }), repo, agora: () => agora })
    expect(chamadas.lidos.editais).toEqual([ID(101)])
    expect(chamadas.lidos.scores.sort()).toEqual([`emp-a_${ID(101)}`, `emp-b_${ID(101)}`])
    expect(r).toMatchObject({ recebidas: 2, editaisLidos: 1, editaisGravados: 1, falhasPncp: ['modalidade 4: HTTP 500'] })
  })

  it('empresa com perfil inválido é pulada, sem derrubar a ingestão', async () => {
    const { repo } = repoMemoria([{ id: 'emp-x', perfil: { ufs: ['xx'] } as never }, ...EMPRESAS.map((e) => ({ id: e.id, perfil: e.perfil }))])
    const r = await executarIngestao({ fonte: fonteFixture, repo, agora: () => agora, buscaPorPerfil: true })
    expect(r.empresas).toBe(2)
    expect(r.busca?.ufs).toEqual(['DF', 'GO', 'RS']) // o perfil inválido não amplia a busca
  })

  describe('busca só o que os perfis pedem', () => {
    const perfil = (o: Partial<PerfilDados>): PerfilDados => PerfilEntrada.parse({ termosChave: ['notebook'], ...o })
    const vazia = async () => ({ contratacoes: [], falhas: [] })

    it('passa à fonte a união das UFs e das modalidades dos perfis (concorrência vale 4 e 5)', async () => {
      const { repo } = repoMemoria([
        { id: 'a', perfil: perfil({ ufs: ['GO', 'DF'], modalidades: ['pregao_eletronico'] }) },
        { id: 'b', perfil: perfil({ ufs: ['DF', 'RS'], modalidades: ['concorrencia', 'pregao_eletronico'] }) },
      ])
      const fonte = vi.fn(vazia)
      const r = await executarIngestao({ fonte, repo, agora: () => agora, buscaPorPerfil: true })
      expect(fonte).toHaveBeenCalledWith(agora, { ufs: ['DF', 'GO', 'RS'], modalidades: [4, 5, 6] }, null)
      expect(r.busca).toEqual({ ufs: ['DF', 'GO', 'RS'], modalidades: [4, 5, 6] })
    })

    it('perfil sem UF é nacional: busca o país todo (sem lista de UFs); perfil sem modalidade aceita todas', async () => {
      const { repo } = repoMemoria([
        { id: 'a', perfil: perfil({ ufs: ['DF'], modalidades: ['dispensa'] }) },
        { id: 'b', perfil: perfil({ ufs: [], modalidades: [] }) },
      ])
      const fonte = vi.fn(vazia)
      await executarIngestao({ fonte, repo, agora: () => agora, buscaPorPerfil: true })
      expect(fonte).toHaveBeenCalledWith(agora, { ufs: null, modalidades: [4, 5, 6, 8] }, null)
    })

    it('sem nenhuma empresa com perfil válido não consulta o PNCP nem grava nada', async () => {
      for (const empresas of [[], [{ id: 'x', perfil: { ufs: ['xx'] } as never }]]) {
        const { repo, chamadas } = repoMemoria(empresas)
        const fonte = vi.fn(vazia)
        const r = await executarIngestao({ fonte, repo, agora: () => agora, buscaPorPerfil: true })
        expect(fonte).not.toHaveBeenCalled()
        expect(chamadas.editaisGravados).toEqual([])
        expect(r).toMatchObject({ recebidas: 0, empresas: 0, busca: null, escritas: 0 })
      }
    })

    it('a janela de prazo vem do menor prazo mínimo dos perfis: só sai o que nenhuma empresa aceitaria', async () => {
      const [, , , , , , , c108] = contratacoesFixture(agora) // 108 vence em 1 dia útil
      const comMinimo = (m: number | null) => repoMemoria([{ id: 'a', perfil: perfil({ prazoMinimoDiasUteis: m }) }])
      const rodar = async (empresas: ReturnType<typeof comMinimo>) => executarIngestao({ fonte: async () => ({ contratacoes: [c108], falhas: [] }), repo: empresas.repo, agora: () => agora, buscaPorPerfil: true })
      expect(await rodar(comMinimo(null))).toMatchObject({ foraDaJanela: 1, editaisGravados: 0 }) // padrão: 3 dias úteis
      expect(await rodar(comMinimo(2))).toMatchObject({ foraDaJanela: 1, editaisGravados: 0 })
      expect(await rodar(comMinimo(1))).toMatchObject({ foraDaJanela: 0, editaisGravados: 1 }) // 1 dia útil basta
      // Duas empresas: vale o menor mínimo (a que aceita 1 dia útil mantém o edital).
      const duas = repoMemoria([{ id: 'a', perfil: perfil({ prazoMinimoDiasUteis: 5 }) }, { id: 'b', perfil: perfil({ prazoMinimoDiasUteis: 1 }) }])
      expect(await rodar(duas)).toMatchObject({ foraDaJanela: 0, editaisGravados: 1 })
    })
  })

  describe('busca nacional (padrão): sem busca por perfil nem janela de prazo', () => {
    const perfilDF = PerfilEntrada.parse({ termosChave: ['notebook'], ufs: ['DF'], modalidades: ['pregao_eletronico'], prazoMinimoDiasUteis: 5 })
    const vazia = async () => ({ contratacoes: [], falhas: [] })

    it('não manda filtro à fonte: a busca é a nacional, mesmo com perfis que limitam UF e modalidade', async () => {
      const { repo } = repoMemoria([{ id: 'a', perfil: perfilDF }])
      const fonte = vi.fn(vazia)
      const r = await executarIngestao({ fonte, repo, agora: () => agora })
      expect(fonte).toHaveBeenCalledWith(agora, undefined, null)
      expect(r.busca).toBeNull()
    })

    it('sem janela: edital que vence antes do prazo mínimo dos perfis também é gravado (o recálculo do perfil o encontra)', async () => {
      const [, , , , , , , c108] = contratacoesFixture(agora) // 108 vence em 1 dia útil; o perfil pede 5
      const { repo, chamadas } = repoMemoria([{ id: 'a', perfil: perfilDF }])
      const r = await executarIngestao({ fonte: async () => ({ contratacoes: [c108], falhas: [] }), repo, agora: () => agora })
      expect(r).toMatchObject({ foraDaJanela: 0, editaisGravados: 1 })
      expect(chamadas.editaisGravados).toEqual([ID(108)])
    })

    it('sem nenhuma empresa ainda, os editais entram na base (a primeira empresa que salvar o perfil já vê o feed)', async () => {
      const { repo, chamadas } = repoMemoria([])
      const r = await executarIngestao({ fonte: fonteFixture, repo, agora: () => agora })
      expect(r).toMatchObject({ empresas: 0, editaisGravados: 8, scoresGravados: 0 })
      expect(chamadas.editaisGravados).toHaveLength(8)
    })

    it('continua comparando antes de gravar: a segunda execução não escreve nada', async () => {
      const { repo } = repoMemoria()
      await executarIngestao({ fonte: fonteFixture, repo, agora: () => agora })
      const r2 = await executarIngestao({ fonte: fonteFixture, repo, agora: () => agora })
      expect(r2).toMatchObject({ editaisGravados: 0, scoresGravados: 0, escritas: 0 })
    })

    it('INGEST_BUSCA_POR_PERFIL=true liga a busca por perfil; qualquer outro valor mantém a nacional', () => {
      expect(buscaPorPerfilDoAmbiente({})).toBe(false)
      expect(buscaPorPerfilDoAmbiente({ INGEST_BUSCA_POR_PERFIL: 'false' })).toBe(false)
      expect(buscaPorPerfilDoAmbiente({ INGEST_BUSCA_POR_PERFIL: 'true' })).toBe(true)
    })
  })

  describe('teto de editais por execução', () => {
    const contratacao = (n: number, o: { termo?: boolean; diasAtras?: number } = {}) => ({
      ...contratacoesFixture(agora)[0]!,
      numeroControlePNCP: `00394460000141-1-${String(n).padStart(6, '0')}/2026`,
      objetoCompra: o.termo === false ? 'Serviços de limpeza predial' : 'Aquisição de notebooks',
      informacaoComplementar: o.termo === false ? '' : 'Notebooks para a rede de ensino.',
      dataPublicacaoPncp: `2026-10-${String(30 - (o.diasAtras ?? 0)).padStart(2, '0')}T09:00:00`,
    })
    const comEmpresaA = () => repoMemoria([EMPRESAS[0]].map((e) => ({ id: e.id, perfil: e.perfil })))

    it('respeita o teto: grava no máximo `maxEditais` e informa quantos ficaram de fora', async () => {
      const { repo, editais } = comEmpresaA()
      const lote = [1, 2, 3, 4, 5].map((n) => contratacao(n, { diasAtras: n }))
      const r = await executarIngestao({ fonte: async () => ({ contratacoes: lote, falhas: [] }), repo, agora: () => agora, maxEditais: 3 })
      expect(editais.size).toBe(3)
      expect(r).toMatchObject({ recebidas: 5, editaisGravados: 3, descartadosPeloTeto: 2, scoresLidos: 3, escritas: 3 + 3 })
    })

    it('entre os editais, ficam primeiro os que servem a alguma empresa e depois os mais recentes', async () => {
      const { repo, editais } = comEmpresaA()
      const lote = [
        contratacao(1, { termo: false, diasAtras: 0 }), // mais novo, mas não serve a ninguém
        contratacao(2, { diasAtras: 5 }), // serve, antigo
        contratacao(3, { diasAtras: 1 }), // serve, recente
        contratacao(4, { termo: false, diasAtras: 2 }),
      ]
      await executarIngestao({ fonte: async () => ({ contratacoes: lote, falhas: [] }), repo, agora: () => agora, maxEditais: 3 })
      // 2 e 3 (servem) e, das duas que não servem, a mais recente (1). O 4 fica de fora.
      expect([...editais.keys()].sort()).toEqual([ID(1), ID(2), ID(3)])
      expect(editais.has(ID(4))).toBe(false)
    })

    it('o teto não muda o que já está gravado: segunda rodada com o mesmo teto não grava nada', async () => {
      const { repo, chamadas } = comEmpresaA()
      const lote = [1, 2, 3, 4].map((n) => contratacao(n, { diasAtras: n }))
      const fonte = async () => ({ contratacoes: lote, falhas: [] })
      await executarIngestao({ fonte, repo, agora: () => agora, maxEditais: 2 })
      const antes = chamadas.editaisGravados.length + chamadas.scoresGravados.length
      const r = await executarIngestao({ fonte, repo, agora: () => agora, maxEditais: 2 })
      expect(chamadas.editaisGravados.length + chamadas.scoresGravados.length).toBe(antes)
      expect(r).toMatchObject({ escritas: 0, descartadosPeloTeto: 2 })
    })

    it('o padrão é 500 e `INGEST_MAX_EDITAIS` ajusta; valor inválido é recusado', () => {
      expect(maxEditaisDoAmbiente({})).toBe(500)
      expect(MAX_EDITAIS_PADRAO).toBe(500)
      expect(maxEditaisDoAmbiente({ INGEST_MAX_EDITAIS: '120' })).toBe(120)
      for (const ruim of ['0', '-1', 'abc', '1.5']) expect(() => maxEditaisDoAmbiente({ INGEST_MAX_EDITAIS: ruim })).toThrow(/INGEST_MAX_EDITAIS inválida/)
    })

    it('sem `maxEditais` na chamada, usa o ambiente', async () => {
      const antes = process.env.INGEST_MAX_EDITAIS
      process.env.INGEST_MAX_EDITAIS = '2'
      try {
        const { repo, editais } = comEmpresaA()
        const lote = [1, 2, 3].map((n) => contratacao(n, { diasAtras: n }))
        await executarIngestao({ fonte: async () => ({ contratacoes: lote, falhas: [] }), repo, agora: () => agora })
        expect(editais.size).toBe(2)
      } finally {
        if (antes === undefined) delete process.env.INGEST_MAX_EDITAIS
        else process.env.INGEST_MAX_EDITAIS = antes
      }
    })
  })
})

describe('serviço de ingestão: onde parou (card #84)', () => {
  const contratacao = (n: number) => ({
    numeroControlePNCP: `00394460000141-1-${String(n).padStart(6, '0')}/2026`,
    numeroCompra: String(n),
    anoCompra: 2026,
    modalidadeId: 6,
    objetoCompra: 'Aquisição de notebooks',
    informacaoComplementar: '',
    valorTotalEstimado: 100000,
    dataPublicacaoPncp: '2026-11-02T09:00:00',
    dataEncerramentoProposta: '2026-11-20T15:00:00',
    orgaoEntidade: { razaoSocial: 'Órgão' },
    unidadeOrgao: { nomeUnidade: 'Órgão', municipioNome: 'Brasília', ufSigla: 'DF' },
  })
  const resp = (corpo: unknown) => new Response(JSON.stringify(corpo), { status: 200, headers: { 'content-type': 'application/json' } })

  it('três execuções seguidas leem o PNCP inteiro, gravam cada edital uma vez e o estado fica guardado', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const pagina = Number(new URL(String(url)).searchParams.get('pagina'))
      return pagina > 5 ? new Response(null, { status: 204 }) : resp({ data: [contratacao(pagina)], totalPaginas: 5, paginasRestantes: 5 - pagina })
    })
    const fonte = criarFontePncp({ modalidades: [6], maxPaginas: 2, tentativas: 1, fetchImpl: fetchImpl as unknown as typeof fetch, esperar: async () => {} })
    const { repo, editais, chamadas, estadoGuardado } = repoMemoria()

    const r1 = await executarIngestao({ fonte, repo, agora: () => agora, buscaPorPerfil: true })
    expect(r1.ondeParou).toEqual({ retomou: false, consultas: [{ consulta: 'modalidade 6 (DF)', ultimaPagina: 2, totalPaginas: 5, situacao: 'em_andamento' }, ...r1.ondeParou!.consultas.slice(1)] })
    const r2 = await executarIngestao({ fonte, repo, agora: () => agora, buscaPorPerfil: true })
    expect(r2.ondeParou!.retomou).toBe(true)
    const r3 = await executarIngestao({ fonte, repo, agora: () => agora, buscaPorPerfil: true })
    expect(r3.ondeParou!.consultas.every((c) => c.situacao === 'concluida')).toBe(true)

    expect(editais.size).toBe(5)
    expect(new Set(chamadas.editaisGravados).size).toBe(chamadas.editaisGravados.length) // nenhum edital gravado duas vezes
    expect(estadoGuardado.gravacoes).toBe(3) // 1 escrita por execução
  })

  it('custo do estado: +1 leitura e +1 escrita por execução, sempre no mesmo documento', async () => {
    const { repo } = repoMemoria()
    const fonte = async () => ({
      contratacoes: [],
      falhas: [],
      estado: { dataFinal: '20261203', iniciadoEm: '2026-11-03', atualizadoEm: '2026-11-03', consultas: {} },
    })
    const r = await executarIngestao({ fonte, repo, agora: () => agora })
    expect(r).toMatchObject({ leituras: 2 + 1, escritas: 1 })
  })

  it('a fonte recebe o estado guardado pela execução anterior', async () => {
    const { repo, estadoGuardado } = repoMemoria()
    estadoGuardado.atual = { dataFinal: '20261203', iniciadoEm: '2026-11-03', atualizadoEm: '2026-11-03', consultas: { '6:DF': { proximaPagina: 3, totalPaginas: 5, concluida: false } } }
    const fonte = vi.fn(async () => ({ contratacoes: [], falhas: [] }))
    await executarIngestao({ fonte, repo, agora: () => agora })
    expect(fonte.mock.calls[0]![2]).toEqual(estadoGuardado.atual)
  })

  it('sem nenhuma empresa com perfil válido nada é buscado nem lido do estado', async () => {
    const { repo } = repoMemoria([])
    const lerEstado = vi.spyOn(repo, 'lerEstado')
    const fonte = vi.fn(async () => ({ contratacoes: [], falhas: [] }))
    const r = await executarIngestao({ fonte, repo, agora: () => agora, buscaPorPerfil: true })
    expect(fonte).not.toHaveBeenCalled()
    expect(lerEstado).not.toHaveBeenCalled()
    expect(r.ondeParou).toBeNull()
  })

  it('se a gravação falha, o estado não avança (a próxima execução lê as mesmas páginas)', async () => {
    const { repo, estadoGuardado } = repoMemoria()
    repo.gravarEditais = async () => {
      throw new Error('firestore fora do ar')
    }
    const fonte = async () => ({
      contratacoes: [contratacao(1)],
      falhas: [],
      estado: { dataFinal: '20261203', iniciadoEm: '2026-11-03', atualizadoEm: '2026-11-03', consultas: { '6:DF': { proximaPagina: 2, totalPaginas: 5, concluida: false } } },
    })
    await expect(executarIngestao({ fonte, repo, agora: () => agora })).rejects.toThrow('firestore fora do ar')
    expect(estadoGuardado.gravacoes).toBe(0)
  })
})

describe('estado guardado: leitura segura', () => {
  const bom = { dataFinal: '20261203', iniciadoEm: '2026-11-03', atualizadoEm: '2026-11-03', consultas: { '6:BR': { proximaPagina: 3, totalPaginas: 5, concluida: false } } }
  it('aceita um estado bem formado', () => {
    expect(lerEstadoSeguro(bom)).toEqual(bom)
  })
  it('estado quebrado vira nulo (o ciclo recomeça) em vez de derrubar a ingestão', () => {
    for (const ruim of [null, 'x', {}, { ...bom, dataFinal: '2026-12-03' }, { ...bom, consultas: { '6:BR': { proximaPagina: 0, totalPaginas: 5, concluida: false } } }, { ...bom, consultas: { '6:BR': { proximaPagina: 3, concluida: 'sim' } } }]) {
      expect(lerEstadoSeguro(ruim)).toBeNull()
    }
  })
})

describe('POST /jobs/ingestao-pncp (token do job)', () => {
  const TOKEN = 'token-do-job-com-bastante-entropia-0123456789'
  const usuarios: Record<string, Usuario> = { decisorA: { uid: 'u-dec-a', empresaId: 'emp-a', role: 'decisor' } }
  const resultado: ResultadoIngestao = {
    recebidas: 1, ignoradas: { invalida: 0, modalidade: 0, sem_prazo: 0, sem_uf: 0, encerrada: 0 }, foraDaJanela: 0, descartadosPeloTeto: 0, falhasPncp: [], busca: { ufs: null, modalidades: [6] }, ondeParou: null, empresas: 1,
    editaisLidos: 1, editaisGravados: 1, editaisSemMudanca: 0, scoresLidos: 1, scoresGravados: 1, scoresSemMudanca: 0, scoresRemovidos: 0, leituras: 4, escritas: 2,
  }

  function criar(opcoes: { tokenJob?: string | null; ingestao?: () => Promise<ResultadoIngestao>; linhas?: string[] } = {}) {
    const executar = vi.fn(opcoes.ingestao ?? (async () => resultado))
    const logStream = opcoes.linhas
      ? new Writable({ write(chunk, _e, cb) { opcoes.linhas!.push(String(chunk)); cb() } })
      : undefined
    const app = buildApp({
      logger: false,
      logStream,
      agora: () => agora,
      tokenJob: opcoes.tokenJob === null ? undefined : (opcoes.tokenJob ?? TOKEN),
      ingestao: executar,
      feed: { editais: async () => [], scores: async () => [] },
      perfis: { ler: async () => null, salvar: async () => {}, criar: async () => 'x' },
      definirClaims: async () => {},
      certidoes: { listar: async () => [], obter: async () => null, salvar: async () => {} },
      arquivos: { salvar: async () => {} },
      verificarToken: async (t) => {
        const u = usuarios[t]
        if (!u) throw new Error('invalido')
        return u
      },
    })
    return { app, executar }
  }
  const chamar = (app: ReturnType<typeof criar>['app'], headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: '/jobs/ingestao-pncp', headers: { 'content-type': 'application/json', ...headers }, payload: '{}' })
  const consultar = (app: ReturnType<typeof criar>['app'], headers: Record<string, string> = {}) =>
    app.inject({ method: 'GET', url: '/jobs/ingestao-pncp', headers })
  /** Espera a execução em segundo plano chegar a uma situação terminal e devolve o corpo do GET. */
  const aguardarStatus = (app: ReturnType<typeof criar>['app'], situacao: 'concluida' | 'falhou') =>
    vi.waitFor(async () => {
      const corpo = (await consultar(app, auth(TOKEN))).json()
      expect(corpo.situacao).toBe(situacao)
      return corpo
    })

  it('com o token do job, dispara em segundo plano (202) e o status fica concluída com o resumo', async () => {
    const { app, executar } = criar()
    const r = await chamar(app, auth(TOKEN))
    expect(r.statusCode).toBe(202)
    expect(r.json()).toMatchObject({ situacao: 'em_andamento', iniciadoEm: expect.any(String) })
    expect(executar).toHaveBeenCalledTimes(1)
    expect((await aguardarStatus(app, 'concluida')).resultado).toEqual(resultado)
  })

  it('segundo disparo enquanto a ingestão roda responde 409 e não dispara de novo', async () => {
    let liberar: () => void = () => {}
    const bloqueio = new Promise<void>((r) => { liberar = r })
    const { app, executar } = criar({ ingestao: () => bloqueio.then(() => resultado) })
    expect((await chamar(app, auth(TOKEN))).statusCode).toBe(202)
    const segunda = await chamar(app, auth(TOKEN))
    expect(segunda.statusCode).toBe(409)
    expect(segunda.json().situacao).toBe('em_andamento')
    expect(executar).toHaveBeenCalledTimes(1)
    liberar()
    await aguardarStatus(app, 'concluida')
  })

  it('sem token, com token errado, esquema errado ou token de usuário do Firebase: 401 e nada executa', async () => {
    const { app, executar } = criar()
    for (const headers of [{}, auth('errado'), auth(TOKEN + 'x'), auth(TOKEN.slice(0, -1)), { authorization: `Basic ${TOKEN}` }, { authorization: TOKEN }, auth('decisorA')]) {
      const r = await chamar(app, headers)
      expect(r.statusCode, JSON.stringify(headers)).toBe(401)
      expect(r.json().codigo).toBe('NAO_AUTENTICADO')
      expect(r.json().requestId).toBeTruthy()
    }
    expect(executar).not.toHaveBeenCalled()
  })

  it('sem INGEST_JOB_TOKEN configurado no servidor, nenhum valor passa', async () => {
    const { app, executar } = criar({ tokenJob: null })
    for (const t of [TOKEN, '', 'undefined', 'null']) {
      const r = await chamar(app, t ? auth(t) : {})
      expect(r.statusCode, t).toBe(401)
    }
    expect(executar).not.toHaveBeenCalled()
  })

  it('o token do job não abre as rotas de negócio; o GET de status exige o token do job', async () => {
    const { app } = criar()
    for (const url of ['/feed', '/v1/feed', '/certidoes', '/v1/perfil']) {
      const r = await app.inject({ method: 'GET', url, headers: auth(TOKEN) })
      expect(r.statusCode, url).toBe(401)
    }
    expect((await consultar(app)).statusCode).toBe(401) // GET de status sem token
    expect((await consultar(app, auth('decisorA'))).statusCode).toBe(401) // com token de usuário do Firebase, não vale
    const comToken = await consultar(app, auth(TOKEN))
    expect(comToken.statusCode).toBe(200)
    expect(comToken.json().situacao).toBe('nunca_executada')
    const prefixo = await app.inject({ method: 'POST', url: '/v1/jobs/ingestao-pncp', headers: auth(TOKEN), payload: '{}' })
    expect(prefixo.statusCode).toBe(401) // fora de /jobs/ingestao-pncp vale o token do Firebase, não o do job
  })

  it('sem a função de ingestão configurada a rota não existe (mas continua protegida)', async () => {
    const semRota = buildApp({
      logger: false,
      tokenJob: TOKEN,
      feed: { editais: async () => [], scores: async () => [] },
      perfis: { ler: async () => null, salvar: async () => {}, criar: async () => 'x' },
      definirClaims: async () => {},
      certidoes: { listar: async () => [], obter: async () => null, salvar: async () => {} },
      arquivos: { salvar: async () => {} },
      verificarToken: async () => {
        throw new Error('invalido')
      },
    })
    expect((await chamar(semRota)).statusCode).toBe(401)
    expect((await chamar(semRota, auth(TOKEN))).statusCode).toBe(404)
    expect((await consultar(semRota, auth(TOKEN))).statusCode).toBe(404)
  })

  it('falha na ingestão fica como "falhou" no status, sem expor detalhes', async () => {
    const { app } = criar({ ingestao: async () => { throw new Error('conexao recusada em https://pncp.gov.br/segredo') } })
    expect((await chamar(app, auth(TOKEN))).statusCode).toBe(202)
    const status = await aguardarStatus(app, 'falhou')
    expect(status.erro).toBeTruthy()
    expect(status.resultado).toBeUndefined()
    const texto = JSON.stringify(status)
    expect(texto).not.toContain('pncp')
    expect(texto).not.toContain('segredo')
  })

  it('o log de uma tentativa bloqueada traz só requestId, rota e status (sem o token)', async () => {
    const linhas: string[] = []
    const { app } = criar({ linhas })
    await chamar(app, auth('token-secreto-que-nao-pode-vazar'))
    const bloqueio = linhas.map((l) => JSON.parse(l)).find((l) => l.msg === 'acesso bloqueado')
    expect(bloqueio).toBeDefined()
    expect(Object.keys(bloqueio).sort()).toEqual(['latenciaMs', 'level', 'msg', 'requestId', 'route', 'status', 'time'])
    expect(bloqueio.latenciaMs).toEqual(expect.any(Number))
    expect(linhas.join('')).not.toContain('token-secreto-que-nao-pode-vazar')
  })
})

describe('executor da ingestão em segundo plano', () => {
  const resumo = (): ResultadoIngestao => ({
    recebidas: 0, ignoradas: { invalida: 0, modalidade: 0, sem_prazo: 0, sem_uf: 0, encerrada: 0 }, foraDaJanela: 0, descartadosPeloTeto: 0, falhasPncp: [], busca: null, ondeParou: null, empresas: 0,
    editaisLidos: 0, editaisGravados: 0, editaisSemMudanca: 0, scoresLidos: 0, scoresGravados: 0, scoresSemMudanca: 0, scoresRemovidos: 0, leituras: 0, escritas: 0,
  })

  it('nunca disparado: status é null', () => {
    expect(criarExecutor(async () => resumo()).status()).toBeNull()
  })

  it('dispara uma vez, recusa o segundo disparo enquanto roda e marca concluída ao terminar', async () => {
    let liberar: (r: ResultadoIngestao) => void = () => {}
    const promessa = new Promise<ResultadoIngestao>((r) => { liberar = r })
    const executar = vi.fn(() => promessa)
    const executor = criarExecutor(executar)
    const primeira = executor.iniciar()
    expect(primeira.jaRodando).toBe(false)
    expect(primeira.execucao.situacao).toBe('em_andamento')
    expect(executor.iniciar().jaRodando).toBe(true)
    expect(executar).toHaveBeenCalledTimes(1)
    const r = resumo()
    liberar(r)
    await vi.waitFor(() => expect(executor.status()?.situacao).toBe('concluida'))
    expect(executor.status()?.resultado).toEqual(r)
  })

  it('uma execução presa (processo travou) vira falhou e libera um novo disparo', () => {
    let agoraFalso = new Date('2026-11-03T06:00:00Z')
    const executar = vi.fn(() => new Promise<ResultadoIngestao>(() => {})) // nunca resolve
    const executor = criarExecutor(executar, { relogio: () => agoraFalso })
    executor.iniciar()
    expect(executor.status()?.situacao).toBe('em_andamento')
    agoraFalso = new Date(agoraFalso.getTime() + EXECUCAO_PRESA_MS + 1000)
    expect(executor.status()?.situacao).toBe('falhou')
    expect(executor.iniciar().jaRodando).toBe(false) // presa não trava o disparo seguinte
    expect(executar).toHaveBeenCalledTimes(2)
  })

  it('erro na ingestão vira falhou com motivo genérico e chama aoFalhar com o erro real', async () => {
    const erroReal = new Error('conexao em https://pncp.gov.br/segredo')
    const aoFalhar = vi.fn()
    const executor = criarExecutor(async () => { throw erroReal }, { aoFalhar })
    executor.iniciar()
    await vi.waitFor(() => expect(executor.status()?.situacao).toBe('falhou'))
    expect(executor.status()?.erro).toBeTruthy()
    expect(executor.status()?.erro).not.toContain('segredo')
    expect(aoFalhar).toHaveBeenCalledWith(erroReal)
  })
})

describe('saúde da API (/healthz e /readyz)', () => {
  const base = {
    logger: false as const,
    feed: { editais: async () => [], scores: async () => [] },
    perfis: { ler: async () => null, salvar: async () => {}, criar: async () => 'x' },
    definirClaims: async () => {},
    certidoes: { listar: async () => [], obter: async () => null, salvar: async () => {} },
    arquivos: { salvar: async () => {} },
    verificarToken: async () => {
      throw new Error('invalido')
    },
  }

  it('são públicas (sem token) e /readyz fica pronto quando as dependências respondem', async () => {
    const app = buildApp({ ...base, prontidao: async () => {} })
    const h = await app.inject({ method: 'GET', url: '/healthz' })
    expect(h.statusCode).toBe(200)
    expect(h.json()).toEqual({ status: 'ok' })
    const publicado = await buildApp({ ...base, commit: 'A1B2C3D4E5' }).inject({ method: 'GET', url: '/healthz' })
    expect(publicado.json()).toEqual({ status: 'ok', commit: 'a1b2c3d4e5' })
    const invalido = await buildApp({ ...base, commit: 'nao-e-sha' }).inject({ method: 'GET', url: '/healthz' })
    expect(invalido.json()).toEqual({ status: 'ok' })
    const r = await app.inject({ method: 'GET', url: '/readyz' })
    expect(r.statusCode).toBe(200)
    expect(r.json()).toEqual({ status: 'ready' })
    expect((await buildApp(base).inject({ method: 'GET', url: '/readyz' })).statusCode).toBe(200)
  })

  it('/readyz responde 503 quando uma dependência falha, sem detalhes no corpo nem dados', async () => {
    const app = buildApp({ ...base, prontidao: async () => { throw new Error('firestore: credencial X expirada') } })
    const r = await app.inject({ method: 'GET', url: '/readyz' })
    expect(r.statusCode).toBe(503)
    expect(r.json()).toEqual({ status: 'unavailable' })
    expect(r.body).not.toContain('credencial')
    // /healthz continua 200: a API está de pé mesmo com a dependência fora.
    expect((await app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200)
  })

  it('não abrem rota de negócio: o resto continua exigindo token', async () => {
    const app = buildApp(base)
    for (const url of ['/healthz/x', '/readyz/', '/v1/healthz', '/v1/readyz']) {
      expect((await app.inject({ method: 'GET', url })).statusCode, url).toBe(401)
    }
  })
})
