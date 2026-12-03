/**
 * Onde a ingestão parou (card #84). O PNCP é lido página a página, com teto de páginas por execução.
 * Para a execução seguinte continuar de onde esta parou (e não recomeçar sempre da página 1),
 * guardamos um cursor por consulta (modalidade e UF) num único documento (`ingestao/estado`).
 */

export interface CursorConsulta {
  /** Próxima página a buscar (a primeira ainda não lida). */
  proximaPagina: number
  /** Total de páginas informado pelo PNCP na última leitura (`null` se ainda não informou). */
  totalPaginas: number | null
  /** A consulta chegou ao fim das páginas neste ciclo. */
  concluida: boolean
}

export interface EstadoIngestao {
  /** `dataFinal` (AAAAMMDD) do ciclo: fica a mesma até o ciclo acabar, para a paginação não andar. */
  dataFinal: string
  /** Dia (AAAA-MM-DD, Brasília) em que o ciclo começou. */
  iniciadoEm: string
  /** Dia (AAAA-MM-DD, Brasília) da última execução que mexeu no estado. */
  atualizadoEm: string
  /** Um cursor por consulta, pela chave de `chaveDaConsulta`. */
  consultas: Record<string, CursorConsulta>
}

/** Um ciclo mais velho que isto recomeça da página 1: a paginação do PNCP já andou demais. */
export const IDADE_MAXIMA_DO_CICLO_DIAS = 7

export const chaveDaConsulta = (codigo: number, uf: string | null) => `${codigo}:${uf ?? 'BR'}`

/** Texto para o resumo: `modalidade 6 (DF)`, mesmo formato das falhas. */
export const nomeDaConsulta = (chave: string) => {
  const [codigo, uf] = chave.split(':')
  return `modalidade ${codigo}${uf && uf !== 'BR' ? ` (${uf})` : ''}`
}

const ehDia = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)

/** Aceita só um estado bem formado; qualquer outra coisa (documento antigo, editado à mão) vira `null` e o ciclo recomeça. */
export function lerEstadoSeguro(bruto: unknown): EstadoIngestao | null {
  const e = bruto as Partial<EstadoIngestao> | null
  if (!e || typeof e !== 'object') return null
  if (typeof e.dataFinal !== 'string' || !/^\d{8}$/.test(e.dataFinal) || !ehDia(e.iniciadoEm) || !ehDia(e.atualizadoEm)) return null
  if (!e.consultas || typeof e.consultas !== 'object') return null
  const consultas: Record<string, CursorConsulta> = {}
  for (const [chave, c] of Object.entries(e.consultas)) {
    const cur = c as Partial<CursorConsulta> | null
    if (!cur || !Number.isInteger(cur.proximaPagina) || (cur.proximaPagina as number) < 1 || typeof cur.concluida !== 'boolean') return null
    const total = cur.totalPaginas
    if (total !== null && total !== undefined && (!Number.isInteger(total) || total < 0)) return null
    consultas[chave] = { proximaPagina: cur.proximaPagina as number, totalPaginas: total ?? null, concluida: cur.concluida }
  }
  return { dataFinal: e.dataFinal, iniciadoEm: e.iniciadoEm, atualizadoEm: e.atualizadoEm, consultas }
}

export interface ResumoConsulta {
  consulta: string
  /** Última página já lida neste ciclo (0 = nenhuma). */
  ultimaPagina: number
  totalPaginas: number | null
  situacao: 'concluida' | 'em_andamento'
}

/** "Onde parou", para o resumo da execução. */
export interface OndeParou {
  /** `true` quando esta execução continuou um ciclo começado antes; `false` quando começou um ciclo novo. */
  retomou: boolean
  consultas: ResumoConsulta[]
}

export function resumirEstado(estado: EstadoIngestao, retomou: boolean): OndeParou {
  return {
    retomou,
    consultas: Object.entries(estado.consultas).map(([chave, c]) => ({
      consulta: nomeDaConsulta(chave),
      ultimaPagina: c.proximaPagina - 1,
      totalPaginas: c.totalPaginas,
      situacao: c.concluida ? 'concluida' : 'em_andamento',
    })),
  }
}
