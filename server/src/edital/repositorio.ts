import type { Edital, RegistroScore } from '../dominio/edital.js'

/**
 * Leitura de um edital só, pelo id. É o que o detalhe (`GET /editais/{editalId}`) precisa: um documento de edital
 * e o score da empresa dele, sem varrer coleção nenhuma (no máximo 2 leituras por abertura).
 */
export interface DetalheEditalRepo {
  /** Edital global pelo id do documento. Id inexistente devolve `null`. */
  edital(id: string): Promise<Edital | null>
  /** Score já calculado de uma empresa para o edital; `null` se não há (o edital nunca serviu, ou o score foi removido). */
  score(empresaId: string, editalId: string): Promise<RegistroScore | null>
}
