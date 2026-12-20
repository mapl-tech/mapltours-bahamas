import { describe, test, expect, vi } from 'vitest'
import { DESTINATIONS, ZONES, aliasOf } from '@/lib/airport-transfers'
import { AIRPORT_CODES, airportLabel } from '@/lib/airports'
import { PICKUP_PLACES } from '@/components/checkout/one-page/pickup-places'
import { pickupText } from '@/lib/agent/booking-link'
import { TOUR_ZONES, TOUR_ZONE_LABEL, TOUR_ZONE_OF_AREA, isTourZone } from '@/lib/tour-zones'
import { inTownOffTheCard, OUT_OF_AREA, pickupNeedsArea, zoneFromPlaceText, zoneOfDestination, zoneOfPickup } from '@/lib/tour-zone-of'

/**
 * Which tour region a guest is in decides which tours they can book online.
 * Every tour is picked up in our tour partner's one region, Nassau & Paradise
 * Island (lib/tour-zones), and a guest staying on another island is in none.
 * The checkout page, the checkout server, the agent tools and the tour email
 * all ask lib/tour-zone-of, so these pin the answer for every place any of
 * them can name.
 */

/**
 * The checkout's own pickup places, beside the ride card's hotels. The list
 * ships Nassau's airport and its cruise port, both in the region, so this file
 * adds places of its own to the real list before anything reads it, to keep
 * the code that consults the list tested for what the shipped list does not
 * hold; "the tour checkout pickup list" pins the list as it ships.
 */
const st = vi.hoisted(() => ({ shipped: null as null | unknown[] }))
vi.mock('@/components/checkout/one-page/pickup-places', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/components/checkout/one-page/pickup-places')>()
  st.shipped = [...real.PICKUP_PLACES]
  real.PICKUP_PLACES.push(
    // Also a ride-card hotel: the two lists must agree on it.
    { name: 'Grand Hyatt Baha Mar', address: 'Cable Beach, Nassau', kind: 'hotel', zone: 'nassau' },
    // A place in no region.
    { name: 'Lucayan Harbour Cruise Terminal, Freeport', address: 'Freeport, Grand Bahama', kind: 'cruise' },
    // Made up: a place in no region whose name carries the region's town.
    { name: 'Nassau Ferry Dock, Harbour Island', address: 'Harbour Island' },
    // Made up: a place whose name is written with accents, which no real one here is.
    { name: 'Château Montagu (test)', address: 'East Bay Street, Nassau', kind: 'hotel', zone: 'nassau' },
    // Made up: a place in the region whose name carries another island's.
    { name: 'Exuma House, Nassau (test)', address: 'Bay Street, Nassau', kind: 'hotel', zone: 'nassau' },
  )
  return { ...real }
})

/**
 * Ride areas no tour is picked up from: none. Our tour partner drives the
 * rides and runs the tours, and picks up in every area it drives to
 * (lib/tour-zones).
 */
const IN_NO_REGION: string[] = []
/** The regions the other MAPL Tours sites sell from, none of them one here: a value an old cart or a copied link could hold. */
const SISTER_REGIONS = ['puerto_plata', 'punta_cana', 'samana', 'montego_bay', 'ocho_rios', 'negril']

describe('the regions', () => {
  test('one, with a label guests read', () => {
    expect([...TOUR_ZONES]).toEqual(['nassau'])
    expect(TOUR_ZONE_LABEL).toEqual({ nassau: 'Nassau & Paradise Island' })
    expect(isTourZone('nassau')).toBe(true)
    for (const z of SISTER_REGIONS) expect(isTourZone(z), z).toBe(false)
    expect(isTourZone('grand_bahama')).toBe(false)
    // A ride area is not a tour region.
    expect(isTourZone('cable-beach')).toBe(false)
    expect(isTourZone(undefined)).toBe(false)
  })
})

describe('every ride area is in the tour region, or deliberately in none', () => {
  const zoneOf = (id: string) => zoneOfDestination(DESTINATIONS.find((d) => d.id === id)!)
  const areas = Array.from(new Set(DESTINATIONS.map((d) => d.area)))

  test('all 7 areas: both islands, which is everywhere our tour partner drives', () => {
    expect(areas).toHaveLength(7)
    expect(TOUR_ZONE_OF_AREA).toEqual({
      'paradise-island': 'nassau', 'cable-beach': 'nassau', downtown: 'nassau', 'cruise-port': 'nassau',
      'lyford-cay': 'nassau', 'south-ocean': 'nassau', montagu: 'nassau',
    })
    // Every mapped area is on the ride card, every region has an area, and the rest are in none on purpose.
    for (const a of Object.keys(TOUR_ZONE_OF_AREA)) expect(areas, a).toContain(a)
    for (const z of TOUR_ZONES) expect(Object.values(TOUR_ZONE_OF_AREA), z).toContain(z)
    expect(areas.filter((a) => !(a in TOUR_ZONE_OF_AREA)).sort()).toEqual(IN_NO_REGION)
  })

  test('one hotel, one region', () => {
    const byHotel = new Map<string, Set<string | null>>()
    for (const d of DESTINATIONS) {
      if (!d.hotelId) continue
      if (!byHotel.has(d.hotelId)) byHotel.set(d.hotelId, new Set())
      byHotel.get(d.hotelId)!.add(zoneOfDestination(d))
    }
    for (const [hotel, zones] of Array.from(byHotel)) expect(zones.size, hotel).toBe(1)
    // One in each area, the cruise port included.
    for (const id of ['atlantis-the-royal', 'grand-hyatt-baha-mar', 'british-colonial-nassau', 'nassau-cruise-port', 'lyford-cay-club', 'albany-bahamas', 'nassau-harbour-club']) expect(zoneOf(id), id).toBe('nassau')
  })

  test('the region is the area’s, never the island’s', () => {
    const island = (id: string) => ZONES[DESTINATIONS.find((d) => d.id === id)!.zone].province
    // Every hotel on the ride card is on one of two islands, and in the region by its area.
    expect(Array.from(new Set(Object.values(ZONES).map((z) => z.province))).sort()).toEqual(['Nassau', 'Paradise Island'])
    expect(island('grand-hyatt-baha-mar')).toBe('Nassau')
    expect(zoneOf('grand-hyatt-baha-mar')).toBe('nassau')
    // A place filed under Nassau in an area our tour partner does not drive to (made up: Rose Island, a boat ride
    // away, where no ride is sold) is in no region, where the island's name alone would sell it the tours.
    const roseIsland = { area: 'rose-island', parish: 'Nassau' }
    expect(zoneOfDestination(roseIsland)).toBeNull()
  })

  test('outside every region: no area on the ride card, since our tour partner picks up wherever it drives', () => {
    const none = Array.from(new Set(DESTINATIONS.filter((d) => !zoneOfDestination(d)).map((d) => d.area))).sort()
    expect(none).toEqual(IN_NO_REGION)
  })

  test('a hotel keeps its region through a booking link, whose cleaning can change its name', () => {
    for (const d of DESTINATIONS) {
      const cleaned = pickupText(d.name)
      const viaLink = zoneOfPickup(cleaned, pickupNeedsArea(cleaned) ? zoneFromPlaceText(cleaned) ?? '' : '')
      expect(viaLink, d.name).toBe(zoneOfDestination(d))
    }
  })
})

describe('the tour checkout pickup list', () => {
  test('ships Nassau’s airport and its cruise port, each in the region; hotels come from the ride card (lib/area-pickups)', () => {
    const shipped = st.shipped as { kind?: string; name: string; zone?: string }[]
    expect(shipped.map(({ kind, name, zone }) => ({ kind, name, zone }))).toEqual([
      { kind: 'airport', name: 'Lynden Pindling International Airport (NAS)', zone: 'nassau' },
      { kind: 'cruise', name: 'Nassau Cruise Port (Prince George Wharf)', zone: 'nassau' },
    ])
  })

  test('agrees with the transfer list wherever both name the same place', () => {
    expect(PICKUP_PLACES.some((p) => DESTINATIONS.some((d) => d.name === p.name))).toBe(true)
    for (const p of PICKUP_PLACES) {
      const d = DESTINATIONS.find((x) => x.name === p.name)
      if (d) expect(p.zone ?? null, p.name).toBe(zoneOfDestination(d))
    }
  })

  test('Nassau’s airport is a pickup in the region; an airport on another island is in none at all', () => {
    expect([...AIRPORT_CODES]).toEqual(['NAS'])
    expect(PICKUP_PLACES.some((p) => p.name === airportLabel('NAS'))).toBe(true)
    expect(zoneOfPickup(airportLabel('NAS'))).toBe('nassau')
    expect(pickupNeedsArea(airportLabel('NAS'))).toBe(false)
    // Their names are places off the two islands (lib/tour-zone-of OUT_OF_AREA), so no area is asked for and none
    // can make one a pickup.
    for (const name of ['Grand Bahama International Airport (FPO)', 'Exuma International Airport (GGT)', 'North Eleuthera Airport (ELH)']) {
      expect(zoneOfPickup(name), name).toBeNull()
      expect(zoneOfPickup(name, 'nassau'), name).toBeNull()
      expect(pickupNeedsArea(name), name).toBe(false)
    }
  })

  test('a listed place prices from its own region, or from none', () => {
    expect(zoneOfPickup('Nassau Cruise Port (Prince George Wharf)')).toBe('nassau')
    expect(zoneOfPickup('Lynden Pindling International Airport (NAS)')).toBe('nassau')
    expect(zoneOfPickup('Lucayan Harbour Cruise Terminal, Freeport')).toBeNull()
  })
})

describe('zoneOfPickup: what a place says beats what the guest picks', () => {
  test('a listed place or a known hotel prices from its own region, whatever area comes with it', () => {
    expect(zoneOfPickup('Grand Hyatt Baha Mar', 'elsewhere')).toBe('nassau')
    // An area that is no region here, with a hotel named as it was before 2026 (lib/airport-transfers NAME_ALIASES).
    expect(zoneOfPickup('Sandals Royal Bahamian', 'puerto_plata')).toBe('nassau')
    expect(zoneOfPickup('Nassau Cruise Port (Prince George Wharf)', 'elsewhere')).toBe('nassau')
    // A place in no region stays in none: nobody is quoted the Nassau tours for a Freeport pickup by picking the wrong area.
    expect(zoneOfPickup('Lucayan Harbour Cruise Terminal, Freeport', 'nassau')).toBeNull()
    expect(zoneOfPickup('Nassau Ferry Dock, Harbour Island', 'nassau')).toBeNull()
  })

  test('a typed hotel or villa takes the area chosen for it, and only a real region', () => {
    expect(zoneOfPickup('Seaview Villa', 'nassau')).toBe('nassau')
    expect(zoneOfPickup('Seaview Villa', 'elsewhere')).toBeNull()
    for (const z of SISTER_REGIONS) expect(zoneOfPickup('Seaview Villa', z), z).toBeNull()
    expect(zoneOfPickup('Seaview Villa', 'cable-beach')).toBeNull()
    expect(zoneOfPickup('Seaview Villa')).toBeNull()
    expect(zoneOfPickup('', 'nassau')).toBeNull()
  })

  test('names match whatever their case, spacing or way of writing an accent', () => {
    expect(zoneOfPickup('  grand hyatt baha mar ')).toBe('nassau')
    expect(zoneOfPickup('SANDALS ROYAL BAHAMIAN')).toBe('nassau')
    // The accents as separate marks (NFD), as some keyboards and pastes send them.
    expect('Château Montagu (test)'.normalize('NFD')).not.toBe('Château Montagu (test)')
    expect(zoneOfPickup('Château Montagu (test)'.normalize('NFD'))).toBe('nassau')
  })

  test('only a place no list knows asks for its area', () => {
    expect(pickupNeedsArea('Seaview Villa')).toBe(true)
    expect(pickupNeedsArea('Other hotel or villa (tell us in the note)')).toBe(true)
    expect(pickupNeedsArea('Grand Hyatt Baha Mar')).toBe(false)
    expect(pickupNeedsArea('Sandals Royal Bahamian')).toBe(false)
    expect(pickupNeedsArea('Nassau Cruise Port (Prince George Wharf)')).toBe(false)
    // A resort no list knows whose name says it is on another island: no area is asked for it, because none could
    // make it a pickup (lib/tour-zone-of inTownOffTheCard).
    expect(pickupNeedsArea('Sandals Emerald Bay, Great Exuma')).toBe(false)
    expect(zoneOfPickup('Sandals Emerald Bay, Great Exuma', 'nassau')).toBeNull()
    // Near Nassau's own airport is a pickup we serve: it still asks.
    expect(pickupNeedsArea('Villa Mar, near Lynden Pindling airport')).toBe(true)
    expect(pickupNeedsArea('')).toBe(false)
  })

  test('every former name on the ride card is a place we know, and no area is asked for it', () => {
    const former = DESTINATIONS.filter((d) => aliasOf(d))
    expect(former.length).toBeGreaterThan(5)
    for (const d of former) {
      expect(zoneOfPickup(aliasOf(d)), aliasOf(d)).toBe('nassau')
      expect(pickupNeedsArea(aliasOf(d)), aliasOf(d)).toBe(false)
    }
  })
})

// A typed resort on another island, sent with the area "Nassau & Paradise Island", would be sold a tour pickup a
// flight away from every tour. One list of the other islands and their towns (OUT_OF_AREA) serves the checkout and the
// agent tools alike.
describe('inTownOffTheCard: a typed place on another island is in no region, whatever area comes with it', () => {
  test.each([
    'Sandals Emerald Bay, Great Exuma',
    'Grand Lucayan, Freeport',
    'Villa in West End, Grand Bahama',
    'Pink Sands Resort, Harbour Island',
    'The Cove, Eleuthera',
    "Cottage in Governor's Harbour",
    'Beach house, Spanish Wells',
    'Abaco Beach Resort, Marsh Harbour',
    'Cottage in Hope Town',
    'Bimini Big Game Club',
    'Small Hope Bay Lodge, Andros',
    'Club Med Columbus Isle, San Salvador',
    'On the ship at CocoCay',
    'Airport hotel in Miami',
    'Villa in Turks & Caicos',
  ])('%s', (place) => {
    expect(inTownOffTheCard(place)).toBe(true)
    expect(zoneOfPickup(place, 'nassau')).toBeNull()
    expect(pickupNeedsArea(place)).toBe(false)
  })

  test.each([
    'Seaview Villa',
    'Our Airbnb in Sandyport',
    'Villa at Old Fort Bay',
    'Villa Mar, near Lynden Pindling airport',
    'Condo at Love Beach',
    // Words the other islands use too ("Harbour Island", "Coral Bay"), in places that are in Nassau.
    'Coral Harbour villa',
    'Apartment by Harbour Bay',
    'Ocean Club Estates',
    'Villa in Adelaide village',
  ])('%s is not off the card: its area decides', (place) => {
    expect(inTownOffTheCard(place)).toBe(false)
    expect(zoneOfPickup(place, 'nassau')).toBe('nassau')
  })

  test('no hotel on the ride card, and no place on the checkout’s own list, reads as another island', () => {
    for (const d of DESTINATIONS) expect(inTownOffTheCard(d.name), d.name).toBe(false)
    for (const p of st.shipped as { name: string; address: string }[]) expect(inTownOffTheCard(`${p.name}, ${p.address}`), p.name).toBe(false)
  })

  test('a place a list knows is never read for a town: its own region decides', () => {
    // Listed and rate-card names come first, so a place whose name carries another island's keeps its own region.
    expect(inTownOffTheCard('Exuma House, Nassau (test)')).toBe(true)
    expect(zoneOfPickup('Exuma House, Nassau (test)', 'elsewhere')).toBe('nassau')
    expect(pickupNeedsArea('Exuma House, Nassau (test)')).toBe(false)
    expect(zoneOfPickup(airportLabel('NAS'), 'elsewhere')).toBe('nassau')
    expect(zoneOfPickup('Sandals Royal Bahamian', 'elsewhere')).toBe('nassau')
  })

  test('the agent tools read the same list', () => {
    expect(OUT_OF_AREA.test('exuma')).toBe(true)
    expect(OUT_OF_AREA.test('cable beach')).toBe(false)
    // The cays off Nassau are reached by boat, not by road: no pickup there.
    for (const cay of ['salt cay', 'rose island', 'pearl island', 'balmoral island']) expect(OUT_OF_AREA.test(cay), cay).toBe(true)
  })
})

describe('zoneFromPlaceText: an assistant describing where someone stays', () => {
  test('a place we know first, then area words', () => {
    expect(zoneFromPlaceText('Grand Hyatt Baha Mar')).toBe('nassau')
    expect(zoneFromPlaceText('Nassau Cruise Port (Prince George Wharf)')).toBe('nassau')
    expect(zoneFromPlaceText('our Airbnb in Sandyport')).toBe('nassau')
    expect(zoneFromPlaceText('Cable Beach')).toBe('nassau')
    expect(zoneFromPlaceText('a villa near Love Beach')).toBe('nassau')
    expect(zoneFromPlaceText('a condo on Eastern Road')).toBe('nassau')
    expect(zoneFromPlaceText('on the ship at Prince George Wharf')).toBe('nassau')
    expect(zoneFromPlaceText('somewhere on Paradise Island')).toBe('nassau')
    // As people spell them.
    expect(zoneFromPlaceText('BahaMar')).toBe('nassau')
    expect(zoneFromPlaceText('Baha Mar')).toBe('nassau')
    expect(zoneFromPlaceText('Montague')).toBe('nassau')
    // With accents, as some keyboards write them.
    expect(zoneFromPlaceText('Nassáu')).toBe('nassau')
  })

  test('a place we know beats the words in its name, even when it is in no region', () => {
    // The made-up ferry dock stands on Harbour Island, in no region, though its name carries Nassau: checkout prices
    // it from no region, so an assistant describing it must not be quoted the Nassau tours.
    expect(zoneOfPickup('Nassau Ferry Dock, Harbour Island')).toBeNull()
    expect(zoneFromPlaceText('Nassau Ferry Dock, Harbour Island')).toBe(zoneOfPickup('Nassau Ferry Dock, Harbour Island'))
    // And every place we know is quoted the region checkout prices it from.
    for (const name of [...PICKUP_PLACES.map((p) => p.name), ...DESTINATIONS.map((d) => d.name)]) expect(zoneFromPlaceText(name), name).toBe(zoneOfPickup(name))
  })

  test('a place outside the region gets none; two districts of the one region are that region', () => {
    // The rest of the country is other islands.
    for (const place of ['a villa in Exuma', 'Freeport', 'near Marsh Harbour', 'Harbour Island', 'a condo in Bimini', 'between Exuma and Eleuthera', 'Andros', 'Grand Bahama', 'Miami']) {
      expect(zoneFromPlaceText(place), place).toBeNull()
    }
    expect(zoneFromPlaceText('between Cable Beach and Lyford Cay')).toBe('nassau')
    expect(zoneFromPlaceText('')).toBeNull()
    expect(zoneFromPlaceText(null)).toBeNull()
  })
})
