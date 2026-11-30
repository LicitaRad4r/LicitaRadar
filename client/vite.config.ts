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
  },
}))
