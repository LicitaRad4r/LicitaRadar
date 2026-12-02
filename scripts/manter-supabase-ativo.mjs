import { pathToFileURL } from 'node:url'

/**
 * Lista o bucket para o projeto do Supabase não pausar por inatividade (ADR-0014: a cada 3 dias).
 * A mensagem de erro não inclui URL, chave nem corpo da resposta.
 */
export async function listarBucket({ url, chave, bucket = 'certidoes', fetchFn = fetch, timeoutMs = 20_000 }) {
  const base = (url ?? '').trim().replace(/\/+$/, '')
  const segredo = (chave ?? '').trim()
  if (!base || !segredo) {
    throw new Error('SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY ausente.')
  }
  const headers = { apikey: segredo, 'content-type': 'application/json' }
  if (segredo.startsWith('eyJ')) headers.authorization = `Bearer ${segredo}`
  let resposta
  try {
    resposta = await fetchFn(`${base}/storage/v1/object/list/${encodeURIComponent(bucket)}`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ prefix: '', limit: 1, offset: 0, sortBy: { column: 'name', order: 'asc' } }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch {
    throw new Error('Falha de rede ao listar o bucket.')
  }
  if (!resposta.ok) {
    await resposta.body?.cancel?.().catch(() => {})
    throw new Error(`Falha ao listar o bucket (HTTP ${resposta.status}).`)
  }
  const lista = await resposta.json().catch(() => null)
  return { quantidade: Array.isArray(lista) ? lista.length : 0 }
}

const ehCli = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (ehCli) {
  listarBucket({
    url: process.env.SUPABASE_URL,
    chave: process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY,
    bucket: process.env.SUPABASE_BUCKET || 'certidoes',
  }).then(
    ({ quantidade }) => {
      console.log(`Bucket listado. Itens nesta página: ${quantidade}.`)
    },
    (erro) => {
      console.error(erro instanceof Error ? erro.message : 'Falha ao listar o bucket.')
      process.exit(1)
    },
  )
}
