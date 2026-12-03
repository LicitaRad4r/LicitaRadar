import type { Edital, RegistroScore } from '../dominio/edital.js'

/**
 * Leitura do feed. Os scores são gravados antes (ingestão) e a API só lê; editais são globais e scores pertencem
 * a uma empresa. O feed nunca lê a coleção de editais inteira: lê os melhores scores da empresa e só os editais deles.
 */
export interface FeedRepo {
  /** Os `limite` scores de maior nota da empresa (desempate pelo id do edital). Uma leitura por score devolvido. */
  melhoresScores(empresaId: string, limite: number): Promise<RegistroScore[]>
  /** Lê só os editais pedidos (uma leitura por edital). Quem não existe não vem. */
  editaisPorId(ids: string[]): Promise<Edital[]>
  /** Quantos editais têm o prazo aberto (`dataLimite >= agora`), por contagem agregada: sem ler os documentos. */
  contarEditaisAbertos(agora: Date): Promise<number>
}
