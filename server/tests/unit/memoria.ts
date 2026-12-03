import type { Edital, RegistroScore } from '../../src/dominio/edital.js'
import type { FeedRepo } from '../../src/feed/repositorio.js'
import type { ArmazenamentoArquivos, CertidaoRegistro, CertidaoRepo } from '../../src/certidoes/repositorio.js'

export function certidaoRepoMemoria(inicial: CertidaoRegistro[]) {
  const mapa = new Map(inicial.map((c) => [c.id, structuredClone(c)]))
  const repo: CertidaoRepo = {
    async listar(empresaId) {
      return [...mapa.values()].filter((c) => c.empresaId === empresaId).map((c) => structuredClone(c))
    },
    async obter(id) {
      const c = mapa.get(id)
      return c ? structuredClone(c) : null
    },
    async salvar(c) {
      mapa.set(c.id, structuredClone(c))
    },
  }
  return { repo, mapa }
}

export function armazenamentoMemoria() {
  const gravados = new Map<string, Buffer>()
  const armazenamento: ArmazenamentoArquivos = {
    async salvar(chave, conteudo) {
      gravados.set(chave, conteudo)
    },
  }
  return { armazenamento, gravados }
}

/**
 * Feed em memória com o mesmo contrato do Firestore (melhores scores, editais por id, contagem de abertos) e um
 * contador de documentos lidos: scores devolvidos + editais lidos (a contagem agregada não lê documentos).
 */
export function feedRepoMemoria(editais: Edital[], scores: RegistroScore[]) {
  const lidos = { scores: 0, editais: 0, pedidos: { limite: [] as number[], ids: [] as string[][] } }
  const repo: FeedRepo = {
    async melhoresScores(empresaId, limite) {
      lidos.pedidos.limite.push(limite)
      const r = scores
        .filter((s) => s.empresaId === empresaId)
        .sort((a, b) => b.nota - a.nota || (a.editalId < b.editalId ? -1 : a.editalId > b.editalId ? 1 : 0))
        .slice(0, limite)
      lidos.scores += r.length
      return r
    },
    async editaisPorId(ids) {
      lidos.pedidos.ids.push(ids)
      const r = editais.filter((e) => ids.includes(e.id))
      lidos.editais += r.length
      return r
    },
    async contarEditaisAbertos(agora) {
      return editais.filter((e) => new Date(e.dataLimite).getTime() >= agora.getTime()).length
    },
  }
  return { repo, lidos }
}
