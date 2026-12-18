import { useEffect, useMemo, useRef } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, getMeta } from '../db/schema'
import { applyLog, parseLog, parseLogText } from '../domain/links'
import { deleteEvent } from '../domain/entries'
import { useToast } from '../components/Toast'
import { PixelIcon } from '../components/PixelIcon'

export const HANDOFF_META = 'shortcuts.handoff'

/** #/log/:kind?… — opened by a Shortcut. Logs once, then returns to Today. */
export function Log() {
  const { kind = '' } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const toast = useToast()
  const done = useRef(false)
  const parsed = useMemo(() => parseLog(kind, params), [kind, params])
  const error = parsed.ok ? null : parsed.error

  useEffect(() => {
    const r = parsed
    if (done.current || !r.ok) return
    done.current = true
    applyLog(db, r).then((res) => {
      toast({
        message: res.duplicate ? 'Already logged that one.' : res.summary,
        action: res.eventId && !res.duplicate ? { label: 'Undo', run: async () => void (await deleteEvent(db, res.eventId!)) } : undefined,
      })
      // Replace the address so a reload can't log it again.
      navigate('/', { replace: true })
    })
  }, [parsed, navigate, toast])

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
export function HandoffButton() {
  const enabled = useLiveQuery(() => getMeta(db, HANDOFF_META, false), [])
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
    <button className="btn" onClick={run} style={{ width: '100%' }}>
      <PixelIcon name="sparkle" size={16} /> Save from Shortcut
    </button>
  )
}
