import { useState } from 'react'
import type { Faixa } from '@/services/dto'
import { SeloDeScore } from '@/features/feed/SeloDeScore'
import { cn } from '@/lib/utils'
import { Moldura } from './partes'

type EditalDeExemplo = {
  objeto: string
  orgao: string
  uf: string
  modalidade: string
  valorEmMil: number
  diasParaEncerrar: number
  nota: number
  faixa: Faixa
}

const EDITAIS: EditalDeExemplo[] = [
  { objeto: 'Aquisição de notebooks', orgao: 'Sec. de Educação do DF', uf: 'DF', modalidade: 'Pregão eletrônico', valorEmMil: 180, diasParaEncerrar: 8, nota: 98, faixa: 'alta' },
  { objeto: 'Material de escritório', orgao: 'TRF 1ª Região', uf: 'DF', modalidade: 'Dispensa', valorEmMil: 45, diasParaEncerrar: 5, nota: 74, faixa: 'media' },
  { objeto: 'Notebooks para laboratório', orgao: 'UFRGS', uf: 'RS', modalidade: 'Pregão eletrônico', valorEmMil: 320, diasParaEncerrar: 12, nota: 43, faixa: 'baixa' },
  { objeto: 'Manutenção de rede de TI', orgao: 'Prefeitura de Campinas', uf: 'SP', modalidade: 'Concorrência', valorEmMil: 900, diasParaEncerrar: 21, nota: 25, faixa: 'baixa' },
]

type Filtro = { rotulo: string; grupo: 'uf' | 'modalidade' | 'valor'; combina: (edital: EditalDeExemplo) => boolean }

const FILTROS: Filtro[] = [
  { rotulo: 'DF', grupo: 'uf', combina: (e) => e.uf === 'DF' },
  { rotulo: 'SP', grupo: 'uf', combina: (e) => e.uf === 'SP' },
  { rotulo: 'Pregão eletrônico', grupo: 'modalidade', combina: (e) => e.modalidade === 'Pregão eletrônico' },
  { rotulo: 'Até R$ 500 mil', grupo: 'valor', combina: (e) => e.valorEmMil <= 500 },
]

/** Como no feed: estados diferentes se somam (DF ou SP); grupos diferentes se cruzam (DF e pregão). */
function combinaComOsFiltros(edital: EditalDeExemplo, ativos: Filtro[]) {
  const grupos = new Set(ativos.map((filtro) => filtro.grupo))
  return [...grupos].every((grupo) => ativos.some((filtro) => filtro.grupo === grupo && filtro.combina(edital)))
}

/** Prévia do feed: cada filtro ligado põe na frente os editais que combinam e apaga os outros. */
export function DemonstracaoDaFiltragem() {
  const [ligados, setLigados] = useState<string[]>(['DF'])
  const ativos = FILTROS.filter((filtro) => ligados.includes(filtro.rotulo))
  const combina = (edital: EditalDeExemplo) => combinaComOsFiltros(edital, ativos)
  const ordenados = [...EDITAIS].sort((a, b) => Number(combina(b)) - Number(combina(a)) || b.nota - a.nota)
  const quantosCombinam = EDITAIS.filter(combina).length

  function alternar(rotulo: string) {
    setLigados((atuais) => (atuais.includes(rotulo) ? atuais.filter((r) => r !== rotulo) : [...atuais, rotulo]))
  }

  return (
    <Moldura titulo="Prévia do feed">
      <div role="group" aria-label="Filtros de exemplo" className="flex flex-wrap gap-2">
        {FILTROS.map(({ rotulo }) => {
          const ligado = ligados.includes(rotulo)
          return (
            <button
              key={rotulo}
              type="button"
              aria-pressed={ligado}
              onClick={() => alternar(rotulo)}
              className={cn(
                'rounded-full border px-3 py-1 text-xs font-medium transition-colors outline-none focus-visible:ring-3 focus-visible:ring-radar/50',
                ligado ? 'border-tinta bg-tinta text-white' : 'bg-background hover:border-tinta/40',
              )}
            >
              {rotulo}
            </button>
          )
        })}
      </div>
      <p aria-live="polite" className="mt-3 text-xs text-muted-foreground">
        {quantosCombinam} de {EDITAIS.length} editais combinam com os filtros
      </p>
      <ol aria-label="Editais de exemplo" className="mt-2 space-y-2">
        {ordenados.map((edital) => (
          <li
            key={edital.objeto}
            className={cn(
              'flex items-center gap-3 rounded-xl border p-3 transition-colors duration-300',
              // Fora dos filtros fica em segundo plano, mas legível (contraste AA): sem opacidade no texto.
              combina(edital) ? 'bg-card' : 'border-dashed bg-transparent text-muted-foreground',
            )}
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{edital.objeto}</p>
              <p className="truncate text-xs text-muted-foreground">
                {edital.orgao} · {edital.uf} · {edital.modalidade}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                R$ {edital.valorEmMil} mil · encerra em {edital.diasParaEncerrar} dias
              </p>
            </div>
            <SeloDeScore score={edital.nota} faixa={edital.faixa} />
          </li>
        ))}
      </ol>
    </Moldura>
  )
}
