import { NavLink, Outlet, Link, useLocation } from 'react-router'
import { PixelIcon } from '../components/PixelIcon'
import { useQuickAdd } from '../components/QuickAdd'
import { DEMO_FLAG, isDemo } from '../db/schema'
import type { IconName } from '../pixel/icons'

const NAV: { to: string; label: string; icon: IconName; accent?: string }[] = [
  { to: '/', label: 'Today', icon: 'today', accent: 'var(--punk)' },
  { to: '/health', label: 'Health', icon: 'health', accent: 'var(--health)' },
  { to: '/money', label: 'Money', icon: 'money', accent: 'var(--money)' },
  { to: '/fun', label: 'Fun', icon: 'fun', accent: 'var(--fun)' },
  { to: '/review', label: 'Review', icon: 'review' },
]

export function Shell() {
  const { pathname } = useLocation()
  const { open } = useQuickAdd()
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
          <Link
            to="/"
            className="pixel-label"
            style={{ textDecoration: 'none', color: 'var(--ink)' }}
          >
            OneLife
          </Link>
          <Link
            to="/settings"
            aria-label="Settings"
            style={{ color: 'var(--ink-soft)', padding: 8, margin: -8 }}
          >
            <PixelIcon name="gear" size={22} />
          </Link>
        </div>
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
              <NavLink
                to={n.to}
                end={n.to === '/'}
                style={{ '--nav-accent': n.accent } as React.CSSProperties}
              >
                <PixelIcon name={n.icon} size={22} className="nav-icon" />
                {n.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </>
  )
}
