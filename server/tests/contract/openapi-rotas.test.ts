import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { acompanhamentoRepoMemoria, editaisEmMemoria } from '../../src/acompanhamento/memoria.js'
import { buildApp } from '../../src/app.js'
import { armazenamentoMemoria, certidaoRepoMemoria } from '../unit/memoria.js'

/**
 * CT-CONT-ROTAS: cada operação declarada em `server/openapi.yaml` precisa ter rota registrada no Fastify.
 *
 * O teste de contrato (`openapi-contract.test.ts`) valida o formato das respostas das rotas que EXISTEM; ele não
 * percebe uma operação do OpenAPI que nunca foi implementada. Foi assim que `GET /v1/editais/{editalId}` e
 * `POST /v1/certidoes` passaram despercebidos (issues #81 e #83). Aqui o caminho inverso: parte do contrato e
 * procura a rota.
 */
const METODOS = ['get', 'post', 'put', 'patch', 'delete']

/** Lê `paths:` do openapi.yaml e devolve as operações como "METODO /caminho/{param}". Sem dependência de parser YAML. */
function operacoesDoOpenApi(yaml: string): string[] {
  const operacoes: string[] = []
  let emPaths = false
  let rota: string | null = null
  for (const linha of yaml.replace(/\r\n/g, '\n').split('\n')) {
    if (/^paths:\s*$/.test(linha)) {
      emPaths = true
      continue
    }
    if (emPaths && /^[a-zA-Z]/.test(linha)) break
    if (!emPaths) continue
    const r = /^ {2}(\/[^\s:]+):\s*$/.exec(linha)
    if (r) {
      rota = r[1]
      continue
    }
    const m = /^ {4}(get|post|put|patch|delete):\s*$/.exec(linha)
    if (m && rota) operacoes.push(`${m[1].toUpperCase()} ${rota}`)
  }
  return operacoes
}

/** `{editalId}` (OpenAPI) -> `:editalId` (Fastify). */
const paraFastify = (operacao: string) => operacao.replace(/\{([^}]+)\}/g, ':$1')

/** App com TODAS as dependências opcionais ligadas, para que nenhuma rota condicional (`if (deps.x)`) fique de fora. */
function appCompleto() {
  return buildApp({
    logger: false,
    feed: { editais: async () => [], scores: async () => [] },
    perfis: { ler: async () => null, salvar: async () => {}, criar: async () => 'x' },
    definirClaims: async () => {},
    certidoes: certidaoRepoMemoria([]).repo,
    arquivos: armazenamentoMemoria().armazenamento,
    detalheEdital: { edital: async () => null, score: async () => null },
    acompanhamentos: { repo: acompanhamentoRepoMemoria(), editais: editaisEmMemoria([]) },
    verificarToken: async () => {
      throw new Error('invalido')
    },
  })
}

const yaml = readFileSync(new URL('../../openapi.yaml', import.meta.url), 'utf8')

/** Operações do contrato sem rota registrada. */
function operacoesSemRota(operacoes: string[], rotasRegistradas: string[]): string[] {
  const registradas = new Set(rotasRegistradas)
  return operacoes.map(paraFastify).filter((op) => !registradas.has(op))
}

describe('contrato × rotas registradas (CT-CONT-ROTAS)', () => {
  it('o openapi.yaml declara operações (o parser não pode devolver lista vazia)', () => {
    const operacoes = operacoesDoOpenApi(yaml)
    expect(operacoes.length).toBeGreaterThanOrEqual(12)
    for (const op of operacoes) expect(METODOS).toContain(op.split(' ')[0].toLowerCase())
  })

  it('toda operação do openapi.yaml tem rota registrada no Fastify', async () => {
    const app = appCompleto()
    await app.ready()
    const faltando = operacoesSemRota(operacoesDoOpenApi(yaml), app.rotas)
    expect(faltando, `Operações do OpenAPI sem rota no Fastify:\n${faltando.join('\n')}`).toEqual([])
    await app.close()
  })

  it('as duas rotas que passaram despercebidas estão cobertas: GET /v1/editais/{editalId} e POST /v1/certidoes', async () => {
    const operacoes = operacoesDoOpenApi(yaml)
    expect(operacoes).toContain('GET /v1/editais/{editalId}')
    expect(operacoes).toContain('POST /v1/certidoes')
    const app = appCompleto()
    await app.ready()
    expect(app.rotas).toContain('GET /v1/editais/:editalId')
    expect(app.rotas).toContain('POST /v1/certidoes')
    await app.close()
  })

  it('sanidade: o comparador acusa a rota ausente (é isso que teria falhado nas issues #81 e #83)', async () => {
    const app = appCompleto()
    await app.ready()
    const semAsDuas = app.rotas.filter((r) => r !== 'GET /v1/editais/:editalId' && r !== 'POST /v1/certidoes')
    const faltando = operacoesSemRota(operacoesDoOpenApi(yaml), semAsDuas)
    expect(faltando.sort()).toEqual(['GET /v1/editais/:editalId', 'POST /v1/certidoes'])
    await app.close()
  })
})
