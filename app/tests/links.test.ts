import { describe, expect, it } from 'vitest'
import { applyLog, parseLog, parseLogText } from '../src/domain/links'
import { freshDb } from './helpers'

describe('Shortcut link parsing', () => {
  it('parses each kind', () => {
    expect(parseLogText('https://x.github.io/onelife/#/log/workout?type=Run&min=30&effort=3&ref=a1')).toEqual({
      ok: true, ref: 'a1', command: { kind: 'workout', type: 'Run', minutes: 30, effort: 3, notes: undefined },
    })
    expect(parseLogText('#/log/saw?name=Alex,%20Sam&kind=call')).toMatchObject({ ok: true, command: { names: ['Alex', 'Sam'], how: 'call' } })
    expect(parseLogText('log/checkin?mood=4')).toMatchObject({ ok: true, command: { kind: 'checkin', mood: 4 } })
    expect(parseLogText('log/obs?metric=drinks&value=1')).toMatchObject({ ok: true })
    expect(parseLogText('log/note?text=hello')).toMatchObject({ ok: true, command: { text: 'hello' } })
    expect(parseLogText('log/hobby?name=Guitar&min=45')).toMatchObject({ ok: true })
    expect(parseLogText('log/fun?title=Trivia&rating=5')).toMatchObject({ ok: true })
  })

  it('rejects bad input with a friendly reason', () => {
    for (const bad of ['log/workout', 'log/workout?min=0', 'log/workout?min=30&effort=9', 'log/saw', 'log/saw?name=A&kind=fax',
      'log/checkin', 'log/checkin?mood=7', 'log/obs?metric=workouts&value=1', 'log/obs?metric=nope&value=1', 'log/dance', 'hello']) {
      const r = parseLogText(bad)
      expect(r.ok, bad).toBe(false)
      if (!r.ok) expect(r.error.length).toBeGreaterThan(5)
    }
    expect(parseLog('hobby', new URLSearchParams('min=10')).ok).toBe(false)
  })
})

describe('applying links', () => {
  it('logs once per ref, however many times the link opens', async () => {
    const db = await freshDb()
    const r = parseLogText('log/workout?type=Run&min=30&ref=abc')
    if (!r.ok) throw new Error()
    expect((await applyLog(db, r)).duplicate).toBe(false)
    expect((await applyLog(db, r)).duplicate).toBe(true)
    expect(await db.event.count()).toBe(1)
  })

  it('creates people and interactions for "saw"', async () => {
    const db = await freshDb()
    const r = parseLogText('log/saw?name=Priya&kind=in_person')
    if (!r.ok) throw new Error()
    const res = await applyLog(db, r)
    expect(res.summary).toBe('Saw Priya')
    expect(await db.interaction.count()).toBe(1)
  })

  it('check-ins merge into today', async () => {
    const db = await freshDb()
    for (const t of ['log/checkin?mood=4', 'log/checkin?energy=2']) {
      const r = parseLogText(t)
      if (r.ok) await applyLog(db, r)
    }
    const rows = await db.checkIn.toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ mood: 4, energy: 2 })
  })
})
