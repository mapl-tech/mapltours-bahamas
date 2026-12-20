import { describe, test, expect } from 'vitest'
import {
  DESTINATIONS, buildQuote, driverCost, getTransferPrice,
  CARD_RATE, CARD_FIXED, TRANSFER_MARGIN, MAX_TRANSFER_PASSENGERS, ROUND_TRIP_DISCOUNT,
  type TransferTripType,
} from '@/lib/airport-transfers'

/**
 * The ride price rule (owner, Nov 24 2026, on the first of these sites: "reduce
 * both to 15%", and "Exactly 15% on every ride"), as this site keeps it on our
 * partner's card. Every hotel and villa row on the card, both trip types, every
 * party the checkout takes (1 to 7):
 *
 *  - MAPL keeps 15% of the driver's rate after card fees (3.7% + US$0.30 on a
 *    US-dollar charge), paying the driver taken as free: never less, and never
 *    a whole dollar more (the price is rounded up to the dollar, nothing else);
 *  - a round trip's driver rate is twice the one-way rate, because our partner
 *    quotes each direction and no price for the two together;
 *  - what the guest is quoted is what the server charges.
 *
 * The rates are samples until our partner confirms them
 * (lib/partner-status.json); the rule is real.
 */

// What MAPL keeps of a price: the card fee comes off, the driver is paid in full, and paying him is free.
const kept = (price: number, cost: number) => price * (1 - 0.037) - 0.3 - cost

const TRIPS: TransferTripType[] = ['one_way', 'round_trip']
const cases = DESTINATIONS.flatMap((d) =>
  TRIPS.flatMap((trip) => Array.from({ length: MAX_TRANSFER_PASSENGERS }, (_, i) => ({ d, trip, pax: i + 1 }))),
)

describe('ride prices: 15% after card fees', () => {
  test('the constants: card fees on a US-dollar charge, a 15% margin and no round-trip discount', () => {
    expect(CARD_RATE).toBe(0.037)
    expect(CARD_FIXED).toBe(0.3)
    expect(TRANSFER_MARGIN).toBe(0.15)
    expect(ROUND_TRIP_DISCOUNT).toBe(0)
  })

  test('every hotel, trip and party: MAPL keeps 15% of the driver rate, and at most a dollar of rounding over it', () => {
    // 46 rows on the card (Dec 20 2026), 14 cases each.
    expect(DESTINATIONS.length).toBe(46)
    expect(cases.length).toBe(644)
    for (const { d, trip, pax } of cases) {
      const cost = driverCost(d.id, trip, pax)!
      const price = getTransferPrice(d.id, trip, pax)!
      const where = `${d.id} ${trip} x${pax}`
      expect(kept(price, cost), where).toBeGreaterThanOrEqual(cost * 0.15 - 1e-9)
      // A dollar less would keep under 15%: the price is the lowest whole dollar that keeps it.
      expect(kept(price - 1, cost), where).toBeLessThan(cost * 0.15)
      // What the guest is quoted is what the server charges.
      expect(buildQuote(d.id, trip, pax)!.priceUsd, where).toBe(price)
    }
  })

  test('every hotel and party: the round trip\'s driver rate is twice the one-way rate, to the cent', () => {
    for (const { d, trip, pax } of cases) {
      if (trip !== 'round_trip') continue
      const oneWay = driverCost(d.id, 'one_way', pax)!
      expect(driverCost(d.id, 'round_trip', pax), `${d.id} x${pax}`).toBe(Math.round(oneWay * 2 * 100) / 100)
    }
  })

  test('the fares, worked out by hand from the card', () => {
    // The Cove at Atlantis (Paradise Island): US$50 a way for two, US$100 for a round trip.
    // (50 x 1.15 + 0.30) / 0.963 = 60.02, rounded up; (100 x 1.15 + 0.30) / 0.963 = 119.73.
    expect(driverCost('atlantis-the-cove', 'round_trip', 2)).toBe(100)
    expect(getTransferPrice('atlantis-the-cove', 'one_way', 2)).toBe(61)
    expect(getTransferPrice('atlantis-the-cove', 'round_trip', 2)).toBe(120)
    // The same hotel for 7 (five extra at US$4, 70 a way): (70 x 1.15 + 0.30) / 0.963 = 83.90;
    // round trip 140: (140 x 1.15 + 0.30) / 0.963 = 167.50.
    expect(getTransferPrice('atlantis-the-cove', 'one_way', 7)).toBe(84)
    expect(getTransferPrice('atlantis-the-cove', 'round_trip', 7)).toBe(168)
    // The cheapest fare on the card: Rosewood Baha Mar (Cable Beach), US$22 a way.
    // (22 x 1.15 + 0.30) / 0.963 = 26.58; round trip 44: (44 x 1.15 + 0.30) / 0.963 = 52.86.
    expect(getTransferPrice('rosewood-baha-mar', 'one_way', 1)).toBe(27)
    expect(getTransferPrice('rosewood-baha-mar', 'round_trip', 1)).toBe(53)
    // The cruise port for 4 (two extra at US$4.40, 47.80 a way): (47.80 x 1.15 + 0.30) / 0.963 = 57.39.
    expect(driverCost('nassau-cruise-port', 'one_way', 4)).toBe(47.8)
    expect(getTransferPrice('nassau-cruise-port', 'one_way', 4)).toBe(58)
    // Montagu's other hotel or villa, US$47 a way: (47 x 1.15 + 0.30) / 0.963 = 56.44; round trip 94: (94 x 1.15 + 0.30) / 0.963 = 112.56.
    expect(getTransferPrice('montagu-other', 'one_way', 1)).toBe(57)
    expect(getTransferPrice('montagu-other', 'round_trip', 1)).toBe(113)
  })
})
