import { useEffect, useState } from 'react'
import { FRAMES, pixels, type FrameName } from '../pixel/sprites'

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

/** The OneLife pixel character. Blinks now and then; shows a happy frame when `mood="happy"`. */
export function Avatar({
  size = 96,
  mood = 'idle',
  label = 'Your pixel avatar',
}: {
  size?: number
  mood?: 'idle' | 'happy'
  label?: string
}) {
  const [blink, setBlink] = useState(false)

  useEffect(() => {
    if (mood !== 'idle' || reducedMotion()) return
    let timer: number
    const loop = () => {
      timer = window.setTimeout(
        () => {
          setBlink(true)
          window.setTimeout(() => setBlink(false), 140)
          loop()
        },
        2800 + Math.random() * 2600,
      )
    }
    loop()
    return () => window.clearTimeout(timer)
  }, [mood])

  const frame: FrameName = mood === 'happy' ? 'happy' : blink ? 'blink' : 'idle'
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      shapeRendering="crispEdges"
      role="img"
      aria-label={label}
    >
      {pixels(FRAMES[frame]).map(({ x, y, color }) => (
        <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={color} />
      ))}
    </svg>
  )
}
