import { expect, test } from '@playwright/test'

const PROXY = 'https://proxy.test'
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type, x-onelife-key', 'access-control-allow-methods': 'POST, OPTIONS' }

test('connect a bank (fake proxy and Plaid) and see balances and transactions', async ({ page }) => {
  const seen: string[] = []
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
          { transaction_id: 't2', account_id: 'a1', amount: -1500, date: '2026-12-15', name: 'Payroll', merchant_name: null, pending: false },
        ], modified: [], removed: [], next_cursor: 'c1', has_more: false }
      : path === '/accounts' ? { accounts: [
          { account_id: 'a1', name: 'Checking', mask: '4321', type: 'depository', subtype: 'checking', balances: { available: 2345.67, current: 2400, iso_currency_code: 'USD' } },
          { account_id: 'c1', name: 'Card', mask: '9876', type: 'credit', subtype: 'credit card', balances: { available: null, current: 210.4, iso_currency_code: 'USD' } },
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
  const accounts = page.getByRole('region', { name: 'Accounts' })
  await expect(accounts.getByText('$2,345.67')).toBeVisible()
  await expect(accounts.getByText('$210.40')).toBeVisible()
  const txns = page.getByRole('region', { name: 'Transactions' })
  await expect(txns.getByText('Corner Cafe')).toBeVisible()
  await expect(txns.getByText('+$1,500.00')).toBeVisible()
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
  await page.route(proxy + '/**', async (route) => {
    const req = route.request()
    const headers = req.headers()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: authCors })
    const path = new URL(req.url()).pathname
    let body: Record<string, unknown>
    if (path === '/bank/session') {
      expect(headers['x-onelife-key']).toBe('a'.repeat(64))
      body = { session: 'fixture-session', expires_at: Math.floor(Date.now() / 1000) + 1800 }
    } else {
      expect(headers.authorization).toBe('Bearer fixture-session')
      expect(headers['x-onelife-key']).toBeUndefined()
      const payload = req.postDataJSON()
      payloads.push(payload)
      if (path === '/bank/connections') body = { connections: [] }
      else if (path === '/bank/link-token') body = { link_token: 'link-production-fixture' }
      else if (path === '/bank/exchange') body = { connection_id: id }
      else if (path === '/bank/sync') body = {
        added: [], modified: [], removed: [], next_cursor: 'visible-cursor', has_more: false,
      }
      else if (path === '/bank/accounts') body = { accounts: [
        { account_id: 'acct', name: 'Live fixture checking', type: 'depository',
          balances: { available: 120, current: 120, iso_currency_code: 'USD' } },
      ] }
      else if (path === '/bank/remove') body = { removed: true }
      else throw new Error('Unexpected endpoint ' + path)
    }
    return route.fulfill({ status: 200, json: body, headers: authCors })
  })
  await page.route('https://cdn.plaid.com/**', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `window.Plaid = { create: (o) => ({ open: () => setTimeout(() => o.onSuccess('public-production-fixture', { institution: { name: 'Live Fixture Bank' } }), 10), destroy: () => {} }) }`,
  }))

  await page.goto('/#/settings')
  const banks = page.getByRole('region', { name: 'Banks' })
  await expect(banks.getByRole('button', { name: 'Connect a real bank' })).toHaveCount(0)
  await banks.getByLabel('Owner key').fill('a'.repeat(64))
  await banks.getByRole('button', { name: 'Unlock bank sync' }).click()
  await banks.getByRole('button', { name: 'Connect a real bank' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Connected Live Fixture Bank' })).toBeVisible()
  await page.goto('/#/money')
  await expect(page.getByRole('region', { name: 'Accounts' }).getByText('Live fixture checking')).toBeVisible()
  await page.goto('/#/settings')
  await banks.getByRole('button', { name: 'Disconnect' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Delete them' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'Disconnected Live Fixture Bank' })).toBeVisible()
  expect(payloads.filter((payload) => payload.connection_id === id)).toHaveLength(3)
  expect(payloads.every((payload) => !('access_token' in payload))).toBe(true)
})
