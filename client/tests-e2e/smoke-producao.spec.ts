import { expect, test } from '@playwright/test'

/**
 * Smoke E2E de produção (CP4/C14). SOMENTE LEITURA: entra, olha o feed e o menu e sai.
 * Não renova certidão, não cria acompanhamento, não salva perfil.
 *
 * Variáveis (secrets do GitHub, nunca no repositório):
 *   WEB_URL      URL publicada do front
 *   SMOKE_EMAIL  conta de teste do seed de produção (analista da empresa A)
 *   SMOKE_SENHA  senha dessa conta
 */
const EMAIL = process.env.SMOKE_EMAIL
const SENHA = process.env.SMOKE_SENHA

test.describe('Smoke de produção: login, feed, papel e saída', () => {
  test.skip(!process.env.WEB_URL || !EMAIL || !SENHA, 'Defina WEB_URL, SMOKE_EMAIL e SMOKE_SENHA.')

  test('SMOKE-01 o analista entra, vê o feed (editais ou o vazio correto), não vê Certidões e sai', async ({ page }) => {
    await page.goto('/login')
    await page.getByLabel('E-mail').fill(EMAIL!)
    await page.getByLabel('Senha').fill(SENHA!)
    await page.getByRole('button', { name: 'Entrar' }).click()

    // Feed: pelo menos um edital ou o estado vazio com a orientação certa.
    await expect(page.getByRole('heading', { name: 'Editais para você' })).toBeVisible()
    const editais = page.getByRole('article')
    const vazio = page.getByText(/Ainda não há editais ingeridos|Nenhum edital combina/)
    await expect(editais.first().or(vazio)).toBeVisible()

    // Papel: a analista não tem a aba Certidões.
    const menu = page.getByRole('navigation', { name: 'Principal' })
    await expect(menu.getByRole('link', { name: 'Editais' })).toBeVisible()
    await expect(menu.getByRole('link', { name: 'Certidões' })).toHaveCount(0)
    // Saída: volta ao login.
    await page.getByRole('button', { name: 'Sair' }).click()
    await expect(page.getByRole('heading', { name: 'Entrar' })).toBeVisible()
  })
})
