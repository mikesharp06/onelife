import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

async function shot(page: Page, name: string) {
  await page.screenshot({ path: `test-results/screens/${name}.png`, fullPage: true })
}

test('three tabs, opening on the last one used', async ({ page }) => {
  await page.goto('/')
  await expect(page).toHaveURL(/#\/health$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Health' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'OneLife home' })).toBeVisible()
  const nav = page.getByRole('navigation', { name: 'Main' })
  await expect(nav.getByRole('link')).toHaveText(['Health', 'Money', 'Fun'])
  await shot(page, 'health')
  for (const area of ['Money', 'Fun']) {
    await nav.getByRole('link', { name: area }).click()
    await expect(page.getByRole('heading', { level: 1, name: area })).toBeVisible()
    await expect(page.getByRole('region', { name: 'Goals' })).toBeVisible()
  }
  await page.goto('/#/review') // old link
  await expect(page).toHaveURL(/#\/fun$/)
})

test('style tile renders in paper and lamplight', async ({ page }) => {
  await page.goto('/#/design')
  await expect(page.getByRole('heading', { name: 'Calm pixel zine' })).toBeVisible()
  const header = page.locator('header').first()
  await header.getByRole('button', { name: 'Paper' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'paper')
  await expect(page.getByRole('radiogroup', { name: 'Sleep' })).toBeVisible()
  await page.getByRole('radio', { name: 'Sleep 5 of 5' }).click()
  await expect(page.getByRole('radio', { name: 'Sleep 5 of 5' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await shot(page, 'design-paper')
  await header.getByRole('button', { name: 'Lamplight' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'lamplight')
  await shot(page, 'design-lamplight')
  await page.getByRole('button', { name: 'Play it' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'workout goal' })).toBeVisible()
})

test('export a backup and import it back', async ({ page }) => {
  await page.goto('/#/settings')
  await expect(page.getByText('Last backup:')).toContainText('never')
  const passphrase = 'Test backup passphrase only'
  await page.getByRole('button', { name: 'Export backup' }).click()
  await page.getByLabel('Backup passphrase', { exact: true }).fill(passphrase)
  await page.getByLabel('Confirm backup passphrase').fill(passphrase)
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Save encrypted backup' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/^onelife-\d{4}-\d{2}-\d{2}\.onelife\.json$/)
  const text = await readFile((await download.path())!, 'utf8')
  const file = JSON.parse(text)
  expect(file).toMatchObject({ app: 'onelife', encrypted: 1 })
  expect(file.data).toBeUndefined()
  expect(text).not.toContain('tokenCipher')
  await expect(page.getByText('Last backup:')).toContainText('today')

  await page
    .locator('input[type=file]')
    .setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(text) })
  await page.getByLabel('Backup passphrase', { exact: true }).fill(passphrase)
  await page.getByRole('button', { name: 'Unlock backup' }).click()
  const dialog = page.getByRole('dialog', { name: 'Confirm import' })
  await expect(dialog).toContainText('records')
  await dialog.getByRole('button', { name: 'Replace with backup' }).click()
  await expect(page.getByText('Backup restored')).toBeVisible()
  await page.getByRole('button', { name: 'Undo last import' }).click()
  await expect(page.getByText('Import undone.')).toBeVisible()

  // A damaged file is refused and nothing changes.
  const bad = { ...file, ciphertext: 'invalid' }
  await page
    .locator('input[type=file]')
    .setInputFiles({
      name: 'bad.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(bad)),
    })
  await page.getByLabel('Backup passphrase', { exact: true }).fill(passphrase)
  await page.getByRole('button', { name: 'Unlock backup' }).click()
  await expect(page.getByText(/Couldn’t unlock the backup/)).toBeVisible()
})

test('works offline after the first load', async ({ page, context }) => {
  await page.goto('/')
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
  })
  await page.reload() // let the service worker control the page
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { level: 1, name: 'Health' })).toBeVisible()
  await page.goto('/#/design')
  await expect(page.getByRole('heading', { name: 'Calm pixel zine' })).toBeVisible()
  await context.setOffline(false)
})

test('Face ID lock with a virtual passkey', async ({ page, context }) => {
  const cdp = await context.newCDPSession(page)
  await cdp.send('WebAuthn.enable')
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  await page.goto('/#/settings')
  await page.getByRole('button', { name: 'Turn on Face ID lock' }).click()
  await expect(page.getByText('Face ID lock is on.')).toBeVisible()

  await page.reload()
  await expect(page.getByText('Locked for privacy.')).toBeVisible()
  await shot(page, 'lock')
  await page.getByRole('button', { name: 'Unlock with Face ID' }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()

  await page.getByRole('button', { name: 'Turn off lock' }).click()
  await expect(page.getByText('Lock removed.')).toBeVisible()
})
