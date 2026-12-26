import type { ResultadoIngestao } from './servico.js'

/**
 * Estado de uma execução da ingestão, em memória.
 *
 * POR QUE EXISTE. A ingestão passou a rodar em SEGUNDO PLANO: o `POST /jobs/ingestao-pncp`
 * dispara e responde na hora (202), em vez de segurar a requisição pelos minutos que a coleta
 * leva. Numa hospedagem que hiberna e tem timeout de gateway (Render free), a chamada síncrona
 * estourava o timeout do proxy e voltava 502 para o workflow, abrindo uma issue de falha mesmo
 * quando a coleta teria terminado bem. Com o disparo em segundo plano, o workflow consulta o
 * `GET /jobs/ingestao-pncp` até a execução concluir ou falhar; o polling ainda mantém a instância
 * acordada, então o trabalho em segundo plano não é derrubado no meio.
 *
 * VALE POR INSTÂNCIA. O marcador é de memória, como o serviço (instância única no plano free).
 * Com mais de uma instância, o caminho seria um lock/registro compartilhado (ex.: Firestore).
 */
export type SituacaoExecucao = 'em_andamento' | 'concluida' | 'falhou'

export interface Execucao {
  situacao: SituacaoExecucao
  /** ISO do início desta execução. */
  iniciadoEm: string
  /** ISO do fim (só em `concluida` ou `falhou`). */
  concluidoEm?: string
  /** Resumo da ingestão, só em `concluida`. */
  resultado?: ResultadoIngestao
  /** Motivo curto e genérico, só em `falhou`. Nunca traz detalhe que exponha dados (o real vai para o log). */
  erro?: string
}

/**
 * Uma execução que fica `em_andamento` por mais que isto é tratada como PRESA (o processo caiu ou
 * travou no meio): o `status` passa a reportar `falhou`, para o workflow não consultar para sempre.
 *
 * É DE PROPÓSITO MAIOR que o teto de consulta do workflow (~15 min, ver `ingestao-pncp.yml`): quem
 * limita no caso normal é o workflow, com a mensagem de "não concluiu a tempo"; este só entra quando
 * o processo morre e o workflow, numa execução futura, reaproveita a instância. Mantendo esta folga,
 * os dois não sinalizam falha no mesmo instante.
 */
export const EXECUCAO_PRESA_MS = 20 * 60 * 1000

/** Mensagem genérica de falha: o detalhe real (que pode trazer caminho de documento) vai só para o log. */
const ERRO_GENERICO = 'Falha ao consultar o PNCP.'

export interface Executor {
  /** Dispara a ingestão se não houver uma em andamento. `jaRodando` indica que já havia uma. */
  iniciar(): { jaRodando: boolean; execucao: Execucao }
  /** Estado da execução atual ou da última; `null` se nunca rodou nesta instância. */
  status(): Execucao | null
}

export interface OpcoesExecutor {
  /** Relógio injetável (testes usam data fixa). */
  relogio?: () => Date
  /** Chamado com o erro real da ingestão, para o log. O estado guardado continua genérico. */
  aoFalhar?: (erro: unknown) => void
}

const estaPresa = (execucao: Execucao, agora: Date): boolean =>
  agora.getTime() - new Date(execucao.iniciadoEm).getTime() > EXECUCAO_PRESA_MS

/**
 * Cria o executor em segundo plano. `executar` é a ingestão em si (uma Promise longa); o executor
 * a dispara sem esperar e guarda o resultado quando ela termina.
 */
export function criarExecutor(executar: () => Promise<ResultadoIngestao>, opcoes: OpcoesExecutor = {}): Executor {
  const relogio = opcoes.relogio ?? (() => new Date())
  let atual: Execucao | null = null
  let rodando = false

  return {
    iniciar() {
      // Já rodando (e não presa): não dispara uma segunda; devolve a que está em curso.
      if (rodando && atual?.situacao === 'em_andamento' && !estaPresa(atual, relogio())) {
        return { jaRodando: true, execucao: atual }
      }
      const iniciadoEm = relogio().toISOString()
      const execucao: Execucao = { situacao: 'em_andamento', iniciadoEm }
      atual = execucao
      rodando = true
      // Fire-and-forget em cadeia de Promises (sem await solto): a requisição já respondeu 202.
      executar()
        .then((resultado) => {
          atual = { situacao: 'concluida', iniciadoEm, concluidoEm: relogio().toISOString(), resultado }
        })
        .catch((erro: unknown) => {
          opcoes.aoFalhar?.(erro)
          atual = { situacao: 'falhou', iniciadoEm, concluidoEm: relogio().toISOString(), erro: ERRO_GENERICO }
        })
        .finally(() => {
          rodando = false
        })
      return { jaRodando: false, execucao }
    },

    status() {
      if (atual?.situacao === 'em_andamento' && estaPresa(atual, relogio())) {
        return { ...atual, situacao: 'falhou', erro: ERRO_GENERICO }
      }
      return atual
    },
  }
}
