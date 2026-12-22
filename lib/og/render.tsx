/**
 * Draws a share card (lib/og/card-data) at 1200x630 with next/og (Satori lays it out, resvg paints it), for the
 * card routes (app/og) and the home page's file-convention image (app/opengraph-image.tsx).
 *
 * The system, the same on every card:
 *   - two zones: the words on the brand's deep aqua at the left (#004451 to #02242C), the picture at the right, full
 *     bleed: the tour's or guide's photo as a square, or the island drawn from real coordinates for a ride (no
 *     vehicle: owner, Dec 5 2026) with the drive under it;
 *   - one reading order: the logo's speed lines and a kicker (where, or what kind), the title (read first: 60px at
 *     most), then at the foot the details (the facts, or a guide's read time) and the signature (logo, address,
 *     places). No prices (owner, Dec 13 2026);
 *   - spacing on the 8px scale (48/56/48 around, 8, 16, 24, 32 between), with at least 32px between the title group
 *     and the details, twice the 16px inside a group, so the two read as two groups;
 *   - every line is measured and set by lib/og/type before it is drawn, and every block's height is known, so the
 *     title takes what the panel has left and nothing wraps, overlaps or runs off unseen (a card that cannot fit its
 *     words throws, and the build fails);
 *   - every word sits on a flat colour: no text over a photo except the gift card's face, which carries its own dark
 *     shade;
 *   - large enough to read in a chat app's preview, about 400 pixels wide (a third of the card): the title is 13px or
 *     more there.
 *
 * Photos are the site's own WebP files, which the renderer cannot decode: sharp crops each to the exact box at the
 * card's crop point and hands it over as a JPEG data URI, so no new file is written. The PNG the renderer paints is
 * then encoded for the share (cardFormat): a card with a photo as a full-colour JPEG (4:4:4, so the words keep their
 * colour edges), at the highest quality from 90 that keeps it under the budget, 238 KB at most (Dec 20 2026: the
 * owner asked for the share images to be "optimized like the other images"; the 256-colour palette they were reduced
 * to before banded the skies and grained the sea); a map card, flat colours and fine lines, as an indexed PNG, crisp
 * and about 40 KB.
 *
 * Satori lays a React fragment's children out as a row, so nothing here uses one: columns are `stack`, and lists of
 * elements are arrays.
 */
import { ImageResponse } from 'next/og'
import sharp from 'sharp'
import { AsyncLocalStorage } from 'node:async_hooks'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ReactElement, ReactNode } from 'react'
import { AIRPORT_POINT, AREA_POINTS, EAST, LAND, MAP_H, MAP_W, NORTH, ROUTES, SOUTH, WEST, type LngLat } from '../nassau-map'
import { HOME_AIRPORT } from '../airports'
import { TRANSFER_AREAS } from '../transfer-areas'
import { fitItems, fitText, fitTitle, measure, missingGlyphs, ogFonts, type OgWeight } from './type'
import {
  FOOTER_PARTS, OG_HEIGHT, OG_WIDTH,
  type DriveRow, type BlogCard, type ExploreCard, type GiftsCard, type HomeCard, type OgCard, type Photo,
  type RideCard, type TourCard, type TransfersCard,
} from './card-data'

/** The logo's colours and the site's roles on dark and light ground (app/globals.css, tests/unit/brand-colors.spec.ts). */
export const OG_COLORS = {
  aqua: '#005566',
  panel: '#004451',
  deep: '#02242C',
  gold: '#FFC72C',
  onDark: '#5FD3E0',
  mist: '#C6DADD',
  white: '#FFFFFF',
  sea: '#D3EDF1',
  land: '#FBF8F1',
  shore: '#8DBBC2',
  seaInk: '#1F6672',
  dot: '#6C949B',
  ink: '#10262B',
  slate: '#48626A',
  rule: '#DDE9EB',
} as const
const C = OG_COLORS

/** The dark panel: 570 wide (the picture is the 630 square beside it), 56 either side, 48 above and below: the 8px scale. */
const PANEL = 570
const PAD = 56
const PAD_TOP = 48
const PAD_BOTTOM = 48
const COLUMN = PANEL - PAD * 2
const INNER = OG_HEIGHT - PAD_TOP - PAD_BOTTOM
const VISUAL = OG_WIDTH - PANEL
/**
 * The least room between the title group at the top and the details at the foot: twice the 16px inside a group, so
 * the two read as two groups (proximity), however long the title.
 */
const MIN_GAP = 32

export interface RenderOptions {
  /** Every word transparent: the contrast audit's second render, to find each word's pixels and those behind it. */
  hideText?: boolean
  /** Draw at this softening (a Gaussian sigma on the photos) rather than finding the least that keeps the budget. */
  soften?: number
  /** The renderer's own full-colour PNG, before the palette: the contrast audit compares two renders pixel by pixel. */
  raw?: boolean
}

/** WhatsApp shows a link's large preview only for an image under 300 KB: every card stays under this, with room. */
export const MAX_CARD_BYTES = 280 * 1024

/** The qualities a photo card's JPEG is tried at, best first: every card fits at 86 or better (Dec 20 2026). */
const JPEG_QUALITIES = [90, 88, 86, 84, 82]

/**
 * How a card is sent: a JPEG where it carries a photo, which keeps every colour of it; an indexed PNG for a map card
 * (the rides, the areas and the hotels), whose flat colours and fine lines a palette holds exactly, at a third of a
 * JPEG's size.
 */
export function cardFormat(card: OgCard): 'jpeg' | 'png' {
  return 'photo' in card ? 'jpeg' : 'png'
}

/** The card's file type, for its response and the metadata image's contentType. */
export function cardContentType(card: OgCard): 'image/jpeg' | 'image/png' {
  return cardFormat(card) === 'jpeg' ? 'image/jpeg' : 'image/png'
}

/**
 * How much the photos are softened, tried in turn until the card keeps its budget: none for every card today (a JPEG
 * holds the densest photo at quality 86); a Gaussian sigma of 0.7 to 1.3 pixels would follow for a photo too dense
 * even for that. At the sizes a card is seen (600 pixels wide at most, its photo half that) the softening does not show.
 */
const SOFTEN_STEPS = [0, 0.7, 0.9, 1.1, 1.3]

/**
 * One render's settings, scoped to that render: the build draws many cards at once in one process, so a setting kept
 * at module level would leak from one card into another across their awaits.
 */
const drawing = new AsyncLocalStorage<{ hidden: boolean; soften: number }>()
const isHidden = () => drawing.getStore()?.hidden ?? false
const ink = (color: string) => (isHidden() ? 'transparent' : color)

/* ── Assets ────────────────────────────────────────────────────────────── */

let logoUri: string | null = null
/** The lockup for dark grounds (public/brand, 900 by 417). */
function logo(): string {
  if (!logoUri) logoUri = `data:image/png;base64,${readFileSync(join(process.cwd(), 'public', 'brand', 'mapl-logo-dark-og.png')).toString('base64')}`
  return logoUri
}
const LOGO_RATIO = 900 / 417

/** "40% 50%" as fractions. */
function positionOf(position: string): [number, number] {
  const parts = position.trim().split(/\s+/)
  const pct = (v: string | undefined, fallback: number) => {
    if (!v) return fallback
    if (v === 'center') return 0.5
    if (v === 'left' || v === 'top') return 0
    if (v === 'right' || v === 'bottom') return 1
    const n = parseFloat(v)
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n / 100)) : fallback
  }
  return [pct(parts[0], 0.5), pct(parts[1] ?? parts[0], 0.5)]
}

/**
 * A photo cropped as CSS object-fit: cover with the photo's object-position would crop it, at exactly the box's
 * pixels, as a JPEG data URI (the renderer cannot read WebP). The same window faceaudit.py checks.
 */
export async function photoCrop(photo: Photo, w: number, h: number): Promise<string> {
  const file = join(process.cwd(), 'public', photo.src)
  const { width: W = 0, height: H = 0 } = await sharp(file).metadata()
  if (!W || !H) throw new Error(`No size for ${photo.src}`)
  const [px, py] = positionOf(photo.position)
  const scale = Math.max(w / W, h / H)
  const cw = Math.min(W, Math.round(w / scale))
  const ch = Math.min(H, Math.round(h / scale))
  const left = Math.round((W - cw) * px)
  const top = Math.round((H - ch) * py)
  const resized = sharp(file).extract({ left, top, width: cw, height: ch }).resize(w, h, { kernel: 'lanczos3' })
  const soften = drawing.getStore()?.soften ?? 0
  const buf = await (soften > 0 ? sharp(await resized.png().toBuffer()).blur(soften) : resized)
    .jpeg({ quality: 90, chromaSubsampling: '4:4:4' })
    .toBuffer()
  return `data:image/jpeg;base64,${buf.toString('base64')}`
}

/* ── Type and blocks ───────────────────────────────────────────────────── */

/** An element and the height it takes, so a panel can give its title exactly what is left. */
interface Block {
  el: ReactElement
  h: number
}

interface LineStyle {
  size: number
  weight: OgWeight
  color: string
  tracking?: number
  lineHeight?: number
}

/** Refuses a word the fonts cannot draw (it would come out as a box). */
function guard(text: string, weight: OgWeight) {
  const missing = missingGlyphs(text, weight)
  if (missing.length) throw new Error(`The card font has no glyph for ${missing.join(' ')} in "${text}"`)
}

/** Lines already chosen, each drawn on its own, unwrapped. */
function lines(texts: string[], s: LineStyle): Block {
  const lh = s.lineHeight ?? 1.2
  texts.forEach((t) => guard(t, s.weight))
  return {
    h: Math.round(texts.length * s.size * lh),
    el: (
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {texts.map((t, i) => (
          <div
            key={i}
            style={{
              display: 'flex', whiteSpace: 'nowrap', fontSize: s.size, fontWeight: s.weight, color: ink(s.color),
              letterSpacing: `${s.tracking ?? 0}em`, lineHeight: lh,
            }}
          >
            {t}
          </div>
        ))}
      </div>
    ),
  }
}

const gap = (h: number): Block => ({ h, el: <div style={{ display: 'flex', height: h, flexShrink: 0 }} /> })

/** Blocks stacked in a column. Never a fragment: Satori lays a fragment's children out in a row. */
function stack(blocks: (Block | null | false)[]): Block {
  const bs = blocks.filter((b): b is Block => !!b)
  return {
    h: bs.reduce((s, b) => s + b.h, 0),
    el: <div style={{ display: 'flex', flexDirection: 'column' }}>{bs.map((b, i) => <div key={i} style={{ display: 'flex' }}>{b.el}</div>)}</div>,
  }
}

/**
 * The mark above every kicker: the logo's speed lines, a gold bar trailed by two shorter ones, the way the lockup's
 * lines trail its bus. Six pixels tall, decorative (the words beside it carry the meaning).
 */
function speedLines(): Block {
  const bar = (w: number, opacity: number) => <div key={w} style={{ display: 'flex', width: w, height: 6, borderRadius: 3, background: C.gold, opacity, marginRight: 6 }} />
  return { h: 6, el: <div style={{ display: 'flex' }}>{[bar(44, 1), bar(16, 0.7), bar(6, 0.45)]}</div> }
}

/** The speed lines and the kicker above every title: where, or what kind. Measured to the column, else smaller. */
function kicker(text: string, width = COLUMN): Block {
  const upper = text.toUpperCase()
  let size = 20
  while (size > 15 && measure(upper, { size, weight: 700, tracking: 0.12 }) > width) size -= 1
  const k = lines([upper], { size, weight: 700, color: C.onDark, tracking: 0.12, lineHeight: 1.2 })
  return stack([speedLines(), gap(16), k])
}

/**
 * The title, as large as fits its column and the height the panel has left for it (60 down to 38), each sentence on
 * lines of its own (lib/og/type fitTitle).
 */
function title(text: string, maxHeight: number, opts: { width?: number; maxLines?: number; max?: number; min?: number } = {}): Block {
  guard(text, 700)
  const lh = 1.06
  const f = fitTitle(text, { width: opts.width ?? COLUMN, maxLines: opts.maxLines ?? 3, min: opts.min ?? 38, max: opts.max ?? 60, weight: 700, tracking: -0.02, maxHeight, lineHeight: lh })
  return lines(f.lines, { size: f.size, weight: 700, color: C.white, tracking: -0.02, lineHeight: lh })
}

/** First letter up: a list broken onto a second line starts that line with a capital. */
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/**
 * A line of facts: a list ("Private tour · about 4 hrs · hotel or cruise pickup") breaks only between its items, and
 * each of its lines starts with a capital; prose breaks between words and keeps its own capitals.
 */
function facts(text: string, maxLines = 2, width = COLUMN): Block {
  guard(text, 500)
  const opts = { width, maxLines, min: 23, max: 25, weight: 500 as const }
  const list = text.includes(' · ')
  const f = list ? fitItems(text.split(' · '), opts) : fitText(text, opts)
  return lines(list ? f.lines.map(capital) : f.lines, { size: f.size, weight: 500, color: C.mist, lineHeight: 1.32 })
}

/**
 * One line in the light blue under the facts: what a guest should know before choosing ("For two or more guests",
 * "Hotel or cruise pickup"). Measured to the column, else smaller.
 */
function aside(text: string, width = COLUMN): Block {
  let size = 23
  while (size > 18 && measure(text, { size, weight: 500 }) > width) size -= 1
  return lines([text], { size, weight: 500, color: C.onDark, lineHeight: 1.32 })
}

/** The foot of every panel: the logo, then the address over the places. */
function signature(width = COLUMN): Block {
  const [host, ...towns] = FOOTER_PARTS
  const townLine = towns.join(' · ')
  const logoH = 56
  const logoW = Math.round(logoH * LOGO_RATIO)
  const textW = width - logoW - 20
  let townSize = 20
  while (townSize > 15 && measure(townLine, { size: townSize, weight: 500 }) > textW) townSize -= 1
  const text = stack([
    lines([host], { size: 22, weight: 700, color: C.white, lineHeight: 1.22 }),
    lines([townLine], { size: townSize, weight: 500, color: C.mist, lineHeight: 1.22 }),
  ])
  return {
    h: logoH,
    el: (
      <div style={{ display: 'flex', alignItems: 'center', height: logoH }}>
        {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
        <img src={logo()} width={logoW} height={logoH} style={{ marginRight: 20 }} />
        {text.el}
      </div>
    ),
  }
}

/**
 * The dark panel: the title group from the top, the details and the signature held to the foot. `top` gets the height
 * left for its title once everything else is placed (the title is the one block that sizes to fit).
 */
function panel(top: (titleRoom: (fixed: number) => number) => Block, bottom: Block, width = PANEL): ReactElement {
  const room = (fixed: number) => INNER - bottom.h - MIN_GAP - fixed
  const t = top(room)
  if (t.h + bottom.h + MIN_GAP > INNER) throw new Error(`The card's words take ${t.h + bottom.h + MIN_GAP}px of ${INNER}`)
  return (
    <div
      style={{
        display: 'flex', flexDirection: 'column', justifyContent: 'space-between', width, height: OG_HEIGHT,
        padding: `${PAD_TOP}px ${PAD}px ${PAD_BOTTOM}px`, backgroundImage: `linear-gradient(160deg, ${C.panel} 0%, ${C.deep} 100%)`,
      }}
    >
      {t.el}
      {bottom.el}
    </div>
  )
}

/**
 * The usual top: kicker, title, then the lines under it (facts, a sub-title). `after` are the blocks under the title;
 * the title is sized last, to the room left.
 */
function words(room: (fixed: number) => number, k: string, t: string, after: Block[], titleOpts: Parameters<typeof title>[2] = {}): Block {
  const head = kicker(k, titleOpts.width ?? COLUMN)
  const afterH = after.reduce((s, b) => s + b.h, 0)
  const fixed = head.h + 16 + afterH
  return stack([head, gap(16), title(t, room(fixed), titleOpts), ...after])
}

function Frame({ children }: { children: ReactNode }) {
  return <div style={{ display: 'flex', width: OG_WIDTH, height: OG_HEIGHT, fontFamily: 'DM Sans', background: C.deep }}>{children}</div>
}

/* ── The island, drawn ─────────────────────────────────────────────────── */

interface MapView {
  /** The view's left edge and top in map units (lib/nassau-map, 1000 across). */
  x: number
  y: number
  /** Pixels per map unit. */
  scale: number
  width: number
  height: number
}

/** A point in the view's pixels. */
function at(view: MapView, p: LngLat): [number, number] {
  const x = ((p[0] - WEST) / (EAST - WEST)) * MAP_W
  const y = ((NORTH - p[1]) / (NORTH - SOUTH)) * MAP_H
  return [(x - view.x) * view.scale, (y - view.y) * view.scale]
}

function pathOf(view: MapView, points: LngLat[]): string {
  return points.map((p, i) => {
    const [x, y] = at(view, p)
    return `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`
  }).join(' ')
}

/** The view of the island that holds every point given, as large as `maxScale` allows. Past the map's own edges there is only sea. */
function frame(points: LngLat[], width: number, height: number, opts: { maxScale: number; marginX: number; marginY: number }): MapView {
  const xs = points.map((p) => ((p[0] - WEST) / (EAST - WEST)) * MAP_W)
  const ys = points.map((p) => ((NORTH - p[1]) / (NORTH - SOUTH)) * MAP_H)
  const spanX = Math.max(...xs) - Math.min(...xs)
  const spanY = Math.max(...ys) - Math.min(...ys)
  const scale = Math.min(opts.maxScale, (width - opts.marginX * 2) / Math.max(spanX, 1), (height - opts.marginY * 2) / Math.max(spanY, 1))
  const viewW = width / scale
  const viewH = height / scale
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2
  const cy = (Math.max(...ys) + Math.min(...ys)) / 2
  return { x: cx - viewW / 2, y: cy - viewH / 2, scale, width, height }
}

/** The plane mark beside the airport's code (the site's own drawing, components/transfers/AreaMap). */
const PLANE = 'M12 2c.8 0 1.4.7 1.4 1.5V9l7.6 4.4v2l-7.6-2.2v4.9l2.2 1.6V21L12 20.2 8.4 21v-1.3l2.2-1.6v-4.9L3 15.4v-2L10.6 9V3.5C10.6 2.7 11.2 2 12 2z'

interface MapLabel {
  text: string
  point: LngLat
  /** The side tried first: the sea (above) for a place on the coast, the land (below) for the airport, inland. */
  side: 'above' | 'below'
  tone: 'here' | 'airport' | 'area'
}

interface Box { l: number; t: number; r: number; b: number }
const overlaps = (a: Box, b: Box, pad: number) => a.l < b.r + pad && b.l < a.r + pad && a.t < b.b + pad && b.t < a.b + pad
/** Whether a drawn line (pixels) passes through a box, checked every 3 px along each segment. */
const crosses = (line: [number, number][], b: Box, pad: number) => line.some(([x1, y1], i) => {
  if (i === 0) return false
  const [x0, y0] = line[i - 1]
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 3))
  for (let s = 0; s <= steps; s++) {
    const x = x0 + ((x1 - x0) * s) / steps
    const y = y0 + ((y1 - y0) * s) / steps
    if (x > b.l - pad && x < b.r + pad && y > b.t - pad && y < b.b + pad) return true
  }
  return false
})

interface Placed extends MapLabel { box: Box; leader: [number, number, number, number] | null }

/**
 * Each label where it meets no other label, no pin and no edge: beside its pin on its own side first, then the other
 * side, then turned to either side, then lifted clear with a hairline back to its pin (Downtown, the port and the bridge
 * to Paradise Island are within two kilometres). Off the drawn route too, where there is room: on the South Ocean card
 * the airport's label sat over the start of the drive. Where no place clears it, the label goes where it went before.
 */
function placeLabels(view: MapView, labels: MapLabel[], size: number, pins: [number, number][], keepOut: Box[], routes: [number, number][][] = []): Placed[] {
  const placed: Placed[] = []
  const h = Math.round(size * 1.6)
  const pinBoxes = pins.map(([x, y]) => ({ l: x - 13, t: y - 13, r: x + 13, b: y + 13 }))
  for (const l of labels) {
    const [x, y] = at(view, l.point)
    const w = Math.ceil(measure(l.text, { size, weight: 700 })) + Math.round(size * 1.1) + (l.tone === 'airport' ? size + 4 : 0)
    const sides: ('above' | 'below')[] = l.side === 'above' ? ['above', 'below'] : ['below', 'above']
    let done: Placed | null = null
    for (const offRoute of routes.length ? [true, false] : [false]) {
      for (const lift of [0, 1, 2, 3]) {
        for (const side of sides) {
          for (const align of ['center', 'start', 'end'] as const) {
            const left = align === 'end' ? x - w + 12 : align === 'start' ? x - 12 : x - w / 2
            const off = 17 + lift * (h + 8)
            const top = side === 'above' ? y - h - off : y + off
            const box = { l: left, t: top, r: left + w, b: top + h }
            if (box.l < 10 || box.r > view.width - 10 || box.t < 10 || box.b > view.height - 10) continue
            if (placed.some((p) => overlaps(box, p.box, 6))) continue
            if (pinBoxes.some((p) => !(Math.abs((p.l + p.r) / 2 - x) < 1 && Math.abs((p.t + p.b) / 2 - y) < 1) && overlaps(box, p, 2))) continue
            if (keepOut.some((k) => overlaps(box, k, 6))) continue
            if (offRoute && routes.some((line) => crosses(line, box, 4))) continue
            const leader: Placed['leader'] = lift ? [x, side === 'above' ? y - 12 : y + 12, Math.min(Math.max(x, box.l + h / 2), box.r - h / 2), side === 'above' ? box.b : box.t] : null
            done = { ...l, box, leader }
            break
          }
          if (done) break
        }
        if (done) break
      }
      if (done) break
    }
    if (!done) throw new Error(`No room on the map for the label "${l.text}"`)
    placed.push(done)
  }
  return placed
}

/**
 * The map as one SVG at the view's pixels: the sea, the islands, the roads, the other areas as dots, the hairlines to lifted labels, the airport and the areas pinned.
 * The labels are laid over it in the card's own type, since the SVG's own text would have no font.
 */
function mapSvg(view: MapView, opts: { routes: string[]; pins: string[]; dots: string[]; leaders: Placed['leader'][] }): string {
  const land = LAND.map((ring) => `${pathOf(view, ring)} Z`).join(' ')
  const road = (slug: string) => pathOf(view, ROUTES[slug])
  const routeW = opts.routes.length > 1 ? 4.5 : 6
  const svg: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${view.width}" height="${view.height}" viewBox="0 0 ${view.width} ${view.height}">`,
    `<rect width="${view.width}" height="${view.height}" fill="${C.sea}"/>`,
    `<path d="${land}" fill="${C.land}" stroke="${C.shore}" stroke-width="2" stroke-linejoin="round"/>`,
    ...opts.routes.map((slug) => `<path d="${road(slug)}" fill="none" stroke="#FFFFFF" stroke-width="${routeW + 7}" stroke-linecap="round" stroke-linejoin="round"/>`),
    ...opts.routes.map((slug) => `<path d="${road(slug)}" fill="none" stroke="${C.aqua}" stroke-width="${routeW}" stroke-linecap="round" stroke-linejoin="round"/>`),
    ...opts.dots.map((slug) => {
      const [x, y] = at(view, AREA_POINTS[slug])
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6.5" fill="${C.dot}" stroke="#FFFFFF" stroke-width="2.5"/>`
    }),
    ...opts.leaders.filter((l): l is [number, number, number, number] => !!l).map(([x1, y1, x2, y2]) => (
      `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" stroke="${C.aqua}" stroke-width="2"/>`
    )),
    ...opts.pins.map((slug) => {
      const [x, y] = at(view, AREA_POINTS[slug])
      const big = opts.pins.length === 1
      return `${big ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="22" fill="${C.aqua}" opacity="0.18"/>` : ''}<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${big ? 11 : 8}" fill="${C.gold}" stroke="${C.deep}" stroke-width="${big ? 4.5 : 3.5}"/>`
    }),
    (() => {
      const [x, y] = at(view, AIRPORT_POINT)
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="12" fill="${C.aqua}" stroke="#FFFFFF" stroke-width="4"/>`
    })(),
    '</svg>',
  ]
  return svg.join('')
}

function labelEls(placed: Placed[], size: number): ReactElement[] {
  return placed.map((l) => {
    const bg = l.tone === 'here' ? C.aqua : C.white
    const fg = l.tone === 'here' ? C.white : C.ink
    guard(l.text, 700)
    return (
      <div
        key={l.text}
        style={{
          position: 'absolute', left: Math.round(l.box.l), top: Math.round(l.box.t), width: Math.round(l.box.r - l.box.l), height: Math.round(l.box.b - l.box.t),
          display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 999,
          background: bg, boxShadow: '0 1px 3px rgba(2, 36, 44, 0.25)',
          fontSize: size, fontWeight: 700, color: ink(fg), whiteSpace: 'nowrap',
        }}
      >
        {l.tone === 'airport' && (
          <svg width={size} height={size} viewBox="0 0 24 24" style={{ marginRight: 4, transform: 'rotate(45deg)' }}>
            <path d={PLANE} fill={isHidden() ? 'transparent' : fg} />
          </svg>
        )}
        {l.text}
      </div>
    )
  })
}

/** The drives under the map: one as a single line, several as a grid two across, so the map keeps its height. */
function driveRows(caption: string, rows: DriveRow[]): Block {
  const cap = lines([caption.toUpperCase()], { size: 15, weight: 700, color: C.slate, tracking: 0.12, lineHeight: 1.2 })
  rows.forEach((r) => guard(`${r.place} ${r.drive}`, 700))
  const width = VISUAL - 72
  const drive = (r: DriveRow, size: number) => (
    <div style={{ display: 'flex', fontSize: size, fontWeight: 700, color: ink(C.aqua), letterSpacing: '-0.01em', whiteSpace: 'nowrap' }}>{r.drive}</div>
  )
  const place = (r: DriveRow, size: number) => (
    <div style={{ display: 'flex', fontSize: size, fontWeight: 500, color: ink(C.ink), whiteSpace: 'nowrap' }}>{r.place}</div>
  )
  const body: Block = rows.length === 1
    ? {
        h: 48,
        el: (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width, height: 48 }}>
            {place(rows[0], 27)}
            {drive(rows[0], 34)}
          </div>
        ),
      }
    : {
        h: Math.ceil(rows.length / 2) * 72,
        el: (
          <div style={{ display: 'flex', flexWrap: 'wrap', width }}>
            {rows.map((r, i) => (
              <div key={r.place} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', width: width / 2, height: 72, paddingLeft: i % 2 ? 24 : 0, borderLeft: i % 2 ? `1px solid ${C.rule}` : '0px solid transparent', borderTop: i > 1 ? `1px solid ${C.rule}` : '0px solid transparent' }}>
                {place(r, 22)}
                {drive(r, 26)}
              </div>
            ))}
          </div>
        ),
      }
  const h = 24 + cap.h + 8 + body.h + 24 + 1
  return {
    h,
    el: (
      <div style={{ display: 'flex', flexDirection: 'column', height: h, padding: '24px 36px', background: C.white, borderTop: `1px solid ${C.rule}` }}>
        {cap.el}
        <div style={{ display: 'flex', height: 8 }} />
        {body.el}
      </div>
    ),
  }
}

/** The map panel: the island at the top, the drives under it. */
function mapPanel(opts: { pins: string[]; dots: string[]; routes: string[]; labels: MapLabel[]; labelSize: number; maxScale: number; margin: number; caption: string; rows: DriveRow[] }): ReactElement {
  const strip = driveRows(opts.caption, opts.rows)
  const mapH = OG_HEIGHT - strip.h
  const points = [AIRPORT_POINT, ...opts.pins.map((s) => AREA_POINTS[s])]
  const view = frame(points, VISUAL, mapH, { maxScale: opts.maxScale, marginX: opts.margin, marginY: opts.margin })
  const ocean = { size: 15, text: 'ATLANTIC OCEAN' }
  const oceanW = measure(ocean.text, { size: ocean.size, weight: 700, tracking: 0.22 })
  // On open water: the top right, unless a cay of this view lies under it, then the top left.
  const shore = LAND.flat().map((p) => at(view, p))
  const oceanAt = (l: number) => ({ l, t: 24, r: l + oceanW, b: 24 + ocean.size * 1.3 })
  const onWater = (b: { l: number; t: number; r: number; b: number }) => !shore.some(([x, y]) => x > b.l - 10 && x < b.r + 10 && y > b.t - 10 && y < b.b + 10)
  const oceanBox = [oceanAt(VISUAL - 30 - oceanW), oceanAt(30)].find(onWater) ?? oceanAt(VISUAL - 30 - oceanW)
  const pinXY = [...[...opts.pins, ...opts.dots].map((s) => at(view, AREA_POINTS[s])), at(view, AIRPORT_POINT)]
  // One drive drawn: its labels keep off it. The rides page's card draws every drive, and its labels stay as they were.
  const routeXY = opts.routes.length === 1 ? opts.routes.map((s) => ROUTES[s].map((p) => at(view, p))) : []
  const placed = placeLabels(view, opts.labels, opts.labelSize, pinXY, [oceanBox], routeXY)
  const svg = mapSvg(view, { routes: opts.routes, pins: opts.pins, dots: opts.dots, leaders: placed.map((p) => p.leader) })
  return (
    <div style={{ display: 'flex', flexDirection: 'column', width: VISUAL, height: OG_HEIGHT, background: C.sea }}>
      <div style={{ display: 'flex', position: 'relative', width: VISUAL, height: mapH, overflow: 'hidden' }}>
        {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
        <img src={`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`} width={VISUAL} height={mapH} style={{ position: 'absolute', left: 0, top: 0 }} />
        <div style={{ display: 'flex', position: 'absolute', left: Math.round(oceanBox.l), top: oceanBox.t, fontSize: ocean.size, fontWeight: 700, letterSpacing: '0.22em', color: ink(C.seaInk), whiteSpace: 'nowrap' }}>{ocean.text}</div>
        {labelEls(placed, opts.labelSize)}
      </div>
      {strip.el}
    </div>
  )
}

/* ── The cards ─────────────────────────────────────────────────────────── */

function photoBox(src: string, w = VISUAL) {
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  return <img src={src} width={w} height={OG_HEIGHT} />
}

/** The foot of a panel: the details (the facts, then any line in the light blue), the room, the signature. */
function foot(details: Block[], width = COLUMN): Block {
  return stack([...details, gap(32), signature(width)])
}

async function tour(card: TourCard): Promise<ReactElement> {
  const photo = await photoCrop(card.photo, VISUAL, OG_HEIGHT)
  // "For two or more guests" under the facts, in the light blue: a guest should know it before choosing.
  const bottom = foot([facts(card.facts), ...(card.note ? [gap(8), aside(card.note)] : [])])
  return (
    <Frame>
      {panel((room) => words(room, card.kicker, card.title, []), bottom)}
      {photoBox(photo)}
    </Frame>
  )
}

function ride(card: RideCard): ReactElement {
  // A hotel's area and drive stay under its name, in the title group; the facts go to the foot.
  const after: Block[] = card.sub ? [gap(16), lines([card.sub], { size: 25, weight: 700, color: C.white, lineHeight: 1.28 })] : []
  const others = TRANSFER_AREAS.map((a) => a.slug).filter((s) => s !== card.map.area)
  return (
    <Frame>
      {panel((room) => words(room, card.kicker, card.title, after), foot([facts(card.facts)]))}
      {mapPanel({
        pins: [card.map.area], dots: others, routes: [card.map.area],
        labels: [
          { text: card.map.label, point: AREA_POINTS[card.map.area], side: 'above', tone: 'here' },
          { text: HOME_AIRPORT, point: AIRPORT_POINT, side: 'below', tone: 'airport' },
        ],
        labelSize: 24, maxScale: 1.15, margin: 110,
        caption: 'The drive', rows: card.drives,
      })}
    </Frame>
  )
}

function transfers(card: TransfersCard): ReactElement {
  const all = TRANSFER_AREAS.map((a) => a.slug)
  return (
    <Frame>
      {panel((room) => words(room, card.kicker, card.title, []), foot([facts(card.facts)]))}
      {mapPanel({
        pins: all, dots: [], routes: all,
        // Most asked for first, the airport last; each tries the sea side first and gives way to the ones before it.
        labels: [
          ...TRANSFER_AREAS.map((a) => ({ text: a.mapName, point: AREA_POINTS[a.slug], side: 'above' as const, tone: 'area' as const })),
          { text: HOME_AIRPORT, point: AIRPORT_POINT, side: 'below', tone: 'airport' },
        ],
        labelSize: 19, maxScale: 0.86, margin: 84,
        caption: 'The drive from the airport', rows: card.drives,
      })}
    </Frame>
  )
}

/** A clock and how long the guide takes to read, above a guide's signature. */
function readTime(text: string): Block {
  const t = lines([text], { size: 23, weight: 500, color: C.mist, lineHeight: 1.2 })
  return {
    h: t.h,
    el: (
      <div style={{ display: 'flex', alignItems: 'center' }}>
        <svg width={24} height={24} viewBox="0 0 24 24" style={{ marginRight: 10 }}>
          <circle cx="12" cy="12" r="9" fill="none" stroke={isHidden() ? 'transparent' : C.onDark} strokeWidth="2.2" />
          <path d="M12 7v5.2l3.4 2" fill="none" stroke={isHidden() ? 'transparent' : C.onDark} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {t.el}
      </div>
    ),
  }
}

async function blog(card: BlogCard): Promise<ReactElement> {
  const photo = await photoCrop(card.photo, VISUAL, OG_HEIGHT)
  return (
    <Frame>
      {panel((room) => words(room, card.kicker, card.title, [], { maxLines: 4, max: 64 }), stack([readTime(card.readTime), gap(32), signature()]))}
      {photoBox(photo)}
    </Frame>
  )
}

async function explore(card: ExploreCard): Promise<ReactElement> {
  const photo = await photoCrop(card.photo, VISUAL, OG_HEIGHT)
  return (
    <Frame>
      {panel((room) => words(room, card.kicker, card.title, []), foot([facts(card.facts, 3), gap(8), aside(card.second)]))}
      {photoBox(photo)}
    </Frame>
  )
}

async function gifts(card: GiftsCard): Promise<ReactElement> {
  const photo = await photoCrop(card.photo, VISUAL, OG_HEIGHT)
  const artW = 420
  const artH = Math.round(artW / 1.6)
  const art = await photoCrop(card.art, artW, artH)
  const logoH = 54
  // The face says what the card buys, where a gift card shows its value: a share card shows no amount.
  guard(card.face, 800)
  const face = fitText(card.face, { width: artW - 56, maxLines: 1, min: 30, max: 46, weight: 800, tracking: -0.02 })
  return (
    <Frame>
      {panel((room) => words(room, card.kicker, card.title, []), foot([facts(card.facts)]))}
      <div style={{ display: 'flex', position: 'relative', width: VISUAL, height: OG_HEIGHT }}>
        {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
        <img src={photo} width={VISUAL} height={OG_HEIGHT} style={{ position: 'absolute', left: 0, top: 0 }} />
        <div
          style={{
            display: 'flex', position: 'absolute', left: (VISUAL - artW) / 2, top: (OG_HEIGHT - artH) / 2 + 16,
            width: artW, height: artH, borderRadius: 22, overflow: 'hidden', transform: 'rotate(-5deg)',
            boxShadow: '0 24px 60px rgba(2, 36, 44, 0.45), 0 6px 16px rgba(2, 36, 44, 0.3)',
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
          <img src={art} width={artW} height={artH} style={{ position: 'absolute', left: 0, top: 0 }} />
          <div style={{ display: 'flex', position: 'absolute', left: 0, top: 0, width: artW, height: artH, backgroundImage: 'linear-gradient(160deg, rgba(2,36,44,0.74) 0%, rgba(2,36,44,0.88) 100%)' }} />
          <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', position: 'absolute', left: 0, top: 0, width: artW, height: artH, padding: '24px 28px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
              {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
              <img src={logo()} width={Math.round(logoH * LOGO_RATIO)} height={logoH} />
              {lines(['GIFT CARD'], { size: 16, weight: 700, color: C.white, tracking: 0.14 }).el}
            </div>
            {lines(face.lines, { size: face.size, weight: 800, color: C.white, tracking: -0.02, lineHeight: 1 }).el}
          </div>
        </div>
      </div>
    </Frame>
  )
}

async function home(card: HomeCard): Promise<ReactElement> {
  const panelW = 660
  const width = panelW - PAD * 2
  const photoW = OG_WIDTH - panelW
  const photo = await photoCrop(card.photo, photoW, OG_HEIGHT)
  const { before, flag, after } = card.headline
  ;[before, flag, after].forEach((t) => guard(t, 700))

  // The lede at the foot, over the signature.
  const lede = fitText(card.lede, { width, maxLines: 2, min: 21, max: 25, weight: 500 })
  const bottom = foot([lines(lede.lines, { size: lede.size, weight: 500, color: C.mist, lineHeight: 1.35 })], width)

  const top = (room: (fixed: number) => number): Block => {
    const fixed = 6 + 24
    // The headline in three lines as the home page sets it, as large as the room and the country's name allow.
    let size = 66
    const fits = (s: number) => Math.max(...[before, flag, after].map((t) => measure(t, { size: s, weight: 700, tracking: -0.03 }))) <= width && 3 * s * 1.02 <= room(fixed)
    while (size > 40 && !fits(size)) size -= 2
    if (!fits(size)) throw new Error('The home card headline does not fit')
    const headH = Math.round(3 * size * 1.02)
    const row = (t: string, extra: Record<string, string> = {}) => (
      <div style={{ display: 'flex', whiteSpace: 'nowrap', color: ink(C.white), ...extra }}>{t}</div>
    )
    return stack([
      speedLines(),
      gap(24),
      {
        h: headH,
        el: (
          <div style={{ display: 'flex', flexDirection: 'column', fontSize: size, fontWeight: 700, letterSpacing: '-0.03em', lineHeight: 1.02 }}>
            {row(before)}
            {/* The country in the flag's colours, lifted for the dark (app/globals.css .flag-text): each stop clears 4.5:1 on it. */}
            {isHidden()
              ? row(flag)
              : row(flag, {
                  backgroundImage: 'linear-gradient(100deg, #5FD3E0 0%, #7FE0EA 34%, #FFE08A 66%, #FFC72C 100%)',
                  backgroundClip: 'text',
                  color: 'transparent',
                })}
            {row(after)}
          </div>
        ),
      },
    ])
  }
  return (
    <Frame>
      {panel(top, bottom, panelW)}
      {photoBox(photo, photoW)}
    </Frame>
  )
}

/** The card as the element next/og draws. */
export async function cardElement(card: OgCard): Promise<ReactElement> {
  switch (card.kind) {
    case 'tour': return tour(card)
    case 'area':
    case 'hotel': return ride(card)
    case 'transfers': return transfers(card)
    case 'blog': return blog(card)
    case 'explore': return explore(card)
    case 'gifts': return gifts(card)
    case 'home': return home(card)
  }
}

/**
 * The card's file: drawn, then encoded as cardFormat says (see the header): a photo card's JPEG at the best quality
 * that keeps the budget, a map card's indexed PNG, with the photos softened only as far as the budget then needs
 * (SOFTEN_STEPS). `raw` is the renderer's own full-colour PNG, before any of that, for the contrast audit. Throws when
 * even the most softening leaves it over MAX_CARD_BYTES.
 */
export async function renderCardDetailed(
  card: OgCard,
  opts: RenderOptions = {},
): Promise<{ image: Buffer; soften: number; type: 'image/jpeg' | 'image/png' }> {
  for (const step of opts.soften != null ? [opts.soften] : SOFTEN_STEPS) {
    const raw = await drawing.run({ hidden: !!opts.hideText, soften: step }, async () => {
      const element = await cardElement(card)
      return Buffer.from(await new ImageResponse(element, { width: OG_WIDTH, height: OG_HEIGHT, fonts: ogFonts() }).arrayBuffer())
    })
    if (opts.raw) return { image: raw, soften: step, type: 'image/png' }
    if (cardFormat(card) === 'jpeg') {
      for (const quality of JPEG_QUALITIES) {
        const out = await sharp(raw).jpeg({ quality, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer()
        const last = quality === JPEG_QUALITIES[JPEG_QUALITIES.length - 1]
        if (out.length <= MAX_CARD_BYTES || (last && opts.soften != null)) return { image: out, soften: step, type: 'image/jpeg' }
      }
      continue
    }
    const out = await sharp(raw).png({ palette: true, colours: 256, quality: 100, dither: 1, effort: 10, compressionLevel: 9 }).toBuffer()
    if (out.length <= MAX_CARD_BYTES || opts.soften != null) return { image: out, soften: step, type: 'image/png' }
  }
  throw new Error(`The share card /og/${card.segments.join('/')} stays over ${MAX_CARD_BYTES} bytes`)
}

export async function renderCard(card: OgCard, opts: RenderOptions = {}): Promise<Buffer> {
  return (await renderCardDetailed(card, opts)).image
}

/** The card as a route's response, a JPEG or a PNG (cardFormat), cached for a year (its address changes with what it shows: lib/og/card-data). */
export async function cardResponse(card: OgCard): Promise<Response> {
  const { image, type } = await renderCardDetailed(card)
  return new Response(new Uint8Array(image), {
    headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable' },
  })
}
