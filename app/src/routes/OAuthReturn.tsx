import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { db } from '../db/schema'
import { completeLink, completeRelink, LINK_TOKEN_KEY } from '../domain/plaid'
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
    const saved = localStorage.getItem(LINK_TOKEN_KEY)
    if (!saved) {
      setLost(true)
      return
    }
    const { token, providerId } = JSON.parse(saved) as { token: string; providerId?: string }
    openLink(token, redirectUri() + location.search)
      .then(async (r) => {
        localStorage.removeItem(LINK_TOKEN_KEY)
        if (r) {
          if (providerId) await completeRelink(db, providerId)
          else await completeLink(db, r.publicToken, r.metadata.institution?.name ?? undefined)
          toast({ message: `Connected ${r.metadata.institution?.name ?? 'your bank'}` })
        }
      })
      .catch((e) => toast({ message: e instanceof Error ? e.message : 'Connecting didn’t finish.' }))
      .finally(() => {
        history.replaceState(null, '', location.pathname + '#/money') // drop the OAuth query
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
