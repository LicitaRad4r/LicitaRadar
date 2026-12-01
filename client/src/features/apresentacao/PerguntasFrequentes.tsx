import { Plus } from 'lucide-react'

/** Respostas conferidas com o back: score (server/src/score), certidões (server/src/certidoes) e papéis. */
const PERGUNTAS: Array<{ pergunta: string; resposta: string }> = [
  {
    pergunta: 'O que é o PNCP?',
    resposta:
      'O Portal Nacional de Contratações Públicas é o site oficial, criado pela Lei 14.133/2021, onde órgãos federais, estaduais e municipais publicam suas contratações. É de lá que o LicitaRadar lê os editais, e cada edital tem o link para o original.',
  },
  {
    pergunta: 'Com que frequência os editais são atualizados?',
    resposta:
      'Todos os dias. O radar busca os editais novos no PNCP de madrugada e, pela manhã, eles já aparecem no feed com a nota calculada.',
  },
  {
    pergunta: 'Como a nota de aderência é calculada?',
    resposta:
      'Primeiro saem os editais que não servem: sem nenhum termo-chave do seu perfil, de outra categoria, com prazo vencido ou curto demais, de modalidade que a empresa não disputa ou com valor muito fora da faixa. Os que sobram ganham pontos por termo-chave no objeto, prazo, modalidade preferida, faixa de valor e estado. A nota vai de 0 a 100: de 80 para cima a aderência é alta, de 50 a 79 é média e abaixo de 50 é baixa.',
  },
  {
    pergunta: 'Quais modalidades posso acompanhar?',
    resposta:
      'Pregão eletrônico, concorrência e dispensa. No perfil você escolhe quais a empresa disputa, e a primeira da lista conta como a preferida na nota.',
  },
  {
    pergunta: 'Quem da empresa pode ver o quê?',
    resposta:
      'Decisor e Analista veem o feed, os detalhes dos editais, o perfil e o acompanhamento. As certidões são só do Decisor. Cada empresa vê apenas os próprios dados.',
  },
  {
    pergunta: 'Como funciona o aviso de certidões?',
    resposta:
      'Cada certidão mostra quantos dias faltam para vencer. Com 30 dias ou menos ela pede atenção, com 15 ou menos fica urgente e, depois do vencimento, aparece como vencida. As que precisam de atenção ficam sempre no topo da lista.',
  },
  {
    pergunta: 'Onde ficam as certidões?',
    resposta:
      'No próprio LicitaRadar, separadas por empresa. Você envia o arquivo em PDF, JPG ou PNG de até 5 MB. Ao renovar uma certidão, a versão anterior fica guardada no histórico.',
  },
  {
    pergunta: 'Funciona no celular?',
    resposta: 'Sim. O LicitaRadar abre no navegador do celular, do tablet ou do computador, sem instalar nada.',
  },
  {
    pergunta: 'Tem custo?',
    resposta: 'Não. O LicitaRadar é um projeto acadêmico e o uso é gratuito durante o piloto.',
  },
]

/** Acordeão com <details>: abre e fecha pelo teclado e funciona mesmo sem JavaScript de componente. */
export function PerguntasFrequentes() {
  return (
    <div className="divide-y border-y">
      {PERGUNTAS.map(({ pergunta, resposta }) => (
        <details key={pergunta} className="pergunta group">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-4 rounded-md py-4 font-semibold outline-none focus-visible:ring-3 focus-visible:ring-radar/50 [&::-webkit-details-marker]:hidden">
            {pergunta}
            <span
              aria-hidden
              className="grid size-7 shrink-0 place-items-center rounded-full border transition-colors group-open:border-tinta group-open:bg-tinta group-open:text-white"
            >
              <Plus className="size-4 transition-transform group-open:rotate-45" />
            </span>
          </summary>
          <p className="max-w-prose pb-4 text-sm leading-relaxed text-muted-foreground">{resposta}</p>
        </details>
      ))}
    </div>
  )
}
