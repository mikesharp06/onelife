import { useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getMeta } from '../db/schema'
import { bankConnections, BankError, disconnect, PROXY_URL_META, proxyConfigured, saveProxySettings, syncConnection } from '../domain/plaid'
import { useBankConnect } from '../components/BankConnect'
import { since } from '../components/BankCards'
import { Sheet } from '../components/Sheet'
import { useToast } from '../components/Toast'

const STATUS: Record<string, string> = { connected: 'connected', error: 'last refresh failed', needs_reauth: 'needs sign-in', disconnected: 'disconnected' }

export function Banks() {
  const toast = useToast()
  const { connect, busy } = useBankConnect()
  const configured = useLiveQuery(() => proxyConfigured(db), [])
  const savedUrl = useLiveQuery(() => getMeta<string | null>(db, PROXY_URL_META, null), [])
  const connections = useLiveQuery(() => bankConnections(db), []) ?? []
  const [editing, setEditing] = useState(false)
  const [url, setUrl] = useState('')
  const [key, setKey] = useState('')
  const [removing, setRemoving] = useState<{ provider: string; label: string } | null>(null)

  const save = async () => {
    try {
      await saveProxySettings(db, url, key)
      setKey('')
      setEditing(false)
      toast({ message: 'Bank proxy saved' })
    } catch (e) {
      toast({ message: e instanceof BankError ? e.message : 'Couldn’t save that.' })
    }
  }
  const remove = async (keep: boolean) => {
    if (!removing) return
    const r = await disconnect(db, removing.provider, keep)
    setRemoving(null)
    toast({ message: r.revoked ? `Disconnected ${removing.label}` : `Removed here. Also remove ${removing.label} at my.plaid.com to be sure.` })
  }

  return (
    <section className="card money" id="banks" aria-label="Banks">
      <h2>Banks</h2>
      <p className="small soft" style={{ marginTop: 0 }}>
        Read-only, through Plaid and your own bank proxy. OneLife can see balances and transactions and
        nothing else; it can’t move money. Data is stored only on this phone.
      </p>

      {configured && !editing ? (
        <div className="spread">
          <span className="small" style={{ overflowWrap: 'anywhere' }}>Proxy: {savedUrl}</span>
          <button className="btn quiet small" onClick={() => { setUrl(savedUrl ?? ''); setEditing(true) }}>Change</button>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); save() }}>
          <div className="field">
            <label className="pixel-label" htmlFor="bank-url">Proxy address</label>
            <input id="bank-url" className="input wide" inputMode="url" autoCapitalize="off" autoCorrect="off" value={url}
              onChange={(e) => setUrl(e.target.value)} placeholder="https://onelife-bank.you.workers.dev" />
          </div>
          <div className="field" style={{ marginTop: 'var(--space-3)' }}>
            <label className="pixel-label" htmlFor="bank-key">App key</label>
            <input id="bank-key" className="input wide" type="password" autoCapitalize="off" autoComplete="off" value={key}
              onChange={(e) => setKey(e.target.value)} />
            <span className="small soft">Stored encrypted on this phone, never in backups.</span>
          </div>
          <div className="btn-row" style={{ marginTop: 'var(--space-3)' }}>
            <button className="btn primary" type="submit" disabled={!url || !key}>Save</button>
            {editing && <button className="btn quiet" type="button" onClick={() => setEditing(false)}>Cancel</button>}
          </div>
        </form>
      )}

      {configured && (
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
                  {c.status === 'needs_reauth' ? (
                    <button className="btn small" onClick={() => connect(c.provider)} disabled={busy}>Reconnect</button>
                  ) : (
                    <button className="btn quiet small" onClick={() => syncConnection(db, c.provider).then(() => toast({ message: 'Up to date' }), (e) => toast({ message: e instanceof Error ? e.message : 'Refresh failed' }))}>Refresh</button>
                  )}
                  <button className="btn quiet small" onClick={() => setRemoving({ provider: c.provider, label: c.label ?? 'this bank' })}>Disconnect</button>
                </span>
              </li>
            ))}
          </ul>
          <button className="btn" style={{ marginTop: 'var(--space-3)' }} onClick={() => connect()} disabled={busy}>Connect a bank</button>
        </>
      )}

      {removing && (
        <Sheet title={`Disconnect ${removing.label}?`} onClose={() => setRemoving(null)}>
          <p>This revokes Plaid’s access and deletes the key on this phone. What about the transactions already downloaded?</p>
          <div className="btn-row">
            <button className="btn" onClick={() => remove(true)}>Keep them</button>
            <button className="btn danger" onClick={() => remove(false)}>Delete them</button>
          </div>
        </Sheet>
      )}
    </section>
  )
}
