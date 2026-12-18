import { useEffect, useState } from 'react'

// Theme is a display preference, so it lives in localStorage (read before first paint), not the DB.
export type ThemeChoice = 'system' | 'paper' | 'lamplight'
const KEY = 'onelife.theme'

const media = () => window.matchMedia('(prefers-color-scheme: dark)')

export function resolveTheme(choice: ThemeChoice): 'paper' | 'lamplight' {
  if (choice === 'system') return media().matches ? 'lamplight' : 'paper'
  return choice
}

export function applyTheme(choice: ThemeChoice) {
  const resolved = resolveTheme(choice)
  document.documentElement.dataset.theme = resolved
  const color = resolved === 'lamplight' ? '#1F1915' : '#F4EEE1'
  document
    .querySelectorAll('meta[name="theme-color"]')
    .forEach((m) => m.setAttribute('content', color))
}

export function getThemeChoice(): ThemeChoice {
  const v = localStorage.getItem(KEY)
  return v === 'paper' || v === 'lamplight' ? v : 'system'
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
