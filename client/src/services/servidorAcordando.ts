import type { Middleware } from 'openapi-fetch'

/**
 * Tempo de resposta a partir do qual a API provavelmente está acordando. No Render Free o serviço
 * dorme depois de 15 minutos parado e leva até 1 minuto para voltar; acordado, responde em milissegundos.
 */
export const ESPERA_PARA_AVISAR_SERVIDOR_ACORDANDO_MS = 3_000

const chamadasDemoradas = new Set<string>()
const esperasPorChamada = new Map<string, ReturnType<typeof setTimeout>>()
const ouvintes = new Set<() => void>()

function avisarOuvintes() {
  ouvintes.forEach((ouvinte) => ouvinte())
}

function encerrarChamada(id: string) {
  clearTimeout(esperasPorChamada.get(id))
  esperasPorChamada.delete(id)
  if (chamadasDemoradas.delete(id)) avisarOuvintes()
}

export const marcarChamadasDemoradas: Middleware = {
  onRequest({ id }) {
    esperasPorChamada.set(
      id,
      setTimeout(() => {
        chamadasDemoradas.add(id)
        avisarOuvintes()
      }, ESPERA_PARA_AVISAR_SERVIDOR_ACORDANDO_MS),
    )
    return undefined
  },
  onResponse({ id }) {
    encerrarChamada(id)
    return undefined
  },
  onError({ id }) {
    encerrarChamada(id)
    return undefined
  },
}

export function servidorEstaAcordando() {
  return chamadasDemoradas.size > 0
}

export function aoMudarServidorAcordando(ouvinte: () => void) {
  ouvintes.add(ouvinte)
  return () => {
    ouvintes.delete(ouvinte)
  }
}
