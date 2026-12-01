import { useEffect, useRef, useState, type ReactNode } from 'react'
import { BellRing, ClipboardList, FileSearch, Gauge, Radar, Send, ShieldCheck, UserRound, UsersRound } from 'lucide-react'
import { Logo } from '@/components/marca/Logo'
import { cn } from '@/lib/utils'
import { DemonstracaoDaFiltragem } from './DemonstracaoDaFiltragem'
import { DemonstracaoDoAcompanhamento } from './DemonstracaoDoAcompanhamento'
import { PerguntasFrequentes } from './PerguntasFrequentes'
import { RadarDoHero } from './RadarDoHero'
import { LinkEntrar, LinkSecundario, ListaDeVantagens, Rotulo } from './partes'

const SECOES = [
  { id: 'o-que-e', rotulo: 'O que é' },
  { id: 'filtragem', rotulo: 'Filtragem' },
  { id: 'acompanhamento', rotulo: 'Acompanhamento' },
  { id: 'como-funciona', rotulo: 'Como funciona' },
  { id: 'duvidas', rotulo: 'Dúvidas' },
]

/** O cabeçalho fica escuro enquanto está sobre o topo (escuro) e claro no resto da página. */
function useSobreOTopo() {
  const topo = useRef<HTMLElement>(null)
  const [sobreOTopo, setSobreOTopo] = useState(true)
  useEffect(() => {
    if (!topo.current || !('IntersectionObserver' in window)) return
    const observador = new IntersectionObserver(([entrada]) => setSobreOTopo(entrada.isIntersecting), {
      rootMargin: '-64px 0px 0px 0px',
    })
    observador.observe(topo.current)
    return () => observador.disconnect()
  }, [])
  return { topo, sobreOTopo }
}

function Secao({ id, escura = false, children }: { id: string; escura?: boolean; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`titulo-${id}`} className={cn('scroll-mt-16', escura && 'bg-tinta text-white')}>
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6 md:py-28">{children}</div>
    </section>
  )
}

function Titulo({ id, children, className }: { id: string; children: ReactNode; className?: string }) {
  return (
    <h2 id={`titulo-${id}`} className={cn('mt-4 text-3xl leading-tight font-bold tracking-tight text-balance md:text-5xl', className)}>
      {children}
    </h2>
  )
}

const RECURSOS = [
  {
    icone: Radar,
    titulo: 'Busca automática no PNCP',
    texto: 'Todo edital novo publicado no portal oficial passa pelo radar. Você não precisa abrir dezenas de sites por dia.',
  },
  {
    icone: Gauge,
    titulo: 'Nota de aderência',
    texto: 'Cada edital ganha uma nota de 0 a 100 comparando objeto, estado, modalidade e faixa de valor com o perfil da empresa.',
  },
  {
    icone: BellRing,
    titulo: 'Prazos e certidões em dia',
    texto: 'Cada edital acompanhado mostra quanto falta para o prazo, e cada certidão avisa quando está para vencer.',
  },
]

const PAPEIS = [
  {
    icone: UserRound,
    papel: 'Decisor',
    texto: 'Define o perfil da empresa, escolhe em quais editais entrar e mantém as certidões de habilitação em dia.',
  },
  {
    icone: UsersRound,
    papel: 'Analista',
    texto: 'Garimpa e analisa os editais do feed e acompanha cada um, da preparação da proposta até o resultado.',
  },
]

const PASSOS = [
  {
    icone: ClipboardList,
    titulo: 'Perfil da empresa',
    texto: 'Você conta o que a empresa vende: termos-chave, estados, modalidades e faixa de valor.',
    etiqueta: 'Uma vez só',
  },
  {
    icone: FileSearch,
    titulo: 'Feed com nota',
    texto: 'O radar lê os editais publicados no PNCP e mostra primeiro os que combinam com o perfil.',
    etiqueta: 'Publicação e análise',
  },
  {
    icone: Send,
    titulo: 'Acompanhamento',
    texto: 'Em "Acompanhar", o edital vai para o seu painel e segue as etapas até o resultado, com o prazo à vista.',
    etiqueta: 'Proposta',
  },
  {
    icone: ShieldCheck,
    titulo: 'Certidões em dia',
    texto: 'As certidões de habilitação ficam guardadas e avisam antes de vencer, para nada travar o contrato.',
    etiqueta: 'Habilitação',
  },
]

/**
 * Apresentação do LicitaRadar para quem ainda não entrou (rota pública "/").
 * Roda fora do router e da sessão: só React e CSS, para abrir rápido (Lighthouse, issue #88).
 */
export function PaginaApresentacao() {
  const { topo, sobreOTopo } = useSobreOTopo()

  return (
    <div className="min-h-svh bg-background text-foreground">
      <a
        href="#conteudo"
        className="sr-only z-50 rounded-md bg-white px-3 py-2 text-tinta focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Pular para o conteúdo
      </a>

      <header
        className={cn(
          'sticky top-0 z-40 border-b transition-colors duration-300',
          sobreOTopo ? 'border-transparent bg-tinta text-white' : 'border-border bg-background/90 text-tinta backdrop-blur',
        )}
      >
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-6 px-4 sm:px-6">
          <a href="#inicio" className="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-radar/60">
            <Logo fundo={sobreOTopo ? 'escuro' : 'claro'} />
          </a>
          <nav aria-label="Seções" className="hidden md:block">
            <ul className="flex gap-6 text-sm">
              {SECOES.map((secao) => (
                <li key={secao.id}>
                  <a
                    href={`#${secao.id}`}
                    className="rounded-sm opacity-80 outline-none hover:opacity-100 focus-visible:ring-3 focus-visible:ring-radar/60"
                  >
                    {secao.rotulo}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
          <LinkEntrar destaque className="h-9" />
        </div>
      </header>

      <main id="conteudo">
        <section id="inicio" ref={topo} aria-labelledby="titulo-inicio" className="overflow-hidden bg-tinta text-white">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 pt-12 pb-20 sm:px-6 md:pt-20 lg:grid-cols-2 lg:pb-28 *:min-w-0">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs text-white/80">
                <span aria-hidden className="size-2 rounded-full bg-sinal" />
                Monitorando o PNCP todos os dias
              </p>
              <h1 id="titulo-inicio" className="mt-6 text-5xl leading-[1.05] font-bold tracking-tight md:text-6xl">
                A oportunidade certa, <span className="text-sinal">antes do prazo.</span>
              </h1>
              <p className="mt-6 max-w-lg text-lg leading-relaxed text-white/75">
                O LicitaRadar lê os editais publicados no Portal Nacional de Contratações Públicas, compara com o perfil
                da sua empresa e mostra primeiro o que você tem chance real de ganhar.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <LinkEntrar destaque />
                <LinkSecundario para="#como-funciona">Ver como funciona</LinkSecundario>
              </div>
              <ul className="mt-10 flex flex-wrap gap-x-6 gap-y-2 font-mono text-xs tracking-widest text-white/60 uppercase">
                <li>Fonte oficial: PNCP</li>
                <li>Nota de 0 a 100</li>
                <li>Alertas de prazo</li>
              </ul>
            </div>
            <RadarDoHero />
          </div>
        </section>

        <Secao id="o-que-e">
          <Rotulo numero="01">O que é</Rotulo>
          <Titulo id="o-que-e">O que é o LicitaRadar</Titulo>
          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted-foreground">
            Um radar de licitações públicas feito para pequenas e médias empresas. Em vez de garimpar portais, você
            recebe os editais ranqueados pelo seu perfil, acompanha cada prazo e mantém as certidões de habilitação em
            dia.
          </p>
          <ul className="mt-12 grid gap-4 md:grid-cols-3">
            {RECURSOS.map(({ icone: Icone, titulo, texto }) => (
              <li key={titulo} className="group rounded-2xl border bg-card p-6 transition-shadow hover:shadow-lg hover:shadow-tinta/5">
                <span className="grid size-11 place-items-center rounded-xl bg-radar-suave text-radar transition-transform group-hover:scale-110 motion-reduce:transition-none">
                  <Icone aria-hidden className="size-5" />
                </span>
                <h3 className="mt-5 font-semibold">{titulo}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{texto}</p>
              </li>
            ))}
          </ul>

          <h3 className="mt-16 text-xl font-semibold tracking-tight">Para quem é</h3>
          <p className="mt-2 max-w-2xl text-muted-foreground">
            Para empresas que participam de licitações. Cada pessoa entra com o seu papel:
          </p>
          <ul className="mt-6 grid gap-4 md:grid-cols-2">
            {PAPEIS.map(({ icone: Icone, papel, texto }) => (
              <li key={papel} className="flex gap-4 rounded-2xl border bg-card p-6">
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-tinta text-sinal">
                  <Icone aria-hidden className="size-5" />
                </span>
                <div>
                  <h4 className="font-semibold">{papel}</h4>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{texto}</p>
                </div>
              </li>
            ))}
          </ul>
        </Secao>

        <Secao id="filtragem">
          <div className="grid items-center gap-12 lg:grid-cols-2 *:min-w-0">
            <div>
              <Rotulo numero="02">Filtragem de editais</Rotulo>
              <Titulo id="filtragem">Filtre do jeito que sua empresa vende.</Titulo>
              <p className="mt-5 mb-8 max-w-lg text-lg leading-relaxed text-muted-foreground">
                Estado, modalidade, faixa de valor e palavra-chave no objeto. O ranking se reorganiza na hora, sempre do
                mais aderente para o menos.
              </p>
              <ListaDeVantagens
                itens={[
                  'Filtros salvos no link: compartilhe a busca com o time',
                  'Nota e faixa (alta, média, baixa) em cada edital',
                  'Prazo e valor estimado à vista, sem abrir o edital',
                ]}
              />
            </div>
            <DemonstracaoDaFiltragem />
          </div>
        </Secao>

        <Secao id="acompanhamento">
          <div className="grid items-center gap-12 lg:grid-cols-[1.2fr_1fr] *:min-w-0">
            <div className="order-last lg:order-first">
              <DemonstracaoDoAcompanhamento />
            </div>
            <div>
              <Rotulo numero="03">Acompanhamento</Rotulo>
              <Titulo id="acompanhamento">Do edital ao resultado, sem perder prazo.</Titulo>
              <p className="mt-5 mb-8 max-w-lg text-lg leading-relaxed text-muted-foreground">
                Clique em “Acompanhar” e o edital entra no seu painel. O LicitaRadar conta o tempo até o fim do prazo e
                avisa quando uma certidão vai travar a sua habilitação.
              </p>
              <ListaDeVantagens
                itens={[
                  'Contagem regressiva e alerta de urgência',
                  'Etapas de cada edital em um só lugar',
                  'Certidões com aviso de vencimento',
                ]}
              />
            </div>
          </div>
        </Secao>

        <Secao id="como-funciona" escura>
          <Rotulo numero="04" sobreFundoEscuro>
            Como funciona
          </Rotulo>
          <Titulo id="como-funciona" className="max-w-3xl">
            Como uma licitação funciona, e onde o radar entra.
          </Titulo>
          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-white/75">
            Desde a Lei 14.133/2021, os órgãos públicos publicam suas contratações no PNCP. O LicitaRadar acompanha a sua
            empresa em quatro passos, do edital publicado até a habilitação.
          </p>
          <div className="relative mt-14">
          <div aria-hidden className="absolute top-6 right-[12%] left-[12%] hidden h-px bg-white/10 md:block">
            <span className="linha-das-etapas block h-full bg-sinal/70" />
          </div>
          <ol className="relative grid gap-10 md:grid-cols-4 md:gap-6">
            {PASSOS.map(({ icone: Icone, titulo, texto, etiqueta }, i) => (
              <li key={titulo} className="relative">
                <span className="grid size-12 place-items-center rounded-xl border border-white/10 bg-tinta-clara text-sinal">
                  <Icone aria-hidden className="size-5" />
                </span>
                <p className="mt-5 font-mono text-xs text-white/60">0{i + 1}</p>
                <h3 className="mt-1 text-lg font-semibold">{titulo}</h3>
                <p className="mt-2 text-sm leading-relaxed text-white/70">{texto}</p>
                <p className="mt-3 inline-block rounded-full border border-sinal/40 px-2.5 py-0.5 text-xs text-sinal">
                  {etiqueta}
                </p>
              </li>
            ))}
          </ol>
          </div>
        </Secao>

        <Secao id="duvidas">
          <div className="grid gap-10 lg:grid-cols-[1fr_1.6fr] *:min-w-0">
            <div>
              <Rotulo numero="05">Dúvidas</Rotulo>
              <Titulo id="duvidas">Perguntas frequentes</Titulo>
            </div>
            <PerguntasFrequentes />
          </div>

          <div className="relative mt-24 overflow-hidden rounded-3xl bg-tinta px-6 py-14 text-white sm:px-12">
            <div
              aria-hidden
              className="absolute -top-24 -right-24 size-80 animate-varredura rounded-full bg-[conic-gradient(from_0deg,rgb(52_213_140/0.35),transparent_60deg)]"
            />
            <div className="relative flex flex-col gap-8 md:flex-row md:items-center md:justify-between">
              <div>
                <Rotulo sobreFundoEscuro>Comece agora</Rotulo>
                <p className="mt-4 text-3xl leading-tight font-bold tracking-tight md:text-4xl">
                  Pare de garimpar edital.
                  <br />
                  Deixe o radar trabalhar.
                </p>
              </div>
              <LinkEntrar destaque className="self-start md:self-auto" />
            </div>
          </div>
        </Secao>
      </main>

      <footer className="border-t">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <Logo />
          <p>Projeto acadêmico · Universidade de Brasília · AI Lab / Makers, GovTech · Dados públicos do PNCP</p>
        </div>
      </footer>
    </div>
  )
}
