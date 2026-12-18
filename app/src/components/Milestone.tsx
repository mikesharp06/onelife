import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { Avatar } from './Avatar'

/**
 * A gentle, anime-style milestone moment: the avatar cheers in a speech bubble with a quick
 * sparkle burst. Rare by design. Reduced motion shows the same message without the burst.
 */
export function Milestone({ message, onDone }: { message: string; onDone: () => void }) {
  useEffect(() => {
    const t = window.setTimeout(onDone, 2600)
    return () => window.clearTimeout(t)
  }, [onDone])

  // Portal to <body> so page transitions can't trap it under the + button and nav.
  return createPortal(
    <div className="milestone" role="status" onClick={onDone}>
      <div className="milestone-burst" aria-hidden="true">
        {Array.from({ length: 12 }, (_, i) => (
          <span key={i} style={{ '--a': `${i * 30}deg` } as React.CSSProperties} />
        ))}
      </div>
      <div className="row" style={{ position: 'relative' }}>
        <Avatar size={88} mood="happy" />
        <div className="bubble" style={{ fontSize: 'var(--step-0)' }}>
          {message}
        </div>
      </div>
    </div>,
    document.body,
  )
}
