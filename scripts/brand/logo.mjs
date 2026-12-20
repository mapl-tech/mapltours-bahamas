/**
 * Draws the MAPL Tours Bahamas logo from the family's coach (coach-source.svg, MAPL Tours Jamaica's own artwork).
 *
 * The coach, its speed streaks, "MAPL TOURS" and the speed lines are the family drawing, unchanged, so the three
 * sites read as one company. What makes it The Bahamas is the paint: the national flag laid along the coach's side,
 * flying backwards from the front as a flag on a moving vehicle does. The black triangle sits at the back with its
 * point on the beltline, the beltline is the gold band, and the windows above it and the panel below it are the two
 * aquamarine ones. "BAHAMAS" is set in Montserrat Bold at 95% width with an 8 degree slant, the settings that
 * reproduce the family's traced lettering to within a unit.
 *
 * Colours: the flag's own, aquamarine Pantone 3145 C #00778B, gold Pantone 123 C #FFC72C, black. On the black coach
 * the aquamarine is lifted to #0096AC so the panel reads as a colour, not as a shade of the body.
 *
 * Usage: node scripts/brand/logo.mjs '<json options>' <out.svg>
 *   {"mode":"dark"}        for dark backgrounds
 *   {"output":"icon"}      the coach's front on a 512 tile; "avatar" sits it smaller, with room round it
 *   {"background":"none"}  a transparent tile
 */
import fs from 'node:fs'
import { execFileSync } from 'node:child_process'

const here = (f) => new URL(`./${f}`, import.meta.url)
const paths = (f) => [...fs.readFileSync(here(f), 'utf8').matchAll(/<path\b([^>]*?)\sd="([^"]+)"/g)].map((m) => ({ d: m[2], fill: (m[1].match(/fill="([^"]+)"/) || [])[1] || '#000' }))
const P = paths('coach-source.svg')
const DP = paths('coach-source-dark.svg').map((p) => p.d)

const V = { mode: 'light', output: 'logo', apex: 404, cap: 74.5, lines: 0.885, ...JSON.parse(process.argv[2] || '{}') }
const dark = V.mode === 'dark'
const C = {
  black: '#000000',
  white: '#FFFFFF',
  aqua: '#00778B', // the flag's aquamarine: the lettering on light
  aquaOnDark: '#3CC4D6', // the lettering on dark
  panel: '#0096AC', // the aquamarine as paint on the black coach
  glass: '#0B5C69', // the aquamarine seen through the windows
  gold: '#FFC72C', // the flag's gold
  goldGlass: '#8A6A12', // the light on the front roof
  ...(V.colors || {}),
}

// ---- geometry measured from the family artwork (logo units) ----
const winTop = [[220, 436.5], [225, 433.4], [245, 427.7], [265, 423], [285, 418.7], [305, 414.5], [325, 409.8], [345, 405.3], [365, 400.7], [385, 396.3], [405, 391.7], [425, 387.3], [445, 382.6], [465, 377.9], [485, 373.5], [505, 368.7], [525, 363.9], [545, 359.7], [565, 357.4], [585, 360.3], [605, 369.4], [615, 380.5], [626, 392]]
const winBottom = [[626, 466], [615, 456.8], [605, 451.6], [595, 447], [585, 443.4], [575, 440.3], [565, 438.3], [555, 437.3], [545, 437.5], [535, 438.2], [515, 440.8], [495, 443.2], [475, 445.7], [455, 448.3], [445, 449.5], [425, 452.3], [405, 454.8], [385, 457.2], [365, 459.6], [345, 462.3], [325, 465], [305, 467.3], [285, 470], [265, 472.2], [245, 474.9], [225, 475.2], [220, 474]]
// The beltline's lower edge (the panel's top), then the swoosh down to the door line at x 691.
const beltLow = [[218, 479.2], [225, 479], [235, 479.5], [245, 478.3], [255, 477], [265, 475.8], [275, 474.8], [285, 473.5], [295, 472.3], [305, 471], [315, 469.8], [325, 468.8], [335, 467], [345, 465.5], [365, 463.1], [385, 460.7], [405, 458.3], [425, 456], [445, 453.6], [455, 452.5], [465, 450.8], [475, 449.5], [485, 448.3], [495, 447], [505, 445.8], [515, 444.5], [525, 443.5], [535, 442.3], [545, 441.5], [555, 441.5], [565, 442.3], [575, 444.3], [585, 447.3], [595, 451.3], [605, 455.8], [615, 461.3], [625, 466.8], [632, 471]]
const swooshLow = [[640, 478], [646, 482.5], [652, 486.5], [658, 489.8], [664, 492.8], [670, 495.5], [676, 497.8], [682, 499.8], [688, 501.3], [691, 502]]
const PANEL_BOTTOM = 524 // the black skirt below it stays
// Wheel arch rings, from the artwork's own edges.
const rearOuter = [[246, 528], [248, 526.8], [251, 524.5], [254, 522.8], [257, 520.8], [260, 519], [263, 517.5], [266, 515.8], [269, 514], [272, 510], [275, 505.8], [278, 503.3], [281, 501.5], [284, 500.3], [287, 500], [290, 500.1], [293, 500.4], [296, 501.5], [299, 503.3], [302, 505.8], [305, 510], [308, 514], [310.5, 519], [313, 524], [315.5, 528]]
const rearInner = [[310.5, 528], [308, 522.5], [305, 517], [302, 513.3], [299, 510.3], [296, 508.3], [293, 506.8], [290, 506], [287, 506], [284, 506.5], [281, 508], [278, 510.5], [275, 514.3], [272, 519.5], [271, 528]]
const midOuter = [[519, 528], [520, 527], [521, 525.8], [524, 518.5], [527, 513.5], [530, 509.5], [533, 506.3], [536, 503.8], [539, 501.8], [542, 500.3], [545, 499], [548, 497.8], [551, 497], [554, 496.5], [557, 496.3], [560, 496.5], [563, 497], [566, 497.5], [569, 498.5], [572, 500], [575, 501.8], [578, 503.8], [581, 506.3], [584, 509.5], [587, 513.5], [590, 518.5], [593, 525.8], [594, 528]]
const midInner = [[590, 528], [587, 523.8], [584, 518.5], [581, 514.5], [578, 511.5], [575, 509], [572, 507.3], [569, 505.8], [566, 504.5], [563, 503.8], [560, 503.3], [557, 503], [554, 503], [551, 503.5], [548, 504.3], [545, 505.5], [542, 507], [539, 509.3], [536, 512], [533, 515.5], [530, 520.3], [527, 526.8], [526.5, 528]]

const f1 = (n) => +n.toFixed(2)
const poly = (pts) => 'M' + pts.map(([x, y]) => `${f1(x)} ${f1(y)}`).join(' L') + ' Z'
const up = (pts, d) => pts.map(([x, y]) => [x, y - d])
const at = (line, x) => { for (let i = 1; i < line.length; i++) { const [a, b] = [line[i - 1], line[i]]; if (x >= a[0] && x <= b[0]) return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]) } return line[line.length - 1][1] }

const W = poly([...winTop, ...winBottom])
const hole = (inner) => poly(inner.map(([x, y]) => [x, Math.min(y, PANEL_BOTTOM)]))
const panel = `${poly([...beltLow, ...swooshLow, [691, PANEL_BOTTOM], [218, PANEL_BOTTOM]])} ${hole(rearInner)} ${hole(midInner)}`
const bandArea = poly([...up(beltLow, 3), ...up(swooshLow, 3), [691, PANEL_BOTTOM], [218, PANEL_BOTTOM]])

// The triangle: its base is the coach's back, its point is on the beltline at x = apex. `lean` opens it a little so
// its two edges run with the window pillars' slant rather than against it.
const ax = V.apex
const ay = at(beltLow, ax) - 1
const topEdge = [[ax, 600], [ax, ay], [V.topFrom ?? 222, 400], [200, 400], [200, 330], [760, 330], [760, 600]]
const lowEdge = [[ax, 400], [ax, ay], [V.lowFrom ?? 216, 545], [200, 600], [760, 600], [760, 400]]

// ---- the coach ----
const recolor = { 1: C.gold, 18: C.gold, 21: C.gold, 22: C.gold, 23: C.gold, 25: C.gold, 19: C.panel, 20: C.panel, 24: C.panel, 9: C.panel, 16: C.goldGlass }
const dropped = new Set([4, 5, 7, 8, 10, 11, 12, 13, 14]) // the Jamaican flag's pieces on the side: the new paint covers their holes
const el = (i, fill) => `<path fill-rule="evenodd" fill="${fill}" d="${P[i].d}"/>`
const bus = [el(0, C.black), el(2, C.black)]
bus.push(`<g clip-path="url(#win)"><path fill="${C.black}" d="${W}"/><path fill="${C.glass}" d="${poly(topEdge)}"/></g>`)
bus.push(el(1, recolor[1]))
bus.push(`<g clip-path="url(#panel)"><path fill="${C.black}" d="${poly([[200, 430], [700, 430], [700, 540], [200, 540]])}"/><path fill="${C.panel}" d="${poly(lowEdge)}"/></g>`)
// The gold band along the beltline, thicker than the family's trim because here it is the flag's middle stripe.
const thick = V.band ?? 10.5
bus.push(`<g clip-path="url(#band)"><path fill="${C.gold}" d="${poly([...up([...beltLow, ...swooshLow], 4), ...[...beltLow, ...swooshLow].reverse().map(([x, y]) => [x, y + thick])])}"/></g>`)
bus.push(`<path fill="${C.gold}" d="${poly([...rearOuter, ...rearInner])}"/><path fill="${C.gold}" d="${poly([...midOuter, ...midInner])}"/>`)
for (let i = 3; i <= 25; i++) {
  if (dropped.has(i)) continue
  if (dark && (i === 3 || i === 6)) { bus.push(el(i, C.white)); continue }
  if (dark && i === 15) { bus.push(`<path fill-rule="evenodd" fill="${C.black}" d="${DP[17]}"/><path fill-rule="evenodd" fill="${C.white}" d="${DP[18]}"/>`); continue }
  bus.push(el(i, recolor[i] || P[i].fill))
}

// ---- the wordmark ----
const ink = dark ? C.white : C.black
// BAHAMAS is wider than JAMAICA at the same height, so the two speed lines before it are drawn a little shorter.
const line = (i) => `<path transform="translate(28.3 0) scale(${V.lines} 1) translate(-28.3 0)" fill="${ink}" d="${P[i].d}"/>`
const word = [line(26), line(28), ...[27, 29, 33, 35, 37, 39, 42].map((i) => `<path fill="${ink}" d="${P[i].d}"/>`)]
word.push(`<path fill="${C.gold}" d="${P[32].d}"/>`)
const text = JSON.parse(execFileSync('python3', [here('textpath.py').pathname, JSON.stringify({ text: 'BAHAMAS', weight: 700, scaleX: 0.95, skewDeg: 8, cap: V.cap, x: 990, align: 'right', baseline: V.baseline ?? 755 })]).toString())
word.push(`<path fill="${dark ? C.aquaOnDark : C.aqua}" d="${text.d}"/>`)

const defs = `<clipPath id="win"><path d="${W}"/></clipPath><clipPath id="panel"><path clip-rule="evenodd" d="${panel}"/></clipPath><clipPath id="band"><path d="${bandArea}"/></clipPath>`
const LABEL = 'MAPL Tours Bahamas'
let svg
if (V.output === 'logo') {
  svg = `<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${LABEL}" viewBox="20 317 978 453"><defs>${defs}</defs>${bus.join('')}${word.join('')}</svg>`
} else {
  const crop = 'translate(-595.06 -275.84) scale(1.23971)' // the family icon's own crop of the coach's front
  const front = `<g clip-path="url(#tile)"><g transform="${crop}">${bus.join('')}</g></g>`
  const inner = V.output === 'avatar' ? `<g transform="translate(256 256) scale(0.86) translate(-256 -256)">${front}</g>` : front
  const bg = V.background === 'none' ? '' : `<rect width="512" height="512" fill="${V.background || '#FFFFFF'}"/>`
  svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="${LABEL}"><defs>${defs}<clipPath id="tile"><rect width="512" height="512"/></clipPath></defs>${bg}${inner}</svg>`
}
fs.writeFileSync(process.argv[3], svg)
console.log('wrote', process.argv[3], (svg.length / 1024).toFixed(1) + ' KB', 'lettering', text.left.toFixed(0), 'to', text.right.toFixed(0))
