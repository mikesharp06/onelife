// Renders the OneLife prompt into PNG app icons with Node's built-in modules.
import { writeFileSync, mkdirSync } from 'node:fs'
import { deflateSync } from 'node:zlib'

const background = [0x0a, 0x0f, 0x14]
const foreground = [0xa7, 0xf4, 0xc5]
const prompt = [
  '##.............',
  '.###...........',
  '...###.........',
  '.....##........',
  '...###.........',
  '.###...........',
  '##.............',
  '........#######',
  '........#######',
]

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
const crc32 = (buf) => {
  let c = 0xffffffff
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
const chunk = (type, data) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}

function png(size, fraction) {
  const px = new Uint8Array(size * size * 3)
  for (let i = 0; i < size * size; i++) px.set(background, i * 3)
  const cell = Math.floor((size * fraction) / prompt[0].length)
  const left = Math.floor((size - cell * prompt[0].length) / 2)
  const top = Math.floor((size - cell * prompt.length) / 2)
  for (const [y, row] of prompt.entries()) {
    for (const [x, pixel] of Array.from(row).entries()) {
      if (pixel !== '#') continue
      for (let dy = 0; dy < cell; dy++) {
        for (let dx = 0; dx < cell; dx++) {
          const col = left + x * cell + dx
          const line = top + y * cell + dy
          px.set(foreground, (line * size + col) * 3)
        }
      }
    }
  }
  const raw = Buffer.alloc(size * (size * 3 + 1))
  for (let y = 0; y < size; y++) {
    raw[y * (size * 3 + 1)] = 0
    Buffer.from(px.buffer, y * size * 3, size * 3).copy(raw, y * (size * 3 + 1) + 1)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const dir = new URL('../public/icons/', import.meta.url)
mkdirSync(dir, { recursive: true })
// 0.62 keeps the prompt inside the maskable-icon safe zone.
for (const [name, size] of [
  ['apple-touch-icon', 180],
  ['icon-192', 192],
  ['icon-512', 512],
]) {
  writeFileSync(new URL(`${name}.png`, dir), png(size, 0.62))
}
console.log('icons written to public/icons/')
