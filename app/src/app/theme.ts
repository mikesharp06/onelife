import { useEffect, useState } from 'react'

// Theme is a display preference, so it lives in localStorage (read before first paint), not the DB.
export type ThemeChoice = 'system' | 'light' | 'dark'
const KEY = 'onelife.theme'

const media = () => window.matchMedia('(prefers-color-scheme: dark)')

export function resolveTheme(choice: ThemeChoice): 'light' | 'dark' {
  if (choice === 'system') return media().matches ? 'dark' : 'light'
  return choice
}

export function applyTheme(choice: ThemeChoice) {
  const resolved = resolveTheme(choice)
  document.documentElement.dataset.theme = resolved
  const color = resolved === 'dark' ? '#0a0f14' : '#e9eff3'
  document
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((m) => m.setAttribute('content', color))
}

export function getThemeChoice(): ThemeChoice {
  const v = localStorage.getItem(KEY)
  if (v === 'light' || v === 'paper') return 'light'
  if (v === 'dark' || v === 'lamplight') return 'dark'
  return v === 'system' ? 'system' : 'dark'
}

export function useTheme() {
  const [choice, setChoiceState] = useState<ThemeChoice>(getThemeChoice)
  // Apply synchronously so anything reading computed styles on the next render sees the new theme.
  const setChoice = (c: ThemeChoice) => {
    applyTheme(c)
    localStorage.setItem(KEY, c)
    setChoiceState(c)
  }
  useEffect(() => {
    if (choice !== 'system') return
    const m = media()
    const onChange = () => applyTheme('system')
    m.addEventListener('change', onChange)
    return () => m.removeEventListener('change', onChange)
  }, [choice])
  return [choice, setChoice, resolveTheme(choice)] as const
}
