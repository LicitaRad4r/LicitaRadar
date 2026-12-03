import { getFirestore } from 'firebase-admin/firestore'
import type { Edital, RegistroScore } from '../dominio/edital.js'
import type { FeedRepo } from '../feed/repositorio.js'
import { iniciarFirebase } from './firebase.js'

/** O `getAll` aceita muitas referências, mas lemos em blocos para não montar uma chamada enorme. */
const BLOCO = 400

/**
 * Editais são globais (`editais`); scores são por empresa (`scores`, campo `empresaId`).
 * A consulta dos melhores scores usa o índice composto de `firestore.indexes.json` (empresaId, nota desc, editalId):
 * em produção, publique-o antes (`firebase deploy --only firestore:indexes`), senão a consulta falha.
 */
export function feedRepoFirestore(): FeedRepo {
  iniciarFirebase()
  const db = getFirestore()
  return {
    async melhoresScores(empresaId, limite) {
      const snap = await db
        .collection('scores')
        .where('empresaId', '==', empresaId)
        .orderBy('nota', 'desc')
        .orderBy('editalId', 'asc')
        .limit(limite)
        .get()
      return snap.docs.map((d) => d.data() as RegistroScore)
    },
    async editaisPorId(ids) {
      const editais: Edital[] = []
      for (let i = 0; i < ids.length; i += BLOCO) {
        const refs = ids.slice(i, i + BLOCO).map((id) => db.collection('editais').doc(id))
        for (const d of await db.getAll(...refs)) if (d.exists) editais.push({ ...(d.data() as Omit<Edital, 'id'>), id: d.id })
      }
      return editais
    },
    async contarEditaisAbertos(agora) {
      // `dataLimite` é gravada em UTC (ISO com Z), então a comparação de texto segue a ordem do tempo.
      const r = await db.collection('editais').where('dataLimite', '>=', agora.toISOString()).count().get()
      return r.data().count
    },
  }
}
