import { beforeEach, describe, expect, test, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { useCartStore } from '../../lib/cart'
import { useTripNotice } from '../../lib/trip-notice'
import { useAreaAsk } from '../../lib/stay-area'
import { addTourToTrip } from '../../lib/add-to-trip'
import { singleExperiences, tourPrice, isZonePriced } from '../../lib/experiences'
import { isTourPaused } from '../../lib/tour-pause'
import { PARTY_MAX, usePartyStore } from '../../lib/party'

/**
 * The header's "Who" counts (lib/party). Kept to itself, a guest chose three and the first tour they added was for
 * one, so a party that missed it at checkout paid for, and was dispatched as, one.
 *
 * Every tour of ours is priced for the party. One priced per person, where every guest moves the price, is made up here
 * and added to the catalogue, so that shape stays held.
 */
vi.mock('@/lib/catalogue', async (orig) => {
  const { CATALOG } = await orig<typeof import('@/lib/catalogue')>()
  return { CATALOG: [...CATALOG, { ...CATALOG[0], id: 951, title: 'Snorkel Morning (test)', pricing: { mode: 'per_person', baseRate: 90, tierMax: 12, extraPerPerson: 90, zoneRates: { nassau: 90 } } }] }
})

const s = () => useCartStore.getState()
const onSale = singleExperiences.filter((e) => !isTourPaused(e.id) && isZonePriced(e.pricing))
const perPerson = onSale.find((e) => e.pricing.mode !== 'group')!
const group = onSale.find((e) => e.pricing.mode === 'group')!
const fits = { allowed: true } as const

beforeEach(() => {
  s().clearCart()
  useCartStore.setState({ stayArea: null, pickup: '', pickupZone: null })
  useAreaAsk.getState().close()
  useTripNotice.getState().clear()
  usePartyStore.getState().setSize(0)
})

describe('the party the guest named reaches the trip', () => {
  test('not said: the first tour is for one, as before, and the notice reads as before', () => {
    expect(usePartyStore.getState().size).toBeNull()
    expect(addTourToTrip(perPerson, fits, { placement: 'page', checkout: true })).toBe('added')
    expect(s().items[0].travelers).toBe(1)
    expect(useTripNotice.getState().notice?.text).toMatch(/^Added for [A-Z][a-z]{2}, .+\. You can change the day at checkout\.$/)
  })

  test('three: the first tour is for three, priced for three, and the notice says so', () => {
    usePartyStore.getState().setSize(3)
    addTourToTrip(perPerson, fits, { placement: 'reel', checkout: false })
    expect(s().items[0].travelers).toBe(3)
    expect(s().subtotal()).toBe(tourPrice(perPerson.pricing, 3, 'nassau'))
    expect(s().subtotal()).toBeGreaterThan(tourPrice(perPerson.pricing, 1, 'nassau'))
    expect(useTripNotice.getState().notice?.text).toMatch(/^Added for 3 guests on .+\. You can change both at checkout\.$/)
  })

  test('a tour priced for up to five, with six travelling: the sixth guest is in the price', () => {
    expect(group.title).toBe('Nassau Sightseeing Tour')
    expect(group.pricing.tierMax).toBe(5)
    usePartyStore.getState().setSize(6)
    addTourToTrip(group, fits, { placement: 'page', checkout: true })
    expect(s().items[0].travelers).toBe(6)
    expect(s().subtotal()).toBe(tourPrice(group.pricing, 6, 'nassau'))
    expect(s().subtotal()).toBeGreaterThan(tourPrice(group.pricing, 5, 'nassau'))
  })

  test('the same tour for three is the price of one, and still booked for three', () => {
    usePartyStore.getState().setSize(3)
    addTourToTrip(group, fits, { placement: 'page', checkout: true })
    expect(s().items[0].travelers).toBe(3)
    expect(s().subtotal()).toBe(group.price)
  })

  test('a trip that already has a tour keeps its own party, whatever the header says', () => {
    s().addItem(perPerson)
    s().updateTravelers(perPerson.id, 4)
    usePartyStore.getState().setSize(2)
    const other = onSale.find((e) => e.id !== perPerson.id)!
    s().addItem(other, usePartyStore.getState().size)
    expect(s().items.every((i) => i.travelers === 4)).toBe(true)
  })

  test('only a number of people is kept: none, a fraction, nonsense and a crowd', () => {
    const { setSize } = usePartyStore.getState()
    const size = () => usePartyStore.getState().size
    for (const [given, kept] of [[0, null], [-2, null], [Number.NaN, null], [Number.POSITIVE_INFINITY, null], [1, 1], [2.9, 2], [PARTY_MAX, PARTY_MAX], [40, PARTY_MAX]] as const) {
      setSize(given)
      expect(size(), String(given)).toBe(kept)
    }
    // The trip holds the same floor and ceiling by itself, whatever it is handed.
    for (const [given, travelers] of [[null, 1], [undefined, 1], [0, 1], [99, 12], [3.7, 3]] as const) {
      s().clearCart()
      s().addItem(perPerson, given)
      expect(s().items[0].travelers, String(given)).toBe(travelers)
    }
  })
})

describe('the header and the rides page share it', () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')
  test('the header shows the trip\'s own party, changes it there, and is a button a keyboard can open', () => {
    const nav = read('components/TopNav.tsx')
    expect(nav).toContain('const guests = items[0]?.travelers ?? party ?? 0')
    expect(nav).toContain('for (const i of items) updateTravelers(i.id, next)')
    expect(nav).toMatch(/ref=\{guestsBtnRef\}\s+type="button"/)
    expect(nav).toContain('aria-expanded={showGuests}')
    expect(nav).toContain("aria-label={t('Fewer guests')}")
    expect(nav).toContain("aria-label={t('More guests')}")
  })
  test('the rides page starts from it, stops at the seats a ride has, and a hotel picked from the list never resets it', () => {
    const view = read('components/transfers/TransfersView.tsx')
    expect(view).toContain('if (party) setPassengers(Math.min(MAX_TRANSFER_PASSENGERS, party))')
    expect(view).not.toContain('setPassengers(1)')
  })
  test('it is read back after mount, like the other stores, and lasts this visit only', () => {
    expect(read('components/LayoutShell.tsx')).toContain('usePartyStore]')
    expect(read('lib/party.ts')).toContain('createJSONStorage(() => sessionStorage)')
  })
})
