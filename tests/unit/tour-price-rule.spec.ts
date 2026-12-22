import { describe, test, expect, vi } from 'vitest'
import { experiences, tourOperatorCost, tourPrice, zonesSold, isZonePriced, TOUR_MARGIN, type Experience } from '@/lib/experiences'
import type { TourZone } from '@/lib/tour-zones'

/**
 * The tour price rule: the family's one rule, the owner's 15%. Every tour,
 * paused ones included, from every region it is sold in, for every party of 1
 * to 12 (the most checkout takes):
 *
 *  - MAPL keeps 15% of the operator's rate after card fees (3.7% + US$0.30 on
 *    a US-dollar charge) and after paying the operator its rate in full (the
 *    price carries no allowance for what paying the operator costs): never
 *    less, and never a whole dollar more (the price is rounded up to the
 *    dollar, nothing else);
 *  - the operator's rate is untouched (the price rule never reads it back);
 *  - a per-person tour never charges n guests more than n times the price
 *    for one, so "per person" on the page is never contradicted at checkout.
 *
 * The rates are our tour partner's public prices standing in for his net
 * rates (lib/partner-status.json); the rule is the same when they arrive.
 *
 * Every real tour is priced for the party by area. Four made-up tours, ids 951
 * and up, put the other three ways a card can price through the same rule:
 * per person by area, and per person or for the group with one price.
 */
vi.mock('@/lib/catalogue', async (orig) => {
  const { CATALOG } = await orig<typeof import('@/lib/catalogue')>()
  const made = (id: number, title: string, pricing: Record<string, unknown>) => ({ ...CATALOG[0], id, title, pricing })
  return {
    CATALOG: [
      ...CATALOG,
      made(951, 'Walking Day (test)', { mode: 'per_person', baseRate: 95, tierMax: 12, extraPerPerson: 95, zoneRates: { nassau: 95 } }),
      made(952, 'Boat Day (test)', { mode: 'per_person', baseRate: 180, tierMax: 12, extraPerPerson: 180, zoneRates: { nassau: 180 } }),
      made(953, 'Jet Ski, One Price (test)', { mode: 'per_person', baseRate: 80, tierMax: 4, extraPerPerson: 70 }),
      made(954, 'Group Day, One Price (test)', { mode: 'group', baseRate: 300, tierMax: 4, extraPerPerson: 80, perPersonAddon: 10 }),
    ],
  }
})

// What MAPL keeps of a price: the card fee comes off and the operator is paid its rate in full.
const kept = (price: number, cost: number) => price * (1 - 0.037) - 0.3 - cost

type Priced = Experience & { pricing: NonNullable<Experience['pricing']> }
const tours = experiences.filter((e): e is Priced => !!e.pricing)
const cases = tours.flatMap((e) => {
  const zones: (TourZone | null)[] = isZonePriced(e.pricing) ? zonesSold(e.pricing) : [null]
  return zones.flatMap((zone) => Array.from({ length: 12 }, (_, i) => ({ e, zone, n: i + 1 })))
})

describe('tour prices: 15% of the operator’s rate after card fees', () => {
  test('the margin is the one the owner chose', () => {
    expect(TOUR_MARGIN).toBe(0.15)
  })

  test('every tour, area and party: MAPL keeps 15% of the operator rate, and at most a dollar of rounding over it', () => {
    // The 4 real tours, each sold from its one region, and the 4 made up above, for parties of 1 to 12.
    expect(tours.filter((e) => e.id < 900).map((e) => e.id)).toEqual([201, 202, 203, 204])
    expect(tours).toHaveLength(8)
    expect(cases).toHaveLength(8 * 12)
    for (const { e, zone, n } of cases) {
      const cost = tourOperatorCost(e.pricing, n, zone)
      const price = tourPrice(e.pricing, n, zone)
      const where = `${e.id} ${e.title} ${zone ?? 'any area'} x${n}`
      expect(kept(price, cost), where).toBeGreaterThanOrEqual(cost * 0.15 - 1e-9)
      // A dollar less would keep under 15%: the price is the lowest whole dollar that keeps it.
      expect(kept(price - 1, cost), where).toBeLessThan(cost * 0.15)
    }
  })

  test('a per-person tour never charges a party more than the price for one, times the party', () => {
    const perPerson = cases.filter(({ e }) => e.pricing.mode === 'per_person')
    expect(perPerson).toHaveLength(3 * 12)
    for (const { e, zone, n } of perPerson) {
      expect(tourPrice(e.pricing, n, zone), `${e.id} x${n}`).toBeLessThanOrEqual(n * tourPrice(e.pricing, 1, zone))
    }
  })

  test('a tour priced for the party charges everyone it covers the same, and never less for one guest more', () => {
    for (const { e, zone, n } of cases.filter(({ e }) => e.id < 900)) {
      const where = `${e.id} x${n}`
      if (n <= e.pricing.tierMax) expect(tourPrice(e.pricing, n, zone), where).toBe(e.price)
      else expect(tourPrice(e.pricing, n, zone), where).toBeGreaterThan(tourPrice(e.pricing, n - 1, zone))
    }
  })

  test('worked by hand: (rate x guests x 1.15 + $0.30) / 0.963, rounded up to the dollar', () => {
    const byId = (id: number) => tours.find((t) => t.id === id)!.pricing
    // For the party, the rule on the party's rate. Nassau Sightseeing Tour, $150 for up to five, for 2:
    // $150 x 1.15 = $172.50, + $0.30 = $172.80, / 0.963 = $179.44: $180.
    expect(tourPrice(byId(201), 2, 'nassau')).toBe(180)
    // And $30 for each guest past five, for 8: $240 x 1.15 = $276.00, + $0.30 = $276.30, / 0.963 = $286.92: $287.
    expect(tourPrice(byId(201), 8, 'nassau')).toBe(287)
    // Nassau Tour with Flamingos & Fish Fry, $250 for up to seven, for 7: $250 x 1.15 = $287.50, + $0.30 = $287.80, / 0.963 = $298.86: $299.
    expect(tourPrice(byId(202), 7, 'nassau')).toBe(299)
    // Private Driver for Half a Day, $200 for up to seven, for 4: $200 x 1.15 = $230.00, + $0.30 = $230.30, / 0.963 = $239.15: $240.
    expect(tourPrice(byId(203), 4, 'nassau')).toBe(240)
    // Per person, the rule on every guest's rate. $95 (made up), for 2: $190 x 1.15 = $218.50, + $0.30 = $218.80, / 0.963 = $227.21: $228.
    expect(tourPrice(byId(951), 2, 'nassau')).toBe(228)
    // $180 (made up), for 4: $720 x 1.15 = $828.00, + $0.30 = $828.30, / 0.963 = $860.12: $861.
    expect(tourPrice(byId(952), 4, 'nassau')).toBe(861)
  })
})
