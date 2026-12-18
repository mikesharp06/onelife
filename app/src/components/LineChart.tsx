import { useEffect, useMemo, useRef, useState } from 'react'
import { extent, max, min } from 'd3'
import { scaleLinear, scalePoint } from 'd3'
import { line as d3line, curveMonotoneX } from 'd3'
import rough from 'roughjs'

export interface Point {
  label: string
  value: number
}

const W = 340
const H = 160
const PAD = { top: 20, right: 14, bottom: 26, left: 34 }

/**
 * Thin-ink line chart with dot markers. `sketched` redraws the line with rough.js strokes.
 * Tap or focus a dot to read its exact value.
 */
export function LineChart({
  data,
  unit = '',
  color = 'var(--ink)',
  sketched = false,
  note,
  noteIndex,
}: {
  data: Point[]
  unit?: string
  color?: string
  sketched?: boolean
  note?: string
  noteIndex?: number
}) {
  const [active, setActive] = useState<number | null>(null)
  const roughRef = useRef<SVGGElement>(null)

  const { x, y, path, ticks } = useMemo(() => {
    const x = scalePoint<string>()
      .domain(data.map((d) => d.label))
      .range([PAD.left, W - PAD.right])
    const [lo, hi] = extent(data, (d) => d.value) as [number, number]
    const span = hi - lo || 1
    const y = scaleLinear()
      .domain([lo - span * 0.15, hi + span * 0.15])
      .nice(4)
      .range([H - PAD.bottom, PAD.top])
    const path = d3line<Point>()
      .x((d) => x(d.label)!)
      .y((d) => y(d.value))
      .curve(curveMonotoneX)(data)
    return { x, y, path: path ?? '', ticks: y.ticks(4) }
  }, [data])

  useEffect(() => {
    const g = roughRef.current
    if (!sketched || !g) return
    const svg = g.ownerSVGElement!
    const rc = rough.svg(svg)
    const node = rc.linearPath(
      data.map((d) => [x(d.label)!, y(d.value)] as [number, number]),
      { stroke: 'currentColor', strokeWidth: 1.4, roughness: 1.1, bowing: 1.2, seed: 7 },
    )
    g.replaceChildren(node)
  }, [sketched, data, x, y])

  const ni = noteIndex ?? data.findIndex((d) => d.value === max(data, (p) => p.value))
  const lowest = min(data, (d) => d.value)

  return (
    <figure style={{ margin: 0 }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        role="img"
        style={{ color, overflow: 'visible' }}
        aria-label={`Line chart, ${data.length} points, from ${lowest}${unit} to ${max(data, (d) => d.value)}${unit}`}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={PAD.left}
              x2={W - PAD.right}
              y1={y(t)}
              y2={y(t)}
              stroke="var(--rule)"
              strokeWidth={0.75}
            />
            <text
              x={PAD.left - 6}
              y={y(t)}
              dy="0.32em"
              textAnchor="end"
              fontSize="9"
              fill="var(--ink-soft)"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {t}
            </text>
          </g>
        ))}
        {data.map((d, i) =>
          i % 2 === 0 || i === data.length - 1 ? (
            <text
              key={d.label}
              x={x(d.label)}
              y={H - 8}
              textAnchor="middle"
              fontSize="9"
              fill="var(--ink-soft)"
            >
              {d.label}
            </text>
          ) : null,
        )}
        {sketched ? (
          <g ref={roughRef} />
        ) : (
          <path d={path} fill="none" stroke="currentColor" strokeWidth={1.5} />
        )}
        {data.map((d, i) => (
          <g key={d.label}>
            <circle
              cx={x(d.label)}
              cy={y(d.value)}
              r={active === i ? 4.5 : 2.8}
              fill={active === i ? 'currentColor' : 'var(--card)'}
              stroke="currentColor"
              strokeWidth={1.3}
            />
            {/* larger invisible target for taps */}
            <circle
              cx={x(d.label)}
              cy={y(d.value)}
              r={14}
              fill="transparent"
              tabIndex={0}
              role="button"
              aria-label={`${d.label}: ${d.value}${unit}`}
              onClick={() => setActive(active === i ? null : i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              style={{ cursor: 'pointer', outline: 'none' }}
            />
          </g>
        ))}
        {active !== null && (
          <g
            transform={`translate(${x(data[active].label)}, ${y(data[active].value) - 14})`}
            pointerEvents="none"
          >
            <rect x={-26} y={-14} width={52} height={18} rx={2} fill="var(--ink)" />
            <text
              textAnchor="middle"
              y={-1.5}
              fontSize="10"
              fill="var(--paper)"
              style={{ fontVariantNumeric: 'tabular-nums' }}
            >
              {data[active].value}
              {unit}
            </text>
          </g>
        )}
        {note && ni >= 0 && active === null && (
          <text
            x={x(data[ni].label)! + (x(data[ni].label)! > W * 0.7 ? 6 : 0)}
            y={y(data[ni].value) - 10}
            textAnchor={x(data[ni].label)! > W * 0.7 ? 'end' : 'middle'}
            fontSize="10"
            fontStyle="italic"
            fill="var(--fun)"
            fontFamily="var(--font-body)"
          >
            {note}
          </text>
        )}
      </svg>
    </figure>
  )
}
