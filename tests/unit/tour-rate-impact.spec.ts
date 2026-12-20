import { describe, test, expect, vi, beforeAll, afterAll } from 'vitest'
import { experiences, tourPrice, type TourPricing } from '@/lib/experiences'
import { cardOf, type RateCard } from '@/lib/tour-rates'
import { describeParties, guestPriceAt, partiesMoved, placesCompared } from '@/lib/tour-rate-impact'
import { TOUR_ZONES, type TourZone } from '@/lib/tour-zones'

/**
 * The review step on /admin/tour-rates: what a rate change does to guests.
 * It must never show "no change" for a change that moves big groups only,
 * and never quote a "from" price for a place the tour is not sold from.
 *
 * Every real tour is sold from one region, for the party; the shapes the desk
 * still edits across several regions, or per person, are held to made-up
 * cards, the first on four made-up regions beside the real one (mocked in
 * below, switched on only where a describe block says so).
 */

/**
 * Four made-up pickup regions, switched on beside the real one by
 * withMadeUpRegions(): four other islands, where no tour of ours runs, the
 * real region last. Switched off, lib/tour-zones is exactly as it ships.
 */
const regions = vi.hoisted(() => ({ on: false, madeUp: ['freeport', 'exuma', 'eleuthera', 'abaco'] }))
vi.mock('@/lib/tour-zones', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/tour-zones')>()
  const zones = (): string[] => (regions.on ? [...regions.madeUp, ...real.TOUR_ZONES] : [...real.TOUR_ZONES])
  return {
    ...real,
    get TOUR_ZONES() { return zones() },
    isTourZone: (v: unknown) => typeof v === 'string' && zones().includes(v),
  }
})
function withMadeUpRegions() {
  beforeAll(() => { regions.on = true })
  afterAll(() => { regions.on = false })
}
/** Rates and regions written on the made-up regions: lib/tour-zones' types know only the real one. */
const rates = (r: Record<string, number>) => r as TourPricing['zoneRates']
const region = (z: string) => z as TourZone
const ratesOf = (c: RateCard) => c.pricing.zoneRates as Record<string, number>

/** A real tour's card, to change freely. */
const real = (id: number): RateCard => structuredClone(cardOf(experiences.find((e) => e.id === id)!))
/** Nassau Sightseeing Tour: $150 for the party of up to five, $30 for each guest past five, from Nassau & Paradise Island only. */
const SIGHTSEEING = 201
/** Made up, as no real tour is priced so: $90 a person, from the same region. */
const PER_HEAD: RateCard = { pricing: { mode: 'per_person', baseRate: 90, tierMax: 12, extraPerPerson: 90, zoneRates: { nassau: 90 } }, minGuests: 1 }
const perHead = (): RateCard => structuredClone(PER_HEAD)
/** For the group by pickup region, from every region (the four made up and the real one): $400 to $190 for 1 to 4, and $50 for each guest past four. */
const AREA: RateCard = {
  pricing: { mode: 'group', baseRate: 190, tierMax: 4, extraPerPerson: 50, zoneRates: rates({ freeport: 400, exuma: 300, eleuthera: 280, abaco: 230, nassau: 190 }) },
  minGuests: 1,
}
/** One price for the group from everywhere: $360 for 1 to 4, then $100 a person for the whole group. */
const ONE_PRICE: RateCard = { pricing: { mode: 'group', baseRate: 360, tierMax: 4, extraPerPerson: 100 }, minGuests: 1 }
const area = (): RateCard => structuredClone(AREA)
const onePrice = (): RateCard => structuredClone(ONE_PRICE)
const ALL = Array.from({ length: 12 }, (_, i) => i + 1)

describe('guestPriceAt (with the made-up regions)', () => {
  withMadeUpRegions()

  test('a tour priced by area: the zone’s price where it is sold, nothing anywhere else', () => {
    const d = area()
    expect(guestPriceAt(d, 2, region('freeport'))).toBe(478) // ($400 x 1.15 + $0.30) / 0.963 = 477.98, rounded up
    expect(guestPriceAt(d, 2, 'nassau')).toBe(228) // ($190 x 1.15 + $0.30) / 0.963 = 227.21, rounded up
    expect(guestPriceAt(d, 2, null)).toBeNull() // checkout refuses it without a sold zone: never the "from"
    delete ratesOf(d).exuma
    expect(guestPriceAt(d, 2, region('exuma'))).toBeNull()
    // A tour's own card: its one region's price, nothing from the four made-up regions beside it.
    const m = real(SIGHTSEEING)
    expect(guestPriceAt(m, 2, 'nassau')).toBe(180) // $150 for up to five: ($150 x 1.15 + $0.30) / 0.963 = 179.44, rounded up
    expect(guestPriceAt(m, 7, 'nassau')).toBe(252) // $150 + 2 x $30 = $210: ($210 x 1.15 + $0.30) / 0.963 = 251.09, rounded up
    for (const z of regions.madeUp) expect(guestPriceAt(m, 2, region(z)), z).toBeNull()
    expect(guestPriceAt(m, 2, null)).toBeNull()
    // The same for a card priced per person.
    expect(guestPriceAt(perHead(), 2, 'nassau')).toBe(216) // 2 x $90 = $180: ($180 x 1.15 + $0.30) / 0.963 = 215.26, rounded up
    for (const z of regions.madeUp) expect(guestPriceAt(perHead(), 2, region(z)), z).toBeNull()
    expect(guestPriceAt(perHead(), 2, null)).toBeNull()
  })

  test('a tour with one price: the same anywhere, and the price checkout charges', () => {
    const r = onePrice()
    expect(guestPriceAt(r, 3, null)).toBe(tourPrice(r.pricing, 3))
    expect(guestPriceAt(r, 3, region('freeport'))).toBe(tourPrice(r.pricing, 3))
  })
})

describe('placesCompared (with the made-up regions)', () => {
  withMadeUpRegions()

  test('every area either card sells from, in the regions’ order; "anywhere else" only when one card is priced by area', () => {
    expect(placesCompared(area(), area())).toEqual([...TOUR_ZONES])
    expect([...TOUR_ZONES]).toEqual([...regions.madeUp, 'nassau'])
    expect(placesCompared(onePrice(), onePrice())).toEqual([null])
    expect(placesCompared(onePrice(), area())).toEqual([...TOUR_ZONES, null])
    const freeportOnly = area()
    freeportOnly.pricing.zoneRates = rates({ freeport: 400 })
    const nassauOnly = area()
    nassauOnly.pricing.zoneRates = { nassau: 190 }
    expect(placesCompared(freeportOnly, nassauOnly)).toEqual(['freeport', 'nassau'])
    // A tour's own card: its one region.
    expect(placesCompared(real(SIGHTSEEING), real(SIGHTSEEING))).toEqual(['nassau'])
  })
})

describe('partiesMoved: every group size whose guest price moves (with the made-up regions)', () => {
  withMadeUpRegions()

  test('an area’s flat rate moves every group size', () => {
    const after = area()
    ratesOf(after).freeport = 420
    expect(partiesMoved(area(), after)).toEqual(ALL)
    // The sightseeing tour's rate for its region covers one to five, and every bigger party pays it too.
    const own = real(SIGHTSEEING)
    ratesOf(own).nassau = 160
    expect(partiesMoved(real(SIGHTSEEING), own)).toEqual(ALL)
  })

  test('a rate every guest pays moves every group size: any change to a per-person tour’s rate', () => {
    const after = perHead()
    ratesOf(after).nassau = 94
    expect(partiesMoved(perHead(), after)).toEqual(ALL)
  })

  test('the extra-person rate moves only groups past the first rate', () => {
    const after = area()
    after.pricing.extraPerPerson = 60
    expect(partiesMoved(area(), after)).toEqual([5, 6, 7, 8, 9, 10, 11, 12])
    const r = onePrice()
    r.pricing.extraPerPerson = 45
    expect(partiesMoved(onePrice(), r)).toEqual([5, 6, 7, 8, 9, 10, 11, 12])
    // The sightseeing tour's rate covers five: its extra guest moves six and up.
    const own = real(SIGHTSEEING)
    own.pricing.extraPerPerson = 35
    expect(partiesMoved(real(SIGHTSEEING), own)).toEqual([6, 7, 8, 9, 10, 11, 12])
  })

  test('the group rate moves only the groups it covers', () => {
    const r = onePrice()
    r.pricing.baseRate = 210
    expect(partiesMoved(onePrice(), r)).toEqual([1, 2, 3, 4])
  })

  test('an add-on moves everyone; the smallest party moves no price', () => {
    const addon = area()
    addon.pricing.perPersonAddon = 30
    expect(partiesMoved(area(), addon)).toEqual(ALL)
    const min = area()
    min.minGuests = 2
    expect(partiesMoved(area(), min)).toEqual([])
    const realMin = real(SIGHTSEEING)
    realMin.minGuests = 2
    expect(partiesMoved(real(SIGHTSEEING), realMin)).toEqual([])
  })

  test('stopping an area moves every group size there', () => {
    const after = area()
    delete ratesOf(after).freeport
    expect(partiesMoved(area(), after)).toEqual(ALL)
  })
})

describe('the tours as they are sold: one region', () => {
  test('a tour’s card is compared at its one region, and is sold nowhere else', () => {
    expect([...TOUR_ZONES]).toEqual(['nassau'])
    for (const { id } of experiences) {
      expect(placesCompared(real(id), real(id)), String(id)).toEqual(['nassau'])
      expect(guestPriceAt(real(id), 2, null), String(id)).toBeNull()
    }
    // The sightseeing tour, $150 for up to five: ($150 x 1.15 + $0.30) / 0.963 = 179.44, rounded up.
    expect(guestPriceAt(real(SIGHTSEEING), 2, 'nassau')).toBe(180)
    const raised = real(SIGHTSEEING)
    ratesOf(raised).nassau = 160
    expect(partiesMoved(real(SIGHTSEEING), raised)).toEqual(ALL)
  })
})

describe('describeParties', () => {
  test.each([
    [[], 'no group size'],
    [ALL, 'every group size'],
    [[1], '1 person'],
    [[3], '3 people'],
    [[5, 6, 7, 8, 9, 10, 11, 12], 'groups of 5 to 12'],
    [[2, 5], 'groups of 2 and 5'],
    [[1, 2, 3, 9, 10], 'groups of 1 to 3 and 9 to 10'],
    [[1, 3, 5, 6, 7], 'groups of 1, 3 and 5 to 7'],
  ])('%j reads "%s"', (ns, words) => {
    expect(describeParties(ns as number[])).toBe(words)
  })
})
