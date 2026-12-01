import { writeFile } from 'node:fs/promises'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { iniciarFirebase } from '../infra/firebase.js'
import { exportarBackup, resumoBackup } from './backup.js'

async function main() {
  const caminho = process.argv[2]
  if (!caminho) throw new Error('Uso: npm run exportar -- <arquivo.json>')
  iniciarFirebase()
  const backup = await exportarBackup(getFirestore(), getAuth())
  await writeFile(caminho, JSON.stringify(backup))
  console.log(resumoBackup(backup))
}

main().catch((erro: unknown) => {
  console.error(erro instanceof Error ? erro.message : 'Falha na exportação.')
  process.exit(1)
})
