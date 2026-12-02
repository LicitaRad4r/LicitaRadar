import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { afterAll, describe, expect, it } from 'vitest'
import { exportarBackup, importarBackup } from '../../src/backup/backup.js'
import { iniciarFirebase } from '../../src/infra/firebase.js'

// Os dois emuladores precisam estar no ar. O CI sobe os dois (`--only firestore,auth`).
// O projeto é o do emulador. Os ids abaixo são só deste teste, e a importação não regrava o resto.
const comEmulador = Boolean(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST)

const EMP = 'emp-backup-ensaio'
const CERT = 'cert-backup-ensaio'
const AC = 'ac-backup-ensaio'
const UID = 'u-backup-ensaio'

describe.skipIf(!comEmulador)('backup no emulador', () => {
  afterAll(async () => {
    if (!comEmulador) return
    process.env.GCLOUD_PROJECT ??= 'demo-licitaradar'
    iniciarFirebase()
    const db = getFirestore()
    await db.collection('empresas').doc(EMP).delete()
    await db.collection('certidoes').doc(CERT).delete()
    await db.collection('acompanhamentos').doc(AC).delete()
    await getAuth().deleteUser(UID).catch(() => {})
  })

  it('apaga os documentos e o usuário e a importação devolve os mesmos dados', async () => {
    process.env.GCLOUD_PROJECT ??= 'demo-licitaradar'
    iniciarFirebase()
    const db = getFirestore()
    const auth = getAuth()
    await db.collection('empresas').doc(EMP).set({ nome: 'Ensaio', perfil: { ufs: ['MG'] } })
    await db.collection('certidoes').doc(CERT).set({ empresaId: EMP, nome: 'CND' })
    await db.collection('acompanhamentos').doc(AC).set({ empresaId: EMP, etapa: 'interessado' })
    await auth.deleteUser(UID).catch(() => {})
    await auth.importUsers([{ uid: UID, email: 'ensaio@licitaradar.local', emailVerified: true, customClaims: { empresaId: EMP, role: 'decisor' } }])

    const original = await exportarBackup(db, auth)
    const soEnsaio = {
      ...original,
      empresas: original.empresas.filter((d) => d.id === EMP),
      certidoes: original.certidoes.filter((d) => d.id === CERT),
      acompanhamentos: original.acompanhamentos.filter((d) => d.id === AC),
      usuarios: original.usuarios.filter((u) => u.uid === UID),
    }

    await db.collection('empresas').doc(EMP).set({ nome: 'alterado' })
    await db.collection('certidoes').doc(CERT).delete()
    await db.collection('acompanhamentos').doc(AC).delete()
    await auth.deleteUser(UID)

    await importarBackup(db, auth, soEnsaio)

    const empresa = await db.collection('empresas').doc(EMP).get()
    const certidao = await db.collection('certidoes').doc(CERT).get()
    const acompanhamento = await db.collection('acompanhamentos').doc(AC).get()
    const usuario = await auth.getUser(UID)
    expect(empresa.data()).toEqual({ nome: 'Ensaio', perfil: { ufs: ['MG'] } })
    expect(certidao.data()).toEqual({ empresaId: EMP, nome: 'CND' })
    expect(acompanhamento.data()).toEqual({ empresaId: EMP, etapa: 'interessado' })
    expect(usuario.email).toBe('ensaio@licitaradar.local')
    expect(usuario.customClaims).toEqual({ empresaId: EMP, role: 'decisor' })
  })
})
