import { readFile } from 'node:fs/promises'
import { getAuth } from 'firebase-admin/auth'
import { getFirestore } from 'firebase-admin/firestore'
import { iniciarFirebase } from '../infra/firebase.js'
import { exigirEmulador, importarBackup, type Backup } from './backup.js'

async function main() {
  const caminho = process.argv[2]
  if (!caminho) throw new Error('Uso: npm run importar -- <arquivo.json>')
  exigirEmulador()
  iniciarFirebase()
  const backup = JSON.parse(await readFile(caminho, 'utf8')) as Backup
  await importarBackup(getFirestore(), getAuth(), backup)
  console.log('Restauração concluída no emulador.')
}

main().catch((erro: unknown) => {
  console.error(erro instanceof Error ? erro.message : 'Falha na restauração.')
  process.exit(1)
})
