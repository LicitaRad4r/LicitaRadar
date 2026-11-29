import { getFirestore } from 'firebase-admin/firestore'
import type { Edital, RegistroScore } from '../dominio/edital.js'
import type { DetalheEditalRepo } from '../edital/repositorio.js'
import { iniciarFirebase } from './firebase.js'

/** Editais são globais (`editais/{id}`); o score é `scores/{empresaId}_{editalId}`. Duas leituras por detalhe, no máximo. */
export function detalheEditalFirestore(): DetalheEditalRepo {
  iniciarFirebase()
  const db = getFirestore()
  return {
    async edital(id) {
      const d = await db.collection('editais').doc(id).get()
      return d.exists ? ({ ...(d.data() as Omit<Edital, 'id'>), id: d.id } as Edital) : null
    },
    async score(empresaId, editalId) {
      const d = await db.collection('scores').doc(`${empresaId}_${editalId}`).get()
      return d.exists ? (d.data() as RegistroScore) : null
    },
  }
}
