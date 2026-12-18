import { useState } from 'react'
import { db } from '../db/schema'
import { completeLink, completeRelink, createLinkToken, LINK_TOKEN_KEY } from '../domain/plaid'
import { openLink, redirectUri } from '../lib/plaidLink'
import { useToast } from './Toast'

/** Connect a new bank, or re-login an existing connection (`providerId`), with Plaid Link. */
export function useBankConnect() {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const connect = async (providerId?: string) => {
    setBusy(true)
    try {
      const token = await createLinkToken(db, redirectUri(), providerId)
      // Kept only so an OAuth bank's redirect back to oauth.html can resume this same Link session.
      localStorage.setItem(LINK_TOKEN_KEY, JSON.stringify({ token, providerId }))
      const r = await openLink(token)
      localStorage.removeItem(LINK_TOKEN_KEY)
      if (!r) return
      if (providerId) await completeRelink(db, providerId)
      else await completeLink(db, r.publicToken, r.metadata.institution?.name ?? undefined)
      toast({ message: providerId ? 'Reconnected' : `Connected ${r.metadata.institution?.name ?? 'your bank'}` })
    } catch (e) {
      toast({ message: e instanceof Error ? e.message : 'Something went wrong connecting.' })
    } finally {
      setBusy(false)
    }
  }
  return { connect, busy }
}
