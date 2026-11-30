/// <reference types="vitest/config" />
import path from 'path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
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
})