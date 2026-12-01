/// <reference types="vitest/config" />
import { rm } from 'fs/promises'
import path from 'path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv, type Plugin } from 'vite'

// O service worker do MSW fica em public/ para o modo mock; sem o mock ligado, ele não vai para o build.
function semServiceWorkerDoMock(mockLigado: boolean): Plugin {
  let pastaDoBuild = ''
  return {
    name: 'sem-service-worker-do-mock',
    apply: 'build',
    configResolved(config) {
      pastaDoBuild = path.resolve(config.root, config.build.outDir)
    },
    async closeBundle() {
      if (!mockLigado) await rm(path.join(pastaDoBuild, 'mockServiceWorker.js'), { force: true })
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    semServiceWorkerDoMock(loadEnv(mode, import.meta.dirname).VITE_API_MOCK === 'true'),
  ],
  server: {
    host: true,
    port: 5173,
  },
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, './src') },
  },
  test: {
    environment: 'jsdom',
    setupFiles: './src/setupTests.ts',
    include: ['src/**/*.test.{ts,tsx}'],
    // No runner do CI, com cobertura ligada, os testes de tela passam dos 5 s padrão.
    testTimeout: 15_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/**/*.d.ts', 'src/main.tsx', 'src/vite-env.d.ts', 'src/setupTests.ts', 'src/testes/**', 'src/mocks/**', 'src/services/schema.d.ts'],
      reporter: ['text-summary', 'lcov', 'json-summary'],
      reportsDirectory: 'coverage',
      // CP4 (C8): global >= 60%; domínio (lógica em src/lib e src/features) >= 80% em linhas,
      // instruções e funções. Os ramos de src/lib estão em ~68%: só o limite global vale para eles.
      thresholds: {
        lines: 60,
        statements: 60,
        functions: 60,
        branches: 60,
        'src/lib/**': { lines: 80, statements: 80, functions: 80 },
        'src/features/**': { lines: 80, statements: 80, functions: 80 },
      },
    },
  },
}))
