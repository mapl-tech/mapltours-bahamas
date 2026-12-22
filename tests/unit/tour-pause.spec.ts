import { afterEach, describe, test, expect, beforeEach, vi } from 'vitest'
import { PAUSED_TOURS, PAUSE_NOTICE, isTourPaused, pauseNotice } from '@/lib/tour-pause'
import { experiences, singleExperiences, packageExperiences, getExperienceBySlug, getSlug, zonesSold, TOUR_DESTINATIONS } from '@/lib/experiences'
import { priceTourCart, PricingError } from '@/lib/checkout-pricing'
import { useCartStore } from '@/lib/cart'
import { addTourToCart, buildWebMcpTools, type WebMcpActions } from '@/lib/webmcp-tools'
import { bookingLink, parseHandoff } from '@/lib/agent/booking-link'
import { stillBookable } from '@/lib/cart-reminders'
import { DESTINATIONS } from '@/lib/airport-transfers'
import { zoneOfDestination } from '@/lib/tour-zone-of'
import { curateForStay } from '@/lib/tour-upsell'
import { CONTACT_EMAIL, SITE_ORIGIN } from '@/lib/region'
import { GET as llms } from '@/app/llms.txt/route'
import { GET as llmsFull } from '@/app/llms-full.txt/route'

/**
 * Pausing a tour (lib/tour-pause). Nothing is paused today, which the first
 * test pins. So that every gate below stays tested whatever the shipped list
 * holds, this file adds a made-up tour to the catalogue, a Harbour Lights
 * catamaran evening, and pauses it, by adding its two lines to the real lists
 * before anything reads them, exactly as a line in PAUSED_TOURS and one in
 * PAUSE_NOTICE would. Made up, because the journal's guides and the trip tips
 * name the three on sale, and refuse to be built while one of them is paused
 * (the last tests).
 */
const st = vi.hoisted(() => ({
  paused: 951,
  title: 'Harbour Lights by Catamaran (test)',
  notice: { reason: 'The catamaran is in dry dock until spring.', instead: 201 },
  shipped: null as null | { why: Record<string, string>; notice: Record<string, unknown> },
}))
vi.mock('@/lib/catalogue', async (orig) => {
  const { CATALOG } = await orig<typeof import('@/lib/catalogue')>()
  const evening = {
    ...CATALOG[0], id: st.paused, title: st.title, seoTitle: undefined, seoLead: undefined, tags: ['Catamaran'], category: 'Water',
    description: 'A made-up evening sail past the lights of the harbour.', about: 'A made-up evening sail.', highlights: ['The harbour lights from the water'],
  }
  return { CATALOG: [...CATALOG, evening] }
})
vi.mock('@/lib/tour-pause', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/tour-pause')>()
  st.shipped = { why: { ...real.PAUSED_TOURS }, notice: { ...real.PAUSE_NOTICE } }
  ;(real.PAUSED_TOURS as Record<number, string>)[st.paused] = 'Paused by tests/unit/tour-pause.spec.ts for its own checks.'
  ;(real.PAUSE_NOTICE as Record<number, { reason: string; instead: number }>)[st.paused] = st.notice
  return { ...real }
})

describe('what is paused', () => {
  test('nothing, as the site ships: a tour is paused only by a line here', () => {
    expect(st.shipped).toEqual({ why: {}, notice: {} })
  })

  test('this file pauses its made-up evening sail, through the list the site reads', () => {
    expect(isTourPaused(st.paused)).toBe(true)
    expect(experiences.find((e) => e.id === st.paused)?.title).toBe(st.title)
  })

  test('only catalogue ids, and nothing else is paused by accident', () => {
    for (const id of Object.keys(PAUSED_TOURS).map(Number)) expect(experiences.some((e) => e.id === id), `tour ${id}`).toBe(true)
    for (const id of [201, 202, 203]) expect(isTourPaused(id), `tour ${id}`).toBe(false)
    expect(isTourPaused(null)).toBe(false)
    expect(isTourPaused(undefined)).toBe(false)
  })
})

const paused = experiences.filter((e) => isTourPaused(e.id))
/** A tour on sale from the paused one's region: the Nassau Sightseeing Tour. */
const ON_SALE = 201
const forEachPaused = (name: string, fn: (exp: (typeof experiences)[number]) => void | Promise<void>) => {
  for (const exp of paused) test(`${name}: ${exp.title}`, () => fn(exp))
}

describe('a paused tour keeps its page and its card, and leaves every list', () => {
  forEachPaused('still in the catalogue and reachable by its link', (exp) => {
    expect(getExperienceBySlug(getSlug(exp))?.id).toBe(exp.id)
  })
  forEachPaused('in no browse list', (exp) => {
    expect(singleExperiences.some((e) => e.id === exp.id)).toBe(false)
    expect(packageExperiences.some((e) => e.id === exp.id)).toBe(false)
    expect(TOUR_DESTINATIONS.reduce((n, d) => n + d.count, 0)).toBe(experiences.length - paused.length)
  })
  test('every tour on sale is still listed', () => {
    for (const e of experiences.filter((x) => !isTourPaused(x.id))) {
      expect(e.kind === 'single' ? singleExperiences : packageExperiences).toContain(e)
    }
  })
})

describe('nobody can book it', () => {
  beforeEach(() => useCartStore.setState({ items: [], stops: [] }))

  forEachPaused('the cart will not take it, alone or in a day\'s place', (exp) => {
    const s = useCartStore.getState()
    s.addItem(exp)
    expect(useCartStore.getState().items).toHaveLength(0)
    expect(s.swapDayFor(exp)).toBeNull()
    expect(useCartStore.getState().items).toHaveLength(0)
  })

  forEachPaused('checkout pricing refuses it, with a sentence the guest can act on', (exp) => {
    const go = () => priceTourCart([{ id: exp.id, travelers: 2, date: '2027-06-15' }], {}, {})
    expect(go).toThrow(PricingError)
    try { go() } catch (e) {
      expect((e as PricingError).code).toBe('paused')
      expect((e as PricingError).detail).toBe(`${exp.title} is not taking bookings right now. Remove it from your trip to book the rest, or write to ${CONTACT_EMAIL}.`)
    }
    // Beside a tour on sale from the same region too, which prices on its own: the cart is one booking.
    const zone = zonesSold(exp.pricing)[0] ?? null
    expect(() => priceTourCart([{ id: ON_SALE, travelers: 2, date: '2027-06-15' }], {}, { zone })).not.toThrow()
    expect(() => priceTourCart([{ id: ON_SALE, travelers: 2, date: '2027-06-15' }, { id: exp.id, travelers: 2, date: '2027-06-15' }], {}, { zone })).toThrow(/not taking bookings/)
  })
})

describe('agents are told, never handed it', () => {
  const NOW = new Date('2026-11-16T15:00:00Z')
  const actions = (calls: string[] = []): WebMcpActions => ({
    origin: SITE_ORIGIN, now: () => NOW,
    addTransferQuote: () => 'x', updateTransferItem: () => {},
    addTour: (exp) => { calls.push(`addTour:${exp.id}`); return { added: true, replaced: [], sharedWith: [] } },
    navigate: (p) => { calls.push(`navigate:${p}`) },
  })
  const run = async (name: string, input: Record<string, unknown>, calls: string[] = []) =>
    (await buildWebMcpTools(actions(calls)).find((t) => t.name === name)!.execute(input)) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

  forEachPaused('list_tours leaves it out, searched for or not', async (exp) => {
    const all = await run('list_tours', {})
    expect(all.count).toBe(experiences.length - paused.length)
    const byName = await run('list_tours', { query: exp.title })
    expect((byName.tours as Array<{ title: string }>).map((t) => t.title)).not.toContain(exp.title)
  })

  /** What a paused tour answers: why (PAUSE_NOTICE), and the tour on sale to offer instead, with its page and price. */
  const pausedAnswer = (exp: (typeof experiences)[number]) => {
    const n = pauseNotice(exp.id)!
    const alt = experiences.find((e) => e.id === n.instead)!
    return {
      error: `${exp.title} is not taking bookings right now. ${n.reason} Offer the traveler ${alt.title} instead (alternatives), or another tour from list_tours.`,
      alternatives: [{ slug: getSlug(alt), title: alt.title, url: `${SITE_ORIGIN}/experience/${getSlug(alt)}`, fromPriceUsd: alt.price, priceUnit: expect.stringMatching(/^per person|^up to/) }],
    }
  }

  forEachPaused('get_tour and start_tour_booking answer why, and what to offer instead; nothing is added', async (exp) => {
    const calls: string[] = []
    for (const q of [getSlug(exp), exp.title]) {
      expect(await run('get_tour', { tour: q })).toEqual(pausedAnswer(exp))
      expect(await run('start_tour_booking', { tour: q, guests: 2, date: '2026-12-10' }, calls)).toEqual(pausedAnswer(exp))
    }
    expect(calls).toEqual([])
  })

  test('asked for by what it is ("catamaran", "harbour lights"), list_tours says why, and get_tour too', async () => {
    // With or without an accent, as a guest's keyboard or an assistant may write it.
    for (const query of ['catamaran', 'Catamarán', 'harbour lights']) {
      const r = await run('list_tours', { query })
      expect(r.count, query).toBe(0)
      expect(r.notice, query).toContain(`${st.title} is not taking bookings right now.`)
      expect(r.notice, query).toContain(st.notice.reason)
      expect(r.alternatives.map((a: { slug: string }) => a.slug), query).toEqual([getSlug(experiences.find((e) => e.id === st.notice.instead)!)])
    }
    // A search that finds a tour on sale says nothing of paused ones.
    const onSale = await run('list_tours', { query: "Queen's Staircase" })
    expect(onSale.count).toBeGreaterThan(0)
    expect((onSale.tours as Array<{ title: string }>).map((t) => t.title)).toContain('Nassau Sightseeing Tour')
    expect((await run('list_tours', { query: 'private driver' })).notice).toBeUndefined()
    // get_tour by what it is, not its name: the same reason, never "no tour matches".
    const byWhat = await run('get_tour', { tour: 'catamaran' })
    expect(byWhat.error).toContain(st.notice.reason)
    expect(byWhat.alternatives).toHaveLength(1)
  })

  forEachPaused('a fuzzy search never resolves to it', async (exp) => {
    const r = await run('get_tour', { tour: exp.title.split(' ').slice(0, 2).join(' ') })
    if ('title' in r) expect(r.title).not.toBe(exp.title)
    if (r.matches) expect((r.matches as Array<{ title: string }>).map((m) => m.title)).not.toContain(exp.title)
  })

  forEachPaused('addTourToCart (the tools\' real cart path) refuses it', (exp) => {
    useCartStore.setState({ items: [], stops: [] })
    expect(addTourToCart(useCartStore.getState, exp, 2, '2026-12-10')).toEqual({ added: false, reason: `${exp.title} is not taking bookings right now.` })
    expect(useCartStore.getState().items).toHaveLength(0)
  })

  forEachPaused('a /book link made before the pause opens nothing, says why, and points to the tour on sale instead', (exp) => {
    const link = bookingLink(SITE_ORIGIN, { kind: 'tour', slug: getSlug(exp), guests: 2, date: '2026-12-10' }, 'claude', 'start_tour_booking')
    const parsed = parseHandoff(new URL(link).searchParams, NOW)
    expect(parsed.ok).toBe(false)
    const n = pauseNotice(exp.id)!
    const alt = experiences.find((e) => e.id === n.instead)!
    expect(parsed).toMatchObject({ reason: `${exp.title} is not taking bookings right now. ${n.reason}`, fallbackPath: `/experience/${getSlug(alt)}`, fallbackLabel: `See the ${alt.title}` })
  })

  forEachPaused('llms.txt and llms-full.txt never list or link it for sale, and say why it is not sold', async (exp) => {
    for (const body of [await (llms() as Response).text(), await (llmsFull() as Response).text()]) {
      expect(body).not.toContain(`/experience/${getSlug(exp)}`)
      // Named once, under "Not sold online" (a bold label in llms.txt, whose H2s are lists of links; a heading in
      // llms-full.txt), with its reason and the tour on sale instead.
      const at = Math.max(body.indexOf('## Not sold online'), body.indexOf('**Not sold online**'))
      const notSold = body.slice(at)
      expect(at).toBeGreaterThan(-1)
      expect(body.split(exp.title).length - 1).toBe(1)
      expect(notSold).toContain(exp.title)
      expect(notSold).toContain(pauseNotice(exp.id)!.reason)
      expect(body).not.toContain(`[${exp.title}]`)
    }
  })
})

describe('no email offers it', () => {
  forEachPaused('a cart reminder for a cart holding it is not bookable, link or no link', (exp) => {
    const now = Date.parse('2026-11-16T15:00:00Z')
    const b = { booking_type: 'tour', booking_items: [{ experience_id: exp.id, date: '2026-12-10', travelers: 2 }] }
    const link = bookingLink(SITE_ORIGIN, { kind: 'tour', slug: getSlug(exp), guests: 2, date: '2026-12-10' }, 'mcp', 'reminder_2')
    expect(stillBookable(b, link, now)).toBe(false)
    expect(stillBookable(b, null, now)).toBe(false)
    // The same cart with a tour on sale is.
    expect(stillBookable({ ...b, booking_items: [{ experience_id: ON_SALE, date: '2026-12-10', travelers: 2 }] }, null, now)).toBe(true)
  })

  forEachPaused('the tour email never picks it, even where it would otherwise fit the stay', (exp) => {
    // Ride-card hotels across the region: Paradise Island, Cable Beach, downtown and the west end.
    for (const hotel of ['The Royal at Atlantis', 'Grand Hyatt Baha Mar', 'British Colonial Nassau', 'Compass Point Beach Resort']) {
      for (const party of [1, 2, 4, 6]) {
        expect(curateForStay(hotel, party).map((p) => p.id)).not.toContain(exp.id)
      }
    }
    // Its long day may keep it out anyway, so the pause is shown on its own:
    // the same tour with a short day is picked when on sale (999), never when
    // paused (its own id).
    const short = { ...exp, fromHotel: undefined, ages: undefined, minGuests: 1 }
    // A hotel in the region the tour picks up in.
    const near = DESTINATIONS.find((d) => d.hotelId && zoneOfDestination(d) === zonesSold(exp.pricing)[0])!.name
    expect(curateForStay(near, 2, [{ ...short, id: 999 }], { youngest: null }).map((p) => p.id)).toContain(999)
    expect(curateForStay(near, 2, [short], { youngest: null }).map((p) => p.id)).not.toContain(exp.id)
  })
})

describe('every paused tour says why and what to book instead (lib/tour-pause PAUSE_NOTICE)', () => {
  test('each paused id has a reason sentence and an alternative that is on sale', () => {
    for (const id of Object.keys(PAUSED_TOURS).map(Number)) {
      const n = pauseNotice(id)
      expect(n, `tour ${id}`).not.toBeNull()
      expect(n!.reason).toMatch(/^[A-Z].*\.$/)
      expect(n!.reason).not.toMatch(/[–—]/)
      expect(isTourPaused(n!.instead), `tour ${id}'s alternative is on sale`).toBe(false)
      expect(experiences.some((e) => e.id === n!.instead), `tour ${id}'s alternative exists`).toBe(true)
    }
    expect(Object.keys(PAUSE_NOTICE).sort()).toEqual(Object.keys(PAUSED_TOURS).sort())
    expect(pauseNotice(201)).toBeNull()
  })
})

describe('a pause reaches the words written by hand', () => {
  afterEach(() => { vi.doUnmock('@/lib/tour-pause'); vi.resetModules() })
  /** The site with one of its three tours paused, as a line in the real lists would leave it. */
  const pausing = (id: number) => {
    vi.resetModules()
    vi.doMock('@/lib/tour-pause', async (importOriginal) => {
      const real = await importOriginal<typeof import('@/lib/tour-pause')>()
      return { ...real, isTourPaused: (x: number | null | undefined) => x === id }
    })
  }

  // A guide that still sells a tour nobody can book sends its reader to a page with no Book button, so the build stops
  // until the guide lets the tour go.
  test.each([201, 202, 203])('a guide that links or ends on tour %i will not build while it is paused', async (id) => {
    pausing(id)
    await expect(import('@/lib/blog')).rejects.toThrow(new RegExp(`tour ${id}, which is paused`))
  })

  // The business's catalog offers every tour on sale (Dec 20 2026; before, three featured ones, and a pause stopped the
  // build): a paused tour simply leaves it, and the rest, and the airport transfers, stay.
  test.each([201, 202, 203, 204])('the business\'s structured data leaves tour %i out of its catalog while it is paused', async (id) => {
    pausing(id)
    const { organizationJsonLd } = await import('@/lib/organization-ld')
    const { experiences, slugify } = await import('@/lib/experiences')
    const urls = organizationJsonLd('').hasOfferCatalog.itemListElement.map((o) => o.url)
    const paused = experiences.find((e) => e.id === id)!
    expect(urls.some((u) => u.endsWith(`/experience/${slugify(paused.title)}`))).toBe(false)
    expect(urls.filter((u) => u.includes('/experience/'))).toHaveLength(experiences.filter((e) => e.kind === 'single').length - 1)
    expect(urls[urls.length - 1]).toMatch(/\/transfers$/)
  })
})
