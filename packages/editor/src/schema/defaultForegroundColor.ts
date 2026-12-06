const DEFAULT_FOREGROUND_KEYWORDS = new Set([
  'black',
  'white',
  'initial',
  'inherit',
  'unset',
  'revert',
  'revert-layer',
  'currentcolor',
  'windowtext',
  'canvastext',
  'transparent',
])

interface RgbaColor {
  r: number
  g: number
  b: number
  a: number
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function parseAlpha(raw: string | undefined): number {
  if (!raw) return 1
  const v = raw.trim()
  if (v === 'none') return 0
  if (v.endsWith('%')) {
    const n = Number.parseFloat(v.slice(0, -1))
    return Number.isFinite(n) ? clamp(n / 100, 0, 1) : 1
  }
  const n = Number.parseFloat(v)
  return Number.isFinite(n) ? clamp(n, 0, 1) : 1
}

function parseRgbChannel(raw: string): number | null {
  const v = raw.trim()
  if (v === 'none') return 0
  if (v.endsWith('%')) {
    const n = Number.parseFloat(v.slice(0, -1))
    return Number.isFinite(n) ? clamp((n / 100) * 255, 0, 255) : null
  }
  const n = Number.parseFloat(v)
  return Number.isFinite(n) ? clamp(n, 0, 255) : null
}

function parseUnitChannel(raw: string): number | null {
  const v = raw.trim()
  if (v === 'none') return 0
  if (v.endsWith('%')) {
    const n = Number.parseFloat(v.slice(0, -1))
    return Number.isFinite(n) ? clamp(n / 100, 0, 1) : null
  }
  const n = Number.parseFloat(v)
  return Number.isFinite(n) ? clamp(n, 0, 1) : null
}

function parseHueDegrees(raw: string): number | null {
  const v = raw.trim()
  if (v === 'none') return 0
  let deg: number
  if (v.endsWith('deg')) deg = Number.parseFloat(v.slice(0, -3))
  else if (v.endsWith('grad')) deg = Number.parseFloat(v.slice(0, -4)) * 0.9
  else if (v.endsWith('rad')) deg = (Number.parseFloat(v.slice(0, -3)) * 180) / Math.PI
  else if (v.endsWith('turn')) deg = Number.parseFloat(v.slice(0, -4)) * 360
  else deg = Number.parseFloat(v)
  if (!Number.isFinite(deg)) return null
  return ((deg % 360) + 360) % 360
}

function parsePercent(raw: string): number | null {
  const v = raw.trim()
  if (v === 'none') return 0
  if (!v.endsWith('%')) return null
  const n = Number.parseFloat(v.slice(0, -1))
  return Number.isFinite(n) ? clamp(n / 100, 0, 1) : null
}

function parseHexColor(v: string): RgbaColor | null {
  if (!/^#[\da-f]+$/.test(v)) return null
  const hex = v.slice(1)
  if (hex.length === 3 || hex.length === 4) {
    const r = Number.parseInt(hex[0] + hex[0], 16)
    const g = Number.parseInt(hex[1] + hex[1], 16)
    const b = Number.parseInt(hex[2] + hex[2], 16)
    const a = hex.length === 4 ? Number.parseInt(hex[3] + hex[3], 16) / 255 : 1
    return { r, g, b, a }
  }
  if (hex.length === 6 || hex.length === 8) {
    const r = Number.parseInt(hex.slice(0, 2), 16)
    const g = Number.parseInt(hex.slice(2, 4), 16)
    const b = Number.parseInt(hex.slice(4, 6), 16)
    const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1
    return { r, g, b, a }
  }
  return null
}

function splitChannelsAndAlpha(body: string): { channels: string[]; alphaRaw?: string } {
  const slashIdx = body.indexOf('/')
  const channelsPart = slashIdx >= 0 ? body.slice(0, slashIdx) : body
  const alphaRaw = slashIdx >= 0 ? body.slice(slashIdx + 1).trim() : undefined
  const channels = channelsPart.trim().split(/[\s,]+/).filter(Boolean)
  if (alphaRaw === undefined && channelsPart.includes(',') && channels.length === 4) {
    return { channels: channels.slice(0, 3), alphaRaw: channels[3] }
  }
  return { channels, alphaRaw }
}

function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  let r1: number
  let g1: number
  let b1: number
  if (h < 60) [r1, g1, b1] = [c, x, 0]
  else if (h < 120) [r1, g1, b1] = [x, c, 0]
  else if (h < 180) [r1, g1, b1] = [0, c, x]
  else if (h < 240) [r1, g1, b1] = [0, x, c]
  else if (h < 300) [r1, g1, b1] = [x, 0, c]
  else [r1, g1, b1] = [c, 0, x]
  return {
    r: (r1 + m) * 255,
    g: (g1 + m) * 255,
    b: (b1 + m) * 255,
  }
}

function parseSrgbColor(v: string): RgbaColor | null {
  if (v.startsWith('#')) return parseHexColor(v)

  const rgbMatch = v.match(/^rgba?\(([^)]+)\)$/)
  if (rgbMatch) {
    const { channels, alphaRaw } = splitChannelsAndAlpha(rgbMatch[1])
    if (channels.length !== 3) return null
    const r = parseRgbChannel(channels[0])
    const g = parseRgbChannel(channels[1])
    const b = parseRgbChannel(channels[2])
    if (r === null || g === null || b === null) return null
    return { r, g, b, a: parseAlpha(alphaRaw) }
  }

  const hslMatch = v.match(/^hsla?\(([^)]+)\)$/)
  if (hslMatch) {
    const { channels, alphaRaw } = splitChannelsAndAlpha(hslMatch[1])
    if (channels.length !== 3) return null
    const h = parseHueDegrees(channels[0])
    const s = parsePercent(channels[1])
    const l = parsePercent(channels[2])
    if (h === null || s === null || l === null) return null
    const { r, g, b } = hslToRgb(h, s, l)
    return { r, g, b, a: parseAlpha(alphaRaw) }
  }

  const colorMatch = v.match(/^color\(([^)]+)\)$/)
  if (colorMatch) {
    const { channels, alphaRaw } = splitChannelsAndAlpha(colorMatch[1])
    if (channels.length !== 4 || channels[0] !== 'srgb') return null
    const r = parseUnitChannel(channels[1])
    const g = parseUnitChannel(channels[2])
    const b = parseUnitChannel(channels[3])
    if (r === null || g === null || b === null) return null
    return { r: r * 255, g: g * 255, b: b * 255, a: parseAlpha(alphaRaw) }
  }

  return null
}

function isDefaultOklchColor(v: string): boolean | null {
  const match = v.match(/^oklch\(([^)]+)\)$/)
  if (!match) return null
  const { channels, alphaRaw } = splitChannelsAndAlpha(match[1])
  if (channels.length < 3) return false
  if (parseAlpha(alphaRaw) <= 0) return true

  const lRaw = channels[0].trim()
  const cRaw = channels[1].trim()
  const l = lRaw === 'none'
    ? 0
    : lRaw.endsWith('%')
      ? Number.parseFloat(lRaw.slice(0, -1)) / 100
      : Number.parseFloat(lRaw)
  const c = cRaw === 'none'
    ? 0
    : cRaw.endsWith('%')
      ? (Number.parseFloat(cRaw.slice(0, -1)) / 100) * 0.4
      : Number.parseFloat(cRaw)
  if (!Number.isFinite(l) || !Number.isFinite(c)) return false
  return c <= 0.03 && (l <= 0.42 || l >= 0.82)
}

/**
 * Returns true when the CSS color value represents a default foreground colour
 * (black/near-black, white/near-white, transparent, or inherited CSS keyword/var)
 * that external apps embed in clipboard HTML. Treating these as "no explicit
 * colour" prevents pasted text from receiving an inline `color` that overrides
 * the editor's active theme text colour.
 */
export function isDefaultForegroundColor(raw: string): boolean {
  const v = raw.trim().toLowerCase()
  if (!v || v.startsWith('var(')) return true
  if (DEFAULT_FOREGROUND_KEYWORDS.has(v)) return true

  const oklchResult = isDefaultOklchColor(v)
  if (oklchResult !== null) return oklchResult

  const rgba = parseSrgbColor(v)
  if (!rgba) return false
  if (rgba.a <= 0) return true

  const max = Math.max(rgba.r, rgba.g, rgba.b)
  const min = Math.min(rgba.r, rgba.g, rgba.b)
  return max - min <= 30 && (max <= 85 || min >= 185)
}
