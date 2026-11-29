import { delay, http, HttpResponse, type HttpResponseResolver } from 'msw'
import { API_URL } from '@/services/config'
import type { CodigoErroApi, EditalDetalheDTO, ErroDTO, Etapa, FeedItemDTO, MotivoVazio, PerfilDTO, ResultadoAcompanhamento } from '@/services/dto'
import { diaEmBrasilia, hojeEmBrasilia } from '@/lib/datas'
import { banco, calcularAcompanhamento, calcularCertidao, criarAcompanhamento, editais } from './dados'

/**
 * Recalcula quais editais são aprovados pelo perfil atual, usando correspondência de termos
 * idêntica à do backend (normalizar + busca parcial). Chamado após salvar o perfil (US08).
 */
function recalcularScoresMock(perfil: PerfilDTO) {
  const termos = (perfil.termosChave ?? []).map((t) => normalizar(t))
  const aprovados = new Set<string>()
  for (const edital of editais()) {
    const textoNorm = normalizar(`${edital.titulo} ${edital.descricao ?? ''}`)
    const casaComTermo = termos.length === 0 || termos.some((t) => t.length > 0 && textoNorm.includes(t))
    if (casaComTermo) aprovados.add(edital.id)
  }
  banco.scoresVisiveis = aprovados
}

/**
 * Mock da API seguindo server/openapi.yaml (v0.3). Serve para desenvolver as telas
 * enquanto o back não implementa as rotas, e para os testes.
 *
 * No navegador dá para forçar um estado em todas as telas pela URL (?mock=...):
 *   vazio        nenhum edital ingerido e nenhuma certidão
 *   descartados  o perfil descartou todos os editais
 *   erro         toda chamada falha com 500
 *   lento        respostas demoram 3 s (para ver o carregando)
 *   sem-login    toda chamada responde 401
 *   sem-empresa  rotas de negócio respondem 403 EMPRESA_NAO_CONFIGURADA
 * O papel vem da sessão simulada (entre como analista.a@licitaradar.local) ou de ?papel=analista:
 * para o analista, as certidões respondem 403 ACESSO_NEGADO.
 */
type Cenario = 'normal' | 'vazio' | 'descartados' | 'erro' | 'lento' | 'sem-login' | 'sem-empresa'

function parametroDaPagina(nome: string) {
  if (typeof window === 'undefined' || import.meta.env.MODE === 'test') return null
  return new URLSearchParams(window.location.search).get(nome)
}

const cenarioAtual = () => (parametroDaPagina('mock') as Cenario | null) ?? 'normal'
/** Papel do usuário: pelo token da sessão simulada (`mock:analista`) ou por ?papel=analista na URL. */
const papelAtual = (request: Request) =>
  request.headers.get('authorization') === 'Bearer mock:analista' || parametroDaPagina('papel') === 'analista'
    ? 'analista'
    : 'decisor'

const url = (caminho: string) => `${API_URL}${caminho}`

let contador = 0
function erro(status: number, codigo: CodigoErroApi, mensagem: string, detalhes?: ErroDTO['detalhes']) {
  const corpo: ErroDTO = { codigo, mensagem, requestId: `mock-${++contador}`, ...(detalhes && { detalhes }) }
  return HttpResponse.json(corpo, { status })
}

const naoEncontrado = () => erro(404, 'NAO_ENCONTRADO', 'Recurso não encontrado.')
const regraDeNegocio = (mensagem: string) => erro(422, 'REGRA_DE_NEGOCIO', mensagem)

const PROXIMAS_ETAPAS: Record<Etapa, Etapa[]> = {
  interessado: ['preparando'],
  preparando: ['enviado', 'interessado'],
  enviado: ['resultado'],
  resultado: [],
}

function listarAcompanhamentosOrdenados(etapa: Etapa | null) {
  return banco.acompanhamentos
    .filter((acompanhamento) => !etapa || acompanhamento.etapa === etapa)
    .map(calcularAcompanhamento)
    .sort(
      (a, b) =>
        Number(a.encerrado) - Number(b.encerrado) || Date.parse(a.prazo) - Date.parse(b.prazo) || a.id.localeCompare(b.id),
    )
}
const validacao = (campo: string, mensagem: string) =>
  erro(400, 'VALIDACAO', 'Dados inválidos.', [{ campo, mensagem }])

/** Aplica o cenário antes de qualquer rota. Devolve uma resposta se o cenário "atropelar" a rota. */
async function aplicarCenario(rotaDeNegocio: boolean) {
  const cenario = cenarioAtual()
  if (import.meta.env.MODE !== 'test') await delay(cenario === 'lento' ? 3000 : 300)
  if (cenario === 'erro') return erro(500, 'ERRO_INTERNO', 'Erro simulado.')
  if (cenario === 'sem-login') return erro(401, 'NAO_AUTENTICADO', 'Token ausente ou inválido.')
  if (cenario === 'sem-empresa' && rotaDeNegocio) {
    return erro(403, 'EMPRESA_NAO_CONFIGURADA', 'Configure o perfil da empresa antes de usar esta rota.')
  }
  return undefined
}

/** Envolve cada rota com o cenário. */
function rota(resolver: HttpResponseResolver, { negocio = true } = {}): HttpResponseResolver {
  return async (info) => (await aplicarCenario(negocio)) ?? resolver(info)
}

/** Só o decisor acessa certidões (RF03). */
function soDecisor(resolver: HttpResponseResolver): HttpResponseResolver {
  return rota((info) =>
    papelAtual(info.request) === 'analista' ? erro(403, 'ACESSO_NEGADO', 'Acesso negado.') : resolver(info),
  )
}

function paginacao(params: URLSearchParams) {
  const page = Math.max(1, Number(params.get('page') ?? 1) || 1)
  const pageSize = Math.min(100, Math.max(1, Number(params.get('pageSize') ?? 20) || 20))
  return { page, pageSize }
}

/** Ordem do contrato: score desc, prazo mais próximo, publicação mais recente, id. */
function comparar(a: FeedItemDTO, b: FeedItemDTO) {
  return (
    b.score - a.score ||
    a.prazo.localeCompare(b.prazo) ||
    (b.dataPublicacao ?? '').localeCompare(a.dataPublicacao ?? '') ||
    a.id.localeCompare(b.id)
  )
}

/** Sem acento, minúsculo e sem plural simples (mesmo normalizador do score, segundo o contrato). */
function normalizar(texto: string) {
  return texto
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .split(/\s+/)
    .map((palavra) => palavra.replace(/s$/, ''))
    .join(' ')
}

function filtrarFeed(todos: EditalDetalheDTO[], params: URLSearchParams) {
  const q = params.get('q')
  const ufs = params.getAll('uf').flatMap((uf) => uf.split(','))
  const municipio = params.get('municipio')
  const modalidade = params.get('modalidade')
  const publicadoDe = params.get('publicadoDe')
  const publicadoAte = params.get('publicadoAte')
  const prazoDe = params.get('prazoDe')
  const prazoAte = params.get('prazoAte')
  const valorMin = params.get('valorMin')
  const valorMax = params.get('valorMax')

  return todos
    .filter((e) => !q || normalizar(e.titulo).includes(normalizar(q)))
    .filter((e) => ufs.length === 0 || ufs.includes(e.uf))
    .filter((e) => !municipio || normalizar(e.municipio ?? '').includes(normalizar(municipio)))
    .filter((e) => !modalidade || e.modalidade === modalidade)
    .filter((e) => !publicadoDe || (e.dataPublicacao && diaEmBrasilia(e.dataPublicacao) >= publicadoDe))
    .filter((e) => !publicadoAte || (e.dataPublicacao && diaEmBrasilia(e.dataPublicacao) <= publicadoAte))
    .filter((e) => !prazoDe || diaEmBrasilia(e.prazo) >= prazoDe)
    .filter((e) => !prazoAte || diaEmBrasilia(e.prazo) <= prazoAte)
    // Edital sem valor não satisfaz um filtro de valor ativo.
    .filter((e) => !valorMin || (e.valorEstimado != null && e.valorEstimado >= Number(valorMin)))
    .filter((e) => !valorMax || (e.valorEstimado != null && e.valorEstimado <= Number(valorMax)))
}

const FILTROS = ['q', 'uf', 'municipio', 'modalidade', 'publicadoDe', 'publicadoAte', 'prazoDe', 'prazoAte', 'valorMin', 'valorMax']

const TIPOS_ACEITOS = ['application/pdf', 'image/jpeg', 'image/png']
const LIMITE_ARQUIVO = 5 * 1024 * 1024

export const handlers = [
  http.get(url('/health'), () =>
    HttpResponse.json({ status: 'ok' as const, timestamp: new Date().toISOString() }),
  ),

  // Perfil (liberado também sem empresa no token)
  http.get(
    url('/v1/perfil'),
    rota(
      () =>
        HttpResponse.json(
          cenarioAtual() === 'sem-empresa' ? ({ empresaId: null, ufs: [], termosChave: [] } satisfies PerfilDTO) : banco.perfil,
        ),
      { negocio: false },
    ),
  ),
  http.put(
    url('/v1/perfil'),
    rota(
      async ({ request }) => {
        const perfil = (await request.json()) as PerfilDTO
        if (perfil.valorMinimo != null && perfil.valorMaximo != null && perfil.valorMinimo > perfil.valorMaximo) {
          return validacao('valorMaximo', 'Deve ser maior que o valor mínimo.')
        }
        const primeiro = !banco.perfil.empresaId
        banco.perfil = { ...perfil, empresaId: banco.perfil.empresaId ?? 'empresa-demo' }
        // Recalcula quais editais são visíveis para o novo perfil (US08 / BUG-009).
        recalcularScoresMock(banco.perfil)
        return HttpResponse.json(banco.perfil, { status: primeiro ? 201 : 200 })
      },
      { negocio: false },
    ),
  ),

  // Feed
  http.get(
    url('/v1/feed'),
    rota(({ request }) => {
      const params = new URL(request.url).searchParams
      const { page, pageSize } = paginacao(params)
      const valorMin = params.get('valorMin')
      const valorMax = params.get('valorMax')
      if (valorMin && valorMax && Number(valorMin) > Number(valorMax)) {
        return validacao('valorMin', 'O valor mínimo não pode ser maior que o máximo.')
      }

      const cenario = cenarioAtual()
      const ingeridos = cenario === 'vazio' ? [] : editais()
      // Após salvar o perfil (US08), filtra pelos editais aprovados no recálculo.
      const aprovadosNoPerfil =
        cenario === 'descartados'
          ? []
          : banco.scoresVisiveis !== null
            ? ingeridos.filter((e) => banco.scoresVisiveis!.has(e.id))
            : ingeridos
      const doPerfil = aprovadosNoPerfil
      const filtrados = filtrarFeed(doPerfil, params)
        .map(({ descricao: _d, linkPncp: _l, ...item }) => item)
        .sort(comparar)
      const itens = filtrados.slice((page - 1) * pageSize, page * pageSize)

      let motivoVazio: MotivoVazio | null = null
      if (itens.length === 0) {
        const comFiltro = FILTROS.some((f) => params.has(f))
        motivoVazio =
          ingeridos.length === 0 ? 'sem_editais' : doPerfil.length === 0 ? 'todos_descartados' : comFiltro ? 'filtros' : null
      }
      return HttpResponse.json({
        itens,
        page,
        pageSize,
        total: filtrados.length,
        totalIngeridos: ingeridos.length,
        motivoVazio,
      })
    }),
  ),

  // Edital
  http.get(
    url('/v1/editais/:editalId'),
    rota(({ params }) => {
      const edital = editais().find((e) => e.id === params.editalId)
      return edital ? HttpResponse.json(edital) : naoEncontrado()
    }),
  ),

  // Certidões (só decisor)
  http.get(
    url('/v1/certidoes'),
    soDecisor(() => {
      const itens = cenarioAtual() === 'vazio' ? [] : banco.certidoes.map(calcularCertidao)
      itens.sort((a, b) => a.diasRestantes - b.diasRestantes || a.nome.localeCompare(b.nome, 'pt-BR'))
      return HttpResponse.json({ itens })
    }),
  ),
  http.post(
    url('/v1/certidoes'),
    soDecisor(async ({ request }) => {
      const dados = await request.formData()
      const nome = String(dados.get('nome') ?? '').trim()
      const arquivo = dados.get('arquivo')
      const validade = String(dados.get('validade') ?? '')

      if (!nome) return validacao('nome', 'Informe o tipo da certidão.')
      if (!(arquivo instanceof Blob) || arquivo.size === 0) return validacao('arquivo', 'Envie o arquivo da certidão.')
      if (!TIPOS_ACEITOS.includes(arquivo.type)) return validacao('arquivo', 'Envie um PDF, JPG ou PNG.')
      if (arquivo.size > LIMITE_ARQUIVO) return validacao('arquivo', 'O arquivo passa de 5 MB.')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(validade)) return validacao('validade', 'Informe a validade.')
      if (validade <= hojeEmBrasilia()) return validacao('validade', 'A validade precisa ser depois de hoje.')

      const criada = calcularCertidao({ id: `cert-${crypto.randomUUID()}`, nome, validade })
      banco.certidoes.push(criada)
      return HttpResponse.json(criada, { status: 201, headers: { Location: `/v1/certidoes/${criada.id}` } })
    }),
  ),
  http.put(
    url('/v1/certidoes/:certidaoId/renovacao'),
    soDecisor(async ({ params, request }) => {
      const indice = banco.certidoes.findIndex((c) => c.id === params.certidaoId)
      if (indice < 0) return naoEncontrado()
      const atual = banco.certidoes[indice]

      const dados = await request.formData()
      const arquivo = dados.get('arquivo')
      const validade = String(dados.get('validade') ?? '')

      if (!(arquivo instanceof Blob) || arquivo.size === 0) return validacao('arquivo', 'Envie o arquivo da certidão.')
      if (!TIPOS_ACEITOS.includes(arquivo.type)) return validacao('arquivo', 'Envie um PDF, JPG ou PNG.')
      if (arquivo.size > LIMITE_ARQUIVO) return validacao('arquivo', 'O arquivo passa de 5 MB.')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(validade)) return validacao('validade', 'Informe a nova validade.')
      if (validade <= hojeEmBrasilia()) return validacao('validade', 'A nova validade precisa ser depois de hoje.')
      if (validade <= atual.validade) {
        return validacao('validade', 'A nova validade precisa ser depois da validade atual.')
      }

      const renovada = calcularCertidao({ id: atual.id, nome: atual.nome, validade })
      banco.certidoes[indice] = renovada
      return HttpResponse.json(renovada)
    }),
  ),

  // Acompanhamentos (Kanban, US20)
  http.get(
    url('/v1/acompanhamentos'),
    rota(({ request }) => {
      const params = new URL(request.url).searchParams
      const { page, pageSize } = paginacao(params)
      const lista = cenarioAtual() === 'vazio' ? [] : listarAcompanhamentosOrdenados(params.get('etapa') as Etapa | null)
      return HttpResponse.json({ itens: lista.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total: lista.length })
    }),
  ),
  http.post(
    url('/v1/acompanhamentos'),
    rota(async ({ request }) => {
      const { editalId } = (await request.json()) as { editalId: string }
      const existente = banco.acompanhamentos.find((acompanhamento) => acompanhamento.editalId === editalId)
      if (existente) return HttpResponse.json(calcularAcompanhamento(existente), { status: 200 })
      const edital = editais().find((e) => e.id === editalId)
      if (!edital) return naoEncontrado()
      const novo = criarAcompanhamento(edital)
      banco.acompanhamentos.push(novo)
      return HttpResponse.json(calcularAcompanhamento(novo), { status: 201 })
    }),
  ),
  http.patch(
    url('/v1/acompanhamentos/:acompanhamentoId'),
    rota(async ({ params, request }) => {
      const pedido = (await request.json()) as { etapa: Etapa; resultado?: ResultadoAcompanhamento }
      const atual = banco.acompanhamentos.find((acompanhamento) => acompanhamento.id === params.acompanhamentoId)
      if (!atual) return naoEncontrado()
      if (pedido.etapa === 'resultado' && !pedido.resultado) return validacao('resultado', 'Informe o resultado: venceu ou nao_venceu.')
      if (!PROXIMAS_ETAPAS[atual.etapa].includes(pedido.etapa)) {
        return regraDeNegocio(`Não é possível ir de ${atual.etapa} para ${pedido.etapa}.`)
      }
      Object.assign(atual, {
        etapa: pedido.etapa,
        resultado: pedido.etapa === 'resultado' ? pedido.resultado : null,
        atualizadoEm: new Date().toISOString(),
      })
      return HttpResponse.json(calcularAcompanhamento(atual))
    }),
  ),
  http.delete(
    url('/v1/acompanhamentos/:acompanhamentoId'),
    rota(({ params }) => {
      const indice = banco.acompanhamentos.findIndex((acompanhamento) => acompanhamento.id === params.acompanhamentoId)
      if (indice < 0) return naoEncontrado()
      if (!['interessado', 'preparando'].includes(banco.acompanhamentos[indice].etapa)) {
        return regraDeNegocio('Só é possível remover um acompanhamento em interessado ou preparando.')
      }
      banco.acompanhamentos.splice(indice, 1)
      return new HttpResponse(null, { status: 204 })
    }),
  ),
]
