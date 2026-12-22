import { describe, test, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { priceTourCart, PricingError } from '../../lib/checkout-pricing'
import { everyTourStartsAt, pickupRefusal } from '../../lib/area-pickups'
import { experiences } from '../../lib/experiences'
import { PICKUP_PLACES } from '../../components/checkout/one-page/pickup-places'

/**
 * Where a tour may start, one rule wherever a tour is booked (lib/area-pickups). Three tours start at a hotel or villa,
 * Nassau airport or the Nassau Cruise Port; the ride to the dolphins at a hotel or villa only, because Dolphin
 * Encounters asks cruise guests to book through their ship. The agent tools refused it at the port and the airport
 * while the checkout page offered both, and its server and the /book link took them (audit, Dec 20 2026).
 */

const DATE = '2027-06-15'
const AIRPORT = PICKUP_PLACES.find((p) => p.kind === 'airport')!.name
const PORT = PICKUP_PLACES.find((p) => p.kind === 'cruise')!.name
const tour = (id: number) => experiences.find((e) => e.id === id)!
const line = (...ids: number[]) => ids.map((id) => ({ id, travelers: 2, date: DATE }))
const refusal = (ids: number[], pickup: string): PricingError | null => {
  try { priceTourCart(line(...ids), {}, { zone: 'nassau', pickup }); return null } catch (e) { return e as PricingError }
}

describe('the server refuses a tour at a place it does not start from (lib/checkout-pricing)', () => {
  test('the ride to the dolphins at the port or the airport, however it is spelled, alone or beside a tour that starts there', () => {
    for (const pickup of [PORT, 'cruise port', 'Prince George Wharf', 'our cruise ship', 'the cruise ship terminal', AIRPORT, 'NAS', 'Nassau airport', 'LPIA']) {
      for (const ids of [[204], [201, 204], [204, 203]]) {
        const e = refusal(ids, pickup)
        expect(e, `${ids} from ${pickup}`).toBeInstanceOf(PricingError)
        expect(e!.code).toBe('pickup_place')
        // The words the page shows on its field and the agent tools say: the same function makes them.
        expect(e!.detail).toBe(pickupRefusal([tour(204)], pickup))
        expect(e!.detail).toMatch(/^Ride to the Dolphins and Back starts at a hotel or villa only, not at /)
      }
    }
    expect(refusal([204], PORT)!.detail).toContain('Dolphin Encounters asks cruise guests to book through their ship')
  })

  test('every tour from a hotel, a villa, or a place no list knows; the other three from the port and the airport', () => {
    for (const pickup of ['Grand Hyatt Baha Mar', 'The Coral at Atlantis', 'Villa Mariposa', 'a villa in Cable Beach', '']) {
      expect(refusal([201, 202, 203, 204], pickup), pickup).toBeNull()
    }
    for (const pickup of [PORT, AIRPORT, 'cruise terminal']) expect(refusal([201, 202, 203], pickup), pickup).toBeNull()
    // A cart priced with no pickup at all (the page's own preview) is never refused for one.
    expect(() => priceTourCart(line(204), {}, { zone: 'nassau' })).not.toThrow()
  })
})

describe('the checkout page offers the airport and the port only when every tour in the cart starts there', () => {
  test('the helper the page asks', () => {
    expect([everyTourStartsAt([tour(201)], 'airport'), everyTourStartsAt([tour(201)], 'cruise')]).toEqual([true, true])
    expect([everyTourStartsAt([tour(204)], 'airport'), everyTourStartsAt([tour(204)], 'cruise')]).toEqual([false, false])
    expect([everyTourStartsAt([tour(201), tour(204)], 'airport'), everyTourStartsAt([tour(201), tour(204)], 'cruise')]).toEqual([false, false])
  })

  const page = readFileSync('components/checkout/one-page/OnePageCheckout.tsx', 'utf8')

  test('the live rules, Pay and the bar at the foot all run the same rule, and nothing is saved quietly before it passes', () => {
    const calls = page.match(/tourRules\(\{[^)]*\}, zoneRule(, spotRule)?\)/g) ?? []
    expect(calls).toHaveLength(3)
    for (const c of calls) expect(c).toMatch(/, zoneRule, spotRule\)$/)
    expect(page).toMatch(/const detailsComplete = [^\n]*!spotRefusal/)
    expect(page).toMatch(/const spotRefusal = useMemo\(\(\) => pickupRefusal\(cartTours, pickup\)/)
  })

  test('the list leaves the airport and the port out unless they are offered, and its prompt says what is left', () => {
    expect(page).toMatch(/p\.kind === 'airport' && offered\(p\.name\)/)
    expect(page).toMatch(/p\.kind === 'cruise' && offered\(p\.name\)/)
    expect(page).toMatch(/areaList\.filter\(offered\)/)
    expect(page).toContain("t(airportOpen && portOpen ? 'Choose hotel, airport or port' : airportOpen || portOpen ? 'Choose where we pick you up' : 'Choose your hotel or villa')")
    // A name typed in "Other hotel or villa" is checked when the guest leaves the box.
    expect(page).toMatch(/onBlur=\{\(\) => leave\('pickupName', otherName\)\}/)
  })
})
