import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { listarBucket } from './manter-supabase-ativo.mjs'

const CHAVE = 'sb_secret_abc123'

describe('listarBucket', () => {
  it('lista o bucket com a chave nova só no header apikey', async () => {
    const chamadas = []
    const fetchFn = async (url, init) => {
      chamadas.push({ url, init })
      return new Response(JSON.stringify([]), { status: 200 })
    }
    const resultado = await listarBucket({
      url: 'https://abc.supabase.co/',
      chave: CHAVE,
      bucket: 'certidoes',
      fetchFn,
    })
    assert.equal(resultado.quantidade, 0)
    assert.equal(chamadas.length, 1)
    assert.equal(chamadas[0].url, 'https://abc.supabase.co/storage/v1/object/list/certidoes')
    assert.equal(chamadas[0].init.method, 'POST')
    assert.equal(chamadas[0].init.headers.apikey, CHAVE)
    assert.equal(chamadas[0].init.headers.authorization, undefined)
  })

  it('a chave antiga também vai em Authorization', async () => {
    const chamadas = []
    const fetchFn = async (url, init) => {
      chamadas.push({ url, init })
      return new Response(JSON.stringify([{ name: 'a.pdf' }]), { status: 200 })
    }
    const resultado = await listarBucket({
      url: 'https://abc.supabase.co',
      chave: 'eyJhbGciOi.service-role.assinatura',
      fetchFn,
    })
    assert.equal(resultado.quantidade, 1)
    assert.equal(chamadas[0].init.headers.authorization, 'Bearer eyJhbGciOi.service-role.assinatura')
  })

  it('não revela URL, chave nem corpo quando a resposta falha', async () => {
    const fetchFn = async () => new Response('segredo interno sb_secret_abc123', { status: 401 })
    await assert.rejects(
      () => listarBucket({ url: 'https://abc.supabase.co', chave: CHAVE, fetchFn }),
      (erro) => {
        assert.equal(erro.message, 'Falha ao listar o bucket (HTTP 401).')
        assert.doesNotMatch(erro.message, /supabase|sb_secret|segredo interno/)
        return true
      },
    )
  })

  it('não repassa o erro de rede, que traz a URL', async () => {
    const fetchFn = async () => {
      throw new TypeError('fetch failed: https://abc.supabase.co')
    }
    await assert.rejects(
      () => listarBucket({ url: 'https://abc.supabase.co', chave: CHAVE, fetchFn }),
      (erro) => {
        assert.equal(erro.message, 'Falha de rede ao listar o bucket.')
        assert.equal(erro.cause, undefined)
        return true
      },
    )
  })

  it('recusa ambiente sem URL ou sem chave', async () => {
    await assert.rejects(() => listarBucket({ url: '', chave: CHAVE }), /SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY ausente/)
    await assert.rejects(() => listarBucket({ url: 'https://abc.supabase.co', chave: '  ' }), /ausente/)
  })
})
