/** A month as a stamped calendar grid: stamped days get an ink stamp, slightly askew. */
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
  const tilt = (d: number) => ((d * 37) % 11) - 5

  return (
    <div role="grid" aria-label={label}>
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
              style={{
                aspectRatio: '1',
                display: 'grid',
                placeItems: 'center',
                borderRadius: 4,
                border: stamped.has(d) ? `1.5px solid ${color}` : '1px dashed var(--rule-strong)',
                background: stamped.has(d)
                  ? `color-mix(in srgb, ${color} 18%, transparent)`
                  : 'transparent',
                color: stamped.has(d) ? color : 'var(--ink-soft)',
                transform: stamped.has(d) ? `rotate(${tilt(d)}deg)` : undefined,
                fontSize: '0.8rem',
                fontVariantNumeric: 'tabular-nums',
                fontFamily: 'var(--font-display)',
                fontWeight: stamped.has(d) ? 600 : 400,
              }}
            >
              {d}
            </span>
          ),
        )}
      </div>
    </div>
  )
}
