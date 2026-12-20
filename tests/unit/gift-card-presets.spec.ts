import { describe, expect, test } from 'vitest'
import { GIFT_PRESETS } from '@/components/GiftCardsView'
import { experiences, tourPrice, zonesSold } from '@/lib/experiences'
import { cheapestFare } from '@/lib/airport-transfers'
import { isTourPaused } from '@/lib/tour-pause'

/**
 * A gift card's preset amount must buy what its line says: "The Nassau sightseeing tour, for up to five" on a $200 card
 * is a promise. Each line that names a tour carries `buys` (each tour's catalogue id and the party), and those tours'
 * prices for that party, from the zone they are sold in, have to fit in the amount together. When the partner's agreed
 * rates or a published rate card move a price past an amount, this fails and the line is rewritten.
 */
const NUMBER = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
/** The word on a line that names each tour. */
const NAMED: Record<number, RegExp> = { 201: /sightseeing/i, 202: /flamingo/i, 203: /driver/i }
const priceOf = (id: number, party: number) => {
  const e = experiences.find((x) => x.id === id)!
  return tourPrice(e.pricing, party, zonesSold(e.pricing)[0] ?? null)
}

describe('gift card presets buy what they say', () => {
  test('a line either names what it buys, or says it goes toward it and is less than the cheapest tour', () => {
    const cheapest = Math.min(...experiences.map((e) => e.price))
    for (const p of GIFT_PRESETS) {
      const names = Object.values(NAMED).some((re) => re.test(p.desc))
      expect(!!p.buys?.length, p.desc).toBe(names)
      if (!p.buys) {
        expect(p.desc, p.label).toMatch(/^Toward /)
        expect(p.amount, p.label).toBeLessThan(cheapest)
      }
    }
    // Some of them buy a tour outright, and the smallest pays for a ride by itself.
    expect(GIFT_PRESETS.filter((p) => p.buys).length).toBeGreaterThanOrEqual(3)
    expect(GIFT_PRESETS[0].amount).toBeGreaterThanOrEqual(cheapestFare('one_way'))
  })

  test.each(GIFT_PRESETS.filter((p) => p.buys))('$amount: $desc', (p) => {
    for (const { tour, party } of p.buys!) {
      const e = experiences.find((x) => x.id === tour)
      expect(e, `tour ${tour}`).toBeDefined()
      expect(isTourPaused(tour), `${e!.title} is paused`).toBe(false)
      // The line says the tour and the party it is priced on ("for up to five"): no more guests than the price covers.
      expect(p.desc, e!.title).toMatch(NAMED[tour])
      expect(p.desc, `${party} guests`).toMatch(new RegExp(`\\bfor (up to )?${NUMBER[party]}\\b`))
      for (let n = 1; n <= party; n++) expect(priceOf(tour, n), `${e!.title} for ${n}`).toBeLessThanOrEqual(priceOf(tour, party))
    }
    const total = p.buys!.reduce((sum, b) => sum + priceOf(b.tour, b.party), 0)
    expect(total, p.desc).toBeLessThanOrEqual(p.amount)
  })

  test('the amounts rise and each label is its amount', () => {
    for (let i = 1; i < GIFT_PRESETS.length; i++) expect(GIFT_PRESETS[i].amount).toBeGreaterThan(GIFT_PRESETS[i - 1].amount)
    for (const p of GIFT_PRESETS) expect(p.label).toBe(`$${p.amount}`)
  })

  test('a ride is never promised at an amount: its fares are samples until the partner agrees them', () => {
    for (const p of GIFT_PRESETS) if (/\bride\b/i.test(p.desc)) expect(p.desc, p.label).toMatch(/^Toward /)
  })
})
