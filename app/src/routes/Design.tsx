import { useCallback, useEffect, useState } from 'react'
import { Avatar } from '../components/Avatar'
import { Marks } from '../components/Marks'
import { LineChart, type Point } from '../components/LineChart'
import { StampGrid } from '../components/StampGrid'
import { Jar } from '../components/Jar'
import { Milestone } from '../components/Milestone'
import { PixelIcon } from '../components/PixelIcon'
import { ICONS, type IconName } from '../pixel/icons'
import { useTheme } from '../app/theme'

// Hard-coded sample data for the style tile only.
const SLEEP: Point[] = [
  { label: 'Mon', value: 6.4 },
  { label: 'Tue', value: 7.1 },
  { label: 'Wed', value: 6.8 },
  { label: 'Thu', value: 7.6 },
  { label: 'Fri', value: 6.2 },
  { label: 'Sat', value: 8.1 },
  { label: 'Sun', value: 7.4 },
]
const STEPS: Point[] = [
  { label: 'W1', value: 5200 },
  { label: 'W2', value: 6100 },
  { label: 'W3', value: 5800 },
  { label: 'W4', value: 7300 },
  { label: 'W5', value: 6900 },
  { label: 'W6', value: 8200 },
]
const WORKOUT_DAYS = new Set([1, 3, 4, 7, 9, 10, 12, 15, 16, 17])

const SWATCHES: { name: string; v: string; on: string }[] = [
  { name: 'Paper', v: '--paper', on: '--ink' },
  { name: 'Card', v: '--card', on: '--ink' },
  { name: 'Ink', v: '--ink', on: '--paper' },
  { name: 'Ink soft', v: '--ink-soft', on: '--paper' },
  { name: 'Health · sage', v: '--health', on: '--card' },
  { name: 'Money · ink-blue', v: '--money', on: '--card' },
  { name: 'Fun · terracotta', v: '--fun', on: '--card' },
  { name: 'Punk accent', v: '--punk', on: '--punk-ink' },
]

function luminance(hex: string) {
  const h = hex.trim().replace('#', '')
  const c = [0, 2, 4]
    .map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
}
function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}

function Palette({ theme }: { theme: string }) {
  const [vals, setVals] = useState<Record<string, string>>({})
  useEffect(() => {
    const cs = getComputedStyle(document.documentElement)
    const read = (v: string) => cs.getPropertyValue(v).trim()
    // Reading computed CSS is a sync with the DOM after the theme attribute changes.
    // oxlint-disable-next-line react/set-state-in-effect
    setVals(
      Object.fromEntries(
        SWATCHES.flatMap((s) => [
          [s.v, read(s.v)],
          [s.on, read(s.on)],
        ]),
      ),
    )
  }, [theme])
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 'var(--space-3)' }}>
      {SWATCHES.map((s) => {
        const bg = vals[s.v]
        const fg = vals[s.on]
        const ratio = bg && fg ? contrast(bg, fg) : 0
        return (
          <div
            key={s.v}
            style={{
              background: `var(${s.v})`,
              color: `var(${s.on})`,
              border: 'var(--hairline)',
              borderRadius: 'var(--radius)',
              padding: 'var(--space-3)',
              minHeight: 84,
            }}
          >
            <div style={{ fontWeight: 600 }}>{s.name}</div>
            <div className="small" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {bg}
            </div>
            <div className="small" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {ratio
                ? `${ratio.toFixed(2)}:1 ${ratio >= 4.5 ? 'AA' : ratio >= 3 ? 'AA large' : '✕'}`
                : ''}
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function Design() {
  const [theme, setTheme, resolved] = useTheme()
  const [mood, setMood] = useState<number | null>(4)
  const [energy, setEnergy] = useState<number | null>(3)
  const [stress, setStress] = useState<number | null>(2)
  const [cheer, setCheer] = useState(false)
  const done = useCallback(() => setCheer(false), [])

  return (
    <div className="stack">
      <header>
        <div className="pixel-label">Style tile · Phase 0</div>
        <h1>Calm pixel zine</h1>
        <p className="soft">
          A calm paper notebook, with a little pixel friend and a punk sticker here and there.
        </p>
        <div className="seg" role="group" aria-label="Theme">
          <button
            aria-pressed={resolved === 'paper' && theme !== 'system'}
            onClick={() => setTheme('paper')}
          >
            Paper
          </button>
          <button
            aria-pressed={resolved === 'lamplight' && theme !== 'system'}
            onClick={() => setTheme('lamplight')}
          >
            Lamplight
          </button>
          <button aria-pressed={theme === 'system'} onClick={() => setTheme('system')}>
            Match phone
          </button>
        </div>
      </header>

      <section>
        <h2>Palette</h2>
        <Palette theme={resolved} />
        <p className="margin-note" style={{ marginTop: 'var(--space-3)' }}>
          contrast ratios are measured live from the theme
        </p>
      </section>

      <section className="card">
        <h2>Type</h2>
        <div className="big-num">8,214</div>
        <div className="pixel-label" style={{ marginBottom: 'var(--space-4)' }}>
          Steps today
        </div>
        <h1 style={{ marginBottom: 'var(--space-2)' }}>Display · Fraunces</h1>
        <h2>Heading two</h2>
        <h3>Heading three</h3>
        <p>
          Body text is Newsreader: a calm, readable serif for notes and the weekly letter. Numbers
          are tabular so columns line up: <span className="num">1,204.50</span> ·{' '}
          <span className="num">98.60</span>.
        </p>
        <p>
          <span className="pixel-label">Pixel label · Silkscreen</span> is used for small tags only,
          never for data.
        </p>
        <p className="margin-note">margin notes look like this</p>
      </section>

      <section>
        <h2>Avatar</h2>
        <div className="card halftone">
          <span className="sticker">Original</span>
          <div className="row" style={{ justifyContent: 'space-around' }}>
            <figure style={{ margin: 0, textAlign: 'center' }}>
              <Avatar size={96} />
              <figcaption className="pixel-label">Idle · blinks</figcaption>
            </figure>
            <figure style={{ margin: 0, textAlign: 'center' }}>
              <Avatar size={96} mood="happy" />
              <figcaption className="pixel-label">Happy</figcaption>
            </figure>
          </div>
          <div
            className="row"
            style={{
              justifyContent: 'center',
              marginTop: 'var(--space-4)',
              gap: 'var(--space-4)',
              color: 'var(--ink-soft)',
            }}
          >
            {(Object.keys(ICONS) as IconName[]).map((n) => (
              <PixelIcon key={n} name={n} size={22} />
            ))}
          </div>
        </div>
      </section>

      <section className="card ruled">
        <span className="tape" aria-hidden="true" />
        <h2>Daily check-in</h2>
        <Marks label="Mood" value={mood} onChange={setMood} color="var(--fun)" />
        <Marks label="Energy" value={energy} onChange={setEnergy} color="var(--health)" />
        <Marks label="Stress" value={stress} onChange={setStress} color="var(--money)" />
        <p className="margin-note" style={{ marginTop: 'var(--space-3)' }}>
          one tap each, no sliders
        </p>
      </section>

      <section className="card health">
        <div className="spread">
          <h2>Sleep this week</h2>
          <span className="pixel-label">hours</span>
        </div>
        <LineChart data={SLEEP} unit="h" color="var(--health)" note="best night" />
        <p className="small soft">Tap a dot for the exact number.</p>
      </section>

      <section className="card">
        <div className="spread">
          <h2>Steps, sketched</h2>
          <span className="pixel-label">weekly avg</span>
        </div>
        <LineChart data={STEPS} color="var(--ink)" sketched note="best week since October" />
      </section>

      <section className="card health">
        <h2>Workouts · December</h2>
        <StampGrid
          year={2026}
          month={12}
          stamped={WORKOUT_DAYS}
          label="Workout days in December 2026"
        />
        <p className="margin-note" style={{ marginTop: 'var(--space-3)' }}>
          10 workouts so far: a nice rhythm
        </p>
      </section>

      <section className="card money">
        <h2>Savings</h2>
        <Jar saved={3250} target={5000} label="Emergency fund" />
      </section>

      <section className="card fun">
        <span className="sticker">Rare</span>
        <h2>Milestone moment</h2>
        <p className="soft">
          Shown only for real milestones, like hitting a goal for the month. Never for streaks,
          never with guilt.
        </p>
        <button className="btn primary" onClick={() => setCheer(true)}>
          <PixelIcon name="sparkle" size={16} /> Play it
        </button>
      </section>

      <section className="card">
        <h2>Buttons</h2>
        <div className="btn-row">
          <button className="btn primary">Primary</button>
          <button className="btn">Secondary</button>
          <button className="btn quiet">Quiet</button>
          <button className="btn danger">Danger</button>
        </div>
      </section>

      {cheer && <Milestone message="You hit your workout goal this month!" onDone={done} />}
    </div>
  )
}
