import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { servidor } from '@/mocks/servidor'
import { API_URL } from '@/services/config'
import { obterSaude } from '@/services/saude'
import { ESPERA_PARA_AVISAR_SERVIDOR_ACORDANDO_MS } from '@/services/servidorAcordando'
import { AvisoDeServidorAcordando } from './AvisoDeServidorAcordando'

const AVISO = 'Acordando o servidor, isso pode levar até 1 minuto.'

function segurarResposta(resposta: () => Response | undefined) {
  let liberar = () => {}
  let avisarChegada = () => {}
  const respostaLiberada = new Promise<void>((resolver) => {
    liberar = resolver
  })
  const chamadaChegou = new Promise<void>((resolver) => {
    avisarChegada = resolver
  })
  servidor.use(
    http.get(`${API_URL}/health`, async () => {
      avisarChegada()
      await respostaLiberada
      return resposta()
    }),
  )
  return { liberar, chamadaChegou }
}

function passarTempo(milissegundos: number) {
  act(() => vi.advanceTimersByTime(milissegundos))
}

describe('Aviso de servidor acordando (cold start do Render)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    render(<AvisoDeServidorAcordando />)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('aparece quando a API passa de 3 s para responder e some quando ela responde', async () => {
    const { liberar, chamadaChegou } = segurarResposta(() => undefined)
    const chamada = obterSaude()
    await chamadaChegou

    passarTempo(ESPERA_PARA_AVISAR_SERVIDOR_ACORDANDO_MS - 1)
    expect(screen.queryByText(AVISO)).not.toBeInTheDocument()

    passarTempo(1)
    expect(screen.getByText(AVISO)).toBeInTheDocument()

    liberar()
    await act(() => chamada)
    expect(screen.queryByText(AVISO)).not.toBeInTheDocument()
  })

  it('não aparece quando a API responde rápido', async () => {
    await act(() => obterSaude())

    passarTempo(ESPERA_PARA_AVISAR_SERVIDOR_ACORDANDO_MS * 2)
    expect(screen.queryByText(AVISO)).not.toBeInTheDocument()
  })

  it('some também quando a chamada demorada termina em falha de rede', async () => {
    const { liberar, chamadaChegou } = segurarResposta(() => HttpResponse.error())
    const chamada = obterSaude().catch(() => 'falhou')
    await chamadaChegou

    passarTempo(ESPERA_PARA_AVISAR_SERVIDOR_ACORDANDO_MS)
    expect(screen.getByText(AVISO)).toBeInTheDocument()

    // O MSW entrega a falha de rede com setTimeout, que precisa do relógio real.
    vi.useRealTimers()
    liberar()
    expect(await act(() => chamada)).toBe('falhou')
    await waitFor(() => expect(screen.queryByText(AVISO)).not.toBeInTheDocument())
  })
})
