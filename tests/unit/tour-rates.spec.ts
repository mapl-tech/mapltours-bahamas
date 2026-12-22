import { describe, test, expect, vi, beforeAll, afterAll } from 'vitest'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  experiences, tourPrice, tourOperatorCost, perTravelerPrice, priceUnitLabel, isZonePriced, isPerPersonByArea, zonesSold, zoneSells, zonePrices,
  zonesNotSold, soldFromPhrase, notSoldAreasNote, notSoldOnlineLine, ZONE_TOWN,
  defaultRateCard, RATES_PUBLISHED, type Experience, type TourPricing,
} from '@/lib/experiences'
import { applyRateCards, cardOf, describeRateCard, kindOf, parseRateCard, rateCardChanges, sameCard, RATE_MAX, type RateCard } from '@/lib/tour-rates'
import { TOUR_ZONES, TOUR_ZONE_LABEL, type TourZone } from '@/lib/tour-zones'
import { priceTourCart, PricingError } from '@/lib/checkout-pricing'
import { zonePickupErrors } from '@/lib/checkout-form'
import { CONTACT_EMAIL } from '@/lib/region'
import ZonePriceList from '@/components/ZonePriceList'

/**
 * Tour rate cards (lib/tour-rates.ts): validated once, applied to the catalog
 * when it loads, edited in /admin/tour-rates and published with each deploy.
 * And the pricing they drive, by pickup region (lib/tour-zones).
 *
 * Every real tour (201 to 203) is picked up in one region, Nassau & Paradise
 * Island, and priced by it for the party: one rate for up to five or seven
 * guests, each guest past them adding to it (kindOf 'area'). The parser, the
 * describer, the change list, checkout and the tour page's price list still
 * handle a tour priced per person from its region (kindOf 'area_person'), one
 * for two guests or more, one sold from several regions, and the two ways with
 * one price everywhere. No real tour has any of those shapes, so they are held
 * to the made-up tours and cards below, the ones with several regions written
 * on four made-up regions beside the real one (mocked in below, and switched
 * on only in the describe blocks that say so). "the tours as they are sold" at
 * the end pins what guests are told today, on the real region and the real
 * tours alone.
 */

/**
 * Four made-up pickup regions, switched on beside the real one by
 * withMadeUpRegions() in the describe blocks that need a tour sold from
 * several regions: four other islands, where no tour of ours runs, the real
 * region last. Switched off, lib/tour-zones is exactly as it ships.
 */
const regions = vi.hoisted(() => ({
  on: false,
  /** Each made-up region: how guests read it (TOUR_ZONE_LABEL) and the town sentences name it by (lib/experiences ZONE_TOWN). */
  madeUp: {
    freeport: { label: 'Freeport & Lucaya', town: 'Freeport' },
    exuma: { label: 'Exuma & Staniel Cay', town: 'Exuma' },
    eleuthera: { label: 'Eleuthera & Harbour Island', town: 'Eleuthera' },
    abaco: { label: 'Abaco & Marsh Harbour', town: 'Abaco' },
  } as Record<string, { label: string; town: string }>,
}))
vi.mock('@/lib/tour-zones', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/tour-zones')>()
  const zones = (): string[] => (regions.on ? [...Object.keys(regions.madeUp), ...real.TOUR_ZONES] : [...real.TOUR_ZONES])
  return {
    ...real,
    get TOUR_ZONES() { return zones() },
    // Labels are only ever looked up by region, so the made-up ones can stay while their regions are off.
    TOUR_ZONE_LABEL: { ...Object.fromEntries(Object.entries(regions.madeUp).map(([z, r]) => [z, r.label])), ...real.TOUR_ZONE_LABEL },
    isTourZone: (v: unknown) => typeof v === 'string' && zones().includes(v),
  }
})

/** The made-up regions on for one describe block, and their towns in lib/experiences ZONE_TOWN with them. */
function withMadeUpRegions() {
  const towns = ZONE_TOWN as Record<string, string>
  beforeAll(() => {
    regions.on = true
    for (const [z, r] of Object.entries(regions.madeUp)) towns[z] = r.town
  })
  afterAll(() => {
    regions.on = false
    for (const z of Object.keys(regions.madeUp)) delete towns[z]
  })
}

/** Rates and regions written on the made-up regions: lib/tour-zones' types know only the real one. */
const rates = (r: Record<string, number>) => r as TourPricing['zoneRates']
const region = (z: string) => z as TourZone
/** A card's rates by region, to change freely. */
const ratesOf = (c: RateCard) => c.pricing.zoneRates as Record<string, number>
/** Each region as guests read it (read from lib/tour-zones, never typed). */
const L = TOUR_ZONE_LABEL as Record<string, string>
const MADE_UP = ['freeport', 'exuma', 'eleuthera', 'abaco']

/**
 * Made-up tours appended to the catalogue, for the shapes no real tour has, each picked up in the real region: three
 * priced per person, and one for a party of two or more.
 */
vi.mock('@/lib/catalogue', async (orig) => {
  const { CATALOG } = await orig<typeof import('@/lib/catalogue')>()
  const made = (id: number, title: string, pricing: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ ...CATALOG[0], id, title, pricing, ...extra })
  const perHead = (rate: number) => ({ mode: 'per_person', baseRate: rate, tierMax: 12, extraPerPerson: rate, zoneRates: { nassau: rate } })
  return {
    CATALOG: [
      ...CATALOG,
      made(951, 'Snorkel Morning (test)', perHead(90)),
      made(952, 'Walking Tour (test)', perHead(55)),
      made(953, 'Boat Day (test)', perHead(130), { minGuests: 2 }),
      made(954, 'Sail for Two (test)', { mode: 'group', baseRate: 220, tierMax: 2, extraPerPerson: 110, zoneRates: { nassau: 220 } }, { minGuests: 2 }),
    ],
  }
})
const tour = (id: number) => experiences.find((e) => e.id === id)!
/** The tours guests can book, without the made-up ones. */
const REAL = experiences.filter((e) => e.id < 900)
/** Nassau Sightseeing Tour: $150 for the party of up to five, and $30 for each guest past five. */
const SIGHTSEEING = 201
/** Made up: $90 a person, any party. */
const SNORKEL = 951
/** Made up: $55 a person. */
const WALK = 952
/** Made up: $130 a person, for two or more. */
const BOAT = 953
/** Made up: $220 for the party of up to two, $110 for each guest past two, for two or more. */
const SAIL = 954

/** For the group, one price everywhere: $360 for 1 to 4, then $100 a person for the whole group. */
const GROUP: RateCard = { pricing: { mode: 'group', baseRate: 360, tierMax: 4, extraPerPerson: 100 }, minGuests: 1 }
/** Per person, one price everywhere: $120 a person for 1 to 4, $110 each from 5, for 2 people or more. */
const PER_PERSON: RateCard = { pricing: { mode: 'per_person', baseRate: 120, tierMax: 4, extraPerPerson: 110 }, minGuests: 2 }
/** For the group by pickup region, from every region (the four made up and the real one): a rate for 1 to 4 from each, and $50 for each guest past four. */
const AREA: RateCard = {
  pricing: { mode: 'group', baseRate: 190, tierMax: 4, extraPerPerson: 50, zoneRates: rates({ freeport: 400, exuma: 300, eleuthera: 280, abaco: 230, nassau: 190 }) },
  minGuests: 1,
}
/** The same day with a second site on it: $30 more for every guest. */
const AREA_ADDON: RateCard = { pricing: { ...AREA.pricing, perPersonAddon: 30 }, minGuests: 1 }
/** For the group by pickup region, from three made-up regions only: $200 for 1 to 5 from each, $40 each past five. */
const AREA_THREE: RateCard = {
  pricing: { mode: 'group', baseRate: 200, tierMax: 5, extraPerPerson: 40, zoneRates: rates({ freeport: 200, exuma: 200, eleuthera: 200 }) },
  minGuests: 1,
}
/** Per person by pickup region, from every region: each guest pays the region's rate, whatever the party. */
const PP_AREA: RateCard = {
  pricing: { mode: 'per_person', baseRate: 90, tierMax: 12, extraPerPerson: 90, zoneRates: rates({ freeport: 150, exuma: 100, eleuthera: 90, abaco: 100, nassau: 100 }) },
  minGuests: 1,
}

/** A regex for this exact text (labels are read from lib/tour-zones, never typed). */
const exactly = (s: string) => new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))

/**
 * A catalogue entry this file adds for one check and takes out again, for a
 * shape no tour has. Checkout prices from the catalogue itself.
 */
function withTour(entry: Experience, run: () => void) {
  experiences.push(entry)
  try { run() } finally { experiences.splice(experiences.indexOf(entry), 1) }
}
const testTour = (id: number, card: RateCard): Experience => ({ ...tour(SIGHTSEEING), id, title: `Test tour ${id}`, pricing: card.pricing, price: tourPrice(card.pricing, 1) })

describe('parseRateCard: one canonical shape, or a sentence an admin can act on (with the made-up regions)', () => {
  withMadeUpRegions()

  test('a group card comes back in fixed order, empty extras left out', () => {
    const r = parseRateCard({ pricing: { extraPerPerson: '40', tierMax: 4, mode: 'group', baseRate: '200', perPersonAddon: '' }, minGuests: '' })
    expect(r).toEqual({ ok: true, card: { pricing: { mode: 'group', baseRate: 200, tierMax: 4, extraPerPerson: 40 }, minGuests: 1 } })
    expect(JSON.stringify(r.ok && r.card.pricing)).toBe('{"mode":"group","baseRate":200,"tierMax":4,"extraPerPerson":40}')
  })

  test('a card priced by area: regions in their fixed order, empty ones not sold, the base is the cheapest', () => {
    const r = parseRateCard({ pricing: { mode: 'group', tierMax: '4', extraPerPerson: 50, zoneRates: { abaco: '190', freeport: 400, exuma: '' } }, minGuests: 1 })
    expect(r.ok && r.card.pricing).toEqual({ mode: 'group', baseRate: 190, tierMax: 4, extraPerPerson: 50, zoneRates: { freeport: 400, abaco: 190 } })
    expect(r.ok && Object.keys(r.card.pricing.zoneRates!)).toEqual(['freeport', 'abaco'])
  })

  test('per person by area: one rate per area for every guest, no tier and no bigger-group rate to give', () => {
    const want = PP_AREA.pricing
    const bare = parseRateCard({ pricing: { mode: 'per_person', zoneRates: { nassau: '100', eleuthera: 90, freeport: '150', exuma: 100, abaco: '100' } } })
    expect(bare).toEqual({ ok: true, card: { pricing: want, minGuests: 1 } })
    // Whatever a caller sends for the tier or the bigger-group rate is not
    // read, so two cards that charge the same are the same card.
    const noisy = parseRateCard({ pricing: { mode: 'per_person', tierMax: 'abc', extraPerPerson: -4, zoneRates: { freeport: 150, exuma: 100, eleuthera: 90, abaco: 100, nassau: 100 } } })
    expect(noisy).toEqual(bare)
    expect(sameCard({ pricing: want, minGuests: 1 }, { pricing: { mode: 'per_person', tierMax: 3, extraPerPerson: 0, zoneRates: want.zoneRates } })).toBe(true)
    // And it is not the group card with the same numbers.
    expect(sameCard({ pricing: want, minGuests: 1 }, { pricing: { mode: 'group', tierMax: 12, extraPerPerson: 90, zoneRates: want.zoneRates } })).toBe(false)
    // A tour priced per person from one region is this shape too, and its card comes back as it is.
    expect(parseRateCard({ pricing: { mode: 'per_person', zoneRates: { nassau: '90' } } })).toEqual({ ok: true, card: cardOf(tour(SNORKEL)) })
  })

  test.each([
    [{}, /no pricing/],
    [{ pricing: { mode: 'group', baseRate: 1, tierMax: 1, extraPerPerson: 1 }, extra: 1 }, /Unknown field "extra"/],
    [{ pricing: { mode: 'group', baseRate: 1, tierMax: 1, extraPerPerson: 1, colour: 'red' } }, /Unknown pricing field "colour"/],
    [{ pricing: { mode: 'flat', baseRate: 1, tierMax: 1, extraPerPerson: 1 } }, /how the tour is priced/],
    [{ pricing: { mode: 'group', baseRate: 0, tierMax: 3, extraPerPerson: 1 } }, /Rate for the group: must be more than \$0/],
    [{ pricing: { mode: 'per_person', baseRate: -5, tierMax: 3, extraPerPerson: 1 } }, /Rate per person: must be more than \$0/],
    [{ pricing: { mode: 'group', baseRate: 'abc', tierMax: 3, extraPerPerson: 1 } }, /enter an amount in dollars/],
    [{ pricing: { mode: 'group', baseRate: RATE_MAX + 1, tierMax: 3, extraPerPerson: 1 } }, /above the \$3000 limit/],
    [{ pricing: { mode: 'group', baseRate: 10.005, tierMax: 3, extraPerPerson: 1 } }, /whole cents/],
    [{ pricing: { mode: 'group', baseRate: 10, tierMax: 0, extraPerPerson: 1 } }, /whole number from 1 to 12/],
    [{ pricing: { mode: 'group', baseRate: 10, tierMax: 2.5, extraPerPerson: 1 } }, /whole number from 1 to 12/],
    [{ pricing: { mode: 'group', baseRate: 10, tierMax: 3, extraPerPerson: -1 } }, /Bigger groups, per person: cannot be below \$0/],
    [{ pricing: { mode: 'group', tierMax: 4, extraPerPerson: -1, zoneRates: { freeport: 400 } } }, /Each extra person: cannot be below \$0/],
    // Bimini is in no tour region, made up or real.
    [{ pricing: { mode: 'group', tierMax: 4, extraPerPerson: 50, zoneRates: { bimini: 100 } } }, /Unknown pickup area "bimini"/],
    [{ pricing: { mode: 'group', tierMax: 4, extraPerPerson: 50, zoneRates: { freeport: '' } } }, /at least one pickup area/],
    [{ pricing: { mode: 'group', tierMax: 4, extraPerPerson: 50, zoneRates: { freeport: 0 } } }, exactly(`${L.freeport}: must be more than $0`)],
    [{ pricing: { mode: 'per_person', zoneRates: { freeport: '' } } }, /at least one pickup area/],
    [{ pricing: { mode: 'per_person', zoneRates: { freeport: 0 } } }, exactly(`${L.freeport}: must be more than $0`)],
    // The other MAPL Tours sites' zones are not regions here.
    [{ pricing: { mode: 'per_person', zoneRates: { negril: 100 } } }, /Unknown pickup area "negril"/],
    [{ pricing: { mode: 'per_person', zoneRates: { puerto_plata: 100 } } }, /Unknown pickup area "puerto_plata"/],
    [{ pricing: { mode: 'group', baseRate: 10, tierMax: 3, extraPerPerson: 1 }, minGuests: 13 }, /Smallest party/],
  ])('refuses %j', (input, why) => {
    const r = parseRateCard(input)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error).toMatch(why)
      expect(r.error).not.toMatch(/[–—]/)
    }
  })

  test('each refusal names the field the desk marks, in the label the desk shows', () => {
    const at = (input: unknown) => { const r = parseRateCard(input); return r.ok ? null : { field: r.field, error: r.error } }
    const group = { mode: 'group', baseRate: 10, tierMax: 3, extraPerPerson: 1 }
    expect(at({ pricing: { ...group, baseRate: '' } })).toEqual({ field: 'baseRate', error: 'Rate for the group: enter an amount in dollars' })
    expect(at({ pricing: { ...group, tierMax: 13 } })).toEqual({ field: 'tierMax', error: 'Covers up to: a whole number from 1 to 12' })
    expect(at({ pricing: { ...group, mode: 'per_person', tierMax: 0 } })).toEqual({ field: 'tierMax', error: 'That rate is for up to: a whole number from 1 to 12' })
    expect(at({ pricing: { ...group, extraPerPerson: 'x' } })).toMatchObject({ field: 'extraPerPerson' })
    expect(at({ pricing: { ...group, perPersonAddon: -1 } })).toMatchObject({ field: 'perPersonAddon' })
    expect(at({ pricing: group, minGuests: 0 })).toMatchObject({ field: 'minGuests' })
    expect(at({ pricing: { mode: 'group', tierMax: 4, extraPerPerson: 50, zoneRates: { freeport: 400, exuma: 0 } } })).toEqual({ field: 'exuma', error: `${L.exuma}: must be more than $0` })
    expect(at({ pricing: { mode: 'group', tierMax: 4, extraPerPerson: 50, zoneRates: {} } })).toMatchObject({ field: 'zoneRates' })
    expect(at({ pricing: { ...group, mode: 'flat' } })).toMatchObject({ field: 'mode' })
    // A problem with the card's shape is about no field.
    expect(at({ pricing: group, colour: 'red' })).toEqual({ field: undefined, error: 'Unknown field "colour".' })
  })

  test('sameCard compares canonical forms', () => {
    expect(sameCard({ pricing: { mode: 'group', baseRate: '275', tierMax: '3', extraPerPerson: 75 } }, { pricing: { mode: 'group', baseRate: 275, tierMax: 3, extraPerPerson: 75 }, minGuests: 1 })).toBe(true)
    // The same $150 from another region is another card: the sightseeing tour from Nassau, and from a made-up Exuma.
    expect(sameCard(cardOf(tour(SIGHTSEEING)), { pricing: { mode: 'group', tierMax: 5, extraPerPerson: 30, zoneRates: { exuma: 150 } } })).toBe(false)
    expect(sameCard(cardOf(tour(SIGHTSEEING)), { pricing: { mode: 'group', tierMax: 5, extraPerPerson: 30, zoneRates: { nassau: 150 } } })).toBe(true)
    // And so for a per-person one.
    expect(sameCard(cardOf(tour(SNORKEL)), { pricing: { mode: 'per_person', zoneRates: { exuma: 90 } } })).toBe(false)
    expect(sameCard(cardOf(tour(SNORKEL)), { pricing: { mode: 'per_person', zoneRates: { nassau: 90 } } })).toBe(true)
    expect(sameCard({ pricing: {} }, { pricing: {} })).toBe(false)
  })
})

describe('parseRateCard on the one region tours are sold from today', () => {
  test('every tour’s own card comes back as it is: for the party, per person, or for two or more', () => {
    expect([...TOUR_ZONES]).toEqual(['nassau'])
    expect(parseRateCard({ pricing: { mode: 'group', tierMax: '5', extraPerPerson: '30', zoneRates: { nassau: '150' } } })).toEqual({ ok: true, card: cardOf(tour(SIGHTSEEING)) })
    expect(parseRateCard({ pricing: { mode: 'group', tierMax: 7, extraPerPerson: 30, zoneRates: { nassau: 250 } } })).toEqual({ ok: true, card: cardOf(tour(202)) })
    expect(parseRateCard({ pricing: { mode: 'group', tierMax: 7, extraPerPerson: 30, zoneRates: { nassau: 200 } } })).toEqual({ ok: true, card: cardOf(tour(203)) })
    expect(parseRateCard({ pricing: { mode: 'per_person', zoneRates: { nassau: '90' } } })).toEqual({ ok: true, card: cardOf(tour(SNORKEL)) })
    expect(parseRateCard({ pricing: { mode: 'group', tierMax: 2, extraPerPerson: 110, zoneRates: { nassau: 220 } }, minGuests: 2 })).toEqual({ ok: true, card: cardOf(tour(SAIL)) })
    for (const e of experiences) expect(parseRateCard(cardOf(e)), e.title).toEqual({ ok: true, card: cardOf(e) })
  })

  test.each([
    // The regions made up above are no region once they are switched off.
    [{ pricing: { mode: 'per_person', zoneRates: { freeport: 95 } } }, /Unknown pickup area "freeport"/],
    [{ pricing: { mode: 'group', tierMax: 2, extraPerPerson: 75, zoneRates: { nassau: 150, abaco: 150 } } }, /Unknown pickup area "abaco"/],
    [{ pricing: { mode: 'per_person', zoneRates: { nassau: '' } } }, /at least one pickup area/],
    [{ pricing: { mode: 'per_person', zoneRates: { nassau: 0 } } }, exactly(`${L.nassau}: must be more than $0`)],
    [{ pricing: { mode: 'group', tierMax: 2, extraPerPerson: 75, zoneRates: { nassau: -150 } } }, exactly(`${L.nassau}: must be more than $0`)],
  ])('refuses %j', (input, why) => {
    const r = parseRateCard(input)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.error).toMatch(why)
      expect(r.error).not.toMatch(/[–—]/)
    }
  })

  test('a refusal about the region names it, in the label the desk shows', () => {
    expect(parseRateCard({ pricing: { mode: 'per_person', zoneRates: { nassau: 0 } } })).toEqual({ ok: false, field: 'nassau', error: `${L.nassau}: must be more than $0` })
  })
})

describe('applyRateCards: published cards reach the catalog, or the deploy fails', () => {
  const fresh = () => [{ id: 7, title: 'Zipline', pricing: { mode: 'per_person', baseRate: 120, tierMax: 3, extraPerPerson: 110 } as TourPricing, minGuests: 2 as number | undefined }]

  test('a valid card replaces the tour’s pricing and smallest party', () => {
    const cat = fresh()
    applyRateCards(cat, { '7': { pricing: { mode: 'per_person', baseRate: 125, tierMax: 3, extraPerPerson: 115 }, minGuests: 1 } })
    expect(cat[0].pricing).toEqual({ mode: 'per_person', baseRate: 125, tierMax: 3, extraPerPerson: 115 })
    expect(cat[0].minGuests).toBeUndefined()
  })

  test('a card for a tour no longer in the catalog prices nothing and is skipped', () => {
    const cat = fresh()
    applyRateCards(cat, { '999': { pricing: { mode: 'group', baseRate: 1, tierMax: 1, extraPerPerson: 1 } } })
    expect(cat).toEqual(fresh())
  })

  test('a card that does not validate throws, naming the tour', () => {
    expect(() => applyRateCards(fresh(), { '7': { pricing: { mode: 'group', baseRate: -1, tierMax: 3, extraPerPerson: 1 } } })).toThrow(/Zipline \(tour 7\) is not valid/)
  })

  test('this build published no cards, so the catalog is on its defaults', () => {
    expect(RATES_PUBLISHED).toEqual({ snapshotAt: null, latestChange: null })
    for (const e of experiences) expect(cardOf(e)).toEqual(defaultRateCard(e.id))
    expect(defaultRateCard(99999)).toBeNull()
  })

  test('the committed snapshot holds no cards: only a deploy writes them', () => {
    const snap = JSON.parse(readFileSync(fileURLToPath(new URL('../../lib/tour-rates.snapshot.json', import.meta.url)), 'utf8'))
    expect(snap).toEqual({ snapshotAt: null, latestChange: null, cards: {} })
  })

  test('every headline price is worked out from the card, never typed', () => {
    for (const e of experiences) expect({ id: e.id, price: e.price }).toEqual({ id: e.id, price: tourPrice(e.pricing, 1) })
  })
})

describe('describeRateCard: the card in plain words (with the made-up regions)', () => {
  withMadeUpRegions()

  test('each shape', () => {
    expect(describeRateCard(GROUP)).toBe('$360 for 1 to 4 people; from 5, $100 a person for the whole group.')
    expect(describeRateCard(AREA_THREE)).toBe(`By pickup area, for 1 to 5 people: ${L.freeport} $200, ${L.exuma} $200, ${L.eleuthera} $200; each extra person $40.`)
    expect(describeRateCard(PER_PERSON)).toBe('$120 a person for 1 to 4; from 5, $110 a person; 2 people or more.')
    // Per person by area: the areas and nothing else, since every guest pays the area's rate.
    expect(describeRateCard(PP_AREA)).toBe(`By pickup area, per person: ${L.freeport} $150, ${L.exuma} $100, ${L.eleuthera} $90, ${L.abaco} $100, ${L.nassau} $100.`)
    // The tours' own cards: one region, one rate for the party, and the guest past it.
    expect(describeRateCard(cardOf(tour(SIGHTSEEING)))).toBe(`By pickup area, for 1 to 5 people: ${L.nassau} $150; each extra person $30.`)
    expect(describeRateCard(cardOf(tour(202)))).toBe(`By pickup area, for 1 to 7 people: ${L.nassau} $250; each extra person $30.`)
    // And the made-up ones': per person, and for a smallest party of two.
    expect(describeRateCard(cardOf(tour(SNORKEL)))).toBe(`By pickup area, per person: ${L.nassau} $90.`)
    expect(describeRateCard(cardOf(tour(SAIL)))).toBe(`By pickup area, for 1 to 2 people: ${L.nassau} $220; each extra person $110; 2 people or more.`)
    expect(describeRateCard(AREA)).toBe(`By pickup area, for 1 to 4 people: ${L.freeport} $400, ${L.exuma} $300, ${L.eleuthera} $280, ${L.abaco} $230, ${L.nassau} $190; each extra person $50.`)
    expect(describeRateCard(AREA_ADDON)).toMatch(/; plus \$30 for every person\.$/)
    expect(describeRateCard({ pricing: { mode: 'group', baseRate: 90, tierMax: 1, extraPerPerson: 90, zoneRates: rates({ freeport: 90 }) }, minGuests: 1 })).toBe(`By pickup area, for 1 person: ${L.freeport} $90; each extra person $90.`)
  })
})

describe('rateCardChanges: only what moved, in the desk’s words (with the made-up regions)', () => {
  withMadeUpRegions()
  const area = (): RateCard => structuredClone(AREA)
  const group = (): RateCard => structuredClone(GROUP)

  test('one area’s rate', () => {
    const after = area()
    ratesOf(after).freeport = 420
    expect(rateCardChanges(area(), after)).toEqual([{ label: L.freeport, was: '$400', now: '$420' }])
  })

  test('an area stops or starts selling', () => {
    const after = area()
    delete ratesOf(after).exuma
    expect(rateCardChanges(area(), after)).toEqual([{ label: L.exuma, was: '$300', now: 'Not sold online' }])
    expect(rateCardChanges(after, area())).toEqual([{ label: L.exuma, was: 'Not sold online', now: '$300' }])
  })

  test('the party the rate covers, the extra person, the add-on and the smallest party, after the areas', () => {
    const after = area()
    ratesOf(after).nassau = 200
    after.pricing.tierMax = 5
    after.pricing.extraPerPerson = 55
    after.pricing.perPersonAddon = 30
    after.minGuests = 2
    expect(rateCardChanges(area(), after)).toEqual([
      { label: L.nassau, was: '$190', now: '$200' },
      { label: 'Covers up to', was: '4 people', now: '5 people' },
      { label: 'Each extra person', was: '$50', now: '$55' },
      { label: 'Added for every person', was: 'None', now: '$30' },
      { label: 'Smallest party', was: 'Anyone', now: '2 people' },
    ])
  })

  test('a group card and a per-person card use their own labels', () => {
    const after = group()
    after.pricing.baseRate = 370
    after.pricing.extraPerPerson = 105
    expect(rateCardChanges(group(), after)).toEqual([
      { label: 'Rate for the group', was: '$360', now: '$370' },
      { label: 'Bigger groups, per person', was: '$100', now: '$105' },
    ])
    const pp: RateCard = { pricing: { mode: 'per_person', baseRate: 120, tierMax: 3, extraPerPerson: 110 }, minGuests: 2 }
    expect(rateCardChanges(pp, { ...pp, pricing: { ...pp.pricing, baseRate: 125, tierMax: 4 } })).toEqual([
      { label: 'Rate per person', was: '$120', now: '$125' },
      { label: 'That rate is for up to', was: '3 people', now: '4 people' },
    ])
  })

  test('priced another way is null, so the desk shows the whole new card; the same card is no lines', () => {
    expect(rateCardChanges(group(), area())).toBeNull()
    expect(rateCardChanges(group(), { ...group(), pricing: { ...group().pricing, mode: 'per_person' } })).toBeNull()
    expect(rateCardChanges(area(), area())).toEqual([])
  })

  test('per person by area: an area’s rate moves as one line, and it is never mistaken for the group card', () => {
    const pp = (): RateCard => structuredClone(PP_AREA)
    const after = pp()
    ratesOf(after).freeport = 160
    delete ratesOf(after).exuma
    after.minGuests = 2
    expect(rateCardChanges(pp(), after)).toEqual([
      { label: L.freeport, was: '$150', now: '$160' },
      { label: L.exuma, was: '$100', now: 'Not sold online' },
      { label: 'Smallest party', was: 'Anyone', now: '2 people' },
    ])
    // The same five numbers for the group instead of per person is another way to price.
    expect(rateCardChanges(pp(), { ...pp(), pricing: { ...pp().pricing, mode: 'group', tierMax: 4, extraPerPerson: 50 } })).toBeNull()
    expect(rateCardChanges(area(), pp())).toBeNull()
    expect(rateCardChanges(pp(), pp())).toEqual([])
    // A tour sold from one region: that region's rate is the one line, the made-up regions unsold before and after.
    const snorkel = (): RateCard => structuredClone(cardOf(tour(SNORKEL)))
    const raised = snorkel()
    ratesOf(raised).nassau = 94
    expect(rateCardChanges(snorkel(), raised)).toEqual([{ label: L.nassau, was: '$90', now: '$94' }])
  })

  test('a real tour’s own card: its one region, the party it covers and the guest past it', () => {
    const own = (): RateCard => structuredClone(cardOf(tour(SIGHTSEEING)))
    const after = own()
    ratesOf(after).nassau = 160
    after.pricing.tierMax = 6
    after.pricing.extraPerPerson = 25
    expect(rateCardChanges(own(), after)).toEqual([
      { label: L.nassau, was: '$150', now: '$160' },
      { label: 'Covers up to', was: '5 people', now: '6 people' },
      { label: 'Each extra person', was: '$30', now: '$25' },
    ])
  })
})

describe('pricing by pickup area, for the group (with the made-up regions)', () => {
  withMadeUpRegions()
  const area = AREA.pricing
  const addon = AREA_ADDON.pricing

  test('the regions a card is sold from', () => {
    expect(zonesSold(area)).toEqual(['freeport', 'exuma', 'eleuthera', 'abaco', 'nassau'])
    expect(zoneSells(GROUP.pricing, null)).toBe(true)
    // A card sold from some regions only sells nowhere else.
    expect(zonesSold(AREA_THREE.pricing)).toEqual(['freeport', 'exuma', 'eleuthera'])
    for (const z of ['abaco', 'nassau']) expect(zoneSells(AREA_THREE.pricing, region(z)), z).toBe(false)
    // The sightseeing tour's own card is sold from its one region, and from none of the made-up ones beside it.
    const own = tour(SIGHTSEEING).pricing
    expect(zonesSold(own)).toEqual(['nassau'])
    expect(zoneSells(own, 'nassau')).toBe(true)
    expect(zoneSells(own, null)).toBe(false)
    for (const z of MADE_UP) expect(zoneSells(own, region(z)), z).toBe(false)
  })

  test('the guest price from each region, worked by hand: (rate x 1.15 + $0.30) / 0.963, rounded up', () => {
    // For 1 to 4: $400 is 460.30 / 0.963 = 477.98, so $478; $300 is 345.30 / 0.963 = 358.57, $359;
    // $280 is 322.30 / 0.963 = 334.68, $335; $230 is 264.80 / 0.963 = 274.97, $275; $190 is 218.80 / 0.963 = 227.21, $228.
    expect(zonePrices(area, 4)).toEqual([
      { zone: 'freeport', price: 478 }, { zone: 'exuma', price: 359 }, { zone: 'eleuthera', price: 335 },
      { zone: 'abaco', price: 275 }, { zone: 'nassau', price: 228 },
    ])
    // Each guest past four adds $50 to the operator's rate: six from Nassau are $190 + 2 x $50 = $290,
    // 333.80 / 0.963 = 346.62, so $347.
    expect(tourOperatorCost(area, 6, 'nassau')).toBe(290)
    expect(tourPrice(area, 6, 'nassau')).toBe(347)
    // A second site on the day: $30 more for every guest. Two from Nassau are $190 + $60 = $250,
    // 287.80 / 0.963 = 298.86, so $299.
    expect(tourOperatorCost(addon, 2, 'nassau')).toBe(250)
    expect(tourPrice(addon, 2, 'nassau')).toBe(299)
    expect(tourOperatorCost(addon, 5, region('freeport'))).toBe(400 + 150 + 50)
  })

  test('without a zone, the price is the cheapest zone’s: a "from", never sold as such', () => {
    expect(tourPrice(area, 2)).toBe(228)
    expect(tourPrice(area, 1)).toBe(228)
    // ($190 + $30) x 1.15 + $0.30 = 253.30, / 0.963 = 263.03, so $264.
    expect(tourPrice(addon, 1)).toBe(264)
    // A catalogue tour's headline is that price for one: the sightseeing tour's one region, $180 (it covers five).
    expect(tour(SIGHTSEEING).price).toBe(180)
  })

  test('labels: a flat rate covers the group; a price every guest adds to is for one', () => {
    expect(priceUnitLabel(area)).toBe('up to 4 people')
    expect(priceUnitLabel(addon)).toBe('for 1 person')
    expect(perTravelerPrice(area, 6, region('freeport'))).toBeNull()
    expect(perTravelerPrice(addon, 2, region('freeport'))).toBeNull()
    // The sightseeing tour: its rate covers the five who share the car, and no price of it is a per-head one, even
    // where the total divides ($180 for two is not $90 each: one guest pays $180 too).
    expect(priceUnitLabel(tour(SIGHTSEEING).pricing)).toBe('up to 5 people')
    for (let n = 1; n <= 12; n++) expect(perTravelerPrice(tour(SIGHTSEEING).pricing, n, 'nassau'), `${n} guests`).toBeNull()
  })
})

/**
 * Priced per person from the region a guest is picked up in. No real tour is
 * (our tour partner charges for the party), so the made-up tours stand in,
 * with the made-up regions beside their one real region. PP_AREA is the same
 * shape sold from every region.
 */
describe('pricing per person by pickup area (with the made-up regions)', () => {
  withMadeUpRegions()
  const snorkel = tour(SNORKEL).pricing
  const pp = PP_AREA.pricing

  test('every guest pays the area’s rate, at any party size', () => {
    const perHead = experiences.filter((e) => isPerPersonByArea(e.pricing))
    expect(perHead.map((e) => e.id)).toEqual([SNORKEL, WALK, BOAT])
    for (const e of perHead) {
      const [zone] = zonesSold(e.pricing)
      const rate = e.pricing.zoneRates![zone]!
      for (let n = 1; n <= 12; n++) expect(tourOperatorCost(e.pricing, n, zone), `${e.title}, ${n} guests`).toBe(rate * n)
    }
    for (let n = 1; n <= 12; n++) {
      expect(tourOperatorCost(snorkel, n, 'nassau')).toBe(90 * n)
      expect(tourOperatorCost(tour(BOAT).pricing, n, 'nassau')).toBe(130 * n)
    }
    for (const [zone, rate] of Object.entries({ freeport: 150, exuma: 100, eleuthera: 90, abaco: 100, nassau: 100 })) {
      for (let n = 1; n <= 12; n++) expect(tourOperatorCost(pp, n, region(zone)), `${zone}, ${n} guests`).toBe(rate * n)
    }
    expect(isPerPersonByArea(snorkel)).toBe(true)
    expect(isPerPersonByArea(pp)).toBe(true)
    expect(isPerPersonByArea(AREA.pricing)).toBe(false)
    expect(isPerPersonByArea(PER_PERSON.pricing)).toBe(false)
    for (const e of REAL) expect(isPerPersonByArea(e.pricing), e.title).toBe(false)
  })

  test('the guest price from each zone, worked by hand: (rate x guests x 1.15 + $0.30) / 0.963, rounded up', () => {
    // The snorkel morning, $90 a person: one is 103.80 / 0.963 = 107.79, so $108; two 207.30 / 0.963 = 215.26, $216;
    // three 310.80 / 0.963 = 322.74, $323; four 414.30 / 0.963 = 430.22, $431.
    expect(zonePrices(snorkel, 1)).toEqual([{ zone: 'nassau', price: 108 }])
    expect(tourPrice(snorkel, 2, 'nassau')).toBe(216)
    expect(tourPrice(snorkel, 3, 'nassau')).toBe(323)
    expect(tourPrice(snorkel, 4, 'nassau')).toBe(431)
    // The walking tour, $55: two are 126.80 / 0.963 = 131.67, so $132.
    // The boat day, $130: two are 299.30 / 0.963 = 310.80, so $311.
    expect(tourPrice(tour(WALK).pricing, 2, 'nassau')).toBe(132)
    expect(tourPrice(tour(BOAT).pricing, 2, 'nassau')).toBe(311)
    // From every region: $150 is 172.80 / 0.963 = 179.44, so $180; $100 is 115.30 / 0.963 = 119.73, $120;
    // $90 is 103.80 / 0.963 = 107.79, $108.
    expect(zonePrices(pp, 1)).toEqual([
      { zone: 'freeport', price: 180 }, { zone: 'exuma', price: 120 }, { zone: 'eleuthera', price: 108 },
      { zone: 'abaco', price: 120 }, { zone: 'nassau', price: 120 },
    ])
    // A couple: $180 to the operator from Eleuthera (207.30 / 0.963 = 215.26, $216), $200 from Exuma
    // (230.30 / 0.963 = 239.15, $240), $300 from Freeport (345.30 / 0.963 = 358.57, $359).
    expect(tourPrice(pp, 2, region('eleuthera'))).toBe(216)
    expect(tourPrice(pp, 2, region('exuma'))).toBe(240)
    expect(tourPrice(pp, 2, region('freeport'))).toBe(359)
    // Three from Eleuthera are $270 (310.80 / 0.963 = 322.74, $323); five $450 (517.80 / 0.963 = 537.69, $538).
    expect(tourPrice(pp, 3, region('eleuthera'))).toBe(323)
    expect(tourPrice(pp, 5, region('eleuthera'))).toBe(538)
    // No price ever falls short of what the operator is owed plus MAPL's 15%, after the card fee.
    for (const p of [pp, ...experiences.map((e) => e.pricing)]) {
      for (const z of zonesSold(p)) for (let n = 1; n <= 12; n++) expect(tourPrice(p, n, z) * (1 - 0.037) - 0.3).toBeGreaterThanOrEqual(tourOperatorCost(p, n, z) * 1.15 - 1e-9)
    }
  })

  test('without a zone, the price is the cheapest zone’s per person: a "from"', () => {
    expect(tourPrice(pp, 1)).toBe(108)
    expect(tourPrice(pp, 2)).toBe(216)
    expect(zoneSells(pp, null)).toBe(false)
    // A tour sold from one region has that region's price as its "from".
    expect(tour(SNORKEL).price).toBe(108)
    expect(tourPrice(snorkel, 2)).toBe(216)
    // $130: 149.80 / 0.963 = 155.56, so $156.
    expect(tour(BOAT).price).toBe(156)
    expect(zoneSells(snorkel, null)).toBe(false)
  })

  test('labels: per person, and a per-head figure only when it multiplies back', () => {
    expect(priceUnitLabel(snorkel)).toBe('per person')
    expect(priceUnitLabel(pp)).toBe('per person')
    // $216 for two on the snorkel morning is $108 each, the same as for one.
    expect(perTravelerPrice(snorkel, 2, 'nassau')).toBe(108)
    // $323 for three on the snorkel morning, and $311 for two on the boat day, are not a whole number each.
    expect(perTravelerPrice(snorkel, 3, 'nassau')).toBeNull()
    expect(perTravelerPrice(tour(BOAT).pricing, 2, 'nassau')).toBeNull()
    expect(perTravelerPrice(pp, 2, region('eleuthera'))).toBe(108)
    expect(perTravelerPrice(pp, 2, region('freeport'))).toBeNull()
  })

  test('checkout charges the guest’s own area, and refuses without one', () => {
    const line = [{ id: BOAT, travelers: 2, date: '2027-06-15' }]
    const p = priceTourCart(line, {}, { zone: 'nassau' })
    expect(p.total).toBe(311)
    expect(p.subtotal).toBe(260)
    expect(p.lines[0].zone).toBe('nassau')
    expect(priceTourCart([{ id: SNORKEL, travelers: 2, date: '2027-06-15' }], {}, { zone: 'nassau' }).total).toBe(216)
    expect(() => priceTourCart(line, {}, {})).toThrow(PricingError)
    try { priceTourCart(line, {}, {}) } catch (e) { expect((e as PricingError).code).toBe('pickup_area') }
  })
})

describe('priceTourCart: a tour priced by area is never quietly priced (with the made-up regions)', () => {
  withMadeUpRegions()
  const line = (id: number) => [{ id, travelers: 2, date: '2027-06-15' }]

  test('priced from the zone it is given, and the line says which', () => {
    // The sightseeing tour for two: $180 to the guest, $150 to the operator.
    const p = priceTourCart(line(SIGHTSEEING), {}, { zone: 'nassau' })
    expect(p.total).toBe(180)
    expect(p.lines[0].zone).toBe('nassau')
    expect(p.subtotal).toBe(150)
    // And one priced per person, $108 a head.
    const perHead = priceTourCart(line(SNORKEL), {}, { zone: 'nassau' })
    expect(perHead).toMatchObject({ total: 216, subtotal: 180 })
    // Refused from every other region, and without one.
    for (const id of [SIGHTSEEING, SNORKEL]) {
      for (const z of MADE_UP) expect(() => priceTourCart(line(id), {}, { zone: region(z) }), z).toThrow(PricingError)
      expect(() => priceTourCart(line(id), {}, {})).toThrow(PricingError)
    }
    // A tour with one price everywhere carries no zone (no tour is priced so: a test tour stands in).
    withTour(testTour(901, GROUP), () => expect(priceTourCart(line(901), {}, {}).lines[0].zone).toBeNull())
    // A group card sold from three regions: its $200 rate from one of them, refused from the others.
    withTour(testTour(902, AREA_THREE), () => {
      expect(priceTourCart(line(902), {}, { zone: region('exuma') }).subtotal).toBe(200)
      expect(() => priceTourCart(line(902), {}, { zone: region('abaco') })).toThrow(PricingError)
      expect(() => priceTourCart(line(902), {}, {})).toThrow(PricingError)
    })
  })

  test('refused without a zone, in words that say what to do', () => {
    const refusal = (options: Parameters<typeof priceTourCart>[2]): PricingError => {
      try { priceTourCart(line(SIGHTSEEING), {}, options) } catch (e) { return e as PricingError }
      throw new Error('priced without a region')
    }
    expect(refusal({})).toBeInstanceOf(PricingError)
    expect(refusal({}).code).toBe('pickup_area')
    expect(refusal({}).detail).toBe(`Nassau Sightseeing Tour is priced by where you are staying. Choose your hotel or its area, or write to ${CONTACT_EMAIL} for a price.`)
    expect(refusal({ pickupKnown: true }).detail).toBe(notSoldOnlineLine(tour(SIGHTSEEING).title, tour(SIGHTSEEING).pricing, null))
  })
})

describe('telling a guest where a tour is booked from, with the made-up regions', () => {
  withMadeUpRegions()
  const only = (zoneRates: Record<string, number>): TourPricing => ({ ...AREA.pricing, zoneRates: rates(zoneRates) })

  test('the areas sold, in towns a guest knows: a run of neighbours as "from A to B", anything else by name', () => {
    // A tour sold from one region: that region, and for the real one both its islands, since a guest on Paradise
    // Island would not read "Nassau" as theirs.
    expect(soldFromPhrase(tour(SIGHTSEEING).pricing)).toBe('in Nassau and Paradise Island')
    expect(soldFromPhrase(only({ abaco: 1 }))).toBe('in Abaco')
    expect(soldFromPhrase(AREA.pricing)).toBe('from Freeport to Nassau')
    expect(soldFromPhrase(AREA_THREE.pricing)).toBe('from Freeport to Eleuthera')
    expect(soldFromPhrase(only({ freeport: 1 }))).toBe('in Freeport')
    expect(soldFromPhrase(only({ freeport: 1, exuma: 1 }))).toBe('in Freeport and Exuma')
    expect(soldFromPhrase(only({ freeport: 1, eleuthera: 1, abaco: 1 }))).toBe('in Freeport, Eleuthera and Abaco')
    // The sightseeing tour, sold from the real region alone, is not sold from any made-up one.
    expect(zonesNotSold(tour(SIGHTSEEING).pricing)).toEqual(MADE_UP)
    expect(zonesNotSold(AREA_THREE.pricing)).toEqual(['abaco', 'nassau'])
    expect(zonesNotSold(AREA.pricing)).toEqual([])
    expect(zonesNotSold(GROUP.pricing)).toEqual([])
  })
  test('checkout names where it IS booked and the two things to do, never "choose another pickup"', () => {
    expect(notSoldOnlineLine(tour(SIGHTSEEING).title, tour(SIGHTSEEING).pricing, region('exuma'))).toBe(`Nassau Sightseeing Tour is booked online only for pickups in Nassau and Paradise Island. For a pickup in Exuma, write to ${CONTACT_EMAIL} and we will send you a price, or remove it from your trip.`)
    expect(notSoldOnlineLine(tour(203).title, tour(203).pricing, null)).toBe(`Private Driver for Half a Day is booked online only for pickups in Nassau and Paradise Island. For a pickup anywhere else, write to ${CONTACT_EMAIL} and we will send you a price, or remove it from your trip.`)
    expect(notSoldOnlineLine('Test tour', AREA_THREE.pricing, region('abaco'))).toBe(`Test tour is booked online only for pickups from Freeport to Eleuthera. For a pickup in Abaco, write to ${CONTACT_EMAIL} and we will send you a price, or remove it from your trip.`)
    for (const e of experiences) {
      for (const z of [...zonesNotSold(e.pricing), null]) {
        const s = notSoldOnlineLine(e.title, e.pricing, z)
        expect(s, `${e.title}, pickup in ${z}`).not.toMatch(/[–—]|choose another pickup|MAPL Tours(?! Bahamas)|Jamaica|Dominican/i)
      }
    }
  })
  test('the tour page names the areas it is not booked from, and keeps the old line for a tour sold everywhere', () => {
    expect(notSoldAreasNote(tour(SIGHTSEEING).pricing)).toBe('Not booked online from Freeport, Exuma, Eleuthera or Abaco. Staying there or anywhere else? Write to us for a price.')
    expect(notSoldAreasNote(AREA_THREE.pricing)).toBe('Not booked online from Abaco or Nassau. Staying there or anywhere else? Write to us for a price.')
    expect(notSoldAreasNote(AREA.pricing)).toBe('Staying somewhere else? Write to us for a price.')
  })
})

describe('the checkout’s pickup rules for a tour priced by area (lib/checkout-form zonePickupErrors)', () => {
  const title = tour(SIGHTSEEING).title
  test('asks for the area of a place no list knows', () => {
    expect(zonePickupErrors('Seaview Villa', { needsArea: true, area: '', unsoldTitle: title })).toEqual({ pickupArea: 'Choose the area your hotel or villa is in' })
  })
  test('says where to get a price when the pickup is outside the tour’s areas', () => {
    // A place a list knows, in no region (none ships today; tests/unit/tour-zones.spec.ts adds one to the list).
    expect(zonePickupErrors('Lucayan Harbour Cruise Terminal, Freeport', { needsArea: false, area: '', unsoldTitle: title }).pickup).toBe(`Nassau Sightseeing Tour is not sold online from there. Choose a pickup in one of our areas, or write to ${CONTACT_EMAIL} for a price.`)
    expect(zonePickupErrors('Seaview Villa', { needsArea: true, area: 'elsewhere', unsoldTitle: title }).pickupArea).toMatch(/not sold online from there/)
    // The checkout passes the sentence that names where the tour IS booked; it is shown as given.
    const line = notSoldOnlineLine(title, tour(SIGHTSEEING).pricing, null)
    expect(zonePickupErrors('Lucayan Harbour Cruise Terminal, Freeport', { needsArea: false, area: '', unsoldTitle: title, unsoldLine: line }).pickup).toBe(line)
  })
  test('nothing for a sold pickup, an empty pickup or a cart with no such tour', () => {
    expect(zonePickupErrors('Grand Hyatt Baha Mar', { needsArea: false, area: '', unsoldTitle: null })).toEqual({})
    expect(zonePickupErrors('', { needsArea: true, area: '', unsoldTitle: 'x' })).toEqual({})
    expect(zonePickupErrors('Seaview Villa', undefined)).toEqual({})
  })
})

describe('ZonePriceList: every area’s exact price on the tour page (with the made-up regions)', () => {
  withMadeUpRegions()
  const usd = (n: number) => `$${n}`
  const html = (pricing: TourPricing) => renderToStaticMarkup(ZonePriceList({ exp: { pricing }, formatPrice: usd }))
  const text = (pricing: TourPricing) => html(pricing).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/&amp;/g, '&')

  test('every region in order, with the party the price covers', () => {
    const t = text(AREA.pricing)
    expect(t).toContain('For up to 4 people, by where we pick you up')
    expect(t).toContain(`${L.freeport} $478 ${L.exuma} $359 ${L.eleuthera} $335 ${L.abaco} $275 ${L.nassau} $228`)
    expect(t).toContain('Each guest over 4 adds to the price.')
    expect(html(AREA.pricing).match(/<dt/g)).toHaveLength(5)
  })
  test('a day every guest adds to is shown for two', () => {
    const t = text(AREA_ADDON.pricing)
    expect(t).toContain('For 2 people, by where we pick you up')
    expect(t).toContain(`${L.nassau} $299`)
  })
  test('a tour priced per person shows one guest’s price from each area, and no line about extra guests', () => {
    const t = text(PP_AREA.pricing)
    expect(t).toContain('Per person, by where we pick you up')
    expect(t).toContain(`${L.freeport} $180 ${L.exuma} $120 ${L.eleuthera} $108 ${L.abaco} $120 ${L.nassau} $120`)
    expect(t).not.toContain('adds to the price')
    expect(t).toContain('Staying somewhere else? Write to us for a price. Checkout shows your exact total.')
  })
  test('a tour not booked from every area says which areas, before the guest reaches checkout', () => {
    // The sightseeing tour's page, were the made-up regions sold from: its one region's price for the party, and the four it is not booked from.
    const t = text(tour(SIGHTSEEING).pricing)
    expect(t).toContain('For up to 5 people, by where we pick you up')
    expect(t).toContain(`${L.nassau} $180`)
    expect(html(tour(SIGHTSEEING).pricing).match(/<dt/g)).toHaveLength(1)
    expect(t).toContain('Not booked online from Freeport, Exuma, Eleuthera or Abaco. Staying there or anywhere else? Write to us for a price. Checkout shows your exact total.')
    // $200 for 1 to 5: 230.30 / 0.963 = 239.15, so $240.
    const three = text(AREA_THREE.pricing)
    expect(three).toContain(`${L.freeport} $240 ${L.exuma} $240 ${L.eleuthera} $240`)
    expect(three).toContain('Not booked online from Abaco or Nassau. Staying there or anywhere else? Write to us for a price. Checkout shows your exact total.')
  })
  test('nothing at all for a tour with one price everywhere', () => {
    expect(ZonePriceList({ exp: { pricing: GROUP.pricing }, formatPrice: usd })).toBeNull()
    expect(ZonePriceList({ exp: { pricing: PER_PERSON.pricing }, formatPrice: usd })).toBeNull()
  })
})

/**
 * What guests are told today, on the one real region and the real tours (no
 * made-up region here): every tour is priced for the party from Nassau &
 * Paradise Island, and a guest staying anywhere else is in no region.
 */
describe('the tours as they are sold: one region, Nassau & Paradise Island', () => {
  const usd = (n: number) => `$${n}`
  const text = (pricing: TourPricing) => renderToStaticMarkup(ZonePriceList({ exp: { pricing }, formatPrice: usd })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').replace(/&amp;/g, '&')

  test('which tours, how they are priced, and the region they are sold from', () => {
    expect([...TOUR_ZONES]).toEqual(['nassau'])
    expect(REAL.map((e) => e.id)).toEqual([201, 202, 203, 204])
    // All four for the party, none per person, and none with a smallest party.
    for (const e of REAL) {
      expect(kindOf(cardOf(e)), e.title).toBe('area')
      expect(e.minGuests, e.title).toBeUndefined()
      expect(zonesSold(e.pricing), e.title).toEqual(['nassau'])
      expect(zonesNotSold(e.pricing), e.title).toEqual([])
      expect(zoneSells(e.pricing, 'nassau'), e.title).toBe(true)
      // Staying anywhere else, a guest is in no region, and no tour is sold online to them.
      expect(zoneSells(e.pricing, null), e.title).toBe(false)
    }
  })

  test('the party, worked by hand: the rate covers the first five or seven, and each guest past them adds $30 to it', () => {
    const cost = (id: number, ns: number[]) => ns.map((n) => tourOperatorCost(tour(id).pricing, n, 'nassau'))
    const price = (id: number, ns: number[]) => ns.map((n) => tourPrice(tour(id).pricing, n, 'nassau'))
    // The sightseeing tour, $150 for up to five: 172.80 / 0.963 = 179.44, so $180. Six are $180: 207.30 / 0.963 =
    // 215.26, $216. Seven $210: 241.80 / 0.963 = 251.09, $252. Twelve $360: 414.30 / 0.963 = 430.22, $431.
    expect(cost(201, [1, 2, 5, 6, 7, 12])).toEqual([150, 150, 150, 180, 210, 360])
    expect(price(201, [1, 2, 5, 6, 7, 12])).toEqual([180, 180, 180, 216, 252, 431])
    // The flamingos and the Fish Fry, $250 for up to seven: 287.80 / 0.963 = 298.86, so $299. Eight are $280:
    // 322.30 / 0.963 = 334.68, $335. Twelve $400: 460.30 / 0.963 = 477.98, $478.
    expect(cost(202, [1, 7, 8, 12])).toEqual([250, 250, 280, 400])
    expect(price(202, [1, 7, 8, 12])).toEqual([299, 299, 335, 478])
    // A driver for half a day, $200 for up to seven: 230.30 / 0.963 = 239.15, so $240. Eight are $230:
    // 264.80 / 0.963 = 274.97, $275. Twelve $350: 402.80 / 0.963 = 418.28, $419.
    expect(cost(203, [1, 7, 8, 12])).toEqual([200, 200, 230, 350])
    expect(price(203, [1, 7, 8, 12])).toEqual([240, 240, 275, 419])
    // The ride to the dolphins, $100 for up to seven: 115.30 / 0.963 = 119.73, so $120. Eight are $130: 149.80 / 0.963 =
    // 155.56, $156. Twelve $250: 287.80 / 0.963 = 298.86, $299.
    expect(cost(204, [1, 7, 8, 12])).toEqual([100, 100, 130, 250])
    expect(price(204, [1, 7, 8, 12])).toEqual([120, 120, 156, 299])
    expect(REAL.map((e) => e.price)).toEqual([180, 299, 240, 120])
  })

  test('a guest staying anywhere else is told where the tour is booked, on the tour page and at checkout', () => {
    const sightseeing = tour(SIGHTSEEING)
    expect(soldFromPhrase(sightseeing.pricing)).toBe('in Nassau and Paradise Island')
    // No other region to name: the page keeps the line for a tour sold from every region.
    expect(notSoldAreasNote(sightseeing.pricing)).toBe('Staying somewhere else? Write to us for a price.')
    expect(notSoldOnlineLine(sightseeing.title, sightseeing.pricing, null)).toBe(`Nassau Sightseeing Tour is booked online only for pickups in Nassau and Paradise Island. For a pickup anywhere else, write to ${CONTACT_EMAIL} and we will send you a price, or remove it from your trip.`)
    const line = [{ id: SIGHTSEEING, travelers: 2, date: '2027-06-15' }]
    expect(priceTourCart(line, {}, { zone: 'nassau' }).total).toBe(180)
    try {
      priceTourCart(line, {}, { pickupKnown: true })
      throw new Error('sold with no region')
    } catch (e) {
      expect((e as PricingError).code).toBe('pickup_area')
      expect((e as PricingError).detail).toBe(notSoldOnlineLine(sightseeing.title, sightseeing.pricing, null))
    }
  })

  test('the tour page’s price list: the one region, for the party the price covers, or for one guest', () => {
    const own = text(tour(SIGHTSEEING).pricing)
    expect(own).toContain(`For up to 5 people, by where we pick you up ${L.nassau} $180`)
    expect(own).toContain('Each guest over 5 adds to the price. Staying somewhere else? Write to us for a price. Checkout shows your exact total.')
    expect(own).not.toContain('Not booked online')
    const snorkel = text(tour(SNORKEL).pricing)
    expect(snorkel).toContain(`Per person, by where we pick you up ${L.nassau} $108`)
    expect(snorkel).toContain('Staying somewhere else? Write to us for a price. Checkout shows your exact total.')
    expect(snorkel).not.toContain('adds to the price')
  })
})

describe('scripts/snapshot-tour-rates.mjs', () => {
  const script = fileURLToPath(new URL('../../scripts/snapshot-tour-rates.mjs', import.meta.url))
  const snapFile = fileURLToPath(new URL('../../lib/tour-rates.snapshot.json', import.meta.url))
  // A bare environment: none of this machine's Netlify or Supabase variables.
  const run = (env: Record<string, string>) => spawnSync(process.execPath, [script], { env: { NODE_ENV: 'test', PATH: process.env.PATH ?? '', ...env }, encoding: 'utf8' })

  test('a local build leaves the committed snapshot alone', () => {
    const before = readFileSync(snapFile, 'utf8')
    const r = run({})
    expect(r.status).toBe(0)
    expect(r.stdout).toMatch(/local build: catalog default rates/)
    expect(readFileSync(snapFile, 'utf8')).toBe(before)
  })

  test('a Netlify build that cannot read the cards fails, and writes nothing', () => {
    const before = readFileSync(snapFile, 'utf8')
    const r = run({ NETLIFY: 'true' })
    expect(r.status).toBe(1)
    expect(r.stderr).toMatch(/The build stops here/)
    expect(readFileSync(snapFile, 'utf8')).toBe(before)
  })
})
