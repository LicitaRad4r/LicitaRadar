import type { FastifyInstance } from 'fastify'
import { empresaDe } from '../auth.js'
import type { DetalheEditalRepo } from './repositorio.js'
import { obterDetalhe } from './servico.js'

export function rotasEdital(app: FastifyInstance, repo: DetalheEditalRepo) {
  // O Fastify decodifica o parâmetro (`%2F` vira `/`), então o número de controle codificado do front chega inteiro.
  app.get<{ Params: { editalId: string } }>('/editais/:editalId', async (req) => {
    const empresaId = empresaDe(req)
    return obterDetalhe(repo, empresaId, req.params.editalId)
  })
}
