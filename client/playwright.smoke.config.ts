import { defineConfig, devices } from '@playwright/test'

/**
 * Smoke E2E depois do deploy (CP4/C14): roda contra a URL publicada do front, sem webServer.
 *   WEB_URL=https://<projeto>.web.app SMOKE_EMAIL=... SMOKE_SENHA=... npx playwright test -c playwright.smoke.config.ts
 * Só leitura: nenhum teste deste arquivo grava nada em produção.
 * O Render Free dorme e leva cerca de 1 minuto para acordar: timeout alto e uma retentativa.
 */
export default defineConfig({
  testDir: './tests-e2e',
  testMatch: 'smoke-producao.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 1,
  timeout: 120_000,
  expect: { timeout: 90_000 },
  reporter: [['list'], ['junit', { outputFile: 'reports/junit-smoke.xml' }]],
  use: { baseURL: process.env.WEB_URL, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
})
