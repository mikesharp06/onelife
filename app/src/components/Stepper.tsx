export function Stepper({ label, value, onChange, step = 1, min = 0, max = 999, unit }: {
  label: string
  value: number
  onChange: (v: number) => void
  step?: number
  min?: number
  max?: number
  unit?: string
}) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button type="button" className="mark" aria-label={`Less ${label.toLowerCase()}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))}>−</button>
      <output className="big-num" aria-live="polite" style={{ fontSize: 'var(--step-3)', minWidth: '3ch', textAlign: 'center' }}>
        {value}
        {unit && <span className="small soft" style={{ fontFamily: 'var(--font-body)' }}> {unit}</span>}
      </output>
      <button type="button" className="mark" aria-label={`More ${label.toLowerCase()}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}>+</button>
    </div>
  )
}
