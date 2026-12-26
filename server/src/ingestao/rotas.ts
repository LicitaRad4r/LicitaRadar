import type { FastifyInstance } from 'fastify'
import { ROTA_JOB } from '../auth.js'
import type { Relogio } from '../dominio/tempo.js'
import { descreverErro } from '../erros.js'
import { criarExecutor, type Execucao } from './execucao.js'
import type { ResultadoIngestao } from './servico.js'

/** Estado devolvido pelo `GET` quando a instância ainda não rodou nenhuma ingestão. */
type SemExecucao = { situacao: 'nunca_executada' }

/**
 * Rotas do job de ingestão (`/jobs/ingestao-pncp`), chamadas pelo workflow `ingestao-pncp.yml` com
 * `Authorization: Bearer <INGEST_JOB_TOKEN>`. A autenticação (token do job, não o do Firebase) é feita
 * no gancho único de `auth.ts`. Rota interna: fica fora do contrato OpenAPI do front.
 *
 * `POST`: dispara a ingestão em segundo plano e responde na hora - `202` quando começou, `409` quando
 * já havia uma em andamento (o disparo é único por instância). Antes a rota rodava a coleta SÍNCRONA e
 * segurava a requisição por minutos; num host que hiberna/tem timeout de gateway isso virava `502` e
 * abria uma issue de falha à toa (ver `execucao.ts`).
 *
 * `GET`: devolve o estado da execução atual ou da última. O workflow consulta até a situação ser
 * `concluida` ou `falhou`, e esse polling mantém a instância acordada enquanto a coleta roda.
 */
export function rotasIngestao(app: FastifyInstance, executar: () => Promise<ResultadoIngestao>, agora: Relogio = () => new Date()) {
  const executor = criarExecutor(executar, {
    relogio: agora,
    // Log sem a mensagem do erro (pode trazer caminho de documento); o estado guardado também não a expõe.
    aoFalhar: (erro) => app.log.error({ route: ROTA_JOB, status: 502, ...descreverErro(erro) }, 'ingestao falhou'),
  })

  app.post(ROTA_JOB, async (_req, reply) => {
    const { jaRodando, execucao } = executor.iniciar()
    return reply.status(jaRodando ? 409 : 202).send(execucao)
  })

  app.get(ROTA_JOB, async (): Promise<Execucao | SemExecucao> => executor.status() ?? { situacao: 'nunca_executada' })
}
