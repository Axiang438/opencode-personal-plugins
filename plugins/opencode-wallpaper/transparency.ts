import type { Context } from "@opencode/plugin/tui/context"
import { RGBA, type OptimizedBuffer } from "@opentui/core"

type RGBABuffer = Uint16Array
type Box = { x: number; y: number; width: number; height: number }
type Color = { r: number; g: number; b: number; a: number; raw: RGBABuffer }
type Scrim = {
  order: number
  x: number
  y: number
  width: number
  height: number
  r: number
  g: number
  b: number
  alpha: number
}

function readColor(value: unknown): Color | undefined {
  if (!value || typeof value !== "object") return
  const buffer = (value as { buffer?: unknown }).buffer
  if (!(buffer instanceof Uint16Array) || buffer.length !== 4) return
  return {
    r: buffer[0] & 255,
    g: buffer[1] & 255,
    b: buffer[2] & 255,
    a: buffer[3] & 255,
    raw: buffer,
  }
}

function rectOf(node: any): Box | undefined {
  const x = typeof node.screenX === "number" ? node.screenX : node.x
  const y = typeof node.screenY === "number" ? node.screenY : node.y
  const width = node.width
  const height = node.height
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) return
  if (width <= 0 || height <= 0) return
  return { x, y, width, height }
}

function childrenOf(node: any): any[] {
  const children = node.getChildren?.()
  if (!Array.isArray(children) || children.length < 2) return children ?? []
  return children.sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0))
}

// Walk visible renderables in OpenTUI's paint order (parent, then children by zIndex).
function walk(
  node: any,
  opacity: number,
  visit: (node: any, opacity: number, order: number, rect?: Box, color?: Color) => void,
  state: { order: number },
  depth = 0,
) {
  if (!node || depth > 64 || node.visible === false) return
  const own = typeof node.opacity === "number" ? node.opacity : 1
  const effective = opacity * own
  if (!(effective > 0)) return
  const order = state.order++
  const rect = rectOf(node)
  let color: Color | undefined
  try {
    color = readColor(node.backgroundColor)
  } catch {}
  visit(node, effective, order, rect, color)
  for (const child of childrenOf(node)) walk(child, effective, visit, state, depth + 1)
}

// OpenCode draws dialogs above a full-frame translucent scrim renderable. Locate
// that layer structurally instead of guessing its composited colors.
function findLayers(root: any, width: number, height: number, panel?: Color) {
  let scrim: Scrim | undefined
  let sidebar: Box | undefined
  const state = { order: 0 }
  walk(root, 1, (_node, opacity, order, rect, color) => {
    // The sidebar normally has padding but no visible left border. Identify the
    // outer right-hand panel by geometry, not a fixed column count.
    if (rect && panel && color?.a === 255 && opacity === 1 && rect.x >= width / 2 &&
        rect.x + rect.width === width && rect.width >= 12 && rect.height >= height * 0.75 &&
        color.r === panel.r && color.g === panel.g && color.b === panel.b &&
        (!sidebar || rect.x < sidebar.x)) sidebar = rect
    if (!rect || !color || color.a <= 0 || color.a >= 255 || opacity <= 0 || opacity > 1) return
    const alpha = (color.a / 255) * opacity
    if (!(alpha > 0) || alpha >= 1) return
    if (rect.x > 0 || rect.y > 0 || rect.x + rect.width < width || rect.y + rect.height < height) return
    scrim = { order, x: rect.x, y: rect.y, width: rect.width, height: rect.height, r: color.r, g: color.g, b: color.b, alpha }
  }, state)
  return { scrim, sidebar }
}

type Palette = { base: number; mode: string; colors: Color[] }
const themePalettes = new WeakMap<object, Palette>()

function themeColors(theme: object, base: number, mode: string): Color[] {
  const cached = themePalettes.get(theme)
  if (cached && cached.base === base && cached.mode === mode) return cached.colors
  const colors = new Map<number, Color>()
  const seen = new WeakSet<object>()
  const scan = (value: unknown, depth: number) => {
    if (!value || depth > 6) return
    if (typeof value === "object") {
      const color = readColor(value)
      if (color) {
        if (color.a === 255) {
          const key = colorKey(color.r, color.g, color.b)
          if (!colors.has(key)) colors.set(key, color)
        }
        return
      }
      if (seen.has(value)) return
      seen.add(value)
      for (const child of Object.values(value)) {
        if (typeof child !== "function") scan(child, depth + 1)
      }
    }
  }
  scan(theme, 0)
  const list = [...colors.values()]
  themePalettes.set(theme, { base, mode, colors: list })
  return list
}

function compositeChannel(base: number, source: number, alpha: number) {
  return Math.round(base * (1 - alpha) + source * alpha)
}

function colorKey(r: number, g: number, b: number) {
  return (r << 16) | (g << 8) | b
}

function contains(rect: Box, x: number, y: number) {
  return x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height
}

export function revealBackground(context: Context) {
  const renderer = context.renderer
  const background = RGBA.defaultBackground()
  const target = background.buffer
  const white = RGBA.fromHex("#ffffff")
  const fallbacks = new Map<number, RGBABuffer | null>()
  let lastScrim = ""

  function paint(frame: OptimizedBuffer) {
    const base = context.theme.background.base.buffer
    const { bg, fg, char } = frame.buffers
    if (base?.length !== 4 || target.length !== 4 || !(bg instanceof Uint16Array)) return
    const width = frame.width
    const height = frame.height
    const baseR = base[0] & 255
    const baseG = base[1] & 255
    const baseB = base[2] & 255
    const baseA = base[3] & 255
    const baseKey = colorKey(baseR, baseG, baseB)

    const panel = readColor(context.theme.background.raised?.base)
    const { scrim, sidebar } = findLayers(renderer.root, width, height, panel)
    if (!scrim) {
      const border = readColor(context.theme.border?.base)
      const panelKey = panel && colorKey(panel.r, panel.g, panel.b)
      // The prompt and hovered tool cards share the raised high surface.
      const high = readColor(context.theme.background.raised?.high)
      const highKey = high && colorKey(high.r, high.g, high.b)
      for (let i = 0; i < bg.length; i += 4) {
        const key = colorKey(bg[i] & 255, bg[i + 1] & 255, bg[i + 2] & 255)
        const alpha = bg[i + 3] & 255
        const visibleSurface = (key === baseKey && alpha === baseA) ||
          (key === panelKey && alpha === panel?.a) || (key === highKey && alpha === high?.a)
        if (!visibleSurface) continue
        const glyph = char[i / 4]
        // OpenCode draws the prompt's bottom as ╹ followed by a row of ▀
        // in the prompt fill color. Clearing the background alone leaves this ink.
        if (glyph === 0x2579) {
          const start = i / 4 + 1
          const limit = start + width - 1 - ((start - 1) % width)
          let end = start
          while (end < limit && char[end] === 0x2580) end++
          if (end - start >= 8) char.fill(32, start, end)
        }
        if (border && glyph >= 0x2500 && glyph <= 0x257f &&
            (fg[i] & 255) === border.r && (fg[i + 1] & 255) === border.g && (fg[i + 2] & 255) === border.b) {
          fg.set(white.buffer, i)
        }
        bg[i] = target[0]
        bg[i + 1] = target[1]
        bg[i + 2] = target[2]
        bg[i + 3] = target[3]
      }
      if (sidebar) {
        const x = Math.floor(sidebar.x)
        const end = Math.min(height, sidebar.y + sidebar.height)
        for (let y = Math.max(0, Math.ceil(sidebar.y)); y < end; y++) {
          const cell = y * width + x
          if (char[cell] === 32 && bg[cell * 4 + 1] === target[1]) {
            frame.setCell(x, y, "│", white, background)
          }
        }
      }
      return
    }

    const scrimKey = `${scrim.r}/${scrim.g}/${scrim.b}/${scrim.alpha.toFixed(4)}`
    if (scrimKey !== lastScrim) {
      fallbacks.clear()
      lastScrim = scrimKey
    }

    const candidates = new Map<number, Color>()
    for (const color of themeColors(context.theme, baseKey, context.themeMode)) {
      candidates.set(colorKey(color.r, color.g, color.b), color)
    }
    const protectedRects: Box[] = []
    const state = { order: 0 }
    walk(renderer.root, 1, (_node, opacity, order, rect, color) => {
      if (order < scrim.order) {
        if (color && color.a === 255 && opacity === 1) {
          candidates.set(colorKey(color.r, color.g, color.b), color)
        }
        return
      }
      if (order <= scrim.order || !rect || !color || color.a !== 255 || opacity !== 1) return
      const x0 = Math.max(0, Math.floor(rect.x))
      const y0 = Math.max(0, Math.floor(rect.y))
      const x1 = Math.min(width, Math.ceil(rect.x + rect.width))
      const y1 = Math.min(height, Math.ceil(rect.y + rect.height))
      if (x1 <= x0 || y1 <= y0) return
      if (protectedRects.some(existing => contains(existing, x0, y0) && contains(existing, x1 - 1, y1 - 1))) return
      protectedRects.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 })
    }, state)

    const restore = new Map<number, RGBABuffer>()
    const baseComposite = colorKey(
      compositeChannel(baseR, scrim.r, scrim.alpha),
      compositeChannel(baseG, scrim.g, scrim.alpha),
      compositeChannel(baseB, scrim.b, scrim.alpha),
    )
    restore.set(baseComposite, target)
    for (const color of candidates.values()) {
      if (colorKey(color.r, color.g, color.b) === baseKey) continue
      const composite = colorKey(
        compositeChannel(color.r, scrim.r, scrim.alpha),
        compositeChannel(color.g, scrim.g, scrim.alpha),
        compositeChannel(color.b, scrim.b, scrim.alpha),
      )
      if (composite !== baseComposite) restore.set(composite, color.raw)
    }

    const sx0 = Math.max(0, Math.floor(scrim.x))
    const sy0 = Math.max(0, Math.floor(scrim.y))
    const sx1 = Math.min(width, Math.ceil(scrim.x + scrim.width))
    const sy1 = Math.min(height, Math.ceil(scrim.y + scrim.height))

    // Recover backgrounds whose color is not in the palette by inverting the
    // scrim blend, checking that the recovered color composites back exactly.
    const unknown = (key: number): RGBABuffer | null => {
      if (fallbacks.has(key)) return fallbacks.get(key) ?? null
      const solve = (out: number, source: number) => {
        let best = -1
        let distance = Infinity
        const ideal = (out - source * scrim.alpha) / (1 - scrim.alpha)
        for (let candidate = 0; candidate < 256; candidate++) {
          if (compositeChannel(candidate, source, scrim.alpha) !== out) continue
          const gap = Math.abs(candidate - ideal)
          if (gap < distance) {
            distance = gap
            best = candidate
          }
        }
        return best
      }
      const r = solve((key >> 16) & 255, scrim.r)
      const g = solve((key >> 8) & 255, scrim.g)
      const b = solve(key & 255, scrim.b)
      const result = r < 0 || g < 0 || b < 0 ? null : Uint16Array.of(r, g, b, 255)
      fallbacks.set(key, result)
      return result
    }

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4
        const inScrim = x >= sx0 && x < sx1 && y >= sy0 && y < sy1
        if (!inScrim) {
          if ((bg[i] & 255) === baseR && (bg[i + 1] & 255) === baseG && (bg[i + 2] & 255) === baseB && (bg[i + 3] & 255) === baseA) {
            bg[i] = target[0]
            bg[i + 1] = target[1]
            bg[i + 2] = target[2]
            bg[i + 3] = target[3]
          }
          continue
        }
        if ((bg[i + 3] & 255) !== 255) continue
        let covered = false
        for (let r = 0; r < protectedRects.length; r++) {
          const rect = protectedRects[r]
          if (x >= rect.x && y >= rect.y && x < rect.x + rect.width && y < rect.y + rect.height) {
            covered = true
            break
          }
        }
        if (covered) continue
        const key = colorKey(bg[i] & 255, bg[i + 1] & 255, bg[i + 2] & 255)
        const result = restore.get(key) ?? unknown(key)
        if (!result) continue
        bg[i] = result[0]
        bg[i + 1] = result[1]
        bg[i + 2] = result[2]
        bg[i + 3] = result[3]
      }
    }
  }

  renderer.addPostProcessFn(paint)
  renderer.requestRender()
  return () => {
    renderer.removePostProcessFn(paint)
    renderer.requestRender()
  }
}
