// Only a delivery copy receives an extra top margin. No pixel of the archived
// page is cropped or overwritten. The marker is not in the teacher prompt.
import { parentPort, workerData } from 'node:worker_threads'
import { PNG } from 'pngjs'

const digits = [
  ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  ['11111', '10000', '10000', '11110', '00001', '00001', '11110'],
  ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
]
export function stamp(bytes, code) {
  if (!/^\d{4}$/.test(code)) throw Error('Invalid page receipt')
  if (
    bytes.length < 24 ||
    bytes.readUInt32BE(16) * bytes.readUInt32BE(20) > 6000000 ||
    Math.max(bytes.readUInt32BE(16), bytes.readUInt32BE(20)) > 3200
  )
    throw Error('Oversized page')
  const png = PNG.sync.read(bytes),
    scale = Math.min(15, Math.max(5, Math.ceil(Math.max(png.width, png.height) / 180)))
  const margin = scale * 11,
    w = Math.max(png.width, scale * 29)
  const frame = new PNG({ width: w, height: png.height + margin })
  frame.data.fill(255)
  const ink = (x, y, width, height, level) => {
    for (let row = y; row < y + height; row++)
      for (let i = x; i < x + width; i++) {
        const o = 4 * (row * w + i)
        frame.data[o] = level
        frame.data[o + 1] = level
        frame.data[o + 2] = level
      }
  }
  ink(0, margin - 2, w, 2, 161)
  for (const [index, char] of [...code].entries()) {
    const face = digits[Number(char)]
    for (let y = 0; y < 7; y++)
      for (let x = 0; x < 5; x++)
        if (face[y][x] === '1') ink(scale * (2 + index * 7 + x), scale * (2 + y), scale, scale, 12)
  }
  PNG.bitblt(png, frame, 0, 0, png.width, png.height, 0, margin)
  return PNG.sync.write(frame, { colorType: 2, deflateLevel: 5 })
}
if (parentPort && workerData?.task === 'lesson-visual-pages') {
  const result = workerData.pages.map((p, i) => stamp(Buffer.from(p), workerData.codes[i]))
  parentPort.postMessage(result)
}
