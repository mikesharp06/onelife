import { useState } from 'react'
import { Link } from 'react-router'
import { Avatar } from '../components/Avatar'
import { REMIND_AFTER_DAYS, useBackupAge } from '../app/backupReminder'
import { HOME_TZ } from '../lib/time'

function greeting(hour: number) {
  if (hour < 5) return 'Up late'
  if (hour < 12) return 'Good morning'
  if (hour < 17) return 'Good afternoon'
  return 'Good evening'
}

export function Today() {
  const [now] = useState(() => new Date())
  const hour = Number(
    new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      hourCycle: 'h23',
      timeZone: HOME_TZ,
    }).format(now),
  )
  const date = new Intl.DateTimeFormat('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: HOME_TZ,
  }).format(now)
  const backup = useBackupAge()

  return (
    <div className="stack">
      <header>
        <div className="pixel-label">{date}</div>
        <h1>{greeting(hour)}.</h1>
      </header>

      <div className="row" style={{ gap: 'var(--space-4)' }}>
        <Avatar size={88} />
        <div className="bubble">
          Hi! I'll keep you company here. Check-ins and quick logs arrive in Phase 1.
        </div>
      </div>

      {backup && backup.days >= REMIND_AFTER_DAYS && (
        <div className="card">
          <span className="tape" aria-hidden="true" />
          <p style={{ marginBottom: 'var(--space-3)' }}>
            It's been {backup.days} days since your last backup. Your data lives only on this phone,
            so a fresh copy in Files keeps it safe.
          </p>
          <Link className="btn" to="/settings">
            Back up now
          </Link>
        </div>
      )}

      <div className="card ruled">
        <span className="sticker">Phase 0</span>
        <h2>The base is here</h2>
        <p>Everything you add stays on this phone. Nothing is sent anywhere.</p>
        <div className="btn-row">
          <Link className="btn primary" to="/design">
            See the style tile
          </Link>
          <Link className="btn quiet" to="/settings">
            Settings
          </Link>
        </div>
      </div>

      <div className="card halftone">
        <div className="pixel-label">Coming next</div>
        <ul style={{ margin: 'var(--space-2) 0 0', paddingLeft: '1.1rem' }}>
          <li>One-tap daily check-in: mood, energy, stress</li>
          <li>Quick-add: workout, saw someone, did something fun, hobby, note</li>
          <li>Goals and progress, iOS Shortcuts, offline-safe logging</li>
        </ul>
      </div>
    </div>
  )
}
