import { useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getMeta, setMeta } from '../db/schema'
import { isStandalone } from '../lib/storage'

// Phase 1, step 1: find out whether a link opened by an iOS Shortcut reaches the installed app's
// storage, or opens in Safari (which keeps separate storage).
const KEY = 'shortcutTest.hits'
type Hit = { ref: string; at: string; where: 'app' | 'safari' }

export function ShortcutTest() {
  const [params] = useSearchParams()
  const ref = params.get('ref')
  const recorded = useRef(false)
  const hits = useLiveQuery(() => getMeta<Hit[]>(db, KEY, []), []) ?? []
  const here = isStandalone() ? 'app' : 'safari'

  useEffect(() => {
    if (!ref || recorded.current) return
    recorded.current = true
    getMeta<Hit[]>(db, KEY, []).then((h) =>
      setMeta(db, KEY, [...h, { ref, at: new Date().toISOString(), where: here }]),
    )
  }, [ref, here])

  return (
    <div className="stack">
      <h1>Shortcut test</h1>
      <div className="card">
        <p>
          This page is open in: <strong>{here === 'app' ? 'the Home Screen app' : 'Safari'}</strong>
        </p>
        {ref && <p className="small soft">Recorded a test hit with ref “{ref}”.</p>}
      </div>
      <div className="card">
        <h2>Test hits seen here</h2>
        {hits.length === 0 ? (
          <p className="soft">None yet.</p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
            {hits.map((h, i) => (
              <li key={i} className="num">
                ref {h.ref} · {new Date(h.at).toLocaleTimeString()} · opened in {h.where}
              </li>
            ))}
          </ul>
        )}
        {hits.length > 0 && (
          <button className="btn quiet" style={{ marginTop: 12 }} onClick={() => setMeta(db, KEY, [])}>
            Clear
          </button>
        )}
      </div>
    </div>
  )
}
