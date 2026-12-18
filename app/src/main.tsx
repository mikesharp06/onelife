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
import { Settings } from './routes/Settings'
import { Design } from './routes/Design'
import { ShortcutTest } from './routes/ShortcutTest'
import { db, getMeta, setMeta } from './db/schema'
import { FIRST_OPEN_META } from './app/backupReminder'
import { requestPersistence } from './lib/storage'

applyTheme(getThemeChoice())

// First-run bookkeeping and a request to protect storage from eviction.
getMeta(db, FIRST_OPEN_META, null).then(
  (v) => v ?? setMeta(db, FIRST_OPEN_META, new Date().toISOString()),
)
requestPersistence().catch(() => {})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HashRouter>
      <LockGate>
        <Routes>
          <Route element={<Shell />}>
            <Route index element={<Today />} />
            <Route path="health" element={<Placeholder area="health" />} />
            <Route path="money" element={<Placeholder area="money" />} />
            <Route path="fun" element={<Placeholder area="fun" />} />
            <Route path="review" element={<Placeholder area="review" />} />
            <Route path="settings" element={<Settings />} />
            <Route path="design" element={<Design />} />
            <Route path="shortcut-test" element={<ShortcutTest />} />
            <Route path="*" element={<Today />} />
          </Route>
        </Routes>
      </LockGate>
      <UpdatePrompt />
    </HashRouter>
  </StrictMode>,
)
