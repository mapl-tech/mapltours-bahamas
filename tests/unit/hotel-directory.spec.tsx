import { describe, test, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { DESTINATIONS, groupDestinationsByZone, isHotelRow } from '../../lib/airport-transfers'
import { AIRPORT_CODES, airportLabel } from '../../lib/airports'
import { SITE_ORIGIN } from '../../lib/region'
import { BLOG_POSTS, postInstantIso } from '../../lib/blog'
import { experiences, slugify } from '../../lib/experiences'
import { isTourPaused } from '../../lib/tour-pause'
import { isIndexedRidePage } from '../../lib/ride-pages'
import { areaLinks } from '../../lib/transfer-areas'

// The quote calculator is a large client component with its own stores; these
// tests only need the props each page hands it.
const { seen } = vi.hoisted(() => ({ seen: [] as Array<Record<string, unknown>> }))
vi.mock('@/components/transfers/TransfersView', () => ({
  default: (props: Record<string, unknown>) => {
    seen.push(props)
    return null
  },
}))

import HotelDirectory from '../../components/transfers/HotelDirectory'
import TransfersPage from '../../app/transfers/page'
import ResortTransferPage from '../../app/transfers/[resort]/page'
import sitemap from '../../app/sitemap'

/**
 * On a sister site Google had never crawled one of the /transfers/<hotel>
 * pages, because nothing on the site linked to them. /transfers links every
 * one (HotelDirectory), area by area, and the sitemap never stamps a page with
 * the build time.
 */

const html = renderToStaticMarkup(<HotelDirectory />)
const hrefs = Array.from(html.matchAll(/href="([^"]+)"/g), (m) => m[1])
const escape = (s: string) => s.replace(/&/g, '&amp;')

describe('/transfers links every hotel page', () => {
  test('one plain link per hotel page, and nothing else', () => {
    expect(hrefs).toHaveLength(DESTINATIONS.length)
    expect(new Set(hrefs).size).toBe(DESTINATIONS.length)
    for (const d of DESTINATIONS) expect(hrefs).toContain(`/transfers/${d.id}`)
  })

  test('every hotel page in the sitemap is one of those links, on this site\'s own address', () => {
    expect(SITE_ORIGIN).toBe('https://mapltoursbahamas.com')
    const host = SITE_ORIGIN.replace(/[.]/g, '\\.')
    const pages = sitemap()
      .map((e) => e.url)
      .filter((u) => new RegExp(`^${host}/transfers/[^/]+$`).test(u))
    // The indexed ones only (lib/ride-pages): every hotel and the cruise port, no catch-all.
    expect(pages).toHaveLength(DESTINATIONS.filter(isIndexedRidePage).length)
    for (const u of pages) expect(hrefs).toContain(u.replace(SITE_ORIGIN, ''))
  })

  test('one closed row, opening to the seven areas, each a heading over exactly its own rows', () => {
    expect([...AIRPORT_CODES]).toEqual(['NAS'])
    const groups = groupDestinationsByZone()
    expect(html.match(/<details/g)).toHaveLength(1)
    expect(html).not.toMatch(/<details[^>]*\sopen/)
    const row = html.split('<details')[1]
    const summary = /<summary>([\s\S]*?)<\/summary>/.exec(row)?.[1] ?? ''
    expect(summary).toContain(`>Every hotel from ${airportLabel('NAS')}</h3>`)
    // A hotel is counted once; the "Other hotel or villa" pages and the cruise port are not hotels.
    expect(DESTINATIONS.filter(isHotelRow)).toHaveLength(39)
    expect(summary).toContain('>39 hotels<')
    const blocks = row.split('<h4').slice(1)
    expect(blocks).toHaveLength(groups.length)
    groups.forEach((g, j) => {
      expect(blocks[j], g.zone.code).toMatch(new RegExp(`^[^>]*>${escape(g.zone.label).replace(/[()]/g, '\\$&')}</h4>`))
      const links = Array.from(blocks[j].matchAll(/href="\/transfers\/([^"]+)"/g), (m) => m[1]).sort()
      expect(links, g.zone.code).toEqual(g.items.map((d) => d.id).sort())
    })
  })

  test('with the area links, every area page first, with its fare and drive', () => {
    const withAreas = renderToStaticMarkup(<HotelDirectory areas={areaLinks()} />)
    for (const a of areaLinks()) {
      expect(withAreas).toContain(`href="${a.href}"`)
      expect(withAreas).toContain(`from $${a.fromUsd}, ${a.drive}`)
    }
    expect(withAreas.indexOf(areaLinks()[0].href)).toBeLessThan(withAreas.indexOf('<details'))
  })

  test('each area reads A to Z, with "Other hotel or villa" last', () => {
    const names = (block: string) => Array.from(block.matchAll(/<a [^>]*>([^<]+)<\/a>/g), (m) => m[1].replace(/&amp;/g, '&').replace(/&#x27;/g, "'"))
    const blocks = html.split('<h4').slice(1)
    expect(blocks).toHaveLength(groupDestinationsByZone().length)
    for (const block of blocks) {
      const list = names(block)
      const others = list.filter((n) => n.startsWith('Other hotel or villa'))
      expect(list.slice(list.length - others.length)).toEqual(others)
      const named = list.slice(0, list.length - others.length)
      expect(named).toEqual([...named].sort((a, b) => a.localeCompare(b, 'en')))
    }
  })

  test('no prefetch: opening an area must not fetch every hotel page in it on a phone', () => {
    // next/link renders a bare <a href>; anything else here would be per-link weight.
    expect(html).not.toMatch(/<a [^>]*(style|data-prefetch)=/)
  })

  test('/transfers asks for the list and a hotel page does not', () => {
    seen.length = 0
    renderToStaticMarkup(<TransfersPage />)
    expect(seen.at(-1)).toMatchObject({ hotelDirectory: true })
    seen.length = 0
    renderToStaticMarkup(<ResortTransferPage params={{ resort: DESTINATIONS[0].id }} />)
    expect(seen.at(-1)?.hotelDirectory).toBeFalsy()
  })
})

describe('the sitemap dates only what has a date of its own', () => {
  test('lastmod on the blog only (each post its own date, the index its newest post\'s), and never the build time', () => {
    const before = Date.now()
    const entries = sitemap()
    // The start of the newest post's day in Nassau, not UTC midnight (lib/blog postInstantIso).
    const newest = Math.max(...BLOG_POSTS.map((p) => new Date(postInstantIso(p.updatedAt ?? p.publishedAt)).getTime()))
    for (const e of entries) {
      if (/\/blog(\/[^/]+)?$/.test(e.url)) {
        expect(e.lastModified, e.url).toBeInstanceOf(Date)
        expect((e.lastModified as Date).getTime(), e.url).toBeLessThan(before)
      } else {
        expect(e.lastModified, e.url).toBeUndefined()
      }
    }
    expect((entries.find((e) => e.url === `${SITE_ORIGIN}/blog`)?.lastModified as Date).getTime()).toBe(newest)
  })

  test('each page once, every one on this site\'s own address, only the pages meant for search results', () => {
    const urls = sitemap().map((e) => e.url)
    expect(new Set(urls).size).toBe(urls.length)
    expect(urls.filter((u) => /\/transfers\/[^/]+$/.test(u))).toHaveLength(DESTINATIONS.filter(isIndexedRidePage).length)
    for (const u of urls) expect(u === SITE_ORIGIN || u.startsWith(`${SITE_ORIGIN}/`), u).toBe(true)
  })

  test('every indexed hotel page is a hotel or the cruise port, and no catch-all', () => {
    const urls = new Set(sitemap().map((e) => e.url))
    const indexed = DESTINATIONS.filter((d) => urls.has(`${SITE_ORIGIN}/transfers/${d.id}`))
    expect(indexed.map((d) => d.id).sort()).toEqual(DESTINATIONS.filter((d) => !d.id.endsWith('-other')).map((d) => d.id).sort())
    expect(indexed).toHaveLength(40)
    for (const id of ['cable-beach-other', 'paradise-island-other']) expect(urls.has(`${SITE_ORIGIN}/transfers/${id}`), id).toBe(false)
    for (const id of ['atlantis-the-royal', 'grand-hyatt-baha-mar', 'nassau-cruise-port']) expect(urls.has(`${SITE_ORIGIN}/transfers/${id}`), id).toBe(true)
  })

  test('a paused tour is left out; every tour on sale is in', () => {
    const urls = new Set(sitemap().map((e) => e.url))
    for (const e of experiences) {
      expect(urls.has(`${SITE_ORIGIN}/experience/${slugify(e.title)}`), e.title).toBe(!isTourPaused(e.id))
    }
  })
})
