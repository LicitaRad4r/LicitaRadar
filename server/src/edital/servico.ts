import type { Edital, Faixa, RegistroScore } from '../dominio/edital.js'
import { idDoEdital } from '../ingestao/pncp.js'
import { naoEncontrado } from '../erros.js'
import type { DetalheEditalRepo } from './repositorio.js'

/** Resposta do detalhe (contrato `EditalDetalhe`: o item do feed mais `descricao` e `linkPncp`). */
export interface RespostaEdital {
  id: string
  titulo: string
  orgao: string
  uf: string
  municipio: string | null
  modalidade: string
  prazo: string
  dataPublicacao: string
  valorEstimado: number | null
  score: number
  faixa: Faixa
  descricao: string
  linkPncp?: string
}

/**
 * Id que a ingestão grava. O número de controle do PNCP tem `/` (`00394460000141-1-000123/2026`) e o documento
 * troca por `-`; o front pode mandar qualquer das duas formas (codificada na URL), as duas chegam no mesmo documento.
 */
export function idDoDocumento(idRecebido: string): string | null {
  const id = idDoEdital(idRecebido)
  // Vazio, só hífens (sobrou só pontuação) ou o formato reservado `__x__` do Firestore nunca é um edital.
  if (id.replace(/-/g, '') === '' || id.length > 200 || /^__.*__$/.test(id)) return null
  return id
}

/** Link do edital no portal do PNCP, montado do número de controle (`cnpj-1-sequencial-ano`). Sem o formato, sem link. */
export function linkDoPncp(id: string): string | undefined {
  const m = /^(\d{14})-\d+-(\d+)-(\d{4})$/.exec(id)
  return m ? `https://pncp.gov.br/app/editais/${m[1]}/${m[3]}/${Number(m[2])}` : undefined
}

export function montarDetalhe(e: Edital, s: RegistroScore): RespostaEdital {
  const link = linkDoPncp(e.id)
  return {
    id: e.id,
    titulo: e.objeto,
    orgao: e.orgao,
    uf: e.uf,
    municipio: e.municipio,
    modalidade: e.modalidade,
    prazo: e.dataLimite,
    dataPublicacao: e.dataPublicacao,
    valorEstimado: e.valorEstimado,
    score: s.nota,
    faixa: s.faixa,
    descricao: e.descricao,
    ...(link ? { linkPncp: link } : {}),
  }
}

/**
 * Edital inexistente é 404. Sem score da própria empresa também é 404: o contrato (`FeedItem`) exige `score` e `faixa`,
 * e o front não sabe mostrar um detalhe sem nota. Se a PO decidir mostrar o edital sem nota, é aqui, no contrato e na tela.
 * O score de outra empresa nunca aparece: só vale o documento `empresaId_editalId` da própria.
 */
export async function obterDetalhe(repo: DetalheEditalRepo, empresaId: string, idRecebido: string): Promise<RespostaEdital> {
  const id = idDoDocumento(idRecebido)
  if (!id) throw naoEncontrado('Edital não encontrado.')
  const [edital, score] = await Promise.all([repo.edital(id), repo.score(empresaId, id)])
  if (!edital || !score || score.empresaId !== empresaId || score.editalId !== id) throw naoEncontrado('Edital não encontrado.')
  return montarDetalhe(edital, score)
}
