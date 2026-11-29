import { getFirestore, type DocumentReference, type WriteBatch } from 'firebase-admin/firestore'
import type { Edital, RegistroScore } from '../dominio/edital.js'
import type { PerfilDados } from '../perfil/schema.js'
import { chaveDoScore, type EmpresaComPerfil, type IngestaoRepo } from '../ingestao/servico.js'
import { iniciarFirebase } from './firebase.js'

/** O Firestore aceita até 500 operações por lote. */
const LOTE = 400

type Operacao = (lote: WriteBatch) => void

/**
 * Editais são globais (`editais/{id}`); scores são `scores/{empresaId}_{editalId}` (mesmo formato do seed).
 * As empresas e seus perfis vêm de `empresas/{id}.perfil`.
 * Cada documento lido ou escrito conta na cota diária: a ingestão lê o que já existe para só escrever o que mudou.
 */
export function ingestaoRepoFirestore(): IngestaoRepo {
  iniciarFirebase()
  const db = getFirestore()

  async function emLotes<T>(itens: T[], operacao: (item: T) => Operacao) {
    for (let i = 0; i < itens.length; i += LOTE) {
      const lote = db.batch()
      for (const item of itens.slice(i, i + LOTE)) operacao(item)(lote)
      await lote.commit()
    }
  }
  const ref = (colecao: string, id: string): DocumentReference => db.collection(colecao).doc(id)

  /** Lê só os documentos pedidos (`getAll`, em lotes), sem varrer a coleção. */
  async function lerPorId(colecao: string, ids: string[]) {
    const docs: FirebaseFirestore.DocumentSnapshot[] = []
    for (let i = 0; i < ids.length; i += LOTE) {
      const refs = ids.slice(i, i + LOTE).map((id) => ref(colecao, id))
      docs.push(...(await db.getAll(...refs)))
    }
    return docs.filter((d) => d.exists)
  }

  return {
    async empresas(): Promise<EmpresaComPerfil[]> {
      const snap = await db.collection('empresas').get()
      return snap.docs.flatMap((d) => {
        const perfil = d.data().perfil as PerfilDados | undefined
        return perfil ? [{ id: d.id, perfil }] : []
      })
    },
    async editaisExistentes(ids) {
      const docs = await lerPorId('editais', ids)
      return new Map(docs.map((d) => [d.id, { ...(d.data() as Omit<Edital, 'id'>), id: d.id }]))
    },
    async scoresExistentes(pares) {
      const docs = await lerPorId('scores', pares.map((p) => chaveDoScore(p.empresaId, p.editalId)))
      return new Map(docs.map((d) => [d.id, d.data() as RegistroScore]))
    },
    async gravarEditais(editais) {
      await emLotes(editais, ({ id, ...resto }: Edital) => (lote) => lote.set(ref('editais', id), resto))
    },
    async gravarScores(scores) {
      await emLotes(scores, (s) => (lote) => lote.set(ref('scores', chaveDoScore(s.empresaId, s.editalId)), s))
    },
    async removerScores(pares) {
      await emLotes(pares, (p) => (lote) => lote.delete(ref('scores', chaveDoScore(p.empresaId, p.editalId))))
    },
  }
}
