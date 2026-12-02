import type { Auth } from 'firebase-admin/auth'
import type { Firestore } from 'firebase-admin/firestore'

/** Coleções que não dá para reconstruir. Editais vêm do PNCP e scores são recalculados. */
export const COLECOES = ['empresas', 'certidoes', 'acompanhamentos'] as const
export type ColecaoBackup = (typeof COLECOES)[number]

export interface DocumentoBackup {
  id: string
  dados: Record<string, unknown>
}

/** Usuário do Firebase Auth. A senha não entra: o Google não entrega a chave do hash. */
export interface UsuarioBackup {
  uid: string
  email: string | null
  emailVerified: boolean
  disabled: boolean
  customClaims: Record<string, unknown>
}

export interface Backup {
  versao: 1
  empresas: DocumentoBackup[]
  certidoes: DocumentoBackup[]
  acompanhamentos: DocumentoBackup[]
  usuarios: UsuarioBackup[]
  /** Documentos lidos. Consulta vazia conta 1, que é o mínimo cobrado pelo Firestore. */
  leiturasFirestore: number
}

export function resumoBackup(backup: Backup): string {
  return [
    `leiturasFirestore=${backup.leiturasFirestore}`,
    `usuarios=${backup.usuarios.length}`,
    `empresas=${backup.empresas.length}`,
    `certidoes=${backup.certidoes.length}`,
    `acompanhamentos=${backup.acompanhamentos.length}`,
  ].join(' ')
}

/** A restauração grava. Sem os dois emuladores, o comando para antes de abrir o projeto real. */
export function exigirEmulador(env: NodeJS.ProcessEnv = process.env): void {
  if (!env.FIRESTORE_EMULATOR_HOST || !env.FIREBASE_AUTH_EMULATOR_HOST) {
    throw new Error('A restauração só roda com FIRESTORE_EMULATOR_HOST e FIREBASE_AUTH_EMULATOR_HOST.')
  }
}

function dadosJson(valor: unknown): unknown {
  if (valor === null || typeof valor === 'string' || typeof valor === 'number' || typeof valor === 'boolean') return valor
  if (Array.isArray(valor)) return valor.map(dadosJson)
  if (typeof valor === 'object') {
    const candidato = valor as { toDate?: () => Date; seconds?: number }
    if (typeof candidato.toDate === 'function' && typeof candidato.seconds === 'number') return candidato.toDate().toISOString()
    const saida: Record<string, unknown> = {}
    for (const [chave, item] of Object.entries(valor as Record<string, unknown>)) saida[chave] = dadosJson(item)
    return saida
  }
  return null
}

function porId<T extends { id: string }>(itens: T[]): T[] {
  return [...itens].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

async function lerColecao(db: Firestore, nome: ColecaoBackup): Promise<{ docs: DocumentoBackup[]; leituras: number }> {
  const snap = await db.collection(nome).get()
  const docs = snap.docs.map((doc) => ({ id: doc.id, dados: dadosJson(doc.data()) as Record<string, unknown> }))
  return { docs: porId(docs), leituras: Math.max(snap.size, 1) }
}

export async function exportarBackup(db: Firestore, auth: Auth): Promise<Backup> {
  const [empresas, certidoes, acompanhamentos] = await Promise.all(COLECOES.map((nome) => lerColecao(db, nome)))
  const usuarios: UsuarioBackup[] = []
  let pagina: string | undefined
  do {
    const resposta = await auth.listUsers(1000, pagina)
    for (const usuario of resposta.users) {
      usuarios.push({
        uid: usuario.uid,
        email: usuario.email ?? null,
        emailVerified: usuario.emailVerified,
        disabled: usuario.disabled,
        customClaims: { ...(usuario.customClaims ?? {}) },
      })
    }
    pagina = resposta.pageToken
  } while (pagina)
  usuarios.sort((a, b) => (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0))
  return {
    versao: 1,
    empresas: empresas!.docs,
    certidoes: certidoes!.docs,
    acompanhamentos: acompanhamentos!.docs,
    usuarios,
    leiturasFirestore: empresas!.leituras + certidoes!.leituras + acompanhamentos!.leituras,
  }
}

async function gravarColecao(db: Firestore, nome: ColecaoBackup, docs: DocumentoBackup[]): Promise<void> {
  for (let i = 0; i < docs.length; i += 400) {
    const lote = db.batch()
    for (const doc of docs.slice(i, i + 400)) lote.set(db.collection(nome).doc(doc.id), doc.dados)
    await lote.commit()
  }
}

export async function importarBackup(db: Firestore, auth: Auth, backup: Backup): Promise<void> {
  if (backup.versao !== 1) throw new Error('Arquivo de backup não reconhecido.')
  await gravarColecao(db, 'empresas', backup.empresas)
  await gravarColecao(db, 'certidoes', backup.certidoes)
  await gravarColecao(db, 'acompanhamentos', backup.acompanhamentos)
  for (const usuario of backup.usuarios) {
    await auth.deleteUser(usuario.uid).catch(() => {})
    const resultado = await auth.importUsers([
      {
        uid: usuario.uid,
        email: usuario.email ?? undefined,
        emailVerified: usuario.emailVerified,
        disabled: usuario.disabled,
        customClaims: usuario.customClaims,
      },
    ])
    if (resultado.errors.length > 0) throw new Error(`Falha ao restaurar usuários (${resultado.errors.length}).`)
  }
}
