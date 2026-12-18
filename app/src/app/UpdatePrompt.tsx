import { useRegisterSW } from 'virtual:pwa-register/react'

/** "New version available" toast. Updates only when you tap, so a deploy never interrupts logging. */
export function UpdatePrompt() {
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, reg) {
      // Check for a new version every hour while the app is open.
      if (reg) setInterval(() => reg.update(), 60 * 60 * 1000)
    },
  })
  if (!needRefresh) return null
  return (
    <div className="toast" role="status">
      <span>A new version of OneLife is ready.</span>
      <span className="row">
        <button className="btn" onClick={() => setNeedRefresh(false)}>
          Later
        </button>
        <button className="btn" onClick={() => updateServiceWorker(true)}>
          Update
        </button>
      </span>
    </div>
  )
}
