import { PixelIcon } from '../components/PixelIcon'
import type { IconName } from '../pixel/icons'

const AREAS: Record<
  string,
  { title: string; icon: IconName; accent: string; cls: string; phase: string; items: string[] }
> = {
  money: {
    title: 'Money',
    icon: 'money',
    accent: 'var(--money)',
    cls: 'money',
    phase: 'Phase 2',
    items: [
      'Budgets with a gentle pace line',
      'Savings goals as filling jars',
      'Net worth over time',
      'SoFi and Discover via a free sync, or file import',
    ],
  },
  review: {
    title: 'Review',
    icon: 'review',
    accent: 'var(--ink)',
    cls: '',
    phase: 'Phase 4',
    items: [
      'A short weekly letter about your week',
      'Honest patterns, always with sample size',
      'Never "causes": only "tends to go with"',
    ],
  },
}

export function Placeholder({ area }: { area: keyof typeof AREAS }) {
  const a = AREAS[area]
  return (
    <div className="stack">
      <header className="row" style={{ color: a.accent }}>
        <PixelIcon name={a.icon} size={28} />
        <h1 style={{ margin: 0, color: 'var(--ink)' }}>{a.title}</h1>
      </header>
      <div className={`card ${a.cls}`}>
        <span className="sticker">{a.phase}</span>
        <p className="soft">This page is a blank notebook page for now. Here's what's planned:</p>
        <ul style={{ margin: 0, paddingLeft: '1.1rem' }}>
          {a.items.map((i) => (
            <li key={i}>{i}</li>
          ))}
        </ul>
      </div>
    </div>
  )
}
