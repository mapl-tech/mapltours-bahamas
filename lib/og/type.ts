/**
 * The share cards' type (lib/og/render, app/og): DM Sans, the site's one family, at the three weights the cards set
 * (500 for lines, 700 for titles, 800 for prices), and the measuring that lets a card size and break its own lines.
 *
 * Why files of our own (Dec 12 2026): the share card's renderer (Satori, inside next/og) reads TTF, OTF and WOFF, not
 * WOFF2 or variable fonts, and the old card loaded no font at all, so its 700 weight came out as the renderer's default
 * regular face. These are Google Fonts' static instances of DM Sans 4.004 at its default optical size (the size
 * next/font serves the site, which asks for no optical axis), downloaded from fonts.google.com's own download list
 * on Dec 12 2026, with the licence beside them (assets/fonts/dm-sans/OFL.txt, SIL Open Font License 1.1). SHA-256:
 *   DMSans-Medium.ttf     568dafd2db3728534b42c064e63ed1ff45ec97739bc21e407123dfddcb2ad255
 *   DMSans-Bold.ttf       3764a2ce62fa95596c3315c1a0ca379e7cf827ed397c97fc036925b9b20b74dc
 *   DMSans-ExtraBold.ttf  25a515104f48016abc6fbb0d91308bcc155fc794d1ff9a52f14d0d628f8e5e82
 *
 * Measuring: the renderer wraps text on its own and gives no measurements back, so a title could wrap to a fourth line
 * or run under the photo unseen. Each card instead measures its words with the fonts' own advance widths (the TTF's
 * cmap and hmtx tables, read below) and draws every line it decided on, unwrapped. Kerning is left out of the sum, and
 * DM Sans kerns pairs closer, so a measured line is never narrower than the drawn one. Read at build time only: the
 * card routes are static (app/og).
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export type OgWeight = 500 | 700 | 800

const FILES: Record<OgWeight, string> = {
  500: 'DMSans-Medium.ttf',
  700: 'DMSans-Bold.ttf',
  800: 'DMSans-ExtraBold.ttf',
}

/** The folder the fonts are committed in, from the project root (the build's working directory). */
export const FONT_DIR = join('assets', 'fonts', 'dm-sans')

const bytes = new Map<OgWeight, Buffer>()

/** A weight's TTF, read once. */
export function fontBytes(weight: OgWeight): Buffer {
  let b = bytes.get(weight)
  if (!b) {
    b = readFileSync(join(process.cwd(), FONT_DIR, FILES[weight]))
    bytes.set(weight, b)
  }
  return b
}

/** The fonts as next/og's ImageResponse takes them: one family, three weights. */
export function ogFonts(): { name: string; data: ArrayBuffer; weight: OgWeight; style: 'normal' }[] {
  return ([500, 700, 800] as const).map((weight) => {
    const b = fontBytes(weight)
    return { name: 'DM Sans', data: b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer, weight, style: 'normal' as const }
  })
}

/** A font's advance widths by character, in font units, and its units per em. */
export interface FontMetrics {
  unitsPerEm: number
  /** The advance of a character, in font units; a character the font lacks measures as its .notdef glyph. */
  advance(codePoint: number): number
  /** Whether the font has a glyph for the character (the cards draw only what the font holds). */
  has(codePoint: number): boolean
}

/**
 * Read a TrueType font's units per em (head), advances (hhea, hmtx) and character map (cmap format 12, else 4).
 * Enough of the format to measure Latin text; nothing here shapes or kerns.
 */
export function parseMetrics(buf: Uint8Array): FontMetrics {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const tables: Record<string, number> = {}
  const numTables = dv.getUint16(4)
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16
    const tag = String.fromCharCode(dv.getUint8(rec), dv.getUint8(rec + 1), dv.getUint8(rec + 2), dv.getUint8(rec + 3))
    tables[tag] = dv.getUint32(rec + 8)
  }
  for (const t of ['head', 'hhea', 'hmtx', 'cmap']) if (tables[t] == null) throw new Error(`The font has no ${t} table`)
  const unitsPerEm = dv.getUint16(tables.head + 18)
  const numberOfHMetrics = dv.getUint16(tables.hhea + 34)
  const glyphAdvance = (g: number) => dv.getUint16(tables.hmtx + 4 * Math.min(g, numberOfHMetrics - 1))

  // The Unicode subtable: format 12 (3,10) covers everything; format 4 (3,1) the Basic Multilingual Plane.
  const cmap = tables.cmap
  let fmt12 = -1
  let fmt4 = -1
  for (let i = 0; i < dv.getUint16(cmap + 2); i++) {
    const platform = dv.getUint16(cmap + 4 + i * 8)
    const encoding = dv.getUint16(cmap + 6 + i * 8)
    const at = cmap + dv.getUint32(cmap + 8 + i * 8)
    const format = dv.getUint16(at)
    if (platform === 3 && encoding === 10 && format === 12) fmt12 = at
    if (platform === 3 && encoding === 1 && format === 4) fmt4 = at
  }
  let glyphOf: (cp: number) => number
  if (fmt12 >= 0) {
    const groups = dv.getUint32(fmt12 + 12)
    glyphOf = (cp) => {
      for (let i = 0; i < groups; i++) {
        const g = fmt12 + 16 + i * 12
        const start = dv.getUint32(g)
        const end = dv.getUint32(g + 4)
        if (cp >= start && cp <= end) return dv.getUint32(g + 8) + (cp - start)
      }
      return 0
    }
  } else if (fmt4 >= 0) {
    const segX2 = dv.getUint16(fmt4 + 6)
    const ends = fmt4 + 14
    const starts = ends + segX2 + 2
    const deltas = starts + segX2
    const ranges = deltas + segX2
    glyphOf = (cp) => {
      if (cp > 0xffff) return 0
      for (let s = 0; s < segX2; s += 2) {
        if (dv.getUint16(ends + s) < cp) continue
        const start = dv.getUint16(starts + s)
        if (start > cp) return 0
        const delta = dv.getInt16(deltas + s)
        const range = dv.getUint16(ranges + s)
        if (range === 0) return (cp + delta) & 0xffff
        const g = dv.getUint16(ranges + s + range + 2 * (cp - start))
        return g === 0 ? 0 : (g + delta) & 0xffff
      }
      return 0
    }
  } else {
    throw new Error('The font has no Unicode character map')
  }
  const cache = new Map<number, number>()
  const glyph = (cp: number) => {
    let g = cache.get(cp)
    if (g === undefined) {
      g = glyphOf(cp)
      cache.set(cp, g)
    }
    return g
  }
  return { unitsPerEm, advance: (cp) => glyphAdvance(glyph(cp)), has: (cp) => glyph(cp) !== 0 }
}

const metrics = new Map<OgWeight, FontMetrics>()

export function fontMetrics(weight: OgWeight): FontMetrics {
  let m = metrics.get(weight)
  if (!m) {
    m = parseMetrics(fontBytes(weight))
    metrics.set(weight, m)
  }
  return m
}

export interface TextStyle {
  size: number
  weight: OgWeight
  /** Letter spacing in em, as the card sets it (negative for display type). */
  tracking?: number
}

/** A run of text's width in pixels as the card draws it: advances at the size, plus the letter spacing per character. */
export function measure(text: string, { size, weight, tracking = 0 }: TextStyle): number {
  const m = fontMetrics(weight)
  let units = 0
  let chars = 0
  for (const ch of text) {
    units += m.advance(ch.codePointAt(0)!)
    chars++
  }
  return (units / m.unitsPerEm) * size + tracking * size * chars
}

/** The characters of a text the font has no glyph for (a card refuses to draw them: they would come out as boxes). */
export function missingGlyphs(text: string, weight: OgWeight): string[] {
  const m = fontMetrics(weight)
  return Array.from(new Set(Array.from(text).filter((ch) => !/\s/.test(ch) && !m.has(ch.codePointAt(0)!))))
}

/**
 * Names that read as one and never break across lines: a line ending "Paradise" over one starting "Island" reads as two
 * things. Their spaces are no-break spaces while lines are chosen, and plain spaces again when drawn.
 */
const KEEP_TOGETHER = [
  'Nassau Airport', 'Paradise Island', 'Cable Beach', 'Baha Mar', 'Downtown Nassau', 'Cruise Port', 'Lyford Cay', 'Love Beach', 'South Ocean', 'Eastern Road',
  'Bay Street', 'Arawak Cay', 'Fish Fry', "Queen's Staircase", 'Fort Charlotte', 'Grand Hyatt', 'Half a Day', 'The Bahamas',
  'Ocean Club', 'Four Seasons', 'Holiday Inn Express', 'Guanahani Village', 'Island House',
]
const NBSP = String.fromCharCode(0xa0)

/** Words that should not end a line (a dangling "&" or "to" pulls the eye to the wrong place). */
const WEAK_END = /^(?:&|\+|a|an|and|at|by|for|from|in|of|on|or|the|to|with)$/i

function words(text: string): string[] {
  let t = text
  for (const name of KEEP_TOGETHER) t = t.split(name).join(name.replace(/ /g, NBSP))
  return t.split(' ').filter(Boolean)
}

/**
 * Whether a split reads well: no line but the last ends on a weak word or is one stray short word ("to" between
 * "Nassau Airport" and "Paradise Island").
 */
const readsWell = (lines: string[]) => lines.slice(0, -1).every((l) => {
  const ws = l.split(' ')
  return !WEAK_END.test(ws[ws.length - 1]) && !(ws.length === 1 && ws[0].length <= 3)
})

/**
 * The best way to set tokens, joined by `joiner`, in at most `maxLines` lines no wider than `width`: every line fits;
 * then fewest lines; then the most even lines (the smallest sum of squared slack, so a title never ends on one
 * stranded word). A weak word at a line's end costs a line's worth of slack; a line that ends where the sentence
 * pauses earns some back. Null when no split fits. Dynamic programming over (lines, tokens), so every split is
 * weighed.
 */
function breakTokens(tokens: string[], joiner: string, width: number, maxLines: number, style: TextStyle): string[] | null {
  const n = tokens.length
  if (!n) return []
  if (maxLines < 1) return null
  const gap = measure(joiner, style)
  const widths = tokens.map((w) => measure(w, style))
  /** The cost of tokens [i, j) as one line, or Infinity when they do not fit; `last` for the text's last line. */
  const lineCost = (i: number, j: number, last: boolean) => {
    let w = gap * (j - i - 1)
    for (let k = i; k < j; k++) w += widths[k]
    if (w > width) return Infinity
    let cost = (width - w) ** 2
    if (!last) {
      const end = tokens[j - 1]
      // One short word alone on a line ("Is" over "the port") reads as a stray.
      if (j - i === 1 && end.length <= 3) cost += 2 * width ** 2
      if (WEAK_END.test(end)) cost += width ** 2
      // A line that ends where the sentence pauses reads as a phrase: "Airport to your hotel." over "Avoid the hassle."
      else if (/[:.?!]$/.test(end)) cost -= 0.6 * width ** 2
      else if (/,$/.test(end)) cost -= 0.25 * width ** 2
    }
    return cost
  }
  // best[k][j]: the cheapest way to set the first j tokens in exactly k lines, and where its last line starts.
  const best: { cost: number; from: number }[][] = Array.from({ length: maxLines + 1 }, () => Array.from({ length: n + 1 }, () => ({ cost: Infinity, from: -1 })))
  best[0][0] = { cost: 0, from: -1 }
  for (let k = 1; k <= maxLines; k++) {
    for (let j = 1; j <= n; j++) {
      for (let i = k - 1; i < j; i++) {
        if (best[k - 1][i].cost === Infinity) continue
        const c = best[k - 1][i].cost + lineCost(i, j, j === n)
        if (c < best[k][j].cost) best[k][j] = { cost: c, from: i }
      }
    }
    if (best[k][n].cost < Infinity) {
      // The fewest lines that fit: walk back from the end.
      const out: string[] = []
      let j = n
      for (let kk = k; kk > 0; kk--) {
        const i = best[kk][j].from
        out.unshift(tokens.slice(i, j).join(joiner))
        j = i
      }
      return out.map((l) => l.split(NBSP).join(' '))
    }
  }
  return null
}

/** A text's lines, broken between words (names in KEEP_TOGETHER kept whole); null when it cannot fit. */
export function breakLines(text: string, width: number, maxLines: number, style: TextStyle): string[] | null {
  return breakTokens(words(text), ' ', width, maxLines, style)
}

/** A list's lines ("Private tour · about 4 hrs · hotel or cruise pickup"), broken only between its items. */
export function breakItems(items: string[], width: number, maxLines: number, style: TextStyle, joiner = ' · '): string[] | null {
  return breakTokens(items.map((i) => i.replace(/ /g, NBSP)), joiner, width, maxLines, style)
}

export interface FittedText {
  lines: string[]
  size: number
}

export interface FitOptions {
  width: number
  maxLines: number
  min: number
  max: number
  weight: OgWeight
  tracking?: number
  /** The most height the lines may take, with `lineHeight` (the card's vertical budget for them). */
  maxHeight?: number
  lineHeight?: number
}

/**
 * The largest size, from `max` down to `min` in 2px steps, at which a text sets in at most `maxLines` lines (fewer if
 * `maxHeight` holds fewer) no wider than `width`, its lines chosen as above. Throws when even the smallest size does
 * not fit: a card that cannot say its words whole fails the build rather than cut them.
 */
export function fitText(text: string, opts: FitOptions): FittedText {
  return fit((style, lines) => breakLines(text, opts.width, lines, style), text, opts)
}

/**
 * A title of more than one sentence ("Airport to your hotel. Avoid the hassle.") with each sentence on lines of its
 * own, at no less than four fifths of the size the text would take run together; else the text run together. A
 * sentence split across a line reads as two broken phrases.
 */
export function fitTitle(text: string, opts: FitOptions): FittedText {
  let plain: FittedText | null = null
  try {
    plain = fitText(text, opts)
  } catch {
    // No run-together fit: the sentences may still fit on their own lines below.
  }
  const parts = text.split(/(?<=[.?!])\s+(?=\S)/)
  if (parts.length < 2) {
    if (plain) return plain
    return fitText(text, opts)
  }
  const floor = Math.max(opts.min, plain ? Math.ceil(plain.size * 0.8) : opts.min)
  for (let size = opts.max; size >= floor; size -= 2) {
    const room = opts.maxHeight == null ? opts.maxLines : Math.floor((opts.maxHeight + 0.5) / (size * (opts.lineHeight ?? 1.2)))
    const cap = Math.min(opts.maxLines, room)
    const style = { size, weight: opts.weight, tracking: opts.tracking }
    const out: string[] = []
    let ok = true
    for (const part of parts) {
      const ls = breakLines(part, opts.width, cap - out.length, style)
      if (!ls) { ok = false; break }
      out.push(...ls)
    }
    if (ok && out.length <= cap) return { lines: out, size }
  }
  if (plain) return plain
  throw new Error(`"${text}" does not fit ${opts.maxLines} line(s) of ${opts.width}px at ${opts.min}px or more`)
}

/** The same for a list broken only between its items. */
export function fitItems(items: string[], opts: FitOptions, joiner = ' · '): FittedText {
  return fit((style, lines) => breakItems(items, opts.width, lines, style, joiner), items.join(joiner), opts)
}

function fit(lay: (style: TextStyle, maxLines: number) => string[] | null, text: string, opts: FitOptions): FittedText {
  // The largest size that fits; but one a little smaller (four fifths, no less) whose lines read well is better.
  let largest: FittedText | null = null
  for (let size = opts.max; size >= opts.min; size -= 2) {
    if (largest && size < largest.size * 0.8) break
    const room = opts.maxHeight == null ? opts.maxLines : Math.floor((opts.maxHeight + 0.5) / (size * (opts.lineHeight ?? 1.2)))
    const lines = lay({ size, weight: opts.weight, tracking: opts.tracking }, Math.min(opts.maxLines, room))
    if (!lines || !lines.length) continue
    if (readsWell(lines)) return { lines, size }
    largest ??= { lines, size }
  }
  if (largest) return largest
  throw new Error(`"${text}" does not fit ${opts.maxLines} line(s) of ${opts.width}px${opts.maxHeight != null ? ` in ${opts.maxHeight}px` : ''} at ${opts.min}px or more`)
}
