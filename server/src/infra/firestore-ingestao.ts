import { getFirestore, type DocumentReference, type WriteBatch } from 'firebase-admin/firestore'
import type { Edital, RegistroScore } from '../dominio/edital.js'
import type { PerfilDados } from '../perfil/schema.js'
import { chaveDoScore, type EmpresaComPerfil, type IngestaoRepo } from '../ingestao/servico.js'
import { lerEstadoSeguro } from '../ingestao/estado.js'
import type { RecalculoRepo } from '../perfil/recalculo.js'
import { iniciarFirebase } from './firebase.js'

/** O Firestore aceita até 500 operações por lote. */
const LOTE = 400

type Operacao = (lote: WriteBatch) => void

function emLotesDb<T>(db: ReturnType<typeof getFirestore>, itens: T[], operacao: (item: T) => Operacao) {
  const lotes: Promise<void>[] = []
  for (let i = 0; i < itens.length; i += LOTE) {
    const lote = db.batch()
    for (const item of itens.slice(i, i + LOTE)) operacao(item)(lote)
    lotes.push(lote.commit().then(() => {}))
  }
  return Promise.all(lotes)
}

const ref = (db: ReturnType<typeof getFirestore>, colecao: string, id: string): DocumentReference =>
  db.collection(colecao).doc(id)

/**
 * Editais são globais (`editais/{id}`); scores são `scores/{empresaId}_{editalId}` (mesmo formato do seed).
 * As empresas e seus perfis vêm de `empresas/{id}.perfil`.
 * Cada documento lido ou escrito conta na cota diária: a ingestão lê o que já existe para só escrever o que mudou.
 */
export function ingestaoRepoFirestore(): IngestaoRepo {
  iniciarFirebase()
  const db = getFirestore()

  /** Lê só os documentos pedidos (`getAll`, em lotes), sem varrer a coleção. */
  async function lerPorId(colecao: string, ids: string[]) {
    const docs: FirebaseFirestore.DocumentSnapshot[] = []
    for (let i = 0; i < ids.length; i += LOTE) {
      const refs = ids.slice(i, i + LOTE).map((id) => ref(db, colecao, id))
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
    async lerEstado() {
      const doc = await ref(db, 'ingestao', 'estado').get()
      return doc.exists ? lerEstadoSeguro(doc.data()) : null
    },
    async gravarEstado(estado) {
      await ref(db, 'ingestao', 'estado').set(estado)
    },
    async gravarEditais(editais) {
      await emLotesDb(db, editais, ({ id, ...resto }: Edital) => (lote) => lote.set(ref(db, 'editais', id), resto))
    },
    async gravarScores(scores) {
      await emLotesDb(db, scores, (s) => (lote) => lote.set(ref(db, 'scores', chaveDoScore(s.empresaId, s.editalId)), s))
    },
    async removerScores(pares) {
      await emLotesDb(db, pares, (p) => (lote) => lote.delete(ref(db, 'scores', chaveDoScore(p.empresaId, p.editalId))))
    },
  }
}

/**
 * Repositório para recálculo de scores após salvar o perfil (US08).
 * Consulta apenas editais com prazo aberto (dataLimite >= agora).
 */
export function recalculoRepoFirestore(): RecalculoRepo {
  iniciarFirebase()
  const db = getFirestore()

  return {
    async editaisAbertos(agora: Date) {
      const snap = await db
        .collection('editais')
        .where('dataLimite', '>=', agora.toISOString())
        .get()
      return snap.docs.map((d) => ({ ...(d.data() as Omit<Edital, 'id'>), id: d.id }))
    },
    async gravarScores(scores) {
      await emLotesDb(db, scores, (s) => (lote) => lote.set(ref(db, 'scores', `${s.empresaId}_${s.editalId}`), s))
    },
    async removerScores(pares) {
      await emLotesDb(db, pares, (p) => (lote) => lote.delete(ref(db, 'scores', `${p.empresaId}_${p.editalId}`)))
    },
  }
}
