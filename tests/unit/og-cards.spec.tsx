import { describe, test, expect, vi } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'

// The pages' own views are large client components; these tests read only what the routes say about themselves.
vi.mock('@/components/FeedView', () => ({ default: () => null }))
vi.mock('@/components/ExploreView', () => ({ default: () => null }))
vi.mock('@/components/BlogIndex', () => ({ default: () => null }))
vi.mock('@/components/GiftCardsView', () => ({ default: () => null }))
vi.mock('@/components/ExperienceDetail', () => ({ default: () => null }))
vi.mock('@/components/transfers/TransfersView', () => ({ default: () => null }))
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), preload: () => {} }))

/**
 * Nothing is paused today, so a made-up tour is added to the catalogue and paused here, by the two lines a real pause
 * would add (lib/tour-pause): what a paused tour's card does stays held whatever the site sells.
 */
const PAUSED = vi.hoisted(() => ({ id: 951, title: 'Harbour Lights by Night (test)' }))
vi.mock('@/lib/catalogue', async (orig) => {
  const { CATALOG } = await orig<typeof import('@/lib/catalogue')>()
  return { CATALOG: [...CATALOG, { ...CATALOG[0], ...PAUSED }] }
})
vi.mock('@/lib/tour-pause', async (orig) => {
  const real = await orig<typeof import('@/lib/tour-pause')>()
  ;(real.PAUSED_TOURS as Record<number, string>)[PAUSED.id] = 'Paused by tests/unit/og-cards.spec.tsx for its own checks.'
  ;(real.PAUSE_NOTICE as Record<number, { reason: string; instead: number }>)[PAUSED.id] = { reason: 'A made-up reason.', instead: 201 }
  return { ...real }
})

import * as route from '../../app/og/[...card]/route'
import { metadata as homeMetadata } from '../../app/page'
import { generateMetadata as exploreMetadata } from '../../app/explore/page'
import { metadata as giftsMetadata } from '../../app/gifts/page'
import { metadata as transfersMetadata } from '../../app/transfers/page'
import { generateMetadata as areaMetadata } from '../../app/transfers/to/[area]/page'
import { generateMetadata as hotelMetadata } from '../../app/transfers/[resort]/page'
import { generateMetadata as tourMetadata } from '../../app/experience/[slug]/page'
import { generateMetadata as postMetadata } from '../../app/blog/[slug]/page'
import { generateMetadata as blogMetadata } from '../../app/blog/page'
import { metadata as aboutMetadata } from '../../app/about/page'
import {
  allCards, areaCard, blogCard, cardAt, cardPath, cardVersion, exploreCard, FOOTER_PARTS, giftsCard, homeCard,
  hotelCard, hotelPageCard, OG_HEIGHT, OG_WIDTH, shareImage, tourCard, transfersCard, type OgCard,
} from '../../lib/og/card-data'
import { cardElement, MAX_CARD_BYTES, renderCardDetailed } from '../../lib/og/render'
import { breakLines, fitTitle, FONT_DIR, fontMetrics, measure, parseMetrics } from '../../lib/og/type'
import { experiences, singleExperiences, slugify } from '../../lib/experiences'
import { isTourPaused } from '../../lib/tour-pause'
import { tourKinds } from '../../lib/seo-copy'
import { listAnd } from '../../lib/tour-facts'
import { HOME_AIRPORT, TRANSFER_AREAS, areaOf, areaZone, driveShort } from '../../lib/transfer-areas'
import { DESTINATIONS, MAX_TRANSFER_PASSENGERS, ZONES } from '../../lib/airport-transfers'
import { isIndexedRidePage } from '../../lib/ride-pages'
import { BLOG_POSTS } from '../../lib/blog'
import { BRAND, SITE_HOST, SITE_ORIGIN } from '../../lib/region'

/**
 * The share cards: one per page, drawn at build time by app/og/[...card]/route.tsx from lib/og/card-data, named by each
 * page's metadata on og:image and twitter:image alike. A card says what is sold, where and how long it takes, and never
 * a price (owner: "do not add prices to our social share card"): a preview outlives the price on it.
 */

type Img = { url: string; width?: number; height?: number; alt?: string }
const ogImages = (m: { openGraph?: unknown }) => ((m.openGraph as { images?: Img[] })?.images ?? [])
const xImages = (m: { twitter?: unknown }) => ((m.twitter as { images?: Img[] })?.images ?? [])

/** Every string a card holds, its alt text included (not the photo's file path). */
function cardWords(card: OgCard): string[] {
  const out: string[] = []
  const walk = (v: unknown, key = '') => {
    if (typeof v === 'string') { if (key !== 'src' && key !== 'position') out.push(v) }
    else if (Array.isArray(v)) v.forEach((x) => walk(x))
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, k)
  }
  walk(card)
  return out
}

const onSale = experiences.filter((e) => e.kind === 'single' && !isTourPaused(e.id))
const paused = experiences.filter((e) => isTourPaused(e.id))
const indexedHotels = DESTINATIONS.filter(isIndexedRidePage)

describe('a card for every page type', () => {
  const cards = allCards()

  test('home, explore, gifts and the rides page; each tour on sale, each area, each indexed hotel page and each guide', () => {
    const kinds = (k: string) => cards.filter((c) => c.kind === k).length
    expect(kinds('home') + kinds('explore') + kinds('gifts') + kinds('transfers')).toBe(4)
    expect(kinds('tour')).toBe(onSale.length)
    expect(kinds('tour')).toBe(singleExperiences.length)
    expect(kinds('area')).toBe(TRANSFER_AREAS.length)
    expect(kinds('hotel')).toBe(indexedHotels.length)
    expect(kinds('blog')).toBe(BLOG_POSTS.length)
    // Each path once.
    expect(new Set(cards.map((c) => c.segments.join('/'))).size).toBe(cards.length)
  })

  test('the route builds exactly these cards, and finds each by its path', () => {
    expect(route.dynamic).toBe('force-static')
    expect(route.dynamicParams).toBe(false)
    expect(route.runtime).toBe('nodejs')
    expect(route.generateStaticParams().map((p) => p.card.join('/')).sort()).toEqual(cards.map((c) => c.segments.join('/')).sort())
    for (const c of cards) expect(cardAt(c.segments), c.segments.join('/')).toEqual(c)
  })

  test('a paused tour, a hotel page out of search results and an unknown path have no card', async () => {
    expect(paused.map((e) => e.id)).toEqual([PAUSED.id])
    for (const e of paused) {
      expect(tourCard(e), e.title).toBeNull()
      expect(cardAt(['tour', slugify(e.title)])).toBeNull()
      expect(route.generateStaticParams().some((p) => p.card[1] === slugify(e.title))).toBe(false)
    }
    const outOfSearch = DESTINATIONS.find((d) => !isIndexedRidePage(d))!
    expect(hotelCard(outOfSearch)).toBeNull()
    expect(cardAt(['hotel', outOfSearch.id])).toBeNull()
    for (const segs of [['nope'], ['tour', 'nope'], ['home', 'extra'], ['area'], ['tour', slugify(paused[0].title)]]) {
      const res = await route.GET(new Request('https://x.test/og'), { params: { card: segs } })
      expect(res.status, segs.join('/')).toBe(404)
    }
  })

  test('each card kind resolves through the route at 1200x630 under 300 KB: a full-colour JPEG with a photo, a PNG for a map', async () => {
    const one = (kind: string) => cards.find((c) => c.kind === kind)!
    for (const card of ['home', 'explore', 'gifts', 'transfers', 'tour', 'area', 'hotel', 'blog'].map(one)) {
      const res = await route.GET(new Request(`${SITE_ORIGIN}${cardPath(card)}`), { params: { card: card.segments } })
      const id = card.segments.join('/')
      expect(res.status, id).toBe(200)
      // The owner, Dec 20 2026: share images "optimized like the other images". A photo keeps every colour as a
      // JPEG; a map's flat colours and lines stay an indexed PNG, crisp at a third of the size.
      const photo = 'photo' in card
      expect(res.headers.get('content-type'), id).toBe(photo ? 'image/jpeg' : 'image/png')
      expect(res.headers.get('cache-control'), id).toContain('immutable')
      const body = Buffer.from(await res.arrayBuffer())
      expect(body.length, id).toBeLessThanOrEqual(MAX_CARD_BYTES)
      expect(MAX_CARD_BYTES).toBeLessThan(300 * 1024)
      const meta = await sharp(body).metadata()
      expect([meta.format, meta.width, meta.height], id).toEqual([photo ? 'jpeg' : 'png', OG_WIDTH, OG_HEIGHT])
      // Full colour, every chroma sample kept (4:4:4), so the words on the panel keep their colour edges.
      if (photo) expect([meta.space, meta.chromaSubsampling], id).toEqual(['srgb', '4:4:4'])
      else expect(meta.isPalette, id).toBe(true)
    }
  }, 120_000)

  test('cards drawn at the same time do not leak settings into each other (the build draws many at once)', async () => {
    const card = cards.find((c) => c.kind === 'tour')!
    const alone = (await renderCardDetailed(card, { raw: true, soften: 0 })).image
    const [shown, hidden] = await Promise.all([
      renderCardDetailed(card, { raw: true, soften: 0 }),
      renderCardDetailed(card, { raw: true, soften: 0, hideText: true }),
    ])
    expect(shown.image.equals(alone)).toBe(true)
    expect(hidden.image.equals(alone)).toBe(false)
  }, 60_000)

  test('every card lays out: its words fit their measured lines and their room (a card that cannot throws)', async () => {
    for (const card of cards) await expect(cardElement(card), card.segments.join('/')).resolves.toBeTruthy()
  }, 180_000)
})

describe('each page names its own card on Open Graph and X, with its size and words', () => {
  const expectCard = (m: { openGraph?: unknown; twitter?: unknown }, card: OgCard, id: string) => {
    const want = shareImage(card)
    expect(ogImages(m), id).toEqual([want])
    expect(xImages(m), id).toEqual([want])
    expect(want.url.startsWith(`${SITE_ORIGIN}/og/`), id).toBe(true)
    expect(want).toMatchObject({ width: 1200, height: 630 })
    expect(want.alt.length, id).toBeGreaterThan(20)
  }

  test('home, /explore, /gifts and /transfers', () => {
    expectCard(homeMetadata, homeCard(), '/')
    expectCard(exploreMetadata(), exploreCard(), '/explore')
    expectCard(giftsMetadata, giftsCard(), '/gifts')
    expectCard(transfersMetadata, transfersCard(), '/transfers')
  })

  test('every tour on sale has its card; a paused tour shares the site card, never a card of its own', async () => {
    for (const e of onSale) expectCard(await tourMetadata({ params: { slug: slugify(e.title) } }), tourCard(e)!, e.title)
    for (const e of paused) expectCard(await tourMetadata({ params: { slug: slugify(e.title) } }), homeCard(), e.title)
  })

  test('every area page and every indexed hotel page has its card; the rest share their area\'s or the rides card', async () => {
    for (const a of TRANSFER_AREAS) expectCard(areaMetadata({ params: { area: a.slug } }), areaCard(a), a.slug)
    for (const d of indexedHotels) expectCard(await hotelMetadata({ params: { resort: d.id } }), hotelCard(d)!, d.id)
    for (const d of DESTINATIONS.filter((x) => !isIndexedRidePage(x)).slice(0, 12)) {
      const m = await hotelMetadata({ params: { resort: d.id } })
      expectCard(m, hotelPageCard(d), d.id)
      expect(['area', 'transfers']).toContain(hotelPageCard(d).kind)
    }
  })

  test('every guide has its card; the journal index and a footer page share the site card', () => {
    for (const p of BLOG_POSTS) expectCard(postMetadata({ params: { slug: p.slug } }), blogCard(p), p.slug)
    expectCard(blogMetadata(), homeCard(), '/blog')
    expectCard(aboutMetadata, homeCard(), '/about')
  })
})

describe('what the cards say', () => {
  const cards = allCards()

  test('no card says anything with an em or en dash, names the partner, or shortens the brand', () => {
    for (const card of cards) {
      for (const w of cardWords(card)) {
        expect(w, card.segments.join('/')).not.toMatch(/[–—]/)
        expect(w, card.segments.join('/')).not.toMatch(/jermaine/i)
        expect(w, card.segments.join('/')).not.toMatch(/MAPL Tours(?! Bahamas)/)
      }
      expect(card.alt, card.segments.join('/')).toContain(BRAND)
    }
    expect(FOOTER_PARTS).toEqual([SITE_HOST, 'Nassau', 'Paradise Island'])
  })

  test('no card shows a price, in its words or its alt text', () => {
    for (const card of cards) {
      for (const w of cardWords(card)) expect(w, card.segments.join('/')).not.toMatch(/\$|\bUSD\b|\bdollars?\b|\bper (person|vehicle|couple|group)\b|\bone way\b/i)
    }
    // Nor does the drawing print an amount of its own: no dollar sign set before a value, no amount formatted.
    for (const file of ['lib/og/render.tsx', 'lib/og/card-data.ts']) {
      expect(readFileSync(join(process.cwd(), file), 'utf8'), file).not.toMatch(/\$\$\{|toLocaleString\(/)
    }
  })

  test('a tour card is its tour: the title, private, the hours and the pickup', () => {
    for (const e of onSale) {
      const c = tourCard(e)!
      expect(c.title).toBe(e.title)
      // The pickup the tour really has: the ride to the dolphins starts at a hotel or villa, never the cruise port.
      expect(c.facts).toBe(`Private tour · about ${e.duration} · ${e.id === 204 ? 'hotel or villa pickup' : 'hotel or cruise port pickup'}`)
      if (e.id === 204) expect(`${c.facts} ${c.alt}`).not.toMatch(/cruise|port pickup/i)
      expect(c.note).toBe(e.minGuests && e.minGuests > 1 ? 'For two or more guests' : null)
      expect(c.alt).toContain(e.title)
    }
    // A tour for two or more says so; none sold here is.
    expect(tourCard({ ...onSale[0], minGuests: 2 })).toMatchObject({ note: 'For two or more guests', alt: expect.stringContaining('For two or more guests') })
  })

  test("a ride card's drive is the fare card's own, with \"to\" for its range, and its pin is its own area", () => {
    const DRIVE = /^(about )?\d+( to \d+)? min$/
    const words = (zone: Parameters<typeof driveShort>[0]) => driveShort(zone).replace('–', ' to ')
    for (const a of TRANSFER_AREAS) {
      const c = areaCard(a)
      const drive = words(areaZone(a, HOME_AIRPORT)!)
      expect(drive, a.slug).toMatch(DRIVE)
      expect(c.title).toBe(`Nassau Airport to ${a.linkName ?? a.mapName}`)
      expect(c.drives, a.slug).toEqual([{ place: 'From Nassau airport', drive }])
      expect(c.map).toEqual({ area: a.slug, label: a.mapName })
    }
    for (const d of indexedHotels) {
      const c = hotelCard(d)!
      const drive = words(ZONES[d.zone])
      expect(c.drives, d.id).toEqual([{ place: 'From Nassau airport', drive }])
      expect(c.sub, d.id).toMatch(new RegExp(` · ${drive}$`))
      expect(c.map.area, d.id).toBe(areaOf(d)!.slug)
      expect(c.facts, d.id).toContain(`up to ${MAX_TRANSFER_PASSENGERS} guests`)
    }
    // The rides card lists the areas asked for first, in the site's own order.
    expect(transfersCard().drives).toEqual(TRANSFER_AREAS.slice(0, 4).map((a) => ({ place: a.linkName ?? a.mapName, drive: words(areaZone(a, HOME_AIRPORT)!) })))
  })

  test('the main pages count and name what is on sale', () => {
    const explore = exploreCard()
    expect(explore.title).toBe(`${['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six'][singleExperiences.length]} private tours of Nassau`)
    expect(explore.alt).toContain(listAnd(tourKinds()))
    expect(explore.facts.split(' · ')).toHaveLength(tourKinds().length)
    expect(giftsCard().face).toBe('Any tour or ride')
    // Every guide's card is its photo and search title, the fares guide's too.
    for (const p of BLOG_POSTS) expect(blogCard(p), p.slug).toMatchObject({ kind: 'blog', title: p.seoTitle ?? p.title, photo: { src: p.image } })
  })

  test('a card\'s address changes with what it shows (cached cards refresh) and not otherwise', () => {
    const c = tourCard(onSale[0])!
    expect(cardVersion(c)).toBe(cardVersion(tourCard(onSale[0])!))
    expect(cardVersion({ ...c, title: `${c.title} today` })).not.toBe(cardVersion(c))
    expect(cardVersion({ ...c, photo: { ...c.photo, src: '/media/other.webp' } })).not.toBe(cardVersion(c))
    expect(cardPath(c)).toMatch(/^\/og\/tour\/[a-z0-9-]+\?v=[a-z0-9]+$/)
  })
})

describe('the type: committed static DM Sans, measured lines', () => {
  test('three static weights and their licence, read from the repository', () => {
    for (const [file, weight] of [['DMSans-Medium.ttf', 500], ['DMSans-Bold.ttf', 700], ['DMSans-ExtraBold.ttf', 800]] as const) {
      const buf = readFileSync(join(process.cwd(), FONT_DIR, file))
      expect(buf.readUInt32BE(0), file).toBe(0x00010000)
      // No fvar table: a static instance (the renderer reads no variable fonts).
      const tables = Array.from({ length: buf.readUInt16BE(4) }, (_, i) => buf.toString('latin1', 12 + i * 16, 16 + i * 16))
      expect(tables, file).not.toContain('fvar')
      const os2 = buf.readUInt32BE(12 + tables.indexOf('OS/2') * 16 + 8)
      expect(buf.readUInt16BE(os2 + 4), file).toBe(weight)
      expect(parseMetrics(buf).unitsPerEm).toBeGreaterThan(0)
    }
    expect(readFileSync(join(process.cwd(), FONT_DIR, 'OFL.txt'), 'utf8')).toContain('SIL OPEN FONT LICENSE Version 1.1')
    expect(existsSync(join(process.cwd(), FONT_DIR, 'DMSans-Bold.ttf'))).toBe(true)
  })

  test('measuring follows the font: a wider word measures wider, and every character a card prints has a glyph', () => {
    const style = { size: 60, weight: 700 as const }
    expect(measure('Nassau', style)).toBeGreaterThan(measure('Nasau', style))
    expect(measure('WWW', style)).toBeGreaterThan(measure('iii', style))
    const printed = new Set(allCards().flatMap(cardWords).flatMap((w) => Array.from(w)).filter((ch) => /\S/.test(ch)))
    expect(printed).toContain('·')
    for (const ch of [...Array.from(printed), '½', '’', 'é', '&']) for (const w of [500, 700, 800] as const) expect(fontMetrics(w).has(ch.codePointAt(0)!), `${ch} at ${w}`).toBe(true)
  })

  test('titles break as phrases: sentences on their own lines, names kept whole, no stray short word', () => {
    const style = { size: 56, weight: 700 as const, tracking: -0.02 }
    const t = fitTitle('Airport to your hotel. Avoid the hassle.', { width: 458, maxLines: 3, min: 38, max: 60, weight: 700, tracking: -0.02 })
    expect(t.lines[t.lines.length - 1]).toBe('Avoid the hassle.')
    const flamingos = breakLines('Nassau Tour with Flamingos & Fish Fry', 458, 3, style)!
    expect(flamingos.some((l) => /(?:&|with|Fish)$/.test(l))).toBe(false)
    // A card takes a slightly smaller size over a line that ends badly, so no title it prints has one.
    const onCard = (text: string) => fitTitle(text, { width: 458, maxLines: 3, min: 38, max: 60, weight: 700, tracking: -0.02 }).lines
    expect(onCard('Nassau Airport to Paradise Island')).toEqual(['Nassau Airport', 'to Paradise Island'])
    for (const c of allCards()) {
      if (c.kind === 'home' || c.kind === 'blog') continue
      expect(onCard(c.title).slice(0, -1).filter((l) => /(?:^|\s)(?:&|a|an|and|at|by|for|from|in|of|on|or|the|to|with)$/i.test(l)), c.title).toEqual([])
    }
    const fry = fitTitle('Is the Fish Fry at Arawak Cay Open? When to Go', { width: 458, maxLines: 4, min: 38, max: 64, weight: 700, tracking: -0.02 })
    expect(fry.lines[0]).not.toBe('Is')
    expect(fry.lines.some((l) => l.endsWith('Arawak'))).toBe(false)
    expect(fry.lines.some((l) => l.endsWith('Open?'))).toBe(true)
  })
})
