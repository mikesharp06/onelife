import { describe, expect, it } from 'vitest'
import { FRAMES, PALETTE } from '../src/pixel/sprites'

describe('avatar sprites', () => {
  for (const [name, frame] of Object.entries(FRAMES)) {
    it(`${name} is 16×16 and only uses palette colors`, () => {
      expect(frame).toHaveLength(16)
      for (const row of frame) {
        expect(row).toHaveLength(16)
        for (const ch of row) expect(ch === '.' || ch in PALETTE).toBe(true)
      }
    })
  }
})
