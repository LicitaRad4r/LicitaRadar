import { useSyncExternalStore } from 'react'
import { LoaderCircle } from 'lucide-react'
import { aoMudarServidorAcordando, servidorEstaAcordando } from '@/services/servidorAcordando'

/** Aviso de cold start: aparece enquanto alguma chamada à API passa de 3 segundos. */
export function AvisoDeServidorAcordando() {
  const acordando = useSyncExternalStore(aoMudarServidorAcordando, servidorEstaAcordando)
  return (
    <div role="status" aria-live="polite">
      {acordando && (
        <p className="flex items-center justify-center gap-2 bg-amber-100 px-4 py-2 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
          <LoaderCircle aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
          Acordando o servidor, isso pode levar até 1 minuto.
        </p>
      )}
    </div>
  )
}
