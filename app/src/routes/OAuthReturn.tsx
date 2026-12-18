import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { db, isDemo } from '../db/schema'
import { completeLink, completeRelink, LINK_TOKEN_KEY, usesRealBankProxy } from '../domain/plaid'
import { openLink, redirectUri } from '../lib/plaidLink'
import { useToast } from '../components/Toast'

/** #/oauth: finish Plaid Link after a bank's own (OAuth) sign-in sent you back here. */
export function OAuthReturn() {
  const navigate = useNavigate()
  const toast = useToast()
  const started = useRef(false)
  const [lost, setLost] = useState(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const saved = sessionStorage.getItem(LINK_TOKEN_KEY)
    sessionStorage.removeItem(LINK_TOKEN_KEY)
    localStorage.removeItem(LINK_TOKEN_KEY) // Clear pre-Sandbox Link state after older redirects.
    if ((!isDemo() && !usesRealBankProxy(db)) || !saved) {
      history.replaceState(null, '', location.pathname + '#/oauth')
      setLost(true)
      return
    }
    const callback = redirectUri() + location.search
    history.replaceState(null, '', location.pathname + '#/oauth')
    Promise.resolve().then(() => {
      const { token, providerId } = JSON.parse(saved) as { token: string; providerId?: string }
      return openLink(token, callback).then((result) => ({ result, providerId }))
    })
      .then(async ({ result: r, providerId }) => {
        if (r) {
          if (providerId) await completeRelink(db, providerId)
          else await completeLink(db, r.publicToken, r.metadata.institution?.name ?? undefined)
          toast({ message: `Connected ${r.metadata.institution?.name ?? 'your bank'}` })
        }
      })
      .catch((e) => toast({ message: e instanceof Error ? e.message : 'Connecting didn’t finish.' }))
      .finally(() => {
        navigate('/money', { replace: true })
      })
  }, [navigate, toast])

  if (!lost) return <p className="soft">Finishing the connection…</p>
  return (
    <div className="card">
      <h2>This opened outside OneLife</h2>
      <p>
        Your bank sent you back to a browser window instead of the OneLife app, so the connection
        couldn’t finish here. Close this page, open OneLife from your Home Screen, and tap
        <strong> Connect a bank</strong> again.
      </p>
      <Link className="btn" to="/money">Go to Money</Link>
    </div>
  )
}
