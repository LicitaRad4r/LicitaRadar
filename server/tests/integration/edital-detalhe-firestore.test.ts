import { getFirestore } from 'firebase-admin/firestore'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Edital } from '../../src/dominio/edital.js'
import { detalheEditalFirestore } from '../../src/infra/firestore-edital.js'
import { iniciarFirebase } from '../../src/infra/firebase.js'

// Requer o emulador do Firestore (FIRESTORE_EMULATOR_HOST, ou 127.0.0.1:8080) e execução a partir de `server/`:
//   firebase emulators:exec --only firestore "npm run test:int"
// ou, com o Compose no ar: docker compose exec api npx vitest run tests/integration/edital-detalhe-firestore.test.ts
process.env.FIRESTORE_EMULATOR_HOST ??= '127.0.0.1:8080'
process.env.GCLOUD_PROJECT ??= 'demo-licitaradar'

const rodada = Date.now().toString(36)
const ID = `00394460000141-1-000123-${rodada}`
const EMP = `emp-det-${rodada}`
const edital: Omit<Edital, 'id'> = {
  objeto: 'Aquisição de notebooks',
  descricao: 'Notebooks.',
  orgao: 'Órgão',
  uf: 'DF',
  municipio: null,
  modalidade: 'pregao_eletronico',
  segmento: null,
  valorEstimado: 1000,
  dataPublicacao: '2026-11-20T08:00:00-03:00',
  dataLimite: '2026-12-10T15:00:00-03:00',
}

let repo: ReturnType<typeof detalheEditalFirestore>
const apagar = () =>
  Promise.all([getFirestore().collection('editais').doc(ID).delete(), getFirestore().collection('scores').doc(`${EMP}_${ID}`).delete()])

beforeAll(async () => {
  iniciarFirebase()
  repo = detalheEditalFirestore()
  await getFirestore().collection('editais').doc(ID).set(edital)
  await getFirestore().collection('scores').doc(`${EMP}_${ID}`).set({ empresaId: EMP, editalId: ID, nota: 77, faixa: 'alta' })
})
afterAll(apagar)

describe('detalheEditalFirestore', () => {
  it('edital devolve os dados com o id do documento; id que não existe devolve null', async () => {
    expect(await repo.edital(ID)).toEqual({ ...edital, id: ID })
    expect(await repo.edital(`nao-existe-${rodada}`)).toBeNull()
  })

  it('score lê só o documento empresaId_editalId da empresa; sem score devolve null', async () => {
    expect(await repo.score(EMP, ID)).toEqual({ empresaId: EMP, editalId: ID, nota: 77, faixa: 'alta' })
    expect(await repo.score(`outra-${rodada}`, ID)).toBeNull()
  })
})
