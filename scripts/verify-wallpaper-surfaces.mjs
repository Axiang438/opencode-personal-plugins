import assert from 'node:assert/strict'
import { OptimizedBuffer, RGBA } from '@opentui/core'
import { revealBackground } from '../plugins/opencode-wallpaper/transparency.ts'

const color = hex => RGBA.fromHex(hex)
const base = color('#0a0a0a'), panel = color('#151515'), input = color('#1f1f1f')
const border = color('#454545'), text = color('#abbccd'), diff = color('#103020')
const theme = { background: { base, raised: { base: panel, high: input } }, border: { base: border } }
let paint
const renderer = { addPostProcessFn(fn) { paint = fn }, requestRender() {} }
revealBackground({ renderer, theme })
const cells = colors => Uint16Array.from(colors.flatMap(c => [...c.buffer]))
const buffers = { bg: cells([base, panel, panel, input, diff]), fg: cells([text, text, border, text, text]), char: Uint32Array.from([32, 65, 0x2502, 32, 43]) }
paint({ width: 5, height: 1, buffers })
const transparent = RGBA.defaultBackground()
assert.deepEqual(buffers.bg, cells([transparent, transparent, transparent, transparent, diff]), 'input, code and sidebar should show wallpaper without losing diff highlighting')
assert.deepEqual(buffers.fg, cells([text, text, color('#ffffff'), text, text]), 'only separator should turn white')

// Repaint the same code cell as the pointer enters and leaves the tool card.
for (const surface of [panel, input, panel]) {
  buffers.bg.set(surface.buffer, 4)
  paint({ width: 5, height: 1, buffers })
  assert.deepEqual(buffers.bg.slice(4, 8), transparent.buffer, 'hover should not hide wallpaper')
  assert.deepEqual(buffers.fg.slice(4, 8), text.buffer)
}

const frame = OptimizedBuffer.create(60, 10, 'wcwidth')
try {
  renderer.root = { x: 40, y: 1, width: 20, height: 9, backgroundColor: panel }
  for (let y = 0; y < 10; y++) {
    for (let x = 0; x < 60; x++) frame.setCell(x, y, ' ', text, y && x >= 40 ? panel : base)
  }
  frame.setCell(40, 3, 'A', text, panel)
  paint(frame)
  const { char, bg, fg } = frame.buffers
  const at = 60 + 40
  assert.equal(char[40], 32)
  assert.equal(char[at], 32, "sidebar padding should remain blank")
  assert.deepEqual(fg.slice(at * 4, at * 4 + 4), text.buffer)
  assert.deepEqual(bg.slice(at * 4, at * 4 + 4), transparent.buffer)
  assert.equal(char[3 * 60 + 40], 65)
} finally { frame.destroy() }

// OpenCode paints the bottom of the prompt with foreground upper half blocks.
const edge = OptimizedBuffer.create(60, 10, 'wcwidth')
try {
  renderer.root = undefined
  for (let x = 1; x < 48; x++) edge.setCell(x, 8, '▀', input, base)
  edge.setCell(0, 8, '╹', text, base)
  edge.setCell(50, 8, '▀', input, base)
  for (let x = 1; x < 48; x++) edge.setCell(x, 7, '▀', text, base)
  paint(edge)
  const { char } = edge.buffers
  assert.ok(char.slice(481, 528).every(c => c === 32), 'prompt bottom edge should show wallpaper')
  assert.equal(char[480], 0x2579)
  assert.equal(char[530], 0x2580)
  assert.equal(char[421], 0x2580)
} finally { edge.destroy() }
console.log('Wallpaper panel, separator and prompt edge checks passed')
