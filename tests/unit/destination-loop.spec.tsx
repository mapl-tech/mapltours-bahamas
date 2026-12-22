import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { renderToStaticMarkup } from 'react-dom/server'
import DestinationRail, { type RailPlace } from '../../components/DestinationRail'
import { POPULAR_PLACES } from '../../lib/popular-places'
import { arrowStep, restingPlace, tileAtEdge } from '../../lib/loop-row'

/**
 * The home page's Popular destinations, a row that never ends at every width (owner, Dec 20 2026: "Popular destinations
 * can infinite scroll"). The server sends the list once; live in the browser, three copies either side, hidden from
 * screen readers and out of the Tab order, and a row at rest moved back by whole lists, which looks the same. Nothing
 * moves on its own. The scrolling itself is a browser's to judge, and was measured in Chrome and in Apple's WebKit at
 * 390 and 1440 (Dec 20 2026: Next and Previous round the loop both ways, each tile landing at the heading's edge; a
 * long trackpad scroll either way coming to rest on the real list); what can be held here is held here.
 */
const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
// What the home page hands the rail (app/page.tsx): Nassau and the places our tours go.
const places: RailPlace[] = POPULAR_PLACES
/** As React writes text and attributes into HTML. */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/'/g, '&#x27;')

describe('what the server sends: each place once', () => {
  const html = renderToStaticMarkup(<DestinationRail places={places} />)

  test('one list of the places, each a link to its own search, nothing hidden and nothing out of the Tab order', () => {
    // Enough to go round: the width test below holds the row wider than any window it stands in.
    expect(places.length).toBeGreaterThanOrEqual(6)
    expect(html.match(/<ul class="dest-rail__list"/g)).toHaveLength(1)
    expect(html).not.toMatch(/<ul[^>]*aria-hidden/)
    expect(html).not.toContain('tabindex="-1"')
    for (const p of places) {
      expect(html.split(`href="${esc(p.href)}"`).length - 1, p.href).toBe(1)
      expect(html.split(`>${esc(p.name)}<`).length - 1, p.name).toBe(1)
    }
  })

  test('Previous and Next are there, named, and never disabled: the row has no end', () => {
    expect(html).toContain('aria-label="Previous destination"')
    expect(html).toContain('aria-label="Next destination"')
    expect(html).not.toMatch(/<button[^>]*disabled/)
    expect(src('components/DestinationRail.tsx')).not.toMatch(/disabled=/)
  })
})

describe('the copies, once the page is live', () => {
  const rail = src('components/DestinationRail.tsx')

  test('three either side, hidden from screen readers, out of the Tab order, never holding focus after a click', () => {
    expect(rail).toContain('const COPIES = 3')
    expect(rail).toMatch(/<ul key=\{`\$\{side\}-\$\{i\}`\} className="dest-rail__list" aria-hidden="true">/)
    expect(rail).toContain('tabIndex={copy ? -1 : undefined}')
    expect(rail).toContain('onMouseDown={copy ? (e) => e.preventDefault() : undefined}')
    // Drawn only once the browser has measured the row (looping), never by the server.
    expect(rail).toMatch(/const copies = \(side: string\) =>\n\s+looping\n/)
  })

  test('nothing moves on its own, so there is nothing to pause', () => {
    expect(rail).not.toMatch(/requestAnimationFrame|setInterval/)
    // No play or pause control: the only icons are the two arrows.
    expect(rail).toContain("import { ChevronLeft, ChevronRight } from 'lucide-react'")
    expect(rail).not.toMatch(/t\('(Pause|Play)/)
  })

  test('a row at rest is never moved under a finger or while a tile has focus', () => {
    expect(rail).toContain('if (touching.current || focused.current) return')
    expect(rail).toContain('restingPlace(track.scrollLeft, home, width, track.clientWidth)')
    // A change of width keeps the tile that was at the edge, counted at rest, not from a row the browser has re-snapped.
    expect(rail).toContain('track.scrollLeft = geo.current.home + atEdge.current * geo.current.pitch')
  })
})

describe('the styles: one row at every width, wider than any window it stands in', () => {
  const css = src('app/globals.css')
  const block = css.slice(css.indexOf('/* ── Popular destinations (components/DestinationRail)'), css.indexOf('.dest-card {'))

  test('it scrolls sideways with snap points, each tile stopping at the heading\'s edge', () => {
    expect(block).toMatch(/\.dest-rail__track \{[^}]*overflow-x: auto;[^}]*scroll-snap-type: x mandatory;[^}]*scroll-padding-inline: var\(--dest-gutter\);/)
    expect(block).toMatch(/\.dest-rail__item \{[^}]*scroll-snap-align: start;/)
    expect(block).not.toMatch(/display: grid|data-count/)
  })

  test('the tiles are wider than the row\'s widest view at every width, so no place shows twice at once', () => {
    const at = (re: RegExp) => Number(re.exec(block)?.[1])
    const base = { w: at(/--dest-w: (\d+)px;/), gap: at(/--dest-gap: (\d+)px;/) }
    const tablet = { w: at(/@media \(min-width: 768px\) \{ \.dest-rail \{ --dest-w: (\d+)px;/), gap: base.gap }
    const desk = { w: tablet.w, gap: at(/@media \(min-width: 1024px\) \{ \.dest-rail \{[^}]*--dest-gap: (\d+)px;/) }
    const wide = { w: at(/@media \(min-width: 1536px\) \{ \.dest-rail \{[^}]*--dest-w: (\d+)px;/), gap: at(/@media \(min-width: 1536px\) \{ \.dest-rail \{[^}]*--dest-gap: (\d+)px;/) }
    expect(block).toMatch(/\.dest-rail__track \{[^}]*max-width: 1832px;/)
    for (const [view, s] of [[767, base], [1023, tablet], [1535, desk], [1832, wide]] as const) {
      expect(s.w, `${view}`).toBeGreaterThan(0)
      expect(places.length * (s.w + s.gap), `the list at up to ${view}px`).toBeGreaterThan(view)
    }
  })
})

describe('the arithmetic of the loop (lib/loop-row)', () => {
  // A phone's row: 200px tiles, 12px gaps, three copies before the real list.
  const pitch = 212
  const width = 7 * pitch
  const home = 3 * width
  const view = 390

  test('at rest it moves back by whole lists only once the real list has left the view', () => {
    for (const x of [home, home + 3 * pitch, home + width - 1, home - view + 1]) expect(restingPlace(x, home, width, view), `${x}`).toBe(x)
    expect(restingPlace(home + width, home, width, view)).toBe(home)
    expect(restingPlace(home + 2 * width + 5 * pitch, home, width, view)).toBe(home + 5 * pitch)
    expect(restingPlace(home - view, home, width, view)).toBe(home - view + width)
    expect(restingPlace(37, home, width, view)).toBe(37 + 3 * width)
    expect(restingPlace(500, home, 0, view)).toBe(500)
  })

  test('seven presses of Next from rest go once round and land on the first tile again, each one square', () => {
    let x = home
    const seen: number[] = []
    for (let i = 0; i < 7; i++) {
      const { from, to } = arrowStep(x, null, home, width, pitch, 1)
      expect((to - home) % pitch).toBe(0)
      x = restingPlace(to, home, width, view)
      void from
      seen.push(tileAtEdge(x, home, pitch, 7))
    }
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, 0])
    expect(x).toBe(home)
  })

  test('Previous from the first tile jumps a whole list first, the same picture, and lands on the last', () => {
    expect(arrowStep(home, null, home, width, pitch, -1)).toEqual({ from: home + width, to: home + 6 * pitch })
    expect(tileAtEdge(home + 6 * pitch, home, pitch, 7)).toBe(6)
  })

  test('a press while the last is still moving counts on from where that one is heading, without a jump', () => {
    const first = arrowStep(home + 6 * pitch, null, home, width, pitch, 1)
    expect(first).toEqual({ from: home - pitch, to: home })
    const second = arrowStep(home - pitch / 2, first.to, home, width, pitch, 1)
    expect(second).toEqual({ from: home - pitch / 2, to: home + pitch })
  })

  test('the tile at the edge is counted the same in every copy', () => {
    for (const k of [-3, -1, 0, 1, 3]) expect(tileAtEdge(home + k * width + 4 * pitch, home, pitch, 7)).toBe(4)
  })
})
