import { test, expect } from '@playwright/test'

test('visitante vê a apresentação, entra e na volta à raiz cai direto no feed', async ({ page }) => {
  await page.goto('/')

  await expect(page.getByRole('heading', { level: 1, name: /A oportunidade certa/ })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Perguntas frequentes' })).toBeAttached()

  await page.getByRole('banner').getByRole('link', { name: 'Entrar' }).click()
  await expect(page).toHaveURL(/\/login$/)
  await page.getByRole('button', { name: 'Decisor, empresa A' }).click()
  await page.getByRole('button', { name: 'Entrar' }).click()
  await expect(page.getByRole('heading', { name: 'Editais para você' })).toBeVisible()

  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Editais para você' })).toBeVisible()
})

test('a apresentação se usa só pelo teclado', async ({ page, browserName }) => {
  await page.goto('/')

  // No Safari do macOS, só Option+Tab passa pelos links (padrão do navegador).
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab')
  await expect(page.getByRole('link', { name: 'Pular para o conteúdo' })).toBeFocused()

  const pergunta = page.locator('summary', { hasText: 'Tem custo?' })
  await pergunta.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByText('o uso é gratuito durante o piloto')).toBeVisible()
})
