// Original 16×16 pixel character for OneLife: a small punk with a coral mohawk.
// Each frame is 16 rows of 16 characters; each character is a palette key ('.' = transparent).

export type Frame = readonly string[]

export const PALETTE: Record<string, string> = {
  K: '#2A2420', // outline ink
  H: '#E8445A', // mohawk (punk coral)
  S: '#F2C9A0', // skin
  E: '#2A2420', // eye
  W: '#FBF7EE', // eye highlight
  B: '#EE9A8E', // blush
  M: '#A8502F', // mouth
  J: '#2F4A6B', // jacket
  j: '#4A6A90', // jacket highlight
  Y: '#D9A441', // star pin
}

const top = [
  '.......HH.......',
  '......HHHH......',
  '......HHHH......',
  '....KKHHHHKK....',
  '...KSSSSSSSSK...',
  '..KSSSSSSSSSSK..',
  '..KSSSSSSSSSSK..',
]
const body = [
  '....KKSSSSKK....',
  '...KJJJKKJJJK...',
  '..KJjJJJJJYJjK..',
  '..KJJJJJJJJJJK..',
  '..KKKKKKKKKKKK..',
]

export const FRAMES = {
  idle: [
    ...top,
    '..KSEWSSSSEWSK..',
    '..KSEESSSSEESK..',
    '..KSBSSSSSSBSK..',
    '...KSSSMMSSSK...',
    ...body,
  ],
  blink: [
    ...top,
    '..KSSSSSSSSSSK..',
    '..KSKKSSSSKKSK..',
    '..KSBSSSSSSBSK..',
    '...KSSSMMSSSK...',
    ...body,
  ],
  happy: [
    ...top,
    '..KSSKSSSSKSSK..',
    '..KSKSKSSKSKSK..',
    '..KSBSSSSSSBSK..',
    '...KSSMMMMSSK...',
    ...body,
  ],
} satisfies Record<string, Frame>

export type FrameName = keyof typeof FRAMES

/** Flatten a frame into filled pixels, for renderers (SVG in the app, PNG for icons). */
export function pixels(frame: Frame, palette = PALETTE) {
  const out: { x: number; y: number; color: string }[] = []
  frame.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const color = palette[row[x]]
      if (color) out.push({ x, y, color })
    }
  })
  return out
}
