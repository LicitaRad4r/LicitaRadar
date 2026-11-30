import { defineConfig } from 'vitest/config'

// Cobertura do CP4 (C8): global >= 60% e domínio >= 80%.
// Só o código do produto entra na conta; o que fala com o Firestore real é coberto
// pelo `npm run test:int` (emulador), que roda em outro job e não entra nesta medição.
const LIMITE_DOMINIO = { lines: 80, statements: 80, functions: 80, branches: 80 }

export default defineConfig({
  test: {
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.d.ts', 'src/seed/**', 'src/server.ts', 'src/ingestao/cli.ts'],
      reporter: ['text-summary', 'lcov', 'json-summary'],
      reportsDirectory: 'coverage',
      thresholds: {
        // Global: >= 60%.
        lines: 60,
        statements: 60,
        functions: 60,
        branches: 60,
        // Domínio: >= 80% em cada pasta (regras de negócio e rotas).
        'src/dominio/**': LIMITE_DOMINIO,
        'src/score/**': LIMITE_DOMINIO,
        'src/feed/**': LIMITE_DOMINIO,
        'src/certidoes/**': LIMITE_DOMINIO,
        'src/acompanhamento/**': LIMITE_DOMINIO,
        'src/ingestao/**': LIMITE_DOMINIO,
      },
    },
  },
})
