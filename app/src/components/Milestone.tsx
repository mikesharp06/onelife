import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { PixelIcon } from './PixelIcon'

export function Milestone({ message, onDone }: { message: string; onDone: () => void }) {
  useEffect(() => {
    const timeout = window.setTimeout(onDone, 2600)
    return () => window.clearTimeout(timeout)
  }, [onDone])

  return createPortal(
    <div className="milestone" role="status">
      <PixelIcon name="sparkle" size={20} />
      <span>{message}</span>
    </div>,
    document.body,
  )
}
