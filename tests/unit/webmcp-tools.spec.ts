import { describe, test, expect, vi, beforeEach, afterAll } from 'vitest'
import {
  addTourToCart, AREA_WORDS_TYPED, areaNamedIn, bothFares, buildWebMcpTools, extraGuestNote, extraTourGuestUsd, offOurIslands, PICKUP_RULE,
  registerWebMcpTools, sentencesUpTo, tourRow, type WebMcpActions,
} from '../../lib/webmcp-tools'
import { PAYMENT_METHODS } from '../../lib/payment-methods'
import { buildQuote, DESTINATIONS, getTransferPrice, reopensAhead, searchDestinations, ZONES } from '../../lib/airport-transfers'
import { TRANSFER_FAQS } from '../../lib/airport-transfers-content'
import { experiences, getSlug, tourPrice, perTravelerPrice, zoneSells, zonesSold, type Experience, type TourPricing } from '../../lib/experiences'
import { MIN_PICKUP_LEAD_MIN } from '../../lib/booking-window'
import { useCartStore } from '../../lib/cart'
import { isTourPaused } from '../../lib/tour-pause'
import { cruiseLine, picksUpAtAirport, picksUpAtPort } from '../../lib/tour-facts'
import type { TourZone } from '../../lib/tour-zones'

/*
 * Pickup regions. Every tour is sold from one region (lib/tour-zones: Nassau &
 * Paradise Island), and every place the pickup lists know is in it. The tools
 * still price a tour sold from several regions and refuse a traveler staying
 * in a region a tour is not booked from, so a second region is made up here,
 * with a lodge in it the pickup list knows. Every real tour, hotel and place
 * keeps its real region.
 */
const MADE_UP = vi.hoisted(() => ({ zone: 'test_east', label: 'Test East Coast', lodge: 'Test East Lodge' }))
vi.mock('../../lib/tour-zones', async (orig) => {
  const real = await orig<typeof import('../../lib/tour-zones')>()
  const zones: string[] = [...real.TOUR_ZONES, MADE_UP.zone]
  return {
    ...real,
    TOUR_ZONES: zones,
    TOUR_ZONE_LABEL: { ...real.TOUR_ZONE_LABEL, [MADE_UP.zone]: MADE_UP.label },
    isTourZone: (v: unknown) => typeof v === 'string' && zones.includes(v),
  }
})
vi.mock('../../components/checkout/one-page/pickup-places', async (orig) => {
  const real = await orig<typeof import('../../components/checkout/one-page/pickup-places')>()
  return { ...real, PICKUP_PLACES: [...real.PICKUP_PLACES, { kind: 'hotel', name: MADE_UP.lodge, address: 'Made up for this test', zone: MADE_UP.zone }] }
})
/*
 * Tours the tools have to LIST or SEARCH for are made up in the catalogue
 * itself: lib/webmcp-tools reads the tours on sale once, as it loads, so a
 * tour added later (withTours, below) is found by its slug or exact title
 * only. Ids 905 to 917, "(test)" in their titles: 905 goes to Clifton, which
 * is in no pickup region's words, and is booked only from the made-up east
 * region; 905 to 907 carry accents in their titles, which no real title does,
 * and are priced per person, which no real tour is; the rest make the list
 * longer than one answer holds.
 */
const LISTED = vi.hoisted(() => {
  const card = (id: number, title: string, zoneRates: Record<string, number>, destination = 'Nassau') => ({
    id, title, duration: '2 hrs', pricing: { mode: 'per_person', baseRate: 40, tierMax: 12, extraPerPerson: 40, zoneRates },
    destination, parish: 'New Providence', rating: 0, reviews: 0, category: 'Water', creator: 'mapltours', followers: '',
    gradient: 'linear-gradient(170deg, #003B5C 0%, #006994 52%, #00B4D8 100%)', emoji: '🧪', image: '', video: '',
    description: 'An outing made up for this test.', tags: [], kind: 'single', comments: [],
  })
  return [
    card(905, 'Café Kayak Morning (test)', { test_east: 40 }, 'Clifton'),
    card(906, 'Sunset at the Café (test)', { nassau: 40 }),
    card(907, 'Crème, Rosé & Cabaña Beach Day (test)', { nassau: 40 }),
    ...Array.from({ length: 8 }, (_, i) => card(910 + i, `Made-up Outing ${i + 1} (test)`, { nassau: 40 })),
  ]
})
vi.mock('../../lib/catalogue', async (orig) => ({
  CATALOG: [...(await orig<typeof import('../../lib/catalogue')>()).CATALOG, ...LISTED],
}))

const SITE = 'https://mapltoursbahamas.com'
const EMAIL = 'contact@mapltoursbahamas.com'
const REGION = 'Nassau & Paradise Island'
// A fixed "now": 10:00 AM in Nassau on Sep 5, in summer time, so the 12-hour cutoff is 22:00 on Sep 5
// and the earliest tour day is Sep 6 (it starts at midnight, 14 hours out).
const NOW = new Date('2026-09-05T14:00:00Z')
// The same 10:00 AM in December, when Nassau's clock is an hour further behind.
const WINTER = new Date('2026-12-05T15:00:00Z')
function fakeActions(overrides: Partial<WebMcpActions> = {}): WebMcpActions & { calls: string[] } {
  const calls: string[] = []
  return {
    calls, origin: SITE, now: () => NOW,
    addTransferQuote: (q, o) => { calls.push(`addTransferQuote:${q.destinationId}:${q.tripType}:${q.passengers}:${o.fromAirport}`); return 'item-1' },
    updateTransferItem: (id, patch) => { calls.push(`updateTransferItem:${id}:${JSON.stringify(patch)}`) },
    addTour: (exp, guests, date, hotel) => { calls.push(`addTour:${exp.id}:${guests}:${date ?? ''}:${hotel ?? ''}`); return { added: true, replaced: [], sharedWith: [] } },
    navigate: (p) => { calls.push(`navigate:${p}`) },
    onBookingStarted: (tool) => { calls.push(`onBookingStarted:${tool}`) },
    ...overrides,
  }
}
// What the tools offer: the catalogue less any paused tour (lib/tour-pause; a paused one is tested in tour-pause.spec).
const onSale = experiences.filter((e) => !isTourPaused(e.id))
const tool = (name: string, a = fakeActions()) => ({ t: buildWebMcpTools(a).find((x) => x.name === name)!, a })
type R = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const ORIGINAL_TZ = process.env.TZ
afterAll(() => { process.env.TZ = ORIGINAL_TZ })

/*
 * The places these tests ride to.
 *   grand-hyatt-baha-mar  Cable Beach, 10 to 20 minutes: 3½ hours before the flight home
 *   atlantis-the-coral    Paradise Island, up to 45 minutes: 3 hours 45 minutes
 *   nassau-cruise-port    the cruise port, which is no hotel
 * Each lead is the drive plus 3 hours at the airport, never under 3½ (lib/booking-window pickupLeadForDrive).
 */
const HYATT = 'grand-hyatt-baha-mar'
const CORAL = 'atlantis-the-coral'
const PORT = 'nassau-cruise-port'
/** Every area's "Other hotel or villa" row, in the card's order: what a traveler with nowhere on the list is offered. */
const OTHERS = ['paradise-island-other', 'cable-beach-other', 'downtown-other', 'lyford-cay-other', 'south-ocean-other', 'montagu-other']
const OFF_ISLAND = `Our drivers work on New Providence and Paradise Island only. A place on another island, such as Exuma, Eleuthera or Grand Bahama, or on a cay with no road cannot be booked online; the traveler can ask by email at ${EMAIL}.`

/*
 * Every real tour has one price for its group, sold from the one region
 * (pinned in "the catalogue" below), and none is a package or paused. A group
 * card with one price everywhere, a per-person card with one price everywhere,
 * a card priced in two regions, a tour for two or more and a package keep
 * their code paths tested on tours made up here: withTours puts them in the
 * catalogue for one test and takes them out again.
 */
const byId = (id: number) => experiences.find((e) => e.id === id)!
const SIGHTS = 'nassau-sightseeing-tour'
const sights = byId(201)   // 2 hrs, $150 for a group up to 5, $30 for each guest after
const flamingos = byId(202) // 5 hrs, $250 for a group up to 7
const halfDay = byId(203)  // 4 hrs, $200 for a group up to 7
const madeUp = (id: number, title: string, pricing: TourPricing, extra: Partial<Experience> = {}): Experience =>
  ({ ...sights, id, title, pricing, price: tourPrice(pricing, 1), kind: 'single', ...extra })
const GROUP_TOUR = madeUp(901, 'Made-up Private Boat Day', { mode: 'group', baseRate: 200, tierMax: 4, extraPerPerson: 40 })
const PER_PERSON_TOUR = madeUp(902, 'Made-up Walking Day', { mode: 'per_person', baseRate: 60, tierMax: 12, extraPerPerson: 60 })
// A group card sold from two regions: $200 for up to 4 from Nassau, $150 from the made-up east coast.
const TWO_REGION_TOUR = madeUp(903, 'Made-up Two-Region Boat Day', { mode: 'group', baseRate: 150, tierMax: 4, extraPerPerson: 40, zoneRates: { nassau: 200, [MADE_UP.zone]: 150 } as Partial<Record<TourZone, number>> })
// A package day bundling the sightseeing tour (201) and the half-day driver (203).
const PACKAGE = madeUp(904, 'Made-up Nassau Package', flamingos.pricing, { kind: 'package', includes: [201, 203], duration: 'Full day' })
const FOR_TWO = madeUp(908, 'Made-up Tour for Two or More', sights.pricing, { minGuests: 2 })
async function withTours<T>(tours: Experience[], run: () => Promise<T> | T): Promise<T> {
  experiences.push(...tours)
  try {
    return await run()
  } finally {
    for (const t of tours) experiences.splice(experiences.indexOf(t), 1)
  }
}

describe('WebMCP tool set', () => {
  test('seven tools, descriptions under 500 chars, read tools read-only, start tools consequential', () => {
    const tools = buildWebMcpTools(fakeActions())
    expect(tools.map((t) => t.name)).toEqual(['find_transfer_destination', 'get_transfer_quote', 'check_transfer_timing', 'start_transfer_booking', 'list_tours', 'get_tour', 'start_tour_booking'])
    for (const t of tools) {
      expect(t.description.length, t.name).toBeLessThanOrEqual(500)
      expect(t.inputSchema).toMatchObject({ type: 'object' })
      if (t.name.startsWith('start_')) expect(t.annotations.consequentialHint).toBe(true)
      else expect(t.annotations.readOnlyHint).toBe(true)
    }
    // However long the catalogue grows (15 tours here), the list tool names three of them and counts the rest.
    expect(tools.find((t) => t.name === 'list_tours')!.description).toContain('Nassau Sightseeing Tour, Nassau Tour with Flamingos & Fish Fry, Private Driver for Half a Day and 12 more.')
  })

  test('no tool or field description names a sister site, its places, or anything this site does not sell or promise', () => {
    // An agent reads every word of these, and passes them on.
    const UNTRUE = /Jamaica|Dominican|Puerto Plata|Punta Cana|Montego|\b(?:MBJ|POP|STI|SDQ|PUJ)\b|package|shuttle|air[- ]condition|wi-?fi|\bguides?\b|\bsav(?:e|es|ing)\b|% off|1 to 4|per vehicle|whole vehicle|name sign/i
    for (const t of buildWebMcpTools(fakeActions())) {
      expect(t.description, t.name).not.toMatch(UNTRUE)
      expect(t.description, t.name).not.toMatch(/[–—]/)
      const fields = (t.inputSchema.properties ?? {}) as Record<string, { description?: string }>
      for (const [field, schema] of Object.entries(fields)) expect(schema.description ?? '', `${t.name}.${field}`).not.toMatch(UNTRUE)
    }
  })

  test('one airport: no tool offers a choice of airports, and one given by its code or its name is understood', async () => {
    for (const name of ['find_transfer_destination', 'get_transfer_quote', 'check_transfer_timing', 'start_transfer_booking']) {
      expect(Object.keys(tool(name).t.inputSchema.properties as R), name).not.toContain('airport')
    }
    const { t } = tool('get_transfer_quote')
    const plain = await t.execute({ destination: HYATT })
    for (const airport of ['NAS', 'nas', 'Nassau', 'Nassau airport', 'Lynden Pindling International Airport']) {
      expect(await t.execute({ destination: HYATT, airport }), airport).toEqual(plain)
    }
    const NO = { error: 'Our rides run to and from Lynden Pindling International Airport (NAS) only.' }
    expect(await t.execute({ destination: HYATT, airport: 'MIA' })).toEqual(NO)
    expect(await tool('find_transfer_destination').t.execute({ query: 'baha mar', airport: 'FPO' })).toEqual(NO)
  })

  test('find_transfer_destination returns ids the quote tool accepts, and area fallbacks when nothing matches', async () => {
    const { t } = tool('find_transfer_destination')
    const r = (await t.execute({ query: 'baha mar' })) as R
    // The hotels named that first, then the area's others, then its row for a place not on the list.
    expect(r.matches.slice(0, 3).map((m: R) => m.name)).toEqual(['Grand Hyatt Baha Mar', 'Rosewood Baha Mar', 'SLS Baha Mar'])
    expect(r.matches.at(-1).id).toBe('cable-beach-other')
    for (const m of r.matches as R[]) {
      expect(DESTINATIONS.some((d) => d.id === m.id), m.id).toBe(true)
      expect(m.airport).toBe('NAS')
    }
    // Cabbage Beach is a beach on Paradise Island that names no hotel row of its own: the area's rows come back.
    const area = (await t.execute({ query: 'Cabbage Beach' })) as R
    expect(area.matches.map((m: R) => m.id)).toContain('paradise-island-other')
    expect(area.matches.every((m: R) => m.area === 'Paradise Island')).toBe(true)
    // The cruise port by the names its guests use.
    for (const query of ['the cruise port', 'Prince George Wharf', 'cruise terminal']) {
      expect(((await t.execute({ query })) as R).matches.map((m: R) => m.id), query).toEqual([PORT])
    }
    // Nothing matches: every area's row, and the way to ask about another island.
    const none = (await t.execute({ query: 'xyzzy nowhere' })) as R
    expect(none.matches).toEqual([])
    expect(none.fallbacks).toEqual([
      { id: 'paradise-island-other', area: 'Paradise Island', airport: 'NAS' },
      { id: 'cable-beach-other', area: 'Cable Beach & Baha Mar', airport: 'NAS' },
      { id: 'downtown-other', area: 'Downtown Nassau', airport: 'NAS' },
      { id: 'lyford-cay-other', area: 'Lyford Cay & Love Beach', airport: 'NAS' },
      { id: 'south-ocean-other', area: 'South Ocean & Albany', airport: 'NAS' },
      { id: 'montagu-other', area: 'Montagu & Eastern Road', airport: 'NAS' },
    ])
    expect(none.hint).toBe(`No match. Try the area's name, or use the "Other hotel or villa" id for the area it is in; the fare is set by area. On another island it cannot be booked online; the traveler can ask at ${EMAIL}.`)
  })

  test('a place on another island, or on a cay with no road, is asked about by email, never offered a hotel here', async () => {
    const { t } = tool('find_transfer_destination')
    // With or without its accents, and before any look-alike hotel the typo-tolerant search finds: Sandals Emerald Bay
    // is on Exuma, not Sandals Bahamas Nassau, and "Harbour Island" is not Harborside Resort, whichever way it is spelled.
    for (const query of ['Exuma', 'Great Exuma', 'Sandals Emerald Bay, Great Exuma', 'Sandals Exuma', 'Eleuthera', 'Harbour Island', 'Harbor Island', 'Pink Sands, Harbour Island', 'Pink Sands, Harbor Island', 'Marsh Harbor', 'Grand Bahama', 'Freeport', 'Bimini', 'Ábaco', 'Andros', 'Rose Island', 'Salt Cay', 'Balmoral Island', 'Lucaya']) {
      expect(await t.execute({ query }), query).toEqual({ matches: [], hint: OFF_ISLAND })
    }
    // Blue Lagoon Island has no road, but the ride to the dolphins takes guests to Dolphin Encounters' boat for it: that
    // tour is offered, linked, in its own words.
    const dolphins = byId(204)
    const ON_SALE = ` On sale instead: the ${dolphins.title} (get_tour "${getSlug(dolphins)}"). ${dolphins.description}`
    expect(dolphins.description).toContain("Dolphin Encounters' boat to Blue Lagoon Island")
    for (const query of ['Blue Lagoon Island', 'Blue Lagoon']) {
      expect(await t.execute({ query }), query).toEqual({
        matches: [],
        hint: `${OFF_ISLAND}${ON_SALE}`,
        tours: [{ slug: getSlug(dolphins), title: dolphins.title, url: `${SITE}/experience/${getSlug(dolphins)}`, fromPriceUsd: dolphins.price, priceUnit: `up to 7 people, pickup in ${REGION}` }],
      })
    }
    const { t: quote } = tool('get_transfer_quote')
    const { t: start, a } = tool('start_transfer_booking')
    for (const destination of ['Sandals Emerald Bay, Great Exuma', 'a villa on Rose Island', 'Harbor Island']) {
      const SAY = { error: `No hotel matches "${destination}". ${OFF_ISLAND}` }
      expect(await quote.execute({ destination }), destination).toEqual(SAY)
      expect(await start.execute({ destination, trip_type: 'round_trip', passengers: 2 }), destination).toEqual(SAY)
    }
    // The quote tools point to the same tour for the island the ride to the dolphins goes with.
    expect(await quote.execute({ destination: 'Blue Lagoon Island' })).toEqual({ error: `No hotel matches "Blue Lagoon Island". ${OFF_ISLAND}${ON_SALE}` })
    expect(a.calls).toEqual([])
    expect(offOurIslands('a villa on Rose Island')).toBe(true)
    expect(offOurIslands('a villa on Paradise Island')).toBe(false)
    expect(((await t.execute({ query: 'Harborside' })) as R).matches.map((m: R) => m.id)).toEqual(['atlantis-harborside-resort'])
    // A hotel on the card whose name carries another island's is that hotel, not the email. None does, so one row is
    // given such a name for this check only.
    const row = DESTINATIONS.find((d) => d.id === 'el-greco-hotel')!
    const name = row.name
    row.name = 'Bimini House Hotel'
    try {
      const r = (await t.execute({ query: 'Bimini House' })) as R
      expect(r.matches.map((m: R) => [m.id, m.name])).toEqual([['el-greco-hotel', 'Bimini House Hotel']])
    } finally {
      row.name = name
    }
  })

  test('a house in a place we name is that area\'s "Other hotel or villa" row, whatever word joins them', async () => {
    const { t } = tool('get_transfer_quote')
    // "on" once found the hotel whose other name starts with it, and a house the hotel with "House" in its name.
    for (const [destination, id] of [
      ['a villa on Paradise Island', 'paradise-island-other'], ['house on paradise island', 'paradise-island-other'],
      ['a villa in Cable Beach', 'cable-beach-other'], ['villa near Love Beach', 'lyford-cay-other'], ['our Airbnb in Lyford Cay', 'lyford-cay-other'],
    ]) {
      const r = (await t.execute({ destination, trip_type: 'one_way' })) as R
      expect(r.pageUrl, destination).toBe(`${SITE}/transfers/${id}`)
      expect(r.priceUsd, destination).toBe(getTransferPrice(id, 'one_way', 2))
    }
    // Unless those words are a hotel's own name.
    expect(((await t.execute({ destination: 'The Island House' })) as R).pageUrl).toBe(`${SITE}/transfers/the-island-house`)
  })

  test('get_transfer_quote matches the live rate table, never touches the cart, and explains the departure pickup', async () => {
    const { t, a } = tool('get_transfer_quote')
    const r = (await t.execute({ destination: 'The Coral at Atlantis', trip_type: 'round_trip', passengers: 2 })) as R
    const q = buildQuote(CORAL, 'round_trip', 2)!
    expect(r.priceUsd).toBe(q.priceUsd)
    expect(r.airport).toBe('Lynden Pindling International Airport (NAS)')
    expect(r.driveTimeFromAirport).toBe('25 to 45 min from NAS')
    expect(r.direction).toBe('airport_to_hotel_and_back')
    // The hotel's own page: the connector's bookingUrl is the booking link.
    expect(r.pageUrl).toBe(`${SITE}/transfers/${CORAL}`)
    expect(r.bookUrl).toBeUndefined()
    // Paradise Island is up to 45 minutes away: the pickup allows for the drive and 3 hours at the airport.
    expect(r.departurePickupGuide).toMatch(/^the pickup for the flight home from The Coral at Atlantis is 3 hours 45 minutes before the flight departs/)
    expect(a.calls).toEqual([])
    // a one-way defaults to airport_to_hotel and takes the other direction explicitly
    expect(((await t.execute({ destination: CORAL, trip_type: 'one_way' })) as R).direction).toBe('airport_to_hotel')
    expect(((await t.execute({ destination: CORAL, trip_type: 'one_way', direction: 'hotel_to_airport' })) as R).direction).toBe('hotel_to_airport')
  })

  test('each area is priced and timed as its own', async () => {
    const { t } = tool('get_transfer_quote')
    const quotes = (await Promise.all([HYATT, PORT, CORAL].map((destination) => t.execute({ destination, trip_type: 'round_trip', passengers: 2 })))) as R[]
    expect(quotes.map((q) => [q.area, q.driveTimeFromAirport, q.priceUsd])).toEqual([
      ['Cable Beach & Baha Mar', '10 to 20 min from NAS', getTransferPrice(HYATT, 'round_trip', 2)],
      ['Nassau Cruise Port', '20 to 30 min from NAS', getTransferPrice(PORT, 'round_trip', 2)],
      ['Paradise Island', '25 to 45 min from NAS', getTransferPrice(CORAL, 'round_trip', 2)],
    ])
    expect(quotes[1].priceUsd).toBeGreaterThan(quotes[0].priceUsd)
    expect(quotes[2].priceUsd).toBeGreaterThan(quotes[1].priceUsd)
    expect(quotes.map((q) => / is (\d[^;]*) before the flight departs/.exec(q.departurePickupGuide)![1])).toEqual(['3 hours 30 minutes', '3 hours 30 minutes', '3 hours 45 minutes'])
    // The driver and the flight are met only on a ride from the airport.
    expect(quotes[0].includes).toContain("the driver waits at arrivals with the traveler's name")
    const home = (await t.execute({ destination: PORT, trip_type: 'one_way', direction: 'hotel_to_airport' })) as R
    expect(home.includes.join(' ')).not.toMatch(/arrivals|flight lands/)
    // Nothing nobody has confirmed, and no dashes where the card's ranges have them.
    for (const q of [...quotes, home]) expect(JSON.stringify(q)).not.toMatch(/air[- ]condition|wi-?fi|water on board|a sign|[–—]/i)
  })

  test('a name several places share is the traveler\'s to choose, never the first row', async () => {
    const { t } = tool('get_transfer_quote')
    const r = (await t.execute({ destination: 'Atlantis' })) as R
    expect(r.error).toBe(`"Atlantis" matches ${r.matches.length} places; call again with one of these ids or exact names.`)
    expect(r.matches.map((m: R) => m.id)).toEqual(expect.arrayContaining(['atlantis-the-coral', 'atlantis-the-cove', 'atlantis-the-reef', 'atlantis-the-royal']))
    expect(r.matches.every((m: R) => m.airport === 'NAS')).toBe(true)
    // As the card writes a name, and as people type it, with or without its accents: one ride, no choosing.
    for (const destination of ['The Cove at Atlantis', 'the cove at atlantis', 'The Cóve at Atlantis']) {
      expect(((await t.execute({ destination })) as R).pageUrl, destination).toBe(`${SITE}/transfers/atlantis-the-cove`)
    }
    // Part of a name that only one hotel has.
    expect(((await t.execute({ destination: 'Grand Hyatt' })) as R).pageUrl).toBe(`${SITE}/transfers/${HYATT}`)
    const long = (await t.execute({ destination: 'x'.repeat(400) })) as R
    expect(long.error.length).toBeLessThan(400)
    expect(long.error).not.toContain('x'.repeat(61))
    // The booking tool refuses the same way, before touching the cart.
    const { t: start, a } = tool('start_transfer_booking')
    expect(await start.execute({ destination: 'Atlantis', trip_type: 'round_trip', passengers: 2 })).toEqual(r)
    expect(a.calls).toEqual([])
    const booked = (await start.execute({ destination: 'The Cove at Atlantis', trip_type: 'one_way', direction: 'airport_to_hotel', passengers: 2 })) as R
    expect(booked.status).toBe('checkout_opened')
    expect(a.calls[0]).toBe('addTransferQuote:atlantis-the-cove:one_way:2:true')
  })

  test('get_transfer_quote rejects bad inputs with an error object, not a throw', async () => {
    const { t } = tool('get_transfer_quote')
    // A party bigger than the vehicle is told where to go, in the tool's words (the schema does not cap it at 7).
    expect(await t.execute({ destination: HYATT, passengers: 9 })).toEqual({ error: `Parties of 8 or more are quoted by email at ${EMAIL}.` })
    expect(await t.execute({ destination: HYATT, passengers: 0 })).toMatchObject({ error: expect.stringMatching(/between 1 and 7/) })
    expect((t.inputSchema.properties as R).passengers.maximum).toBeUndefined()
    expect(await t.execute({ destination: HYATT, trip_type: 'sideways' })).toMatchObject({ error: expect.stringMatching(/trip_type/) })
    expect(await t.execute({ destination: HYATT, trip_type: 'one_way', direction: 'to the beach' })).toMatchObject({ error: expect.stringMatching(/direction/) })
    expect(await t.execute({})).toMatchObject({ error: expect.stringMatching(/destination is required/) })
  })

  test('no hotel on the ride card is listed as closed', () => {
    expect(DESTINATIONS.filter((d) => d.reopens)).toEqual([])
  })

  test('a closed hotel is flagged once, under closedUntil', async () => {
    // None is closed (above), so one row is given the label for this test only.
    const closed = DESTINATIONS.find((d) => d.id === 'graycliff-hotel')!
    closed.reopens = 'Q1 2027'
    try {
      expect(reopensAhead(closed.reopens, NOW)).toBe('Q1 2027')
      const { t } = tool('get_transfer_quote')
      const r = (await t.execute({ destination: closed.id })) as R
      expect(r.closedUntil).toMatch(new RegExp(`closed until ${closed.reopens}`))
      expect(r.note).toBeUndefined()
      const { t: find } = tool('find_transfer_destination')
      const f = (await find.execute({ query: closed.name })) as R
      expect(f.matches[0].closedUntil).toBeDefined()
      // once that year is behind us the note is stale, not news
      const later = tool('get_transfer_quote', fakeActions({ now: () => new Date('2031-01-01T12:00:00Z') }))
      expect(((await later.t.execute({ destination: closed.id })) as R).closedUntil).toBeUndefined()
    } finally {
      delete closed.reopens
    }
  })

  test('check_transfer_timing accepts only "YYYY-MM-DDTHH:MM" and names the field', async () => {
    const { t } = tool('check_transfer_timing')
    for (const bad of ['2026-09-07', '2026-09-07T14:30Z', '2026-09-07T14:30:00-04:00', 'Oct 10 2026 2:30pm', 'next Friday 2pm']) {
      expect(await t.execute({ arrival_at: bad }), bad).toMatchObject({ error: expect.stringMatching(/^arrival_at must be "YYYY-MM-DDTHH:MM" Nassau time/) })
    }
    expect(await t.execute({ departure_at: '2026-02-31T10:00' })).toMatchObject({ error: expect.stringMatching(/not a real date/) })
    expect(await t.execute({})).toMatchObject({ error: expect.stringMatching(/arrival_at, departure_at or departure_flight_at/) })
  })

  test("the 12-hour rule is judged on Nassau's clock, summer and winter, whatever zone the browser runs in", async () => {
    const { t } = tool('check_transfer_timing')
    const { t: winter } = tool('check_transfer_timing', fakeActions({ now: () => WINTER }))
    for (const tz of ['UTC', 'America/Los_Angeles', 'Europe/Berlin', 'Asia/Tokyo']) {
      process.env.TZ = tz
      // prove the zone switch took: a bare local time must parse differently across zones
      const offset = new Date('2026-09-06T10:00').getTimezoneOffset()
      if (tz === 'Asia/Tokyo') expect(offset).toBe(-540)
      if (tz === 'America/Los_Angeles') expect(offset).toBe(420)
      const onTheLine = (await t.execute({ arrival_at: '2026-09-05T22:00' })) as R
      expect(onTheLine.bookable, `${tz} 22:00`).toBe(true)
      const justInside = (await t.execute({ arrival_at: '2026-09-05T21:59' })) as R
      expect(justInside.bookable, `${tz} 21:59`).toBe(false)
      expect(justInside.earliestBookableLocalTime).toBe('2026-09-05T22:00')
      expect(justInside.alternative).toMatch(/email/)
      const later = (await t.execute({ arrival_at: '2026-09-07T14:30', departure_at: '2026-09-14T09:00' })) as R
      expect(later.bookable).toBe(true)
      // Ten in the morning in December: the same twelve hours, by the winter clock.
      expect(((await winter.execute({ arrival_at: '2026-12-05T22:00' })) as R).bookable, `${tz} winter 22:00`).toBe(true)
      const tooSoon = (await winter.execute({ arrival_at: '2026-12-05T21:59' })) as R
      expect([tooSoon.bookable, tooSoon.earliestBookableLocalTime], `${tz} winter 21:59`).toEqual([false, '2026-12-05T22:00'])
    }
    process.env.TZ = ORIGINAL_TZ
  })

  test('check_transfer_timing derives the pickup from the flight home', async () => {
    const { t } = tool('check_transfer_timing')
    const r = (await t.execute({ departure_flight_at: '2026-10-17T13:30' })) as R
    expect(MIN_PICKUP_LEAD_MIN).toBe(210)
    expect(r.departure.at).toBe('2026-10-17T10:00')
    expect(r.departure.recommendedHotelPickup).toBe('2026-10-17T10:00')
    expect(r.departure.bookable).toBe(true)
    const late = (await t.execute({ departure_at: '2026-10-17T12:00', departure_flight_at: '2026-10-17T13:30' })) as R
    expect(late.departure.at).toBe('2026-10-17T12:00')
    expect(late.departure.warning).toMatch(/less than 3 hours 30 minutes/)
  })

  test('check_transfer_timing works the pickup out for the place when it is given', async () => {
    const { t } = tool('check_transfer_timing')
    // Paradise Island, up to 45 minutes from the airport: 3 hours 45 minutes before the flight.
    const coral = (await t.execute({ departure_flight_at: '2026-12-07T16:30', destination: 'The Coral at Atlantis' })) as R
    expect(coral.departure.recommendedHotelPickup).toBe('2026-12-07T12:45')
    expect(coral.departure.rule).toBe('the pickup for the flight home from The Coral at Atlantis is 3 hours 45 minutes before the flight departs')
    const late = (await t.execute({ departure_at: '2026-12-07T13:00', departure_flight_at: '2026-12-07T16:30', destination: CORAL })) as R
    expect(late.departure.warning).toMatch(/^departure_at leaves less than 3 hours 45 minutes before the flight; 2026-12-07T12:45 is safer/)
    // Cable Beach is close by: the shortest lead, and the same 1 PM pickup is no warning.
    const hyatt = (await t.execute({ departure_at: '2026-12-07T13:00', departure_flight_at: '2026-12-07T16:30', destination: 'grand hyatt' })) as R
    expect(hyatt.departure.recommendedHotelPickup).toBe('2026-12-07T13:00')
    expect(hyatt.departure.warning).toBeUndefined()
    // A name several hotels share is the traveler's to say, never a guess.
    expect(await t.execute({ departure_flight_at: '2026-12-07T16:30', destination: 'Atlantis' })).toMatchObject({ error: expect.stringMatching(/matches \d places/) })
    // No place: the general rule, why it is that long, and where to get one place's own.
    const none = (await t.execute({ departure_flight_at: '2026-12-07T16:30' })) as R
    expect(none.departure.recommendedHotelPickup).toBe('2026-12-07T13:00')
    expect(none.departure.rule).toBe("the pickup for the flight home is 3 hours 30 minutes before the flight departs, or up to 3 hours 45 minutes from places farther from the airport: the drive plus 3 hours there, because flights to the United States clear US customs in Nassau; check_transfer_timing with a destination, or get_transfer_quote, gives that place's own pickup time")
    expect(PICKUP_RULE).toBe(none.departure.rule)
    expect(PICKUP_RULE.length).toBeLessThan(400)
    // A hotel that cannot be found is an error, never a guess.
    expect(await t.execute({ departure_flight_at: '2026-12-07T16:30', destination: 'zzqx nowhere' })).toMatchObject({ error: expect.stringMatching(/No hotel matches/) })
    // Without a flight time the hotel is not needed and not checked.
    expect(((await t.execute({ arrival_at: '2026-12-03T16:06', destination: 'zzqx nowhere' })) as R).arrival.at).toBe('2026-12-03T16:06')
  })

  test('start_transfer_booking fills the cart, patches the legs, navigates, and never pays', async () => {
    const { t, a } = tool('start_transfer_booking')
    const r = (await t.execute({ destination: HYATT, trip_type: 'round_trip', passengers: 3, arrival_at: '2026-10-10T14:30', arrival_flight: 'aa 1234', departure_at: '2026-10-17T10:00', departure_flight: 'AA4321' })) as R
    expect(r.status).toBe('checkout_opened')
    expect(a.calls).toEqual([
      `addTransferQuote:${HYATT}:round_trip:3:true`,
      'updateTransferItem:item-1:{"arrivalAt":"2026-10-10T14:30","arrivalFlight":"AA1234","departureAt":"2026-10-17T10:00","departureFlight":"AA4321"}',
      'onBookingStarted:start_transfer_booking',
      'navigate:/transfers/checkout',
    ])
    expect(r.prefilled).toEqual(['arrivalAt', 'arrivalFlight', 'departureAt', 'departureFlight'])
    expect(r.ride.airport).toBe('Lynden Pindling International Airport (NAS)')
    expect(JSON.stringify(r)).not.toMatch(/card number|stripe/i)
  })

  test('start_transfer_booking refuses a pickup inside the window before touching the cart', async () => {
    const { t, a } = tool('start_transfer_booking')
    const r = await t.execute({ destination: HYATT, trip_type: 'one_way', passengers: 2, direction: 'airport_to_hotel', arrival_at: '2026-09-05T18:00' })
    expect(r).toMatchObject({ error: expect.stringMatching(/12-hour.*2026-09-05T22:00 Nassau time/) })
    expect(a.calls).toEqual([])
  })

  test('start_transfer_booking requires trip_type and, for a one-way, a direction', async () => {
    const { t, a } = tool('start_transfer_booking')
    expect(await t.execute({ destination: HYATT, passengers: 2 })).toMatchObject({ error: expect.stringMatching(/trip_type is required/) })
    expect(await t.execute({ destination: HYATT, trip_type: '', passengers: 2 })).toMatchObject({ error: expect.stringMatching(/trip_type is required/) })
    expect(await t.execute({ destination: HYATT, trip_type: 'one_way', passengers: 2 })).toMatchObject({ error: expect.stringMatching(/direction is required/) })
    expect(await t.execute({ destination: HYATT, trip_type: 'one_way', passengers: 2, direction: 'northbound' })).toMatchObject({ error: expect.stringMatching(/direction must be/) })
    expect(a.calls).toEqual([])
  })

  test('a one-way carries only the legs its direction allows', async () => {
    const { t, a } = tool('start_transfer_booking')
    // hotel_to_airport: a departure leg, no arrival leg
    const ok = (await t.execute({ destination: HYATT, trip_type: 'one_way', passengers: 1, direction: 'hotel_to_airport', departure_at: '2026-10-17T10:00', departure_flight: 'AA4321' })) as R
    expect(ok.status).toBe('checkout_opened')
    expect(a.calls[0]).toBe(`addTransferQuote:${HYATT}:one_way:1:false`)
    expect(a.calls[1]).toBe('updateTransferItem:item-1:{"departureAt":"2026-10-17T10:00","departureFlight":"AA4321"}')
    const stray = fakeActions()
    const { t: t2 } = tool('start_transfer_booking', stray)
    expect(await t2.execute({ destination: HYATT, trip_type: 'one_way', passengers: 1, direction: 'hotel_to_airport', arrival_at: '2026-10-10T14:30', arrival_flight: 'AA1234' })).toMatchObject({ error: expect.stringMatching(/no arrival leg/) })
    expect(await t2.execute({ destination: HYATT, trip_type: 'one_way', passengers: 1, direction: 'airport_to_hotel', departure_flight: 'AA4321' })).toMatchObject({ error: expect.stringMatching(/no departure leg/) })
    expect(stray.calls).toEqual([])
  })

  test('start_transfer_booking rejects loose leg times and a return before the arrival', async () => {
    const { t, a } = tool('start_transfer_booking')
    expect(await t.execute({ destination: HYATT, trip_type: 'round_trip', passengers: 2, arrival_at: '2026-10-10' })).toMatchObject({ error: expect.stringMatching(/arrival_at must be/) })
    expect(await t.execute({ destination: HYATT, trip_type: 'round_trip', passengers: 2, arrival_at: '2026-10-10T14:30Z' })).toMatchObject({ error: expect.stringMatching(/arrival_at must be/) })
    expect(await t.execute({ destination: HYATT, trip_type: 'round_trip', passengers: 2, departure_at: '2026-10-17T10:00:00-04:00' })).toMatchObject({ error: expect.stringMatching(/departure_at must be/) })
    expect(await t.execute({ destination: HYATT, trip_type: 'round_trip', passengers: 2, arrival_at: '2026-10-17T14:30', departure_at: '2026-10-10T10:00' })).toMatchObject({ error: expect.stringMatching(/must be after arrival_at/) })
    expect(a.calls).toEqual([])
  })

  test("start_transfer_booking sets the departure pickup from the flight home when only that is known, by the place's area", async () => {
    const { t, a } = tool('start_transfer_booking')
    // Paradise Island, up to 45 minutes away: 3 hours 45 minutes before the flight.
    const r = (await t.execute({ destination: CORAL, trip_type: 'round_trip', passengers: 2, arrival_at: '2026-10-10T14:30', departure_flight_at: '2026-10-17T13:30', departure_flight: 'AA4321' })) as R
    expect(r.status).toBe('checkout_opened')
    // The flight time itself is kept with the ride, for the booking's record (lib/ride-times).
    expect(a.calls[1]).toBe('updateTransferItem:item-1:{"arrivalAt":"2026-10-10T14:30","departureAt":"2026-10-17T09:45","departureFlight":"AA4321","departureFlightAt":"2026-10-17T13:30"}')
    expect(r.departurePickupSet).toMatch(/2026-10-17T09:45, 3 hours 45 minutes before the 2026-10-17T13:30 flight/)
    // Cable Beach and the cruise port are nearer: 3½ hours.
    for (const destination of [HYATT, PORT]) {
      const near = (await tool('start_transfer_booking').t.execute({ destination, trip_type: 'one_way', direction: 'hotel_to_airport', passengers: 2, departure_flight_at: '2026-12-07T16:30', departure_flight: 'B6922' })) as R
      expect(near.departurePickupSet, destination).toMatch(/^2026-12-07T13:00, 3 hours 30 minutes before the 2026-12-07T16:30 flight/)
    }
  })

  test('start_transfer_booking keeps a flight time only when it fits the pickup, and never refuses over one', async () => {
    // A pickup of the agent's own, earlier than ours, with the flight: both kept.
    const own = tool('start_transfer_booking')
    expect((await own.t.execute({ destination: HYATT, trip_type: 'round_trip', passengers: 2, arrival_at: '2026-10-10T14:30', departure_at: '2026-10-17T09:00', departure_flight_at: '2026-10-17T13:30', departure_flight: 'AA4321' }) as R).status).toBe('checkout_opened')
    expect(own.a.calls[1]).toBe('updateTransferItem:item-1:{"arrivalAt":"2026-10-10T14:30","departureAt":"2026-10-17T09:00","departureFlight":"AA4321","departureFlightAt":"2026-10-17T13:30"}')
    // A pickup after the flight, or a flight half a day after the pickup: the ride is still booked as asked, without the flight time.
    for (const [pickup, flight] of [['2026-10-17T14:00', '2026-10-17T13:30'], ['2026-10-17T00:30', '2026-10-17T13:30']]) {
      const x = tool('start_transfer_booking')
      expect((await x.t.execute({ destination: HYATT, trip_type: 'round_trip', passengers: 2, arrival_at: '2026-10-10T14:30', departure_at: pickup, departure_flight_at: flight, departure_flight: 'AA4321' }) as R).status).toBe('checkout_opened')
      expect(x.a.calls[1]).toBe(`updateTransferItem:item-1:{"arrivalAt":"2026-10-10T14:30","departureAt":"${pickup}","departureFlight":"AA4321"}`)
    }
    // Without a flight time, only what was given.
    const none = tool('start_transfer_booking')
    const r = (await none.t.execute({ destination: HYATT, trip_type: 'round_trip', passengers: 3, arrival_at: '2026-10-10T14:30', arrival_flight: 'aa 1234', departure_at: '2026-10-17T10:00', departure_flight: 'AA4321' })) as R
    expect(none.a.calls[1]).toBe('updateTransferItem:item-1:{"arrivalAt":"2026-10-10T14:30","arrivalFlight":"AA1234","departureAt":"2026-10-17T10:00","departureFlight":"AA4321"}')
    expect(r.prefilled).toEqual(['arrivalAt', 'arrivalFlight', 'departureAt', 'departureFlight'])
  })

  test('both start tools refuse to touch the cart while a payment is being confirmed', async () => {
    const a = fakeActions({ paymentInFlight: () => true })
    const tools = buildWebMcpTools(a)
    const xfer = tools.find((x) => x.name === 'start_transfer_booking')!
    const tour = tools.find((x) => x.name === 'start_tour_booking')!
    expect(await xfer.execute({ destination: HYATT, trip_type: 'round_trip', passengers: 2 })).toMatchObject({ error: expect.stringMatching(/payment is being confirmed/) })
    expect(await tour.execute({ tour: SIGHTS, guests: 2 })).toMatchObject({ error: expect.stringMatching(/payment is being confirmed/) })
    expect(a.calls).toEqual([])
  })

  test('list_tours is compact, and each row says where the tour picks up, what its price covers and what one more guest adds', async () => {
    const { t: list } = tool('list_tours')
    const all = (await list.execute({})) as R
    // A tour sold from one region names it in priceUnit; where it goes is in its title (get_tour has the rest). A row also
    // says what the tour is, its category, the smallest party it runs for, its ages, that it is private, and its page: an
    // assistant can recommend and link from the list alone.
    expect(all.tours[0]).toEqual({
      slug: SIGHTS, title: 'Nassau Sightseeing Tour', summary: sights.description, category: 'Culture',
      duration: '2 hrs', fromPriceUsd: 180, priceUnit: `up to 5 people, pickup in ${REGION}`, extraGuests: 'each guest after 5 adds $35 to $36, up to 12 in all',
      pickup: 'hotel or villa, Nassau airport or the Nassau Cruise Port',
      minGuests: 1, ages: null, private: true, url: `${SITE}/experience/${SIGHTS}`,
    })
    // Where each picks up, read from its own pickup line: the ride to the dolphins starts at a hotel or villa only, and
    // a tour with no pickup line (the made-up ones) is given none.
    expect(all.tours.find((x: R) => x.slug === getSlug(byId(204))).pickup).toBe('hotel or villa only')
    expect(byId(204).fromHotel).toBe('Pickup at hotels and villas in Nassau, on Cable Beach and on Paradise Island.')
    expect(all.tours.find((x: R) => x.slug === 'sunset-at-the-cafe-test').pickup).toBeUndefined()
    // The range is worked from the prices checkout charges: every guest past the five, to twelve.
    const steps = Array.from({ length: 7 }, (_, i) => tourPrice(sights.pricing, 6 + i, 'nassau') - tourPrice(sights.pricing, 5 + i, 'nassau'))
    expect([Math.min(...steps), Math.max(...steps)]).toEqual([35, 36])
    expect(extraTourGuestUsd(sights.pricing, 'nassau')).toBe('$35 to $36')
    expect(all.tours.find((x: R) => x.slug === getSlug(flamingos))).toMatchObject({ title: 'Nassau Tour with Flamingos & Fish Fry', duration: '5 hrs', fromPriceUsd: 299, priceUnit: `up to 7 people, pickup in ${REGION}`, extraGuests: 'each guest after 7 adds $35 to $36, up to 12 in all', private: true })
    // A tour priced by the head has no group to outgrow.
    expect(all.tours.find((x: R) => x.slug === 'sunset-at-the-cafe-test')).toMatchObject({ priceUnit: `per person, pickup in ${REGION}` })
    expect(all.tours.find((x: R) => x.slug === 'sunset-at-the-cafe-test').extraGuests).toBeUndefined()
    // Every row with its own page.
    for (const row of all.tours as R[]) expect(row.url).toBe(`${SITE}/experience/${row.slug}`)
    expect(JSON.stringify(all).length).toBeLessThan(6000)
    // A card sold from several regions keeps its area and says it is priced by area; only a package says its kind.
    expect(tourRow(TWO_REGION_TOUR, SITE)).toMatchObject({ slug: 'made-up-two-region-boat-day', title: 'Made-up Two-Region Boat Day', area: 'Nassau, New Providence', duration: '2 hrs', fromPriceUsd: TWO_REGION_TOUR.price, priceUnit: 'up to 4 people, priced by pickup area' })
    expect(tourRow(PACKAGE, SITE)).toMatchObject({ kind: 'package', priceUnit: `up to 7 people, pickup in ${REGION}` })
    expect(tourRow(GROUP_TOUR, SITE)).toMatchObject({ area: 'Nassau, New Providence', priceUnit: 'up to 4 people' })
  })

  test('list_tours filters honestly, and clips with a hint', async () => {
    const { t: list } = tool('list_tours')
    const all = (await list.execute({})) as R
    expect(onSale.length).toBe(15)
    expect(all.count).toBe(15)
    expect(all.tours.length).toBe(12)
    expect(all.more).toBe(true)
    expect(all.hint).toBe('3 more; filter by query or area')
    // Each row carries its own url, so the list gives no prefix to build one from.
    expect(all.urlPrefix).toBeUndefined()
    // area is where the traveler is staying: the tours that pick up there, whatever the place is called (a town, an
    // area, a beach, a hotel, the cruise port), though none of them goes to the hotel.
    const soldIn = (zone: Parameters<typeof zoneSells>[1]) => onSale.filter((e) => zoneSells(e.pricing, zone)).map(getSlug)
    for (const area of ['Nassau', 'Paradise Island', 'Grand Hyatt', 'The Island House', 'a villa in Lyford Cay', 'Coral Harbour', 'Coral Harbor', 'Cabbage Beach', 'downtown']) {
      const r = (await list.execute({ area })) as R
      expect(r.pickupArea, area).toBe(REGION)
      expect(r.tours.map((x: R) => x.slug), area).toEqual(soldIn('nassau').slice(0, 12))
      expect(r.count, area).toBe(soldIn('nassau').length)
      expect(r.more, area).toBe(true)
      expect(r.note, area).toBeUndefined()
    }
    // At the cruise port or the airport, only the tours whose own pickup line names it: the three real ones that do, and
    // neither the ride to the dolphins nor a made-up tour with no pickup line.
    for (const [area, picks] of [['the cruise port', picksUpAtPort], ['Nassau airport', picksUpAtAirport]] as const) {
      const r = (await list.execute({ area })) as R
      expect(r.pickupArea, area).toBe(REGION)
      expect(r.tours.map((x: R) => x.slug), area).toEqual(onSale.filter((e) => zoneSells(e.pricing, 'nassau') && picks(e)).map(getSlug))
      expect(r.tours.map((x: R) => x.slug), area).toEqual([SIGHTS, getSlug(flamingos), getSlug(halfDay)])
      expect(r.note, area).toMatch(/^Ride to the Dolphins and Back starts at a hotel or villa only, not at /)
    }
    // A region's own tours, and not one booked from another region: the made-up kayak morning is booked from the
    // made-up east coast, so a traveler in Nassau is not offered it, and one staying at the east coast's lodge is.
    expect(((await list.execute({ query: 'kayak' })) as R).tours.map((x: R) => x.slug)).toEqual(['cafe-kayak-morning-test'])
    expect(((await list.execute({ query: 'kayak', area: 'Nassau' })) as R).count).toBe(0)
    expect(((await list.execute({ query: 'kayak', area: MADE_UP.lodge })) as R).tours.map((x: R) => x.slug)).toEqual(['cafe-kayak-morning-test'])
    // Text that names no pickup region matches where tours go, each saying where it picks up.
    const clifton = (await list.execute({ area: 'Clifton' })) as R
    expect(clifton.pickupArea).toBeUndefined()
    expect(clifton.tours.map((x: R) => [x.slug, x.priceUnit])).toEqual([['cafe-kayak-morning-test', 'per person, pickup in Test East Coast']])
    expect(clifton.hint).toBeUndefined()
    // No tour goes to another island, or picks up there: the traveler is told who to ask.
    for (const area of ['Exuma', 'Harbour Island', 'Harbor Island', 'Rose Island']) {
      const r = (await list.execute({ area })) as R
      expect([r.count, r.hint], area).toEqual([0, `Our tours pick up in Nassau and Paradise Island only. From another island the traveler can ask by email at ${EMAIL}.`])
    }
    // A place nobody can put anywhere never reads as "no tours".
    const unknown = (await list.execute({ area: 'Villa Zed' })) as R
    expect([unknown.count, unknown.hint]).toEqual([0, '"Villa Zed" names no area we know. Our tours pick up in Nassau and Paradise Island; leave area out to see all 15.'])
    // stop words do not widen the search
    const fl = (await list.execute({ query: 'flamingos tour' })) as R
    expect(fl.tours.map((x: R) => x.slug)).toEqual([getSlug(flamingos)])
    expect(((await list.execute({ query: 'tours' })) as R).count).toBe(onSale.length)
    expect(((await list.execute({ query: 'tours in The Bahamas' })) as R).count).toBe(onSale.length)
    // Every keyword the field offers as an example finds a tour.
    const examples = String((list.inputSchema.properties as R).query.description).match(/"[^"]+"/g)!.map((s) => s.slice(1, -1))
    expect(examples).toEqual(['flamingos', 'beaches', 'staircase'])
    for (const query of examples) expect(((await list.execute({ query })) as R).count, query).toBeGreaterThan(0)
  })

  test('get_tour quotes one total per party and says what it covers', async () => {
    await withTours([GROUP_TOUR, PER_PERSON_TOUR], async () => {
      const { t: get } = tool('get_tour')
      // One price for the group, whatever the pickup: a made-up group card, $200 for up to 4.
      const group = GROUP_TOUR
      const r = (await get.execute({ tour: group.title, guests: 4 })) as R
      expect(r.priceForParty.priceUsd).toBe(tourPrice(group.pricing, 4))
      expect(r.priceUsd).toBeUndefined()
      expect(r.fromPriceUsd).toBe(group.price)
      expect(r.url).toContain(`/experience/${getSlug(group)}`)
      expect(r.earliestDate).toBe('2026-09-06')
      expect(r.bookingNotice).toMatch(/midnight Nassau time.*2026-09-06/)
      // over the flat-rate tier the text says so
      const over = (await get.execute({ tour: group.title, guests: group.pricing.tierMax + 2 })) as R
      expect(over.priceForParty.covers).toMatch(/extra guests at a per-person rate/)
      const within = (await get.execute({ tour: group.title, guests: group.pricing.tierMax })) as R
      expect(within.priceForParty.covers).toMatch(new RegExp(`flat rate that covers up to ${group.pricing.tierMax}`))
      // a per-person tour never claims a flat rate, and gives the per-guest figure when it divides evenly
      const pp = PER_PERSON_TOUR
      const p = (await get.execute({ tour: getSlug(pp), guests: 2 })) as R
      expect(p.priceForParty.covers).toBe('total for 2 guests')
      expect(p.priceForParty.perGuestUsd).toBe(perTravelerPrice(pp.pricing, 2) ?? undefined)
    })
  })

  test("get_tour prices a tour for its group: one total up to the group's size, and what each guest past it adds", async () => {
    const { t: get } = tool('get_tour')
    const ask = async (guests: number, pickup_hotel?: string) => ((await get.execute({ tour: SIGHTS, guests, ...(pickup_hotel ? { pickup_hotel } : {}) })) as R).priceForParty
    // No pickup: sold from one region only, so that region's price is THE price, not a "from", and the answer says
    // where it picks up. $150 to our partner: (150 x 1.15 + 0.30) / 0.963 = 179.44, rounded up to $180.
    expect(await ask(2)).toEqual({ guests: 2, pickupArea: REGION, priceUsd: 180, covers: `total for 2 guests picked up in ${REGION}, the only region it picks up in, one price for a group of up to 5; staying elsewhere it is not booked online (give pickup_hotel to check)` })
    expect((await ask(2)).priceUsd).toBe(tourPrice(sights.pricing, 2, 'nassau'))
    // Five pay what two pay; the sixth adds a little, and the words say how much.
    expect(await ask(5, 'Grand Hyatt Baha Mar')).toEqual({ guests: 5, pickupArea: REGION, priceUsd: 180, covers: `total for 5 guests picked up in ${REGION}, one price for a group of up to 5` })
    expect(await ask(6, 'Grand Hyatt Baha Mar')).toEqual({ guests: 6, pickupArea: REGION, priceUsd: 216, covers: `total for 6 guests picked up in ${REGION}: the price covers a group of up to 5, and each guest after that adds $35 to $36` })
    expect((await ask(12)).priceUsd).toBe(tourPrice(sights.pricing, 12, 'nassau'))
  })

  test('get_tour prices a per-person tour by the head, from its one region (made up: no real tour is priced so)', async () => {
    const { t: get } = tool('get_tour')
    const cafe = byId(906)
    const from = (await get.execute({ tour: getSlug(cafe), guests: 2 })) as R
    expect(from.priceUnit).toBe(`per person, pickup in ${REGION}`)
    // 2 guests at $40: (80 x 1.15 + 0.30) / 0.963 = 95.85, rounded up to $96.
    expect(from.priceForParty).toEqual({ guests: 2, pickupArea: REGION, priceUsd: 96, covers: `total for 2 guests picked up in ${REGION}, the only region it picks up in; staying elsewhere it is not booked online (give pickup_hotel to check)` })
    const there = (await get.execute({ tour: getSlug(cafe), guests: 2, pickup_hotel: 'The Coral at Atlantis' })) as R
    expect(there.priceForParty).toEqual({ guests: 2, pickupArea: REGION, priceUsd: tourPrice(cafe.pricing, 2, 'nassau'), covers: `total for 2 guests picked up in ${REGION}` })
  })

  test('tour names resolve the way people type them', async () => {
    const { t: get } = tool('get_tour')
    expect(((await get.execute({ tour: 'fish fry' })) as R).slug).toBe(getSlug(flamingos))
    expect(((await get.execute({ tour: 'Flamingoes and conch' })) as R).slug).toBe(getSlug(flamingos))
    expect(((await get.execute({ tour: 'half day private driver' })) as R).slug).toBe(getSlug(halfDay))
    expect(((await get.execute({ tour: 'Nassau Sightseeing' })) as R).slug).toBe(SIGHTS)
    // "Nassau" opens two titles: both come back, and neither is guessed.
    const both = (await get.execute({ tour: 'Nassau tour' })) as R
    expect(both.error).toBe('"Nassau tour" matches 2 tours; call again with one slug.')
    expect(both.matches).toEqual([{ slug: SIGHTS, title: 'Nassau Sightseeing Tour' }, { slug: getSlug(flamingos), title: 'Nassau Tour with Flamingos & Fish Fry' }])
    expect(await get.execute({ tour: 'the tour' })).toMatchObject({ error: expect.stringMatching(/too general/) })
    expect(await get.execute({ tour: 'submarine' })).toMatchObject({ error: expect.stringMatching(/No tour matches/) })
  })

  test('a title typed without its accents finds the tour', async () => {
    // People type cafe for café. No real title carries an accent, so the titles here are the made-up ones (905 to 907).
    const { t: get } = tool('get_tour')
    expect(((await get.execute({ tour: 'Cafe kayak' })) as R).slug).toBe('cafe-kayak-morning-test')
    // "Cafe" is in two titles; the one that starts with it wins.
    expect(((await get.execute({ tour: 'Cafe' })) as R).slug).toBe('cafe-kayak-morning-test')
    expect(((await get.execute({ tour: 'Sunset at the Cafe' })) as R).slug).toBe('sunset-at-the-cafe-test')
    // An exact title typed without its accents is that tour.
    expect(((await get.execute({ tour: 'Creme, Rose & Cabana Beach Day (test)' })) as R).slug).toBe('creme-rose-and-cabana-beach-day-test')
  })

  test('start_tour_booking adds the tour with guests and date and opens /checkout', async () => {
    const { t, a } = tool('start_tour_booking')
    const r = (await t.execute({ tour: SIGHTS, guests: 2, date: '2026-10-12', pickup_hotel: 'The Coral at Atlantis' })) as R
    expect(r.status).toBe('checkout_opened')
    expect(r.priceForParty.priceUsd).toBe(tourPrice(sights.pricing, 2, 'nassau'))
    expect(a.calls).toEqual(['addTour:201:2:2026-10-12:The Coral at Atlantis', 'onBookingStarted:start_tour_booking', 'navigate:/checkout'])
  })

  test('start_tour_booking enforces the date rules before touching the cart', async () => {
    const { t, a } = tool('start_tour_booking')
    expect(await t.execute({ tour: SIGHTS, guests: 2, date: '12/10/2026' })).toMatchObject({ error: expect.stringMatching(/YYYY-MM-DD/) })
    expect(await t.execute({ tour: SIGHTS, guests: 2, date: '2026-09-05' })).toMatchObject({ error: expect.stringMatching(/midnight Nassau time; the earliest date is 2026-09-06/) })
    expect(await t.execute({ tour: SIGHTS, guests: 2, date: '2026-09-01' })).toMatchObject({ error: expect.stringMatching(/earliest date/) })
    expect(await t.execute({ tour: SIGHTS, guests: 2, date: '2026-02-30' })).toMatchObject({ error: expect.stringMatching(/earliest date/) })
    expect(a.calls).toEqual([])
    const ok = (await t.execute({ tour: SIGHTS, guests: 2, date: '2026-09-07' })) as R
    expect(ok.status).toBe('checkout_opened')
  })

  test('start_tour_booking tells the truth when the cart refuses or evicts', async () => {
    const refused = fakeActions({ addTour: () => ({ added: false, reason: 'With it, your day would come to 9 hrs, past the 8 hours one day can hold.' }) })
    const { t } = tool('start_tour_booking', refused)
    const r = (await t.execute({ tour: getSlug(flamingos), guests: 2 })) as R
    expect(r.error).toMatch(/past the 8 hours.*Remove the other tour/)
    expect(refused.calls).toEqual([])
    const evicting = fakeActions({ addTour: () => ({ added: true, replaced: ['Private Driver for Half a Day'], sharedWith: [] }) })
    const { t: t2 } = tool('start_tour_booking', evicting)
    const r2 = (await t2.execute({ tour: SIGHTS, guests: 2 })) as R
    expect(r2.status).toBe('checkout_opened')
    expect(r2.replaced).toEqual(['Private Driver for Half a Day'])
    expect(r2.replacedWhy).toMatch(/removed/)
  })

  test('registerWebMcpTools registers every tool and converts throws into error objects', async () => {
    const registered: { name: string; execute: (i: Record<string, unknown>) => Promise<unknown> }[] = []
    const mc = { registerTool: vi.fn((t: { name: string; execute: (i: Record<string, unknown>) => Promise<unknown> }) => { registered.push(t) }) }
    const tools = buildWebMcpTools(fakeActions())
    tools[0].execute = async () => { throw new Error('boom') }
    expect(registerWebMcpTools(mc, tools)).toBe(7)
    expect(await registered[0].execute({})).toEqual({ error: 'boom' })
  })
})

describe('the catalogue (why the per-person, package, flat and multi-region cases above are made up)', () => {
  test('three tours, each one price for its group from the one pickup region; none is a package, runs only for two or more, or is paused', async () => {
    // The real catalogue and regions, without this file's made-up ones.
    const { CATALOG } = await vi.importActual<typeof import('../../lib/catalogue')>('../../lib/catalogue')
    const { TOUR_ZONES } = await vi.importActual<typeof import('../../lib/tour-zones')>('../../lib/tour-zones')
    expect(TOUR_ZONES).toEqual(['nassau'])
    expect(CATALOG.map((e) => [e.id, e.pricing.mode, e.pricing.tierMax])).toEqual([[201, 'group', 5], [202, 'group', 7], [203, 'group', 7], [204, 'group', 7]])
    for (const e of CATALOG) {
      expect(e.kind, e.title).toBe('single')
      expect(zonesSold(e.pricing), e.title).toEqual(['nassau'])
      expect(e.minGuests ?? 1, e.title).toBe(1)
    }
    expect(onSale).toEqual(experiences)
  })
})

describe('addTourToCart against the real store', () => {
  const packageDay = PACKAGE     // made up: a package bundling 201 and 203
  const s = () => useCartStore.getState()
  beforeEach(() => s().clearCart())

  test('reports a refusal and leaves the cart alone', () => {
    // 5 hours and 4 are 9, past the 8 one day can hold.
    s().addItem(flamingos)
    const r = addTourToCart(s, halfDay, 2, '2026-10-12')
    expect(r.added).toBe(false)
    expect(r.reason).toBeTruthy()
    expect(s().items.map((i) => i.id)).toEqual([flamingos.id])
  })

  test('reports what a package evicted', () => {
    s().addItem(sights)
    const r = addTourToCart(s, packageDay, 3, '2026-10-12', 'The Coral at Atlantis')
    expect(r).toMatchObject({ added: true, replaced: [sights.title], sharedWith: [] })
    expect(s().items.map((i) => i.id)).toEqual([packageDay.id])
    expect(s().items[0]).toMatchObject({ travelers: 3, date: '2026-10-12' })
    expect(s().pickup).toBe('The Coral at Atlantis')
  })

  test('applies the date and party to every line, as checkout does', () => {
    s().addItem(sights)
    s().updateTravelers(sights.id, 1)
    const r = addTourToCart(s, halfDay, 4, '2026-10-12')
    expect(r).toMatchObject({ added: true, replaced: [], sharedWith: [sights.title] })
    expect(s().items).toHaveLength(2)
    for (const i of s().items) expect(i).toMatchObject({ travelers: 4, date: '2026-10-12' })
  })

  test('the tool wired to the real store never reports a checkout it did not fill', async () => {
    s().addItem(flamingos)
    const a = fakeActions({ addTour: (exp, guests, date, hotel) => addTourToCart(s, exp, guests, date, hotel) })
    const { t } = tool('start_tour_booking', a)
    const r = (await t.execute({ tour: getSlug(halfDay), guests: 2, date: '2026-10-12' })) as R
    expect(r.error).toMatch(/Remove the other tour/)
    expect(a.calls).toEqual([])
    expect(s().items.map((i) => i.id)).toEqual([flamingos.id])
  })
})

describe('tours priced by where the traveler is staying', () => {
  const s = () => useCartStore.getState()
  beforeEach(() => s().clearCart())

  test('get_tour with no pickup lists every area and says its number is only the lowest', async () => {
    const { t } = tool('get_tour')
    const r = (await t.execute({ tour: SIGHTS, guests: 2 })) as R
    // A made-up group card sold from two regions: $200 for up to 4 from Nassau, $150 from the made-up east coast.
    const two = (await withTours([TWO_REGION_TOUR], () => t.execute({ tour: getSlug(TWO_REGION_TOUR), guests: 2 }))) as R
    // One region: its price is the only one (no "from", no list of areas), and the unit names the region.
    expect(r.priceUnit).toBe(`up to 5 people, pickup in ${REGION}`)
    expect(r.priceForParty).toMatchObject({ guests: 2, pickupArea: REGION, priceUsd: 180 })
    expect(r.priceForParty.priceIsFrom).toBeUndefined()
    expect(r.priceForParty.pricesByArea).toBeUndefined()
    // (200 x 1.15 + 0.30) / 0.963 = 239.15 -> $240; (150 x 1.15 + 0.30) / 0.963 = 179.44 -> $180, the lowest.
    expect(two.priceUnit).toBe('up to 4 people, priced by pickup area')
    expect(two.priceForParty).toMatchObject({ guests: 2, priceUsd: 180, priceIsFrom: true })
    expect(two.priceForParty.pricesByArea).toEqual([{ area: REGION, priceUsd: 240 }, { area: 'Test East Coast', priceUsd: 180 }])
  })

  test('get_tour with a pickup quotes that area, the price checkout charges from there', async () => {
    const { t } = tool('get_tour')
    await withTours([TWO_REGION_TOUR], async () => {
      const slug = getSlug(TWO_REGION_TOUR)
      const hotel = (await t.execute({ tour: slug, guests: 2, pickup_hotel: 'The Coral at Atlantis' })) as R
      expect(hotel.priceForParty).toEqual({ guests: 2, pickupArea: REGION, priceUsd: tourPrice(TWO_REGION_TOUR.pricing, 2, 'nassau'), covers: `total for 2 guests picked up in ${REGION}; this tour is priced by pickup area` })
      const lodge = (await t.execute({ tour: slug, guests: 2, pickup_hotel: MADE_UP.lodge })) as R
      expect(lodge.priceForParty).toMatchObject({ pickupArea: 'Test East Coast', priceUsd: 180 })
    })
    const area = (await t.execute({ tour: SIGHTS, guests: 6, pickup_hotel: 'a villa in Lyford Cay' })) as R
    expect(area.priceForParty).toMatchObject({ pickupArea: REGION, priceUsd: tourPrice(sights.pricing, 6, 'nassau') })
    // Exuma is in no pickup region: checkout would refuse the tour for it, so there is no price to quote, only where
    // it IS booked from (never Nassau's price beside a stay on Exuma).
    const exuma = (await t.execute({ tour: SIGHTS, guests: 2, pickup_hotel: 'a villa in Exuma' })) as R
    expect(exuma.priceForParty).toEqual({ guests: 2, bookableOnline: false, covers: `Nassau Sightseeing Tour is not booked online for a pickup there; online it is booked only for pickups in Nassau and Paradise Island. The traveler can write to ${EMAIL} for a price.` })
    expect(exuma.priceForParty.priceUsd).toBeUndefined()
  })

  test("a tour not booked from the traveler's area is never quoted or put in the cart (a Nassau tour from the made-up east coast)", async () => {
    const SAY = `Nassau Sightseeing Tour is not booked online for a pickup in Test East Coast; online it is booked only for pickups in Nassau and Paradise Island. The traveler can write to ${EMAIL} for a price, or offer another tour from list_tours.`
    const { t } = tool('get_tour')
    const r = (await t.execute({ tour: SIGHTS, guests: 4, pickup_hotel: MADE_UP.lodge })) as R
    expect(r.priceForParty).toEqual({ guests: 4, pickupArea: 'Test East Coast', bookableOnline: false, covers: SAY })
    // From the area it is sold from, its price there.
    const sold = (await t.execute({ tour: SIGHTS, guests: 4, pickup_hotel: 'a villa in Cable Beach' })) as R
    expect(sold.priceForParty).toMatchObject({ pickupArea: REGION, priceUsd: 180 })
    const { t: start, a } = tool('start_tour_booking')
    expect(await start.execute({ tour: SIGHTS, guests: 4, date: '2026-12-10', pickup_hotel: MADE_UP.lodge })).toEqual({ error: SAY })
    expect(a.calls).toEqual([])
  })

  test('a pickup on another island is refused before the cart, as checkout would; the airport, the port and an unplaced villa go on', async () => {
    const SAY = `Nassau Sightseeing Tour is not booked online for a pickup there; online it is booked only for pickups in Nassau and Paradise Island. The traveler can write to ${EMAIL} for a price.`
    const { t: start, a } = tool('start_tour_booking')
    for (const off of ['a villa in Exuma', 'Sandals Emerald Bay, Great Exuma', 'Freeport, Grand Bahama', 'Rose Island', 'Harbor Island']) {
      expect(await start.execute({ tour: SIGHTS, guests: 2, date: '2026-12-12', pickup_hotel: off }), off).toEqual({ error: SAY })
    }
    expect(a.calls).toEqual([])
    // get_tour says the same for the same pickup.
    const { t: get } = tool('get_tour')
    expect(((await get.execute({ tour: SIGHTS, guests: 2, pickup_hotel: 'a villa in Exuma' })) as R).priceForParty).toEqual({ guests: 2, bookableOnline: false, covers: SAY })
    // The airport and the cruise port, by the names people use, are pickup places in the region.
    for (const [said, place] of [['Nassau airport', 'Lynden Pindling International Airport (NAS)'], ['the cruise port', 'Nassau Cruise Port (Prince George Wharf)']]) {
      const r = (await start.execute({ tour: SIGHTS, guests: 2, date: '2026-12-12', pickup_hotel: said })) as R
      expect([r.status, r.pickupHotel, r.priceForParty.pickupArea], said).toEqual(['checkout_opened', place, REGION])
    }
    // A name we cannot place goes on, quoted the region's price: checkout asks the traveler which area it is in.
    const { t: start2 } = tool('start_tour_booking')
    const villa = (await start2.execute({ tour: SIGHTS, guests: 2, date: '2026-12-12', pickup_hotel: 'Villa Zed' })) as R
    expect(villa.status).toBe('checkout_opened')
    expect(villa.priceForParty).toEqual({ guests: 2, pickupArea: REGION, priceUsd: tourPrice(sights.pricing, 2, 'nassau'), covers: `total for 2 guests picked up in ${REGION}, the only region it picks up in, one price for a group of up to 5; the pickup names no area we know, so checkout asks the traveler which area it is in; outside this region it is not booked online` })
    expect(((await get.execute({ tour: SIGHTS, guests: 2, pickup_hotel: 'Villa Zed' })) as R).priceForParty).toEqual(villa.priceForParty)
  })

  test('a tour with one price everywhere is quoted the same, whatever the pickup', async () => {
    // Made up: every real tour is priced by its region.
    await withTours([PER_PERSON_TOUR], async () => {
      const { t } = tool('get_tour')
      const r = (await t.execute({ tour: getSlug(PER_PERSON_TOUR), guests: 2, pickup_hotel: 'Exuma' })) as R
      expect(r.priceForParty.priceIsFrom).toBeUndefined()
      expect(r.priceForParty.priceUsd).toBe(tourPrice(PER_PERSON_TOUR.pricing, 2))
    })
  })

  test('booking from a known hotel: the cart holds its zone, and checkout will price the quote', async () => {
    const a = fakeActions({ addTour: (exp, guests, date, hotel) => addTourToCart(s, exp, guests, date, hotel) })
    const { t } = tool('start_tour_booking', a)
    const r = (await t.execute({ tour: SIGHTS, guests: 2, date: '2026-10-12', pickup_hotel: 'The Coral at Atlantis' })) as R
    expect(r.status).toBe('checkout_opened')
    expect(r.priceForParty).toMatchObject({ pickupArea: REGION, priceUsd: 180 })
    expect(s()).toMatchObject({ pickup: 'The Coral at Atlantis', pickupArea: '', pickupZone: 'nassau' })
    expect(s().subtotal()).toBe(180)
  })

  test('booking from a place no list knows: its area is chosen from the words, the one the quote used', async () => {
    const a = fakeActions({ addTour: (exp, guests, date, hotel) => addTourToCart(s, exp, guests, date, hotel) })
    const { t } = tool('start_tour_booking', a)
    // Coral Harbour and Adelaide are in no tour list's words, only in the rides': the same places, so the same region.
    for (const pickup of ['Seabreeze Cottage, Love Beach', 'a house in Coral Harbour', 'a house in Coral Harbor', 'our place in Adelaide']) {
      s().clearCart()
      const r = (await t.execute({ tour: getSlug(flamingos), guests: 2, date: '2026-10-12', pickup_hotel: pickup })) as R
      expect(r.priceForParty, pickup).toMatchObject({ pickupArea: REGION, priceUsd: 299 })
      expect(r.priceForParty.covers, pickup).not.toMatch(/names no area we know/)
      expect(s(), pickup).toMatchObject({ pickup, pickupArea: 'nassau', pickupZone: 'nassau' })
      expect(s().subtotal(), pickup).toBe(299)
    }
  })
})

/*
 * Where a tour starts. The ride to the dolphins (204) picks up at hotels and villas only: Dolphin Encounters asks
 * cruise guests to book through their ship, and its catalogue line says so. Every other real tour picks up at the
 * airport and the cruise port too. The tools read that from each tour's own pickup line, never from its id.
 */
describe('a tour is listed, priced and booked from the airport or the cruise port only when it picks up there', () => {
  const s = () => useCartStore.getState()
  beforeEach(() => s().clearCart())
  const dolphins = byId(204)
  const DOLPHINS = getSlug(dolphins)
  const PORT_NAME = 'Nassau Cruise Port (Prince George Wharf)'
  const AIRPORT_NAME = 'Lynden Pindling International Airport (NAS)'
  // Its catalogue line for cruise guests, without the question that opens it: the reason, in its own words.
  const REASON = cruiseLine(dolphins)!.replace(/^Coming in on a cruise ship\?\s*/, '')
  // The line's end ("so this ride starts at a hotel or villa") is what the refusal opens with: said once.
  const AT_PORT = `Ride to the Dolphins and Back starts at a hotel or villa only, not at the ${PORT_NAME}: Dolphin Encounters asks cruise guests to book through their ship.`
  const AT_AIRPORT = `Ride to the Dolphins and Back starts at a hotel or villa only, not at ${AIRPORT_NAME}. ${dolphins.fromHotel}`
  const INSTEAD = "Give pickup_hotel as the traveler's hotel or villa, or offer a tour that picks up there (list_tours with that area)."

  test('the catalogue: the ride to the dolphins picks up at neither, every other real tour at both', () => {
    expect(REASON).toBe('Dolphin Encounters asks cruise guests to book through their ship, so this ride starts at a hotel or villa.')
    for (const e of [sights, flamingos, halfDay]) expect([picksUpAtPort(e), picksUpAtAirport(e)], e.title).toEqual([true, true])
    expect([picksUpAtPort(dolphins), picksUpAtAirport(dolphins)]).toEqual([false, false])
  })

  test('list_tours at the port or the airport leaves it out and says why; with a keyword that finds only it, none is listed', async () => {
    const { t } = tool('list_tours')
    for (const [area, why] of [['cruise port', AT_PORT], ['Nassau Cruise Port', AT_PORT], ['Prince George Wharf', AT_PORT], ['Nassau airport', AT_AIRPORT], ['NAS', AT_AIRPORT]] as const) {
      const r = (await t.execute({ area })) as R
      expect(r.tours.map((x: R) => x.slug), area).not.toContain(DOLPHINS)
      expect(r.tours.map((x: R) => x.slug).slice(0, 3), area).toEqual([SIGHTS, getSlug(flamingos), getSlug(halfDay)])
      expect(r.note.startsWith(why), area).toBe(true)
    }
    const none = (await t.execute({ area: 'cruise port', query: 'dolphins' })) as R
    expect([none.count, none.tours, none.note]).toEqual([0, [], AT_PORT])
    // From a hotel it is listed, with no note.
    const hotel = (await t.execute({ area: 'The Cove at Atlantis', query: 'dolphins' })) as R
    expect([hotel.count, hotel.tours.map((x: R) => x.slug), hotel.note]).toEqual([1, [DOLPHINS], undefined])
  })

  test('get_tour from the port or the airport: a note and a field say it cannot be booked from there, and no price', async () => {
    const { t } = tool('get_tour')
    for (const [pickup_hotel, why, place] of [['Nassau Cruise Port', AT_PORT, PORT_NAME], ['the cruise port', AT_PORT, PORT_NAME], ['Nassau airport', AT_AIRPORT, AIRPORT_NAME]] as const) {
      const r = (await t.execute({ tour: DOLPHINS, guests: 2, pickup_hotel })) as R
      expect(r.note, pickup_hotel).toBe(`${why} ${INSTEAD}`)
      expect(r.bookableFromPickup, pickup_hotel).toBe(false)
      expect(r.priceForParty, pickup_hotel).toEqual({ guests: 2, bookableOnline: false, covers: why })
      expect(r.pickupHotel, pickup_hotel).toBe(place)
    }
    // From a hotel, its price there and no note.
    const hotel = (await t.execute({ tour: DOLPHINS, guests: 2, pickup_hotel: 'Grand Hyatt' })) as R
    expect([hotel.note, hotel.bookableFromPickup]).toEqual([undefined, undefined])
    expect(hotel.priceForParty).toEqual({ guests: 2, pickupArea: REGION, priceUsd: tourPrice(dolphins.pricing, 2, 'nassau'), covers: `total for 2 guests picked up in ${REGION}, one price for a group of up to 7` })
    // A tour that does pick up at the port is quoted there as before.
    const port = (await t.execute({ tour: SIGHTS, guests: 2, pickup_hotel: 'Nassau Cruise Port' })) as R
    expect([port.note, port.bookableFromPickup, port.priceForParty.priceUsd]).toEqual([undefined, undefined, 180])
  })

  test('start_tour_booking from the port or the airport is refused before the cart, with why in its own words', async () => {
    const { t, a } = tool('start_tour_booking')
    for (const [pickup_hotel, why] of [['Nassau Cruise Port', AT_PORT], ['Prince George Wharf', AT_PORT], ['Lynden Pindling International Airport', AT_AIRPORT], ['NAS', AT_AIRPORT]] as const) {
      expect(await t.execute({ tour: DOLPHINS, guests: 2, date: '2026-10-12', pickup_hotel }), pickup_hotel).toEqual({ error: `${why} ${INSTEAD}` })
    }
    expect(a.calls).toEqual([])
    // From a hotel or a villa it goes in the cart; the other tours still go in from the port.
    const booked = (await t.execute({ tour: DOLPHINS, guests: 2, date: '2026-10-12', pickup_hotel: 'The Cove at Atlantis' })) as R
    expect(booked.status).toBe('checkout_opened')
    const villa = (await t.execute({ tour: DOLPHINS, guests: 2, date: '2026-10-12', pickup_hotel: 'a villa in Cable Beach' })) as R
    expect(villa.status).toBe('checkout_opened')
    const port = (await t.execute({ tour: getSlug(flamingos), guests: 2, date: '2026-10-12', pickup_hotel: 'the cruise port' })) as R
    expect(port.status).toBe('checkout_opened')
    expect(a.calls.filter((c) => c.startsWith('addTour:'))).toEqual([
      'addTour:204:2:2026-10-12:The Cove at Atlantis',
      'addTour:204:2:2026-10-12:a villa in Cable Beach',
      `addTour:202:2:2026-10-12:${PORT_NAME}`,
    ])
  })

  test('list_tours says where each tour picks up without naming one for all', () => {
    const d = tool('list_tours').t.description
    expect(d).toContain('Pickup at a hotel or villa, and for three of them at Nassau airport or the Nassau Cruise Port too: each row says its pickup.')
    expect(d).not.toMatch(/at Nassau airport or at the cruise port\./)
  })
})

describe('a place no tour goes to is said to be not sold', () => {
  test('list_tours: Lucaya National Park is on Grand Bahama and not sold; another island is asked about by email', async () => {
    const { t } = tool('list_tours')
    const LUCAYA = 'Lucaya National Park, on Grand Bahama: no tour goes there, and our local partner has not confirmed one.'
    const FROM = `Our tours pick up in Nassau and Paradise Island only. From another island the traveler can ask by email at ${EMAIL}.`
    for (const query of ['Lucaya', 'Lucaya National Park', 'lucaya park tour']) {
      expect(await t.execute({ query }), query).toEqual({ count: 0, tours: [], hint: `${LUCAYA} ${FROM}` })
    }
    expect(await t.execute({ query: 'Exuma' })).toEqual({ count: 0, tours: [], hint: `No tour goes to "Exuma". ${FROM}` })
    // A keyword that finds nothing, on no other island, is only that.
    expect(await t.execute({ query: 'submarine' })).toEqual({ count: 0, tours: [] })
  })

  test('get_tour and start_tour_booking asked for Lucaya say the same before "no tour matches"', async () => {
    for (const name of ['get_tour', 'start_tour_booking']) {
      const r = (await tool(name).t.execute({ tour: 'Lucaya National Park', guests: 2 })) as R
      expect(r.error, name).toBe('Lucaya National Park, on Grand Bahama: no tour goes there, and our local partner has not confirmed one. No tour matches "Lucaya National Park". Use list_tours to see the 15 on offer.')
    }
  })
})

/* What an assistant reads, and passes on to the traveler. */
describe('what an assistant reads', () => {
  test('find_transfer_destination: every match carries its fares, for the party they cover, and its page', async () => {
    const { t } = tool('find_transfer_destination')
    const r = (await t.execute({ query: 'Atlantis' })) as R
    expect(r.matches.length).toBeGreaterThan(4)
    for (const m of r.matches as R[]) {
      expect(m.oneWayUsd).toBe(getTransferPrice(m.id, 'one_way'))
      expect(m.roundTripUsd).toBe(getTransferPrice(m.id, 'round_trip'))
      expect(m.url).toBe(`${SITE}/transfers/${m.id}`)
      expect(JSON.stringify(m)).not.toMatch(/[–—]/)
    }
    expect((r.matches as R[]).find((m) => m.id === CORAL)).toMatchObject({ name: 'The Coral at Atlantis', area: 'Paradise Island', driveTimeFromAirport: '25 to 45 min from NAS', oneWayUsd: 61, roundTripUsd: 120 })
    // The two fares are for 1 or 2 guests, which the tool's description says.
    expect(getTransferPrice(CORAL, 'one_way', 2)).toBe(getTransferPrice(CORAL, 'one_way', 1))
    expect(getTransferPrice(CORAL, 'one_way', 3)).toBeGreaterThan(getTransferPrice(CORAL, 'one_way', 2)!)
    expect(t.description).toContain('its fares for 1 or 2 guests')
    // The field's examples are a hotel and an area on the card.
    const examples = String((t.inputSchema.properties as R).query.description).match(/"[^"]+"/g)!.map((x) => x.slice(1, -1))
    expect(examples).toEqual(['Grand Hyatt Baha Mar', 'Cable Beach'])
    for (const query of examples) expect(((await t.execute({ query })) as R).matches.length, query).toBeGreaterThan(0)
  })

  test('a place no hotel row names, in an area we serve, gets that area\'s "Other hotel or villa" first', async () => {
    const { t } = tool('find_transfer_destination')
    const SAID = 'Seabreeze Cottage, Love Beach'
    const r = (await t.execute({ query: SAID })) as R
    expect(r.matches.map((m: R) => [m.id, m.oneWayUsd, m.roundTripUsd])).toEqual([['lyford-cay-other', 35, 70]])
    expect(r.hint).toBe(`No hotel named "${SAID}" is on our list. It names Lyford Cay & Love Beach: use that area's "Other hotel or villa" id, priced like the hotels there; the traveler gives the address at checkout.`)
    expect(r.fallbacks).toBeUndefined()
    // The quote tool, given the same words, puts that row first among its fallbacks.
    const { t: quote } = tool('get_transfer_quote')
    const q = (await quote.execute({ destination: SAID })) as R
    expect(q.error).toMatch(/^No hotel matches "Seabreeze Cottage, Love Beach"\. It names Lyford Cay & Love Beach/)
    expect(q.fallbacks[0]).toEqual({ id: 'lyford-cay-other', area: 'Lyford Cay & Love Beach', airport: 'NAS' })
    expect(q.fallbacks.map((f: R) => f.id)).toEqual(['lyford-cay-other', ...OTHERS.filter((id) => id !== 'lyford-cay-other')])
  })

  test('areaNamedIn: one ride area by its own words, Nassau on its own naming none, two areas neither', () => {
    expect(areaNamedIn('Seabreeze Cottage, Love Beach')).toBe('lyford-cay')
    expect(areaNamedIn('a villa on Paradise Island, Nassau')).toBe('paradise-island')
    expect(areaNamedIn('apartment near Atlantis')).toBe('paradise-island')
    expect(areaNamedIn('Sandyport townhouse')).toBe('cable-beach')
    expect(areaNamedIn('downtown Nassau')).toBe('downtown')
    expect(areaNamedIn('a house in Coral Harbour')).toBe('south-ocean')
    expect(areaNamedIn('a house in Coral Harbor')).toBe('south-ocean')
    expect(areaNamedIn('between Cable Beach and Love Beach')).toBeNull()
    expect(areaNamedIn('Nassau')).toBeNull()
    expect(areaNamedIn('xyzzy')).toBeNull()
  })

  test("the area words typed for the tools are filed under the same areas by the hotel search, and every area's own name is one", () => {
    const areas = new Set(Object.values(ZONES).map((z) => z.area))
    for (const [area, words] of Object.entries(AREA_WORDS_TYPED)) {
      expect(areas.has(area), area).toBe(true)
      for (const word of words) {
        expect(areaNamedIn(`a villa in ${word}`), word).toBe(area)
        const found = searchDestinations(word)
        expect(found.length, word).toBeGreaterThan(0)
        expect(Array.from(new Set(found.map((d) => d.area))), word).toEqual([area])
      }
    }
    // The cruise port is one place with no "Other hotel or villa" row, found by its own name.
    for (const z of Object.values(ZONES)) for (const part of z.label.split(' & ')) {
      expect(areaNamedIn(`a villa in ${part}`), part).toBe(z.area === 'cruise-port' ? null : z.area)
    }
  })

  test('get_transfer_quote: both fares for the party, what each extra guest adds, and never that a round trip saves', async () => {
    const { t } = tool('get_transfer_quote')
    const rt = (await t.execute({ destination: HYATT, trip_type: 'round_trip', passengers: 4 })) as R
    expect(rt).toMatchObject({ priceUsd: 72, oneWayUsd: 37, roundTripUsd: 72, priceCovers: 'a private car or van for all 4 guests, all-in, nothing added at checkout', extraGuests: 'The fare covers 1 or 2 guests; each guest after that adds $9 to $10 to the round trip, up to 7 in all.' })
    // A one-way quote says what the round trip would be, so the assistant can offer it.
    const ow = (await t.execute({ destination: HYATT, trip_type: 'one_way', passengers: 2 })) as R
    expect(ow).toMatchObject({ priceUsd: 27, oneWayUsd: 27, roundTripUsd: 53, priceCovers: 'a private car or van for 1 or 2 guests, all-in, nothing added at checkout', extraGuests: 'The fare covers 1 or 2 guests; each guest after that adds $4 to $5 one way, up to 7 in all.' })
    // A round trip is two one-ways at the same rate: no field and no word says it saves.
    for (const r of [rt, ow]) {
      expect(Object.keys(r).join(' ')).not.toMatch(/sav|discount/i)
      expect(JSON.stringify(r)).not.toMatch(/\bsav(?:e|es|ing)\b|% off/i)
    }
    // The sentence is worked from the prices, for every place and both trips, and the fares are checkout's.
    for (const d of DESTINATIONS) for (const trip of ['one_way', 'round_trip'] as const) {
      const steps = [3, 4, 5, 6, 7].map((n) => getTransferPrice(d.id, trip, n)! - getTransferPrice(d.id, trip, n - 1)!)
      const [lo, hi] = [Math.min(...steps), Math.max(...steps)]
      expect(extraGuestNote(d.id, trip), d.id).toContain(`adds ${lo === hi ? `$${lo}` : `$${lo} to $${hi}`} ${trip === 'one_way' ? 'one way' : 'to the round trip'}, up to 7 in all.`)
      expect(bothFares(d.id, 3)).toEqual({ oneWayUsd: getTransferPrice(d.id, 'one_way', 3), roundTripUsd: getTransferPrice(d.id, 'round_trip', 3) })
    }
    // Each party size, as checkout charges it.
    const party = async (passengers: number) => ((await t.execute({ destination: HYATT, trip_type: 'one_way', passengers })) as R).priceUsd
    expect(await Promise.all([1, 2, 3, 4, 5, 6, 7].map(party))).toEqual([27, 27, 32, 37, 41, 46, 51])
    for (const n of [1, 2, 3, 4, 5, 6, 7]) expect(await party(n)).toBe(getTransferPrice(HYATT, 'one_way', n))
    expect(t.description).toContain('The fare covers 1 or 2 guests')
  })

  test('children under three are left out of the count, because the rides page says they ride free', () => {
    for (const name of ['get_transfer_quote', 'start_transfer_booking']) {
      expect(String((tool(name).t.inputSchema.properties as R).passengers.description), name).toMatch(/children under three/)
    }
    expect(TRANSFER_FAQS.some((f) => /children under three[^.]*free/i.test(f.a))).toBe(true)
  })

  test('a party of 8 or more is told where to go, by every ride tool, before the cart', async () => {
    const SAY = { error: `Parties of 8 or more are quoted by email at ${EMAIL}.` }
    const { t: quote } = tool('get_transfer_quote')
    expect(await quote.execute({ destination: HYATT, passengers: 12 })).toEqual(SAY)
    const { t: start, a } = tool('start_transfer_booking')
    expect(await start.execute({ destination: HYATT, trip_type: 'round_trip', passengers: 12 })).toEqual(SAY)
    expect(a.calls).toEqual([])
    for (const name of ['get_transfer_quote', 'start_transfer_booking']) {
      expect(((tool(name).t.inputSchema.properties as R).passengers).maximum, name).toBeUndefined()
    }
  })

  test('get_tour: the full write-up, never cut mid-word', async () => {
    const { t } = tool('get_tour')
    for (const e of [sights, flamingos, halfDay]) {
      const r = (await t.execute({ tour: getSlug(e) })) as R
      expect(r.about, e.title).toBe(e.about)
      expect(r.about, e.title).toMatch(/\.$/)
    }
    // A write-up past the cap stops at a sentence's end.
    expect(sentencesUpTo('One. Two two. Three three three.', 20)).toBe('One. Two two.')
    expect(sentencesUpTo('Short.', 20)).toBe('Short.')
    expect(sentencesUpTo('no stop anywhere in this long text', 12)).toBe('no stop...')
  })

  test('get_tour and list_tours say who a tour runs for; a smaller party gets the note, never a refusal', async () => {
    const { t } = tool('get_tour')
    await withTours([FOR_TWO], async () => {
      const one = (await t.execute({ tour: getSlug(FOR_TWO), guests: 1 })) as R
      expect(one.minGuests).toBe(2)
      expect(one.note).toBe('This tour runs for two or more guests.')
      expect(one.priceForParty.priceUsd).toBe(tourPrice(FOR_TWO.pricing, 1, 'nassau'))
      expect(one.priceForParty.covers).toMatch(/^total for 1 guest picked up in /)
      expect(JSON.stringify(one)).not.toContain('1 guests')
      const two = (await t.execute({ tour: getSlug(FOR_TWO), guests: 2 })) as R
      expect(two.note).toBeUndefined()
      expect(two.priceForParty.covers).toMatch(/^total for 2 guests picked up in /)
      // Booking a party of one still opens checkout (the owner decides whether a solo guest is refused), with the note.
      const { t: start, a } = tool('start_tour_booking')
      const booked = (await start.execute({ tour: getSlug(FOR_TWO), guests: 1, date: '2026-10-12' })) as R
      expect(booked.status).toBe('checkout_opened')
      expect(booked.note).toBe('This tour runs for two or more guests.')
      expect(a.calls[0]).toBe('addTour:908:1:2026-10-12:')
    })
    // The real tours name no smallest party: each runs for one.
    const solo = (await t.execute({ tour: SIGHTS, guests: 1 })) as R
    expect(solo.minGuests).toBe(1)
    expect(solo.note).toBeUndefined()
  })

  test('a tour pickup named the way people say it is the hotel on our list: "Grand Hyatt"', async () => {
    const { t } = tool('get_tour')
    const r = (await t.execute({ tour: getSlug(flamingos), guests: 2, pickup_hotel: 'Grand Hyatt' })) as R
    expect(r.pickupHotel).toBe('Grand Hyatt Baha Mar')
    expect(r.priceForParty).toEqual({ guests: 2, pickupArea: REGION, priceUsd: 299, covers: `total for 2 guests picked up in ${REGION}, one price for a group of up to 7` })
    const { t: start, a } = tool('start_tour_booking')
    const booked = (await start.execute({ tour: getSlug(flamingos), guests: 2, date: '2026-10-12', pickup_hotel: 'grand hyatt' })) as R
    expect(booked.pickupHotel).toBe('Grand Hyatt Baha Mar')
    expect(a.calls[0]).toBe('addTour:202:2:2026-10-12:Grand Hyatt Baha Mar')
    // list_tours places the same words: every tour on sale there.
    const { t: list } = tool('list_tours')
    const there = (await list.execute({ area: 'Grand Hyatt' })) as R
    expect(there.pickupArea).toBe(REGION)
    expect(there.count).toBe(onSale.filter((e) => zoneSells(e.pricing, 'nassau')).length)
  })

  test('a tour party past 12 is told where to go; the schema does not answer for the tool', async () => {
    const SAY = { error: `Tours are booked online for 1 to 12 guests. For a group of 13 or more, email ${EMAIL} for a price.` }
    const { t: get } = tool('get_tour')
    expect(await get.execute({ tour: SIGHTS, guests: 20 })).toEqual(SAY)
    const { t: start, a } = tool('start_tour_booking')
    expect(await start.execute({ tour: SIGHTS, guests: 13, date: '2026-10-12' })).toEqual(SAY)
    expect(a.calls).toEqual([])
    for (const name of ['get_tour', 'start_tour_booking']) expect(((tool(name).t.inputSchema.properties as R).guests).maximum, name).toBeUndefined()
  })

  test("list_tours finds a tour by the traveler's own word for it: flamingoes, conch, a chauffeur", async () => {
    const { t } = tool('list_tours')
    expect(((await t.execute({ query: 'flamingoes' })) as R).tours.map((x: R) => x.slug)).toEqual([getSlug(flamingos)])
    expect(((await t.execute({ query: 'conch' })) as R).tours.map((x: R) => x.slug)).toEqual([getSlug(flamingos)])
    for (const query of ['chauffeur', 'taxi']) {
      const r = (await t.execute({ query })) as R
      expect(r.tours.map((x: R) => x.slug), query).toContain(getSlug(halfDay))
    }
  })

  test('no answer about a tour names a guide or promises what nobody has confirmed', async () => {
    const { t } = tool('get_tour')
    for (const e of [sights, flamingos, halfDay]) {
      const text = JSON.stringify(await t.execute({ tour: getSlug(e), guests: 4, pickup_hotel: 'the cruise port' }))
      expect(text, e.title).not.toMatch(/air[- ]condition|wi-?fi|\b(?:your|our|a|the|tour) guides?\b|reviews?|rated/i)
      expect(text, e.title).not.toMatch(/Jamaica|Dominican|Jermaine/i)
    }
  })

  test('both booking tools name every way to pay, the same words as llms.txt and the connector', () => {
    for (const name of ['start_transfer_booking', 'start_tour_booking']) {
      const { t } = tool(name)
      expect(t.description, name).toContain(PAYMENT_METHODS)
      expect(t.description, name).not.toMatch(/card or Apple Pay/)
    }
  })
})
