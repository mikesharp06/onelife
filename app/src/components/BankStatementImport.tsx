import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db/schema'
import { importBankStatement, previewBankStatementImport } from '../domain/bank'
import { matchesBankStatement, parseBankStatement, statementInstitution, type BankStatement } from '../domain/bankStatement'
import { Sheet } from './Sheet'
import { useToast } from './Toast'

export function BankStatementImport() {
  const toast = useToast()
  const accounts = useLiveQuery(() => db.account.filter((account) => !!statementInstitution(account)).toArray(), []) ?? []
  const [open, setOpen] = useState(false)
  const [statement, setStatement] = useState<BankStatement>()
  const [accountId, setAccountId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const eligible = statement ? accounts.filter((account) => matchesBankStatement(account, statement)) : []
  const target = eligible.find((account) => account.id === accountId)
  const preview = useLiveQuery(async () => {
    if (!statement || !target) return
    const identity = { statement, accountId: target.id }
    try {
      return { ...identity, plan: await previewBankStatementImport(db, target.id, statement), error: undefined }
    } catch {
      return { ...identity, plan: undefined, error: 'Couldn’t preview this import. Check that the account is still linked.' }
    }
  }, [statement, target?.id])
  const currentPreview = preview?.statement === statement && preview?.accountId === target?.id ? preview : undefined
  const plan = currentPreview?.plan

  function close() {
    setStatement(undefined)
    setAccountId('')
    setError('')
    setOpen(false)
  }

  async function readFile(file: File) {
    setBusy(true)
    setStatement(undefined)
    setAccountId('')
    setError('')
    try {
      if (file.size > 2_000_000) throw new Error('Choose a CSV file smaller than 2 MB.')
      const parsed = await parseBankStatement(await file.text(), file.name)
      const matching = accounts.filter((account) => matchesBankStatement(account, parsed))
      setStatement(parsed)
      if (matching.length === 1 && parsed.institution !== 'Citi') setAccountId(matching[0].id)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Couldn’t read this CSV.')
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    if (!statement || !target || !plan?.toAdd.length) return
    setBusy(true)
    setError('')
    try {
      const count = await importBankStatement(db, target.id, statement)
      toast({ message: count ? `Imported ${count} ${count === 1 ? 'transaction' : 'transactions'}.` : 'No new transactions to import.' })
      close()
    } catch {
      setError('Couldn’t import the file. Check that this account is still linked and try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!accounts.length && !open) return null
  return (
    <>
      <hr className="hr" />
      <button className="btn" type="button" onClick={() => setOpen(true)}>Import bank CSV</button>
      {open && (
        <Sheet title="Import bank transactions" onClose={() => { if (!busy) close() }}>
          <p className="small soft">Add older transactions from SoFi, Capital One, or Citi. The file is processed on this device. Plaid continues to update recent activity and balances.</p>
          <form className="stack" onSubmit={(event) => { event.preventDefault(); void save() }}>
            <label className="field">
              Bank CSV file
              <input className="input" type="file" accept=".csv,text/csv" disabled={busy} onChange={(event) => {
                const file = event.currentTarget.files?.[0]
                if (file) void readFile(file)
              }} />
            </label>
            {statement && (eligible.length ? (
              <label className="field">
                Import into
                <select className="select" value={accountId} onChange={(event) => setAccountId(event.target.value)} disabled={busy}>
                  <option value="">Choose a linked account</option>
                  {eligible.map((account) => (
                    <option key={account.id} value={account.id}>{account.name}{account.last4 ? ` ••${account.last4}` : ''}</option>
                  ))}
                </select>
              </label>
            ) : <p role="status">No linked {statement.institution} account matches this file.</p>)}
            {statement && plan && (
              <div className="small" aria-live="polite">
                <strong>{plan.toAdd.length} {plan.toAdd.length === 1 ? 'transaction' : 'transactions'} to add</strong>
                {plan.synced > 0 && <div>{plan.synced} already synced by Plaid</div>}
                {plan.repeated > 0 && <div>{plan.repeated} already imported</div>}
                {plan.afterCutoff > 0 && <div>{plan.afterCutoff} unmatched rows within the Plaid date range will be skipped.</div>}
                {statement.skipped > 0 && <div>{statement.skipped} unposted rows will be skipped.</div>}
              </div>
            )}
            {(error || currentPreview?.error) && <p role="alert">{error || currentPreview?.error}</p>}
            <button className="btn primary" disabled={busy || !target || !plan?.toAdd.length}>Import transactions</button>
          </form>
        </Sheet>
      )}
    </>
  )
}
