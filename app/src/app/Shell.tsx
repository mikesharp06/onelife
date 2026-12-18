import { useEffect } from 'react'
import { NavLink, Outlet, Link, Navigate, useLocation } from 'react-router'
import { PixelIcon } from '../components/PixelIcon'
import { Avatar } from '../components/Avatar'
import { useQuickAdd } from '../components/QuickAdd'
import { DEMO_FLAG, isDemo } from '../db/schema'
import { HandoffButton } from '../routes/Log'
import { REMIND_AFTER_DAYS, useBackupAge } from './backupReminder'
import { Celebrations } from './Celebrations'
import { db } from '../db/schema'
import { syncAll } from '../domain/plaid'
import type { IconName } from '../pixel/icons'

const NAV: { to: string; label: string; icon: IconName; accent: string }[] = [
  { to: '/health', label: 'Health', icon: 'health', accent: 'var(--health)' },
  { to: '/money', label: 'Money', icon: 'money', accent: 'var(--money)' },
  { to: '/fun', label: 'Fun', icon: 'fun', accent: 'var(--fun)' },
]

const LAST_TAB = 'onelife.lastTab'

/** `#/` (and old links like `#/review`) open the tab you used last. */
export function Home() {
  const last = localStorage.getItem(LAST_TAB)
  return <Navigate to={NAV.some((n) => n.to === last) ? last! : '/health'} replace />
}

export function Shell() {
  const { pathname } = useLocation()
  const { open } = useQuickAdd()
  const backup = useBackupAge()
  const onTab = NAV.some((n) => n.to === pathname)
  useEffect(() => {
    if (onTab) localStorage.setItem(LAST_TAB, pathname)
  }, [onTab, pathname])
  // Quietly refresh banks not synced in the last 6 hours, once per app open.
  useEffect(() => {
    syncAll(db, true).catch(() => {})
  }, [])

  return (
    <>
      <main className="shell">
        {isDemo() && (
          <div className="demo-banner" role="note">
            <span>Sample data: nothing here is real.</span>
            <button onClick={() => { localStorage.removeItem(DEMO_FLAG); location.replace(location.pathname) }}>Exit</button>
          </div>
        )}
        <div className="topbar">
          <Link to="/" className="row pixel-label" style={{ textDecoration: 'none', color: 'var(--ink)', gap: 'var(--space-2)' }}>
            <Avatar size={28} label="OneLife home" />
            OneLife
          </Link>
          <div className="row" style={{ gap: 'var(--space-3)' }}>
            <HandoffButton compact />
            <Link to="/settings" aria-label="Settings" style={{ color: 'var(--ink-soft)', padding: 8, margin: -8 }}>
              <PixelIcon name="gear" size={22} />
            </Link>
          </div>
        </div>
        {onTab && backup && backup.days >= REMIND_AFTER_DAYS && (
          <div className="card" style={{ marginBottom: 'var(--space-4)' }}>
            <p style={{ marginBottom: 'var(--space-3)' }}>
              It's been {backup.days} days since your last backup. Your data lives only on this phone,
              so a fresh copy in Files keeps it safe.
            </p>
            <Link className="btn" to="/settings">Back up now</Link>
          </div>
        )}
        {/* key on pathname replays the ink-fade on navigation */}
        <div className="page" key={pathname}>
          <Outlet />
        </div>
      </main>
      <button className="fab" aria-label="Add an entry" onClick={() => open()}>+</button>
      <nav className="bottom-nav" aria-label="Main">
        <ul>
          {NAV.map((n) => (
            <li key={n.to}>
              <NavLink to={n.to} style={{ '--nav-accent': n.accent } as React.CSSProperties}>
                <PixelIcon name={n.icon} size={22} className="nav-icon" />
                {n.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <Celebrations />
    </>
  )
}
