import { describe, test, expect, vi } from 'vitest'
import {
  planDay,
  fitCandidateStop,
  fitStopAfter,
  bestSlotForStop,
  fitTourToDay,
  canAddStop,
  canMoveItem,
  movedOrder,
  bestInsertIndex,
  strandedStops,
  driveMinutes,
  dayTime,
  dayWithStop,
  legMinutes,
  legNote,
  roundFive,
  MAX_STOP_GAP_MIN,
  MAX_TOUR_GAP_MIN,
} from '../../lib/day-route'
import { DAY_LIMIT_MIN, isFullDay } from '../../lib/day-hours'
import { minutesBetween, placePoint, tourPoint } from '../../lib/drive-times'
import { EATS } from '../../lib/eats'
import { experiences } from '../../lib/experiences'
import { LOCATIONS } from '../../lib/transportation'

/**
 * The shape of a day and the rules that keep it drivable.
 *
 * These matter more than they look: a stop is not sold, so nothing in the
 * money path guards them. If a stop can be booked with no tour, dispatch gets
 * a day with no tour in it; if two land side by side, the guest has booked
 * lunch followed by lunch; if one sits an hour off the route, the guest pays
 * for that hour in fuel and daylight and never sees it as a line item.
 *
 * Every drive is the routed table (lib/drive-times.json, OpenStreetMap roads
 * over New Providence and Paradise Island). Every tour here is timed from the
 * town of the region it picks up in (lib/drive-points), and our tour partner
 * runs every tour from one region, Nassau & Paradise Island: no real day has a
 * drive between its tours. The site has no food stops yet either (lib/eats is
 * empty), and no tour of ours is a full day (the longest runs 5 hrs). So the
 * stop rules, the full-day rules and the rules that need a drive between two
 * tours run on made-up stops, made-up places (a stretch of coast, a ranch 78
 * min from Nassau and a Far Point hours away: the island has nowhere so far)
 * added to the real table, and made-up "Full day" lines (the mocks and helpers
 * below), and say so where they do. The region town, the real tours and the
 * eight-hour day are the real ones: real(id) is a catalogue tour,
 * tour('Nassau') a test line timed from that region town.
 */

const geo = vi.hoisted(() => {
  /** A made-up food stop: its town (its door must match it) and its drive to the region town, in minutes. */
  interface Stop { name: string; town: string; parish: string; toTown: Record<string, number> }
  const STOPS: Stop[] = [
    { name: 'Conch Stand', town: 'Nassau', parish: 'New Providence', toTown: { Nassau: 10 } },
    { name: 'Harbour Bakery', town: 'Nassau', parish: 'New Providence', toTown: { Nassau: 6 } },
    { name: 'Ridge Fruit Stand', town: 'Nassau', parish: 'New Providence', toTown: { Nassau: 27 } },
    { name: 'Cliffside Coffee', town: 'Nassau', parish: 'New Providence', toTown: { Nassau: 33 } },
    { name: 'Lagoon Fish Shack', town: 'Nassau', parish: 'New Providence', toTown: { Nassau: 37 } },
    // At the made-up Far Point, hours away.
    { name: 'Far Point Grill', town: 'Far Point', parish: 'Test Province', toTown: { Nassau: 345 } },
    { name: 'Far Point Bakery', town: 'Far Point', parish: 'Test Province', toTown: { Nassau: 349 } },
    // On the made-up coast below, timed by PAIRS.
    { name: 'Highway Fritters', town: 'Mid Cove', parish: 'Test Province', toTown: {} },
    { name: 'Cove Breakfast Shack', town: 'West Cove', parish: 'Test Province', toTown: {} },
  ]
  /**
   * Made-up tour sites, by catalogue-style id: a coast where West Cove and
   * East Cove are 90 min apart with Mid Cove 45 from each (the stepping
   * stone no real day has: every tour is in one region), three short hops
   * (Fort, Market, Pier) for a day whose order changes its driving, and two
   * places a drive from the Nassau town: Valley Ranch, 78 min away, and Far
   * Point, 341 min away.
   */
  interface Site { name: string; toTown?: Record<string, number> }
  const SITES: Record<number, Site> = {
    901: { name: 'West Cove' }, 902: { name: 'Mid Cove' }, 903: { name: 'East Cove' },
    904: { name: 'Fort' }, 905: { name: 'Market' }, 906: { name: 'Pier' },
    907: { name: 'Far Point', toTown: { Nassau: 341 } },
    908: { name: 'Valley Ranch', toTown: { Nassau: 78 } },
  }
  const pairKey = (a: string, b: string) => [a, b].sort().join('|')
  const PAIRS: Record<string, number> = {
    [pairKey('site:901', 'site:902')]: 45,
    [pairKey('site:902', 'site:903')]: 45,
    [pairKey('site:901', 'site:903')]: 90,
    [pairKey('site:904', 'site:905')]: 15,
    [pairKey('site:905', 'site:906')]: 15,
    [pairKey('site:904', 'site:906')]: 30,
    [pairKey('stop:Highway Fritters', 'site:901')]: 40,
    [pairKey('stop:Highway Fritters', 'site:902')]: 5,
    [pairKey('stop:Highway Fritters', 'site:903')]: 50,
    [pairKey('stop:Cove Breakfast Shack', 'site:901')]: 5,
    [pairKey('stop:Cove Breakfast Shack', 'site:902')]: 42,
    [pairKey('stop:Cove Breakfast Shack', 'site:903')]: 88,
    [pairKey('stop:Highway Fritters', 'stop:Cove Breakfast Shack')]: 38,
    [pairKey('stop:Conch Stand', 'stop:Harbour Bakery')]: 5,
    [pairKey('stop:Conch Stand', 'stop:Ridge Fruit Stand')]: 20,
    [pairKey('stop:Conch Stand', 'stop:Cliffside Coffee')]: 28,
    [pairKey('stop:Conch Stand', 'stop:Lagoon Fish Shack')]: 30,
    [pairKey('stop:Harbour Bakery', 'stop:Ridge Fruit Stand')]: 24,
    [pairKey('stop:Harbour Bakery', 'stop:Cliffside Coffee')]: 30,
    [pairKey('stop:Harbour Bakery', 'stop:Lagoon Fish Shack')]: 33,
    [pairKey('stop:Ridge Fruit Stand', 'stop:Cliffside Coffee')]: 15,
    [pairKey('stop:Ridge Fruit Stand', 'stop:Lagoon Fish Shack')]: 25,
    [pairKey('stop:Cliffside Coffee', 'stop:Lagoon Fish Shack')]: 20,
    [pairKey('stop:Far Point Grill', 'stop:Far Point Bakery')]: 4,
  }
  /** Anything made up that is not listed is far from everything. */
  const FAR = 400

  /** The real table with the made-up points appended, every real pair kept as built. */
  function extend(real: { keys: string[]; minutes: number[] }): { keys: string[]; minutes: number[] } {
    const n = real.keys.length
    const index = new Map(real.keys.map((k, i) => [k, i]))
    const realAt = (i: number, j: number) => {
      if (i === j) return 0
      const lo = Math.min(i, j)
      const hi = Math.max(i, j)
      return real.minutes[lo * n - (lo * (lo + 1)) / 2 + (hi - lo - 1)]
    }
    // A real point's region town: a place is its own; a tour site is the town it is no drive from.
    const townOf = (key: string) => {
      if (key.startsWith('place:')) return key.slice(6)
      const town = real.keys.find((k) => k.startsWith('place:') && realAt(index.get(k)!, index.get(key)!) === 0)
      return town ? town.slice(6) : null
    }
    // A made-up point's drives to the region towns: every stop's, and a site's where it has them.
    const toTowns = new Map<string, Record<string, number>>([
      ...STOPS.map((s) => [`stop:${s.name}`, s.toTown] as [string, Record<string, number>]),
      ...Object.entries(SITES).map(([id, s]) => [`site:${id}`, s.toTown ?? {}] as [string, Record<string, number>]),
    ])
    const between = (a: string, b: string): number => {
      const ia = index.get(a)
      const ib = index.get(b)
      if (ia !== undefined && ib !== undefined) return realAt(ia, ib)
      const listed = PAIRS[pairKey(a, b)]
      if (listed !== undefined) return listed
      const toTown = toTowns.get(a) ?? toTowns.get(b)
      const other = toTowns.has(a) ? b : a
      const town = toTown && index.has(other) ? townOf(other) : null
      return town && toTown![town] !== undefined ? toTown![town] : FAR
    }
    const keys = [...real.keys, ...Object.keys(SITES).map((id) => `site:${id}`), ...STOPS.map((s) => `stop:${s.name}`)]
    const minutes: number[] = []
    for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) minutes.push(between(keys[i], keys[j]))
    return { keys, minutes }
  }
  return { STOPS, SITES, extend }
})

vi.mock('@/lib/drive-times.json', async (orig) => ({
  default: geo.extend((await orig<{ default: { keys: string[]; minutes: number[] } }>()).default),
}))
vi.mock('@/lib/drive-points', async (orig) => {
  const real = await orig<typeof import('@/lib/drive-points')>()
  const sites = Object.fromEntries(Object.entries(geo.SITES).map(([id, { name }]) => [id, { destination: name, name, lat: 0, lng: 0, source: 'made up for this test' }]))
  const doors = Object.fromEntries(geo.STOPS.map((s) => [s.name, { town: s.town, lat: 0, lng: 0, source: 'made up for this test' }]))
  return { ...real, TOUR_SITES: { ...real.TOUR_SITES, ...sites }, STOP_VENUES: doors }
})
vi.mock('@/lib/eats', () => ({
  EATS: geo.STOPS.map((s) => ({
    name: s.name, town: s.town, parish: s.parish, knownFor: 'a made-up stop', image: '', mapsQuery: s.name,
    description: 'A made-up food stop for the day planner tests.',
  })),
}))

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tour = (destination: string, id = 1, hours = 3): any => ({
  id,
  title: `${destination} tour`,
  destination,
  parish: 'Test Province',
  duration: `${hours} hrs`,
  date: '2026-09-01',
  travelers: 1,
  category: 'Adventure',
  pricing: { mode: 'group', baseRate: 100, tierMax: 4, extraPerPerson: 0 },
})

/** A made-up test line that takes the whole day: none of our tour partner's tours does (the longest runs 5 hrs). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const fullDay = (destination: string, id = 1): any => ({ ...tour(destination, id), title: `${destination} full day`, duration: 'Full day' })

/** A real catalogue tour, as a cart line. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const real = (id: number): any => ({ ...experiences.find((e) => e.id === id)!, travelers: 2, date: '2026-09-01' })

const eat = (name: string, afterId: number | null = 1) => {
  const found = EATS.find((e) => e.name === name)
  if (!found) throw new Error(`no such eat: ${name}`)
  return { ...found, afterId }
}

const ctx = (items: unknown[], stops: unknown[] = []) =>
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ({ items, stops }) as any

/** The day as a readable shape: 'pickup', tour destinations, stop towns. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const shapeOf = (nodes: any[]) =>
  nodes.map((n) =>
    n.kind === 'experience' ? n.item.destination : n.kind === 'stop' ? n.stop.town : n.kind
  )

describe('the drive times', () => {
  test('know one region town, Nassau, so no two towns could share a day by road', () => {
    // Our tour partner runs every tour from Nassau (lib/tour-zones), so the
    // planner places one town. The pairs of towns within the hour of each
    // other, which a day could join, are none.
    const towns = Object.keys(LOCATIONS).sort()
    expect(towns).toEqual(['Nassau'])
    const near: string[] = []
    for (const a of towns) {
      for (const b of towns) {
        if (a < b && roundFive(driveMinutes(a, b)!) <= MAX_TOUR_GAP_MIN) near.push(`${a} and ${b}`)
      }
    }
    expect(near).toEqual([])
  })

  test('are the same either way, and nothing between a place and itself', () => {
    // The made-up Far Point and the real town, read both ways.
    const far = tourPoint(tour('Far Point', 907))
    expect(minutesBetween(far, placePoint('Nassau'))).toBe(341)
    expect(minutesBetween(far, placePoint('Nassau'))).toBe(minutesBetween(placePoint('Nassau'), far))
    expect(driveMinutes('Nassau', 'Nassau')).toBe(0)
  })

  test('says nothing rather than guessing about a place it cannot find', () => {
    expect(driveMinutes('Nassau', 'Nowhere In Particular')).toBeNull()
    expect(driveMinutes(undefined, 'Nassau')).toBeNull()
    expect(driveMinutes('', 'Nassau')).toBeNull()
  })

  test('two tours of one region are no drive apart, wherever each goes', () => {
    // The sightseeing tour and the flamingos at Ardastra Gardens: two days
    // out, both picked up in the Nassau region, so both are timed from its
    // town.
    expect(planDay(ctx([real(201), real(202)])).legs[0].minutes).toBe(0)
    // And so every pair of our tour partner's tours: it runs them all from one region.
    const singles = experiences.filter((e) => e.kind === 'single')
    for (const a of singles) {
      for (const b of singles) {
        if (a.id !== b.id) expect(planDay(ctx([real(a.id), real(b.id)])).legs[0].minutes, `${a.title} to ${b.title}`).toBe(0)
      }
    }
  })
})

describe('a day needs at least one tour', () => {
  test('the site offers no food stops yet: the ones in this file are made up', async () => {
    const { EATS: listed } = await vi.importActual<typeof import('../../lib/eats')>('../../lib/eats')
    const { STOP_VENUES: doors } = await vi.importActual<typeof import('../../lib/drive-points')>('../../lib/drive-points')
    expect(listed).toEqual([])
    expect(doors).toEqual({})
  })

  test('an empty day refuses every stop', () => {
    expect(EATS.length).toBeGreaterThan(0)
    for (const e of EATS) expect(canAddStop(e, ctx([], []))).toBe(false)
  })

  test('the refusal explains itself rather than just saying no', () => {
    const fit = fitCandidateStop(eat('Conch Stand'), ctx([], []))
    expect(fit.verdict).toBe('no-tours')
    expect(fit.label).toBe('Add a tour first')
  })

  test('a stop may open the day, ahead of the first tour', () => {
    // Breakfast before the tour: allowed, as long as tours exist at all.
    const items = [tour('Nassau', 1)]
    const stops = [{ ...eat('Harbour Bakery'), afterId: null }]
    const { nodes, fits } = planDay(ctx(items, stops))
    expect(nodes[0].kind).toBe('stop')
    expect(nodes[1].kind).toBe('experience')
    expect(fits.get('Harbour Bakery')?.allowed).toBe(true)
  })

  test('the front slot is offered when it is the shortest hop', () => {
    const slot = bestSlotForStop(eat('Harbour Bakery'), ctx([tour('Nassau', 1)]))
    expect(slot?.fit.allowed).toBe(true)
    expect(slot?.afterId).toBeNull()
  })
})

describe('stops may sit together', () => {
  test('one tour can carry several stops, back to back', () => {
    // Lunch and a coffee in the same town: two stops in a row is a real day,
    // not a mistake, as long as each is close to what it sits beside.
    const items = [tour('Nassau', 1)]
    const stops = [eat('Conch Stand', 1), eat('Harbour Bakery', 1)]
    const { nodes, fits } = planDay(ctx(items, stops))
    expect(shapeOf(nodes)).toEqual(['Nassau', 'Nassau', 'Nassau'])
    expect(fits.get('Conch Stand')?.allowed).toBe(true)
    expect(fits.get('Harbour Bakery')?.allowed).toBe(true)
  })

  test('a second stop is still offered once a tour has one', () => {
    const items = [tour('Nassau', 1)]
    const stops = [eat('Conch Stand', 1)]
    expect(canAddStop(eat('Harbour Bakery'), ctx(items, stops))).toBe(true)
  })

  test('a chain still has to reach a tour', () => {
    // Two Far Point spots on a Nassau day: near each other, and that counts
    // for nothing, because the chain never reaches the tour.
    const items = [tour('Nassau', 1)]
    const stops = [eat('Far Point Grill', 1), eat('Far Point Bakery', 1)]
    const { fits } = planDay(ctx(items, stops))
    expect(fits.get('Far Point Grill')?.allowed).toBe(false)
    expect(fits.get('Far Point Bakery')?.allowed).toBe(false)
  })
})

describe('the tours have to be near each other', () => {
  test('the next place along the coast is fine', () => {
    // The made-up coast: Mid Cove is 45 min from West Cove.
    expect(fitTourToDay(tour('Mid Cove', 902), ctx([tour('West Cove', 901)])).allowed).toBe(true)
  })

  test('a place hours away is a different day, and says so', () => {
    // The made-up Far Point, 341 min from the Nassau town.
    const fit = fitTourToDay(tour('Nassau'), ctx([tour('Far Point', 907)]))
    expect(fit.allowed).toBe(false)
    expect(fit.why).toBe('drive')
    expect(fit.minutes ?? 0).toBeGreaterThan(MAX_TOUR_GAP_MIN)
    expect(fit.reason).toContain('day of its own')
  })

  test('a tour 78 minutes by road from the day is a different day, and the refusal names the tour', () => {
    // A made-up tour at Valley Ranch, 78 min from the Nassau town, joining a
    // day of the sightseeing tour, a real one timed from that town: no two
    // real tours are a drive apart, so the planner's own words are held to
    // this pair.
    const fit = fitTourToDay(tour('Valley Ranch', 908), ctx([real(201)]))
    expect(fit.allowed).toBe(false)
    expect(fit.why).toBe('drive')
    expect(fit.nearest).toBe('Nassau')
    expect(fit.reason).toBe('The nearest tour in your day is Nassau Sightseeing Tour, about 1 hr 20 min away by road, past the 60 minutes a day can absorb between one tour and the next. This belongs on a day of its own.')
  })

  test('an empty day takes anything', () => {
    expect(fitTourToDay(tour('Far Point', 907), ctx([])).allowed).toBe(true)
  })

  test('a stepping stone makes a far tour bookable', () => {
    // The made-up coast (no real day has one: every tour is in one region):
    // East Cove is 90 min from West Cove and cannot share a day with it
    // alone. Put Mid Cove between them and it can: what matters is the tour
    // it ends up beside, not the far end of the day.
    expect(fitTourToDay(tour('East Cove', 903, 2), ctx([tour('West Cove', 901, 2)])).allowed).toBe(false)
    const withStop = ctx([tour('West Cove', 901, 2), tour('Mid Cove', 902, 2)])
    expect(fitTourToDay(tour('East Cove', 903, 2), withStop).allowed).toBe(true)
    expect(fitTourToDay(tour('East Cove', 903, 2), withStop).nearest).toBe('Mid Cove')
  })

  test('the chain it joins keeps its own legs legal', () => {
    // Having joined beside Mid Cove, the day reads East Cove → Mid Cove →
    // West Cove: two legs, each inside the budget, though its ends are not.
    const items = [tour('East Cove', 903, 2), tour('Mid Cove', 902, 2), tour('West Cove', 901, 2)]
    expect(planDay(ctx(items)).legs.every((l) => !l.over)).toBe(true)
  })

  test('the day flow prints the drive between each pair, naming the tour before', () => {
    const { legs } = planDay(ctx([tour('West Cove', 901), tour('Mid Cove', 902)]))
    expect(legs).toHaveLength(1)
    expect(legs[0].over).toBe(false)
    expect(legs[0].minutes ?? 0).toBeGreaterThan(0)
    expect(legs[0].from).toBe('West Cove tour')
  })
})

describe('the day fits in eight hours, driving included', () => {
  test('a day is its tours, its food stops and the drives between them', () => {
    // The sightseeing tour (2 hrs) and a private driver for half a day
    // (4 hrs), no drive apart, with lunch at the made-up Conch Stand, 10 min
    // from Nassau, after the first: 6 hrs at the tours, 1 hr 30 min at lunch,
    // and the drives tour → lunch → tour as the list prints them.
    const t = dayTime([real(201), real(203)], [eat('Conch Stand', 201)])
    expect(t.tours).toBe(360)
    expect(t.stops).toBe(90)
    expect(t.driving).toBe(20)
    expect(t.driving % 5).toBe(0)
    expect(t.total).toBe(t.tours + t.stops + t.driving)
  })

  test('two tours at one place add no driving; a short hop counts as five minutes', () => {
    // All three real tours, all timed from the region's town.
    expect(dayTime([real(201), real(202), real(203)]).driving).toBe(0)
    expect(legMinutes(0)).toBe(0)
    expect(legMinutes(null)).toBe(0)
    expect(legMinutes(2)).toBe(5)
    expect(legMinutes(28)).toBe(30)
  })

  test('a full day has its driving inside its own eight hours', () => {
    // A made-up "Full day" in Nassau (none of ours is one): its first lunch
    // adds nothing, nor does the drive to it.
    expect(dayTime([fullDay('Nassau', 1)], [eat('Conch Stand', 1)])).toEqual({ tours: 480, stops: 0, driving: 0, total: 480 })
  })

  test('a tour that fits by distance is refused when the day would run past eight hours', () => {
    // The flamingos and the Fish Fry (5 hrs) and a stop at the Conch Stand:
    // 6 hrs 40 min with the drive. The sightseeing tour (2 hrs) is no drive
    // away, and takes the day to 8 hrs 40 min.
    const day = ctx([real(202)], [eat('Conch Stand', 202)])
    const fit = fitTourToDay(real(201), day)
    expect(fit.allowed).toBe(false)
    expect(fit.why).toBe('hours')
    expect(fit.dayMinutes).toBeGreaterThan(DAY_LIMIT_MIN)
    expect(fit.reason).toMatch(/^With it, your day would come to \d+ hrs( \d+ min)? with the drives in between, past the 8 hours one day can hold\. This belongs on a day of its own\.$/)
    expect(fit.reason).toBe('With it, your day would come to 8 hrs 40 min with the drives in between, past the 8 hours one day can hold. This belongs on a day of its own.')
  })

  test('nothing joins a full day, and the refusal does not invent driving', () => {
    // A made-up "Full day" in Nassau joining the flamingos and the Fish Fry
    // (5 hrs), which picks up in the same region.
    const fit = fitTourToDay(fullDay('Nassau', 1), ctx([real(202)]))
    expect(fit.allowed).toBe(false)
    expect(fit.why).toBe('hours')
    expect(fit.reason).toBe('With it, your day would come to 13 hrs, past the 8 hours one day can hold. This belongs on a day of its own.')
  })

  test('a tour that keeps the day within eight hours is allowed, and its length is known', () => {
    // The sightseeing tour (2 hrs) joining the flamingos and the Fish Fry (5 hrs).
    const fit = fitTourToDay(real(201), ctx([real(202)]))
    expect(fit.allowed).toBe(true)
    expect(fit.why).toBeNull()
    expect(fit.dayMinutes).toBeLessThanOrEqual(DAY_LIMIT_MIN)
    expect(fit.dayMinutes).toBe(420)
    // And one that fills them exactly: a private driver (4 hrs) joining a made-up 4-hour line in Nassau.
    expect(fitTourToDay(real(203), ctx([tour('Nassau', 1, 4)]))).toMatchObject({ allowed: true, why: null, dayMinutes: 480 })
    // One past them: the same driver joining the flamingos and the Fish Fry, 9 hrs in all.
    expect(fitTourToDay(real(203), ctx([real(202)]))).toMatchObject({ allowed: false, why: 'hours', dayMinutes: 540 })
  })

  test('exactly eight hours is a full day, not an over one', () => {
    // Two 4-hour tours of the Nassau region, no drive apart: a private driver
    // and a made-up line (no two real tours come to eight hours).
    expect(dayTime([real(203), tour('Nassau', 1, 4)]).total).toBe(DAY_LIMIT_MIN)
    // And with driving, on the made-up Fort, Market and Pier, 15 min apart:
    // 7.5 hrs of tours and 30 min of driving.
    expect(dayTime([tour('Fort', 904, 2.5), tour('Market', 905, 2.5), tour('Pier', 906, 2.5)])).toEqual({ tours: 450, stops: 0, driving: 30, total: DAY_LIMIT_MIN })
  })

  test('a food stop the day has no room for is refused, and says why', () => {
    const fit = fitCandidateStop(eat('Conch Stand'), ctx([real(201), real(202)]))
    expect(fit.verdict).toBe('full')
    expect(fit.allowed).toBe(false)
    expect(fit.label).toBe('Your day is full')
    expect(fit.reason).toMatch(/^Adding it would make your day \d+ hrs( \d+ min)? with the drives in between, past the 8 hours one day can hold\.$/)
  })

  test('a stop with room is judged on distance alone', () => {
    const fit = fitCandidateStop(eat('Ridge Fruit Stand'), ctx([real(203)]))
    expect(fit.allowed).toBe(true)
    expect(dayWithStop(eat('Ridge Fruit Stand'), 203, ctx([real(203)])).fits).toBe(true)
  })

  test('a new order that drives the day past eight hours is refused, with what it adds', () => {
    // From the exact 8-hour day on the made-up Fort, Market and Pier, the
    // Pier moved between the Fort and the Market adds 15 minutes of road.
    const move = canMoveItem(ctx([tour('Fort', 904, 2.5), tour('Market', 905, 2.5), tour('Pier', 906, 2.5)]), 906, -1)
    expect(move.ok).toBe(false)
    expect(move.reason).toBe('That order adds 15 min of driving and takes your day to 8 hrs 15 min, past the 8 hours one day can hold.')
  })

  test('the legs the day list prints add up to the day\'s driving', () => {
    // The sightseeing tour, lunch at the Conch Stand, then a private driver:
    // each line says the drive in from the line above it, lunch included.
    const items = [real(201), real(203)]
    const stops = [eat('Conch Stand', 201)]
    const { nodes } = planDay(ctx(items, stops))
    expect(nodes.map((n) => legNote(n.legIn))).toEqual([
      undefined,
      'About 10 min drive from Nassau Sightseeing Tour',
      'About 10 min drive from Conch Stand',
    ])
    // And for every day of two tours with a stop in any slot. A day with a
    // full-day tour in it ("Full day", or 8 hrs) counts no driving, so those
    // days are left out, as they always were (none of ours is one today).
    const singles = experiences.filter((e) => e.kind === 'single' && !isFullDay(e.duration)).map((e) => real(e.id))
    expect(singles.length).toBeGreaterThan(1)
    for (const a of singles) {
      for (const b of singles) {
        if (a.id === b.id) continue
        for (const e of EATS.slice(0, 6)) {
          for (const slot of [null, a.id, b.id]) {
            const day = ctx([a, b], [{ ...e, afterId: slot }])
            const printed = planDay(day).nodes.reduce((sum, n) => sum + legMinutes(n.legIn?.minutes ?? null), 0)
            expect(printed).toBe(dayTime(day.items, day.stops).driving)
          }
        }
      }
    }
  })

  test('two tours at one place read as right by each other', () => {
    const { nodes } = planDay(ctx([real(201), real(203)]))
    expect(legNote(nodes[1].legIn)).toBe('Right by Nassau Sightseeing Tour')
  })

  test('the server, which never sees the stops, never counts more than the day list does', () => {
    // The checkout route totals tours and the drives between them alone; a
    // stop only adds time, so the server can never refuse a day the page
    // allowed. Every single tour, every pair and every stop, both orders.
    const singles = experiences.filter((e) => e.kind === 'single').map((e) => real(e.id))
    for (const a of singles) {
      for (const b of singles) {
        if (a.id === b.id) continue
        const tours = dayTime([a, b]).total
        for (const e of EATS) {
          for (const slot of [null, a.id, b.id]) {
            expect(dayTime([a, b], [{ ...e, afterId: slot }]).total).toBeGreaterThanOrEqual(tours)
          }
        }
      }
    }
  })
})

describe('a stop is half an hour from what it sits between', () => {
  test('same town is fine', () => {
    const fit = fitCandidateStop(eat('Conch Stand'), ctx([tour('Nassau')]))
    expect(fit.allowed).toBe(true)
  })

  test('a stop 37 minutes from the tour is too far, and says how far', () => {
    // Past the half hour, judged on the rounded figure the card prints.
    const fit = fitCandidateStop(eat('Lagoon Fish Shack'), ctx([tour('Nassau')]))
    expect(fit.allowed).toBe(false)
    expect(fit.verdict).toBe('stranded')
    expect(fit.reason).toContain('about 35 min away')
  })

  test('a stop 27 minutes away stays in the day', () => {
    const fit = fitCandidateStop(eat('Ridge Fruit Stand'), ctx([tour('Nassau')]))
    expect(fit.allowed).toBe(true)
    expect(fit.label).toBe('About 25 min from Nassau tour')
  })

  test('the tolerance does not stretch past the next rounding step', () => {
    // 33 minutes reads as "about 35": past the half hour.
    const fit = fitCandidateStop(eat('Cliffside Coffee'), ctx([tour('Nassau')]))
    expect(fit.allowed).toBe(false)
  })

  test('a stop hours away is refused, and the refusal names the gap', () => {
    const fit = fitCandidateStop(eat('Far Point Grill'), ctx([tour('Nassau')]))
    expect(fit.verdict).toBe('stranded')
    expect(fit.minutes ?? 0).toBeGreaterThan(MAX_STOP_GAP_MIN)
    expect(fit.reason).toContain(`${MAX_STOP_GAP_MIN} minutes`)
  })

  test('the tour AFTER a stop can be what makes it legal', () => {
    // On the made-up coast: the Highway Fritters hung off the West Cove tour is
    // 40 minutes behind it, and 5 minutes ahead of the Mid Cove tour that
    // follows: the near side carries it.
    const items = [tour('West Cove', 901, 2), tour('Mid Cove', 902, 2)]
    const fit = fitStopAfter(eat('Highway Fritters'), 901, ctx(items))
    expect(fit.allowed).toBe(true)
    expect(fit.neighbour).toBe('Mid Cove tour')
  })

  test('the hotel is not an anchor, because it is not chosen yet', () => {
    // Pickup and drop-off are collected at checkout, long after the day is
    // built. A Far Point dinner on a Nassau day is refused on the tours
    // alone, whatever hotel might later turn up, a Far Point one included.
    const fit = fitStopAfter(eat('Far Point Grill'), 1, ctx([tour('Nassau', 1)]))
    expect(fit.allowed).toBe(false)
  })

  test('a town we cannot place is allowed, not refused', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const madeUp = { ...eat('Conch Stand'), name: 'Somewhere', town: 'Nowhere In Particular' } as any
    const fit = fitCandidateStop(madeUp, ctx([tour('Nassau')]))
    expect(fit.verdict).toBe('unknown')
    expect(fit.allowed).toBe(true)
  })
})

describe('a stop whose tour has gone', () => {
  test('is shown at the end and flagged, not silently dropped', () => {
    const stops = [eat('Far Point Grill', 99)] // host id not in the cart
    const { nodes, fits } = planDay(ctx([tour('Nassau', 1)], stops))
    expect(fits.get('Far Point Grill')?.allowed).toBe(false)
    expect(nodes[nodes.length - 1].kind).toBe('stop')
    expect(strandedStops(ctx([tour('Nassau', 1)], stops))).toHaveLength(1)
  })

  test('still takes its time out of the day, but no driving', () => {
    const stops = [eat('Far Point Grill', 99)]
    expect(dayTime([tour('Nassau', 1)], stops)).toEqual({ tours: 180, stops: 90, driving: 0, total: 270 })
  })
})

describe('reordering the day by hand', () => {
  // The made-up coast: every real tour is in one region, no drive from the
  // others, so only a day across made-up places can show a stop holding on to
  // its tour.
  const coastDay = () => {
    const items = [tour('West Cove', 901, 2), tour('Mid Cove', 902, 2)]
    const stops = [eat('Cove Breakfast Shack', 901)] // West Cove breakfast, on the West Cove tour
    return ctx(items, stops)
  }

  test('a stop travels with the tour it follows', () => {
    const day = coastDay()
    const moved = movedOrder(day.items, 901, 1)!
    const { nodes } = planDay({ ...day, items: moved })
    expect(shapeOf(nodes)).toEqual(['Mid Cove', 'West Cove', 'West Cove'])
  })

  test('a legal move is allowed', () => {
    expect(canMoveItem(coastDay(), 901, 1).ok).toBe(true)
  })

  test('a move that would strand a stop is refused, and names it', () => {
    // The Highway Fritters hung off the West Cove tour, legal only because the
    // Mid Cove tour follows it. Send Mid Cove to the front and the stop is
    // left behind West Cove, 40 minutes from anything.
    const items = [tour('West Cove', 901, 2), tour('Mid Cove', 902, 2)]
    const stops = [eat('Highway Fritters', 901)]
    const day = ctx(items, stops)
    expect(planDay(day).fits.get('Highway Fritters')?.allowed).toBe(true)

    const move = canMoveItem(day, 902, -1)
    expect(move.ok).toBe(false)
    expect(move.reason).toBe('That would strand Highway Fritters: it would end up more than 30 minutes from anything beside it.')
  })

  test('a move that would put two distant tours together is refused', () => {
    const items = [tour('West Cove', 901, 2), tour('Mid Cove', 902, 2), tour('East Cove', 903, 2)]
    const move = canMoveItem(ctx(items), 901, 1)
    expect(move.ok).toBe(false)
    expect(move.reason).toContain(`${MAX_TOUR_GAP_MIN}`)
  })

  test('there is nothing off either end of the list', () => {
    const day = coastDay()
    expect(canMoveItem(day, 901, -1).ok).toBe(false)
    expect(movedOrder(day.items, 901, -1)).toBeNull()
  })
})

describe('where a new tour lands', () => {
  test('between the two it is on the way between, not at the end', () => {
    // The made-up coast: Mid Cove lies between West Cove and East Cove.
    const items = [tour('West Cove', 901), tour('East Cove', 903)]
    const at = bestInsertIndex(items, tour('Mid Cove', 902))
    expect(at).toBe(1)
  })

  test('an empty day takes it first', () => {
    expect(bestInsertIndex([], tour('Nassau'))).toBe(0)
  })
})
