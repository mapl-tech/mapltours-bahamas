/**
 * The connector's tools against the in-browser WebMCP tools: same refusals,
 * same rides, and links that reopen to exactly what was validated.
 */
import { describe, expect, test, vi } from 'vitest'
import { buildConnectorTools } from '@/lib/agent/connector'
import type { AgentPayDeps } from '@/lib/agent/agent-pay'
import { PICKUP_RULE } from '@/lib/webmcp-tools'
import { parseHandoff } from '@/lib/agent/booking-link'
import { capturingTools, rideHandoff, toolNamed } from '@/lib/agent/capture'
import { DESTINATIONS, ZONES } from '@/lib/airport-transfers'
import { TRANSFER_FAQS } from '@/lib/airport-transfers-content'
import { CANCELLATION_SUMMARY } from '@/lib/refund-pricing'
import { PAYMENT_METHODS } from '@/lib/payment-methods'
import { PAUSED_TOURS, pauseNotice } from '@/lib/tour-pause'
import { experiences } from '@/lib/experiences'
import { cruiseLine } from '@/lib/tour-facts'

/*
 * Every tour is sold from one region (lib/tour-zones), so no traveler is
 * staying in a region a tour is not booked from. The tools still refuse that,
 * so a second region is made up here, with a lodge in it that the checkout's
 * pickup list knows.
 */
const TEST = vi.hoisted(() => ({ zone: 'test_east', label: 'Test East Coast', lodge: 'Test East Lodge' }))
vi.mock('@/lib/tour-zones', async (orig) => {
  const real = await orig<typeof import('@/lib/tour-zones')>()
  const zones: string[] = [...real.TOUR_ZONES, TEST.zone]
  return {
    ...real,
    TOUR_ZONES: zones,
    TOUR_ZONE_LABEL: { ...real.TOUR_ZONE_LABEL, [TEST.zone]: TEST.label },
    isTourZone: (v: unknown) => typeof v === 'string' && zones.includes(v),
  }
})
vi.mock('@/components/checkout/one-page/pickup-places', async (orig) => {
  const real = await orig<typeof import('@/components/checkout/one-page/pickup-places')>()
  return { ...real, PICKUP_PLACES: [...real.PICKUP_PLACES, { kind: 'hotel', name: TEST.lodge, address: 'Made up for this test', zone: TEST.zone }] }
})

/*
 * No tour is paused either (tests/unit/tour-pause.spec.ts pins that), and the
 * tools still have to answer for one that is: the private driver (203) is
 * paused here, through the real lists, as a line in each would.
 */
const PAUSE = vi.hoisted(() => ({ id: 203, notice: { reason: 'Made up for this test.', instead: 201 } }))
vi.mock('@/lib/tour-pause', async (orig) => {
  const real = await orig<typeof import('@/lib/tour-pause')>()
  ;(real.PAUSED_TOURS as Record<number, string>)[PAUSE.id] = 'Paused by tests/unit/agent-connector.spec.ts for its own checks.'
  ;(real.PAUSE_NOTICE as Record<number, { reason: string; instead: number }>)[PAUSE.id] = PAUSE.notice
  return { ...real }
})

const NOW = new Date('2026-10-01T12:00:00Z')
const now = () => NOW
const O = 'https://mapltoursbahamas.com'
const tools = buildConnectorTools({ origin: O, via: 'muse', now })
const tool = (name: string) => tools.find((t) => t.name === name)!

const HOTEL = 'atlantis-the-coral'
const TOUR = 'nassau-sightseeing-tour'

// The first place of every area, the cruise port among them, and an area's
// "Other hotel or villa" row; then a name, the same name with the airport said,
// a name several places share (ambiguous), a villa in a known area (its
// "Other" row), a resort on another island and a cay with no road (both quoted
// by email), an airport that is not ours, and nothing at all.
const SPREAD = [...Object.keys(ZONES).map((z) => DESTINATIONS.find((d) => d.zone === z)!), DESTINATIONS.find((d) => d.id === 'cable-beach-other')!]
const rides: Array<Record<string, unknown>> = [
  ...SPREAD.map((d) => ({ destination: d.id })),
  { destination: 'Grand Hyatt Baha Mar' },
  { destination: 'Grand Hyatt Baha Mar', airport: 'NAS' },
  { destination: 'Atlantis' },
  { destination: 'a villa in Cable Beach' },
  { destination: 'Sandals Emerald Bay, Great Exuma' },
  { destination: 'Rose Island' },
  { destination: HOTEL, airport: 'MIA' },
  { destination: 'nowhere at all' },
]
const shapes: Array<Record<string, unknown>> = [
  { trip_type: 'round_trip', arrival_at: '2027-03-05T14:30', arrival_flight: 'AA1234', departure_flight_at: '2027-03-12T16:05', departure_flight: 'AA1235' },
  { trip_type: 'round_trip', arrival_at: '2027-03-05T14:30', departure_at: '2027-03-12T09:00' },
  { trip_type: 'round_trip' },
  { trip_type: 'one_way', direction: 'airport_to_hotel', arrival_at: '2027-03-05T23:59', arrival_flight: 'b6 77' },
  { trip_type: 'one_way', direction: 'hotel_to_airport', departure_flight_at: '2027-03-12T06:00', departure_flight: 'WS2600' },
  { trip_type: 'one_way' },
  { trip_type: 'one_way', direction: 'airport_to_hotel', departure_at: '2027-03-12T09:00' },
  { trip_type: 'round_trip', arrival_at: '2027-03-12T10:00', departure_at: '2027-03-05T10:00' },
  { trip_type: 'round_trip', arrival_at: '2026-10-02T06:00' },
  { trip_type: 'round_trip', arrival_at: '2027-02-30T10:00' },
  { trip_type: 'round_trip', arrival_at: '2027-03-05' },
  { trip_type: 'sideways' },
]
const parties = [0, 1, 2, 3, 7, 8]

describe('start_transfer_booking matches the in-browser tool case for case', () => {
  test('the spread covers every area, with the cruise port and an area fallback in it', () => {
    expect(new Set(SPREAD.map((d) => d.zone))).toEqual(new Set(Object.keys(ZONES)))
    expect(SPREAD.some((d) => d.id === 'nassau-cruise-port')).toBe(true)
    expect(SPREAD.some((d) => d.id.endsWith('-other'))).toBe(true)
  })

  const cases = rides.flatMap((ride) => shapes.flatMap((shape) => parties.map((passengers) => ({ ...ride, passengers, ...shape }))))
  test(`${cases.length} combinations`, async () => {
    let ok = 0
    for (const input of cases) {
      const { tools: browser, captured } = capturingTools(O, now)
      const expected = await toolNamed(browser, 'start_transfer_booking').execute(input)
      const got = await tool('start_transfer_booking').execute(input)
      if (typeof expected.error === 'string') {
        expect(got, JSON.stringify(input)).toEqual(expected)
        continue
      }
      ok++
      expect(got.status).toBe('booking_link_ready')
      expect(got.ride).toEqual(expected.ride)
      const parsed = parseHandoff(new URL(String(got.bookingUrl)).searchParams, NOW)
      expect(parsed, JSON.stringify(input)).toEqual({ ok: true, handoff: rideHandoff(captured) })
    }
    // The matrix must exercise both outcomes, or it proves nothing.
    expect(ok).toBeGreaterThan(50)
    expect(ok).toBeLessThan(cases.length)
  })
})

describe('start_tour_booking', () => {
  test('requires a date, so checkout never opens on a day nobody chose', async () => {
    const r = await tool('start_tour_booking').execute({ tour: TOUR, guests: 2 })
    expect(String(r.error)).toContain('date is required')
  })

  test('refuses what the in-browser tool refuses', async () => {
    for (const input of [
      { tour: 'zzz', guests: 2, date: '2027-03-07' },
      { tour: TOUR, guests: 13, date: '2027-03-07' },
      { tour: TOUR, guests: 2, date: '2026-10-01' },
      { tour: TOUR, guests: 2, date: '07/03/2027' },
      // A Nassau tour for a traveler staying in the made-up east region, or on another island: not booked online from there.
      { tour: TOUR, guests: 2, date: '2027-03-07', pickup_hotel: TEST.lodge },
      { tour: TOUR, guests: 2, date: '2027-03-07', pickup_hotel: 'Great Exuma' },
      // The ride to the dolphins starts at a hotel or villa only: never from the cruise port or the airport.
      { tour: 'ride-to-the-dolphins-and-back', guests: 2, date: '2027-03-07', pickup_hotel: 'Nassau Cruise Port' },
      { tour: 'ride-to-the-dolphins-and-back', guests: 2, date: '2027-03-07', pickup_hotel: 'the cruise port' },
      { tour: 'ride-to-the-dolphins-and-back', guests: 2, date: '2027-03-07', pickup_hotel: 'Nassau airport' },
    ]) {
      const { tools: browser } = capturingTools(O, now)
      const expected = await toolNamed(browser, 'start_tour_booking').execute(input)
      expect(expected.error, JSON.stringify(input)).toBeTruthy()
      expect(await tool('start_tour_booking').execute(input), JSON.stringify(input)).toEqual(expected)
    }
  })

  test('the ride to the dolphins at the cruise port: refused with why, in its own catalogue words, and no link; from a hotel it is linked', async () => {
    const r = await tool('start_tour_booking').execute({ tour: 'ride-to-the-dolphins-and-back', guests: 2, date: '2027-03-07', pickup_hotel: 'Nassau Cruise Port' })
    expect(r.error).toBe("Ride to the Dolphins and Back starts at a hotel or villa only, not at the Nassau Cruise Port (Prince George Wharf): Dolphin Encounters asks cruise guests to book through their ship. Give pickup_hotel as the traveler's hotel or villa, or offer a tour that picks up there (list_tours with that area).")
    expect(r.bookingUrl).toBeUndefined()
    const ok = await tool('start_tour_booking').execute({ tour: 'ride-to-the-dolphins-and-back', guests: 2, date: '2027-03-07', pickup_hotel: 'Grand Hyatt' })
    expect(ok.status).toBe('booking_link_ready')
    expect(parseHandoff(new URL(String(ok.bookingUrl)).searchParams, NOW)).toEqual({ ok: true, handoff: { kind: 'tour', slug: 'ride-to-the-dolphins-and-back', guests: 2, date: '2027-03-07', pickupHotel: 'Grand Hyatt Baha Mar' } })
  })

  test('a tour link reopens to the tour, date, party and pickup', async () => {
    const r = await tool('start_tour_booking').execute({ tour: 'flamingos and fish fry', guests: 4, date: '2027-03-09', pickup_hotel: 'The Cove at Atlantis' })
    expect(r.status).toBe('booking_link_ready')
    const parsed = parseHandoff(new URL(String(r.bookingUrl)).searchParams, NOW)
    expect(parsed).toEqual({ ok: true, handoff: { kind: 'tour', slug: 'nassau-tour-with-flamingos-and-fish-fry', guests: 4, date: '2027-03-09', pickupHotel: 'The Cove at Atlantis' } })
  })
})

describe('get_booking_terms', () => {
  test('states the live cancellation policy and the 12-hour rule', async () => {
    const r = await tool('get_booking_terms').execute({})
    expect(r.cancellation).toEqual({ summary: CANCELLATION_SUMMARY.short, detail: CANCELLATION_SUMMARY.detail })
    expect(JSON.stringify(r)).not.toContain('Free to cancel')
    expect(JSON.stringify(r)).toContain("12 hours' notice")
    expect(JSON.stringify(r)).not.toMatch(/[–—]/)
    // The flight home's rule is the short one the tools share, never a list of every zone.
    expect((r.rides as Record<string, unknown>).flightHome).toBe(PICKUP_RULE)
  })
})

describe('every tool', () => {
  // The payment tool is listed only with payments on; its description is held to the same rules.
  const withPay = buildConnectorTools({ origin: O, via: 'muse', now, pay: {} as AgentPayDeps })
  test('descriptions are plain, short, free of dashes the brand avoids, and sell no day packages', () => {
    expect(withPay.map((t) => t.name)).toContain('book_and_pay_transfer')
    for (const t of withPay) {
      expect(t.description.length, t.name).toBeLessThan(500)
      expect(t.description, t.name).not.toMatch(/[–—]/)
      expect(t.description, t.name).not.toMatch(/package/i)
      expect(t.title.length, t.name).toBeLessThan(40)
    }
  })

  test('a group too big to book online learns where to go before it asks', () => {
    // Through /mcp the SDK's schema check answers 8+ passengers with only "must be <= 7".
    expect(tool('get_transfer_quote').description).toContain('8 or more are quoted by email at contact@mapltoursbahamas.com')
  })

  test('nothing listed without the payment switch can charge', () => {
    expect(tools.map((t) => t.name)).not.toContain('book_and_pay_transfer')
    for (const t of tools) expect(t.annotations.readOnlyHint, t.name).toBe(true)
  })
})

describe('every result that hands over a booking link states the cancellation terms', () => {
  // Muse's policies: no non-refundable transaction without notice of the cancellation terms and penalties.
  test.each([
    ['get_transfer_quote', { destination: HOTEL, trip_type: 'round_trip', passengers: 2 }],
    ['start_transfer_booking', { destination: HOTEL, trip_type: 'round_trip', passengers: 2 }],
    ['start_tour_booking', { tour: TOUR, guests: 2, date: '2027-03-07' }],
  ])('%s', async (name, input) => {
    const r = await tool(name).execute(input)
    expect(typeof r.bookingUrl).toBe('string')
    expect(r.cancellation).toEqual({ summary: CANCELLATION_SUMMARY.short, detail: CANCELLATION_SUMMARY.detail })
    expect(CANCELLATION_SUMMARY.detail).toContain('non-refundable')
  })
})

describe('get_transfer_quote carries a booking link for exactly the quoted ride', () => {
  test.each([
    [{ destination: HOTEL }, { tripType: 'round_trip', passengers: 2, fromAirport: true }],
    [{ destination: 'The Coral at Atlantis', airport: 'NAS', trip_type: 'one_way', passengers: 3 }, { tripType: 'one_way', passengers: 3, fromAirport: true }],
    [{ destination: HOTEL, trip_type: 'one_way', direction: 'hotel_to_airport', passengers: 6 }, { tripType: 'one_way', passengers: 6, fromAirport: false }],
  ])('%o', async (input, want) => {
    const r = await tool('get_transfer_quote').execute(input)
    expect(typeof r.priceUsd).toBe('number')
    const parsed = parseHandoff(new URL(String(r.bookingUrl)).searchParams, NOW)
    expect(parsed).toEqual({ ok: true, handoff: { kind: 'ride', destinationId: HOTEL, ...want } })
    expect(new URL(String(r.bookingUrl)).searchParams.get('utm_content')).toBe('get_transfer_quote')
  })

  test('a name several places share has no link, only each one\'s id, and each id books that place', async () => {
    const unsaid = await tool('get_transfer_quote').execute({ destination: 'Atlantis' })
    expect(unsaid.bookingUrl).toBeUndefined()
    const ids = (unsaid.matches as Array<{ id: string }>).map((m) => m.id)
    expect(ids).toEqual(expect.arrayContaining(['atlantis-the-coral', 'atlantis-the-cove', 'atlantis-the-reef', 'atlantis-the-royal']))
    for (const id of ids) {
      const r = await tool('get_transfer_quote').execute({ destination: id })
      expect(parseHandoff(new URL(String(r.bookingUrl)).searchParams, NOW)).toEqual({ ok: true, handoff: { kind: 'ride', destinationId: id, tripType: 'round_trip', passengers: 2, fromAirport: true } })
    }
  })

  test('a villa in a known area is quoted, and its link books that area\'s "Other hotel or villa" row', async () => {
    const r = await tool('get_transfer_quote').execute({ destination: 'a villa in Cable Beach', passengers: 4 })
    expect(parseHandoff(new URL(String(r.bookingUrl)).searchParams, NOW)).toEqual({ ok: true, handoff: { kind: 'ride', destinationId: 'cable-beach-other', tripType: 'round_trip', passengers: 4, fromAirport: true } })
  })

  test('another island, a cay with no road, or an airport that is not ours: refused, with the address to write to, and no link', async () => {
    for (const destination of ['Sandals Emerald Bay, Great Exuma', 'Harbour Island, Eleuthera', 'Rose Island']) {
      const r = await tool('get_transfer_quote').execute({ destination })
      expect(String(r.error), destination).toContain('contact@mapltoursbahamas.com')
      expect(r.bookingUrl, destination).toBeUndefined()
      expect(r.fallbacks, destination).toBeUndefined()
    }
    const r = await tool('get_transfer_quote').execute({ destination: HOTEL, airport: 'MIA' })
    expect(r).toEqual({ error: 'Our rides run to and from Lynden Pindling International Airport (NAS) only.' })
  })

  test('a refused quote has no link', async () => {
    const r = await tool('get_transfer_quote').execute({ destination: HOTEL, passengers: 9 })
    expect(r.error).toBeTruthy()
    expect(r.bookingUrl).toBeUndefined()
  })
})

describe('what the connector tells an assistant', () => {
  test('get_booking_terms: the party price, every way to pay, and what is not sold and why', async () => {
    const r = (await tool('get_booking_terms').execute({})) as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(r.rides.pricing).toBe('One all-in fare for 1 or 2 guests; each extra guest, up to 7 in all, adds $4 to $6 one way or $9 to $11 to a round trip (get_transfer_quote gives the exact price); 8 or more are quoted by email at contact@mapltoursbahamas.com. Nothing is added at checkout.')
    // The luggage answer is the rides page's own, charges on the day included.
    expect(r.rides.luggage).toBe(TRANSFER_FAQS.find((f) => /luggage/i.test(f.q))!.a)
    expect(r.payment).toBe(`Paid in US dollars when booking, ${PAYMENT_METHODS}. Stripe processes the payment.`)
    expect(r.tours.private).toMatch(/^Every tour is private/)
    // What one more guest adds, in dollars from the prices checkout charges, never "a little".
    expect(r.tours.pricing).toBe('Each tour has one price for the group it covers, and each guest after that adds $35 to $36, up to 12 in all; get_tour gives the exact total for a party.')
    // Where the tours on sale pick up (the private driver is paused here, so two of the three on sale pick up at the
    // airport and the port), and the ride to the dolphins named with its own catalogue reason.
    const dolphins = experiences.find((e) => e.id === 204)!
    expect(r.tours.includes).toBe(`Pickup and drop-off at the traveler's hotel or villa, and for two of the tours at Nassau airport or the Nassau Cruise Port too, plus what get_tour lists as included. The ${dolphins.title} is the exception: ${cruiseLine(dolphins)!.replace(/^Coming in on a cruise ship\?\s*/, '')} Entry fees and meals are paid on the day.`)
    expect(r.tours.includes).toContain('Dolphin Encounters asks cruise guests to book through their ship, so this ride starts at a hotel or villa.')
    // Not sold: Lucaya National Park, and a ride that does not touch the airport.
    expect(r.notSold).toContain('Lucaya National Park, on Grand Bahama: no tour goes there, and our local partner has not confirmed one.')
    expect(r.notSold).toContain('A ride that does not start or end at Nassau airport, such as from the cruise port to a hotel: every ride runs between the airport and one hotel, villa or the cruise port. The traveler asks by email at contact@mapltoursbahamas.com.')
    // Nothing nobody has confirmed: no cooling, no drinks, no name sign, no separate guide, no saving on a round trip.
    expect(JSON.stringify(r)).not.toMatch(/air[- ]condition|wi-?fi|bottled water|a sign\b|\bguide\b|\bsav(e|es|ing)\b|% off/i)
    // Each paused tour with its reason and the tour on sale instead (lib/tour-pause PAUSE_NOTICE).
    expect(Object.keys(PAUSED_TOURS)).toEqual([String(PAUSE.id)])
    for (const id of Object.keys(PAUSED_TOURS).map(Number)) {
      const e = experiences.find((x) => x.id === id)!
      const line = (r.notSold as string[]).find((l) => l.startsWith(e.title))
      expect(line, e.title).toContain(pauseNotice(id)!.reason)
      expect(line, e.title).toMatch(/Offer .+ instead\.$/)
    }
    expect((r.notSold as string[]).some((l) => l.startsWith('Another island of The Bahamas'))).toBe(true)
    expect(r.contact).toBe('contact@mapltoursbahamas.com')
  })

  test('get_transfer_quote: the hotel\'s page and the booking link are two addresses, both fares are told, and no saving is claimed', async () => {
    const r = await tool('get_transfer_quote').execute({ destination: HOTEL, trip_type: 'round_trip', passengers: 2 })
    expect(r.pageUrl).toBe(`${O}/transfers/${HOTEL}`)
    expect(String(r.bookingUrl)).toMatch(/^https:\/\/mapltoursbahamas\.com\/book\?ride=atlantis-the-coral&/)
    expect(r).toMatchObject({ priceUsd: 120, oneWayUsd: 61, roundTripUsd: 120 })
    expect(r.bookUrl).toBeUndefined()
    // A round trip is twice one way here: nothing in the answer says a traveler saves.
    expect(Object.keys(r).join(' ')).not.toMatch(/sav|discount/i)
    expect(JSON.stringify(r)).not.toMatch(/\bsav(e|es|ing)\b|% off/i)
  })

  test('a party too big to book online is told where to go, by the tool, with no link', async () => {
    for (const name of ['get_transfer_quote', 'start_transfer_booking']) {
      const r = await tool(name).execute({ destination: HOTEL, trip_type: 'round_trip', passengers: 12 })
      expect(r, name).toEqual({ error: 'Parties of 8 or more are quoted by email at contact@mapltoursbahamas.com.' })
    }
  })

  test('start_tour_booking passes on the smallest party and the pickup as our list spells it', async () => {
    // Every tour here runs for one guest; one that asks for two is made up for this test.
    const exp = experiences.find((e) => e.id === 201)!
    const was = exp.minGuests
    exp.minGuests = 2
    try {
      const r = await tool('start_tour_booking').execute({ tour: TOUR, guests: 1, date: '2027-03-07', pickup_hotel: 'British Colonial' })
      expect(r.status).toBe('booking_link_ready')
      expect(r.note).toBe('This tour runs for two or more guests.')
      expect(r.pickupHotel).toBe('British Colonial Nassau')
      expect(new URL(String(r.bookingUrl)).searchParams.get('hotel')).toBe('British Colonial Nassau')
      // A party the tour runs for has no note.
      expect((await tool('start_tour_booking').execute({ tour: TOUR, guests: 2, date: '2027-03-07' })).note).toBeUndefined()
    } finally {
      exp.minGuests = was
    }
    expect((await tool('start_tour_booking').execute({ tour: TOUR, guests: 1, date: '2027-03-07' })).note).toBeUndefined()
  })

  test('a paused tour, asked for by name, answers why and what to offer instead; no link', async () => {
    const r = await tool('start_tour_booking').execute({ tour: 'private-driver-for-half-a-day', guests: 2, date: '2027-03-07' })
    expect(String(r.error)).toContain(pauseNotice(PAUSE.id)!.reason)
    expect(r.alternatives).toEqual([expect.objectContaining({ slug: TOUR, url: `${O}/experience/${TOUR}` })])
    expect(r.bookingUrl).toBeUndefined()
  })
})
