import { describe, expect, it } from 'vitest'
import { armazenamentoSupabase, chaveServicoSupabase, FalhaNoArmazenamento } from '../../src/infra/armazenamento-supabase.js'

const CHAVE_JWT = 'eyJhbGciOi.service-role.assinatura'
const CHAVE_NOVA = 'sb_secret_abc123'
const PDF = Buffer.from('%PDF-1.4\nconteudo')

interface Chamada {
  url: string
  init: RequestInit
}
function falso(resposta: () => Response | Promise<Response>) {
  const chamadas: Chamada[] = []
  const fetchFn = (async (url: string, init: RequestInit) => {
    chamadas.push({ url, init })
    return resposta()
  }) as unknown as typeof fetch
  return { chamadas, fetchFn }
}

describe('chaveServicoSupabase', () => {
  it('prefere o nome do Render e ainda aceita o nome antigo', () => {
    expect(chaveServicoSupabase({ SUPABASE_SERVICE_ROLE_KEY: ' sb_secret_abc123 ' })).toBe('sb_secret_abc123')
    expect(chaveServicoSupabase({ SUPABASE_SERVICE_KEY: 'eyJhbGciOi.service-role.assinatura' })).toBe(CHAVE_JWT)
    expect(chaveServicoSupabase({ SUPABASE_SERVICE_ROLE_KEY: 'nova', SUPABASE_SERVICE_KEY: 'antiga' })).toBe('nova')
    expect(chaveServicoSupabase({})).toBeUndefined()
    expect(chaveServicoSupabase({ SUPABASE_SERVICE_ROLE_KEY: '  ' })).toBeUndefined()
  })
})

describe('armazenamentoSupabase', () => {
  it('envia o arquivo por POST ao bucket privado, sem sobrescrever, com a chave de serviço', async () => {
    const { chamadas, fetchFn } = falso(() => new Response('{}', { status: 200 }))
    const arq = armazenamentoSupabase({ url: 'https://abc.supabase.co/', chaveServico: CHAVE_JWT, bucket: 'certidoes', fetchFn })
    await arq.salvar('certidoes/emp-a/id-1/1760000000000.pdf', PDF, 'application/pdf')
    expect(chamadas).toHaveLength(1)
    const { url, init } = chamadas[0]!
    expect(url).toBe('https://abc.supabase.co/storage/v1/object/certidoes/certidoes/emp-a/id-1/1760000000000.pdf')
    expect(init.method).toBe('POST')
    const h = init.headers as Record<string, string>
    expect(h).toMatchObject({ apikey: CHAVE_JWT, authorization: `Bearer ${CHAVE_JWT}`, 'Content-Type': 'application/pdf', 'x-upsert': 'false' })
    expect(Buffer.from(init.body as Uint8Array)).toEqual(PDF)
  })

  it('o bucket padrão é "certidoes"; a chave nova (sb_secret_) vai só em apikey, não como Bearer', async () => {
    const { chamadas, fetchFn } = falso(() => new Response('{}'))
    await armazenamentoSupabase({ url: 'https://abc.supabase.co', chaveServico: CHAVE_NOVA, fetchFn }).salvar('certidoes/a/b/1.png', PDF, 'image/png')
    expect(chamadas[0]!.url).toContain('/storage/v1/object/certidoes/certidoes/a/b/1.png')
    const h = chamadas[0]!.init.headers as Record<string, string>
    expect(h.apikey).toBe(CHAVE_NOVA)
    expect(h.authorization).toBeUndefined()
  })

  it('falha do Supabase (4xx e 5xx) vira FalhaNoArmazenamento com o status, sem URL, chave nem corpo na mensagem', async () => {
    for (const status of [400, 401, 403, 409, 500, 503]) {
      const { fetchFn } = falso(() => new Response(`{"erro":"detalhe interno ${CHAVE_JWT}"}`, { status }))
      const arq = armazenamentoSupabase({ url: 'https://abc.supabase.co', chaveServico: CHAVE_JWT, fetchFn })
      const e = await arq.salvar('certidoes/a/b/1.pdf', PDF, 'application/pdf').catch((x: unknown) => x)
      expect(e).toBeInstanceOf(FalhaNoArmazenamento)
      expect((e as FalhaNoArmazenamento).status).toBe(status)
      expect((e as Error).message).not.toMatch(/supabase|eyJ|detalhe interno/i)
    }
  })

  it('rede fora ou timeout também vira FalhaNoArmazenamento, sem repassar o erro original (traz a URL)', async () => {
    const fetchFn = (async () => {
      throw new TypeError('fetch failed: https://abc.supabase.co ECONNREFUSED')
    }) as unknown as typeof fetch
    const arq = armazenamentoSupabase({ url: 'https://abc.supabase.co', chaveServico: CHAVE_JWT, fetchFn })
    const e = await arq.salvar('certidoes/a/b/1.pdf', PDF, 'application/pdf').catch((x: unknown) => x)
    expect(e).toBeInstanceOf(FalhaNoArmazenamento)
    expect((e as Error).message).not.toMatch(/supabase|ECONNREFUSED/i)
    expect((e as Error).cause).toBeUndefined()
  })

  it('usa um limite de tempo na chamada', async () => {
    const { chamadas, fetchFn } = falso(() => new Response('{}'))
    await armazenamentoSupabase({ url: 'https://abc.supabase.co', chaveServico: CHAVE_JWT, fetchFn }).salvar('certidoes/a/b/1.pdf', PDF, 'application/pdf')
    expect(chamadas[0]!.init.signal).toBeInstanceOf(AbortSignal)
  })

  it('recusa chave que escapa da pasta ou tem caracteres estranhos, sem chamar a rede', async () => {
    const { chamadas, fetchFn } = falso(() => new Response('{}'))
    const arq = armazenamentoSupabase({ url: 'https://abc.supabase.co', chaveServico: CHAVE_JWT, fetchFn })
    for (const chave of ['../x.pdf', 'certidoes/../x.pdf', '/abs.pdf', 'a//b.pdf', 'a b.pdf', 'a?x=1.pdf', '']) {
      await expect(arq.salvar(chave, PDF, 'application/pdf'), chave).rejects.toBeInstanceOf(FalhaNoArmazenamento)
    }
    expect(chamadas).toHaveLength(0)
  })
})
