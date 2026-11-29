import type { Edital, RegistroScore } from '../dominio/edital.js'
import { PerfilEntrada, type PerfilDados } from './schema.js'
import { calcularScore } from '../score/score.js'

/** Repositório mínimo necessário para o recálculo de scores após salvar o perfil. */
export interface RecalculoRepo {
  /** Editais com prazo ainda aberto (dataLimite >= agora). */
  editaisAbertos(agora: Date): Promise<Edital[]>
  gravarScores(scores: RegistroScore[]): Promise<void>
  removerScores(pares: Array<{ empresaId: string; editalId: string }>): Promise<void>
}

export interface ResultadoRecalculo {
  editaisConsultados: number
  scoresGravados: number
  scoresRemovidos: number
}

/**
 * Recalcula os scores de uma empresa sobre todos os editais com prazo aberto.
 * Chama após salvar ou criar o perfil, garantindo que o próximo GET /v1/feed
 * já reflita o novo perfil (critério Must da US08).
 */
export async function recalcularScoresDaEmpresa(
  empresaId: string,
  perfil: PerfilDados,
  repo: RecalculoRepo,
  agora: Date,
): Promise<ResultadoRecalculo> {
  if (!PerfilEntrada.safeParse(perfil).success) {
    return { editaisConsultados: 0, scoresGravados: 0, scoresRemovidos: 0 }
  }

  const editais = await repo.editaisAbertos(agora)
  const scores: RegistroScore[] = []
  const descartados: Array<{ empresaId: string; editalId: string }> = []

  for (const edital of editais) {
    const r = calcularScore(perfil, edital, agora)
    if (r.descartado) descartados.push({ empresaId, editalId: edital.id })
    else scores.push({ empresaId, editalId: edital.id, nota: r.nota, faixa: r.faixa })
  }

  await repo.gravarScores(scores)
  await repo.removerScores(descartados)

  return {
    editaisConsultados: editais.length,
    scoresGravados: scores.length,
    scoresRemovidos: descartados.length,
  }
}
