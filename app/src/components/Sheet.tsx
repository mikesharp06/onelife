import { useEffect, useRef, type ReactNode } from 'react'

/** Bottom sheet: thumb-reachable, focus-trapped, closes on Escape, backdrop tap or a swipe down. */
export function Sheet({ title, onClose, children, returnFocusTo }: {
  title: string
  onClose: () => void
  children: ReactNode
  returnFocusTo?: HTMLElement
}) {
  const panel = useRef<HTMLDivElement>(null)
  const startY = useRef<number | null>(null)

  useEffect(() => {
    const prev = returnFocusTo ?? document.activeElement as HTMLElement | null
    const el = panel.current!
    const focusables = () => [...el.querySelectorAll<HTMLElement>('button, input, textarea, select, [tabindex="0"]')].filter((x) => !x.hasAttribute('disabled'))
    el.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key !== 'Tab') return
      const f = focusables()
      if (f.length === 0) return
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1)!.focus() }
      else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus() }
    }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
      prev?.focus?.()
    }
  }, [onClose, returnFocusTo])

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        ref={panel}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className="sheet-handle"
          aria-hidden="true"
          onPointerDown={(e) => (startY.current = e.clientY)}
          onPointerUp={(e) => {
            if (startY.current !== null && e.clientY - startY.current > 60) onClose()
            startY.current = null
          }}
        />
        <div className="spread" style={{ marginBottom: 'var(--space-3)' }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="btn quiet" onClick={onClose} aria-label="Close" style={{ minWidth: 44, padding: 0 }}>✕</button>
        </div>
        {children}
      </div>
    </div>
  )
}
