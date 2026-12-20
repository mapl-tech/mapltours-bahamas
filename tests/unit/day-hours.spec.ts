import { describe, test, expect, beforeEach, vi } from 'vitest'
import { computeDayScore } from '../../lib/day-score'
import { DAILY_HOUR_LIMIT, STOP_HOURS, useCartStore } from '../../lib/cart'
import { DAY_LIMIT_MIN, formatDayTime } from '../../lib/day-hours'
import { EATS } from '../../lib/eats'
import { experiences } from '../../lib/experiences'

/**
 * A day is the tours, the free food stops and the drives between them.
 *
 * A stop costs MAPL nothing and the guest pays the venue directly, but it
 * fills the same day as a tour, and so does the road between them. Counting
 * either as zero let someone book eight hours of tours and then the lunches
 * and the driving on top, producing an itinerary no driver could run. These
 * also guard the thing that would be worst to get wrong: the hours the BAR
 * shows must equal the hours the checkout GATE enforces.
 *
 * A tour's duration is the whole outing, hotel to hotel, and every tour is
 * timed from the town of its region, Nassau, the one region our tour partner
 * runs from (lib/drive-points), so no two tours are a drive apart. The site
 * has no food stops yet (lib/eats is empty). So the stops here, and the places
 * a drive apart, are made up and added to the real drive table (the mocks
 * below); the tours named by id are real.
 */

const geo = vi.hoisted(() => {
  /** A made-up food stop in Nassau: its drive to the region town, in minutes. */
  const STOPS = [
    { name: 'Conch Stand', town: 'Nassau', toTown: { Nassau: 10 } as Record<string, number> },
    { name: 'Harbour Bakery', town: 'Nassau', toTown: { Nassau: 6 } as Record<string, number> },
  ]
  /** Made-up tour sites: two piers 15 min apart; a fort, a market and a pier 20 min apart in a row. */
  const SITES: Record<number, string> = { 911: 'North Pier', 912: 'South Pier', 921: 'Fort', 922: 'Market', 923: 'Old Pier' }
  const pairKey = (a: string, b: string) => [a, b].sort().join('|')
  const PAIRS: Record<string, number> = {
    [pairKey('site:911', 'site:912')]: 15,
    [pairKey('site:921', 'site:922')]: 20,
    [pairKey('site:922', 'site:923')]: 20,
    [pairKey('site:921', 'site:923')]: 40,
    [pairKey('stop:Conch Stand', 'stop:Harbour Bakery')]: 5,
  }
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
    const stops = new Map(STOPS.map((s) => [`stop:${s.name}`, s]))
    const between = (a: string, b: string): number => {
      const ia = index.get(a)
      const ib = index.get(b)
      if (ia !== undefined && ib !== undefined) return realAt(ia, ib)
      const listed = PAIRS[pairKey(a, b)]
      if (listed !== undefined) return listed
      const stop = stops.get(a) ?? stops.get(b)
      const other = stops.has(a) ? b : a
      const town = stop && index.has(other) ? townOf(other) : null
      return town && stop!.toTown[town] !== undefined ? stop!.toTown[town] : FAR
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
  const sites = Object.fromEntries(Object.entries(geo.SITES).map(([id, name]) => [id, { destination: name, name, lat: 0, lng: 0, source: 'made up for this test' }]))
  const doors = Object.fromEntries(geo.STOPS.map((s) => [s.name, { town: s.town, lat: 0, lng: 0, source: 'made up for this test' }]))
  return { ...real, TOUR_SITES: { ...real.TOUR_SITES, ...sites }, STOP_VENUES: doors }
})
vi.mock('@/lib/eats', () => ({
  EATS: geo.STOPS.map((s) => ({
    name: s.name, town: s.town, parish: 'New Providence', knownFor: 'a made-up stop', image: '', mapsQuery: s.name,
    description: 'A made-up food stop for the day tests.',
  })),
}))

let nextId = 5000
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const tour = (hours: number, date = '2026-09-01', extra: Record<string, unknown> = {}): any => ({
  id: nextId++, title: 'Tour', destination: 'Nassau', parish: 'New Providence',
  duration: `${hours} hrs`, date, travelers: 1, category: 'Adventure',
  price: 100, pricing: { mode: 'group', baseRate: 100, tierMax: 4, extraPerPerson: 0 },
  ...extra,
})

/** A test tour at one of the made-up sites. */
const at = (id: number, hours: number) => tour(hours, '2026-09-01', { id, title: `${geo.SITES[id]} tour`, destination: geo.SITES[id] })

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const real = (id: number): any => ({ ...experiences.find((e) => e.id === id)!, travelers: 2, date: '2026-09-01' })

const stop = (name: string, afterId: number | null) => ({ ...EATS.find((e) => e.name === name)!, afterId })

describe('the day score counts the whole day', () => {
  test('a stop adds an hour and a half, and the drive to it', () => {
    const t = tour(4)
    const withoutStops = computeDayScore([t])
    const withOneStop = computeDayScore([t], [stop('Conch Stand', t.id)])
    expect(withOneStop.time.stops).toBe(STOP_HOURS * 60)
    expect(withOneStop.time.driving).toBe(10)
    expect(withOneStop.time.total - withoutStops.time.total).toBe(STOP_HOURS * 60 + withOneStop.time.driving)
  })

  test('the drive between two tours is part of the day', () => {
    // Two tours of one region are no drive apart: the sightseeing tour and the
    // flamingos with the Fish Fry are seven hours of tours, no driving.
    const region = computeDayScore([real(201), real(202)])
    expect(region.time.tours).toBe(420)
    expect(region.time.driving).toBe(0)
    // So the rule runs on two made-up piers 15 min apart.
    const s = computeDayScore([at(911, 2), at(912, 2)])
    expect(s.time.tours).toBe(240)
    expect(s.time.driving).toBeGreaterThan(0)
    expect(s.hours).toBe(s.time.total / 60)
  })

  test('the drives can push a day of tours that fits over the cap', () => {
    // 7.5 hrs at three made-up sites 20 min apart in a row: in that order the
    // road between them adds 40 minutes.
    const day = [at(921, 2.5), at(922, 2.5), at(923, 2.5)]
    const s = computeDayScore(day)
    expect(s.time.tours).toBeLessThanOrEqual(DAY_LIMIT_MIN)
    expect(s.time.total).toBeGreaterThan(DAY_LIMIT_MIN)
    expect(s.isOver).toBe(true)
    expect(s.nudge).toBe(`${formatDayTime(s.time.total - DAY_LIMIT_MIN)} past 8 hours: remove a tour or a food stop`)
  })

  test('stops can push an otherwise-legal day over the cap', () => {
    const t = tour(7)
    expect(computeDayScore([t]).isOver).toBe(false)
    const over = computeDayScore([t], [stop('Conch Stand', t.id), stop('Harbour Bakery', t.id)])
    expect(over.hours).toBeGreaterThan(DAILY_HOUR_LIMIT)
    expect(over.isOver).toBe(true)
  })

  test('an empty cart with no tours still reports zero', () => {
    expect(computeDayScore([]).hours).toBe(0)
    expect(computeDayScore([]).time.total).toBe(0)
  })

  test('the busiest day is the one scored, with its own stops', () => {
    const a = tour(6, '2026-09-01')
    const b = tour(2, '2026-09-05')
    const s = computeDayScore([a, b], [stop('Conch Stand', a.id)])
    expect(s.date).toBe('2026-09-01')
    expect(s.time.tours).toBe(360)
    expect(s.time.stops).toBe(90)
  })

  test('room left is said in hours and minutes, drives included', () => {
    expect(computeDayScore([tour(2)]).nudge).toBe('Room for 6 hrs more in your day, drives included, or book it as it is')
    // Two tours at one place, no driving between them: 4 hrs 30 min used.
    expect(computeDayScore([tour(2), tour(2.5)]).nudge).toBe('3 hrs 30 min left: mix in a different category for more variety')
  })
})

describe('the bar and the checkout gate count the same day', () => {
  const s = () => useCartStore.getState()
  beforeEach(() => s().clearCart())

  test('the store, the score and the gate agree, minute for minute', () => {
    // A private driver for half a day (4 hrs) with two made-up stops, placed
    // by the store.
    s().addItem(real(203))
    s().addStop({ ...stop('Conch Stand', null), afterId: undefined })
    s().addStop({ ...stop('Harbour Bakery', null), afterId: undefined })
    const { items, stops } = s()
    expect(items).toHaveLength(1)
    expect(stops).toHaveLength(2)
    const score = computeDayScore(items, stops)
    expect(score.time.driving).toBeGreaterThan(0)
    const days = s().dayTimesByDate()
    expect(Object.keys(days)).toHaveLength(1)
    expect(Object.values(days)[0]).toEqual(score.time)
    expect(s().maxDailyHours()).toBe(score.hours)
    expect(s().isDayOverLimit()).toBe(score.isOver)
  })

  test('the store refuses a tour or a stop that would take the day past eight hours', () => {
    // The sightseeing tour (2 hrs), the flamingos and the Fish Fry (5 hrs) and
    // a made-up hour in Nassau: exactly 8. The private driver (4 hrs) finds no
    // room even before that hour goes in.
    for (const id of [201, 202]) s().addItem(real(id))
    s().addItem(real(203))
    expect(s().items.map((i) => i.id).sort()).toEqual([201, 202])
    s().addItem(tour(1, '2026-09-01', { kind: 'single' }))
    expect(s().items).toHaveLength(3)
    expect(Object.values(s().dayTimesByDate())[0].total).toBe(DAY_LIMIT_MIN)
    // Full: another tour does not go in (a private driver), nor does a lunch.
    s().addItem(real(203))
    expect(s().items.map((i) => i.id)).not.toContain(203)
    s().addStop({ ...stop('Conch Stand', null), afterId: undefined })
    expect(s().stops).toHaveLength(0)
    expect(s().isDayOverLimit()).toBe(false)
    expect(s().remainingHoursToday()).toBe(0)
  })
})
