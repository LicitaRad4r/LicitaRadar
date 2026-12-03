import type { Edital, Faixa } from '../dominio/edital.js'
import { contemParcial, normalizar, palavraUtil } from '../dominio/normalizar.js'
import { diaBrasilia, prazoEncerrado } from '../dominio/tempo.js'
import type { Consulta } from './consulta.js'
import type { FeedRepo } from './repositorio.js'

export interface ItemFeed {
  id: string
  titulo: string
  orgao: string
  uf: string
  municipio: string | null
  modalidade: string
  prazo: string
  dataPublicacao: string
  valorEstimado: number | null
  score: number
  faixa: Faixa
}

export type MotivoVazio = 'sem_editais' | 'todos_descartados' | 'filtros'

export interface RespostaFeed {
  itens: ItemFeed[]
  page: number
  pageSize: number
  total: number
  totalIngeridos: number
  motivoVazio: MotivoVazio | null
}

function passaFiltros(e: Edital, c: Consulta): boolean {
  if (c.uf && c.uf.length > 0 && !c.uf.includes(e.uf)) return false
  if (c.municipio && normalizar(e.municipio ?? '').join(' ') !== normalizar(c.municipio).join(' ')) return false
  if (c.modalidade && e.modalidade !== c.modalidade) return false
  const pub = diaBrasilia(new Date(e.dataPublicacao))
  if (c.publicadoDe && pub < c.publicadoDe) return false
  if (c.publicadoAte && pub > c.publicadoAte) return false
  const lim = diaBrasilia(new Date(e.dataLimite))
  if (c.prazoDe && lim < c.prazoDe) return false
  if (c.prazoAte && lim > c.prazoAte) return false
  // Edital sem valor não satisfaz filtro de valor ativo.
  if (c.valorMin !== undefined && (e.valorEstimado === null || e.valorEstimado < c.valorMin)) return false
  if (c.valorMax !== undefined && (e.valorEstimado === null || e.valorEstimado > c.valorMax)) return false
  if (c.q) {
    const texto = normalizar(`${e.objeto} ${e.descricao}`)
    // Stopwords e palavras de 1 ou 2 letras não restringem a busca; se só sobrar isso, a busca não filtra.
    const q = normalizar(c.q).filter(palavraUtil)
    if (!q.every((p) => contemParcial(texto, [p]))) return false
  }
  return true
}

/** Desempate: score desc, prazo mais próximo, publicação mais recente, id. */
function comparar(a: ItemFeed, b: ItemFeed): number {
  return (
    b.score - a.score ||
    new Date(a.prazo).getTime() - new Date(b.prazo).getTime() ||
    new Date(b.dataPublicacao).getTime() - new Date(a.dataPublicacao).getTime() ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  )
}

/** Quantos scores (os de maior nota) o feed lê por pedido. Os filtros e a paginação valem dentro deles. */
export const LIMITE_SCORES_DO_FEED = 200

/**
 * Só lê scores já calculados e filtra: filtros nunca recalculam nota nem recuperam descartados.
 * Custo por pedido, não importa o tamanho da base: no máximo `LIMITE_SCORES_DO_FEED` scores da empresa, os editais
 * desses scores (`getAll`) e uma contagem agregada dos editais abertos (`totalIngeridos`).
 * Edital com prazo já encerrado (horário de Brasília) nunca aparece, nem entra em `totalIngeridos`: o score só é
 * recalculado na ingestão, e o score antigo de um edital que o PNCP já não devolve continua gravado.
 */
export async function montarFeed(repo: FeedRepo, empresaId: string, c: Consulta, agora: Date = new Date()): Promise<RespostaFeed> {
  const [scores, totalIngeridos] = await Promise.all([repo.melhoresScores(empresaId, LIMITE_SCORES_DO_FEED), repo.contarEditaisAbertos(agora)])
  const ids = [...new Set(scores.filter((s) => s.empresaId === empresaId).map((s) => s.editalId))]
  const lidos = ids.length > 0 ? await repo.editaisPorId(ids) : []
  const editais = lidos.filter((e) => !prazoEncerrado(e.dataLimite, agora))
  const porId = new Map(editais.map((e) => [e.id, e]))

  const todos: ItemFeed[] = []
  for (const s of scores) {
    const e = porId.get(s.editalId)
    if (!e || s.empresaId !== empresaId) continue
    todos.push({
      id: e.id,
      titulo: e.objeto,
      orgao: e.orgao,
      uf: e.uf,
      municipio: e.municipio,
      modalidade: e.modalidade,
      prazo: e.dataLimite,
      dataPublicacao: e.dataPublicacao,
      valorEstimado: e.valorEstimado,
      score: s.nota,
      faixa: s.faixa,
    })
  }

  const filtrados = todos.filter((i) => passaFiltros(porId.get(i.id)!, c)).sort(comparar)
  const inicio = (c.page - 1) * c.pageSize
  const itens = filtrados.slice(inicio, inicio + c.pageSize)

  let motivoVazio: MotivoVazio | null = null
  if (itens.length === 0) {
    motivoVazio = totalIngeridos === 0 ? 'sem_editais' : todos.length === 0 ? 'todos_descartados' : 'filtros'
  }
  return { itens, page: c.page, pageSize: c.pageSize, total: filtrados.length, totalIngeridos, motivoVazio }
}
