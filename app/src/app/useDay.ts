import { useEffect, useState } from 'react'
import { today } from '../lib/time'

/** Today's local day, refreshed when the app comes back to the foreground (e.g. after midnight). */
export function useDay() {
  const [day, setDay] = useState(today)
  useEffect(() => {
    const check = () => setDay(today())
    document.addEventListener('visibilitychange', check)
    const t = window.setInterval(check, 60_000)
    return () => {
      document.removeEventListener('visibilitychange', check)
      window.clearInterval(t)
    }
  }, [])
  return day
}

/** The current time, refreshed every minute and when the app returns to the foreground. */
export function useNow() {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const tick = () => setNow(new Date())
    document.addEventListener('visibilitychange', tick)
    const t = window.setInterval(tick, 60_000)
    return () => {
      document.removeEventListener('visibilitychange', tick)
      window.clearInterval(t)
    }
  }, [])
  return now
}
