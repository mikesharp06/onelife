import { describe, expect, it } from 'vitest'
import { localDayBounds, toLocalDay, tzOffsetMinutes } from '../src/lib/time'

describe('local day bucketing (America/Chicago)', () => {
  it('buckets late-evening UTC instants into the previous local day', () => {
    expect(toLocalDay('2026-12-18T05:30:00Z')).toBe('2026-12-17') // 11:30 pm CST
    expect(toLocalDay('2026-12-18T06:00:00Z')).toBe('2026-12-18') // midnight CST
    expect(toLocalDay('2026-07-04T04:59:59Z')).toBe('2026-07-03') // 11:59:59 pm CDT
    expect(toLocalDay('2026-07-04T05:00:00Z')).toBe('2026-07-04')
  })

  it('knows the offset in winter and summer', () => {
    expect(tzOffsetMinutes(new Date('2026-01-15T12:00:00Z'))).toBe(-360)
    expect(tzOffsetMinutes(new Date('2026-07-15T12:00:00Z'))).toBe(-300)
  })

  it('gives a normal day 24 hours', () => {
    const { start, end } = localDayBounds('2026-12-17')
    expect(start.toISOString()).toBe('2026-12-17T06:00:00.000Z')
    expect(end.toISOString()).toBe('2026-12-18T06:00:00.000Z')
  })

  it('gives the spring-forward day 23 hours (2026-03-08)', () => {
    const { start, end } = localDayBounds('2026-03-08')
    expect(start.toISOString()).toBe('2026-03-08T06:00:00.000Z')
    expect(end.toISOString()).toBe('2026-03-09T05:00:00.000Z')
    expect((end.getTime() - start.getTime()) / 3_600_000).toBe(23)
  })

  it('gives the fall-back day 25 hours (2026-11-01)', () => {
    const { start, end } = localDayBounds('2026-11-01')
    expect(start.toISOString()).toBe('2026-11-01T05:00:00.000Z')
    expect(end.toISOString()).toBe('2026-11-02T06:00:00.000Z')
    expect((end.getTime() - start.getTime()) / 3_600_000).toBe(25)
  })

  it('round-trips: every instant falls inside its own local day bounds', () => {
    for (
      let t = Date.parse('2026-03-07T00:00:00Z');
      t < Date.parse('2026-03-10T00:00:00Z');
      t += 1_800_000
    ) {
      const day = toLocalDay(new Date(t))
      const { start, end } = localDayBounds(day)
      expect(t >= start.getTime() && t < end.getTime()).toBe(true)
    }
  })
})
