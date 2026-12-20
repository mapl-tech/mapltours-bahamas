import { describe, expect, test, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isValidElement, type ReactElement, type ReactNode } from 'react'

// The journal is not this file's business: the home page reads a few of its posts, and these tests hold with none.
vi.mock('@/lib/blog', () => ({ BLOG_POSTS: [], getPostBySlug: () => undefined, formatPostDate: () => '' }))
vi.mock('@/components/FeedView', () => ({ default: () => null }))

import Home from '../../app/page'
import FeedView from '../../components/FeedView'
import { AREA_PHOTOS } from '../../lib/images'
import { DESTINATIONS, INCLUDED_PASSENGERS, ZONES, getTransferPrice } from '../../lib/airport-transfers'
import { TRANSFER_AREAS } from '../../lib/transfer-area-list'
import media from '../../lib/partner-media.json'

/**
 * The seven parts of the island we drive to, each with a photo taken there (lib/images AREA_PHOTOS): the home page's
 * "Popular destinations" (components/DestinationRail), which opens each one's own page at its lowest fare, and the
 * "Where are you headed?" cards on the rides pages (components/transfers/AreaCarousel). A tile that showed another
 * place, or a fare no hotel there charges, would be a promise the page it opens breaks.
 */
const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const onDisk = (p: string) => join(process.cwd(), 'public', p)
const sha = (p: string) => createHash('sha256').update(readFileSync(onDisk(p))).digest('hex')
const areas = TRANSFER_AREAS.map((a) => a.slug)

interface RailPlace { name: string; href: string; image: string; imagePosition: string; fromUsd: number }

/** What app/page.tsx hands the home page's view, read from the element it returns. */
function homePlaces(): RailPlace[] {
  const find = (node: ReactNode): ReactElement<{ areas?: RailPlace[] }> | null => {
    if (Array.isArray(node)) return node.map(find).find(Boolean) ?? null
    if (!isValidElement(node)) return null
    if (node.type === FeedView) return node as ReactElement<{ areas?: RailPlace[] }>
    return find((node.props as { children?: ReactNode }).children)
  }
  const view = find(Home())
  expect(view, 'app/page.tsx renders FeedView').not.toBeNull()
  return view!.props.areas ?? []
}

describe('every ride area has a photo of its own', () => {
  test('the seven areas the fare card sells, no more and no fewer', () => {
    expect(areas).toHaveLength(7)
    expect(new Set(Object.values(ZONES).map((z) => z.area))).toEqual(new Set(areas))
    expect(Object.keys(AREA_PHOTOS).sort()).toEqual([...areas].sort())
  })

  test('each says what it shows and where its crop is held, and no two are the same file', () => {
    for (const a of areas) {
      const p = AREA_PHOTOS[a]
      expect(p.src, a).toMatch(/^\/media\/partners\/[a-z0-9-]+\/[a-z0-9-]+\.webp$/)
      // The point the crop keeps, from a phone's 3:4 tile to a desktop's 4:3 and 16:9.
      expect(p.position, a).toMatch(/^(100|[1-9]?\d)% (100|[1-9]?\d)%$/)
      expect(p.shows.length, a).toBeGreaterThan(5)
      expect(p.shows, a).not.toMatch(/[–—]/)
    }
    expect(new Set(areas.map((a) => AREA_PHOTOS[a].src)).size).toBe(areas.length)
    expect(new Set(areas.map((a) => AREA_PHOTOS[a].shows)).size, 'two areas say they show the same thing').toBe(areas.length)
  })

  test('each is on disk, no two alike to the byte, and on record with where it came from', () => {
    const records = new Map((media as unknown as { files: { file: string; shows?: string; source?: string; licence?: string; owner?: string }[] }).files.map((f) => [f.file, f]))
    for (const a of areas) {
      const { src: file } = AREA_PHOTOS[a]
      expect(existsSync(onDisk(file)), `${a}: ${file}`).toBe(true)
      const r = records.get(file)
      expect(r, `${a}: ${file} is not in lib/partner-media.json`).toBeDefined()
      expect(r!.source, file).toMatch(/^https:\/\//)
      expect(r!.shows, file).toBeTruthy()
      expect(['granted', 'pending'], file).toContain(r!.licence)
    }
    expect(new Set(areas.map((a) => sha(AREA_PHOTOS[a].src))).size, 'two areas share a photo').toBe(areas.length)
  })
})

describe('Popular destinations on the home page: every area, its page and its lowest fare', () => {
  test('every area once, most asked for first, opening its own page', () => {
    const places = homePlaces()
    expect(places.map((p) => p.href)).toEqual(areas.map((a) => `/transfers/to/${a}`))
    expect(places.map((p) => p.name)).toEqual(areas.map((a) => Object.values(ZONES).find((z) => z.area === a)!.label))
    expect(new Set(places.map((p) => p.name)).size).toBe(places.length)
    for (const p of places) expect(existsSync(join(process.cwd(), 'app/transfers/to/[area]/page.tsx')), p.href).toBe(true)
  })

  test('each tile\'s fare is the lowest one-way fare to that area, for the party a fare covers', () => {
    for (const p of homePlaces()) {
      const area = p.href.split('/').pop()!
      // Worked from the card's own rows, as checkout prices them, not from the helper the page used.
      const fares = DESTINATIONS.filter((d) => d.area === area).map((d) => getTransferPrice(d.id, 'one_way', INCLUDED_PASSENGERS)!)
      expect(fares.length, area).toBeGreaterThan(0)
      expect(p.fromUsd, area).toBe(Math.min(...fares))
    }
  })

  test('each tile shows that area\'s photo, held where its crop is', () => {
    for (const p of homePlaces()) {
      const photo = AREA_PHOTOS[p.href.split('/').pop()!]
      expect({ image: p.image, imagePosition: p.imagePosition }).toEqual({ image: photo.src, imagePosition: photo.position })
    }
  })

  test('the home page shows them in the rail, and the rides pages\' cards read the same photos', () => {
    expect(src('components/FeedView.tsx')).toContain('<DestinationRail places={areas} />')
    const cards = src('components/transfers/AreaCarousel.tsx')
    expect(cards).toContain('const photo = AREA_PHOTOS[a.slug]')
    expect(cards).toContain('return TRANSFER_AREAS.map((a) => {')
  })
})

describe('a carousel on phones and tablets, rows on a desktop, each place once and nothing moving on its own', () => {
  const rail = src('components/DestinationRail.tsx')
  const css = src('app/globals.css')

  test('one copy of the list, and no drift', () => {
    expect(rail).not.toContain('aria-hidden="true">') // no hidden copies of the list
    expect(rail.match(/places\.map\(/g)).toHaveLength(1)
    expect(rail).not.toMatch(/requestAnimationFrame|setInterval|Pause destinations/)
  })

  test('below 1024px it scrolls sideways with snap points, and the buttons are off at each end', () => {
    expect(css).toMatch(/\.dest-rail__list \{[^}]*overflow-x: auto;[^}]*scroll-snap-type: x mandatory;/)
    expect(css).toMatch(/\.dest-rail__item \{[^}]*scroll-snap-align: start;/)
    expect(rail).toContain('disabled={atStart}')
    expect(rail).toContain('disabled={atEnd}')
  })

  test('from 1024px the seven stand in two full rows, four over three, with no buttons and no empty slot', () => {
    expect(css).toMatch(/@media \(min-width: 1024px\) \{\n  \.dest-rail__controls \{ display: none; \}\n  \.dest-rail__list \{[^}]*display: grid;[^}]*grid-template-columns: repeat\(var\(--dest-n, 3\), minmax\(0, 1fr\)\);[^}]*overflow: visible;/)
    expect(rail).toContain('data-count={places.length}')
    // Twelve columns: four tiles of three, then three of four, the same width in all.
    expect(css).toContain(`.dest-rail[data-count="${areas.length}"] .dest-rail__list { grid-template-columns: repeat(12, minmax(0, 1fr));`)
    expect(css).toContain(`.dest-rail[data-count="${areas.length}"] .dest-rail__item { grid-column: span 3; }`)
    expect(css).toContain(`.dest-rail[data-count="${areas.length}"] .dest-rail__item:nth-child(n + 5) { grid-column: span 4; }`)
    expect(4 * 3).toBe((areas.length - 4) * 4)
  })
})
