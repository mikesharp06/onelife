import { expect, test } from '@playwright/test'

const PROXY = 'https://proxy.test'
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, x-onelife-key', 'access-control-allow-methods': 'POST, OPTIONS' }

test('connect a bank (fake proxy and Plaid) and see balances and transactions', async ({ page }) => {
  const seen: string[] = []
  await page.clock.setFixedTime(new Date('2026-12-17T18:00:00Z'))
  await page.addInitScript(() => localStorage.setItem('onelife.demo', '1'))
  await page.route(`${PROXY}/**`, async (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    const path = new URL(req.url()).pathname.replace(/^\/sandbox/, '')
    seen.push(path)
    const body: Record<string, unknown> =
      path === '/link-token' ? { link_token: 'link-sandbox-1' }
      : path === '/exchange' ? { access_token: 'access-sandbox-1', item_id: 'item1' }
      : path === '/sync' ? { added: [
          { transaction_id: 't1', account_id: 'a1', amount: 12.5, date: '2026-12-16', name: 'Corner Cafe', merchant_name: 'Corner Cafe', pending: false, personal_finance_category: { primary: 'FOOD_AND_DRINK' } },
          { transaction_id: 't2', account_id: 'a1', amount: -1500, date: '2026-12-15', name: 'Example Works', pending: false, personal_finance_category: { primary: 'OTHER' } },
          { transaction_id: 't3', account_id: 'a1', amount: 47, date: '2026-11-22', name: 'November Grocer', pending: false },
          { transaction_id: 't4', account_id: 'a1', amount: -1250, date: '2026-11-25', name: 'Example Works', pending: false, personal_finance_category: { primary: 'OTHER' } },
          { transaction_id: 't5', account_id: 'a1', amount: -40, date: '2026-12-05', name: 'Uncategorized deposit', pending: false },
        ], modified: [], removed: [], next_cursor: 'c1', has_more: false }
      : path === '/accounts' ? { accounts: [
          { account_id: 'a1', name: 'Checking', mask: '4321', type: 'depository', subtype: 'checking', balances: { available: 2345.67, current: 2400, iso_currency_code: 'USD' } },
          { account_id: 'a2', name: 'Savings', type: 'depository', balances: { available: 400, current: 400, iso_currency_code: 'USD' } },
          { account_id: 'c1', name: 'Cashback Card', mask: '9876', type: 'credit', subtype: 'credit card', balances: { available: null, current: 210.4, iso_currency_code: 'USD' } },
          { account_id: 'c2', name: 'Travel Card', type: 'credit', balances: { available: null, current: 70, iso_currency_code: 'USD' } },
          { account_id: 'i1', name: 'Brokerage', type: 'other', subtype: 'brokerage', balances: { available: 100, current: 3600, iso_currency_code: 'USD' } },
        ] }
      : {}
    return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  })
  // Stand-in for Plaid's sign-in window: succeeds at once.
  await page.route('https://cdn.plaid.com/**', (route) =>
    route.fulfill({ contentType: 'text/javascript', body: `window.Plaid = { create: (o) => ({ open: () => setTimeout(() => o.onSuccess('public-sandbox-1', { institution: { name: 'Test Bank' } }), 10), destroy: () => {} }) }` }))

  await page.goto('/#/settings')
  const banks = page.getByRole('region', { name: 'Banks' })
  await banks.getByLabel('Sandbox app key').fill('a'.repeat(64))
  await banks.getByRole('button', { name: 'Save' }).click()
  await banks.getByRole('button', { name: 'Connect a Sandbox bank' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Connected Test Bank' })).toBeVisible()
  await expect(banks.getByText(/connected · synced just now/)).toBeVisible()
  expect(seen).toEqual(['/link-token', '/exchange', '/sync', '/accounts'])

  await page.goto('/#/money')
  const views = page.getByRole('navigation', { name: 'Money views' })
  const netWorth = page.getByRole('region', { name: 'Net worth' })
  await expect(netWorth.getByText('$6,119.60')).toBeVisible()
  await views.getByRole('link', { name: 'Accounts' }).click()
  const accounts = page.getByRole('region', { name: 'Accounts' })
  const banking = accounts.getByRole('region', { name: 'Banking' })
  const creditCards = accounts.getByRole('region', { name: 'Credit cards' })
  const investments = accounts.getByRole('region', { name: 'Investments' })
  await expect(banking.getByText('$2,345.67')).toBeVisible()
  await expect(banking.getByText('Savings', { exact: true })).toBeVisible()
  await expect(creditCards.getByText('$210.40')).toBeVisible()
  await expect(creditCards.getByText('Travel Card')).toBeVisible()
  await expect(investments.getByText('$3,600.00')).toBeVisible()
  await views.getByRole('link', { name: 'Ledger' }).click()
  const txns = page.getByRole('region', { name: 'Transactions' })
  await expect(txns.getByText('Corner Cafe')).toBeVisible()
  await expect(txns.getByText('+$1,500.00')).toHaveCSS('color', 'rgb(145, 230, 173)')
  await expect(txns.getByText('-$12.50')).toHaveCSS('color', 'rgb(255, 154, 157)')
  await expect(txns.getByText('November Grocer')).toHaveCount(0)
  const overview = page.getByRole('region', { name: 'Monthly overview' })
  await expect(overview.locator('dt')).toHaveText(['Income', 'Spend', 'Savings'])
  await expect(overview.getByText('Income', { exact: true }).locator('+ dd')).toHaveText('$2,790.00')
  await expect(overview.locator('.money-values').getByText('$12.50', { exact: true })).toHaveCSS('color', 'rgb(255, 154, 157)')
  await expect(txns.getByRole('button', { name: 'Change reporting for Example Works' }).filter({ hasText: 'posted Nov 25' }))
    .toContainText('Likely paycheck')
  await expect(page.getByText(/1 transaction needs review/)).toBeVisible()
  await txns.getByRole('button', { name: 'Change reporting for Uncategorized deposit' }).click()
  const editor = page.getByRole('dialog', { name: 'Transaction reporting' })
  await editor.getByLabel('Count as').selectOption('transfer')
  await editor.getByRole('button', { name: 'Save reporting' }).click()
  await expect(overview.getByText('Income', { exact: true }).locator('+ dd')).toHaveText('$2,750.00')

  const monthNav = page.getByRole('navigation', { name: 'Browse months' })
  const monthHeading = monthNav.getByRole('heading', { name: 'December 2026' })
  await monthHeading.evaluate((heading) => heading.scrollIntoView({ block: 'center' }))
  const box = (await monthHeading.boundingBox())!
  const cdp = await page.context().newCDPSession(page)
  const x = Math.round(box.x + box.width / 2)
  const y = Math.round(box.y + box.height / 2)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 72, y }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(monthNav.getByRole('heading', { name: 'November 2026' })).toBeVisible()
  await expect(txns.getByText('November Grocer')).toBeVisible()
  await expect(txns.getByText('Corner Cafe')).toHaveCount(0)
  await expect(txns.getByText('Example Works')).toHaveCount(0)
  await expect(overview.locator('dt')).toHaveText(['Income', 'Spend', 'Savings'])
  await expect(overview.locator('dd').nth(0)).toHaveText('—')
  await expect(overview.locator('dd').nth(1)).toHaveText('$47.00')
  await expect(overview.getByText(/Partial history/)).toBeVisible()
  await views.getByRole('link', { name: 'Overview' }).click()
  await expect(netWorth.getByText('$6,119.60')).toBeVisible()
  const year = page.getByRole('region', { name: '2026 year to date' })
  await expect(year.locator('dt').filter({ hasText: /^Income$/ }).locator('+ dd')).toHaveText('$2,750.00')
  await expect(year.locator('dt').filter({ hasText: /^Spend$/ }).locator('+ dd')).toHaveText('$59.50')
  const november = year.getByRole('button', { name: /November 2026,.*Spend \$47/ })
  await expect(november).toHaveAttribute('aria-pressed', 'true')
  await year.getByRole('button', { name: /December 2026,/ }).click()
  await expect(monthHeading).toBeVisible()
  await november.click()
  await expect(page).toHaveURL(/money\?month=2026-11$/)
  await expect(page.getByRole('region', { name: 'Goals' })).toHaveCount(0)
  await monthNav.getByRole('button', { name: 'Next month' }).click()
  await expect(monthHeading).toBeVisible()
  await expect(overview.getByText(/Partial history/)).toHaveCount(0)
  await page.screenshot({ path: 'test-results/screens/money-bank.png', fullPage: true })

  await page.goto('/#/settings')
  await banks.getByRole('button', { name: 'Disconnect' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete them' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Disconnected Test Bank' })).toBeVisible()
  expect(seen.at(-1)).toBe('/remove')
})

test('live bank flow authorizes the owner and uses an opaque connection ID', async ({ page }) => {
  const proxy = 'https://real-proxy.test'
  const id = '00000000-0000-4000-8000-000000000001'
  const authCors = { ...cors, 'access-control-allow-headers': 'content-type, x-onelife-key, authorization' }
  const payloads: Record<string, unknown>[] = []
  const now = new Date('2026-12-17T18:00:00Z')
  await page.clock.setFixedTime(now)
  await page.route(proxy + '/**', async (route) => {
    const req = route.request()
    const headers = req.headers()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: authCors })
    const path = new URL(req.url()).pathname
    let body: Record<string, unknown>
    if (path === '/bank/session') {
      expect(headers['x-onelife-key']).toBe('a'.repeat(64))
      body = { session: 'fixture-session', expires_at: Math.floor(now.getTime() / 1000) + 1800 }
    } else {
      expect(headers.authorization).toBe('Bearer fixture-session')
      expect(headers['x-onelife-key']).toBeUndefined()
      const payload = req.postDataJSON()
      payloads.push(payload)
      if (path === '/bank/connections') body = { connections: [] }
      else if (path === '/bank/link-token') body = { link_token: 'link-production-fixture' }
      else if (path === '/bank/exchange') body = { connection_id: id }
      else if (path === '/bank/sync') body = {
        added: payload.cursor ? [
          { transaction_id: 'pay', account_id: 'acct', amount: -750, date: '2026-12-15', name: 'Fixture direct deposit', pending: false,
            personal_finance_category: { primary: 'TRANSFER_IN', detailed: 'TRANSFER_IN_ACCOUNT_TRANSFER' } },
        ] : [], modified: [], removed: [], next_cursor: 'visible-cursor', has_more: false,
      }
      else if (path === '/bank/accounts') body = { accounts: [
        { account_id: 'acct', name: 'Live fixture checking', type: 'depository', subtype: 'checking',
          balances: { available: 120, current: 120, iso_currency_code: 'USD' } },
      ] }
      else if (path === '/bank/remove') body = { removed: true }
      else throw new Error('Unexpected endpoint ' + path)
    }
    return route.fulfill({ status: 200, json: body, headers: authCors })
  })
  await page.route('https://cdn.plaid.com/**', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `window.Plaid = { create: (o) => ({ open: () => setTimeout(() => o.onSuccess('public-production-fixture', { institution: { name: 'SoFi' } }), 10), destroy: () => {} }) }`,
  }))

  await page.goto('/#/settings')
  const banks = page.getByRole('region', { name: 'Banks' })
  await expect(banks.getByRole('button', { name: 'Connect a real bank' })).toHaveCount(0)
  await banks.getByLabel('Owner key').fill('a'.repeat(64))
  await banks.getByRole('button', { name: 'Unlock bank sync' }).click()
  await banks.getByRole('button', { name: 'Connect a real bank' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Connected SoFi' })).toBeVisible()
  await page.goto('/#/money?view=accounts')
  const accounts = page.getByRole('region', { name: 'Accounts' })
  await expect(accounts.getByText('Live fixture checking')).toBeVisible()
  await accounts.getByRole('button', { name: 'Refresh' }).click()
  await page.getByRole('navigation', { name: 'Money views' }).getByRole('link', { name: 'Overview' }).click()
  const overview = page.getByRole('region', { name: 'Monthly overview' })
  await expect(overview.getByText('Income', { exact: true }).locator('+ dd')).toHaveText('$750.00')
  await page.goto('/#/settings')
  await banks.getByRole('button', { name: 'Import bank CSV' }).click()
  const importDialog = page.getByRole('dialog', { name: 'Import bank transactions' })
  await importDialog.getByLabel('Bank CSV file').setInputFiles({
    name: 'SoFi-Checking.csv', mimeType: 'text/csv',
    buffer: Buffer.from('Date,Description,Type,Amount,Current balance,Status\n2026-11-03,Example prior deposit,ACH,80.00,110.00,Posted\n2026-12-15,Example payroll,ACH,750.00,860.00,Posted'),
  })
  await expect(importDialog.getByText('1 transaction to add')).toBeVisible()
  await expect(importDialog.getByText('1 already synced by Plaid')).toBeVisible()
  await importDialog.getByRole('button', { name: 'Import transactions' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Imported 1 transaction.' })).toBeVisible()
  await page.goto('/#/money?month=2026-11&view=ledger')
  await expect(page.getByRole('region', { name: 'Transactions' }).getByText('Example prior deposit')).toBeVisible()
  await page.goto('/#/settings')
  await banks.getByRole('button', { name: 'Disconnect' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete them' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Disconnected SoFi' })).toBeVisible()
  expect(payloads.filter((payload) => payload.connection_id === id)).toHaveLength(5)
  expect(payloads.every((payload) => !('access_token' in payload))).toBe(true)
})
