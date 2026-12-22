import { describe, test, expect, vi } from 'vitest'
import { render } from '@react-email/render'
import BookingConfirmed from '@/emails/BookingConfirmed'
import { experiences, tourPrice } from '@/lib/experiences'

/**
 * The tour confirmation's line caption. A tour sold at one price for the party
 * must never print a per-person price: the stored per-head figure is only the
 * total divided by the heads, and "2 guests · $90.00 each" beside a $180.00
 * total is a price nobody was charged.
 *
 * Every tour here is priced for the party (the first test pins it), so the two
 * tests of a price per person use a tour of this file's own, added to the
 * catalogue the email reads: id 901.
 */
vi.mock('@/lib/catalogue', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/catalogue')>()
  const base = real.CATALOG.find((e) => e.id === 201)!
  return {
    ...real,
    CATALOG: [
      ...real.CATALOG,
      // $90 a person, from everywhere.
      { ...base, id: 901, title: 'Test tour per person', pricing: { mode: 'per_person', baseRate: 90, tierMax: 12, extraPerPerson: 90 } },
    ],
  }
})

const text = async (el: React.ReactElement) => (await render(el, { plainText: true })).replace(/\s+/g, ' ')
const base = { bookingRef: 'MAPL-TEST0001', firstName: 'Alex', lastName: 'Morgan', email: 'alex.morgan@example.com', phone: null, pickup: 'Grand Hyatt Baha Mar', dropoff: 'Grand Hyatt Baha Mar', currency: 'USD' }
const line = (id: number, travelers: number, total: number) => {
  const e = experiences.find((x) => x.id === id)!
  return { experienceId: id, title: e.title, destination: e.destination, date: '2027-02-18', travelers, pricePerPerson: Math.round((total / travelers) * 100) / 100, linePrice: total }
}
const guests = (n: number) => `${n} ${n === 1 ? 'guest' : 'guests'}`

describe('the tour confirmation never invents a per-person price', () => {
  test('every tour on sale is priced for the party, from its one pickup region', async () => {
    const { CATALOG } = await vi.importActual<typeof import('@/lib/catalogue')>('@/lib/catalogue')
    expect(CATALOG.map((e) => e.id)).toEqual([201, 202, 203, 204])
    for (const e of CATALOG) {
      expect(e.pricing.mode, e.title).toBe('group')
      expect(Object.keys(e.pricing.zoneRates ?? {}), e.title).toEqual(['nassau'])
    }
  })

  test.each([201, 202, 203])('tour %i, for one, two, the party its price covers and one more: the party and the total, no "each"', async (id) => {
    const tour = experiences.find((e) => e.id === id)!
    const limit = tour.pricing.tierMax!
    for (const n of [1, 2, limit, limit + 1]) {
      const total = tourPrice(tour.pricing, n, 'nassau')
      const t = await text(BookingConfirmed({ ...base, totalPaid: total, items: [line(id, n, total)] }))
      expect(t, `${n}`).toContain(guests(n))
      expect(t, `${n}`).not.toMatch(/ each\b| per person/)
      expect(t, `${n}`).toContain(`$${total.toFixed(2)}`)
    }
  })

  test('not even where the total divides evenly: the sightseeing tour for two, $180, would read $90 a head', async () => {
    // ($150 x 1.15 + $0.30) / 0.963 = 179.44, so $180 for up to five.
    const tour = experiences.find((e) => e.id === 201)!
    expect(tourPrice(tour.pricing, 2, 'nassau')).toBe(180)
    const t = await text(BookingConfirmed({ ...base, totalPaid: 180, items: [line(201, 2, 180)] }))
    expect(t).toContain('2 guests')
    expect(t).not.toMatch(/ each\b|\$90/)
  })

  test('a tour sold per person says its per-person price when it multiplies back exactly', async () => {
    const tour = experiences.find((e) => e.id === 901)!
    expect(tour.pricing.mode).toBe('per_person')
    // 2 x $90 = $180: ($180 x 1.15 + $0.30) / 0.963 = 215.26, so $216, which is $108 each.
    const total = tourPrice(tour.pricing, 2)
    expect(total).toBe(216)
    const t = await text(BookingConfirmed({ ...base, totalPaid: total, items: [line(901, 2, total)] }))
    expect(t).toContain('2 guests · $108.00 each')
    expect(t).toContain('$216.00')
  })

  test('and prints none when its total does not divide evenly', async () => {
    // 3 x $90 = $270: ($270 x 1.15 + $0.30) / 0.963 = 322.74, so $323, which is $107.666... each.
    const tour = experiences.find((e) => e.id === 901)!
    expect(tourPrice(tour.pricing, 3)).toBe(323)
    const t = await text(BookingConfirmed({ ...base, totalPaid: 323, items: [line(901, 3, 323)] }))
    expect(t).toContain('3 guests')
    expect(t).not.toMatch(/ each\b/)
  })

  test('a line with no tour id (an older caller) prints no per-person price', async () => {
    const t = await text(BookingConfirmed({ ...base, totalPaid: 180, items: [{ title: 'Nassau Sightseeing Tour', destination: 'Nassau', date: '2027-02-18', travelers: 2, pricePerPerson: 90, linePrice: 180 }] }))
    expect(t).toContain('2 guests')
    expect(t).not.toMatch(/ each\b/)
  })
})
