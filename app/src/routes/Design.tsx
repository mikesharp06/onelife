import { useTheme } from '../app/theme'
import { LineChart } from '../components/LineChart'
import { Milestone } from '../components/Milestone'
import { Marks } from '../components/Marks'
import { useCallback, useState } from 'react'

const sample = [
  { label: 'Mon', value: 3 },
  { label: 'Tue', value: 4 },
  { label: 'Wed', value: 3 },
  { label: 'Thu', value: 5 },
  { label: 'Fri', value: 4 },
  { label: 'Sat', value: 5 },
  { label: 'Sun', value: 4 },
]

export function Design() {
  const [theme, setTheme] = useTheme()
  const [sleep, setSleep] = useState<number | null>(4)
  const [previewNotification, setPreviewNotification] = useState(false)
  const closeNotification = useCallback(() => setPreviewNotification(false), [])

  return (
    <div className="stack">
      <header>
        <h1>Terminal dashboard</h1>
        <div className="seg" role="group" aria-label="Theme">
          {(['dark', 'light', 'system'] as const).map((choice) => (
            <button key={choice} aria-pressed={theme === choice} onClick={() => setTheme(choice)}>
              {{ dark: 'Dark', light: 'Light', system: 'Match device' }[choice]}
            </button>
          ))}
        </div>
      </header>
      <div className="dashboard-grid">
        <section className="card health">
          <h2>Chart preview</h2>
          <LineChart data={sample} color="var(--health)" />
        </section>
        <section className="card health">
          <h2>Control preview</h2>
          <Marks label="Sleep" value={sleep} onChange={setSleep} color="var(--health)" />
          <button className="btn quiet" type="button" style={{ marginTop: 'var(--space-4)' }}
            onClick={() => setPreviewNotification(true)}>Preview goal notification</button>
        </section>
      </div>
      {previewNotification && <Milestone message="You hit your workout goal this month!" onDone={closeNotification} />}
    </div>
  )
}
