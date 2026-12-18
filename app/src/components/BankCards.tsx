import { useState } from 'react'
import { Link } from 'react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, isDemo, type AccountRow, type TxnRow } from '../db/schema'
import { BANK_PROXY_URL, bankConnections, proxyConfigured,
  REAL_BANK_SOURCE, SOURCE, syncAll, usesRealBankProxy } from '../domain/plaid'
import { accountType, formatMoney, moneyFlow } from '../domain/money'
import { shortDay } from '../lib/time'
import { useBankConnect } from './BankConnect'
import { useToast } from './Toast'

const accountGroups = [
  ['depository', 'Banking'],
  ['credit', 'Credit cards'],
  ['investment', 'Investments'],
  ['loan', 'Loans'],
  ['other', 'Other accounts'],
] as const

export function since(iso?: string) {
  if (!iso) return 'never'
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`
  return `${Math.round(min / 1440)} days ago`
}

function Balance({ a }: { a: AccountRow }) {
  const type = accountType(a.type, a.subtype)
  const liability = type === 'credit' || type === 'loan'
  const v = liability || type === 'investment' ? a.ledger : (a.available ?? a.ledger)
  if (v === undefined) return <span className="entry-meta">—</span>
  return (
    <span className="num" style={{ textAlign: 'right' }}>
      {formatMoney(v, a.currency)}
      {liability && <span className="entry-meta" style={{ display: 'block' }}>{type === 'credit' ? 'card balance' : 'loan balance'}</span>}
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
  const groupedAccounts = new Map<AccountRow['type'], AccountRow[]>()
  for (const account of accounts) {
    const type = accountType(account.type, account.subtype)
    const group = groupedAccounts.get(type)
    if (group) group.push(account)
    else groupedAccounts.set(type, [account])
  }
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
      {accountGroups.map(([type, title]) => {
        const rows = groupedAccounts.get(type)
        if (!rows) return null
        return (
          <section className="account-group" key={type} aria-labelledby={`accounts-${type}`}>
            <h3 id={`accounts-${type}`}>{title}</h3>
            <ul className="entry-list">
              {rows.map((a) => (
                <li key={a.id} className="spread account-row">
                  <div className="account-copy">
                    <div>{a.name}{a.last4 && <span className="entry-meta"> ••{a.last4}</span>}</div>
                    <div className="entry-meta">{a.institution}{a.status === 'disconnected' ? ' · disconnected' : ''}</div>
                  </div>
                  <Balance a={a} />
                </li>
              ))}
            </ul>
          </section>
        )
      })}
      {sandboxAvailable && configured && (
        <div className="spread" style={{ marginTop: 'var(--space-3)' }}>
          <button className="btn" onClick={() => connect()} disabled={busy}>{busy ? 'Opening…' : 'Connect a Sandbox bank'}</button>
          {connections.length > 0 && <span className="small soft">synced {since(lastSync)}</span>}
        </div>
      )}
    </section>
  )
}

export function TransactionsCard({ txns, accountsById }: { txns: TxnRow[]; accountsById: ReadonlyMap<string, AccountRow> }) {
  const groups = new Map<string, TxnRow[]>()
  for (const txn of txns) {
    const rows = groups.get(txn.day)
    if (rows) rows.push(txn)
    else groups.set(txn.day, [txn])
  }
  return (
    <section className="card" aria-label="Transactions">
      <h2>Transactions</h2>
      {groups.size === 0 && <p className="soft">No synced transactions this month.</p>}
      {[...groups].map(([day, rows]) => (
        <div className="transaction-day" key={day}>
          <h3 className="pixel-label">{shortDay(day)}</h3>
          <ul className="entry-list">
            {rows.map((txn) => {
              const account = accountsById.get(txn.accountId)
              return (
                <li key={txn.id} className="spread transaction-row">
                  <span className="transaction-copy">
                    <span className="transaction-name">{txn.merchant ?? txn.description}</span>
                    <span className="entry-meta">
                      {account?.name ?? 'Account'}{txn.category ? ` · ${txn.category}` : ''}{txn.status === 'pending' ? ' · pending' : ''}
                    </span>
                  </span>
                  <span className="num transaction-amount" data-money-flow={moneyFlow(txn.amount)}>
                    {formatMoney(txn.amount, account?.currency ?? 'XXX', true)}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      ))}
    </section>
  )
}
