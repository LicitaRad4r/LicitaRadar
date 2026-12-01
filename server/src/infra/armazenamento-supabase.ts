import type { ArmazenamentoArquivos } from '../certidoes/repositorio.js'

/** Falha ao guardar o arquivo. A mensagem é fixa de propósito: nada de URL, chave nem corpo da resposta no log. */
export class FalhaNoArmazenamento extends Error {
  constructor(readonly status?: number) {
    super('Falha ao gravar o arquivo no armazenamento.')
  }
}

/**
 * Chave de serviço lida do ambiente. O nome usado no Render é `SUPABASE_SERVICE_ROLE_KEY`.
 * `SUPABASE_SERVICE_KEY` continua aceito para não quebrar um ambiente já configurado.
 */
export function chaveServicoSupabase(env: Record<string, string | undefined>): string | undefined {
  const valor = (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_KEY || '').trim()
  return valor || undefined
}

export interface OpcoesSupabase {
  /** `SUPABASE_URL`, ex.: `https://abc.supabase.co`. */
  url: string
  /** Chave de serviço (`SUPABASE_SERVICE_ROLE_KEY`), só no servidor. Nunca vai para o log nem para o front. */
  chaveServico: string
  /** Bucket privado (`SUPABASE_BUCKET`). */
  bucket?: string
  /** Só para testes. */
  fetchFn?: typeof fetch
  timeoutMs?: number
}

/** Chaves que o servidor monta (`certidoes/{empresaId}/{id}/{timestamp}.{ext}`). Qualquer outra coisa é recusada. */
const CHAVE_VALIDA = /^[A-Za-z0-9][A-Za-z0-9_.-]*(\/[A-Za-z0-9][A-Za-z0-9_.-]*)*$/

/**
 * Guarda os arquivos em um bucket **privado** do Supabase Storage, pela API REST (sem dependência nova):
 * `POST {url}/storage/v1/object/{bucket}/{chave}` com a chave de serviço. Não sobrescreve (`x-upsert: false`).
 * O navegador nunca recebe a chave nem fala com o bucket; para abrir um arquivo depois, o servidor gera
 * uma URL assinada de curta duração.
 */
export function armazenamentoSupabase(o: OpcoesSupabase): ArmazenamentoArquivos {
  const base = o.url.trim().replace(/\/+$/, '')
  const bucket = o.bucket ?? 'certidoes'
  const executar = o.fetchFn ?? fetch
  return {
    async salvar(chave, conteudo, tipo) {
      if (!CHAVE_VALIDA.test(chave) || chave.split('/').includes('..')) throw new FalhaNoArmazenamento()
      const caminho = chave.split('/').map(encodeURIComponent).join('/')
      // Chave nova (`sb_secret_...`) não é JWT e vai só em `apikey`; a antiga (`eyJ...`) também em `Authorization`.
      const cabecalhos: Record<string, string> = {
        apikey: o.chaveServico,
        'Content-Type': tipo,
        'x-upsert': 'false',
        'Cache-Control': 'private, max-age=0',
      }
      if (o.chaveServico.startsWith('eyJ')) cabecalhos.authorization = `Bearer ${o.chaveServico}`
      let resposta: Response
      try {
        resposta = await executar(`${base}/storage/v1/object/${encodeURIComponent(bucket)}/${caminho}`, {
          method: 'POST',
          headers: cabecalhos,
          body: new Uint8Array(conteudo),
          signal: AbortSignal.timeout(o.timeoutMs ?? 20_000),
        })
      } catch {
        // Rede fora, DNS, timeout: o erro original traz a URL, então não é repassado.
        throw new FalhaNoArmazenamento()
      }
      if (!resposta.ok) {
        await resposta.body?.cancel().catch(() => {}) // o corpo do erro não é lido nem logado
        throw new FalhaNoArmazenamento(resposta.status)
      }
    },
  }
}
