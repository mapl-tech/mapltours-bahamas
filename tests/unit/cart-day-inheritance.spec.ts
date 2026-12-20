import { describe, test, expect, beforeEach } from 'vitest'
import { useCartStore } from '../../lib/cart'
import { singleExperiences } from '../../lib/experiences'
import { dayTime } from '../../lib/day-route'
import { DAY_LIMIT_MIN } from '../../lib/day-hours'

/**
 * A checkout is one day, one party size. ReviewStep enforces that by
 * collapsing every line onto items[0], which makes the FIRST line's values
 * authoritative for the whole cart.
 *
 * That is why a new line cannot be seeded from constants. bestInsertIndex
 * orders the day by geography, so a tour added second frequently lands first,
 * and constants at index 0 became the whole cart's party size and date. A
 * guest who chose four travelers was re-quoted and dispatched for one.
 *
 * Here every tour of a region is timed from the region's town, so a second
 * tour from the same region is no drive from the first and always lands
 * first: the case this file exists for is the everyday one. Every tour we
 * sell is in one region (Nassau & Paradise Island), so it is every second
 * tour.
 */
describe('adding a tour to a day that already exists', () => {
  // The sightseeing tour (2 hrs) and a private driver for half a day (4 hrs): one region, one day.
  const a = singleExperiences.find((e) => e.id === 201)!
  const b = singleExperiences.find((e) => e.id === 203)!
  beforeEach(() => useCartStore.getState().clearCart())

  test('the two tours share a region and fit one day', () => {
    expect(Object.keys(a.pricing.zoneRates ?? {})).toEqual(['nassau'])
    expect(Object.keys(b.pricing.zoneRates ?? {})).toEqual(['nassau'])
    expect(dayTime([a, b]).total).toBeLessThanOrEqual(DAY_LIMIT_MIN)
  })

  test('inherits the party size already chosen', () => {
    const s = () => useCartStore.getState()
    s().addItem(a)
    s().updateTravelers(a.id, 4)
    s().addItem(b)
    expect(s().items).toHaveLength(2)
    for (const item of s().items) expect(item.travelers).toBe(4)
  })

  test('inherits the date already chosen, wherever the new tour is slotted', () => {
    const s = () => useCartStore.getState()
    s().addItem(a)
    s().updateDate(a.id, '2026-10-01')
    s().addItem(b)
    // The new tour is the one slotted first.
    expect(s().items[0].id).toBe(b.id)
    for (const item of s().items) expect(item.date).toBe('2026-10-01')
  })

  test('the first tour in an empty cart still gets the defaults', () => {
    const s = () => useCartStore.getState()
    s().addItem(a)
    expect(s().items[0].travelers).toBe(1)
    expect(s().items[0].date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  test('collapsing onto items[0] is now a no-op, whichever line leads', () => {
    const s = () => useCartStore.getState()
    s().addItem(a)
    s().updateTravelers(a.id, 3)
    s().updateDate(a.id, '2026-11-05')
    s().addItem(b)
    const first = s().items[0]
    expect(first.travelers).toBe(3)
    expect(first.date).toBe('2026-11-05')
  })
})
