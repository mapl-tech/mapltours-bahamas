import { describe, test, expect } from 'vitest'
import { isAreaPickup, pickupPlaceName } from '../../lib/area-pickups'
import { zoneFromPlaceText } from '../../lib/tour-zone-of'
import { DESTINATIONS } from '../../lib/airport-transfers'
import { PICKUP_PLACES } from '../../components/checkout/one-page/pickup-places'

/**
 * lib/area-pickups pickupPlaceName: the place a traveller's or an assistant's words name, spelled as the pickup lists
 * spell it. On a sister site a hotel typed a word short matched no name exactly, so an assistant was told the pickup
 * "names no area we know" and checkout asked the guest which area a resort on our own card is in. The pickup is where
 * the driver goes, so a name is resolved only when the words point at one place; anything less certain stays as typed.
 */
describe('pickupPlaceName', () => {
  test('a hotel on the card by the words people use is that hotel, spelled as the list spells it', () => {
    for (const [typed, name] of [
      ['Grand Hyatt', 'Grand Hyatt Baha Mar'],
      ['grand hyatt baha mar', 'Grand Hyatt Baha Mar'],
      ['Hyatt', 'Grand Hyatt Baha Mar'],
      ['Breezes', 'Breezes Resort & Spa Bahamas'],
      ['Breezes Cable Beach', 'Breezes Resort & Spa Bahamas'],
      ['Riu', 'Riu Palace Paradise Island'],
      ['Warwick', 'Warwick Paradise Island'],
      ['British Colonial', 'British Colonial Nassau'],
      ['Sandals', 'Sandals Bahamas Nassau'],
      ['the Cove', 'The Cove at Atlantis'],
      ['Comfort Suites', 'Comfort Suites Paradise Island'],
      ['The Ocean Club', 'The Ocean Club, A Four Seasons Resort'],
      ['Margaritaville', 'Margaritaville Beach Resort Nassau'],
      ['Courtyard Marriott Nassau', 'Courtyard by Marriott Nassau Downtown/Junkanoo Beach'],
    ]) {
      expect(pickupPlaceName(typed), typed).toBe(name)
      // And so the checkout shows it as chosen, and the tools price it from its own area.
      expect(isAreaPickup(pickupPlaceName(typed)), typed).toBe(true)
      expect(zoneFromPlaceText(pickupPlaceName(typed)), typed).toBe('nassau')
    }
  })

  test('the airport and the cruise port by their everyday names', () => {
    const airport = PICKUP_PLACES.find((p) => p.kind === 'airport')!.name
    const port = PICKUP_PLACES.find((p) => p.kind === 'cruise')!.name
    for (const typed of ['Lynden Pindling', 'Nassau airport', 'NAS airport', 'the airport', 'airport', 'LPIA', 'LPIA airport']) expect(pickupPlaceName(typed), typed).toBe(airport)
    // One port in Nassau, so "the port" is it, and never the airport that holds the same letters.
    for (const typed of ['cruise port', 'Nassau cruise port', 'Prince George Wharf', 'port', 'the port']) expect(pickupPlaceName(typed), typed).toBe(port)
    // What a cruise guest types as their "hotel" when the list offers no port: the ship, its terminal, its dock.
    for (const typed of ['cruise terminal', 'the cruise ship terminal', 'our cruise ship', 'Carnival cruise ship', 'cruise dock', 'our ship', 'the ship']) expect(pickupPlaceName(typed), typed).toBe(port)
  })

  test('a terminal or a dock that is not the cruise port stays as typed', () => {
    for (const typed of ['ferry terminal', 'Paradise Island ferry terminal', 'Potter\'s Cay dock', 'a ship in Freeport', 'Shipwreck villa']) expect(pickupPlaceName(typed), typed).toBe(typed)
  })

  test('words that are not one place stay as typed', () => {
    for (const typed of [
      // An area, never a place that carries its name: "Nassau" is not the Nassau Cruise Port, nor "Lyford Cay" the club.
      'Nassau', 'Downtown Nassau', 'Cable Beach', 'Paradise Island', 'Lyford Cay', 'South Ocean', 'New Providence', 'Baha Mar',
      // A place no list knows, "villa" inside "Village" among them.
      'a villa in Cable Beach', 'Seaview villa in Lyford Cay', 'Villa Mariposa', 'Ocean Club Estates',
      // Five hotels; a name a hotel had, or has beside it.
      'Atlantis', 'Hilton', 'The Pointe',
      // Another island.
      'Sandals Emerald Bay, Exuma', 'a villa in Freeport', 'Breezes, Freeport',
    ]) expect(pickupPlaceName(typed), typed).toBe(typed)
    expect(pickupPlaceName('')).toBe('')
    expect(pickupPlaceName(undefined)).toBe('')
    expect(pickupPlaceName('  Villa   Mariposa ')).toBe('Villa Mariposa')
  })

  test('a name the lists already spell is kept exactly, every hotel on the card included', () => {
    for (const p of PICKUP_PLACES) expect(pickupPlaceName(p.name), p.name).toBe(p.name)
    for (const d of DESTINATIONS.filter((x) => x.hotelId)) expect(pickupPlaceName(d.name), d.name).toBe(d.name)
  })
})
