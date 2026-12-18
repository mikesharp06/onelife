import { useState } from 'react'
import { Link } from 'react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, isDemo, type AccountRow, type TxnRow } from '../db/schema'
import { accountsByInstitution, BANK_PROXY_URL, bankConnections, proxyConfigured,
  REAL_BANK_SOURCE, SOURCE, syncAll, usesRealBankProxy } from '../domain/plaid'
import { shortDay } from '../lib/time'
import { useBankConnect } from './BankConnect'
import { useToast } from './Toast'

const usd = (n: number, cents = true) =>
  n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })

export function since(iso?: string) {
  if (!iso) return 'never'
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`
  return `${Math.round(min / 1440)} days ago`
}

function Balance({ a }: { a: AccountRow }) {
  const v = a.type === 'credit' ? a.ledger : (a.available ?? a.ledger)
  if (v === undefined) return <span className="entry-meta">—</span>
  return (
    <span className="num" style={{ textAlign: 'right' }}>
      {usd(v)}
      {a.type === 'credit' && <span className="entry-meta" style={{ display: 'block' }}>card balance</span>}
    </span>
  )
}

export function AccountsCard() {
  const toast = useToast()
  const { connect, busy } = useBankConnect()
  const [syncing, setSyncing] = useState(false)
  const configured = useLiveQuery(() => proxyConfigured(db), [])
  const connections = useLiveQuery(async () => (await bankConnections(db)).filter((row) => !!row.tokenCipher), []) ?? []
  const accounts = useLiveQuery(() => db.account.where('source').anyOf('plaid', SOURCE, REAL_BANK_SOURCE).toArray(), []) ?? []
  if (configured === undefined) return null

  const sandboxAvailable = isDemo() && !!BANK_PROXY_URL
  const lastSync = connections.map((c) => c.lastSyncAt).filter(Boolean).sort().at(-1)
  const refresh = async () => {
    setSyncing(true)
    const r = await syncAll(db)
    setSyncing(false)
    toast({ message: r.failed ? 'Some banks didn’t refresh. Check Settings → Banks.' : 'Up to date' })
  }

  return (
    <section className="card money" aria-label="Accounts">
      <div className="spread" style={{ marginBottom: 'var(--space-3)' }}>
        <h2 style={{ margin: 0 }}>Accounts</h2>
        {sandboxAvailable && configured && connections.length > 0 && (
          <button className="btn quiet small" onClick={refresh} disabled={syncing}>{syncing ? 'Refreshing…' : 'Refresh'}</button>
        )}
      </div>
      {!isDemo() && (usesRealBankProxy(db)
        ? <Link className="btn" to="/settings">Manage bank sync in Settings</Link>
        : <p className="soft">Real-bank sync is paused. Saved balances are from the last refresh.</p>)}
      {sandboxAvailable && !configured && <Link className="btn" to="/settings">Set up Sandbox in Settings</Link>}
      {sandboxAvailable && configured && connections.filter((c) => c.status === 'needs_reauth').map((c) => (
        <div key={c.provider} className="spread" style={{ marginBottom: 'var(--space-3)' }}>
          <span>{c.label} needs you to sign in again.</span>
          <button className="btn small" onClick={() => connect(c.provider)} disabled={busy}>Reconnect</button>
        </div>
      ))}
      {[...accountsByInstitution(accounts)].map(([inst, rows]) => (
        <div key={inst} style={{ marginBottom: 'var(--space-3)' }}>
          <span className="pixel-label">{inst}</span>
          <ul className="entry-list">
            {rows.map((a) => (
              <li key={a.id} className="spread" style={{ minHeight: 44 }}>
                <span>{a.name}{a.last4 && <span className="entry-meta"> ••{a.last4}</span>}
                  {a.status === 'disconnected' && <span className="entry-meta"> · disconnected</span>}
                </span>
                <Balance a={a} />
              </li>
            ))}
          </ul>
        </div>
      ))}
      {sandboxAvailable && configured && (
        <div className="spread" style={{ marginTop: 'var(--space-3)' }}>
          <button className="btn" onClick={() => connect()} disabled={busy}>{busy ? 'Opening…' : 'Connect a Sandbox bank'}</button>
          {connections.length > 0 && <span className="small soft">synced {since(lastSync)}</span>}
        </div>
      )}
    </section>
  )
}

export function TransactionsCard() {
  const txns = useLiveQuery(() => db.txn.orderBy('day').reverse().limit(25).toArray(), []) ?? []
  const names = useLiveQuery(async () => new Map((await db.account.toArray()).map((a) => [a.id, a.name])), []) ?? new Map<string, string>()
  if (txns.length === 0) return null
  return (
    <section className="card" aria-label="Transactions">
      <h2>Transactions</h2>
      <ul className="entry-list">
        {txns.map((t: TxnRow) => (
          <li key={t.id} className="spread" style={{ minHeight: 44, gap: 'var(--space-3)' }}>
            <span style={{ minWidth: 0 }}>
              <span style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.merchant ?? t.description}</span>
              <span className="entry-meta">
                {shortDay(t.day)} · {names.get(t.accountId) ?? 'Account'}{t.category ? ` · ${t.category}` : ''}{t.status === 'pending' ? ' · pending' : ''}
              </span>
            </span>
            <span className="num" style={{ whiteSpace: 'nowrap', color: t.amount > 0 ? 'var(--money)' : undefined }}>
              {t.amount > 0 ? '+' : ''}{usd(Math.abs(t.amount))}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
