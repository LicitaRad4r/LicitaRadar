import { useEffect, useState } from 'react'
import { AlertTriangle, Check, X } from 'lucide-react'
import type { CertidaoStatus, Etapa } from '@/services/dto'
import { ETAPAS_EM_ORDEM, ROTULO_DA_ETAPA } from '@/features/acompanhamento/etapas'
import { COR_STATUS, ROTULO_STATUS } from '@/features/certidoes/rotulos'
import { cn } from '@/lib/utils'
import { Moldura } from './partes'

const SEGUNDOS_ATE_O_PRAZO_DE_EXEMPLO = ((2 * 24 + 14) * 60 + 3) * 60 + 4

function formatarContagem(segundos: number) {
  const dias = Math.floor(segundos / 86_400)
  const [horas, minutos, resto] = [Math.floor(segundos / 3600) % 24, Math.floor(segundos / 60) % 60, segundos % 60]
  const doisDigitos = (n: number) => String(n).padStart(2, '0')
  return `${doisDigitos(dias)}d ${doisDigitos(horas)}:${doisDigitos(minutos)}:${doisDigitos(resto)}`
}

/** Contagem regressiva de exemplo, andando de verdade, como a do acompanhamento. */
function ContagemRegressiva() {
  const [segundos, setSegundos] = useState(SEGUNDOS_ATE_O_PRAZO_DE_EXEMPLO)
  useEffect(() => {
    const relogio = setInterval(() => setSegundos((s) => Math.max(s - 1, 0)), 1000)
    return () => clearInterval(relogio)
  }, [])
  return (
    <span className="shrink-0 rounded-md bg-urgente/10 px-1.5 py-0.5 font-mono whitespace-nowrap text-[0.7rem] text-urgente tabular-nums">
      {formatarContagem(segundos)}
    </span>
  )
}

const ACOMPANHADOS: Array<{ objeto: string; orgao: string; etapa: Etapa; prazo?: string }> = [
  { objeto: 'Aquisição de notebooks', orgao: 'Sec. de Educação do DF', etapa: 'preparando' },
  { objeto: 'Mobiliário escolar', orgao: 'Prefeitura de Goiânia', etapa: 'interessado', prazo: '06d 09:40' },
  { objeto: 'Manutenção de rede de TI', orgao: 'TRF 1ª Região', etapa: 'enviado', prazo: 'Aguardando' },
]

const CERTIDOES: Array<{ nome: string; status: CertidaoStatus; detalhe: string }> = [
  { nome: 'CND Federal', status: 'em_dia', detalhe: 'Válida até 12/03/2027' },
  { nome: 'CRF do FGTS', status: 'urgente', detalhe: 'Vence em 5 dias' },
  { nome: 'CNDT Trabalhista', status: 'em_dia', detalhe: 'Válida até 28/01/2027' },
  { nome: 'Regularidade do DF', status: 'vencida', detalhe: 'Venceu há 2 dias' },
]

const ICONE_DO_STATUS = { em_dia: Check, atencao: AlertTriangle, urgente: AlertTriangle, vencida: X }

function TrilhaDeEtapas({ etapa }: { etapa: Etapa }) {
  const atual = ETAPAS_EM_ORDEM.indexOf(etapa)
  return (
    <div className="mt-2 grid grid-cols-4 gap-1">
      {ETAPAS_EM_ORDEM.map((cada, i) => (
        <div key={cada}>
          <div className={cn('h-1 rounded-full', i <= atual ? 'bg-radar' : 'bg-muted')} />
          <p className={cn('mt-1 text-[0.65rem]', i === atual ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
            {ROTULO_DA_ETAPA[cada]}
          </p>
        </div>
      ))}
    </div>
  )
}

/** Prévia do acompanhamento e das certidões. Os nomes de etapa e de status são os mesmos do app. */
export function DemonstracaoDoAcompanhamento() {
  return (
    <div className="grid gap-4 *:min-w-0 sm:grid-cols-[1.3fr_1fr]">
      <Moldura titulo="Editais acompanhados">
        <ul className="space-y-2">
          {ACOMPANHADOS.map((item) => (
            <li key={item.objeto} className="rounded-xl border p-3">
              <div className="flex items-start justify-between gap-2">
                <p className="text-sm font-semibold">{item.objeto}</p>
                {item.prazo ? (
                  <span className="shrink-0 rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.7rem]">{item.prazo}</span>
                ) : (
                  <ContagemRegressiva />
                )}
              </div>
              <p className="text-xs text-muted-foreground">{item.orgao}</p>
              <TrilhaDeEtapas etapa={item.etapa} />
            </li>
          ))}
        </ul>
      </Moldura>
      <Moldura titulo="Certidões">
        <ul className="divide-y">
          {CERTIDOES.map((certidao) => {
            const Icone = ICONE_DO_STATUS[certidao.status]
            return (
              <li key={certidao.nome} className="flex items-start gap-2.5 py-2.5 first:pt-0">
                <span className={cn('grid size-6 shrink-0 place-items-center rounded-md', COR_STATUS[certidao.status].selo)}>
                  <Icone aria-hidden className="size-3.5" />
                </span>
                <div>
                  <p className="text-sm font-semibold">{certidao.nome}</p>
                  <p className="text-xs text-muted-foreground">
                    {ROTULO_STATUS[certidao.status]} · {certidao.detalhe}
                  </p>
                </div>
              </li>
            )
          })}
        </ul>
      </Moldura>
    </div>
  )
}
