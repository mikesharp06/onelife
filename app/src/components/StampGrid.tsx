/** A month of recorded activity. */
export function StampGrid({
  year,
  month,
  stamped,
  color = 'var(--health)',
  label,
}: {
  year: number
  month: number // 1–12
  stamped: Set<number>
  color?: string
  label: string
}) {
  const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay() // 0 = Sunday
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const cells: (number | null)[] = [
    ...Array(first).fill(null),
    ...Array.from({ length: days }, (_, i) => i + 1),
  ]
  return (
    <div className="activity-calendar" role="grid" aria-label={label} style={{ '--calendar-accent': color } as React.CSSProperties}>
      <div
        style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6, marginBottom: 6 }}
      >
        {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => (
          <span key={i} className="pixel-label" style={{ textAlign: 'center' }}>
            {d}
          </span>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 6 }}>
        {cells.map((d, i) =>
          d === null ? (
            <span key={`e${i}`} />
          ) : (
            <span
              key={d}
              role="gridcell"
              aria-label={`Day ${d}${stamped.has(d) ? ', done' : ''}`}
              className="activity-day"
              data-recorded={stamped.has(d) || undefined}
            >
              {d}
            </span>
          ),
        )}
      </div>
    </div>
  )
}
