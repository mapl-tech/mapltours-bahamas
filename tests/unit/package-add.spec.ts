import { describe, test, expect, beforeEach, vi } from 'vitest'
import { useCartStore, type FoodStop } from '../../lib/cart'
import { useTripNotice } from '../../lib/trip-notice'
import { addPackageToTrip } from '../../lib/add-to-trip'
import { experiences, packageExperiences } from '../../lib/experiences'
import { useAreaAsk } from '../../lib/stay-area'
import { dayTime } from '../../lib/day-route'
import { DAY_LIMIT_MIN } from '../../lib/day-hours'

/**
 * "Add this day" on the home rail's ready-made days. The cart holds one kind
 * of day, so a package replaces the single tours in it (and any package it
 * shares an activity with). That used to happen silently, with no way back:
 * the add now says what it replaced and Undo restores the day exactly.
 *
 * This site sells no packages, so two made-up ones are appended to the
 * catalogue here: two single tours sold together as one "Full day", priced
 * per person in their one region.
 */
vi.mock('@/lib/catalogue', async (orig) => {
  const { CATALOG } = await orig<typeof import('@/lib/catalogue')>()
  const single = (id: number) => CATALOG.find((e) => e.id === id)!
  const pkg = (id: number, title: string, includes: number[], rate: number) => ({
    ...single(includes[0]),
    id,
    title,
    kind: 'package' as const,
    includes,
    duration: 'Full day',
    pricing: { mode: 'per_person' as const, baseRate: rate, tierMax: 12, extraPerPerson: rate, zoneRates: { nassau: rate } },
    description: 'A made-up ready-made day for the package tests.',
    tags: ['Combo', 'Nassau', 'Test'],
  })
  return {
    CATALOG: [
      ...CATALOG,
      // The sightseeing tour + a private driver for half a day.
      pkg(901, 'Sightseeing + Driver Day (test)', [201, 203], 105),
      // The sightseeing tour + the flamingos and the Fish Fry: shares the sightseeing tour with 901.
      pkg(902, 'Sightseeing + Flamingos Day (test)', [201, 202], 110),
    ],
  }
})

const s = () => useCartStore.getState()
const notice = () => useTripNotice.getState().notice

// A package and the single tours it bundles, from the catalogue: one whose
// tours fit one day by themselves (the day planner's own count; tours of one
// region are no drive apart, so it is their hours), preferring one that shares
// an activity with another package so that case is tested too.
const partsOf = (p: (typeof packageExperiences)[number]) => (p.includes ?? []).map((id) => experiences.find((e) => e.id === id)!)
const shares = (a: (typeof packageExperiences)[number], b: (typeof packageExperiences)[number]) => a.id !== b.id && (a.includes ?? []).some((id) => (b.includes ?? []).includes(id))
const oneDay = packageExperiences.filter((p) => partsOf(p).length >= 2 && dayTime(partsOf(p)).total <= DAY_LIMIT_MIN)
const pkg = oneDay.find((p) => packageExperiences.some((o) => shares(o, p))) ?? oneDay[0]
const [first, second] = partsOf(pkg)
// A package sharing an activity with pkg.
const overlapping = packageExperiences.find((p) => shares(p, pkg))

const lunch: FoodStop = {
  name: 'Test lunch stop', town: first.destination, parish: first.parish, knownFor: 'cracked conch and peas and rice',
  image: '/x.webp', mapsQuery: first.destination, afterId: first.id,
}

beforeEach(() => {
  s().clearCart()
  // Every tour and day here is priced by where the guest is staying, so the
  // guest has already said Nassau (with one area the first add records it by
  // itself; see the last test).
  useCartStore.setState({ stayArea: 'nassau' })
  useAreaAsk.getState().close()
  useTripNotice.getState().clear()
})

describe('adding a ready-made day', () => {
  test('the catalogue sells no packages: the two here are made up', async () => {
    const { CATALOG } = await vi.importActual<typeof import('../../lib/catalogue')>('../../lib/catalogue')
    expect(CATALOG.filter((e) => e.kind === 'package')).toEqual([])
    expect(packageExperiences.map((p) => p.id)).toEqual([901, 902])
  })

  test('to an empty itinerary: added, the day named, Undo takes it out', () => {
    expect(addPackageToTrip(pkg, { placement: 'page', checkout: true })).toBe('added')
    expect(s().items.map((i) => i.id)).toEqual([pkg.id])
    expect(notice()?.text).toMatch(/^Added for .+\. You can change the day at checkout\.$/)
    expect(notice()?.checkout).toBe(true)
    notice()!.undo!()
    expect(s().items).toEqual([])
  })

  test('in place of two single tours: says so, and Undo puts back the day with its stop', () => {
    s().addItem(first)
    s().addItem(second)
    s().updateTravelers(first.id, 3)
    useCartStore.setState({ stops: [lunch] })
    const before = { items: s().items, stops: s().stops }
    expect(before.items).toHaveLength(2)

    expect(addPackageToTrip(pkg, { placement: 'page', checkout: true })).toBe('swapped')
    expect(s().items.map((i) => i.id)).toEqual([pkg.id])
    expect(notice()?.text).toBe('Booked in place of your 2 tours.')

    notice()!.undo!()
    expect(s().items).toEqual(before.items)
    expect(s().stops).toEqual(before.stops)
    expect(s().droppedStops).toEqual([])
  })

  test('in place of one single tour: names it', () => {
    s().addItem(first)
    addPackageToTrip(pkg, { placement: 'page', checkout: true })
    expect(notice()?.text).toBe(`Booked in place of ${first.title}.`)
  })

  test('in place of a package it shares an activity with: names it', () => {
    expect(overlapping).toBeDefined()
    s().addItem(overlapping!)
    expect(addPackageToTrip(pkg, { placement: 'page', checkout: true })).toBe('swapped')
    expect(s().items.map((i) => i.id)).toEqual([pkg.id])
    expect(notice()?.text).toBe(`Booked in place of ${overlapping!.title}.`)
    notice()!.undo!()
    expect(s().items.map((i) => i.id)).toEqual([overlapping!.id])
  })

  test('Undo calls back after the day is restored, so the page can put focus on the card', () => {
    s().addItem(first)
    let itemsAtCallback: number[] | null = null
    addPackageToTrip(pkg, { placement: 'page', checkout: true, onUndo: () => { itemsAtCallback = s().items.map((i) => i.id) } })
    notice()!.undo!()
    expect(itemsAtCallback).toEqual([first.id])
  })

  test('a day already in the itinerary changes nothing and says nothing', () => {
    s().addItem(pkg)
    expect(addPackageToTrip(pkg, { placement: 'page', checkout: true })).toBe('already')
    expect(notice()).toBeNull()
    expect(s().items.map((i) => i.id)).toEqual([pkg.id])
  })

  test('with no area known, one area selling every tour, the add finishes at once and records the area', () => {
    // lib/stay-area onlyZone: the question would have one answer. With several areas it asks first
    // (tests/unit/stay-area.spec.ts, with the made-up regions).
    useCartStore.setState({ stayArea: null })
    expect(addPackageToTrip(pkg, { placement: 'page', checkout: true })).toBe('added')
    expect(useAreaAsk.getState().ask).toBeNull()
    expect(s().stayArea).toBe('nassau')
    expect(s().items.map((i) => i.id)).toEqual([pkg.id])
  })
})
