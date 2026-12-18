import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getMeta } from '../db/schema'
import { applyLog, parseLog, parseLogText } from '../domain/links'
import { deleteEvent } from '../domain/entries'
import { useToast } from '../components/Toast'
import { PixelIcon } from '../components/PixelIcon'
import { isStandalone } from '../lib/storage'

export const HANDOFF_META = 'shortcuts.handoff'
/** On by default: iOS opens Shortcut links in Safari, so the clipboard handoff is the way in. */
export const HANDOFF_DEFAULT = true

const isIOS = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

/**
 * iOS Safari and the Home Screen app keep separate storage. A log link opened in Safari must not
 * save there, or the entry would never reach the app.
 */
export const inSafariNotApp = () => isIOS() && !isStandalone()

/** #/log/:kind?… — opened by a Shortcut. Logs once, then returns to Today. */
export function Log() {
  const { kind = '' } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const done = useRef(false)
  const parsed = useMemo(() => parseLog(kind, params), [kind, params])
  const error = parsed.ok ? null : parsed.error
  const [safari] = useState(inSafariNotApp)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const r = parsed
    if (done.current || !r.ok || safari) return
    done.current = true
    applyLog(db, r).then((res) => {
      toast({
        message: res.duplicate ? 'Already logged that one.' : res.summary,
        action: res.eventId && !res.duplicate ? { label: 'Undo', run: async () => void (await deleteEvent(db, res.eventId!)) } : undefined,
      })
      // Replace the address so a reload can't log it again.
      navigate('/', { replace: true })
    })
  }, [parsed, navigate, toast, safari])

  if (!error && safari) {
    const text = `log/${kind}?${params.toString()}`
    return (
      <div className="card">
        <span className="sticker">Safari</span>
        <h2>Almost there</h2>
        <p>
          This opened in Safari, which keeps its own storage, separate from the OneLife app on your
          Home Screen. To save it in the app:
        </p>
        <ol style={{ paddingLeft: '1.2rem' }}>
          <li>Tap <strong>Copy for OneLife</strong>.</li>
          <li>Open OneLife from your Home Screen.</li>
          <li>Tap <strong>Save from Shortcut</strong> on Today.</li>
        </ol>
        <button className="btn primary" onClick={async () => {
          await navigator.clipboard.writeText(text)
          setCopied(true)
        }}>{copied ? 'Copied ✓' : 'Copy for OneLife'}</button>
        <p className="small soft" style={{ marginTop: 'var(--space-3)', marginBottom: 0 }}>
          Tip: Shortcuts that use “Copy to Clipboard” instead of “Open URLs” skip this step.
        </p>
      </div>
    )
  }
  if (!error) return <p className="soft">Saving…</p>
  return (
    <div className="card">
      <h2>That link didn’t work</h2>
      <p>{error}</p>
      <Link className="btn" to="/" replace>Back to Today</Link>
    </div>
  )
}

/** Clipboard handoff: a Shortcut copies a log link, then you tap this once in the app. */
export function HandoffButton({ compact = false }: { compact?: boolean }) {
  const enabled = useLiveQuery(() => getMeta(db, HANDOFF_META, HANDOFF_DEFAULT), [])
  const toast = useToast()
  if (!enabled) return null
  const run = async () => {
    let text = ''
    try {
      text = await navigator.clipboard.readText()
    } catch {
      toast({ message: 'OneLife needs permission to paste. Tap “Paste” when iOS asks.' })
      return
    }
    const r = parseLogText(text)
    if (!r.ok) {
      toast({ message: 'Nothing from a Shortcut on the clipboard.' })
      return
    }
    const res = await applyLog(db, r)
    toast({
      message: res.duplicate ? 'Already saved that one.' : res.summary,
      action: res.eventId && !res.duplicate ? { label: 'Undo', run: async () => void (await deleteEvent(db, res.eventId!)) } : undefined,
    })
  }
  return (
    <button className={compact ? 'btn quiet small' : 'btn'} onClick={run} style={compact ? undefined : { width: '100%' }}>
      <PixelIcon name="sparkle" size={16} /> Save from Shortcut
    </button>
  )
}
