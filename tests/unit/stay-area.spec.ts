import { describe, test, expect, beforeEach, beforeAll, afterAll, vi } from 'vitest'
import { useCartStore } from '../../lib/cart'
import { useTripNotice } from '../../lib/trip-notice'
import { addTourToTrip, addPackageToTrip } from '../../lib/add-to-trip'
import { experiences, singleExperiences, packageExperiences, isZonePriced, zonesSold, tourPrice, ZONE_TOWN, type Experience } from '../../lib/experiences'
import { TOUR_ZONES, type TourZone } from '../../lib/tour-zones'
import { zoneOfDestination, zoneOfPickup } from '../../lib/tour-zone-of'
import { DESTINATIONS } from '../../lib/airport-transfers'
import { AIRPORT_CODES, airportLabel } from '../../lib/airports'
import { areaPickups, isAreaPickup } from '../../lib/area-pickups'
import { PICKUP_PLACES } from '../../components/checkout/one-page/pickup-places'
import { CONTACT_EMAIL } from '../../lib/region'
import {
  shownPrice, orderForArea, needsAreaFirst, minutesFromArea, shownCheckoutZone,
  notSoldFromLine, askPriceHref, useAreaAsk, onlyZone, elsewhereHref,
} from '../../lib/stay-area'

/**
 * Where the guest is staying (lib/stay-area). A tour sold from several regions
 * is asked about once, at the first add of a tour whose price depends on where
 * the guest is staying, and every page then shows that region's own price, or
 * says the tour is not booked online from there; checkout still prices from
 * the pickup.
 *
 * Here there is one region, Nassau & Paradise Island, so nothing is asked, and
 * every tour is no drive from its town. The code still handles a tour sold
 * from several regions, an area a tour is not sold from, and tours at
 * different drives, so those run on four made-up regions beside the real one
 * and on made-up drives (both mocked in below, the regions switched on only
 * where a describe block says so); the rest runs on the real catalogue.
 */

/**
 * Four made-up pickup regions, switched on beside the real one by
 * withMadeUpRegions(): four other islands, where no tour of ours runs, the
 * real region last, with the towns guests read them by (lib/experiences
 * ZONE_TOWN, which lib/stay-area calls AREA_TOWN). Switched off,
 * lib/tour-zones is exactly as it ships.
 */
const regions = vi.hoisted(() => ({
  on: false,
  towns: { freeport: 'Freeport', exuma: 'Exuma', eleuthera: 'Eleuthera', abaco: 'Abaco' } as Record<string, string>,
}))
vi.mock('@/lib/tour-zones', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/tour-zones')>()
  const zones = (): string[] => (regions.on ? [...Object.keys(regions.towns), ...real.TOUR_ZONES] : [...real.TOUR_ZONES])
  return {
    ...real,
    get TOUR_ZONES() { return zones() },
    isTourZone: (v: unknown) => typeof v === 'string' && zones().includes(v),
  }
})
function withMadeUpRegions() {
  const towns = ZONE_TOWN as Record<string, string>
  beforeAll(() => {
    regions.on = true
    Object.assign(towns, regions.towns)
  })
  afterAll(() => {
    regions.on = false
    for (const z of Object.keys(regions.towns)) delete towns[z]
  })
}

/**
 * Made-up drives, for the nearest-first order: each made-up tour below stands
 * at a made-up site this many minutes from the Nassau town. Every other point
 * is measured by the real table.
 */
const drives = vi.hoisted(() => ({ fromNassau: { 961: 40, 962: 15, 963: 25, 965: 200, 966: 90 } as Record<number, number> }))
vi.mock('@/lib/drive-times', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/drive-times')>()
  const madeUp = (point: string | null) => (point?.startsWith('made-up:') ? Number(point.slice(8)) : null)
  return {
    ...real,
    tourPoint: (t: { id: number; destination: string }) => (t.id in drives.fromNassau ? `made-up:${t.id}` : real.tourPoint(t)),
    minutesBetween: (a: string | null, b: string | null) => {
      const id = madeUp(a) ?? madeUp(b)
      if (id === null) return real.minutesBetween(a, b)
      return (madeUp(a) === null ? a : b) === 'place:Nassau' ? drives.fromNassau[id] : null
    },
  }
})

/** Rates and regions written on the made-up regions: lib/tour-zones' types know only the real one. */
const rates = (r: Record<string, number>) => r as Experience['pricing']['zoneRates']
const region = (z: string) => z as TourZone

const s = () => useCartStore.getState()
const byId = (id: number) => experiences.find((e) => e.id === id)!
/** Nassau Sightseeing Tour: $150 for a group of up to five, booked from Nassau & Paradise Island only. */
const sightseeing = byId(201)
/** Private Driver for Half a Day: the same region. */
const halfDay = byId(203)
/**
 * Test tours, for shapes no tour has (the last describe pins that): one price
 * everywhere, a rate from two regions, and a ready-made day. Each is a real
 * tour with another card, so the cart treats it as it would a real one.
 */
const testTour = (base: Experience, id: number, pricing: Experience['pricing'], extra: Partial<Experience> = {}): Experience =>
  ({ ...base, id, title: `Test tour ${id}`, pricing, price: tourPrice(pricing, 1), ...extra })
const flat = testTour(sightseeing, 901, { mode: 'per_person', baseRate: 90, tierMax: 12, extraPerPerson: 90 })
/**
 * $95 a person from Nassau, $85 from the made-up Abaco region. Built while the
 * made-up regions are on, so its catalogue figure is the cheaper region's.
 */
const twoRegions = () => testTour(sightseeing, 902, { mode: 'per_person', baseRate: 85, tierMax: 12, extraPerPerson: 85, zoneRates: rates({ nassau: 95, abaco: 85 }) })
/** The same two regions on a group tour, the shape of every real one: $250 from Nassau, $200 from Abaco. */
const twoRegionsGroup = () => testTour(sightseeing, 904, { mode: 'group', baseRate: 200, tierMax: 4, extraPerPerson: 40, zoneRates: rates({ nassau: 250, abaco: 200 }) })
const zonedDay = testTour(halfDay, 903, halfDay.pricing, { kind: 'package', includes: [201, 203] })
const fits = { allowed: true }

beforeEach(() => {
  s().clearCart()
  // clearCart keeps the area on purpose, so each test starts with none.
  useCartStore.setState({ stayArea: null })
  useTripNotice.getState().clear()
  useAreaAsk.getState().close()
})

describe('the price a page shows', () => {
  test('before the guest has said: a tour sold from one region shows its one price, with no From', () => {
    // Every tour picks up in one region, so its price IS the price: a "From" would say that it moves. The line
    // under it says where it picks up (components/StayLine).
    for (const e of experiences) {
      expect(zonesSold(e.pricing), e.title).toHaveLength(1)
      expect(shownPrice(e, null)).toEqual({ amount: tourPrice(e.pricing, 1, zonesSold(e.pricing)[0]), exact: true, notSold: false })
      expect(shownPrice(e, null).amount).toBe(e.price)
    }
  })

  test("once they have: the area's own price, the one checkout charges for that party, with no From", () => {
    // $150 for the group: ($150 x 1.15 + $0.30) / 0.963 = 179.44, so $180.
    expect(shownPrice(sightseeing, 'nassau')).toEqual({ amount: 180, exact: true, notSold: false })
    // $250 for the flamingos and the Fish Fry: 287.80 / 0.963 = 298.86, so $299.
    expect(shownPrice(byId(202), 'nassau')).toEqual({ amount: 299, exact: true, notSold: false })
    // $200 for a driver for half a day: 230.30 / 0.963 = 239.15, so $240.
    expect(shownPrice(halfDay, 'nassau')).toEqual({ amount: 240, exact: true, notSold: false })
    for (const e of experiences.filter((x) => isZonePriced(x.pricing))) {
      for (const z of zonesSold(e.pricing)) {
        expect(shownPrice(e, z).amount).toBe(tourPrice(e.pricing, 1, z))
      }
    }
  })

  test('a tour with one price everywhere never changes', () => {
    for (const z of TOUR_ZONES) expect(shownPrice(flat, z)).toEqual({ amount: flat.price, exact: false, notSold: false })
  })
})

describe('the price a page shows, for a tour sold from several regions (with the made-up regions)', () => {
  withMadeUpRegions()

  test('before the guest has said: the catalogue figure, as a "from"', () => {
    const two = twoRegions()
    expect(zonesSold(two.pricing)).toEqual(['abaco', 'nassau'])
    expect(shownPrice(two, null)).toEqual({ amount: two.price, exact: false, notSold: false })
    expect(shownPrice(twoRegionsGroup(), null)).toEqual({ amount: twoRegionsGroup().price, exact: false, notSold: false })
  })

  test("once they have: each region's own price", () => {
    // $95 from Nassau ($95 x 1.15 + $0.30 = 109.55, / 0.963 = 113.76, $114), $85 from Abaco (98.05 / 0.963 = 101.82, $102).
    expect(shownPrice(twoRegions(), 'nassau')).toEqual({ amount: 114, exact: true, notSold: false })
    expect(shownPrice(twoRegions(), region('abaco'))).toEqual({ amount: 102, exact: true, notSold: false })
    // The group tour: $250 from Nassau (298.86, $299), $200 from Abaco (239.15, $240).
    expect(shownPrice(twoRegionsGroup(), 'nassau')).toEqual({ amount: 299, exact: true, notSold: false })
    expect(shownPrice(twoRegionsGroup(), region('abaco'))).toEqual({ amount: 240, exact: true, notSold: false })
  })

  test("the cheapest area's price is the From figure every page printed", () => {
    for (const e of [...experiences.filter((x) => isZonePriced(x.pricing)), twoRegions(), twoRegionsGroup()]) {
      const cheapest = Math.min(...zonesSold(e.pricing).map((z) => shownPrice(e, z).amount))
      expect(cheapest).toBe(e.price)
    }
    expect(twoRegions().price).toBe(102)
  })

  test('a tour not booked online from the area says so', () => {
    expect(shownPrice(sightseeing, region('abaco')).notSold).toBe(true)
    expect(shownPrice(sightseeing, 'nassau')).toMatchObject({ exact: true, notSold: false })
    expect(notSoldFromLine(sightseeing.title, region('abaco'))).toBe(`Nassau Sightseeing Tour isn't booked online from Abaco. Write to ${CONTACT_EMAIL} and we will send you a price.`)
    expect(askPriceHref(sightseeing.title, region('abaco'))).toBe(`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Price for Nassau Sightseeing Tour from Abaco')}`)
  })
})

describe('one area sells every tour (the real catalogue): nothing to ask', () => {
  // A question with one answer reads as broken: "I can't change my location" (the owner, of the sister site's sheet
  // with its one row).
  test('there is one area, and it is Nassau & Paradise Island', () => {
    expect(onlyZone()).toBe('nassau')
  })

  test('the first add of a tour priced by area adds it at once and records the area, as the one row did', () => {
    expect(addTourToTrip(sightseeing, fits, { placement: 'reel', checkout: false })).toBe('added')
    expect(useAreaAsk.getState().ask).toBeNull()
    expect(s().stayArea).toBe('nassau')
    expect(s().items.map((i) => i.id)).toEqual([sightseeing.id])
    expect(useTripNotice.getState().notice?.text).toMatch(/^Added for /)
  })

  test('the same for a ready-made day', () => {
    expect(addPackageToTrip(zonedDay, { placement: 'page', checkout: true })).toBe('added')
    expect(useAreaAsk.getState().ask).toBeNull()
    expect(s().items.map((i) => i.id)).toEqual([zonedDay.id])
  })

  test('a pickup typed at checkout that no area places is kept (the setter would have dropped it)', () => {
    useCartStore.setState({ pickup: 'Villa Serena, up the hill from Love Beach', pickupZone: null })
    addTourToTrip(sightseeing, fits, { placement: 'page', checkout: true })
    expect(s().pickup).toBe('Villa Serena, up the hill from Love Beach')
    expect(s().stayArea).toBe('nassau')
  })

  test('a guest staying elsewhere writes for a price, the tour and the area in the subject', () => {
    expect(elsewhereHref(sightseeing.title, 'nassau')).toBe(`mailto:${CONTACT_EMAIL}?subject=${encodeURIComponent('Price for Nassau Sightseeing Tour from outside Nassau & Paradise Island')}`)
  })
})

describe('asking where the guest is staying (with the made-up regions: several areas, so a real question)', () => {
  withMadeUpRegions()

  test('there is no one area to assume', () => {
    expect(onlyZone()).toBeNull()
  })

  test('only for a tour priced by area, and only while the area is unknown', () => {
    expect(needsAreaFirst(sightseeing, null)).toBe(true)
    expect(needsAreaFirst(sightseeing, 'nassau')).toBe(false)
    expect(needsAreaFirst(flat, null)).toBe(false)
  })

  test('the first add of a tour priced by area opens the question and adds nothing yet', () => {
    expect(addTourToTrip(sightseeing, fits, { placement: 'reel', checkout: false })).toBe('asking')
    expect(s().items).toEqual([])
    expect(useAreaAsk.getState().ask?.exp.id).toBe(sightseeing.id)
    expect(useAreaAsk.getState().ask?.from).toBe('add')
  })

  test('choosing an area finishes the add, and the caller hears how it went', () => {
    const later: string[] = []
    addTourToTrip(sightseeing, fits, { placement: 'reel', checkout: false, onLater: (r) => later.push(r) })
    const ask = useAreaAsk.getState().ask!
    s().setStayArea('nassau')
    useAreaAsk.getState().close()
    ask.then!('nassau')
    expect(later).toEqual(['added'])
    expect(s().items.map((i) => i.id)).toEqual([sightseeing.id])
    expect(useTripNotice.getState().notice?.text).toMatch(/^Added for /)
  })

  test('choosing an area finishes the add for a caller that asks for no report (the tour and reel cards)', () => {
    // ExpCard and MobileShort pass no onLater. The add must not depend on it.
    expect(addTourToTrip(sightseeing, fits, { placement: 'page', checkout: true })).toBe('asking')
    const ask = useAreaAsk.getState().ask!
    s().setStayArea('nassau')
    useAreaAsk.getState().close()
    ask.then!('nassau')
    expect(s().items.map((i) => i.id)).toEqual([sightseeing.id])
    expect(useTripNotice.getState().notice?.text).toMatch(/^Added for /)
  })

  test('the same for a ready-made day with no report asked for', () => {
    expect(addPackageToTrip(zonedDay, { placement: 'page', checkout: true })).toBe('asking')
    const ask = useAreaAsk.getState().ask!
    s().setStayArea('nassau')
    useAreaAsk.getState().close()
    ask.then!('nassau')
    expect(s().items.map((i) => i.id)).toEqual([zonedDay.id])
  })

  test('closing the question adds nothing', () => {
    addTourToTrip(sightseeing, fits, { placement: 'reel', checkout: false })
    useAreaAsk.getState().close()
    expect(s().items).toEqual([])
  })

  test('once the area is known it is never asked again', () => {
    s().setStayArea('nassau')
    expect(addTourToTrip(halfDay, fits, { placement: 'page', checkout: true })).toBe('added')
    expect(useAreaAsk.getState().ask).toBeNull()
  })

  test('a tour with one price everywhere is added at once, area or not', () => {
    expect(addTourToTrip(flat, fits, { placement: 'page', checkout: true })).toBe('added')
    expect(useAreaAsk.getState().ask).toBeNull()
  })

  test('the same for a ready-made day priced by area', () => {
    expect(isZonePriced(zonedDay.pricing)).toBe(true)
    expect(addPackageToTrip(zonedDay, { placement: 'page', checkout: true })).toBe('asking')
    expect(s().items).toEqual([])
  })
})

describe('asking where the guest is staying, in an area a tour is not sold from (with the made-up regions)', () => {
  withMadeUpRegions()

  test('a tour not booked online from the area is not added, and the notice says where to write', () => {
    s().setStayArea(region('abaco'))
    expect(addTourToTrip(sightseeing, fits, { placement: 'reel', checkout: false })).toBe('blocked')
    expect(s().items).toEqual([])
    expect(useTripNotice.getState().notice?.text).toBe(notSoldFromLine(sightseeing.title, region('abaco')))
  })
})

describe('the cart keeps the answer', () => {
  test('a booking does not move the guest: clearCart keeps the area', () => {
    s().setStayArea('nassau')
    s().clearCart()
    expect(s().stayArea).toBe('nassau')
  })

  // A stored area is read back only if the site knows it: tests/unit/cart-stored-shapes.spec.ts.
})

describe('the cart keeps the answer, across regions (with the made-up regions)', () => {
  withMadeUpRegions()

  test('choosing an area clears a checkout pickup from another area, and keeps one in the same area', () => {
    useCartStore.setState({ pickup: 'Grand Hyatt Baha Mar', pickupZone: 'nassau', dropoff: 'Grand Hyatt Baha Mar' })
    s().setStayArea('nassau')
    expect(s().pickup).toBe('Grand Hyatt Baha Mar')
    s().setStayArea(region('abaco'))
    expect(s()).toMatchObject({ stayArea: 'abaco', pickup: '', pickupArea: '', pickupZone: null, dropoff: '' })
  })

  test("the drawer's total is priced from the area until a pickup is chosen", () => {
    s().setStayArea('nassau')
    s().addItem(twoRegions())
    expect(s().subtotal()).toBe(114)
    useCartStore.setState({ pickupZone: region('abaco') })
    expect(s().subtotal()).toBe(102)
  })
})

describe('checkout', () => {
  test('with a pickup chosen it shows exactly the zone the server prices from', () => {
    for (const z of [...TOUR_ZONES, null]) {
      for (const stay of [...TOUR_ZONES, null]) {
        expect(shownCheckoutZone(z, 'Some hotel', stay)).toBe(z)
      }
    }
  })

  test('before a pickup it shows where the guest said they are staying', () => {
    expect(shownCheckoutZone(null, '', 'nassau')).toBe('nassau')
    expect(shownCheckoutZone(null, '', null)).toBeNull()
  })

  test("every hotel an area's list offers is priced from that area by the server's own resolver", () => {
    for (const z of TOUR_ZONES) {
      const list = areaPickups(z)
      expect(list.length).toBeGreaterThan(0)
      for (const name of list) expect(zoneOfPickup(name)).toBe(z)
      expect(new Set(list).size).toBe(list.length)
      expect([...list].sort((a, b) => a.localeCompare(b, 'en'))).toEqual(list)
      expect(list.some((n) => /^other hotel or villa/i.test(n))).toBe(false)
    }
  })

  test("every hotel on the ride card is on its region's list, with Nassau's airport and its cruise port; nothing on another island is", () => {
    for (const d of DESTINATIONS) {
      const z = zoneOfDestination(d)
      if (!z || !d.hotelId) continue
      expect(areaPickups(z), d.id).toContain(d.name)
      expect(isAreaPickup(d.name), d.id).toBe(true)
    }
    // A resort, hotel or pier in each of the region's seven areas.
    for (const name of ['The Royal at Atlantis', 'Grand Hyatt Baha Mar', 'British Colonial Nassau', 'Nassau Cruise Port (Prince George Wharf)', 'Compass Point Beach Resort', 'Albany', 'Nassau Harbour Club Hotel & Marina']) {
      expect(areaPickups('nassau'), name).toContain(name)
    }
    // Our tour partner picks up at the hotel, at Nassau's airport and at the cruise port. There is one airport, and
    // one on another island is no pickup.
    expect([...AIRPORT_CODES]).toEqual(['NAS'])
    for (const name of [airportLabel('NAS'), 'Nassau Cruise Port (Prince George Wharf)']) expect(isAreaPickup(name), name).toBe(true)
    for (const name of ['Grand Bahama International Airport (FPO)', 'Exuma International Airport (GGT)']) expect(isAreaPickup(name), name).toBe(false)
  })

  test('a place on both lists is offered once', () => {
    // The cruise port is a place a tour starts from and a row on the ride card: two lists, one line.
    const port = 'Nassau Cruise Port (Prince George Wharf)'
    expect(PICKUP_PLACES.some((p) => p.name === port)).toBe(true)
    expect(DESTINATIONS.some((d) => d.name === port)).toBe(true)
    expect(areaPickups('nassau').filter((n) => n === port)).toHaveLength(1)
    // Nothing is lost and nothing is twice: the tour list's places, and every named row of the ride card.
    const names = new Set([...PICKUP_PLACES.map((p) => p.name), ...DESTINATIONS.filter((d) => d.hotelId).map((d) => d.name)])
    expect([...areaPickups('nassau')].sort()).toEqual(Array.from(names).sort())
  })
})

describe('/explore, nearest first', () => {
  test('no area: the list as it is', () => {
    expect(orderForArea(singleExperiences, null)).toEqual(singleExperiences)
  })

  test('tours booked online from the area come first, nearest first; the rest after', () => {
    for (const z of TOUR_ZONES) {
      const ordered = orderForArea(singleExperiences, z)
      expect(new Set(ordered)).toEqual(new Set(singleExperiences))
      const sold = ordered.filter((e) => !shownPrice(e, z).notSold)
      expect(ordered.slice(0, sold.length)).toEqual(sold)
      const minutes = sold.map((e) => minutesFromArea(z, e) ?? Infinity)
      expect(minutes).toEqual([...minutes].sort((a, b) => a - b))
    }
  })

  test('from Nassau every tour is booked online and no drive from the town, so the list keeps its own order', () => {
    expect(orderForArea(singleExperiences, 'nassau')).toEqual(singleExperiences)
    for (const e of singleExperiences) expect(minutesFromArea('nassau', e), e.title).toBe(0)
  })

  test('every region knows its drive to every tour, so "nearest" is measured', () => {
    for (const z of TOUR_ZONES) for (const e of singleExperiences) expect(minutesFromArea(z, e), `${z} to ${e.title}`).not.toBeNull()
  })
})

describe('/explore, nearest first, on made-up tours and drives (with the made-up regions)', () => {
  withMadeUpRegions()

  test('booked online from the area first, nearest first and unmeasured after; the rest after, nearest first', () => {
    const made = (id: number, zoneRates: Record<string, number>) =>
      testTour(sightseeing, id, { mode: 'per_person', baseRate: 50, tierMax: 12, extraPerPerson: 50, zoneRates: rates(zoneRates) }, { destination: `Made-up place ${id}` })
    const list = [
      made(964, { nassau: 50 }), // booked from Nassau, no drive known
      made(961, { nassau: 50 }), // booked from Nassau, 40 min
      made(965, { abaco: 50 }), // booked from the made-up Abaco only, 200 min
      made(962, { nassau: 50, abaco: 50 }), // booked from both, 15 min
      made(966, { abaco: 50 }), // booked from the made-up Abaco only, 90 min
      made(963, { nassau: 50 }), // booked from Nassau, 25 min
    ]
    expect(minutesFromArea('nassau', list[0])).toBeNull()
    expect(minutesFromArea('nassau', list[1])).toBe(40)
    expect(orderForArea(list, 'nassau').map((e) => e.id)).toEqual([962, 963, 961, 964, 966, 965])
    // From the made-up Abaco, which has no town in the drive table: the three tours booked from it first, then the
    // rest, each in the list's own order.
    expect(orderForArea(list, region('abaco')).map((e) => e.id)).toEqual([965, 962, 966, 964, 961, 963])
  })
})

describe('the catalogue, as the tests above assume', () => {
  test('every tour is booked from the one region, and there is no ready-made day yet', () => {
    for (const e of experiences) expect(zonesSold(e.pricing), e.title).toEqual(['nassau'])
    expect(packageExperiences).toEqual([])
  })
})
