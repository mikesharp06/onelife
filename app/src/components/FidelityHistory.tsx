import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/schema'
import { importFidelityHistory, previewFidelityHistory } from '../domain/bank'
import { fidelityStatementMonths, isFidelityInvestment, parseFidelityBalances } from '../domain/fidelityHistory'
import { formatMoney } from '../domain/money'
import { Sheet } from './Sheet'
import { useToast } from './Toast'

export function FidelityHistoryImport() {
  const available = useLiveQuery(() => db.account.filter(isFidelityInvestment).first(), [])
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<{ balances: ReturnType<typeof parseFidelityBalances>;
    plan: Awaited<ReturnType<typeof previewFidelityHistory>> }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const close = () => {
    setOpen(false)
    setPreview(undefined)
    setError('')
  }

  async function pick(file: File) {
    setBusy(true)
    setPreview(undefined)
    setError('')
    try {
      if (file.size > 100_000) throw new Error('Choose a Fidelity balance CSV smaller than 100 KB.')
      const balances = parseFidelityBalances(await file.text())
      setPreview({ balances, plan: await previewFidelityHistory(db, balances) })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Couldn’t read this file.')
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    if (!preview || !preview.plan.toSave.length) return
    setBusy(true)
    try {
      const count = await importFidelityHistory(db, preview.balances)
      toast({ message: count ? `Saved ${count} Fidelity balances.` : 'These Fidelity balances are already saved.' })
      close()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Couldn’t save these balances.')
    } finally {
      setBusy(false)
    }
  }

  if (!available && !open) return null
  return (
    <div className="btn-row" style={{ marginTop: 'var(--space-2)' }}>
      <button className="btn" type="button" onClick={() => setOpen(true)}>Import Fidelity balances</button>
      {open && (
        <Sheet title="Import Fidelity balances" onClose={() => { if (!busy) close() }}>
          <p className="small soft">Choose the CSV prepared from your Fidelity statement summaries. OneLife matches the balances to your linked investments on this device.</p>
          <form className="stack" onSubmit={(event) => { event.preventDefault(); void save() }}>
            <label className="field">
              Fidelity balance CSV
              <input className="input" type="file" accept=".csv,text/csv" disabled={busy} onChange={(event) => {
                const file = event.currentTarget.files?.[0]
                if (file) void pick(file)
              }} />
            </label>
            {preview && <p className="small" role="status">{preview.plan.toSave.length} balances to save from {preview.plan.months} months and {preview.plan.accounts} accounts.</p>}
            {error && <p role="alert">{error}</p>}
            <button className="btn primary" disabled={busy || !preview?.plan.toSave.length}>Save balance history</button>
          </form>
        </Sheet>
      )}
    </div>
  )
}

export function FidelityBalanceHistory() {
  const months = useLiveQuery(async () => fidelityStatementMonths(await db.balanceSnapshot
    .filter((row) => row.source === 'fidelity-statement').toArray()), []) ?? []
  if (!months.length) return null
  return (
    <section className="card money" aria-label="Fidelity balance history">
      <h2>Fidelity balance history</h2>
      <p className="small soft">Month-end values for the accounts included in each statement.</p>
      <ul className="entry-list money-trends-list">
        {months.map(({ day, value, accounts }) => (
          <li className="spread" key={day}>
            <span>
              <time dateTime={day}>{new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', {
                month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
              })}</time>
              <span className="entry-meta" style={{ display: 'block' }}>{accounts} {accounts === 1 ? 'account' : 'accounts'}</span>
            </span>
            <strong className="num">{formatMoney(value)}</strong>
          </li>
        ))}
      </ul>
    </section>
  )
}
