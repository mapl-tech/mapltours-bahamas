import { describe, test, expect, vi } from 'vitest'
import { experiences, zonesSold, type CatalogEntry, type Experience } from '../../lib/experiences'
import { parseDurationHours, DAILY_HOUR_LIMIT, STOP_HOURS, stopHoursFor, useCartStore } from '../../lib/cart'
import { isFullDay } from '../../lib/day-hours'
import { computeDayScore, SHORTEST_TOUR_HOURS } from '../../lib/day-score'
import { ZONES } from '../../lib/airport-transfers'
import { AIRPORTS, AIRPORT_CODES } from '../../lib/airports'
import { SITE_ORIGIN } from '../../lib/region'
import { inTownOffTheCard } from '../../lib/tour-zone-of'
import { TOUR_ZONES, TOUR_ZONE_LABEL, TOUR_ZONE_OF_AREA, type TourZone } from '../../lib/tour-zones'
import { GET } from '../../app/llms.txt/route'
import { buildWebMcpTools, type WebMcpActions } from '../../lib/webmcp-tools'

/**
 * Tour times. A tour's `duration` here is the whole outing, hotel pickup to
 * drop-off, as our tour partner states it rounded up to the hour ("4 to 5
 * hours" is "5 hrs"), or "Full day" past eight hours; `fromHotel` says where
 * it picks up. The duration feeds the 8-hour daily cap in the cart and at
 * checkout, so what each one counts is pinned here: a change to a label must
 * not move a tour's weight in the day by accident.
 */
const COUNTS: Record<number, number> = {
  // Nassau & Paradise Island, the one region
  201: 2, 202: 5, 203: 4,
  // The ride to the dolphins: the guests' outing, the most of Blue Lagoon Island's four to six hours with the boat.
  204: 6,
}

const byId = (id: number) => experiences.find((e) => e.id === id)!

/** A made-up ready-made day: two single tours sold as one "Full day". The catalogue has none. */
const pkg = (id: number, title: string, includes: number[]): Experience => ({
  ...byId(includes[0]), id, title, includes, kind: 'package', duration: 'Full day',
})
/** Made-up tours that fill a day: "Full day", and 8 hrs. No tour runs that long (the longest is 5 hrs, hotel to hotel). */
const FULL_DAY: Experience = { ...byId(201), id: 951, title: 'A Full Day Out (test)', duration: 'Full day' }
const EIGHT_HOURS: Experience = { ...byId(201), id: 952, title: 'An Eight-Hour Day (test)', duration: '8 hrs' }

describe('tour times', () => {
  test('every tour counts what it should toward the daily cap, and none is a package', () => {
    expect(experiences.map((e) => e.id).sort((a, b) => a - b)).toEqual(Object.keys(COUNTS).map(Number).sort((a, b) => a - b))
    for (const e of experiences) expect(parseDurationHours(e.duration), `${e.id} ${e.title}: "${e.duration}"`).toBe(COUNTS[e.id])
    expect(experiences.filter((e) => e.kind === 'package')).toEqual([])
    // What the day planner calls "full": less room left than the shortest tour needs.
    expect(SHORTEST_TOUR_HOURS).toBe(Math.min(...Object.values(COUNTS)))
  })

  test('a duration is the whole outing: whole hours up to eight, or "Full day"', () => {
    for (const e of experiences) expect(e.duration, e.title).toMatch(/^(1 hr|[2-8] hrs|Full day)$/)
  })

  test('every tour says where it picks up, in its own region', () => {
    // The places of each region as guests read them: the region's own label
    // and the ride card's areas in it.
    const places = Object.fromEntries(
      TOUR_ZONES.map((z) => [z, new Set(TOUR_ZONE_LABEL[z].split(/,|&/).map((w) => w.trim()).filter(Boolean))]),
    ) as Record<TourZone, Set<string>>
    for (const info of Object.values(ZONES)) {
      const zone = TOUR_ZONE_OF_AREA[info.area]
      if (zone) for (const w of info.label.split(/,|&/).map((x) => x.trim()).filter(Boolean)) places[zone].add(w)
    }
    // Our tour partner's pages state a pickup for every tour.
    expect(experiences.filter((e) => !e.fromHotel).map((e) => e.id)).toEqual([])
    for (const e of experiences.filter((x) => x.fromHotel)) {
      const line = e.fromHotel!
      const [zone] = zonesSold(e.pricing)
      expect(line, e.title).toMatch(/^(Pickup|Hotel pickup)\b/)
      expect(Array.from(places[zone]).some((w) => line.includes(w)), `${e.title}: "${line}" names no place in ${TOUR_ZONE_LABEL[zone]}`).toBe(true)
      for (const other of TOUR_ZONES.filter((z) => z !== zone)) {
        for (const w of Array.from(places[other])) expect(line, `${e.title} names ${w}`).not.toContain(w)
      }
      // The airport it names is one in its region, and it names no other island.
      for (const town of AIRPORT_CODES.map((c) => AIRPORTS[c].city)) expect(places[zone].has(town), town).toBe(true)
      expect(inTownOffTheCard(line), e.title).toBe(false)
      expect(line, e.title).not.toMatch(/[–—]/)
      // No "Allow ... from your hotel": the duration already runs hotel to hotel.
      expect(line, e.title).not.toMatch(/^Allow /)
    }
  })

  test('a full day leaves no room for another tour that day; two short ones in one region still fit', () => {
    const shortest = Math.min(...experiences.map((e) => parseDurationHours(e.duration)))
    // "Full day", and 8 hrs, fill the day. No tour does today, so the two made-up ones stand in.
    expect(experiences.filter((e) => isFullDay(e.duration))).toEqual([])
    const full = [FULL_DAY, EIGHT_HOURS]
    for (const e of full) {
      expect(isFullDay(e.duration), e.title).toBe(true)
      expect(parseDurationHours(e.duration) + shortest, e.title).toBeGreaterThan(DAILY_HOUR_LIMIT)
    }
    const byTitle = (t: string) => experiences.find((e) => e.title === t)!
    const day = ['Nassau Sightseeing Tour', 'Nassau Tour with Flamingos & Fish Fry'].map(byTitle)
    expect(day.reduce((n, e) => n + parseDurationHours(e.duration), 0)).toBeLessThanOrEqual(DAILY_HOUR_LIMIT)
  })

  test('a full day keeps its first food stop free; any further stop counts', () => {
    // The made-up "Full day" and 8-hour days are full days; a driver for half a day is 4 hrs.
    expect(stopHoursFor([FULL_DAY], 1)).toBe(0)
    expect(stopHoursFor([FULL_DAY], 2)).toBe(STOP_HOURS)
    expect(stopHoursFor([EIGHT_HOURS], 1)).toBe(0)
    expect(stopHoursFor([byId(203)], 1)).toBe(STOP_HOURS)
    // In the store: a full day with its lunch stop is a payable 8-hour day.
    // The made-up full day, with lunch in Nassau (a made-up stop: the site has
    // no food stops yet).
    const stop = { name: 'Lunch spot', town: 'Nassau', parish: 'New Providence', knownFor: '', image: '', mapsQuery: '', afterId: FULL_DAY.id }
    useCartStore.setState({ items: [{ ...FULL_DAY, travelers: 2, date: '2026-10-20' }], stops: [stop] })
    expect(useCartStore.getState().hoursByDate()).toEqual({ '2026-10-20': 8 })
    expect(useCartStore.getState().isDayOverLimit()).toBe(false)
    useCartStore.setState({ stops: [stop, { ...stop, name: 'Second stop' }] })
    expect(useCartStore.getState().isDayOverLimit()).toBe(true)
    useCartStore.getState().clearCart()
  })

  test('a package replaces any other package: no two fit in the one day a checkout books', () => {
    // Two made-up packages that share no tour.
    const first = pkg(901, 'Sightseeing + Driver Day (test)', [201, 203])
    const second = pkg(902, 'Flamingos Day (test)', [202])
    const cart = useCartStore.getState()
    cart.clearCart()
    cart.addItem(first)
    expect(useCartStore.getState().conflictsInCart(second).map((i) => i.id)).toEqual([901])
    useCartStore.getState().addItem(second)
    expect(useCartStore.getState().items.map((i) => i.id)).toEqual([902])
    useCartStore.getState().clearCart()
  })

  test('the day builder counts hours of tours, and a one-item full day says so', () => {
    const line = (e: Experience) => ({ ...e, travelers: 2, date: '2026-10-20' })
    // One tour is a day to book as it is, whatever its length: nobody is told to add another.
    expect(computeDayScore([line(byId(203))]).nudge).toBe('Room for 4 hrs more in your day, drives included, or book it as it is')
    expect(computeDayScore([line(byId(202))]).nudge).toBe('Room for 3 hrs more in your day, drives included, or book it as it is')
    expect(computeDayScore([line(pkg(901, 'Sightseeing + Driver Day (test)', [201, 203]))]).nudge).toBe('This package fills your day')
    expect(computeDayScore([line(FULL_DAY)]).nudge).toBe('This tour fills your day')
    expect(computeDayScore([line(EIGHT_HOURS)]).nudge).toBe('This tour fills your day')
  })

  test('llms.txt and get_tour say the duration runs from pickup to drop-off, and where the tour picks up', async () => {
    const body = await GET().text()
    const driver = byId(203)
    const pickup = 'Pickup at hotels and villas in Nassau, on Cable Beach and on Paradise Island, at Nassau airport (NAS), and at the Nassau Cruise Port.'
    // Its line: the price for the party it names, then the hours, the whole outing.
    const line = body.split('\n').find((l) => l.includes(`[Private Driver for Half a Day](${SITE_ORIGIN}/experience/private-driver-for-half-a-day)`)) ?? ''
    expect(line).toMatch(/\$240 for up to 7 people/)
    expect(line).toMatch(/About 4 hrs, pickup to drop-off\./)
    // The pickup every tour shares is said once, above the list.
    expect(body.split(pickup).length - 1).toBe(1)
    expect(body.indexOf(pickup)).toBeLessThan(body.indexOf(line))
    expect(body).not.toContain('From your hotel and back')
    // A full day reads as one. No tour runs a full day today, so a made-up ready-made day (a package, which no guide
    // counts) is added to the catalogue of a fresh copy of the page, which reads the catalogue when it loads.
    vi.resetModules()
    vi.doMock('../../lib/catalogue', async (importOriginal) => {
      const real = await importOriginal<typeof import('../../lib/catalogue')>()
      const base = real.CATALOG.find((e) => e.id === 201)!
      const fullDay: CatalogEntry = { ...base, id: 951, title: 'A Full Day Out (test)', kind: 'package', includes: [201, 203], duration: 'Full day' }
      return { ...real, CATALOG: [...real.CATALOG, fullDay] }
    })
    try {
      const fresh = await (await import('../../app/llms.txt/route')).GET().text()
      expect(fresh).toMatch(/\[A Full Day Out \(test\)\]\([^)]+\): [^\n]*\. A full day, pickup to drop-off\./)
      const freshFull = await (await import('../../app/llms-full.txt/route')).GET().text()
      expect(freshFull).toContain('- Where and how long: Nassau, New Providence. Culture. A full day, pickup to drop-off.')
    } finally {
      vi.doUnmock('../../lib/catalogue')
      vi.resetModules()
    }
    const actions: WebMcpActions = {
      origin: SITE_ORIGIN, now: () => new Date('2026-10-05T15:00:00Z'),
      addTransferQuote: () => 'x', updateTransferItem: () => {}, addTour: () => ({ added: true, replaced: [], sharedWith: [] }),
      navigate: () => {}, onBookingStarted: () => {},
    }
    const get = buildWebMcpTools(actions).find((t) => t.name === 'get_tour')!
    const r = (await get.execute({ tour: driver.title })) as Record<string, unknown>
    expect(r.duration).toBe('4 hrs')
    expect(r.fromHotelAndBack).toBe(driver.fromHotel)
    expect(r.fromHotelAndBack).toBe(pickup)
  })
})
