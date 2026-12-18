import { useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getMeta, setMeta } from '../db/schema'
import {
  applyImport,
  backupFilename,
  BackupPassphraseRequired,
  buildEncryptedExport,
  hasUndo,
  parseImport,
  recordExport,
  undoImport,
  type ImportPreview,
} from '../db/backup'
import { MIN_BACKUP_PASSPHRASE } from '../db/backupEncryption'
import { lockSupported, removeLock, setUpLock, unlock } from '../lib/lock'
import {
  formatBytes,
  isStandalone,
  requestPersistence,
  storageStatus,
  type StorageStatus,
} from '../lib/storage'
import { DEFAULT_GRACE_MINUTES, GRACE_META } from '../app/LockGate'
import { useTheme, type ThemeChoice } from '../app/theme'
import { useBackupAge } from '../app/backupReminder'
import { DEMO_FLAG, isDemo } from '../db/schema'
import { WEEK_START_META, type WeekStart } from '../domain/goals'
import { HANDOFF_DEFAULT, HANDOFF_META } from './Log'
import { Link } from 'react-router'
import { Banks } from './SettingsBanks'

declare const __APP_VERSION__: string
declare const __BUILD_TIME__: string

/** Hand a file to the iOS share sheet (Save to Files / iCloud Drive), or download it elsewhere. */
async function saveFile(name: string, text: string, type: string) {
  const file = new File([text], name, { type })
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name })
      return
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e
    }
  }
  const url = URL.createObjectURL(file)
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Backup() {
  const [msg, setMsg] = useState<string | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [exporting, setExporting] = useState(false)
  const [lockedFile, setLockedFile] = useState<string | null>(null)
  const [passphrase, setPassphrase] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [busy, setBusy] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const age = useBackupAge()
  const undoAvailable = useLiveQuery(() => hasUndo(db), [])

  const exportJson = async () => {
    setMsg(null)
    setBusy(true)
    try {
      const { file, exportedAt } = await buildEncryptedExport(db, passphrase, __APP_VERSION__)
      await saveFile(
        backupFilename(exportedAt),
        JSON.stringify(file),
        'application/json',
      )
      await recordExport(db, exportedAt)
      setMsg('Encrypted backup created.')
      setExporting(false)
      setPassphrase('')
      setConfirmation('')
    } catch (error) {
      setMsg((error as Error).name === 'AbortError' ? 'Export cancelled.' : 'Couldn’t save the encrypted backup.')
    } finally {
      setBusy(false)
    }
  }

  const onPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setMsg(null)
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setBusy(true)
    try {
      const text = await f.text()
      try {
        setPreview(await parseImport(text))
      } catch (error) {
        if (!(error instanceof BackupPassphraseRequired)) throw error
        setLockedFile(text)
      }
    } catch (error) {
      setMsg(error instanceof Error ? error.message : 'Could not read that file.')
    } finally {
      setBusy(false)
    }
  }

  const unlockFile = async (text: string) => {
    setMsg(null)
    setBusy(true)
    try {
      setPreview(await parseImport(text, passphrase))
      setLockedFile(null)
    } catch (error) {
      setMsg(error instanceof Error ? error.message : 'Could not unlock that file.')
    } finally {
      setPassphrase('')
      setBusy(false)
    }
  }

  const confirmImport = async () => {
    if (!preview) return
    setBusy(true)
    try {
      await applyImport(db, preview)
      setPreview(null)
      setMsg('Backup restored. You can undo this if it was the wrong file.')
    } catch {
      setMsg('Couldn’t restore the backup. Your data is unchanged.')
    } finally {
      setBusy(false)
    }
  }

  const lastText = age?.lastExportAt
    ? age.days === 0
      ? 'today'
      : `${age.days} day${age.days === 1 ? '' : 's'} ago`
    : 'never'

  return (
    <section className="card">
      <span className="tape" aria-hidden="true" />
      <h2>Backup</h2>
      <p className="soft small">
        Backups are encrypted with a passphrase you’ll need to restore them.
        Last backup: <strong>{lastText}</strong>.
      </p>
      <div className="btn-row">
        <button className="btn primary" disabled={busy || exporting || !!lockedFile || !!preview} onClick={() => { setMsg(null); setExporting(true) }}>
          Export backup
        </button>
        <button className="btn" disabled={busy || exporting || !!lockedFile || !!preview} onClick={() => fileInput.current?.click()}>
          Import backup
        </button>
      </div>
      <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={onPick} />
      {(exporting || lockedFile !== null) && (
        <form className="card" aria-label={exporting ? 'Encrypt backup' : 'Unlock backup'} onSubmit={(event) => {
          event.preventDefault()
          if (exporting) void exportJson()
          else if (lockedFile !== null) void unlockFile(lockedFile)
        }}>
          {exporting && <p className="small">Use at least {MIN_BACKUP_PASSPHRASE} characters and save the passphrase in your password manager.</p>}
          <label className="field">
            Backup passphrase
            <input className="input wide" type="password" autoComplete={exporting ? 'new-password' : 'off'}
              value={passphrase} onChange={(event) => setPassphrase(event.target.value)} disabled={busy} required />
          </label>
          {exporting && (
            <label className="field">
              Confirm backup passphrase
              <input className="input wide" type="password" autoComplete="new-password"
                value={confirmation} onChange={(event) => setConfirmation(event.target.value)} disabled={busy} required />
            </label>
          )}
          <div className="btn-row">
            <button className="btn primary" type="submit" disabled={busy || (exporting
              ? passphrase.trim().length < MIN_BACKUP_PASSPHRASE || passphrase !== confirmation
              : !passphrase)}>
              {exporting ? 'Save encrypted backup' : 'Unlock backup'}
            </button>
            <button className="btn quiet" type="button" disabled={busy} onClick={() => {
              setExporting(false); setLockedFile(null); setPassphrase(''); setConfirmation(''); setMsg(null)
            }}>Cancel</button>
          </div>
        </form>
      )}
      {preview && (
        <div
          className="card"
          style={{ marginTop: 'var(--space-4)' }}
          role="dialog"
          aria-label="Confirm import"
        >
          <p>
            <strong className="num">{preview.totalRecords}</strong> records, exported{' '}
            {new Date(preview.file.exportedAt).toLocaleString('en-US', {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
            .
            {preview.migratedFrom !== undefined && ` Upgraded from format ${preview.migratedFrom}.`}
          </p>
          <p className="small soft">
            This replaces what's on this phone. A snapshot is kept so you can undo.
          </p>
          <div className="btn-row">
            <button className="btn primary" disabled={busy} onClick={confirmImport}>
              Replace with backup
            </button>
            <button className="btn quiet" disabled={busy} onClick={() => setPreview(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {undoAvailable && !preview && !exporting && !lockedFile && (
        <p className="small" style={{ marginTop: 'var(--space-3)' }}>
          <button
            className="btn quiet"
            onClick={async () => {
              await undoImport(db)
              setMsg('Import undone.')
            }}
          >
            Undo last import
          </button>
        </p>
      )}
      {msg && (
        <p className="small" role="status" style={{ marginTop: 'var(--space-3)' }}>
          {msg}
        </p>
      )}
    </section>
  )
}

function Lock() {
  const row = useLiveQuery(() => db.lock.get('primary').then((r) => r ?? null), [])
  const grace = useLiveQuery(() => getMeta(db, GRACE_META, DEFAULT_GRACE_MINUTES), [])
  const [supported, setSupported] = useState<boolean | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  useEffect(() => {
    lockSupported().then(setSupported)
  }, [])

  const enable = async () => {
    setMsg(null)
    try {
      await setUpLock(db)
      setMsg('Face ID lock is on.')
    } catch (e) {
      setMsg((e as Error).message || 'Setup was cancelled.')
    }
  }
  const disable = async () => {
    setMsg(null)
    try {
      if (await unlock(db)) {
        await removeLock(db)
        setMsg('Lock removed.')
      } else setMsg("That didn't verify.")
    } catch {
      setMsg('Cancelled.')
    }
  }

  return (
    <section className="card">
      <h2>Face ID lock</h2>
      <p className="soft small">
        A privacy screen for when someone else has your phone. It uses a passkey that never leaves
        this device.
      </p>
      {supported === false && (
        <p className="small">This browser can't use Face ID or Touch ID here.</p>
      )}
      {row ? (
        <>
          <div className="spread" style={{ marginBottom: 'var(--space-3)' }}>
            <label htmlFor="grace">Lock after leaving the app for</label>
            <select
              id="grace"
              className="select"
              value={grace ?? DEFAULT_GRACE_MINUTES}
              onChange={(e) => setMeta(db, GRACE_META, Number(e.target.value))}
            >
              <option value={0}>Immediately</option>
              <option value={1}>1 minute</option>
              <option value={5}>5 minutes</option>
              <option value={15}>15 minutes</option>
            </select>
          </div>
          <button className="btn danger" onClick={disable}>
            Turn off lock
          </button>
        </>
      ) : (
        <button className="btn primary" onClick={enable} disabled={!supported}>
          Turn on Face ID lock
        </button>
      )}
      {msg && (
        <p className="small" role="status" style={{ marginTop: 'var(--space-3)' }}>
          {msg}
        </p>
      )}
    </section>
  )
}

function Appearance() {
  const [choice, setChoice] = useTheme()
  const opts: [ThemeChoice, string][] = [
    ['system', 'Match phone'],
    ['paper', 'Paper'],
    ['lamplight', 'Lamplight'],
  ]
  return (
    <section className="card">
      <h2>Appearance</h2>
      <div className="seg" role="group" aria-label="Theme">
        {opts.map(([v, label]) => (
          <button key={v} aria-pressed={choice === v} onClick={() => setChoice(v)}>
            {label}
          </button>
        ))}
      </div>
    </section>
  )
}

function Tracking() {
  const weekStart = useLiveQuery(() => getMeta<WeekStart>(db, WEEK_START_META, 'monday'), [])
  const handoff = useLiveQuery(() => getMeta(db, HANDOFF_META, HANDOFF_DEFAULT), [])
  return (
    <section className="card">
      <h2>Tracking</h2>
      <div className="spread">
        <span>Weeks start on</span>
        <div className="seg" role="group" aria-label="Week start">
          {(['monday', 'sunday'] as WeekStart[]).map((w) => (
            <button key={w} aria-pressed={weekStart === w} onClick={() => setMeta(db, WEEK_START_META, w)}>
              {w === 'monday' ? 'Monday' : 'Sunday'}
            </button>
          ))}
        </div>
      </div>
      <hr className="hr" />
      <div className="spread">
        <span>
          Shortcut handoff
          <span className="small soft" style={{ display: 'block' }}>Shows “Save from Shortcut” at the top of each page</span>
        </span>
        <div className="seg" role="group" aria-label="Shortcut handoff">
          <button aria-pressed={!handoff} onClick={() => setMeta(db, HANDOFF_META, false)}>Off</button>
          <button aria-pressed={!!handoff} onClick={() => setMeta(db, HANDOFF_META, true)}>On</button>
        </div>
      </div>
      <p className="small" style={{ marginTop: 'var(--space-3)', marginBottom: 0 }}>
        <a href="https://github.com/mikesharp06/onelife/blob/main/docs/shortcuts.md" target="_blank" rel="noreferrer">How to set up Shortcuts</a>
        {' · '}
        <Link to="/goals">All goals</Link>
        {' · '}
        <Link to="/design">Style tile</Link>
      </p>
    </section>
  )
}

function SampleData() {
  const demo = isDemo()
  const enter = () => { localStorage.setItem(DEMO_FLAG, '1'); location.replace(location.pathname) }
  const exit = () => { localStorage.removeItem(DEMO_FLAG); location.replace(location.pathname) }
  const reset = async () => { await db.delete(); location.replace(location.pathname) }
  return (
    <section className="card halftone">
      <h2>Sample data</h2>
      <p className="soft small">
        Explore OneLife with 120 days of made-up data. It lives in a separate space, so your real
        entries are never touched.
      </p>
      <div className="btn-row">
        {demo ? (
          <>
            <button className="btn primary" onClick={exit}>Back to my data</button>
            <button className="btn quiet" onClick={reset}>Regenerate</button>
          </>
        ) : (
          <button className="btn" onClick={enter}>Explore with sample data</button>
        )}
      </div>
    </section>
  )
}

function Storage() {
  const [s, setS] = useState<StorageStatus | null>(null)
  useEffect(() => {
    storageStatus().then(setS)
  }, [])
  const ask = async () => {
    await requestPersistence()
    setS(await storageStatus())
  }
  return (
    <section className="card">
      <h2>On this phone</h2>
      <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 16px', margin: 0 }}>
        <dt className="soft">Installed as app</dt>
        <dd style={{ margin: 0 }}>{isStandalone() ? 'Yes' : 'No: add to Home Screen'}</dd>
        <dt className="soft">Protected storage</dt>
        <dd style={{ margin: 0 }}>
          {s?.persisted == null ? 'Unknown' : s.persisted ? 'Yes' : 'Not yet'}
        </dd>
        <dt className="soft">Space used</dt>
        <dd className="num" style={{ margin: 0 }}>
          {formatBytes(s?.usageBytes)}
        </dd>
      </dl>
      {s && !s.persisted && (
        <button className="btn quiet" style={{ marginTop: 'var(--space-3)' }} onClick={ask}>
          Ask to protect storage
        </button>
      )}
    </section>
  )
}

export function Settings() {
  return (
    <div className="stack">
      <h1>Settings</h1>
      <Backup />
      <Banks />
      <Tracking />
      <Lock />
      <Appearance />
      <Storage />
      <SampleData />
      <section className="small soft" style={{ textAlign: 'center' }}>
        <div className="pixel-label">OneLife {__APP_VERSION__}</div>
        Built {new Date(__BUILD_TIME__).toLocaleDateString('en-US', { dateStyle: 'medium' })} · your
        data is stored only on this phone
      </section>
    </div>
  )
}
