import type { Modalidade, PerfilDados } from '../perfil/schema.js'
import { PRAZO_MINIMO_PADRAO } from '../score/score.js'
import type { FiltroBusca } from './cliente-pncp.js'
import { CODIGOS_MODALIDADE_PADRAO, MODALIDADES_PNCP } from './pncp.js'

/** Códigos do PNCP de cada modalidade do perfil (concorrência tem dois). */
const CODIGOS_DA_MODALIDADE: Readonly<Record<Modalidade, number[]>> = {
  pregao_eletronico: [],
  concorrencia: [],
  dispensa: [],
}
for (const [codigo, modalidade] of Object.entries(MODALIDADES_PNCP)) CODIGOS_DA_MODALIDADE[modalidade].push(Number(codigo))

export interface FiltroDosPerfis extends FiltroBusca {
  /** Menor prazo mínimo (dias úteis) entre os perfis: edital que vence antes disso não serve a nenhuma empresa. */
  prazoMinimoDiasUteis: number
}

/**
 * O que o PNCP precisa devolver para atender os perfis das empresas:
 * - UFs: a união das UFs; se algum perfil não limita a UF (lista vazia = nacional), busca no país todo (`null`);
 * - modalidades: a união; perfil sem modalidade aceita todas;
 * - prazo mínimo: o menor entre os perfis (padrão 3 dias úteis, como no Score).
 */
export function filtroDosPerfis(perfis: PerfilDados[]): FiltroDosPerfis {
  const nacional = perfis.some((p) => p.ufs.length === 0)
  const ufs = nacional ? null : [...new Set(perfis.flatMap((p) => p.ufs))].sort()

  const todasModalidades = perfis.some((p) => p.modalidades.length === 0)
  const codigos = todasModalidades ? CODIGOS_MODALIDADE_PADRAO : perfis.flatMap((p) => p.modalidades.flatMap((m) => CODIGOS_DA_MODALIDADE[m]))
  const modalidades = [...new Set(codigos)].sort((a, b) => a - b)

  const prazoMinimoDiasUteis = Math.min(...perfis.map((p) => p.prazoMinimoDiasUteis ?? PRAZO_MINIMO_PADRAO))
  return { ufs, modalidades, prazoMinimoDiasUteis }
}
