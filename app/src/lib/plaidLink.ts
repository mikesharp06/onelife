/**
 * Loads Plaid Link, Plaid's own sign-in window, only when you connect a bank. Your bank password
 * goes to Plaid inside that window; OneLife never sees it. Nothing else loads from a CDN.
 */
export const LINK_SCRIPT = 'https://cdn.plaid.com/link/v2/stable/link-initialize.js'

export interface LinkMetadata {
  institution?: { name?: string; institution_id?: string } | null
}
interface LinkHandler {
  open: () => void
  destroy: () => void
}
interface PlaidGlobal {
  create: (opts: {
    token: string
    receivedRedirectUri?: string
    onSuccess: (publicToken: string, metadata: LinkMetadata) => void
    onExit: (error: { error_code?: string; display_message?: string | null } | null) => void
  }) => LinkHandler
}
declare global {
  interface Window {
    Plaid?: PlaidGlobal
  }
}

let loading: Promise<PlaidGlobal> | null = null
export function loadPlaid(): Promise<PlaidGlobal> {
  if (window.Plaid) return Promise.resolve(window.Plaid)
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = LINK_SCRIPT
    s.async = true
    s.onload = () => (window.Plaid ? resolve(window.Plaid) : reject(new Error('Plaid Link failed to load')))
    s.onerror = () => {
      loading = null
      reject(new Error('Couldn’t load Plaid. Check your connection.'))
    }
    document.head.appendChild(s)
  })
  return loading
}

/** Where Plaid sends you back after a bank's own OAuth sign-in. Must be registered with Plaid. */
export const redirectUri = () => new URL('oauth.html', location.origin + location.pathname).href

/** Open Link and resolve with the result; `null` if you closed it. */
export async function openLink(token: string, receivedRedirectUri?: string) {
  const Plaid = await loadPlaid()
  return new Promise<{ publicToken: string; metadata: LinkMetadata } | null>((resolve, reject) => {
    const handler = Plaid.create({
      token,
      receivedRedirectUri,
      onSuccess: (publicToken, metadata) => {
        handler.destroy()
        resolve({ publicToken, metadata })
      },
      onExit: (err) => {
        handler.destroy()
        if (err?.error_code) reject(new Error(err.display_message || err.error_code))
        else resolve(null)
      },
    })
    handler.open()
  })
}
