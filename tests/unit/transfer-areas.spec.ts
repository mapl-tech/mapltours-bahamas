import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DESTINATIONS, INCLUDED_WORDS, MAX_TRANSFER_PASSENGERS, ZONES, getTransferPrice, isHotelRow } from '@/lib/airport-transfers'
import { TRANSFER_FAQS } from '@/lib/airport-transfers-content'
import { AIRPORT_CODES } from '@/lib/airports'
import { hotelIntroFor } from '@/lib/hotel-intro'
import { BRAND, SITE_ORIGIN } from '@/lib/region'
import { areaPageDescription, areaPageTitle } from '@/lib/seo-copy'
import {
  AREA_GENERAL_FAQS,
  HOME_AIRPORT,
  TRANSFER_AREAS,
  areaAirports,
  areaBySlug,
  areaFaqs,
  areaFares,
  areaHeading,
  areaHotels,
  areaInWords,
  areaLinks,
  areaName,
  areaOf,
  areaPath,
  areaUsualFare,
  areaZone,
  driveShort,
  driveWords,
  faqsFor,
  fareWords,
  inArea,
  isOnePlace,
  oneFare,
  partyFares,
} from '@/lib/transfer-areas'
import { GET as llms } from '@/app/llms.txt/route'
import { GET as llmsFull } from '@/app/llms-full.txt/route'
import sitemap from '@/app/sitemap'

/**
 * The area pages (/transfers/to/<area>): every figure on them is the ride card's, every hotel links its own page, and
 * the rides page, the hotel pages, the sitemap and llms.txt link them.
 */
const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
const cardAreas = Array.from(new Set(Object.values(ZONES).filter((z) => z.airport === HOME_AIRPORT).map((z) => z.area)))

describe('the areas are the ride card\'s', () => {
  test('one page per area the card sells, the two resort areas first, nothing more', () => {
    expect(TRANSFER_AREAS.map((a) => a.slug).sort()).toEqual([...cardAreas].sort())
    expect(TRANSFER_AREAS.map((a) => a.slug)).toEqual(['paradise-island', 'cable-beach', 'downtown', 'cruise-port', 'lyford-cay', 'south-ocean', 'montagu'])
  })

  test('each area is sold from the one airport, and each row it lists is a page of its own', () => {
    expect([...AIRPORT_CODES]).toEqual(['NAS'])
    expect(HOME_AIRPORT).toBe('NAS')
    for (const a of TRANSFER_AREAS) {
      expect(areaZone(a, 'NAS'), a.slug).not.toBeNull()
      for (const h of areaHotels(a)) {
        expect(h.key, h.id).toBe(h.id)
        expect(DESTINATIONS.some((d) => d.id === h.id), h.id).toBe(true)
      }
    }
    // Every row of the card is in exactly one area.
    expect(TRANSFER_AREAS.flatMap((a) => areaHotels(a).map((h) => h.id)).sort()).toEqual(DESTINATIONS.map((d) => d.id).sort())
  })

  test('names, headings, paths and slugs are read, not typed', () => {
    for (const a of TRANSFER_AREAS) {
      expect(areaName(a)).toBe(ZONES[`NAS:${a.slug}`].label)
      expect(areaHeading(a)).toBe(`Nassau airport to ${areaName(a)}`)
      expect(areaPath(a)).toBe(`/transfers/to/${a.slug}`)
      expect(areaBySlug(a.slug)).toBe(a)
      expect(areaBySlug(a.slug.toUpperCase())).toBeUndefined()
      expect(a.title).toBe(`Nassau Airport to ${areaName(a)} Transfers`)
    }
  })

  test('the search title is the route and the fare, the description the drive and both fares, each short enough to show', () => {
    for (const a of TRANSFER_AREAS) {
      const title = areaPageTitle(a), description = areaPageDescription(a)
      const f = areaFares(a)
      expect(title, a.slug).toMatch(/^Nassau Airport to .+ Transfer, \$\d+ for Two$/)
      expect(title, a.slug).toContain(fareWords(f.oneWay))
      expect(title.length, title).toBeLessThanOrEqual(60)
      expect(`${title} | ${BRAND}`.length, title).toBeLessThanOrEqual(82)
      expect(description.length, description).toBeLessThanOrEqual(160)
      expect(description, a.slug).toContain(`${fareWords(f.oneWay)} one way or ${fareWords(f.roundTrip)} round trip for one or two guests`)
      expect(description, a.slug).not.toMatch(/[–—]/)
    }
  })

  test('where an area is, with the right small word', () => {
    expect(Object.fromEntries(TRANSFER_AREAS.map((a) => [a.slug, inArea(a)]))).toEqual({
      'paradise-island': 'on Paradise Island',
      'cable-beach': 'in the Cable Beach and Baha Mar area',
      downtown: 'in Downtown Nassau',
      'cruise-port': 'on Bay Street, in Downtown Nassau',
      'lyford-cay': 'in the Lyford Cay and Love Beach area',
      'south-ocean': 'in the South Ocean and Albany area',
      montagu: 'in the Montagu and Eastern Road area',
    })
    expect(areaInWords({ slug: 'cruise-port' })).toBe('the Nassau Cruise Port')
    expect(areaInWords({ slug: 'cable-beach' })).toBe('Cable Beach and Baha Mar')
  })

  test('every fare is getTransferPrice\'s, and the hotels come A to Z with the "other" row last', () => {
    for (const a of TRANSFER_AREAS) {
      const hs = areaHotels(a)
      // The cruise port is one place: no list, and no "other" row.
      expect(isOnePlace(a), a.slug).toBe(a.slug === 'cruise-port')
      expect(hs.filter((h) => h.other), a.slug).toHaveLength(isOnePlace(a) ? 0 : 1)
      if (!isOnePlace(a)) expect(hs.at(-1)!.other, a.slug).toBe(true)
      const named = hs.filter((h) => !h.other).map((h) => h.name)
      expect(named).toEqual([...named].sort((x, y) => x.localeCompare(y, 'en')))
      for (const h of hs) {
        expect(h.oneWayUsd).toBe(getTransferPrice(h.id, 'one_way'))
        expect(h.roundTripUsd).toBe(getTransferPrice(h.id, 'round_trip'))
      }
      const f = areaFares(a)
      expect(f.oneWay.min).toBe(Math.min(...hs.map((h) => h.oneWayUsd)))
      // One fare covers every hotel here, so the page may say so.
      expect(oneFare(a), a.slug).toBe(true)
      expect(areaUsualFare(a)).toMatchObject({ oneWayUsd: f.oneWay.min, roundTripUsd: f.roundTrip.min, every: true, of: named.length })
    }
  })

  test('the price for each party size is the checkout\'s, from two guests up to seven', () => {
    for (const d of DESTINATIONS) {
      const rows = partyFares(d.id)
      expect(rows.map((r) => r.guests)).toEqual([INCLUDED_WORDS, '3 guests', '4 guests', '5 guests', '6 guests', '7 guests'])
      rows.forEach((r, i) => {
        expect(r.oneWay, `${d.id} ${r.guests}`).toBe(getTransferPrice(d.id, 'one_way', i + 2))
        expect(r.roundTrip, `${d.id} ${r.guests}`).toBe(getTransferPrice(d.id, 'round_trip', i + 2))
      })
      expect(rows).toHaveLength(MAX_TRANSFER_PASSENGERS - 1)
    }
  })

  test('the drive reads every duration the card uses, in both forms', () => {
    for (const z of Object.values(ZONES)) {
      expect(driveShort(z)).not.toMatch(/from [A-Z]{3}/)
      expect(driveWords(z)).toMatch(/^about \d+½?( to \d+½?)? (minutes|hours)$/)
    }
    expect(driveWords(ZONES['NAS:paradise-island'])).toBe('about 25 to 45 minutes')
  })

  test('the one airport that sells it, with its fares and drive', () => {
    for (const a of TRANSFER_AREAS) {
      const xs = areaAirports(a)
      expect(xs.map((x) => x.code)).toEqual(['NAS'])
      expect(xs[0]).toMatchObject({ city: 'Nassau', name: 'Lynden Pindling International Airport', drive: driveShort(areaZone(a, 'NAS')!) })
    }
  })

  test('the answers are the area\'s own, from the card, then the rides\' general ones', () => {
    for (const a of TRANSFER_AREAS) {
      const own = areaFaqs(a)
      const f = areaFares(a)
      expect(own).toHaveLength(2)
      expect(own[0].q).toBe(`How much is a private transfer from Nassau airport to ${areaInWords(a)}?`)
      expect(own[0].a).toContain(`${fareWords(f.oneWay)} one way or ${fareWords(f.roundTrip)} round trip for ${INCLUDED_WORDS}`)
      // Each trip's own figure: a bare "$4 to $6" after a round-trip price was read as the round trip's (Dec 20 2026).
      expect(own[0].a).toContain('Each extra guest adds $4 to $6 one way or $9 to $11 to a round trip, up to 7 in all.')
      expect(own[1].a).toContain(driveWords(areaZone(a, HOME_AIRPORT)!))
      expect(faqsFor(a).slice(own.length).map((x) => x.q)).toEqual(AREA_GENERAL_FAQS)
      // The bridge toll is said where there is a bridge to cross, and nowhere else.
      expect(/toll/.test(own[0].a), a.slug).toBe(a.slug === 'paradise-island')
      for (const x of own) expect(`${x.q} ${x.a}`, a.slug).not.toMatch(/[–—]|undefined|NaN|\$0\b/)
    }
    for (const q of AREA_GENERAL_FAQS) expect(TRANSFER_FAQS.some((f) => f.q === q), q).toBe(true)
  })
})

describe('the area pages are linked from everywhere a traveller or a crawler looks', () => {
  test('every hotel page links its own area; the cruise port, an area of one, links none', () => {
    for (const d of DESTINATIONS) {
      const a = areaOf(d)
      expect(a, d.id).not.toBeNull()
      expect(hotelIntroFor(d).area, d.id).toEqual(d.id === 'nassau-cruise-port' ? null : { where: inArea(a!), href: areaPath(a!) })
    }
  })

  test('the rides page lists every area with its lowest fare', () => {
    expect(areaLinks().map((l) => l.href)).toEqual(TRANSFER_AREAS.map(areaPath))
    for (const l of areaLinks()) expect(l.fromUsd).toBeGreaterThan(0)
    expect(src('app/transfers/page.tsx')).toContain('areas={areaLinks()}')
    expect(src('components/transfers/HotelDirectory.tsx')).toContain('By area')
  })

  test('the sitemap lists every area page', () => {
    const urls = sitemap().map((u) => u.url)
    for (const a of TRANSFER_AREAS) expect(urls).toContain(`${SITE_ORIGIN}${areaPath(a)}`)
  })

  test('llms.txt has an area section; llms-full.txt links every place on the card to its own page', async () => {
    const body = await llms().text()
    const full = await llmsFull().text()
    expect(body).toContain('## The seven areas')
    for (const a of TRANSFER_AREAS) {
      expect(body).toContain(`- [${areaName(a)}](${SITE_ORIGIN}${areaPath(a)}): `)
      expect(full).toContain(`### [${areaName(a)}](${SITE_ORIGIN}${areaPath(a)})`)
    }
    for (const d of DESTINATIONS) {
      expect(full, d.id).toContain(`](${SITE_ORIGIN}/transfers/${d.id})`)
      if (isHotelRow(d)) expect(full, d.id).toContain(`- [${d.name}](`)
    }
  })

  test('/transfers/to alone goes to /transfers, and an area page books nothing itself', () => {
    expect(src('app/transfers/to/page.tsx')).toContain("permanentRedirect('/transfers')")
    const page = src('app/transfers/to/[area]/page.tsx')
    expect(page).toContain('export const dynamicParams = false')
    expect(page).not.toMatch(/stripe|addQuote|api\/transfers\/checkout/i)
  })
})
