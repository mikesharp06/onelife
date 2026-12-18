import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter, Route, Routes } from 'react-router'
import '@fontsource/fraunces/400.css'
import '@fontsource/fraunces/600.css'
import '@fontsource/newsreader/400.css'
import '@fontsource/newsreader/400-italic.css'
import '@fontsource/newsreader/600.css'
import '@fontsource/silkscreen/400.css'
import './styles/tokens.css'
import './styles/base.css'
import { applyTheme, getThemeChoice } from './app/theme'
import { Shell } from './app/Shell'
import { LockGate } from './app/LockGate'
import { UpdatePrompt } from './app/UpdatePrompt'
import { Today } from './routes/Today'
import { Placeholder } from './routes/Placeholder'
import { Health } from './routes/Health'
import { Fun } from './routes/Fun'
import { Goals, GoalForm } from './routes/Goals'
import { GoalDetail } from './routes/GoalDetail'
import { Log } from './routes/Log'
import { ToastProvider } from './components/Toast'
import { QuickAddProvider } from './components/QuickAdd'
import { Settings } from './routes/Settings'
import { Design } from './routes/Design'
import { ShortcutTest } from './routes/ShortcutTest'
import { db, getMeta, isDemo, setMeta } from './db/schema'
import { today } from './lib/time'
import { FIRST_OPEN_META } from './app/backupReminder'
import { requestPersistence } from './lib/storage'

applyTheme(getThemeChoice())

// First-run bookkeeping and a request to protect storage from eviction.
getMeta(db, FIRST_OPEN_META, null).then(
  (v) => v ?? setMeta(db, FIRST_OPEN_META, new Date().toISOString()),
)
requestPersistence().catch(() => {})

// Sample-data mode: fill the separate demo database the first time it opens.
if (isDemo()) {
  db.event.count().then(async (n) => {
    if (n > 0) return
    const { seed } = await import('./dev/seed')
    await seed(db, today())
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <ToastProvider>
      <QuickAddProvider>
      <LockGate>
        <Routes>
          <Route element={<Shell />}>
            <Route index element={<Today />} />
            <Route path="health" element={<Health />} />
            <Route path="money" element={<Placeholder area="money" />} />
            <Route path="fun" element={<Fun />} />
            <Route path="goals" element={<Goals />} />
            <Route path="goals/new" element={<GoalForm />} />
            <Route path="goals/:id" element={<GoalDetail />} />
            <Route path="goals/:id/edit" element={<GoalForm />} />
            <Route path="log/:kind" element={<Log />} />
            <Route path="review" element={<Placeholder area="review" />} />
            <Route path="settings" element={<Settings />} />
            <Route path="design" element={<Design />} />
            <Route path="shortcut-test" element={<ShortcutTest />} />
            <Route path="*" element={<Today />} />
          </Route>
        </Routes>
      </LockGate>
      </QuickAddProvider>
      </ToastProvider>
      <UpdatePrompt />
    </HashRouter>
  </StrictMode>,
)
