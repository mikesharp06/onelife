import { useEffect } from 'react'
import { NavLink, Outlet, Link, Navigate, useLocation } from 'react-router'
import { PixelIcon } from '../components/PixelIcon'
import { CommandPrompt } from '../components/CommandPrompt'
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
        <header className="topbar">
          <Link to="/" className="console-brand" aria-label="OneLife home">
            <span className="console-logo" aria-hidden="true">&gt;_</span>
            <span>OneLife</span>
          </Link>
          <CommandPrompt />
          <div className="console-actions">
            <HandoffButton compact />
            <Link to="/settings" className="console-settings" aria-label="Settings">
              <PixelIcon name="gear" size={20} />
            </Link>
          </div>
        </header>
        {onTab && backup && backup.days >= REMIND_AFTER_DAYS && (
          <div className="card" style={{ marginBottom: 'var(--space-4)' }}>
            <p style={{ marginBottom: 'var(--space-3)' }}>
              It's been {backup.days} days since your last backup. Your data lives only on this phone,
              so a fresh copy in Files keeps it safe.
            </p>
            <Link className="btn" to="/settings">Back up now</Link>
          </div>
        )}
        <div className="page" data-dashboard={onTab || undefined} key={pathname}>
          <Outlet />
        </div>
      </main>
      <nav className="bottom-nav" aria-label="Main">
        <div className="console-dock">
          <ul>
            {NAV.map((n) => (
              <li key={n.to}>
                <NavLink to={n.to} style={{ '--nav-accent': n.accent } as React.CSSProperties}>
                  <PixelIcon name={n.icon} size={19} className="nav-icon" />
                  {n.label}
                </NavLink>
              </li>
            ))}
          </ul>
          <button className="console-add" aria-label="Add an entry" onClick={() => open()}>
            <span aria-hidden="true">+</span><span className="console-add-label">New entry</span>
          </button>
        </div>
      </nav>
      <Celebrations />
    </>
  )
}
