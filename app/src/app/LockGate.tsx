import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getMeta } from '../db/schema'
import { removeLock, unlock } from '../lib/lock'
import { Avatar } from '../components/Avatar'

export const GRACE_META = 'lock.graceMinutes'
export const DEFAULT_GRACE_MINUTES = 5

/** Covers the app with a Face ID unlock screen when a lock is set up. */
export function LockGate({ children }: { children: ReactNode }) {
  const lockRow = useLiveQuery(() => db.lock.get('primary').then((r) => r ?? null), [])
  const grace =
    useLiveQuery(() => getMeta(db, GRACE_META, DEFAULT_GRACE_MINUTES), []) ?? DEFAULT_GRACE_MINUTES
  // null until the first database read. If there's no lock at launch we start unlocked, so
  // turning the lock on mid-session doesn't lock you out of the screen you're on.
  const [unlocked, setUnlocked] = useState<boolean | null>(null)
  if (unlocked === null && lockRow !== undefined) setUnlocked(lockRow === null)
  const [error, setError] = useState<string | null>(null)
  const [trouble, setTrouble] = useState(false)
  const [phrase, setPhrase] = useState('')
  const hiddenAt = useRef<number | null>(null)

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') hiddenAt.current = Date.now()
      else if (hiddenAt.current && Date.now() - hiddenAt.current > grace * 60_000)
        setUnlocked(false)
    }
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [grace])

  if (lockRow === undefined || unlocked === null) return null // still reading the database
  if (lockRow === null || unlocked) return <>{children}</>

  const tryUnlock = async () => {
    setError(null)
    try {
      if (await unlock(db)) setUnlocked(true)
      else setError("That didn't verify. Try again.")
    } catch {
      setError('Unlock was cancelled.')
    }
  }

  return (
    <div className="lock-screen">
      <Avatar size={112} />
      <div>
        <h1 style={{ fontSize: 'var(--step-3)' }}>OneLife</h1>
        <p className="soft">Locked for privacy.</p>
      </div>
      <button className="btn primary" onClick={tryUnlock} autoFocus>
        Unlock with Face ID
      </button>
      {error && (
        <p className="small" role="alert">
          {error}
        </p>
      )}
      {!trouble ? (
        <button className="btn quiet small" onClick={() => setTrouble(true)}>
          Trouble unlocking?
        </button>
      ) : (
        <div className="card" style={{ maxWidth: 360, textAlign: 'left' }}>
          <p className="small">
            If your passkey is gone (for example, it was deleted from Passwords), you can remove the
            lock. Your data stays. Type <strong>remove lock</strong> to confirm.
          </p>
          <div className="row">
            <input
              className="input"
              value={phrase}
              onChange={(e) => setPhrase(e.target.value)}
              aria-label="Type remove lock to confirm"
              autoCapitalize="off"
            />
            <button
              className="btn danger"
              disabled={phrase.trim().toLowerCase() !== 'remove lock'}
              onClick={async () => {
                await removeLock(db)
                setUnlocked(true)
              }}
            >
              Remove
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
