import { describe, test, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { RESTAURANTS, LUNCH_TOUR_IDS, directionsHref } from '../../lib/restaurants'
import { EATS } from '../../lib/eats'
import { experiences } from '../../lib/experiences'
import media from '../../lib/partner-media.json'

/**
 * "A Taste of Nassau" on the home page (lib/restaurants, components/TasteOfNassau): restaurants we recommend, as the
 * Jamaica site's "A Taste of Jamaica", chosen by the owner over free food stops (Dec 20 2026). Nothing is booked, no
 * price or rating is shown, and no tour promises a stop at one.
 */

type Record_ = { file: string; licence: string; shows?: string; use?: string; credit?: { author: string; licence: string; source: string } }
const RECORDS = (media as unknown as { files: Record_[] }).files
const record = (file: string) => RECORDS.find((r) => r.file === file)
const TODAY = '2026-12-21'

describe('the restaurants', () => {
  test('a row worth scrolling: six to ten, each named once', () => {
    expect(RESTAURANTS.length).toBeGreaterThanOrEqual(6)
    expect(RESTAURANTS.length).toBeLessThanOrEqual(10)
    expect(new Set(RESTAURANTS.map((r) => r.name)).size).toBe(RESTAURANTS.length)
  })

  test('every card says where, what and why, and was checked against its own page', () => {
    for (const r of RESTAURANTS) {
      for (const k of ['name', 'area', 'knownFor', 'description', 'imageAlt', 'mapsQuery'] as const) expect(r[k].trim(), `${r.name} ${k}`).not.toBe('')
      expect(r.source, r.name).toMatch(/^https:\/\//)
      expect(r.checked, r.name).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(r.checked <= TODAY, r.name).toBe(true)
      expect(directionsHref(r)).toBe(`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r.mapsQuery)}`)
      // The query names the island, so Maps never finds a namesake in Florida.
      expect(r.mapsQuery, r.name).toMatch(/Nassau|Paradise Island|Bahamas/)
    }
  })

  test('no price, rating, booking or stop is promised, and the words keep the house style', () => {
    for (const r of RESTAURANTS) {
      const words = [r.name, r.area, r.knownFor, r.description, r.imageAlt].join(' ')
      expect(words, r.name).not.toMatch(/\$\s?\d|\bstars?\b|\brated\b|\bbook\b|\breserv|\bfree stop|\bstop on (your|the) tour/i)
      expect(words, r.name).not.toMatch(/[\u2013\u2014]/)
      // American spelling.
      expect(words, r.name).not.toMatch(/\b(flavour|colour|favourite|harbour|centre|grilled? fillet)\w*/i)
      // The partner is never named.
      expect(words, r.name).not.toMatch(/jermaine/i)
    }
  })

  test('each photo is its own, recorded, licensed, credited when its licence asks, and never said to be taken where it was not', () => {
    expect(new Set(RESTAURANTS.map((r) => r.image)).size).toBe(RESTAURANTS.length)
    for (const r of RESTAURANTS) {
      expect(r.image, r.name).toMatch(/^\/media\/partners\/.+\.webp$/)
      const rec = record(r.image)
      expect(rec, `${r.image} is recorded in lib/partner-media.json`).toBeDefined()
      expect(['granted', 'pending'], r.image).toContain(rec!.licence)
      expect(rec!.use, r.image).toContain('A Taste of Nassau')
      if (rec!.credit) expect(rec!.credit.licence, r.image).not.toMatch(/SA|NC|ND/)
      // A photo of a dish somewhere else is described as the dish, never as this restaurant's.
      const takenHere = (rec!.shows ?? '').includes(r.name)
      if (!takenHere) expect(r.imageAlt, r.name).not.toContain(r.name)
    }
  })

  test('the day planner\'s free food stops stay off: the recommendations are a list of their own', () => {
    expect(EATS).toEqual([])
    const names = new Set(EATS.map((e) => e.name))
    for (const r of RESTAURANTS) expect(names.has(r.name)).toBe(false)
  })
})

describe('the section', () => {
  const src = readFileSync('components/TasteOfNassau.tsx', 'utf8')
  const feed = readFileSync('components/FeedView.tsx', 'utf8')

  test('draws cards with directions, and nothing to add, book or pay', () => {
    expect(src).toContain('directionsHref(r)')
    expect(src).toContain('target="_blank" rel="noopener noreferrer"')
    expect(src).not.toMatch(/addStop|Free stop|Add to itinerary|formatUsd|formatPrice|useCartStore/)
  })

  test('stands on the dark ground above Private tours, which stands on the light: the two traded places and grounds', () => {
    // The owner, Dec 21 2026: "place A Taste of Nassau before experiences on the home page and switch the background
    // images". Popular destinations (light), A Taste of Nassau (dark), Private tours (light), the culture band (dark).
    const css = readFileSync('app/globals.css', 'utf8')
    const at = feed.indexOf('<TasteOfNassau />')
    const tours = feed.indexOf("{t('Private tours')}")
    expect(feed.match(/<TasteOfNassau \/>/g)).toHaveLength(1)
    expect(at).toBeGreaterThan(feed.indexOf('<DestinationRail places={places} />'))
    expect(at).toBeLessThan(tours)
    expect(tours).toBeLessThan(feed.indexOf('src={CULTURE_IMAGE}'))
    expect(css).toMatch(/\.taste\s*\{[^}]*background: var\(--bg-dark\);/)
    // Its keyboard ring is the dark ground's light aqua, as on every dark section.
    expect(css).toMatch(/\.taste :focus-visible \{\s*outline-color: var\(--gold-warm\) !important;/)
    // The tours section's own tag carries no dark ground, and its heading, label and link none of the dark's colours
    // (the cards below print on their photos' own dark plates, so their words stay white).
    const toursTag = feed.lastIndexOf('<section', tours)
    expect(feed.slice(toursTag, feed.indexOf('>', toursTag))).not.toContain('--bg-dark')
    const toursHead = feed.slice(toursTag, feed.indexOf('className="grid-trending', toursTag))
    expect(toursHead).toContain("{t('See all experiences')}")
    expect(toursHead).not.toMatch(/var\(--gold-warm\)|var\(--text-on-dark-2\)|color: 'white'/)
    // The phone rail under it draws its counter and buttons for the light ground too.
    const rail = feed.slice(feed.indexOf('function TourRail('), feed.indexOf('function MobilePosterCard('))
    expect(rail).not.toMatch(/rgba\(255,255,255|var\(--gold-warm\)|var\(--text-on-dark-2\)/)
  })

  test('the tours it names for lunch say so in their own words, and the meal is never in their price', () => {
    for (const id of LUNCH_TOUR_IDS) {
      const e = experiences.find((x) => x.id === id)!
      expect(e, String(id)).toBeDefined()
      expect([e.description, e.about ?? '', ...(e.highlights ?? [])].join(' '), e.title).toMatch(/\blunch\b/i)
      expect((e.notIncluded ?? []).join(' ') + ' ' + (e.additionalInfo ?? []).join(' '), e.title).toMatch(/meal|food|lunch/i)
    }
  })
})
