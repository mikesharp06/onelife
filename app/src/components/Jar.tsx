/** A savings goal as a filling jar with ruler ticks. Exact numbers sit beside it. */
export function Jar({
  saved,
  target,
  color = 'var(--money)',
  label,
}: {
  saved: number
  target: number
  color?: string
  label: string
}) {
  const pct = Math.max(0, Math.min(1, saved / target))
  const top = 30
  const bottom = 138
  const fillY = bottom - (bottom - top) * pct
  const fmt = (n: number) =>
    n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 })
  return (
    <div className="row" style={{ gap: 'var(--space-5)' }}>
      <svg
        width={96}
        height={150}
        viewBox="0 0 96 150"
        role="img"
        aria-label={`${label}: ${fmt(saved)} of ${fmt(target)}`}
      >
        <defs>
          <clipPath id="jar-clip">
            <path d="M22 30 Q18 30 18 40 L18 132 Q18 140 26 140 L70 140 Q78 140 78 132 L78 40 Q78 30 74 30 Z" />
          </clipPath>
        </defs>
        <g clipPath="url(#jar-clip)">
          <rect x={0} y={fillY} width={96} height={150} fill={color} opacity={0.85} />
          <path
            d={`M0 ${fillY} q12 -4 24 0 t24 0 t24 0 t24 0`}
            fill="none"
            stroke="var(--card)"
            strokeWidth={1.2}
            opacity={0.6}
          />
        </g>
        <path
          d="M22 30 Q18 30 18 40 L18 132 Q18 140 26 140 L70 140 Q78 140 78 132 L78 40 Q78 30 74 30 Z"
          fill="none"
          stroke="var(--ink)"
          strokeWidth={1.5}
        />
        <rect
          x={24}
          y={16}
          width={48}
          height={14}
          rx={2}
          fill="var(--card)"
          stroke="var(--ink)"
          strokeWidth={1.5}
        />
        {[0.25, 0.5, 0.75].map((t) => (
          <line
            key={t}
            x1={78}
            x2={86}
            y1={bottom - (bottom - top) * t}
            y2={bottom - (bottom - top) * t}
            stroke="var(--ink-soft)"
            strokeWidth={1}
          />
        ))}
      </svg>
      <div>
        <div className="pixel-label">{label}</div>
        <div className="big-num" style={{ fontSize: 'var(--step-3)' }}>
          {Math.round(pct * 100)}%
        </div>
        <div className="num soft">
          {fmt(saved)} of {fmt(target)}
        </div>
      </div>
    </div>
  )
}
