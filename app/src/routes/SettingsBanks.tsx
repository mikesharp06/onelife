import { useState, useSyncExternalStore } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, isDemo } from '../db/schema'
import { BANK_PROXY_URL, bankConnections, BankError, disconnect, isRealBankConnection,
  proxyConfigured, restoreRealConnections, saveProxySettings, syncAll, syncConnection, usesRealBankProxy } from '../domain/plaid'
import { endBankSession, getBankSession, startBankSession, subscribeBankSession } from '../lib/bankSession'
import { useBankConnect } from '../components/BankConnect'
import { since } from '../components/BankCards'
import { Sheet } from '../components/Sheet'
import { BankStatementImport } from '../components/BankStatementImport'
import { FidelityHistoryImport } from '../components/FidelityHistory'
import { useToast } from '../components/Toast'

const STATUS: Record<string, string> = { connected: 'connected', error: 'last refresh failed', needs_reauth: 'needs sign-in', disconnected: 'disconnected' }

export function Banks() {
  const toast = useToast()
  const { connect, busy } = useBankConnect()
  const configured = useLiveQuery(() => proxyConfigured(db), [])
  const connections = useLiveQuery(() => bankConnections(db), []) ?? []
  const [editing, setEditing] = useState(false)
  const sandboxAvailable = isDemo() && !!BANK_PROXY_URL
  const realAvailable = usesRealBankProxy(db)
  const session = useSyncExternalStore(subscribeBankSession, getBankSession)
  const [key, setKey] = useState('')
  const [unlocking, setUnlocking] = useState(false)
  const [removing, setRemoving] = useState<{ provider: string; label: string } | null>(null)

  const save = async () => {
    try {
      await saveProxySettings(db, key)
      setKey('')
      setEditing(false)
      toast({ message: 'Bank proxy saved' })
    } catch (e) {
      toast({ message: e instanceof BankError ? e.message : 'Couldn’t save that.' })
    }
  }
  const remove = async (keep: boolean) => {
    if (!removing) return
    try {
      const r = await disconnect(db, removing.provider, keep)
      setRemoving(null)
      toast({ message: r.revoked ? `Disconnected ${removing.label}` : `Removed here. Check ${removing.label} in Plaid Portal.` })
    } catch (error) {
      toast({ message: error instanceof Error ? error.message : 'Couldn’t disconnect. Try again in a moment.' })
    }
  }

  const unlockRealBanks = async () => {
    setUnlocking(true)
    try {
      await startBankSession(key)
      await restoreRealConnections(db)
      toast({ message: 'Bank sync unlocked for 30 minutes.' })
    } catch (error) {
      endBankSession()
      toast({ message: error instanceof Error ? error.message : 'Couldn’t unlock bank sync.' })
    } finally {
      setKey('')
      setUnlocking(false)
    }
    if (getBankSession()) {
      try {
        const result = await syncAll(db, true)
        if (result.failed) toast({ message: 'Some banks didn’t refresh. Check Settings → Banks.' })
      } catch {
        toast({ message: 'Couldn’t refresh accounts. Try Refresh in Money.' })
      }
    }
  }

  return (
    <section className="card money" id="banks" aria-label="Banks">
      <h2>Banks</h2>
      {!realAvailable && <p className="small soft" style={{ marginTop: 0 }}>
        Real-bank sync is paused. Previously downloaded balances and transactions are still on this device.
        To revoke an existing connection, visit <a href="https://my.plaid.com/" target="_blank" rel="noreferrer">Plaid Portal</a>.
      </p>}
      {realAvailable && !session && (
        <form onSubmit={(event) => { event.preventDefault(); void unlockRealBanks() }}>
          <p className="small soft">Use your OneLife owner key to unlock read-only bank sync for 30 minutes.</p>
          <label className="field">
            Owner key
            <input className="input wide" type="password" autoCapitalize="off" autoComplete="off"
              value={key} onChange={(event) => setKey(event.target.value)} disabled={unlocking} />
          </label>
          <button className="btn primary" type="submit" disabled={!key || unlocking}>Unlock bank sync</button>
        </form>
      )}
      {realAvailable && session && (
        <div className="btn-row">
          <button className="btn" onClick={() => connect()} disabled={busy || unlocking}>Connect a real bank</button>
          <button className="btn quiet" onClick={endBankSession} disabled={busy || unlocking}>Lock bank sync</button>
        </div>
      )}

      {sandboxAvailable && configured && !editing && (
        <div className="spread">
          <span className="small" style={{ overflowWrap: 'anywhere' }}>Sandbox proxy: {BANK_PROXY_URL}</span>
          <button className="btn quiet small" onClick={() => setEditing(true)}>Change key</button>
        </div>
      )}
      {sandboxAvailable && (!configured || editing) && (
        <form onSubmit={(e) => { e.preventDefault(); save() }}>
          <div className="field" style={{ marginTop: 'var(--space-3)' }}>
            <label className="pixel-label" htmlFor="bank-key">Sandbox app key</label>
            <input id="bank-key" className="input wide" type="password" autoCapitalize="off" autoComplete="off" value={key}
              onChange={(e) => setKey(e.target.value)} />
            <span className="small soft">Stored encrypted on this phone, never in backups.</span>
          </div>
          <div className="btn-row" style={{ marginTop: 'var(--space-3)' }}>
            <button className="btn primary" type="submit" disabled={!key}>Save</button>
            {editing && <button className="btn quiet" type="button" onClick={() => setEditing(false)}>Cancel</button>}
          </div>
        </form>
      )}

      {(connections.length > 0 || (sandboxAvailable && configured)) && (
        <>
          <hr className="hr" />
          {connections.length === 0 && <p className="soft small">No banks connected yet.</p>}
          <ul className="entry-list">
            {connections.map((c) => (
              <li key={c.provider} className="spread" style={{ minHeight: 44, gap: 'var(--space-3)' }}>
                <span>
                  {c.label}
                  <span className="entry-meta" style={{ display: 'block' }}>
                    {STATUS[c.status] ?? c.status} · synced {since(c.lastSyncAt)}
                    {c.status === 'error' && c.errorLog?.length ? ` · ${c.errorLog.at(-1)!.message}` : ''}
                  </span>
                </span>
                <span className="row" style={{ gap: 6 }}>
                  {((sandboxAvailable && configured && c.tokenCipher) ||
                    (realAvailable && session && isRealBankConnection(c) && c.status !== 'disconnected')) &&
                    (c.status === 'needs_reauth' ? (
                    <button className="btn small" onClick={() => connect(c.provider)} disabled={busy}>Reconnect</button>
                  ) : (
                    <button className="btn quiet small" onClick={() => syncConnection(db, c.provider).then(() => toast({ message: 'Up to date' }), (e) => toast({ message: e instanceof Error ? e.message : 'Refresh failed' }))}>Refresh</button>
                  ))}
                  <button className="btn quiet small" onClick={() => setRemoving({ provider: c.provider, label: c.label ?? 'this bank' })}>Disconnect</button>
                </span>
              </li>
            ))}
          </ul>
          {sandboxAvailable && configured && <button className="btn" onClick={() => connect()} disabled={busy}>Connect a Sandbox bank</button>}
        </>
      )}

      <BankStatementImport />
      <FidelityHistoryImport />

      {removing && (
        <Sheet title={`Disconnect ${removing.label}?`} onClose={() => setRemoving(null)}>
          <p>Choose whether to keep or delete the downloaded records on this device. For older connections, check Plaid Portal to confirm access was revoked.</p>
          <div className="btn-row">
            <button className="btn" onClick={() => remove(true)}>Keep them</button>
            <button className="btn danger" onClick={() => remove(false)}>Delete them</button>
          </div>
        </Sheet>
      )}
    </section>
  )
}
