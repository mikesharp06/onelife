import { useCallback, useState, useSyncExternalStore, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, isDemo, type AccountRow, type MoneyTransactionKind, type TxnRow } from '../db/schema'
import { BANK_PROXY_URL, bankConnections, isRealBankConnection, proxyConfigured,
  REAL_BANK_SOURCE, SOURCE, syncAll, usesRealBankProxy } from '../domain/plaid'
import { getBankSession, subscribeBankSession } from '../lib/bankSession'
import { accountType, formatMoney, moneyFlow, paycheckSource, REPORTING_LABELS, type currentNetWorth, type monthlyMoney } from '../domain/money'
import { setTransactionReporting } from '../domain/bank'
import { shortDay, toLocalDay } from '../lib/time'
import { useBankConnect } from './BankConnect'
import { useToast } from './Toast'
import { Sheet } from './Sheet'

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

export function AccountsCard({ worth }: { worth?: ReturnType<typeof currentNetWorth> }) {
  const toast = useToast()
  const { connect, busy } = useBankConnect()
  const [syncing, setSyncing] = useState(false)
  const session = useSyncExternalStore(subscribeBankSession, getBankSession)
  const realAvailable = usesRealBankProxy(db)
  const configured = useLiveQuery(() => proxyConfigured(db), [session])
  const connections = useLiveQuery(async () => (await bankConnections(db)).filter((row) =>
    realAvailable ? isRealBankConnection(row) : !!row.tokenCipher), [realAvailable]) ?? []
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
  const canRefresh = (realAvailable || sandboxAvailable) && configured &&
    connections.some((row) => row.status !== 'disconnected' && row.status !== 'needs_reauth')
  const refresh = async () => {
    setSyncing(true)
    try {
      const result = await syncAll(db)
      toast({ message: result.failed ? 'Some banks didn’t refresh. Check Settings → Banks.'
        : result.synced ? 'Accounts refreshed' : 'No accounts were refreshed. Check Settings → Banks.' })
    } catch {
      toast({ message: 'Couldn’t refresh accounts. Check Settings → Banks.' })
    } finally {
      setSyncing(false)
    }
  }

  return (
    <section className="card money" aria-label="Accounts">
      <div className="spread" style={{ marginBottom: 'var(--space-3)' }}>
        <h2 style={{ margin: 0 }}>Accounts</h2>
        {canRefresh && (
          <button className="btn quiet small" onClick={refresh} disabled={syncing}>{syncing ? 'Refreshing…' : 'Refresh'}</button>
        )}
      </div>
      {!!worth?.totals.length && (
        <dl className="account-net-worth">
          <dt>Net worth</dt>
          <dd className="money-values num">
            {worth.totals.map(({ currency, value }) => <span key={currency}>{formatMoney(value, currency)}</span>)}
          </dd>
          {worth.asOf && <dd className="small soft">Latest tracked balances through {shortDay(toLocalDay(worth.asOf))}</dd>}
        </dl>
      )}
      {!isDemo() && (realAvailable
        ? <Link className="btn" to="/settings">{configured ? 'Manage bank sync in Settings' : 'Unlock bank sync in Settings'}</Link>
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

type ReportedTransaction = ReturnType<typeof monthlyMoney>['transactions'][number]

export function TransactionsCard({ txns, accountsById, children }: {
  txns: ReportedTransaction[]
  accountsById: ReadonlyMap<string, AccountRow>
  children?: ReactNode
}) {
  const [editing, setEditing] = useState<ReportedTransaction | null>(null)
  const closeEditor = useCallback(() => setEditing(null), [])
  const groups = new Map<string, ReportedTransaction[]>()
  for (const entry of txns) {
    const rows = groups.get(entry.displayDay)
    if (rows) rows.push(entry)
    else groups.set(entry.displayDay, [entry])
  }
  return (
    <section className="card" aria-label="Transactions">
      <h2>Transactions</h2>
      {children}
      {groups.size === 0 && <p className="soft">No synced transactions this month.</p>}
      {[...groups].map(([day, rows]) => (
        <div className="transaction-day" key={day}>
          <h3 className="pixel-label">{shortDay(day)}</h3>
          <ul className="entry-list">
            {rows.map((entry) => {
              const { txn, kind } = entry
              const account = accountsById.get(txn.accountId)
              const name = txn.merchant ?? txn.description
              const details = (
                <>
                  <span className="transaction-copy">
                    <span className="transaction-name">{name}</span>
                    <span className="entry-meta">
                      {account?.name ?? 'Account'} · {entry.inferredPaycheck ? 'Likely paycheck' : REPORTING_LABELS[kind]}
                      {entry.day !== txn.day && (entry.displayDay === txn.day
                        ? ` · counts in ${shortDay(entry.day)}` : ` · posted ${shortDay(txn.day)}`)}
                    </span>
                  </span>
                  <span className="num transaction-amount" data-money-flow={moneyFlow(txn.amount)}>
                    {formatMoney(txn.amount, account?.currency ?? 'XXX', true)}
                  </span>
                </>
              )
              return (
                <li key={txn.id}>
                  {kind === 'pending' ? <div className="spread transaction-row">{details}</div> : (
                    <button type="button" className="spread transaction-row transaction-edit"
                      aria-label={`Change reporting for ${name}`} onClick={() => setEditing(entry)}>
                      {details}
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      ))}
      {editing && createPortal(
        <TransactionEditor key={editing.txn.id} entry={editing} onClose={closeEditor} />,
        document.body,
      )}
    </section>
  )
}

function TransactionEditor({ entry, onClose }: { entry: ReportedTransaction; onClose: () => void }) {
  const { txn } = entry
  const [kind, setKind] = useState<MoneyTransactionKind | 'auto'>(txn.budgetKind ?? 'auto')
  const [month, setMonth] = useState<TxnRow['budgetMonth'] | 'auto'>(txn.budgetMonth ?? 'auto')
  const [rememberPaycheck, setRememberPaycheck] = useState(entry.rememberedPaycheck)
  const [saving, setSaving] = useState(false)
  const canRememberPaycheck = entry.accountType === 'depository' && !!paycheckSource(txn)
  const toast = useToast()
  async function save() {
    setSaving(true)
    try {
      const remember = canRememberPaycheck && rememberPaycheck !== entry.rememberedPaycheck ? rememberPaycheck : undefined
      await setTransactionReporting(db, txn.id, kind === 'auto' ? undefined : kind,
        month === 'auto' ? undefined : month, remember)
      onClose()
    } catch (error) {
      toast({ message: error instanceof Error ? error.message : 'Couldn’t save the transaction.' })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Sheet title="Transaction reporting" onClose={onClose}>
      <p>{txn.merchant ?? txn.description}<br />
        <span className="small soft">Posted {shortDay(txn.day)} · {formatMoney(txn.amount, entry.currency, true)}</span>
      </p>
      <form className="stack" onSubmit={(event) => { event.preventDefault(); void save() }}>
        <label className="field">
          <span className="pixel-label">Count as</span>
          <select className="select" value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>
            <option value="auto">Automatic</option>
            {(['paycheck', 'income', 'spend', 'refund', 'transfer'] as const).map((value) => (
              <option key={value} value={value}>{REPORTING_LABELS[value]}</option>
            ))}
          </select>
        </label>
        {canRememberPaycheck && (kind === 'paycheck' || entry.rememberedPaycheck) && (
          <label className="row">
            <input type="checkbox" checked={rememberPaycheck}
              onChange={(event) => setRememberPaycheck(event.target.checked)} />
            Treat matching deposits in this account as paychecks
          </label>
        )}
        <label className="field">
          <span className="pixel-label">Reporting month</span>
          <select className="select" value={month} onChange={(event) => setMonth(event.target.value as typeof month)}>
            <option value="auto">Automatic</option>
            <option value="posted">Month it posted</option>
            <option value="next">Following month</option>
          </select>
        </label>
        <button className="btn primary" type="submit" disabled={saving}>Save reporting</button>
      </form>
    </Sheet>
  )
}
