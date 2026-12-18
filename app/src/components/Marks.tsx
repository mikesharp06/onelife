/** A row of 1–5 tappable marks (radio group), used for mood, energy and stress check-ins. */
export function Marks({
  label,
  value,
  onChange,
  color,
}: {
  label: string
  value: number | null
  onChange: (v: number) => void
  color?: string
}) {
  return (
    <div className="marks" role="radiogroup" aria-label={label}>
      <span className="pixel-label">{label}</span>
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          className="mark"
          aria-checked={value === n}
          aria-label={`${label} ${n} of 5`}
          style={color ? ({ '--mark-color': color } as React.CSSProperties) : undefined}
          onClick={() => onChange(n)}
        >
          {n}
        </button>
      ))}
    </div>
  )
}
