import { describe, test, expect, vi, beforeAll, afterAll } from 'vitest'
import { experiences, type TourPricing } from '@/lib/experiences'
import { cardOf, kindOf, parseRateCard, type RateCard } from '@/lib/tour-rates'
import { TOUR_ZONES } from '@/lib/tour-zones'
import { draftOf, rawCard } from '@/components/admin/TourRatesDesk'

/**
 * The prices desk (/admin/tour-rates) and the four ways a card can price.
 *
 * The danger with any shape is the editor: a desk that only knew "by pickup
 * area, for the group" would open a per-person card and save it back as one
 * price for a party of four. So: opening any card and saving it untouched
 * gives back the same card.
 *
 * Every tour here is sold from one region, Nassau & Paradise Island, at one
 * price for its group (area). The desk still edits a price per person, the two
 * ways with one price everywhere, and cards sold from several regions, so
 * those are held to the synthetic cards below, on four made-up regions beside
 * the real one (mocked in below, switched on only where a describe block says
 * so).
 */

/**
 * Four made-up pickup regions, switched on beside the real one by
 * withMadeUpRegions(), the real region last. Switched off, lib/tour-zones is
 * exactly as it ships.
 */
const regions = vi.hoisted(() => ({
  on: false,
  labels: { grand_bahama: 'Freeport & Grand Bahama', exuma: 'Great Exuma', eleuthera: 'Eleuthera & Harbour Island', abaco: 'Marsh Harbour & Abaco' } as Record<string, string>,
}))
vi.mock('@/lib/tour-zones', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/tour-zones')>()
  const zones = (): string[] => (regions.on ? [...Object.keys(regions.labels), ...real.TOUR_ZONES] : [...real.TOUR_ZONES])
  return {
    ...real,
    get TOUR_ZONES() { return zones() },
    // Labels are only ever looked up by region, so the made-up ones can stay while their regions are off.
    TOUR_ZONE_LABEL: { ...regions.labels, ...real.TOUR_ZONE_LABEL },
    isTourZone: (v: unknown) => typeof v === 'string' && zones().includes(v),
  }
})
function withMadeUpRegions() {
  beforeAll(() => { regions.on = true })
  afterAll(() => { regions.on = false })
}
/** Rates written on the made-up regions: lib/tour-zones' types know only the real one. */
const rates = (r: Record<string, number>) => r as TourPricing['zoneRates']

const parsed = (raw: unknown): RateCard => {
  const r = parseRateCard(raw)
  if (!r.ok) throw new Error(r.error)
  return r.card
}

/** One card of every shape the desk edits (canonical, as parseRateCard returns it). */
const SHAPES: Record<string, RateCard> = {
  'for the group, one price': { pricing: { mode: 'group', baseRate: 360, tierMax: 4, extraPerPerson: 100 }, minGuests: 1 },
  'per person, one price, 2 or more': { pricing: { mode: 'per_person', baseRate: 120, tierMax: 4, extraPerPerson: 110 }, minGuests: 2 },
  'for the group by region': {
    pricing: { mode: 'group', baseRate: 190, tierMax: 4, extraPerPerson: 50, zoneRates: rates({ grand_bahama: 400, exuma: 300, eleuthera: 280, abaco: 230, nassau: 190 }) },
    minGuests: 1,
  },
  'for the group by region, with an add-on': {
    pricing: { mode: 'group', baseRate: 190, tierMax: 4, extraPerPerson: 50, zoneRates: rates({ grand_bahama: 400, exuma: 300, eleuthera: 280, abaco: 230, nassau: 190 }), perPersonAddon: 30 },
    minGuests: 1,
  },
  'per person by region, from every region': {
    pricing: { mode: 'per_person', baseRate: 90, tierMax: 12, extraPerPerson: 90, zoneRates: rates({ grand_bahama: 150, exuma: 100, eleuthera: 90, abaco: 100, nassau: 100 }) },
    minGuests: 1,
  },
}
const tour = (id: number) => experiences.find((e) => e.id === id)!
/** A card the catalogue has none of: $90 a person from the one real region. */
const perPerson = (): RateCard => ({ pricing: { mode: 'per_person', baseRate: 90, tierMax: 12, extraPerPerson: 90, zoneRates: { nassau: 90 } }, minGuests: 1 })
/** Nassau Sightseeing Tour: $150 for a group of up to 5, $30 for each guest past five. */
const sightseeing = () => cardOf(tour(201))

describe('the prices desk keeps a tour’s card as it is priced', () => {
  test('every tour in the catalogue: open, save untouched, the same card', () => {
    expect([...TOUR_ZONES]).toEqual(['nassau'])
    for (const e of experiences) {
      const card = cardOf(e)
      expect(parsed(rawCard(draftOf(card))), e.title).toEqual(card)
    }
  })

  test('the catalogue is priced for the group by its one region, and the desk opens each as it is', () => {
    expect(experiences.map((e) => [e.id, kindOf(cardOf(e))])).toEqual([[201, 'area'], [202, 'area'], [203, 'area'], [204, 'area']])
    for (const e of experiences) expect(draftOf(cardOf(e)).kind, e.title).toBe('area')
  })

  test('a card per person from the one region opens as one, and comes back the same', () => {
    expect(parsed(perPerson())).toEqual(perPerson())
    expect(draftOf(perPerson()).kind).toBe('area_person')
    expect(parsed(rawCard(draftOf(perPerson())))).toEqual(perPerson())
  })
})

describe('the prices desk keeps a card of every other shape as it is priced (with the made-up regions)', () => {
  withMadeUpRegions()

  test('a card of every other shape the desk edits', () => {
    for (const [name, card] of Object.entries(SHAPES)) {
      expect(parsed(card), `${name} is canonical`).toEqual(card)
      expect(parsed(rawCard(draftOf(card))), name).toEqual(card)
    }
    // A card from the real region alone, with the made-up regions beside it, still comes back as it is.
    for (const card of [perPerson(), sightseeing()]) expect(parsed(rawCard(draftOf(card)))).toEqual(card)
  })

  test('the desk names each of the four ways', () => {
    const kinds = new Set(Object.values(SHAPES).map((c) => kindOf(c)))
    expect(Array.from(kinds).sort()).toEqual(['area', 'area_person', 'group', 'per_person'])
    for (const [name, card] of Object.entries(SHAPES)) expect(draftOf(card).kind, name).toBe(kindOf(card))
  })

  test('per person by area sends no tier and no bigger-group rate, whatever the hidden fields hold', () => {
    for (const card of [perPerson(), SHAPES['per person by region, from every region']]) {
      const draft = { ...draftOf(card), tierMax: 'not a number', extraPerPerson: '' }
      const raw = rawCard(draft) as { pricing: Record<string, unknown> }
      expect(Object.keys(raw.pricing).sort()).toEqual(['mode', 'zoneRates'])
      expect(parsed(raw)).toEqual(card)
    }
  })

  test('switching the same area rates between "for the group" and "per person" is a different card', () => {
    for (const card of [perPerson(), SHAPES['per person by region, from every region']]) {
      const asGroup = parsed(rawCard({ ...draftOf(card), kind: 'area', tierMax: '4', extraPerPerson: '50' }))
      expect(kindOf(asGroup)).toBe('area')
      expect(asGroup.pricing.mode).toBe('group')
      expect(asGroup).not.toEqual(card)
      const back = parsed(rawCard({ ...draftOf(asGroup), kind: 'area_person' }))
      expect(back).toEqual(card)
    }
    // And the other way: the sightseeing tour's price for its group, as a rate per person, is a different card.
    const asPerPerson = parsed(rawCard({ ...draftOf(sightseeing()), kind: 'area_person' }))
    expect(kindOf(asPerPerson)).toBe('area_person')
    expect(asPerPerson).not.toEqual(sightseeing())
    expect(parsed(rawCard({ ...draftOf(asPerPerson), kind: 'area', tierMax: '5', extraPerPerson: '30' }))).toEqual(sightseeing())
  })
})
