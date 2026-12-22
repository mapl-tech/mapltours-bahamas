import { describe, test, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { getRouteRegex } from 'next/dist/shared/lib/router/utils/route-regex'
import { getRouteMatcher } from 'next/dist/shared/lib/router/utils/route-matcher'
import { isNotFoundError } from 'next/dist/client/components/not-found'
import {
  DESTINATIONS,
  INCLUDED_WORDS,
  destinationFromSlug,
  getDestination,
  getTransferPrice,
  resortSlug,
} from '../../lib/airport-transfers'
import { BRAND, SITE_ORIGIN } from '../../lib/region'
import { ORGANIZATION_ID } from '../../lib/structured-data'
import { isIndexedRidePage, ridePageDescription, ridePageTitle, titleName } from '../../lib/ride-pages'
import { areaOf, areaPath, inArea } from '../../lib/transfer-areas'

// The quote calculator is a large client component with its own stores; the
// page's own job is resolving the slug and writing the intro, so stub it.
// The props are kept, so the tests can check the page hands it this hotel's own top and details.
const captured = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }))
vi.mock('@/components/transfers/TransfersView', () => ({
  default: (props: Record<string, unknown>) => {
    captured.props = props
    return null
  },
}))
import { HotelDetails, HotelTop } from '../../components/transfers/HotelIntro'
import { hotelIntroFor } from '../../lib/hotel-intro'

import ResortTransferPage, {
  generateMetadata,
  generateStaticParams,
} from '../../app/transfers/[resort]/page'

/**
 * /transfers/[resort] is where the Google Ads final URLs land. Two things
 * must hold: every real resort slug resolves (in the ads' title case and the
 * canonical lower case), and anything else is a 404, never a 500. A crafted
 * `/transfers/%25E0` used to throw URIError, because Next had already decoded
 * the segment once and the helper decoded it a second time.
 */

const BAD_SEGMENTS = ['%E0', '%', '100%', '%zz', '%E0%A4%A']

/** A node of the page's JSON-LD, read as parsed JSON. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LdNode = Record<string, any>

const matchResort = getRouteMatcher(getRouteRegex('/transfers/[resort]'))

describe('slug resolution', () => {
  test('Next hands the page an already-decoded segment', () => {
    // The premise of the fix: the route matcher decodes, so the page sees
    // "%E0" for the path /transfers/%25E0. Decoding that again is what threw.
    expect(matchResort('/transfers/%25E0')).toEqual({ resort: '%E0' })
    expect(matchResort('/transfers/Grand-Hyatt-Baha-Mar')).toEqual({ resort: 'Grand-Hyatt-Baha-Mar' })
  })

  test('every id is plain [a-z0-9-], so a slug never needs a second decode', () => {
    // destinationFromSlug compares the segment as Next hands it over. That is
    // only safe while no id contains a character a browser would percent-encode.
    for (const d of DESTINATIONS) expect(d.id, d.id).toMatch(/^[a-z0-9-]+$/)
  })

  test.each(BAD_SEGMENTS)('a malformed segment %s resolves to nothing instead of throwing', (seg) => {
    expect(() => destinationFromSlug(seg)).not.toThrow()
    expect(destinationFromSlug(seg)).toBeUndefined()
  })

  test('every pre-rendered param resolves, in both casings', () => {
    const params = generateStaticParams()
    expect(params).toHaveLength(DESTINATIONS.length * 2)
    for (const d of DESTINATIONS) {
      expect(destinationFromSlug(d.id)?.id).toBe(d.id)
      expect(destinationFromSlug(resortSlug(d.id))?.id).toBe(d.id)
    }
    for (const p of params) expect(destinationFromSlug(p.resort)).toBeDefined()
  })

  test('any other casing still resolves (dynamicParams stays on for these)', () => {
    const d = DESTINATIONS[0]
    expect(destinationFromSlug(d.id.toUpperCase())?.id).toBe(d.id)
  })

  test('an unknown resort resolves to nothing', () => {
    expect(destinationFromSlug('not-a-real-resort')).toBeUndefined()
    expect(destinationFromSlug('')).toBeUndefined()
  })
})

describe('the page answers a bad slug with a 404', () => {
  test.each(BAD_SEGMENTS)('metadata for %s is the noindex not-found shape', async (seg) => {
    const meta = await generateMetadata({ params: { resort: seg } })
    expect(meta.title).toBe('Transfer not found')
    expect(meta.robots).toEqual({ index: false, follow: false })
  })

  test.each(BAD_SEGMENTS)('rendering %s throws notFound(), not URIError', (seg) => {
    let thrown: unknown
    try {
      ResortTransferPage({ params: { resort: seg } })
    } catch (err) {
      thrown = err
    }
    expect(thrown).toBeDefined()
    expect(thrown).not.toBeInstanceOf(URIError)
    expect(isNotFoundError(thrown)).toBe(true)
  })
})

describe('intro copy', () => {
  // The words a guest reads: the hotel's top (above the quote card) and its details (just under it), Dec 5 2026.
  const strip = (html: string) => html
    .replace(/<script[\s\S]*?<\/script>/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
  const render = (id: string) => {
    const html = renderToStaticMarkup(ResortTransferPage({ params: { resort: resortSlug(id) } }))
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)?.[1] ?? '{}')
    const intro = hotelIntroFor(getDestination(id)!)
    const top = strip(renderToStaticMarkup(<HotelTop hotel={intro} />))
    const details = strip(renderToStaticMarkup(<HotelDetails hotel={intro} trustItems={<></>} />))
    return { top, details, text: `${top} ${details}`, ld, intro, props: captured.props }
  }

  test('the page hands the quote card this hotel\'s own top and details', () => {
    const { intro, props } = render('atlantis-the-royal')
    expect(props?.initialDestinationId).toBe('atlantis-the-royal')
    expect(props?.hotel).toEqual(intro)
  })

  test('one heading, and the fares read as one sentence', () => {
    for (const d of DESTINATIONS) {
      const { top } = render(d.id)
      expect(top, d.id).toContain(`Nassau Airport (NAS) to ${d.name}`)
      expect(top, d.id).toContain(
        `Private transfer from Lynden Pindling International Airport (NAS): $${getTransferPrice(d.id, 'one_way')} one way or $${getTransferPrice(d.id, 'round_trip')} round trip for 1 or 2 guests.`,
      )
      expect(top.trim().split(/\s+/).length, d.id).toBeLessThan(60)
    }
  })

  test('no page names a sister site\'s country, airport or operator', () => {
    for (const d of DESTINATIONS) expect(render(d.id).text, d.id).not.toMatch(/Jamaica|Dominican|Sangster|\bMBJ\b|\bPOP\b|Montego Bay|Puerto Plata|Jermaine/)
  })

  // A sister site's pages once promised "we confirm it before you pay" (the guest pays at checkout) and "not per
  // person", neither of them true.
  test('every page states the party-size rule the card charges, and makes no confirmation promise', () => {
    for (const d of DESTINATIONS) {
      const { text, details } = render(d.id)
      expect(details, d.id).toContain('The fare is for a private vehicle and 1 or 2 guests. Each extra guest adds $4 to $6 one way, up to 7 of you, and any bridge toll is included.')
      expect(text, d.id).not.toMatch(/confirm it before you pay|not per person|standard zone rate|whole vehicle/i)
      for (const trip of ['one_way', 'round_trip'] as const) {
        const p = (n: number) => getTransferPrice(d.id, trip, n)!
        expect(p(2), `${d.id} ${trip}`).toBe(p(1))
        for (const n of [3, 4, 5, 6, 7]) {
          const step = p(n) - p(n - 1)
          if (trip === 'one_way') { expect(step, `${d.id} ${n}`).toBeGreaterThanOrEqual(4); expect(step, `${d.id} ${n}`).toBeLessThanOrEqual(6) }
          else expect(step, `${d.id} ${trip} ${n}`).toBeGreaterThan(0)
        }
      }
    }
  })

  test('a reopening still ahead is said above the card, and only then', () => {
    for (const d of DESTINATIONS) {
      const { top, intro } = render(d.id)
      if (intro.reopens) expect(top, d.id).toContain(`This resort reopens ${intro.reopens}.`)
      else expect(top, d.id).not.toContain('reopens')
    }
  })

  test('the details say where the hotel is and how far, once', () => {
    expect(render('breezes-bahamas').details).toContain('Breezes Resort & Spa Bahamas is in the Cable Beach and Baha Mar area, about 10 to 20 minutes from the airport.')
    expect(render('atlantis-the-royal').details).toContain('The Royal at Atlantis is on Paradise Island, about 25 to 45 minutes from the airport.')
    expect(render('nassau-cruise-port').details).toContain('is on Bay Street, in Downtown Nassau, about 20 to 30 minutes from the airport.')
    expect(render('paradise-island-other').details).toContain('Your place is on Paradise Island, about 25 to 45 minutes from the airport.')
    for (const d of DESTINATIONS) {
      const { details } = render(d.id)
      expect(details, d.id).not.toMatch(/from NAS from the airport|, About /)
      expect(details.match(/from the airport/g)?.length ?? 0, d.id).toBe(1)
      // The way back to the neighbours, where there are any.
      if (d.id === 'nassau-cruise-port') expect(details).not.toContain('Every hotel we drive to')
      else expect(details, d.id).toContain(`Every hotel we drive to ${inArea(areaOf(d)!)}`)
    }
  })

  test('holds for every destination: no stray space before punctuation, no em dash', () => {
    for (const d of DESTINATIONS) {
      const { text } = render(d.id)
      expect(text, d.id).not.toMatch(/\s[,.:]/)
      expect(text, d.id).not.toContain('—')
    }
  })

  test('structured data: the ride as a TaxiService by the business, its offers per ride for 1 or 2 guests with what each extra guest adds, and where it sits', () => {
    expect(BRAND).toBe('MAPL Tours Bahamas')
    for (const d of DESTINATIONS) {
      const { ld } = render(d.id)
      const url = `${SITE_ORIGIN}/transfers/${d.id}`
      const graph = ld['@graph'] as Array<LdNode>
      const service = graph.find((n) => n['@type'] === 'TaxiService')!
      expect(service['@id'], d.id).toBe(`${url}#service`)
      expect(service.url, d.id).toBe(url)
      // The layout's Organization, by @id (app/layout.tsx), never a second copy of the business.
      expect(service.provider, d.id).toEqual({ '@id': ORGANIZATION_ID })
      const area = areaOf(d)!
      expect(service.areaServed?.url, d.id).toBe(`${SITE_ORIGIN}${areaPath(area)}`)
      const offers = service.offers as Array<LdNode>
      expect(offers.map((o) => o.price), d.id).toEqual([getTransferPrice(d.id, 'one_way'), getTransferPrice(d.id, 'round_trip')])
      for (const o of offers) {
        expect(o.url, d.id).toBe(url)
        expect(o.priceSpecification['@type']).toBe('UnitPriceSpecification')
        expect(o.priceSpecification.price).toBe(o.price)
        // A ride's fare, never "per vehicle" (the sisters' words, CLAUDE.md).
        expect(o.priceSpecification.referenceQuantity).toMatchObject({ value: 1, unitText: 'ride' })
        expect(o.eligibleQuantity).toMatchObject({ minValue: 1, maxValue: 2 })
      }
      // What each guest after two adds to this ride, each trip its own, from the prices checkout charges.
      const step = (trip: 'one_way' | 'round_trip') => {
        const s = Array.from({ length: 5 }, (_, i) => getTransferPrice(d.id, trip, i + 3)! - getTransferPrice(d.id, trip, i + 2)!)
        return Math.min(...s) === Math.max(...s) ? `$${s[0]}` : `$${Math.min(...s)} to $${Math.max(...s)}`
      }
      expect(offers[0].description, d.id).toBe(`For 1 or 2 guests; each extra guest adds ${step('one_way')} one way, up to 7 in all.`)
      expect(offers[1].description, d.id).toBe(`For 1 or 2 guests; each extra guest adds ${step('round_trip')} to the round trip, up to 7 in all.`)
      const crumbs = graph.find((n) => n['@type'] === 'BreadcrumbList')!.itemListElement as Array<LdNode>
      expect(crumbs.map((c) => c.item), d.id).toEqual([SITE_ORIGIN, `${SITE_ORIGIN}/transfers`, `${SITE_ORIGIN}${areaPath(area)}`, url])
    }
  })
})

describe('titles, descriptions and indexing', () => {
  test('in search results: every hotel and the cruise port; each area\'s catch-all noindex,follow', async () => {
    let indexed = 0
    for (const d of DESTINATIONS) {
      const meta = await generateMetadata({ params: { resort: d.id } })
      const expected = !d.id.endsWith('-other')
      expect(isIndexedRidePage(d), d.id).toBe(expected)
      if (expected) {
        indexed++
        expect(meta.robots, d.id).toBeUndefined()
      } else {
        expect(meta.robots, d.id).toMatchObject({ index: false, follow: true })
      }
      expect(meta.alternates?.canonical, d.id).toBe(`${SITE_ORIGIN}/transfers/${d.id}`)
    }
    expect(indexed).toBe(40)
  })

  test('a title is the airport, the place and the one-way fare, 60 characters at most before the brand', async () => {
    const seen = new Set<string>()
    for (const d of DESTINATIONS) {
      const meta = await generateMetadata({ params: { resort: d.id } })
      const title = meta.title as string
      expect(title.length, title).toBeLessThanOrEqual(60)
      expect(title, d.id).toContain(`$${getTransferPrice(d.id, 'one_way')}`)
      expect(title, d.id).toMatch(/Nassau Airport|Airport Transfer|from NAS/)
      expect(title, d.id).toContain(d.id.endsWith('-other') ? 'Any Hotel or Villa ' : titleName(d.name))
      expect(seen.has(title), title).toBe(false)
      seen.add(title)
      expect(meta.openGraph?.title, d.id).toBe(title)
      expect((meta.twitter as { title?: string })?.title, d.id).toBe(title)
    }
    const t = (id: string) => ridePageTitle(getDestination(id)!)
    // Whom the fare covers, where it fits in 60 characters ("$27 for Two"): a bare price reads as one per person.
    expect(t('grand-hyatt-baha-mar')).toBe('Nassau Airport to Grand Hyatt Baha Mar: Private, $27 for Two')
    expect(t('sls-baha-mar')).toBe('Nassau Airport to SLS Baha Mar: Private, $27 for Two')
    // A bracketed note, or a second place after a slash, is left for the page itself.
    expect(t('nassau-cruise-port')).toBe('Nassau Airport to Nassau Cruise Port: Private, $47 for Two')
    expect(t('courtyard-nassau-downtown')).toBe('Nassau Airport to Courtyard by Marriott Nassau Downtown: $44')
    expect(t('paradise-island-other')).toMatch(/^Any Hotel or Villa on Paradise Island/)
    expect(t('cable-beach-other')).toMatch(/^Any Hotel or Villa in Cable Beach/)
  })

  test('a description names the airport, the place and both fares, 160 characters at most, no jargon', async () => {
    for (const d of DESTINATIONS) {
      const meta = await generateMetadata({ params: { resort: d.id } })
      const text = meta.description as string
      expect(text.length, text).toBeLessThanOrEqual(160)
      expect(text, d.id).toContain('(NAS)')
      expect(text, d.id).toContain(`$${getTransferPrice(d.id, 'one_way')} one way, $${getTransferPrice(d.id, 'round_trip')} round trip for ${INCLUDED_WORDS}.`)
      expect(text, d.id).not.toMatch(/Flat fare locked|meet-and-greet|per vehicle|[–—]/)
      expect(meta.openGraph?.description, d.id).toBe(text)
      expect((meta.twitter as { description?: string })?.description, d.id).toBe(text)
      expect((meta.openGraph as { siteName?: string })?.siteName, d.id).toBe(BRAND)
      expect((meta.openGraph as { locale?: string })?.locale, d.id).toBe('en_US')
    }
    expect(ridePageDescription(getDestination('grand-hyatt-baha-mar')!)).toBe(
      'Private ride from Nassau airport (NAS) to Grand Hyatt Baha Mar, Cable Beach (10 to 20 min): $27 one way, $53 round trip for 1 or 2 guests.',
    )
    // Compass Point is on Love Beach, not in Lyford Cay: the west end is named in full.
    expect(ridePageDescription(getDestination('compass-point-beach-resort')!)).toContain('Compass Point Beach Resort, Lyford Cay & Love Beach (5 to 25 min)')
    expect(ridePageDescription(getDestination('paradise-island-other')!)).toContain('to any hotel or villa on Paradise Island')
  })
})
