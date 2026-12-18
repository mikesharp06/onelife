import { useState } from 'react'

/** Single-select chips with an optional "+ new" entry. */
export function Chips({ label, options, value, onChange, allowNew, newLabel = '+ New' }: {
  label: string
  options: string[]
  value: string | null
  onChange: (v: string) => void
  allowNew?: boolean
  newLabel?: string
}) {
  const [adding, setAdding] = useState(false)
  const [draft, setDraft] = useState('')
  const all = value && !options.includes(value) ? [value, ...options] : options
  // No nested <form>: these chips live inside entry forms.
  const commit = () => {
    if (draft.trim()) onChange(draft.trim())
    setAdding(false)
    setDraft('')
  }
  return (
    <div className="chips" role="radiogroup" aria-label={label}>
      {all.map((o) => (
        <button key={o} type="button" role="radio" aria-checked={value === o} className="chip" onClick={() => onChange(o)}>
          {o}
        </button>
      ))}
      {allowNew && !adding && (
        <button type="button" className="chip chip-new" onClick={() => setAdding(true)}>{newLabel}</button>
      )}
      {adding && (
        <div className="row" style={{ gap: 6 }}>
          <input className="input chip-input" autoFocus value={draft} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit() } }} aria-label={`New ${label.toLowerCase()}`} />
          <button className="chip" type="button" onClick={commit}>Add</button>
        </div>
      )}
    </div>
  )
}

/** Multi-select variant, used for people. */
export function MultiChips({ label, options, values, onChange, newLabel = '+ Someone new' }: {
  label: string
  options: string[]
  values: string[]
  onChange: (v: string[]) => void
  newLabel?: string
}) {
  const [adding, setAdding] = useState(options.length === 0)
  const [draft, setDraft] = useState('')
  const all = [...new Set([...values, ...options])]
  const toggle = (o: string) => onChange(values.includes(o) ? values.filter((v) => v !== o) : [...values, o])
  const commitName = () => {
    const n = draft.trim()
    if (n && !values.includes(n)) onChange([...values, n])
    setDraft('')
    setAdding(false)
  }
  return (
    <div className="chips" role="group" aria-label={label}>
      {all.map((o) => (
        <button key={o} type="button" aria-pressed={values.includes(o)} className="chip" onClick={() => toggle(o)}>{o}</button>
      ))}
      {!adding ? (
        <button type="button" className="chip chip-new" onClick={() => setAdding(true)}>{newLabel}</button>
      ) : (
        <div className="row" style={{ gap: 6 }}>
          <input className="input chip-input" autoFocus={options.length > 0} value={draft} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitName() } }} placeholder="Name" aria-label="Name" />
          <button className="chip" type="button" onClick={commitName}>Add</button>
        </div>
      )}
    </div>
  )
}
