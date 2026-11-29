import { Writable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { buildApp } from '../../src/app.js'
import type { Usuario } from '../../src/auth.js'
import type { ArmazenamentoArquivos, CertidaoRegistro } from '../../src/certidoes/repositorio.js'
import { somarDias } from '../../src/dominio/tempo.js'
import { auth } from './ajudantes.js'
import { armazenamentoMemoria, certidaoRepoMemoria } from './memoria.js'

// Card #83 (US14): POST /v1/certidoes. 15/10/2026 10:00 em Brasília.
const agora = new Date('2026-10-15T13:00:00Z')
const HOJE = '2026-10-15'
const usuarios: Record<string, Usuario> = {
  decisorA: { uid: 'da', empresaId: 'emp-a', role: 'decisor' },
  analistaA: { uid: 'aa', empresaId: 'emp-a', role: 'analista' },
  decisorB: { uid: 'db', empresaId: 'emp-b', role: 'decisor' },
  semEmpresa: { uid: 'sx' },
}

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(100, 1)])
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 2)])
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 3)])
const MB5 = 5 * 1024 * 1024
const com = (base: Buffer, total: number) => Buffer.concat([base, Buffer.alloc(total - base.length, 7)])

function criar(opcoes: { arquivos?: ArmazenamentoArquivos; linhas?: string[] } = {}) {
  const repo = certidaoRepoMemoria([])
  const arq = armazenamentoMemoria()
  const logStream = opcoes.linhas
    ? new Writable({
        write(chunk, _enc, cb) {
          opcoes.linhas!.push(String(chunk))
          cb()
        },
      })
    : undefined
  const app = buildApp({
    logger: !!logStream,
    ...(logStream ? { logStream } : {}),
    agora: () => agora,
    feed: { editais: async () => [], scores: async () => [] },
    perfis: { ler: async () => null, salvar: async () => {}, criar: async () => 'x' },
    definirClaims: async () => {},
    certidoes: repo.repo,
    arquivos: opcoes.arquivos ?? arq.armazenamento,
    verificarToken: async (t) => {
      const u = usuarios[t]
      if (!u) throw new Error('invalido')
      return u
    },
  })
  return { app, ...repo, ...arq }
}

interface Campos {
  nome?: string
  validade?: string
  arquivo?: Buffer
  nomeArquivo?: string
  extras?: Record<string, string>
}

function multipart(c: Campos) {
  const f = 'XXborderXX'
  const partes: Buffer[] = []
  const campo = (n: string, v: string) => partes.push(Buffer.from(`--${f}\r\nContent-Disposition: form-data; name="${n}"\r\n\r\n${v}\r\n`))
  if (c.nome !== undefined) campo('nome', c.nome)
  if (c.validade !== undefined) campo('validade', c.validade)
  for (const [k, v] of Object.entries(c.extras ?? {})) campo(k, v)
  if (c.arquivo) {
    partes.push(
      Buffer.from(`--${f}\r\nContent-Disposition: form-data; name="arquivo"; filename="${c.nomeArquivo ?? 'cert.pdf'}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
      c.arquivo,
      Buffer.from('\r\n'),
    )
  }
  partes.push(Buffer.from(`--${f}--\r\n`))
  return { payload: Buffer.concat(partes), headers: { 'content-type': `multipart/form-data; boundary=${f}` } }
}

type App = ReturnType<typeof criar>['app']
const enviar = (app: App, c: Campos, token = 'decisorA', url = '/v1/certidoes') => {
  const m = multipart(c)
  return app.inject({ method: 'POST', url, payload: m.payload, headers: { ...auth(token), ...m.headers } })
}
const valido = (extra: Campos = {}): Campos => ({ nome: 'CND Federal', validade: somarDias(HOJE, 60), arquivo: PDF, ...extra })
const campos = (r: { json: () => { detalhes?: Array<{ campo: string }> } }) => (r.json().detalhes ?? []).map((d) => d.campo)

describe('POST /v1/certidoes: envio válido', () => {
  it('201 com a certidão, status calculado, Location e arquivo guardado com a chave certa', async () => {
    const { app, mapa, gravados } = criar()
    const r = await enviar(app, valido())
    expect(r.statusCode).toBe(201)
    const c = r.json()
    expect(Object.keys(c).sort()).toEqual(['diasRestantes', 'id', 'nome', 'status', 'validade'])
    expect(c).toMatchObject({ nome: 'CND Federal', validade: somarDias(HOJE, 60), diasRestantes: 60, status: 'em_dia' })
    expect(r.headers.location).toBe(`/v1/certidoes/${c.id}`)

    const reg = mapa.get(c.id)!
    expect(reg).toMatchObject({ empresaId: 'emp-a', anteriores: [] })
    expect(reg.arquivo).toMatchObject({ tipo: 'application/pdf', tamanho: PDF.length })
    expect(reg.arquivo.chave).toMatch(new RegExp(`^certidoes/emp-a/${c.id}/\\d+\\.pdf$`))
    expect(gravados.get(reg.arquivo.chave)).toEqual(PDF)
  })

  it('aparece na listagem com status calculado, do jeito que o front espera', async () => {
    const { app } = criar()
    await enviar(app, valido({ nome: 'FGTS', validade: somarDias(HOJE, 5) }))
    const lista = await app.inject({ method: 'GET', url: '/v1/certidoes', headers: auth('decisorA') })
    expect(lista.json().itens).toEqual([expect.objectContaining({ nome: 'FGTS', diasRestantes: 5, status: 'urgente' })])
  })

  it('a empresa vem só do token: o registro e a pasta do arquivo são da empresa do decisor', async () => {
    const { app, mapa } = criar()
    await enviar(app, valido(), 'decisorB')
    const [reg] = [...mapa.values()]
    expect(reg!.empresaId).toBe('emp-b')
    expect(reg!.arquivo.chave.startsWith('certidoes/emp-b/')).toBe(true)
  })

  it('PDF, JPG e PNG são aceitos e a extensão vem do conteúdo, não do nome que o cliente mandou', async () => {
    const { app, mapa } = criar()
    for (const [arquivo, ext] of [[PDF, 'pdf'], [JPG, 'jpg'], [PNG, 'png']] as const) {
      expect((await enviar(app, valido({ arquivo, nomeArquivo: 'qualquer.pdf' }))).statusCode).toBe(201)
      expect([...mapa.values()].at(-1)!.arquivo.chave.endsWith(`.${ext}`)).toBe(true)
    }
  })

  it('também responde sem o prefixo /v1, como as outras rotas', async () => {
    const { app } = criar()
    const r = await enviar(app, valido(), 'decisorA', '/certidoes')
    expect(r.statusCode).toBe(201)
    expect(r.headers.location).toBe(`/certidoes/${r.json().id}`)
  })

  it('o nome é aparado e duas certidões do mesmo tipo recebem ids e arquivos diferentes', async () => {
    const { app, mapa } = criar()
    const a = await enviar(app, valido({ nome: '  CND Federal  ' }))
    const b = await enviar(app, valido({ nome: 'CND Federal' }))
    expect(a.json().nome).toBe('CND Federal')
    expect(a.json().id).not.toBe(b.json().id)
    expect(new Set([...mapa.values()].map((c) => c.arquivo.chave)).size).toBe(2)
  })
})

describe('POST /v1/certidoes: validação (400 com o campo)', () => {
  it('sem validade → 400 no campo validade e nada é gravado', async () => {
    const { app, mapa, gravados } = criar()
    const r = await enviar(app, valido({ validade: undefined }))
    expect(r.statusCode).toBe(400)
    expect(r.json()).toMatchObject({ codigo: 'VALIDACAO' })
    expect(campos(r)).toEqual(['validade'])
    expect(mapa.size + gravados.size).toBe(0)
  })

  it('validade no passado, hoje ou em formato errado → 400 (só vale de amanhã em diante, no horário de Brasília)', async () => {
    const { app, mapa } = criar()
    for (const validade of [somarDias(HOJE, -1), HOJE, '2026-02-30', '15/10/2027', 'amanhã']) {
      const r = await enviar(app, valido({ validade }))
      expect(r.statusCode, validade).toBe(400)
      expect(campos(r), validade).toEqual(['validade'])
    }
    expect((await enviar(app, valido({ validade: somarDias(HOJE, 1) }))).statusCode).toBe(201)
    expect(mapa.size).toBe(1)
  })

  it('sem nome ou nome em branco → 400 no campo nome; nome com mais de 100 caracteres também', async () => {
    const { app, mapa } = criar()
    for (const nome of [undefined, '', '   ', 'x'.repeat(101)]) {
      const r = await enviar(app, valido({ nome }))
      expect(r.statusCode).toBe(400)
      expect(campos(r)).toEqual(['nome'])
    }
    expect((await enviar(app, valido({ nome: 'x'.repeat(100) }))).statusCode).toBe(201)
    expect(mapa.size).toBe(1)
  })

  it('sem arquivo ou arquivo vazio → 400 no campo arquivo', async () => {
    const { app } = criar()
    expect(campos(await enviar(app, valido({ arquivo: undefined })))).toEqual(['arquivo'])
    expect(campos(await enviar(app, valido({ arquivo: Buffer.alloc(0) })))).toEqual(['arquivo'])
  })

  it('5 MB exatos passam; 5 MB + 1 byte → 400 com mensagem de limite e nada é gravado', async () => {
    const { app, mapa, gravados } = criar()
    expect((await enviar(app, valido({ arquivo: com(PDF, MB5) }))).statusCode).toBe(201)
    const antes = { mapa: mapa.size, gravados: gravados.size }
    const r = await enviar(app, valido({ arquivo: com(PDF, MB5 + 1) }))
    expect(r.statusCode).toBe(400)
    expect(r.json().detalhes).toEqual([{ campo: 'arquivo', mensagem: 'O arquivo deve ter no máximo 5 MB.' }])
    expect({ mapa: mapa.size, gravados: gravados.size }).toEqual(antes)
  })

  it('extensão trocada: conteúdo que não é PDF, JPG nem PNG é recusado mesmo com nome .pdf', async () => {
    const { app, mapa } = criar()
    const exe = Buffer.from('MZ\x90\x00 isto é um executável')
    for (const arquivo of [exe, Buffer.from('texto puro'), Buffer.from('<html></html>')]) {
      const r = await enviar(app, valido({ arquivo, nomeArquivo: 'certidao.pdf' }))
      expect(r.statusCode).toBe(400)
      expect(r.json().detalhes).toEqual([{ campo: 'arquivo', mensagem: 'Formato inválido. Envie PDF, JPG ou PNG.' }])
    }
    expect(mapa.size).toBe(0)
  })

  it('vários erros juntos vêm todos no mesmo 400', async () => {
    const { app } = criar()
    const r = await enviar(app, { arquivo: Buffer.from('lixo') })
    expect(r.statusCode).toBe(400)
    expect(campos(r).sort()).toEqual(['arquivo', 'nome', 'validade'])
  })

  it('corpo que não é multipart → 400', async () => {
    const { app } = criar()
    const r = await app.inject({ method: 'POST', url: '/v1/certidoes', payload: { nome: 'x' }, headers: auth('decisorA') })
    expect(r.statusCode).toBe(400)
  })
})

describe('POST /v1/certidoes: acesso e isolamento', () => {
  it('sem token → 401; analista → 403 ACESSO_NEGADO; sem empresa → 403; nada é gravado', async () => {
    const { app, mapa, gravados } = criar()
    const m = multipart(valido())
    const semToken = await app.inject({ method: 'POST', url: '/v1/certidoes', payload: m.payload, headers: m.headers })
    expect(semToken.statusCode).toBe(401)
    const analista = await enviar(app, valido(), 'analistaA')
    expect(analista.statusCode).toBe(403)
    expect(analista.json().codigo).toBe('ACESSO_NEGADO')
    expect((await enviar(app, valido(), 'semEmpresa')).statusCode).toBe(403)
    expect(mapa.size + gravados.size).toBe(0)
  })

  it('empresaId ou orgId de outra empresa no formulário → 403 e nada é gravado; o da própria passa', async () => {
    const { app, mapa } = criar()
    for (const chave of ['empresaId', 'orgId']) {
      expect((await enviar(app, valido({ extras: { [chave]: 'emp-b' } }))).statusCode).toBe(403)
    }
    expect(mapa.size).toBe(0)
    expect((await enviar(app, valido({ extras: { empresaId: 'emp-a' } }))).statusCode).toBe(201)
  })

  it('isolamento: o decisor da empresa B não vê nem abre a certidão que a A enviou', async () => {
    const { app } = criar()
    const criada = (await enviar(app, valido())).json()
    const listaB = await app.inject({ method: 'GET', url: '/v1/certidoes', headers: auth('decisorB') })
    expect(listaB.json().itens).toEqual([])
    const detalheB = await app.inject({ method: 'GET', url: `/v1/certidoes/${criada.id}`, headers: auth('decisorB') })
    expect(detalheB.statusCode).toBe(403)
    expect(JSON.stringify(detalheB.json())).not.toContain('CND Federal')
    const renovarB = multipart({ validade: somarDias(HOJE, 400), arquivo: PDF })
    const r = await app.inject({ method: 'PUT', url: `/v1/certidoes/${criada.id}/renovacao`, payload: renovarB.payload, headers: { ...auth('decisorB'), ...renovarB.headers } })
    expect(r.statusCode).toBe(403)
  })

  it('a certidão enviada pode ser renovada depois pela própria empresa (anteriores guarda o arquivo antigo)', async () => {
    const { app, mapa } = criar()
    const criada = (await enviar(app, valido())).json()
    const m = multipart({ validade: somarDias(HOJE, 400), arquivo: PNG })
    const r = await app.inject({ method: 'PUT', url: `/v1/certidoes/${criada.id}/renovacao`, payload: m.payload, headers: { ...auth('decisorA'), ...m.headers } })
    expect(r.statusCode).toBe(200)
    const reg: CertidaoRegistro = mapa.get(criada.id)!
    expect(reg.anteriores).toHaveLength(1)
    expect(reg.anteriores[0]!.tipo).toBe('application/pdf')
  })
})

describe('POST /v1/certidoes: falha no armazenamento (Supabase fora do ar)', () => {
  const quebrado: ArmazenamentoArquivos = {
    async salvar() {
      throw new Error('connect ECONNREFUSED https://projeto.supabase.co/storage/v1/object/certidoes/certidoes/emp-a/x chave-secreta-123')
    },
  }

  it('502 ERRO_INTERNO, nenhum documento novo no Firestore e nada de detalhe interno na resposta', async () => {
    const { app, mapa } = criar({ arquivos: quebrado })
    const r = await enviar(app, valido())
    expect(r.statusCode).toBe(502)
    expect(r.json()).toMatchObject({ codigo: 'ERRO_INTERNO', mensagem: 'Não foi possível guardar o arquivo. Tente novamente em instantes.' })
    expect(r.payload).not.toMatch(/supabase|ECONNREFUSED|chave-secreta|certidoes\/emp-a/i)
    expect(mapa.size).toBe(0)
  })

  it('o log da falha não traz a mensagem do erro, a chave do arquivo nem o nome da certidão', async () => {
    const linhas: string[] = []
    const { app } = criar({ arquivos: quebrado, linhas })
    await enviar(app, valido({ nome: 'CND Confidencial', nomeArquivo: 'cnpj-12345678000190.pdf' }))
    await app.close()
    const log = linhas.join('')
    expect(log).toContain('upload de certidao falhou')
    expect(log).not.toMatch(/supabase|ECONNREFUSED|chave-secreta|certidoes\/emp-a|CND Confidencial|cnpj-12345678000190/i)
  })
})

describe('POST /v1/certidoes: logs de um envio que deu certo', () => {
  it('sem nome de arquivo, nome da certidão, empresa nem chave de armazenamento', async () => {
    const linhas: string[] = []
    const { app } = criar({ linhas })
    expect((await enviar(app, valido({ nome: 'CND Confidencial', nomeArquivo: 'cnpj-12345678000190.pdf' }))).statusCode).toBe(201)
    await app.close()
    const log = linhas.join('')
    expect(log).toContain('/v1/certidoes')
    expect(log).not.toMatch(/CND Confidencial|cnpj-12345678000190|emp-a|certidoes\/emp/i)
  })
})
