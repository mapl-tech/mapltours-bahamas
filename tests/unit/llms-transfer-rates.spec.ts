import { describe, test, expect, beforeAll } from 'vitest'
import { GET } from '../../app/llms.txt/route'
import { GET as FULL } from '../../app/llms-full.txt/route'
import { DESTINATIONS, MAX_TRANSFER_PASSENGERS, cheapestFare, extraGuestWords, getTransferPrice, reopensAhead, type TransferTripType } from '../../lib/airport-transfers'
import { OUT_OF_DATE_HOTEL_IDS, onePricePerArea } from '../../lib/llms-text'
import { TRANSFER_AREAS, areaName, areaPath } from '../../lib/transfer-areas'

/**
 * llms.txt and llms-full.txt are read verbatim by answer engines, which lift fare sentences straight into
 * recommendations ("Nassau airport to Paradise Island costs $61 one way"). These tests hold every fare to what
 * checkout charges today, worked here from getTransferPrice, so a rate card change flows through with no edit and a
 * typed or rounded figure fails.
 */
const SITE = 'https://mapltoursbahamas.com'
const usd = (n: number) => `$${n.toLocaleString('en-US')}`
const fare = (id: string, trip: TransferTripType, n = 1) => {
  const p = getTransferPrice(id, trip, n)
  if (p == null) throw new Error(`${id} has no ${trip} fare`)
  return p
}
const rowsOf = (slug: string) => DESTINATIONS.filter((d) => d.area === slug)
/** The one fare every row in an area has for this party (the card prices by area); a second fails here. */
const areaFare = (slug: string, trip: TransferTripType, n: number) => {
  const all = new Set(rowsOf(slug).map((d) => fare(d.id, trip, n)))
  expect(all.size, `${slug} ${trip} ${n}`).toBe(1)
  return Array.from(all)[0]
}
/** 2 stands for the fare's own party, 1 or 2 guests; then each size to the largest booked online. */
const SIZES = Array.from({ length: MAX_TRANSFER_PASSENGERS - 1 }, (_, i) => 2 + i)

describe('llms.txt and llms-full.txt ride fares', () => {
  let body: string
  let full: string

  beforeAll(async () => {
    body = await GET().text()
    full = await FULL().text()
  })

  test('the fare table is what checkout charges, to every area, for 1 or 2 and each party to the seats', () => {
    expect(body).toContain(`| Area | Trip | 1 or 2 guests | ${SIZES.slice(1).map((n) => `${n} guests`).join(' | ')} |`)
    // Each cell is the whole party's fare, as checkout charges it, and the line over the table says so.
    expect(body).toContain('Each fare is the total for the whole party, not a price per person:\n\n| Area | Trip |')
    expect(TRANSFER_AREAS).toHaveLength(7)
    for (const a of TRANSFER_AREAS) {
      expect(fare(rowsOf(a.slug)[0].id, 'one_way', 1), a.slug).toBe(fare(rowsOf(a.slug)[0].id, 'one_way', 2))
      for (const [trip, label] of [['one_way', 'One way'], ['round_trip', 'Round trip']] as const) {
        const row = `| [${areaName(a)}](${SITE}${areaPath(a)}) | ${label} | ${SIZES.map((n) => usd(areaFare(a.slug, trip, n))).join(' | ')} |`
        expect(body, row).toContain(row)
        expect(full, row).toContain(row)
      }
    }
    // Paradise Island today, worked by hand from the card: 50 x 1.15 + 0.30, over 0.963, is $60.02, so $61.
    expect([2, 3, 7].map((n) => areaFare('paradise-island', 'one_way', n))).toEqual([61, 65, 84])
  })

  test('what each extra guest adds is said in one range for each trip, and that 8 or more are quoted by email', () => {
    for (const text of [body, full]) {
      expect(text).toContain(`adds ${extraGuestWords('one_way')} one way or ${extraGuestWords('round_trip')} to a round trip, up to ${MAX_TRANSFER_PASSENGERS} in all`)
      expect(text).toContain(`${MAX_TRANSFER_PASSENGERS + 1} or more are quoted by email`)
    }
    // The ranges hold every step on the card.
    for (const trip of ['one_way', 'round_trip'] as const) {
      const steps = DESTINATIONS.flatMap((d) => SIZES.slice(1).map((n) => fare(d.id, trip, n) - fare(d.id, trip, n - 1)))
      expect(extraGuestWords(trip), trip).toBe(`$${Math.min(...steps)} to $${Math.max(...steps)}`)
    }
  })

  test('a round trip is told as two rides booked together, never as a saving', () => {
    expect(body).toContain('A round trip is both rides booked together, the ride to the hotel and the ride back to the airport.')
    expect(full).toContain('A round trip is the ride to the hotel and the ride back to the airport, booked together.')
    for (const text of [body, full]) {
      expect(text).not.toMatch(/two one-ways|\d(?:\.\d)?% (?:from|off)|round trip[^.]*\bsav|\bsav(?:e|es|ing) (?:you|up|\$|\d)/i)
    }
  })

  test('the floor is the true cheapest one-way fare', () => {
    const cheapest = Math.min(...DESTINATIONS.map((d) => fare(d.id, 'one_way', 1)))
    expect(cheapestFare('one_way')).toBe(cheapest)
    expect(body).toContain(`from ${usd(cheapest)} one way`)
    for (const m of Array.from(body.matchAll(/\$(\d[\d,]*) one way/g))) {
      const n = Number(m[1].replace(/,/g, ''))
      // "adds $4 to $6 one way" is what a guest adds, not a fare.
      if (n >= 10) expect(n).toBeGreaterThanOrEqual(cheapest)
    }
  })

  test('llms-full lists every place by area with its booking page and the area\'s fares', () => {
    expect(onePricePerArea()).toBe(true)
    expect(full).toContain('The fare is set by the area, the same for every hotel and villa in it.')
    for (const a of TRANSFER_AREAS) {
      const start = full.indexOf(`### [${areaName(a)}](${SITE}${areaPath(a)})`)
      expect(start, a.slug).toBeGreaterThan(-1)
      const ends = [full.indexOf('\n### ', start + 4), full.indexOf('\n## ', start)].filter((i) => i > 0)
      const block = full.slice(start, Math.min(...ends))
      expect(block, a.slug).toContain(`For 1 or 2 guests: ${usd(areaFare(a.slug, 'one_way', 2))} one way or ${usd(areaFare(a.slug, 'round_trip', 2))} round trip.`)
      for (const d of rowsOf(a.slug)) {
        const listed = !d.hotelId || !OUT_OF_DATE_HOTEL_IDS.has(d.hotelId)
        expect(block.includes(`](${SITE}/transfers/${d.id})`), d.id).toBe(listed)
      }
    }
    // No name on the card is out of date today; an id put on that list would leave both files.
    expect(Array.from(OUT_OF_DATE_HOTEL_IDS)).toEqual([])
  })

  test('a hotel listed as closed says so in llms-full, until that date has passed', async () => {
    const row = DESTINATIONS.find((d) => d.id === 'graycliff-hotel')!
    row.reopens = 'Q1 2099'
    try {
      expect(reopensAhead(row.reopens)).toBe('Q1 2099')
      expect(await FULL().text()).toContain(`- [${row.name}](${SITE}/transfers/${row.id}) (reopening Q1 2099)`)
      row.reopens = '2001'
      expect(await FULL().text()).not.toContain('(reopening 2001)')
    } finally {
      delete row.reopens
    }
  })

  test('llms.txt is short: no hotel rows, and the long file for the rest', () => {
    expect(Buffer.byteLength(body)).toBeLessThan(20_000)
    for (const d of DESTINATIONS) expect(body, d.id).not.toContain(`/transfers/${d.id})`)
    expect(body).toContain(`[Everything in full](${SITE}/llms-full.txt)`)
  })
})
