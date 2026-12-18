import { describe, expect, it } from 'vitest'
import { applyLog, parseLog, parseLogText } from '../src/domain/links'
import { freshDb } from './helpers'

describe('Shortcut link parsing', () => {
  it('parses each kind', () => {
    expect(parseLogText('https://x.github.io/onelife/#/log/workout?type=Run&min=30&effort=3&ref=a1')).toEqual({
      ok: true, ref: 'a1', command: { kind: 'workout', type: 'Run', minutes: 30, effort: 3, notes: undefined },
    })
    expect(parseLogText('#/log/saw?name=Alex,%20Sam&kind=call')).toMatchObject({ ok: true, command: { names: ['Alex', 'Sam'], how: 'call' } })
    expect(parseLogText('log/saved?amount=50&label=Trip%20fund')).toMatchObject({ ok: true, command: { kind: 'saved', amount: 50, label: 'Trip fund' } })
    expect(parseLogText('log/obs?metric=drinks&value=1')).toMatchObject({ ok: true })
    expect(parseLogText('log/hobby?name=Guitar&min=45')).toMatchObject({ ok: true })
    expect(parseLogText('log/fun?title=Trivia&rating=5')).toMatchObject({ ok: true })
  })

  it('rejects bad input with a friendly reason', () => {
    for (const bad of ['log/workout', 'log/workout?min=0', 'log/workout?min=30&effort=9', 'log/saw', 'log/saw?name=A&kind=fax',
      'log/checkin?mood=4', 'log/note?text=hi', 'log/saved', 'log/saved?amount=-5', 'log/obs?metric=money_saved&value=5', 'log/obs?metric=workouts&value=1', 'log/obs?metric=nope&value=1', 'log/dance', 'hello']) {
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

  it('saves money entries once per ref', async () => {
    const db = await freshDb()
    for (let i = 0; i < 2; i++) {
      const r = parseLogText('log/saved?amount=25&ref=s1')
      if (r.ok) await applyLog(db, r)
    }
    const rows = await db.event.where('type').equals('saving').toArray()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ amount: 25, title: 'Saved' })
  })
})
