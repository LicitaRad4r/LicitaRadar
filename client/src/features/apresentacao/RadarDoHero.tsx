import { cn } from '@/lib/utils'

const EDITAIS_NO_RADAR = [
  { local: 'DF · Pregão', nota: 96, objeto: 'Aquisição de notebooks', orgao: 'Sec. de Educação do DF', posicao: 'right-0 top-[8%]' },
  { local: 'GO · Pregão', nota: 87, objeto: 'Mobiliário escolar', orgao: 'Prefeitura de Goiânia', posicao: 'left-0 top-[52%]' },
  { local: 'DF · Dispensa', nota: 81, objeto: 'Material de escritório', orgao: 'TRF 1ª Região', posicao: 'right-[2%] bottom-[6%]' },
]

/** Ilustração do topo: o radar varre o PNCP e acende os editais mais aderentes. Só decoração. */
export function RadarDoHero() {
  return (
    <div aria-hidden className="relative mx-auto aspect-square w-full max-w-[26rem] select-none">
      <div className="absolute inset-[6%] rounded-full bg-[radial-gradient(circle,rgb(102_85_184/0.35),transparent_65%)]" />
      {[0, 18, 33].map((recuo) => (
        <div key={recuo} className="absolute rounded-full border border-white/10" style={{ inset: `${recuo + 6}%` }} />
      ))}
      <div className="absolute inset-[6%] animate-varredura rounded-full bg-[conic-gradient(from_0deg,rgb(52_213_140/0.5),rgb(52_213_140/0.05)_55deg,transparent_60deg)]" />
      <div className="absolute top-1/2 left-1/2 size-2 -translate-1/2 rounded-full bg-white" />
      {[
        'left-[30%] top-[30%]',
        'left-[66%] top-[24%]',
        'left-[58%] top-[60%]',
        'left-[24%] top-[66%]',
      ].map((lugar) => (
        <span key={lugar} className={cn('absolute size-1.5 rounded-full bg-sinal/70', lugar)} />
      ))}
      {EDITAIS_NO_RADAR.map((edital) => (
        <div
          key={edital.objeto}
          className={cn(
            'absolute w-44 rounded-lg border border-white/15 bg-tinta-clara/90 p-2.5 text-[0.7rem] leading-tight shadow-lg backdrop-blur sm:w-48',
            edital.posicao,
          )}
        >
          <p className="flex justify-between font-mono text-white/60">
            {edital.local}
            <span className="flex items-center gap-1 text-sinal">
              <span className="size-1.5 rounded-full bg-sinal" />
              {edital.nota}
            </span>
          </p>
          <p className="mt-1 font-semibold text-white">{edital.objeto}</p>
          <p className="text-white/60">{edital.orgao}</p>
        </div>
      ))}
    </div>
  )
}
