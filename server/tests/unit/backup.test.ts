import type { Auth } from 'firebase-admin/auth'
import type { Firestore } from 'firebase-admin/firestore'
import { describe, expect, it } from 'vitest'
import { exigirEmulador, exportarBackup, importarBackup, resumoBackup, type Backup, type DocumentoBackup, type UsuarioBackup } from '../../src/backup/backup.js'

interface Banco {
  [colecao: string]: Record<string, Record<string, unknown>>
}

function emMemoria(inicial: Banco = {}) {
  const dados: Banco = Object.fromEntries(Object.entries(inicial).map(([nome, docs]) => [nome, { ...docs }]))
  const db = {
    collection(nome: string) {
      if (nome === 'editais' || nome === 'scores') throw new Error(`coleção fora do backup: ${nome}`)
      dados[nome] ??= {}
      const col = dados[nome]!
      return {
        async get() {
          const docs = Object.entries(col).map(([id, valor]) => ({ id, data: () => valor }))
          return { size: docs.length, docs }
        },
        doc(id: string) {
          return { id, colecao: nome }
        },
      }
    },
    batch() {
      const ops: { nome: string; id: string; dados: Record<string, unknown> }[] = []
      return {
        set(ref: { id: string; colecao: string }, valor: Record<string, unknown>) {
          ops.push({ nome: ref.colecao, id: ref.id, dados: valor })
        },
        async commit() {
          for (const op of ops) dados[op.nome]![op.id] = op.dados
        },
      }
    },
  }
  return { dados, db: db as unknown as Firestore }
}

function authMemoria(iniciais: UsuarioBackup[] = []) {
  const usuarios = new Map(iniciais.map((u) => [u.uid, u]))
  const auth = {
    async listUsers(max: number, token?: string) {
      const todos = [...usuarios.values()]
      const inicio = token ? Number(token) : 0
      const fatia = todos.slice(inicio, inicio + max)
      const proximo = inicio + max < todos.length ? String(inicio + max) : undefined
      return {
        users: fatia.map((u) => ({ ...u, email: u.email ?? undefined, customClaims: u.customClaims })),
        pageToken: proximo,
      }
    },
    async deleteUser(uid: string) {
      usuarios.delete(uid)
    },
    async importUsers(lote: UsuarioBackup[]) {
      for (const u of lote) usuarios.set(u.uid, { ...u, email: u.email ?? null, customClaims: u.customClaims ?? {} })
      return { errors: [] as { error: Error }[] }
    },
  }
  return { usuarios, auth: auth as unknown as Auth }
}

const empresa = (id: string, nome: string): DocumentoBackup => ({ id, dados: { nome, perfil: { ufs: ['MG'] } } })

describe('backup', () => {
  it('exporta empresas, certidões, acompanhamentos e usuários, e conta a leitura mínima de coleção vazia', async () => {
    const { db } = emMemoria({
      empresas: { 'emp-a': { nome: 'A', perfil: { ufs: ['MG'] }, criado: { seconds: 1, nanoseconds: 0, toDate: () => new Date('2026-01-02T00:00:00.000Z') } } },
      certidoes: {},
      acompanhamentos: { 'ac-1': { empresaId: 'emp-a', etapa: 'interessado' } },
    })
    const { auth } = authMemoria([
      { uid: 'u-2', email: 'b@exemplo.test', emailVerified: true, disabled: false, customClaims: { role: 'analista' } },
      { uid: 'u-1', email: 'a@exemplo.test', emailVerified: false, disabled: false, customClaims: { empresaId: 'emp-a', role: 'decisor' } },
    ])
    const backup = await exportarBackup(db, auth)
    expect(backup.empresas[0]!.dados.criado).toBe('2026-01-02T00:00:00.000Z')
    expect(backup.certidoes).toEqual([])
    expect(backup.acompanhamentos.map((d) => d.id)).toEqual(['ac-1'])
    expect(backup.usuarios.map((u) => u.uid)).toEqual(['u-1', 'u-2'])
    expect(backup.leiturasFirestore).toBe(1 + 1 + 1)
    expect(resumoBackup(backup)).toBe('leiturasFirestore=3 usuarios=2 empresas=1 certidoes=0 acompanhamentos=1')
    expect(resumoBackup(backup)).not.toMatch(/exemplo\.test/)
  })

  it('a restauração devolve os mesmos documentos e as mesmas claims', async () => {
    const { dados, db } = emMemoria({
      empresas: { 'emp-a': empresa('emp-a', 'Antes').dados },
      certidoes: { 'c-1': { empresaId: 'emp-a', nome: 'CND' } },
      acompanhamentos: {},
    })
    const { usuarios, auth } = authMemoria([
      { uid: 'u-1', email: 'a@exemplo.test', emailVerified: true, disabled: false, customClaims: { empresaId: 'emp-a', role: 'decisor' } },
    ])
    const original = await exportarBackup(db, auth)
    dados.empresas!['emp-a'] = { nome: 'alterado' }
    dados.certidoes!['c-2'] = { nome: 'extra' }
    usuarios.set('u-1', { uid: 'u-1', email: 'outro@exemplo.test', emailVerified: false, disabled: true, customClaims: {} })
    await importarBackup(db, auth, original)
    const deNovo = await exportarBackup(db, auth)
    expect(deNovo.empresas).toEqual(original.empresas)
    expect(deNovo.certidoes.filter((d) => d.id === 'c-1')).toEqual(original.certidoes)
    expect(deNovo.usuarios).toEqual(original.usuarios)
  })

  it('recusa arquivo de outra versão e restauração fora do emulador', async () => {
    const { db } = emMemoria()
    const { auth } = authMemoria()
    await expect(importarBackup(db, auth, { versao: 2 } as unknown as Backup)).rejects.toThrow(/não reconhecido/)
    expect(() => exigirEmulador({})).toThrow(/só roda com FIRESTORE_EMULATOR_HOST/)
    expect(() => exigirEmulador({ FIRESTORE_EMULATOR_HOST: '127.0.0.1:8080', FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099' })).not.toThrow()
  })
})
