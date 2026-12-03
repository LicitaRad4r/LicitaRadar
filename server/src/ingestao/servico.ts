import type { Edital, RegistroScore } from '../dominio/edital.js'
import { diaBrasilia, diasUteisEntre } from '../dominio/tempo.js'
import type { PerfilDados } from '../perfil/schema.js'
import { PerfilEntrada } from '../perfil/schema.js'
import { calcularScore, type ResultadoScore } from '../score/score.js'
import type { FontePncp } from './cliente-pncp.js'
import { resumirEstado, type EstadoIngestao, type OndeParou } from './estado.js'
import { filtroDosPerfis } from './filtro.js'
import { normalizarContratacao, type MotivoIgnorado } from './pncp.js'

export interface EmpresaComPerfil {
  id: string
  perfil: PerfilDados
}

export interface ParEmpresaEdital {
  empresaId: string
  editalId: string
}

/** Escrita e leitura da ingestão. Implementação real em `infra/firestore-ingestao.ts`. */
export interface IngestaoRepo {
  empresas(): Promise<EmpresaComPerfil[]>
  /** Lê os editais que já estão gravados (só os ids pedidos). Quem não existe não aparece no mapa. */
  editaisExistentes(ids: string[]): Promise<Map<string, Edital>>
  /** Lê os scores que já estão gravados para os pares pedidos. A chave do mapa é `empresaId_editalId`. */
  scoresExistentes(pares: ParEmpresaEdital[]): Promise<Map<string, RegistroScore>>
  /** Lê onde a ingestão parou (1 leitura). `null` se nunca gravou, ou se o documento não está bem formado. */
  lerEstado(): Promise<EstadoIngestao | null>
  /** Guarda onde a ingestão parou (1 escrita, sempre no mesmo documento). */
  gravarEstado(estado: EstadoIngestao): Promise<void>
  gravarEditais(editais: Edital[]): Promise<void>
  gravarScores(scores: RegistroScore[]): Promise<void>
  /** Remove scores que existem e agora são descartados (o edital mudou, por exemplo). Só chamar com scores existentes. */
  removerScores(pares: ParEmpresaEdital[]): Promise<void>
}

export interface ResultadoIngestao {
  /** Contratações devolvidas pela fonte. */
  recebidas: number
  ignoradas: Record<MotivoIgnorado, number>
  /** Editais cujo prazo vence antes do prazo mínimo de todos os perfis: não servem a nenhuma empresa e não são gravados. */
  foraDaJanela: number
  /** Editais que sobraram além do teto por execução (`INGEST_MAX_EDITAIS`) e ficaram de fora desta rodada. */
  descartadosPeloTeto: number
  /** Modalidades (e UFs) que falharam no PNCP (a ingestão segue com as demais). */
  falhasPncp: string[]
  /** O que foi pedido ao PNCP, a partir dos perfis. `null` na busca nacional (padrão) e quando nenhuma empresa tem perfil válido com a busca por perfil ligada (nada foi buscado). */
  busca: { ufs: string[] | null; modalidades: number[] } | null
  /** Até que página cada consulta foi lida e se a execução continuou a anterior. `null` quando a fonte não pagina ou nada foi buscado. */
  ondeParou: OndeParou | null
  empresas: number
  editaisLidos: number
  editaisGravados: number
  editaisSemMudanca: number
  scoresLidos: number
  scoresGravados: number
  scoresSemMudanca: number
  scoresRemovidos: number
  /** Documentos lidos e escritos no Firestore nesta execução (empresas + editais + scores), para vigiar a cota diária. */
  leituras: number
  escritas: number
}

export interface DependenciasIngestao {
  fonte: FontePncp
  repo: IngestaoRepo
  agora?: () => Date
  /** Teto de editais por execução. Padrão: `INGEST_MAX_EDITAIS` ou 500. */
  maxEditais?: number
  /**
   * Busca por perfil: o PNCP é consultado só com as UFs e modalidades dos perfis e editais que vencem antes do prazo mínimo
   * dos perfis ficam de fora (janela). Desligada por padrão: a busca é nacional (todas as UFs e modalidades), para que o
   * recálculo ao salvar o perfil (US08) já encontre editais de qualquer UF. Padrão: `INGEST_BUSCA_POR_PERFIL=true` liga.
   */
  buscaPorPerfil?: boolean
}

/** `INGEST_BUSCA_POR_PERFIL=true` liga a busca por perfil. Qualquer outro valor (ou nenhum) mantém a busca nacional. */
export const buscaPorPerfilDoAmbiente = (env: Record<string, string | undefined> = process.env): boolean => env.INGEST_BUSCA_POR_PERFIL === 'true'

/** Teto padrão de editais por execução (ADR-0007): com 500 editais e até 39 empresas, uma rodada por dia cabe nas 20 mil escritas/dia. */
export const MAX_EDITAIS_PADRAO = 500

/** Teto de editais por execução, de `INGEST_MAX_EDITAIS` (inteiro maior que zero). */
export function maxEditaisDoAmbiente(env: Record<string, string | undefined> = process.env): number {
  const valor = env.INGEST_MAX_EDITAIS
  if (!valor) return MAX_EDITAIS_PADRAO
  const n = Number(valor)
  if (!Number.isInteger(n) || n < 1) throw new Error(`INGEST_MAX_EDITAIS inválida: ${valor} (use um inteiro maior que zero).`)
  return n
}

export const chaveDoScore = (empresaId: string, editalId: string) => `${empresaId}_${editalId}`

const CAMPOS_EDITAL = ['objeto', 'descricao', 'orgao', 'uf', 'municipio', 'modalidade', 'segmento', 'valorEstimado', 'dataPublicacao', 'dataLimite'] as const
const mesmoEdital = (a: Edital, b: Edital) => CAMPOS_EDITAL.every((c) => a[c] === b[c])
const mesmoScore = (a: RegistroScore, b: RegistroScore) => a.nota === b.nota && a.faixa === b.faixa

const zerado = (): Omit<ResultadoIngestao, 'recebidas' | 'ignoradas' | 'falhasPncp' | 'busca' | 'ondeParou' | 'empresas'> => ({
  foraDaJanela: 0,
  descartadosPeloTeto: 0,
  editaisLidos: 0,
  editaisGravados: 0,
  editaisSemMudanca: 0,
  scoresLidos: 0,
  scoresGravados: 0,
  scoresSemMudanca: 0,
  scoresRemovidos: 0,
  leituras: 0,
  escritas: 0,
})

/**
 * Lê os perfis, busca no PNCP só o que eles pedem, e grava só o que é novo ou mudou.
 * 1. Perfis primeiro (para calcular os scores). Por padrão a busca no PNCP é nacional. Com a busca por perfil ligada
 *    (`buscaPorPerfil`), o PNCP é consultado com a união das UFs e modalidades dos perfis (UF vazia = nacional) e,
 *    sem nenhuma empresa com perfil válido, nada é buscado nem gravado.
 * 2. Só com a busca por perfil: editais que vencem antes do prazo mínimo de todos os perfis (a janela) não são gravados.
 * 3. Teto de editais por execução: ficam os que servem a alguma empresa e, entre eles, os mais recentes.
 * 4. A fonte lê o PNCP até o teto de páginas por consulta e devolve onde parou; a próxima execução continua dali (`estado.ts`).
 * 5. Antes de gravar, lê o que já existe: edital ou score igual não é regravado e só se remove score que existe.
 * Idempotente: o id do edital vem do número de controle do PNCP e o do score é `empresa_edital`.
 */
export async function executarIngestao(deps: DependenciasIngestao): Promise<ResultadoIngestao> {
  const agora = (deps.agora ?? (() => new Date()))()
  const maxEditais = deps.maxEditais ?? maxEditaisDoAmbiente()
  const porPerfil = deps.buscaPorPerfil ?? buscaPorPerfilDoAmbiente()
  const ignoradas: Record<MotivoIgnorado, number> = { invalida: 0, modalidade: 0, sem_prazo: 0, sem_uf: 0, encerrada: 0 }

  const todas = await deps.repo.empresas()
  const empresas = todas.filter((e) => PerfilEntrada.safeParse(e.perfil).success)
  // Busca por perfil sem nenhum perfil válido: não há o que pedir ao PNCP. Na busca nacional os editais entram mesmo assim.
  if (empresas.length === 0 && porPerfil) {
    return { recebidas: 0, ignoradas, falhasPncp: [], busca: null, ondeParou: null, empresas: 0, ...zerado(), leituras: todas.length }
  }

  const filtro = porPerfil ? filtroDosPerfis(empresas.map((e) => e.perfil)) : null
  const busca = filtro ? { ufs: filtro.ufs, modalidades: filtro.modalidades } : null
  const prazoMinimoDiasUteis = filtro?.prazoMinimoDiasUteis ?? 0
  // Onde a execução anterior parou: a fonte continua dali (1 leitura).
  const estadoAnterior = await deps.repo.lerEstado()
  const { contratacoes, falhas, estado, retomou } = await deps.fonte(agora, busca ?? undefined, estadoAnterior)

  const porId = new Map<string, Edital>()
  for (const bruta of contratacoes) {
    const r = normalizarContratacao(bruta, agora)
    if ('ignorada' in r) ignoradas[r.ignorada]++
    else porId.set(r.edital.id, r.edital)
  }

  // Janela: o edital que vence antes do prazo mínimo de todos os perfis seria descartado para todas as empresas.
  const hoje = diaBrasilia(agora)
  const naJanela = [...porId.values()].filter((e) => filtro === null || diasUteisEntre(hoje, diaBrasilia(new Date(e.dataLimite))) >= prazoMinimoDiasUteis)
  const foraDaJanela = porId.size - naJanela.length

  // O score é calculado na memória (sem custo) para saber quais editais servem a alguma empresa.
  const calculos = new Map<string, Map<string, ResultadoScore>>()
  for (const edital of naJanela) {
    calculos.set(edital.id, new Map(empresas.map((emp) => [emp.id, calcularScore(emp.perfil, edital, agora)])))
  }
  const serve = (e: Edital) => [...calculos.get(e.id)!.values()].some((r) => !r.descartado)

  // Teto: primeiro os que servem a alguma empresa, depois os mais recentes e, por fim, o id (ordem estável).
  const ordenados = [...naJanela].sort(
    (a, b) => Number(serve(b)) - Number(serve(a)) || b.dataPublicacao.localeCompare(a.dataPublicacao) || a.id.localeCompare(b.id),
  )
  const editais = ordenados.slice(0, maxEditais)
  const descartadosPeloTeto = ordenados.length - editais.length

  // Compara com o que já está gravado: só escreve o que é novo ou mudou.
  const editaisExistentes = await deps.repo.editaisExistentes(editais.map((e) => e.id))
  const editaisAGravar = editais.filter((e) => {
    const atual = editaisExistentes.get(e.id)
    return !atual || !mesmoEdital(atual, e)
  })

  const pares: ParEmpresaEdital[] = editais.flatMap((e) => empresas.map((emp) => ({ empresaId: emp.id, editalId: e.id })))
  const scoresExistentes = await deps.repo.scoresExistentes(pares)
  const scoresAGravar: RegistroScore[] = []
  const scoresARemover: ParEmpresaEdital[] = []
  let scoresSemMudanca = 0
  for (const par of pares) {
    const r = calculos.get(par.editalId)!.get(par.empresaId)!
    const atual = scoresExistentes.get(chaveDoScore(par.empresaId, par.editalId))
    if (r.descartado) {
      if (atual) scoresARemover.push(par)
    } else {
      const novo: RegistroScore = { ...par, nota: r.nota, faixa: r.faixa }
      if (atual && mesmoScore(atual, novo)) scoresSemMudanca++
      else scoresAGravar.push(novo)
    }
  }

  // Editais antes dos scores: o score aponta para o edital.
  if (editaisAGravar.length > 0) await deps.repo.gravarEditais(editaisAGravar)
  if (scoresAGravar.length > 0) await deps.repo.gravarScores(scoresAGravar)
  if (scoresARemover.length > 0) await deps.repo.removerScores(scoresARemover)
  // O cursor só avança depois de gravar: se algo acima falhar, a próxima execução lê as mesmas páginas (a gravação é idempotente).
  if (estado) await deps.repo.gravarEstado(estado)

  return {
    recebidas: contratacoes.length,
    ignoradas,
    foraDaJanela,
    descartadosPeloTeto,
    falhasPncp: falhas,
    busca,
    ondeParou: estado ? resumirEstado(estado, retomou ?? false) : null,
    empresas: empresas.length,
    editaisLidos: editais.length,
    editaisGravados: editaisAGravar.length,
    editaisSemMudanca: editais.length - editaisAGravar.length,
    scoresLidos: pares.length,
    scoresGravados: scoresAGravar.length,
    scoresSemMudanca,
    scoresRemovidos: scoresARemover.length,
    leituras: todas.length + 1 + editais.length + pares.length,
    escritas: editaisAGravar.length + scoresAGravar.length + scoresARemover.length + (estado ? 1 : 0),
  }
}
