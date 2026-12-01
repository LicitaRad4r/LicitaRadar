#!/usr/bin/env node
// Gera o resumo de testes (JUnit + cobertura) em Markdown para o "job summary" do GitHub Actions.
//   node scripts/resumo-testes.mjs <pasta> <titulo>   ex.: node ../scripts/resumo-testes.mjs . "Servidor"
// Lê <pasta>/reports/junit.xml e <pasta>/coverage/coverage-summary.json. Escreve em $GITHUB_STEP_SUMMARY
// (ou na saída padrão, quando rodado na máquina). Nunca falha o job: o que reprova é o vitest.
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const [pasta = '.', titulo = 'Testes'] = process.argv.slice(2)
const linhas = [`### ${titulo}`, '']

const junitCaminho = join(pasta, 'reports', 'junit.xml')
if (existsSync(junitCaminho)) {
  const xml = readFileSync(junitCaminho, 'utf8')
  const raiz = /<testsuites\b([^>]*)>/.exec(xml)?.[1] ?? ''
  const num = (nome) => Number(new RegExp(`\\b${nome}="(\\d+)"`).exec(raiz)?.[1] ?? 0)
  const tempo = Number(/\btime="([\d.]+)"/.exec(raiz)?.[1] ?? 0)
  const total = num('tests')
  const falhas = num('failures') + num('errors')
  const arquivos = (xml.match(/<testsuite\b/g) ?? []).length
  linhas.push(
    '| Arquivos | Testes | Falhas | Duração |',
    '|---:|---:|---:|---:|',
    `| ${arquivos} | ${total} | ${falhas} ${falhas === 0 ? '✅' : '❌'} | ${tempo.toFixed(1)} s |`,
    '',
  )
} else {
  linhas.push('_JUnit não encontrado (`reports/junit.xml`)._', '')
}

const cobCaminho = join(pasta, 'coverage', 'coverage-summary.json')
if (existsSync(cobCaminho)) {
  const cob = JSON.parse(readFileSync(cobCaminho, 'utf8'))
  const pct = (m) => `${m.pct.toFixed(1)}% (${m.covered}/${m.total})`
  const t = cob.total
  linhas.push(
    '| Cobertura | Linhas | Instruções | Ramos | Funções |',
    '|---|---:|---:|---:|---:|',
    `| **Total** | ${pct(t.lines)} | ${pct(t.statements)} | ${pct(t.branches)} | ${pct(t.functions)} |`,
  )
  // Agrupa por pasta de 1º nível dentro de src/ (dominio, score, feed, certidoes...).
  const grupos = new Map()
  for (const [arq, m] of Object.entries(cob)) {
    if (arq === 'total') continue
    const partes = relative(join(pasta, 'src'), arq).split(sep)
    const chave = partes.length > 1 ? partes[0] : '(raiz de src)'
    const g = grupos.get(chave) ?? { lines: [0, 0], statements: [0, 0], branches: [0, 0], functions: [0, 0] }
    for (const k of Object.keys(g)) {
      g[k][0] += m[k].covered
      g[k][1] += m[k].total
    }
    grupos.set(chave, g)
  }
  const p = ([c, t]) => (t === 0 ? '—' : `${((100 * c) / t).toFixed(1)}%`)
  for (const [nome, g] of [...grupos].sort(([a], [b]) => a.localeCompare(b))) {
    linhas.push(`| \`${nome}\` | ${p(g.lines)} | ${p(g.statements)} | ${p(g.branches)} | ${p(g.functions)} |`)
  }
  linhas.push('')
} else {
  linhas.push('_Cobertura não encontrada (`coverage/coverage-summary.json`)._', '')
}

const saida = linhas.join('\n') + '\n'
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, saida)
else process.stdout.write(saida)
