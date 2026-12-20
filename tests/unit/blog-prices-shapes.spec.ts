import { describe, test, expect, vi } from 'vitest'

/**
 * The blog's price helpers (lib/blog-prices) for the card shapes the posts do not quote today. On this site every tour
 * is picked up in one region and is one price for the group (tests/unit/blog-tour-prices.spec.ts checks those against
 * the real posts). The prices desk accepts the other shapes too (lib/tour-rates): a price per person, a per-guest
 * add-on, and, once lib/tour-zones has a second pickup region, a tour sold from several regions at a price for each. A
 * card saved there reaches the posts with the next deploy, and the unit, the "from" and the area clause must then still
 * read true.
 *
 * Test cards, ids 901 and up, are appended to the real catalogue, and a test region, "second_region", is added to the
 * real one, so the cards sold from two regions have a second to be sold from.
 */

const TEST_CARDS = vi.hoisted(() => {
  const card = (id: number, title: string, pricing: Record<string, unknown>) => ({
    id, title, pricing, duration: '4 hrs',
    destination: 'Nassau', parish: 'New Providence', rating: 0, reviews: 0, category: 'Adventure', creator: 'mapltours', followers: '',
    gradient: 'linear-gradient(170deg, #03272F 0%, #00778B 52%, #3CC4D6 100%)', emoji: '🧪', image: '', video: '',
    description: 'A test card.', tags: [], kind: 'single', comments: [],
  })
  return [
    // One price for a party of up to four, $50 for each guest past four (kind 'group').
    card(901, 'Group Day (test)', { mode: 'group', baseRate: 200, tierMax: 4, extraPerPerson: 50 }),
    // A party price by region: up to five people from Nassau or the test region (kind 'area').
    card(902, 'Group Day by Region (test)', { mode: 'group', baseRate: 180, tierMax: 5, extraPerPerson: 40, zoneRates: { nassau: 220, second_region: 180 } }),
    // One guest's price, and every guest adds to it (a group card with a per-guest add-on).
    card(903, 'Add-on Day (test)', { mode: 'group', baseRate: 150, tierMax: 4, extraPerPerson: 40, perPersonAddon: 25 }),
    // Per person from two regions (kind 'area_person'): a "from", because the region sets the price.
    card(904, 'Two Regions (test)', { mode: 'per_person', baseRate: 80, tierMax: 12, extraPerPerson: 80, zoneRates: { nassau: 95, second_region: 80 } }),
    // Per person from one region: one price, so no "from".
    card(905, 'Per Person (test)', { mode: 'per_person', baseRate: 70, tierMax: 12, extraPerPerson: 70, zoneRates: { nassau: 70 } }),
  ]
})
vi.mock('@/lib/catalogue', async (orig) => ({
  CATALOG: [...(await orig<typeof import('@/lib/catalogue')>()).CATALOG, ...TEST_CARDS],
}))
vi.mock('@/lib/tour-zones', async (orig) => {
  const real = await orig<typeof import('@/lib/tour-zones')>()
  return { ...real, TOUR_ZONES: [...real.TOUR_ZONES, 'second_region'] }
})

import { experiences, tourPrice, zonesSold } from '@/lib/experiences'
import { areaClause, blogFrom, blogInArea, blogIsGroupPrice, blogNotPerHead, blogPrice, blogShare, blogUnit } from '@/lib/blog-prices'
import type { TourZone } from '@/lib/tour-zones'

const byId = (id: number) => experiences.find((e) => e.id === id)!
/** The test region, typed as a zone (the real type knows Nassau only). */
const SECOND = 'second_region' as string as TourZone

describe('the helpers, for the shapes the prices desk allows', () => {
  test('the test region is there, and the real tours are still sold from Nassau alone', () => {
    expect(zonesSold(byId(904).pricing)).toEqual(['nassau', SECOND])
    for (const id of [201, 202, 203]) expect(zonesSold(byId(id).pricing), `tour ${id}`).toEqual(['nassau'])
  })

  test('a price for the party: the card\'s own number in words, and only there "rather than per head"', () => {
    expect(blogUnit(901)).toBe('for up to four people')
    expect(blogFrom(901)).toBe(`$${tourPrice(byId(901).pricing, 1)} for up to four people`)
    expect(blogIsGroupPrice(901)).toBe(true)
    expect(blogNotPerHead(901)).toBe(' rather than per head')
    // Its share is the party's price over the party, rounded up: never less than the share.
    const total = tourPrice(byId(901).pricing, 3)
    expect(blogPrice(901, 3)).toBe(`$${total}`)
    expect(Number(blogShare(901, 3).slice(1)) * 3).toBeGreaterThanOrEqual(total)
  })

  test('a party price by region: a "from", with the card\'s cover in words', () => {
    expect(blogFrom(902)).toBe(`from $${tourPrice(byId(902).pricing, 1)} for up to five people`)
    expect(tourPrice(byId(902).pricing, 1)).toBe(Math.min(tourPrice(byId(902).pricing, 1, 'nassau'), tourPrice(byId(902).pricing, 1, SECOND)))
    expect(blogIsGroupPrice(902)).toBe(true)
  })

  test('every guest adds to it: the headline is one guest\'s price, not a party\'s', () => {
    expect(blogUnit(903)).toBe('for one person')
    expect(blogIsGroupPrice(903)).toBe(false)
    expect(blogNotPerHead(903)).toBe('')
  })

  test('per person from several regions: a "from"; from one region: no "from"', () => {
    expect(blogFrom(904)).toBe(`from $${tourPrice(byId(904).pricing, 1)} per person`)
    expect(blogFrom(905)).toBe(`$${tourPrice(byId(905).pricing, 1)} per person`)
    expect(blogIsGroupPrice(905)).toBe(false)
  })

  test('a clause about one pickup area prints its other wording once the area is not sold, and never throws', () => {
    // A real tour, sold from Nassau only, asked for the other region: its other wording, never Nassau's price beside
    // that region's name.
    expect(blogInArea(201, 1, SECOND, (price) => `${price} picked up in the other region`, 'the other wording')).toBe('the other wording')
    // The prices desk can leave an area out of a card. With a card sold from two regions, the clause then prints its
    // other wording: never the cheapest area's price beside this area's name, which is what tourPrice alone gives ...
    const twoRegions = byId(904).pricing
    const withoutNassau = { ...twoRegions, zoneRates: { [SECOND]: 80 } }
    expect(zonesSold(twoRegions)).toHaveLength(2)
    expect(tourPrice(withoutNassau, 1, 'nassau')).toBe(tourPrice(withoutNassau, 1)) // the trap: the cheapest area's price
    expect(areaClause(twoRegions, 1, 'nassau', (price) => `${price} picked up in Nassau`, 'the other wording')).toBe(`$${tourPrice(twoRegions, 1, 'nassau')} picked up in Nassau`)
    expect(areaClause(withoutNassau, 1, 'nassau', (price) => `${price} picked up in Nassau`, 'the other wording')).toBe('the other wording')
    // ... and never an error. An error while the posts load fails the build, the build is what publishes a save
    // at the prices desk, and a price change saved with the dropped area would then never go live.
    expect(() => areaClause(withoutNassau, 4, 'nassau', () => 'unused', 'the other wording')).not.toThrow()
  })
})
