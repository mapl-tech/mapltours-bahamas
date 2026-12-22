import { describe, test, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'

// The reel is a large client component with its own stores; the page's job here is the facts it hands it (the
// server-rendered "About this tour"), its metadata and its structured data. React 18.3's react-dom has no preload
// (Next's own build of React does), so it is a no-op here.
const captured = vi.hoisted(() => ({ props: null as null | Record<string, unknown> }))
vi.mock('@/components/ExperienceDetail', () => ({
  default: (props: Record<string, unknown>) => {
    captured.props = props
    return null
  },
}))
vi.mock('react-dom', async (orig) => ({ ...(await orig<typeof import('react-dom')>()), preload: () => {} }))

/**
 * A made-up tour, paused: no tour of ours is, and what a paused one's page says has to hold the day one is. Its card is
 * the sightseeing tour's under another name, and its line is added to the lists lib/tour-pause ships, as a real one's
 * would be.
 */
vi.mock('@/lib/catalogue', async (orig) => {
  const { CATALOG } = await orig<typeof import('@/lib/catalogue')>()
  return { CATALOG: [...CATALOG, { ...CATALOG[0], id: 951, title: 'Glass Boat Morning (test)', seoTitle: undefined, seoLead: undefined }] }
})
vi.mock('@/lib/tour-pause', async (orig) => {
  const real = await orig<typeof import('@/lib/tour-pause')>()
  ;(real.PAUSED_TOURS as Record<number, string>)[951] = 'Paused by tests/unit/tour-about.spec.tsx for its own checks.'
  ;(real.PAUSE_NOTICE as Record<number, { reason: string; instead: number }>)[951] = { reason: 'The boat is out of the water for repairs until spring.', instead: 202 }
  return { ...real }
})

import ExperienceRoute, { generateMetadata } from '../../app/experience/[slug]/page'
import TourAboutSection from '../../components/TourAboutSection'
import TourFacts from '../../components/TourFacts'
import { experiences, singleExperiences, slugify, zonePrices, type Experience } from '../../lib/experiences'
import { CANCELLATION_SUMMARY } from '../../lib/refund-pricing'
import { pauseNotice, isTourPaused } from '../../lib/tour-pause'
import { BLOG_POSTS } from '../../lib/blog'
import { BRAND, SITE_ORIGIN } from '../../lib/region'
import { ORGANIZATION_ID } from '../../lib/structured-data'
import { cheapestFare, INCLUDED_WORDS } from '../../lib/airport-transfers'
import { AIRPORTS } from '../../lib/airports'
import { parseDurationHours } from '../../lib/day-hours'
import {
  TOUR_GUIDE_BY_TAG, SHORE_GUIDE,
  hoursWords, tourFaqs, tourGuideSlug, tourMetaDescription, tourPageTitle, tourPath, tourPriceFacts, relatedTours, extraTourGuestSentence,
} from '../../lib/tour-facts'

/**
 * Every fact of a tour is in its page's own HTML: the long description, what is included, ages and fitness, what to
 * bring, the pickup and five questions. They once lived only in JSON-LD and the RSC payload, so a reader that does not
 * run scripts never saw them. The page renders "About this tour" on the server (components/TourAboutSection, the facts
 * in components/TourFacts, shared with the details dialog).
 */

/** A node of the page's JSON-LD, read as parsed JSON. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type LdNode = Record<string, any>

const decode = (html: string) => html.replace(/&amp;/g, '&').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
const text = (html: string) => decode(html.replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ')
const section = (e: Experience) => renderToStaticMarkup(<TourAboutSection exp={e} rideFrom={33} />)

function page(e: Experience) {
  captured.props = null
  const html = renderToStaticMarkup(ExperienceRoute({ params: { slug: slugify(e.title) } }))
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)?.[1] ?? '{}')
  const props = captured.props as unknown as { about?: React.ReactElement; paused?: unknown; slug?: string }
  return { ld, props, aboutHtml: props.about ? renderToStaticMarkup(props.about) : '' }
}

describe('"About this tour" is in the page\'s own HTML', () => {
  test.each(experiences.map((e) => [e.id, e] as const))('tour %i: the section, its heading and every fact the catalogue holds', (_, e) => {
    const html = section(e)
    const words = text(html)
    expect(html).toContain('id="details"')
    expect(html).toMatch(/<h2[^>]*>About this tour<\/h2>/)
    expect(words).toContain(e.about ?? e.description)
    for (const x of e.included ?? []) expect(words, x).toContain(x)
    for (const x of e.notIncluded ?? []) expect(words, x).toContain(x)
    for (const x of e.bring ?? []) expect(words, x).toContain(x)
    if (e.ages) expect(words).toContain(`Ages ${e.ages}.`)
    if (e.fitness) expect(words).toContain(e.fitness)
    // Pickup: hotels and villas on both islands, the airport and the cruise port, the hours planned around the ship.
    // The ride to the dolphins starts at a hotel or villa only: Dolphin Encounters asks cruise guests to book through
    // their ship, and the page says so.
    expect(words).toContain(e.fromHotel!)
    expect(words).toMatch(/hotels and villas in Nassau, on Cable Beach and on Paradise Island/)
    if (e.id === 204) {
      expect(words).not.toContain('at the Nassau Cruise Port')
      expect(words).toContain('Dolphin Encounters asks cruise guests to book through their ship, so this ride starts at a hotel or villa.')
    } else {
      expect(words).toContain(`${AIRPORTS.NAS.short} (NAS)`)
      expect(words).toContain('at the Nassau Cruise Port')
      expect(words).toContain('Put your ship and its all-aboard time in the note when you book')
    }
    expect(words).toContain(`${CANCELLATION_SUMMARY.lead} ${CANCELLATION_SUMMARY.detail}`)
    // A breadcrumb (Home, Tours, the tour), a way to the rides, other tours and the journal.
    expect(html).toMatch(/<nav aria-label="Breadcrumb"[\s\S]*href="\/"[\s\S]*href="\/explore"[\s\S]*aria-current="page">[^<]*<\/span>/)
    expect(html).toMatch(/<a [^>]*href="\/transfers"[^>]*>Getting here/)
    expect(html).toContain('href="/explore"')
    expect(html).toContain('href="/blog"')
    expect(html).not.toMatch(/[–—]/)
    // The partner is never named, and nor is a sister site or its country: the headings and links round the facts too.
    expect(words).not.toMatch(/\bjermaine\b/i)
    expect(words).not.toMatch(/Puerto Plata|Dominican|Jamaica|Sosúa|Cabarete/)
  })

  test('the price is the price rule\'s own (zonePrices), with "For two or more guests" where the tour takes no fewer', () => {
    // No tour of ours is priced per person or has a smallest party, so one that is and has stands beside them.
    const perHead: Experience = { ...experiences[0], id: 952, title: 'Boat Day (test)', minGuests: 2, pricing: { mode: 'per_person', baseRate: 90, tierMax: 12, extraPerPerson: 90, zoneRates: { nassau: 90 } } }
    expect(tourPriceFacts(perHead)).toMatchObject({ amount: 108, unit: 'per person' })
    for (const e of [...singleExperiences, perHead]) {
      const words = text(section(e))
      const p = e.pricing
      const party = p.mode === 'group' && !p.perPersonAddon ? p.tierMax : 1
      const prices = zonePrices(p, party).map((z) => z.price)
      expect(words, e.title).toContain(`$${Math.min(...prices)} ${tourPriceFacts(e).unit}`)
      // Anywhere for a tour that starts at the airport and the cruise port too; the ride to the dolphins at a hotel or villa.
      expect(words, e.title).toContain(e.id === 204 ? 'with pickup at any hotel or villa in Nassau & Paradise Island.' : 'with pickup anywhere in Nassau & Paradise Island.')
      // What each guest past the party adds is a figure, the helper's own sentence, never "a little".
      expect(words, e.title).not.toContain('adds a little')
      if (extraTourGuestSentence(e)) expect(words, e.title).toContain(extraTourGuestSentence(e)!)
      expect(words.includes('For two or more guests.'), e.title).toBe((e.minGuests ?? 1) === 2)
    }
    expect(singleExperiences.map((e) => tourPriceFacts(e).short)).toEqual(['$180 for up to 5 people', '$299 for up to 7 people', '$240 for up to 7 people', '$120 for up to 7 people'])
  })

  test('the ways on are tours on sale, never the tour itself, and its guide is a post in the journal', () => {
    for (const e of experiences) {
      const html = section(e)
      const tours = Array.from(html.matchAll(/href="\/experience\/([^"]+)"/g), (m) => m[1])
      for (const slug of tours) {
        const t = experiences.find((x) => slugify(x.title) === slug)!
        expect(t, slug).toBeDefined()
        if (!isTourPaused(e.id)) expect(slug).not.toBe(slugify(e.title))
        expect(isTourPaused(t.id) && t.id !== e.id, slug).toBe(false)
      }
      expect(relatedTours(e).length).toBeGreaterThan(0)
      const guide = BLOG_POSTS.find((p) => p.slug === tourGuideSlug(e))
      expect(guide, e.title).toBeDefined()
      expect(html, e.title).toContain(`href="/blog/${guide!.slug}"`)
    }
    for (const slug of [...TOUR_GUIDE_BY_TAG.map((g) => g.slug), SHORE_GUIDE]) {
      expect(BLOG_POSTS.some((p) => p.slug === slug), slug).toBe(true)
    }
    // The flamingos before the sights on the longer tour, which carries both tags; a kind with no guide of its own gets
    // the day from a cruise ship.
    expect(tourGuideSlug(experiences.find((e) => e.id === 201)!)).toBe('things-to-see-in-nassau')
    expect(tourGuideSlug(experiences.find((e) => e.id === 202)!)).toBe('nassau-fish-fry-and-flamingos')
    expect(tourGuideSlug(experiences.find((e) => e.id === 203)!)).toBe('getting-around-nassau')
    expect(tourGuideSlug({ tags: ['Boat'] })).toBe(SHORE_GUIDE)
  })

  test('the page hands the reel that section for the tour\'s own card, with the lowest ride fare from the card', () => {
    for (const e of experiences) {
      const { props, aboutHtml } = page(e)
      expect(props.slug).toBe(slugify(e.title))
      expect(aboutHtml).toBe(renderToStaticMarkup(<TourAboutSection exp={e} rideFrom={cheapestFare('one_way')} />))
      // A fare covers one or two guests and each extra one adds to it, so it is never "per vehicle".
      expect(text(aboutHtml)).toContain(`Getting here: private airport transfers from $${cheapestFare('one_way')} for ${INCLUDED_WORDS}`)
      expect(text(aboutHtml)).not.toMatch(/per vehicle|whole vehicle|flat price/i)
    }
  })

  test('the details dialog shows the same facts and questions (components/TourFacts in both)', () => {
    const dialog = readFileSync('components/TourDetailsSheet.tsx', 'utf8')
    expect(dialog).toMatch(/<TourFacts exp=\{exp\} t=\{t\} formatPrice=\{formatPrice\} \/>/)
    for (const e of singleExperiences) {
      const inDialog = text(renderToStaticMarkup(<TourFacts exp={e} />))
      for (const f of tourFaqs(e)) {
        expect(inDialog).toContain(f.q)
        expect(inDialog).toContain(f.a)
      }
    }
  })

  test('the server renders only the requested tour\'s card; the rest join at hydration', () => {
    const reel = readFileSync('components/ExperienceDetail.tsx', 'utf8')
    expect(reel).toContain('(hydrated ? entries : entries.slice(0, Math.max(0, startIdx) + 1)).map(')
    // Every card's title is a link to its own page.
    expect(reel).toMatch(/<Link\s+href=\{`\/experience\/\$\{slug\}`\}\s+prefetch=\{false\}\s+className=\{aboutStyles\.titleLink\}/)
  })
})

describe('five questions, from the catalogue alone, in the page and its FAQPage in the same words', () => {
  test.each(singleExperiences.map((e) => [e.id, e] as const))('tour %i', (_, e) => {
    const faqs = tourFaqs(e)
    expect(faqs).toHaveLength(5)
    const qs = faqs.map((f) => f.q)
    expect(qs[0]).toMatch(/ private\?$/)
    expect(qs[1]).toMatch(/from hotel to hotel\?$/)
    expect(faqs[1].a).toContain(hoursWords(e).replace(/^./, (c) => c.toUpperCase()))
    if (e.ages) expect(faqs.find((f) => /minimum age/.test(f.q))?.a).toBe(`Ages ${e.ages}.${e.fitness ? ` ${e.fitness}` : ''}`)
    else expect(qs.some((q) => /minimum age/.test(q))).toBe(false)
    // The ride to the dolphins says no, and why: it cannot pick up at the port.
    expect(faqs.find((f) => /from the Nassau Cruise Port\?$/.test(f.q))?.a).toBe(e.id === 204
      ? 'No. Dolphin Encounters asks cruise guests to book through their ship, so this ride starts at a hotel or villa.'
      : 'Yes. Put your ship and its all-aboard time in the note when you book, and your driver plans the time around it.')
    expect(faqs[1].a).toBe(e.id === 204 ? 'About 6 hours, from pickup at your hotel to drop-off.' : `${hoursWords(e).replace(/^./, (c) => c.toUpperCase())}, from pickup at your hotel or the cruise port to drop-off.`)
    if (e.bring?.length) expect(qs.some((q) => /bring/.test(q))).toBe(true)
    for (const f of faqs) expect(`${f.q} ${f.a}`).not.toMatch(/[–—]|\bjermaine\b|\bguide\b/i)

    const { ld } = page(e)
    const faqLd = (ld['@graph'] as Array<LdNode>).find((n) => n['@type'] === 'FAQPage')!
    expect(faqLd['@id']).toBe(`${SITE_ORIGIN}${tourPath(e)}#faq`)
    expect(faqLd.mainEntity.map((q: LdNode) => [q.name, q.acceptedAnswer.text])).toEqual(faqs.map((f) => [f.q, f.a]))
    const words = text(section(e))
    for (const f of faqs) {
      expect(words).toContain(f.q)
      expect(words).toContain(f.a)
    }
  })
})

describe('titles, descriptions and structured data', () => {
  test.each(experiences.map((e) => [e.id, e] as const))('tour %i', async (_, e) => {
    const meta = await generateMetadata({ params: { slug: slugify(e.title) } })
    const url = `${SITE_ORIGIN}${tourPath(e)}`
    const paused = pauseNotice(e.id)
    expect(meta.title).toBe(tourPageTitle(e))
    expect((meta.title as string).length).toBeLessThanOrEqual(60)
    expect(meta.description).toBe(tourMetaDescription(e, experiences))
    expect((meta.description as string).length).toBeLessThanOrEqual(160)
    expect(meta.alternates?.canonical).toBe(url)
    expect(meta.openGraph).toMatchObject({ url, title: meta.title, description: meta.description, siteName: BRAND, locale: 'en_US' })
    expect(meta.twitter).toMatchObject({ card: 'summary_large_image', title: meta.title, description: meta.description })

    const { ld } = page(e)
    const graph = ld['@graph'] as Array<LdNode>
    const trip = graph.find((n) => n['@type'] === 'TouristTrip')!
    expect(trip['@id']).toBe(`${url}#tour`)
    expect(trip.url).toBe(url)
    expect(trip.provider).toEqual({ '@id': ORGANIZATION_ID })
    // No `brand`: schema.org gives it to a Product or a Service, never a TouristTrip; the provider is the business.
    expect(trip).not.toHaveProperty('brand')
    expect(JSON.stringify(ld)).not.toMatch(/aggregateRating|"review"/)
    const crumbs = graph.find((n) => n['@type'] === 'BreadcrumbList')!.itemListElement.map((c: LdNode) => [c.name, c.item])
    expect(crumbs).toEqual([['Home', SITE_ORIGIN], ['Tours', `${SITE_ORIGIN}/explore`], [e.title, url]])

    if (paused) {
      const instead = experiences.find((x) => x.id === paused.instead)!
      const sentence = `Not on sale: ${paused.reason} See ${instead.title} instead.`
      expect(meta.robots).toMatchObject({ index: false, follow: true })
      expect(meta.description).toBe(sentence)
      expect(meta.openGraph?.description).toBe(sentence)
      expect(trip.offers).toBeUndefined()
      expect(trip.description.startsWith(sentence)).toBe(true)
      expect(graph.some((n) => n['@type'] === 'FAQPage')).toBe(false)
      const html = section(e)
      expect(text(html)).toContain(`Not on sale: ${paused.reason}`)
      expect(html).toContain(`href="${tourPath(instead)}"`)
      const guide = `/blog/${tourGuideSlug(e)}`
      expect(html).toContain(`href="${guide}"`)
      const { props } = page(e)
      expect(props.paused).toMatchObject({ reason: paused.reason, instead: { href: tourPath(instead) }, guide: { href: guide } })
    } else {
      expect(meta.robots).toBeUndefined()
      // Its lead, then private, how long, the pickup and the price, in the longest wording a results page shows whole.
      const [, facts] = (meta.description as string).split(`${e.seoLead} `)
      // The pickup the tour really has: the ride to the dolphins starts at a hotel or villa, never the cruise port.
      const pickup = e.id === 204 ? 'hotel or villa pickup' : 'hotel or cruise port pickup'
      expect([
        `Private for your group, ${hoursWords(e)} with ${pickup}. ${tourPriceFacts(e).short}.`,
        `Private, ${hoursWords(e)}, with ${pickup}. ${tourPriceFacts(e).short}.`,
      ]).toContain(facts)
      if (e.id === 204) expect(`${meta.description} ${JSON.stringify(trip.offers)}`).not.toMatch(/cruise port/i)
      const offer = trip.offers
      expect(offer['@type']).toBe('Offer')
      expect(offer.url).toBe(url)
      expect(offer.price).toBe(tourPriceFacts(e).amount)
      expect(offer.availability).toBe('https://schema.org/InStock')
      const group = e.pricing.mode === 'group' && !e.pricing.perPersonAddon
      expect(offer.priceSpecification['@type']).toBe('UnitPriceSpecification')
      expect(offer.priceSpecification.referenceQuantity).toMatchObject({ value: 1, unitText: group ? 'group' : 'person' })
      expect(offer.eligibleQuantity.minValue).toBe(e.minGuests ?? 1)
      if (group) expect(offer.eligibleQuantity.maxValue).toBe(e.pricing.tierMax)
      const { props } = page(e)
      expect(props.paused).toBeNull()
    }
  })

  test('a description says as much as its 160 characters hold, and never runs past them', () => {
    const e = singleExperiences[0]
    const with_ = (seoLead: string) => tourMetaDescription({ ...e, seoLead }, experiences)
    const price = `${tourPriceFacts(e).short}.`
    expect(with_('Short.')).toBe(`Short. Private for your group, ${hoursWords(e)} with hotel or cruise port pickup. ${price}`)
    for (let n = 10; n <= 95; n++) {
      const said = with_(`${'a'.repeat(n - 1)}.`)
      expect(said.length, `a lead of ${n}`).toBeLessThanOrEqual(160)
      expect(said).toContain('Private')
      expect(said.endsWith(price), `a lead of ${n}`).toBe(true)
    }
  })

  test('every tour on sale has a search title of its own, true to its facts, with no dash and no operator', () => {
    for (const e of singleExperiences) {
      expect(e.seoTitle, e.title).toBeTruthy()
      expect(e.seoTitle!.length, e.seoTitle).toBeLessThanOrEqual(60)
      expect(e.seoTitle).not.toMatch(/[–—]|\bjermaine\b/i)
      expect(e.seoLead).toBeTruthy()
    }
    const by = (id: number) => experiences.find((e) => e.id === id)!
    // "Private Nassau Sightseeing Tour, Hotel or Cruise Pickup": a car of their own, and both pickups in its facts.
    expect(by(201).included).toEqual(expect.arrayContaining(['Hotel or cruise port pickup', 'Private car or van']))
    // "Nassau Tour with Marching Flamingos and Fish Fry Lunch": both are on it.
    expect(by(202).about).toMatch(/Ardastra Gardens[\s\S]*flamingos[\s\S]*Lunch is at the Fish Fry/)
    // "Private Driver in Nassau for Half a Day, One Flat Price": four hours, one price for the car whatever the party.
    expect(by(203).duration).toBe('4 hrs')
    expect(by(203).pricing).toMatchObject({ mode: 'group', tierMax: 7 })
  })

  test('the hours a tour\'s words give are its own: the length on its card, hotel to hotel', () => {
    const NUMBER: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 }
    for (const e of singleExperiences) {
      const words = [e.description, e.about, e.seoLead, ...(e.highlights ?? []), ...(e.included ?? []), ...(e.additionalInfo ?? [])].join(' ')
      // "two hours", "four to five hours": the most of a range.
      const said = Array.from(words.matchAll(/\b(one|two|three|four|five|six|seven|eight)(?:[- ]hours?|\s+hours?)\b/gi), (m) => NUMBER[m[1].toLowerCase()])
      expect(said.length, e.title).toBeGreaterThan(0)
      for (const n of said) expect(n, e.title).toBe(parseDurationHours(e.duration))
    }
  })
})
