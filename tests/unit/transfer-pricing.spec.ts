import { describe, test, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import {
  areaFromPrice,
  cheapestFare,
  extraGuestRange,
  extraGuestWords,
  getTransferPrice,
  getDestination,
  driverCost,
  buildQuote,
  zoneFromPrice,
  zonePriceRange,
  DESTINATIONS,
  INCLUDED_PASSENGERS,
  INCLUDED_WORDS,
  MAX_TRANSFER_PASSENGERS,
  ZONES,
  type TransferZone,
} from '../../lib/airport-transfers'

/**
 * The /transfers hero advertises "From $X to <area>" for three areas
 * (components/transfers/TransfersView HERO_AREAS), and the page description
 * and the home page say "from $X" for the whole card (cheapestFare). If a
 * figure is ever higher than the cheapest fare we actually sell to that place,
 * the site is advertising a price it will not honour. These tests hold that
 * line.
 */

const HERO: Array<{ zone: TransferZone; label: string }> = [
  { zone: 'NAS:cable-beach', label: 'Cable Beach' },
  { zone: 'NAS:downtown', label: 'Downtown' },
  { zone: 'NAS:paradise-island', label: 'Paradise Island' },
]

describe('advertised "from" prices', () => {
  test('the hero strip advertises exactly these areas, cheapest first, and says the party they are for', () => {
    const src = readFileSync(new URL('../../components/transfers/TransfersView.tsx', import.meta.url), 'utf8')
    const block = /const HERO_AREAS[^=]*=\s*\[([\s\S]*?)\n\]/.exec(src)?.[1] ?? ''
    const listed = Array.from(block.matchAll(/\{\s*zone:\s*'([^']+)',\s*label:\s*'([^']+)'\s*\}/g), (m) => ({ zone: m[1], label: m[2] }))
    expect(listed).toEqual(HERO)
    const fares = HERO.map((h) => zoneFromPrice(h.zone, 'one_way'))
    expect(fares).toEqual([...fares].sort((a, b) => a - b))
    // A fare is for one or two guests here, so the strip may not read "flat per vehicle".
    expect(src).toContain('one-way, for {INCLUDED_WORDS}')
    expect(INCLUDED_WORDS).toBe('1 or 2 guests')
    expect(src).not.toMatch(/flat per vehicle/i)
  })

  for (const { zone, label } of HERO) {
    test(`${label}: the label names the area it prices`, () => {
      expect(ZONES[zone].label).toContain(label)
    })

    test(`${label}: no destination is cheaper than the advertised figure`, () => {
      const advertised = zoneFromPrice(zone, 'one_way')
      const matching = DESTINATIONS.filter((d) => d.zone === zone)
      expect(matching.length).toBeGreaterThan(0)
      for (const d of matching) {
        const price = getTransferPrice(d.id, 'one_way')
        expect(price).not.toBeNull()
        expect(advertised).toBeLessThanOrEqual(price as number)
      }
    })

    test(`${label}: the advertised figure is one we actually sell`, () => {
      const advertised = zoneFromPrice(zone, 'one_way')
      const sold = DESTINATIONS.filter((d) => d.zone === zone).map((d) => getTransferPrice(d.id, 'one_way'))
      expect(sold).toContain(advertised)
    })
  }

  test('the strip shows the current rate card', () => {
    // Documents today's numbers. If the rate table moves, this fails loudly
    // rather than the hero quietly advertising something stale. Worked out by
    // hand from the card for one or two guests, (rate x 1.15 + 0.30) / 0.963,
    // rounded up:
    //   Cable Beach, US$22:      (25.30 + 0.30) / 0.963 = 26.58, so $27
    //   Downtown, US$36:         (41.40 + 0.30) / 0.963 = 43.30, so $44
    //   Paradise Island, US$50:  (57.50 + 0.30) / 0.963 = 60.02, so $61
    expect(zoneFromPrice('NAS:cable-beach', 'one_way')).toBe(27)
    expect(zoneFromPrice('NAS:downtown', 'one_way')).toBe(44)
    expect(zoneFromPrice('NAS:paradise-island', 'one_way')).toBe(61)
  })

  test('the whole card\'s "from" (the page description, the home page) is a fare we sell, and none is cheaper', () => {
    // US$22 a way to Cable Beach: $27, as above; a round trip is two of them, US$44: (50.60 + 0.30) / 0.963 = 52.86, so $53.
    expect(cheapestFare('one_way')).toBe(27)
    expect(cheapestFare('round_trip')).toBe(53)
    for (const trip of ['one_way', 'round_trip'] as const) {
      const sold = DESTINATIONS.map((d) => getTransferPrice(d.id, trip) as number)
      expect(sold).toContain(cheapestFare(trip))
      for (const p of sold) expect(p).toBeGreaterThanOrEqual(cheapestFare(trip))
    }
  })

  test('one fare covers every hotel in an area, so no page has to say "from" of one', () => {
    for (const z of Object.keys(ZONES) as TransferZone[]) {
      for (const trip of ['one_way', 'round_trip'] as const) {
        const r = zonePriceRange(z, trip)
        expect(r.min, `${z} ${trip}`).toBe(r.max)
        expect(r.min, `${z} ${trip}`).toBe(zoneFromPrice(z, trip))
      }
    }
  })

  test('round-trip is dearer than one-way for every area', () => {
    for (const z of Object.keys(ZONES) as TransferZone[]) {
      expect(zoneFromPrice(z, 'round_trip')).toBeGreaterThan(zoneFromPrice(z, 'one_way'))
    }
  })

  test('a named place (areaFromPrice, for blog sentences): an unknown one returns 0 rather than a misleading price', () => {
    expect(areaFromPrice('Sosúa', 'one_way')).toBe(0)
    expect(areaFromPrice('Exuma', 'one_way')).toBe(0)
  })

  test('a named place: matching is case-insensitive, and the figure is the cheapest row named for it', () => {
    expect(areaFromPrice('atlantis', 'one_way')).toBe(areaFromPrice('Atlantis', 'one_way'))
    expect(areaFromPrice('Atlantis', 'one_way')).toBe(getTransferPrice('atlantis-the-royal', 'one_way'))
    expect(areaFromPrice('Atlantis', 'one_way')).toBe(61)
    expect(areaFromPrice('Baha Mar', 'round_trip')).toBe(53)
  })
})

/**
 * Every row of an area prices exactly like its "Other hotel or villa" row:
 * the transfers FAQ promises a villa is "priced like the hotels around it". A
 * cheaper hotel row would silently undercut the advertised "from" figure, and
 * a dearer one would make the villa row's promise untrue.
 */
describe('a villa is priced like the hotels around it', () => {
  test('every hotel prices exactly like its area\'s "Other hotel or villa" row, at every party size', () => {
    for (const d of DESTINATIONS.filter((x) => x.hotelId && x.area !== 'cruise-port')) {
      const other = getDestination(`${d.area}-other`)
      expect(other, d.id).toBeTruthy()
      for (let pax = 1; pax <= MAX_TRANSFER_PASSENGERS; pax++) {
        for (const trip of ['one_way', 'round_trip'] as const) {
          expect(getTransferPrice(d.id, trip, pax), `${d.id} ${trip} x${pax}`).toBe(getTransferPrice(other!.id, trip, pax))
        }
      }
    }
  })

  test('the fares by area for one or two guests, worked out by hand', () => {
    // (rate x 1.15 + 0.30) / 0.963, rounded up; a round trip is twice the rate.
    //   Cruise port 39:   (44.85 + 0.30) / 0.963 = 46.88, $47;  78 -> (89.70 + 0.30) / 0.963 = 93.46, $94
    //   Lyford Cay 29:    (33.35 + 0.30) / 0.963 = 34.94, $35;  58 -> (66.70 + 0.30) / 0.963 = 69.57, $70
    //   South Ocean 35:   (40.25 + 0.30) / 0.963 = 42.11, $43;  70 -> (80.50 + 0.30) / 0.963 = 83.90, $84
    //   Montagu 47:       (54.05 + 0.30) / 0.963 = 56.44, $57;  94 -> (108.10 + 0.30) / 0.963 = 112.56, $113
    //   Downtown 36:      $44;                                  72 -> (82.80 + 0.30) / 0.963 = 86.29, $87
    //   Paradise 50:      $61;                                  100 -> (115.00 + 0.30) / 0.963 = 119.73, $120
    const want: Record<TransferZone, [number, number]> = {
      'NAS:paradise-island': [61, 120], 'NAS:cable-beach': [27, 53], 'NAS:downtown': [44, 87], 'NAS:cruise-port': [47, 94],
      'NAS:lyford-cay': [35, 70], 'NAS:south-ocean': [43, 84], 'NAS:montagu': [57, 113],
    }
    expect(Object.fromEntries((Object.keys(ZONES) as TransferZone[]).map((z) => [z, [zoneFromPrice(z, 'one_way'), zoneFromPrice(z, 'round_trip')]]))).toEqual(want)
  })

  test('a round trip never costs more than two one-ways', () => {
    // The card fee's fixed part is charged once and the price is rounded up once, so it is equal or a dollar or two
    // under. The site never calls that a discount.
    for (const d of DESTINATIONS) {
      for (let pax = 1; pax <= MAX_TRANSFER_PASSENGERS; pax++) {
        const ow = getTransferPrice(d.id, 'one_way', pax) as number
        const rt = getTransferPrice(d.id, 'round_trip', pax) as number
        expect(rt, `${d.id} x${pax}`).toBeLessThanOrEqual(ow * 2)
        expect(rt, `${d.id} x${pax}`).toBeGreaterThanOrEqual(ow * 2 - 2)
      }
    }
  })

  test('every destination id in the catalog is unique', () => {
    // A duplicated id would make getDestination return the first match and
    // silently price the wrong property.
    const ids = DESTINATIONS.map((d) => d.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

/**
 * The transfers picker offers "I don't see my hotel". That option carries a
 * sentinel value which must never reach a pricing path: the UI holds it in a
 * separate boolean, and these tests pin the layer beneath, so the guarantee
 * survives even if someone later wires the sentinel into destinationId.
 */
describe('unlisted-hotel sentinel cannot produce a price', () => {
  const SENTINEL = '__not-listed__'

  test('it is not a real destination', () => {
    expect(getDestination(SENTINEL)).toBeUndefined()
    expect(DESTINATIONS.some((d) => d.id === SENTINEL)).toBe(false)
  })

  test('it yields no price, one-way or round-trip', () => {
    expect(getTransferPrice(SENTINEL, 'one_way')).toBeNull()
    expect(getTransferPrice(SENTINEL, 'round_trip')).toBeNull()
  })

  test('it yields no quote, so nothing can be added to the cart', () => {
    expect(buildQuote(SENTINEL, 'round_trip', 2)).toBeNull()
    expect(buildQuote(SENTINEL, 'one_way', 1)).toBeNull()
  })

  test('the empty string, and a sister site\'s hotel, behave the same way', () => {
    for (const id of ['', 'pop-casa-marina-beach-and-reef', 'riu-ocho-rios']) {
      expect(getTransferPrice(id, 'one_way'), id).toBeNull()
      expect(buildQuote(id, 'one_way', 1), id).toBeNull()
    }
  })
})

describe('no transfer sells below fully loaded cost', () => {
  // Fully loaded: the driver's rate and the card fee on a US-dollar charge
  // (3.7% + US$0.30). Paying the partner is taken as free; if he is ever paid
  // by a route that costs money, the price has to carry that cost.
  const CARD_RATE = 0.037
  const CARD_FIXED = 0.30

  test('every destination, both directions, every party, nets a positive margin', () => {
    for (const d of DESTINATIONS) {
      for (const tripType of ['one_way', 'round_trip'] as const) {
        for (let pax = 1; pax <= MAX_TRANSFER_PASSENGERS; pax++) {
          const price = getTransferPrice(d.id, tripType, pax)
          const cost = driverCost(d.id, tripType, pax)
          expect(price).not.toBeNull()
          expect(cost).not.toBeNull()
          const net = price! - cost! - (price! * CARD_RATE + CARD_FIXED)
          expect(net, `${d.id} ${tripType} x${pax} nets ${net.toFixed(2)}`).toBeGreaterThan(0)
        }
      }
    }
  })
})

/**
 * Our partner's fare is for the first two guests and so much for each one
 * after, to seven, and the customer price MUST still carry MAPL's margin and
 * fees on top: these tests pin what the driver is paid AND that the marked-up
 * price moves with it.
 */
describe('a fare covers two guests, and each one after adds the same', () => {
  test('what the driver is paid, by hand', () => {
    expect(INCLUDED_PASSENGERS).toBe(2)
    // Paradise Island: US$48 for two and the US$2 toll, then US$4 each.
    expect([1, 2, 3, 4, 5, 6, 7].map((n) => driverCost('atlantis-the-royal', 'one_way', n))).toEqual([50, 50, 54, 58, 62, 66, 70])
    expect([2, 7].map((n) => driverCost('atlantis-the-royal', 'round_trip', n))).toEqual([100, 140])
    // Downtown: US$36 for two, then US$4.40 each.
    expect([2, 3, 4, 7].map((n) => driverCost('british-colonial-nassau', 'one_way', n))).toEqual([36, 40.4, 44.8, 58])
  })

  test('what the guest pays, by hand', () => {
    // Paradise Island, 4 guests: (58 x 1.15 + 0.30) / 0.963 = 69.57, $70; 7 guests: (80.50 + 0.30) / 0.963 = 83.90, $84.
    expect([2, 3, 4, 5, 6, 7].map((n) => getTransferPrice('atlantis-the-royal', 'one_way', n))).toEqual([61, 65, 70, 75, 80, 84])
    expect([2, 3, 4, 5, 6, 7].map((n) => getTransferPrice('atlantis-the-royal', 'round_trip', n))).toEqual([120, 130, 139, 149, 158, 168])
    // Cable Beach, 3 guests: (26 x 1.15 + 0.30) / 0.963 = 31.36, $32.
    expect([2, 3, 4, 5, 6, 7].map((n) => getTransferPrice('grand-hyatt-baha-mar', 'one_way', n))).toEqual([27, 32, 37, 41, 46, 51])
    // Downtown, 5 guests: (49.20 x 1.15 + 0.30) / 0.963 = 59.07, $60.
    expect([2, 3, 4, 5, 6, 7].map((n) => getTransferPrice('british-colonial-nassau', 'one_way', n))).toEqual([44, 49, 54, 60, 65, 70])
  })

  test('one guest and two pay the same, and every guest after adds to it, on every row', () => {
    for (const d of DESTINATIONS) {
      for (const trip of ['one_way', 'round_trip'] as const) {
        expect(getTransferPrice(d.id, trip, 1), d.id).toBe(getTransferPrice(d.id, trip, 2))
        expect(getTransferPrice(d.id, trip), d.id).toBe(getTransferPrice(d.id, trip, 2))
        for (let n = 3; n <= MAX_TRANSFER_PASSENGERS; n++) {
          expect(getTransferPrice(d.id, trip, n)!, `${d.id} ${trip} ${n}`).toBeGreaterThan(getTransferPrice(d.id, trip, n - 1)!)
        }
      }
    }
  })

  test('"each extra guest adds $4 to $6" is read off the card, and is exactly the steps it sells at', () => {
    const steps = (trip: 'one_way' | 'round_trip') => {
      const out = new Set<number>()
      for (const d of DESTINATIONS) for (let n = 3; n <= MAX_TRANSFER_PASSENGERS; n++) out.add(getTransferPrice(d.id, trip, n)! - getTransferPrice(d.id, trip, n - 1)!)
      return Array.from(out).sort((a, b) => a - b)
    }
    expect(steps('one_way')).toEqual([4, 5, 6])
    expect(extraGuestRange('one_way')).toEqual({ min: 4, max: 6 })
    expect(extraGuestWords('one_way')).toBe('$4 to $6')
    expect(extraGuestRange('round_trip')).toEqual({ min: steps('round_trip')[0], max: steps('round_trip').slice(-1)[0] })
  })

  test('buildQuote clamps to the vehicle and prices the clamped party', () => {
    const q = buildQuote('atlantis-the-royal', 'one_way', 9)
    expect(q?.passengers).toBe(7)
    expect(q?.priceUsd).toBe(getTransferPrice('atlantis-the-royal', 'one_way', 7))
    expect(buildQuote('atlantis-the-royal', 'one_way', 0)?.passengers).toBe(1)
  })
})
