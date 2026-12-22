import { describe, test, expect, vi, beforeEach } from 'vitest'
import { render } from '@react-email/render'
import {
  arrivalMs,
  departureMs,
  freeDays,
  firstFreeDay,
  stayHotel,
  stayArea,
  stayTown,
  partySize,
  youngestChildAge,
  accessibilityNeed,
  hasBaby,
  hasChild,
  minAgeOf,
  priceJumps,
  rateCardUnsettled,
  doorToDoorHours,
  upsellSendDueMs,
  upsellBlockedReason,
  curateForStay,
  curateEatForStay,
  ridesToTheShip,
  planUpsell,
  upsellRunOverBudget,
  UPSELL_TARGET_LEAD_DAYS,
  UPSELL_MIN_LEAD_DAYS,
  UPSELL_SETTLE_DAYS,
  UPSELL_MAX_DAY_HOURS,
  UPSELL_MAX_DRIVE_MIN,
  UPSELL_PICKS,
  UPSELL_STAMP_KEY,
  UPSELL_STAMP_FILTER,
  type UpsellBooking,
} from '../../lib/tour-upsell'
import { experiences, tourPrice, zonesSold, ZONE_TOWN, type Experience, type TourPricing, slugify } from '../../lib/experiences'
import { parseDurationHours } from '../../lib/day-hours'
import { BRAND, CONTACT_EMAIL, SITE_ORIGIN } from '../../lib/region'
import type { Eat } from '../../lib/eats'
import type { TourZone } from '../../lib/tour-zones'

const sent = vi.hoisted(() => ({ calls: [] as Array<Record<string, unknown>>, ok: true }))
vi.mock('@/lib/email/send', () => ({
  sendEmail: vi.fn(async (input: Record<string, unknown>) => {
    sent.calls.push(input)
    return sent.ok ? { ok: true, id: 'email-1' } : { ok: false, error: 'refused' }
  }),
}))

const DAY = 86_400_000

/**
 * A made-up guest (the repo is public; no real booking is copied here): a
 * round trip to a Paradise Island hotel on the ride card, landing Feb 10 2027
 * and flying home on the 17th, two people, booked well ahead. The hotel's "&"
 * rides along into the email's links.
 */
function booking(over: Partial<UpsellBooking> = {}, item: Record<string, unknown> = {}): UpsellBooking {
  return {
    id: 'b1b2c3d4-0000-4000-8000-000000000001',
    status: 'paid',
    email: 'taylor.guest@example.com',
    first_name: 'Taylor',
    booking_type: 'transfer',
    created_at: '2026-12-01T15:00:00.000Z',
    special_requests: null,
    booking_items: [
      {
        item_type: 'transfer',
        hotel: 'Sunrise Beach Club & Villas',
        passengers: 2,
        arrival_at: '2027-02-10T12:20:00Z',
        departure_at: '2027-02-17T08:00:00Z',
        ...item,
      },
    ],
    ...over,
  }
}

/** A ride-card hotel in each tour region: there is one, Nassau & Paradise Island (lib/tour-zones). */
const HOTELS: Record<TourZone, string> = {
  nassau: 'Grand Hyatt Baha Mar',
}

/**
 * A ride-card hotel the drive table can place: its name carries the region's
 * town, so it stands on Nassau's point (lib/transportation LOCATIONS). Most
 * hotels' names carry no town, and have no point: the Grand Hyatt is one.
 */
const PLACED = 'British Colonial Nassau'
/** The cruise port as the fare card and a stored ride name it. */
const PORT = 'Nassau Cruise Port (Prince George Wharf)'

const ARRIVAL = arrivalMs(booking()) as number
const DUE = (upsellSendDueMs(booking()) as number) + 1
const tour = (title: string) => experiences.find((e) => e.title === title)!

describe('reading the trip off the booking', () => {
  test('arrival and departure are local wall-clock, not raw UTC', () => {
    // Five hours behind UTC in February.
    expect(ARRIVAL).toBe(Date.parse('2027-02-10T17:20:00Z'))
    expect(departureMs(booking())).toBe(Date.parse('2027-02-17T13:00:00Z'))
    // Four from mid March: a stay across the change reads each leg by its own day.
    const across = booking({}, { arrival_at: '2027-03-12T12:20:00Z', departure_at: '2027-03-18T08:00:00Z' })
    expect([arrivalMs(across), departureMs(across)]).toEqual([Date.parse('2027-03-12T17:20:00Z'), Date.parse('2027-03-18T12:00:00Z')])
    expect(freeDays(across)).toBe(5)
  })

  test('free days exclude both travel days; a one way has none to count', () => {
    // Land the 10th, picked up the 17th: the 11th to the 16th, six days.
    expect(freeDays(booking())).toBe(6)
    expect(freeDays(booking({}, { departure_at: null }))).toBeNull()
  })

  test('free days are calendar days in Nassau, whatever the hour of either ride', () => {
    // A morning ride home after an afternoon landing loses no day.
    expect(freeDays(booking({}, { arrival_at: '2026-11-25T13:20:00Z', departure_at: '2026-11-28T10:33:00Z' }))).toBe(2)
    // An afternoon ride home: the same two days.
    expect(freeDays(booking({}, { arrival_at: '2026-11-25T13:20:00Z', departure_at: '2026-11-28T16:22:00Z' }))).toBe(2)
    // Landing late at night still uses up that day.
    expect(freeDays(booking({}, { arrival_at: '2026-11-25T23:40:00Z', departure_at: '2026-11-28T10:00:00Z' }))).toBe(2)
    // Land one day, leave the next: nothing in between.
    expect(freeDays(booking({}, { arrival_at: '2027-02-10T12:20:00Z', departure_at: '2027-02-11T09:00:00Z' }))).toBe(0)
    // Across a month and a year end.
    expect(freeDays(booking({}, { arrival_at: '2026-12-30T14:00:00Z', departure_at: '2027-01-03T08:00:00Z' }))).toBe(3)
  })

  test('the suggested tour day is the first full day after landing, never the flight home', () => {
    expect(firstFreeDay(booking())).toBe('2027-02-11')
    // Land the 10th, fly the 11th: no full day, so the landing day.
    expect(firstFreeDay(booking({}, { departure_at: '2027-02-11T09:00:00Z' }))).toBe('2027-02-10')
    // One way: the next day.
    expect(firstFreeDay(booking({}, { departure_at: null }))).toBe('2027-02-11')
    // Month and year boundaries are calendar arithmetic.
    expect(firstFreeDay(booking({}, { arrival_at: '2026-12-31T22:00:00Z', departure_at: '2027-01-08T09:00:00Z' }))).toBe('2027-01-01')
  })

  test('hotel, party and area come off the leg', () => {
    expect(stayHotel(booking())).toBe('Sunrise Beach Club & Villas')
    expect(partySize(booking())).toBe(2)
    expect(partySize(booking({}, { passengers: null, travelers: null }))).toBe(1)
    // The stay area is the hotel's tour region, named by its town: one region, Nassau, over the bridge to Paradise
    // Island and out to Cable Beach.
    for (const h of ['Sunrise Beach Club & Villas', 'The Coral at Atlantis', 'Breezes Resort & Spa Bahamas', 'British Colonial Nassau']) expect(stayArea(h), h).toBe('Nassau')
    for (const [zone, hotel] of Object.entries(HOTELS) as [TourZone, string][]) expect(stayArea(hotel), hotel).toBe(ZONE_TOWN[zone])
    // A villa typed with its area's name.
    expect(stayArea('Villa Serena Cable Beach')).toBe('Nassau')
    // The other islands are in no tour region.
    for (const h of ['Sandals Emerald Bay, Great Exuma', 'Villa Serena Harbour Island', 'Grand Lucayan, Freeport']) expect(stayArea(h), h).toBeNull()
    expect(stayTown('Coral Sands Hotel (Harbour Island)')).toBe('Harbour Island')
    expect(stayTown('Peace and Plenty, George Town')).toBe('George Town')
    expect(stayTown('Villa Serena Cable Beach')).toBe('Nassau')
    // No region, and no town in brackets or after a comma: the name as written.
    expect(stayTown('Villa Serena Harbour Island')).toBe('Villa Serena Harbour Island')
  })
})

describe('who is travelling', () => {
  test('the youngest child named in the note, read conservatively', () => {
    expect(youngestChildAge('Please bring a child seat for our three year old')).toBe(3)
    expect(youngestChildAge('Kids are 7 and 10 years old, and a 4-year-old')).toBe(4)
    expect(youngestChildAge('we have a 2yo')).toBe(2)
    expect(youngestChildAge('baby on board')).toBe(0)
    expect(youngestChildAge('our 8 month old')).toBe(0)
    expect(youngestChildAge('toddler with us')).toBe(2)
    expect(youngestChildAge('need a booster')).toBe(5)
    expect(youngestChildAge('travelling with our son')).toBe(5)
    for (const none of [null, '', 'Late flight, please wait', 'Two carry-ons each', 'Celebrating our 25 years anniversary']) {
      expect(youngestChildAge(none), String(none)).toBeNull()
    }
  })

  // The owner's rule: "do not send emails to anyone with accessibility issues or babies".
  test('accessibility and care needs are recognised, generously', () => {
    for (const n of ['Folding wheelchair and two suitcases', 'my mom uses a walker', 'Dad walks with a cane', 'I am pregnant', 'limited mobility',
      'one of us is blind', 'hard of hearing', 'travelling with a service dog', 'our son is autistic', 'special needs adult', 'is the van wheelchair accessible?',
      'she had a knee replacement', 'needs oxygen', 'disabled parking permit holder']) {
      expect(accessibilityNeed(n), n).toBe(true)
    }
    for (const n of [null, '', 'Please bring a child seat for our three year old', 'Flight may be late', 'Can you wait outside?', 'Two carry-ons each']) {
      expect(accessibilityNeed(n), String(n)).toBe(false)
    }
  })

  test('a baby in the party is recognised; a toddler is not a baby', () => {
    for (const n of ['baby on board', 'travelling with our infant', 'newborn', 'our 8 month old', 'a 1 year old', 'one-year-old twins', 'we need a crib',
      'bringing a pram', 'need an infant seat', 'please have a car seat', 'child seat please', 'we will have a stroller']) {
      expect(hasBaby(n), n).toBe(true)
    }
    for (const n of [null, '', 'Please bring a child seat for our three year old', 'car seat for our 4-year-old', 'kids are 7 and 10 years old',
      'stroller for our 2yo', 'toddler with us', 'Late flight']) {
      expect(hasBaby(n), String(n)).toBe(false)
    }
  })

  // The owner's rule: "Make sure to not send email to anyone with accessability or kids".
  test('a child of any age is recognised, generously; adults and ordinary notes are not', () => {
    for (const n of ['Please bring a child seat for our three year old', 'car seat for our 4-year-old', 'kids are 7 and 10 years old', 'stroller for our 2yo',
      'toddler with us', 'travelling with our son', 'my daughter and I', 'two teens', 'our teenager', 'with my 15 year old', 'a 12yo', 'grandkids coming',
      'my nephew', 'two nieces', 'the little ones', 'need a booster', 'stepdaughter joining', 'Kids: 2', 'baby on board', 'our 8 month old', 'children are excited']) {
      expect(hasChild(n), n).toBe(true)
    }
    for (const n of [null, '', 'Late flight, please wait', 'Two carry-ons each', 'Celebrating our 25 years anniversary', 'my husband is 60 years old',
      'Honeymoon!', 'Please call when you arrive', 'Season pass holder', 'personal note: we love The Bahamas', 'Golf clubs x2']) {
      expect(hasChild(n), String(n)).toBe(false)
    }
  })

  test('every age line a tour has reads, and the tours without one are named', () => {
    // No tour states an age yet, so a party with a child is offered none of them (a tour
    // with no age line counts as too young for one), and is not written to at all.
    const unread = experiences.filter((e) => e.kind === 'single' && minAgeOf(e.ages) === null).map((e) => e.id)
    expect(unread).toEqual([201, 202, 203, 204])
    for (const e of experiences.filter((x) => x.ages)) expect(minAgeOf(e.ages), e.title).not.toBeNull()
    expect(minAgeOf('All ages, jumping 16+')).toBe(0)
    expect(minAgeOf('16+ to drive, 8+ to ride')).toBe(8)
    expect(minAgeOf('6 and up')).toBe(6)
    expect(minAgeOf(undefined)).toBeNull()
  })
})

describe('prices the rate card has not settled are never offered', () => {
  // A card misread as a group's: "$150 for 1 to 3, then $140 each". A literal, so
  // the rule stays tested: no card here reads that way.
  const READ_AS_GROUP: TourPricing = { mode: 'group', baseRate: 150, tierMax: 3, extraPerPerson: 140 }

  test('the 3-to-4 step that triples a tour is caught, real tiers are not', () => {
    expect(priceJumps(READ_AS_GROUP, 3)).toBe(false)
    expect(priceJumps(READ_AS_GROUP, 4)).toBe(true)
    expect(priceJumps(READ_AS_GROUP, 6)).toBe(true)
    // Every card here is priced for the group up to five or seven, and then a
    // little more a guest: a head never pays more as the party grows, so never
    // a jump, past the limit included.
    expect(experiences.filter((e) => e.pricing.mode === 'group').map((e) => e.id)).toEqual([201, 202, 203, 204])
    for (const e of experiences) expect(priceJumps(e.pricing, 12), e.title).toBe(false)
    // A group card whose head price falls as the party grows (made up, and not priced by area).
    expect(priceJumps({ mode: 'group', baseRate: 200, tierMax: 4, extraPerPerson: 40 }, 6)).toBe(false)
  })

  test('a party of four is never shown a tripled price', () => {
    for (const hotel of Object.values(HOTELS)) {
      for (const p of curateForStay(hotel, 4)) {
        const e = tour(p.title)
        expect(p.total / 4, `${hotel}: ${p.title}`).toBeLessThanOrEqual((tourPrice(e.pricing, 3) / 3) * 1.25)
      }
    }
  })

  test('a tour whose rate card jumps at any size is offered to nobody, a couple included', () => {
    expect(rateCardUnsettled(READ_AS_GROUP)).toBe(true)
    // No card in the catalogue is unsettled.
    for (const e of experiences) expect(rateCardUnsettled(e.pricing), e.title).toBe(false)
    for (const hotel of Object.values(HOTELS)) {
      for (const party of [1, 2, 3, 4, 6]) {
        for (const p of curateForStay(hotel, party)) {
          expect(rateCardUnsettled(tour(p.title).pricing), `${hotel}, party ${party}: ${p.title}`).toBe(false)
        }
      }
    }
    // A made-up Nassau tour on that card (test), as short as the region's
    // shortest (2 hours) and first by name: offered once its card is settled,
    // never before.
    const jumpy: Experience = {
      ...tour('Nassau Sightseeing Tour'), id: 951, title: 'A Jumpy Card Tour (test)', duration: '2 hrs',
      pricing: { ...READ_AS_GROUP, zoneRates: { nassau: 150 } },
    }
    const settled: Experience = { ...jumpy, pricing: { mode: 'per_person', baseRate: 50, tierMax: 12, extraPerPerson: 50, zoneRates: { nassau: 50 } } }
    expect(curateForStay(HOTELS.nassau, 2, [...experiences, settled]).map((p) => p.id)).toContain(951)
    for (const party of [2, 3, 4]) {
      expect(curateForStay(HOTELS.nassau, party, [...experiences, jumpy]).map((p) => p.id), `party ${party}`).not.toContain(951)
    }
  })

  test('a tour that needs a bigger party is never offered to a smaller one', () => {
    // None of the three needs one today.
    expect(experiences.filter((e) => (e.minGuests ?? 1) > 1)).toEqual([])
    // A made-up one (test), as short as the region's shortest and first by name, so only its minimum keeps it out.
    const needsTwo: Experience = { ...tour('Nassau Sightseeing Tour'), id: 952, title: 'A Two-Guest Tour (test)', minGuests: 2 }
    const catalog = [...experiences, needsTwo]
    expect(curateForStay(HOTELS.nassau, 1, catalog).map((p) => p.id)).not.toContain(952)
    for (const p of curateForStay(HOTELS.nassau, 1, catalog)) {
      expect(catalog.find((e) => e.id === p.id)!.minGuests ?? 1, p.title).toBeLessThanOrEqual(1)
    }
    // A couple is still offered it where it fits the stay.
    expect(curateForStay(HOTELS.nassau, 2, catalog).map((p) => p.id)).toContain(952)
  })
})

describe('how long the day takes', () => {
  test('every phrasing a pickup line could carry reads', () => {
    // No pickup line gives door-to-door hours (a duration already runs pickup to
    // drop-off here), so the reader runs on made-up lines. Nassau is the one
    // region's town (ZONE_TOWN) and the only area the reader knows, so each line
    // puts it where the phrasing under test is read; the other places only fill
    // the line.
    for (const e of experiences) {
      for (const town of Object.values(ZONE_TOWN)) expect(doorToDoorHours(e.fromHotel, town), `${e.title}, ${town}`).toBeNull()
    }
    expect(doorToDoorHours('Allow 3.5 to 4 hours from Nassau, 6 to 7 from Adelaide and Lyford Cay (back about 9pm in winter and 10pm in summer), and 9 to 11 from Freeport.', 'Nassau')).toEqual({ lo: 3.5, hi: 4 })
    expect(doorToDoorHours('Allow 3.5 to 4 hours from Freeport, 6 to 7 from Bimini and Andros (back about 9pm in winter and 10pm in summer), and 9 to 11 from Nassau.', 'Nassau')).toEqual({ lo: 9, hi: 11 })
    expect(doorToDoorHours('Allow about 3 hours from Adelaide or Nassau, 5 to 6 from Andros, and 8 to 10 from Freeport.', 'Nassau')).toEqual({ lo: 3, hi: 3 })
    expect(doorToDoorHours('Allow 4 to 6 hours from Andros and Bimini and 3 to 4.5 from Nassau. From Freeport it is a 7 to 10 hour day.', 'Nassau')).toEqual({ lo: 3, hi: 4.5 })
    expect(doorToDoorHours('Allow 4 to 6 hours from Andros and Bimini and 3 to 4.5 from Freeport. From Nassau it is a 7 to 10 hour day.', 'Nassau')).toEqual({ lo: 7, hi: 10 })
    // A parenthetical is too loose to quote; "longer" has no number.
    expect(doorToDoorHours('Allow 3.5 to 5 hours from Andros (up to 6 from Nassau) and 2 to 3 from Bimini.', 'Nassau')).toBeNull()
    expect(doorToDoorHours('Allow about 2 to 4 hours from Andros and Bimini, and longer from Nassau or Freeport.', 'Nassau')).toBeNull()
    expect(doorToDoorHours(undefined, 'Nassau')).toBeNull()
    expect(doorToDoorHours('Allow 2 hours from Nassau.', null)).toBeNull()
    // An area that is no tour region's town has no words to look for: no time, even from a line that names it.
    expect(doorToDoorHours('Allow 3.5 to 4 hours from Freeport, 6 to 7 from Bimini and Andros, and 9 to 11 from Nassau.', 'Freeport')).toBeNull()
    expect(doorToDoorHours('Allow about 3 hours from Andros or Bimini, 5 to 6 from Freeport, and 8 to 10 from Nassau.', 'Bimini')).toBeNull()
  })

  test('a town written with its accent reads too', async () => {
    // A town that is no region's has no time.
    expect(doorToDoorHours('Allow 2 hours from San Andrés.', 'San Andrés')).toBeNull()
    // Nassau has no accent, so the rule runs on a made-up second region whose town has one (test).
    // lib/tour-upsell reads ZONE_TOWN when it loads, so a fresh copy is read with it.
    vi.resetModules()
    vi.doMock('@/lib/experiences', async (orig) => {
      const real = await orig<typeof import('@/lib/experiences')>()
      return { ...real, ZONE_TOWN: { ...real.ZONE_TOWN, test_zone: 'San Andrés' } }
    })
    try {
      const { doorToDoorHours: read } = await import('../../lib/tour-upsell')
      // With the accent or without it, the line names the same town.
      expect(read('Allow 2 hours from San Andrés.', 'San Andrés')).toEqual({ lo: 2, hi: 2 })
      expect(read('Allow 2 hours from San Andres.', 'San Andrés')).toEqual({ lo: 2, hi: 2 })
    } finally {
      vi.doUnmock('@/lib/experiences')
      vi.resetModules()
    }
  })
})

describe('when the offer should go out', () => {
  test('two weeks before arrival for a booking made well ahead', () => {
    expect(upsellSendDueMs(booking())).toBe(ARRIVAL - UPSELL_TARGET_LEAD_DAYS * DAY)
  })

  test('a late booking settles first; a very late one gets no window', () => {
    const late = booking({ created_at: new Date(ARRIVAL - 10 * DAY).toISOString() })
    expect(upsellSendDueMs(late)).toBe(ARRIVAL - 10 * DAY + UPSELL_SETTLE_DAYS * DAY)
    expect(upsellSendDueMs(booking({ created_at: new Date(ARRIVAL - 1 * DAY).toISOString() }))).toBeNull()
    expect(upsellSendDueMs(booking({}, { arrival_at: null }))).toBeNull()
  })
})

describe('who must not be mailed', () => {
  const ok = { hasTour: false, nearbyCount: 3 }

  test('sends when everything lines up', () => {
    expect(upsellBlockedReason(booking(), DUE, ok)).toBeNull()
  })

  test('refuses unpaid, refunded, non-transfer, tour buyers, no address, a second send', () => {
    expect(upsellBlockedReason(booking({ status: 'pending' }), DUE, ok)).toBe('not_paid')
    expect(upsellBlockedReason(booking({ refund_state: 'refunded' }), DUE, ok)).toBe('refunded')
    expect(upsellBlockedReason(booking({ booking_type: 'tour' }), DUE, ok)).toBe('not_a_transfer')
    expect(upsellBlockedReason(booking(), DUE, { ...ok, hasTour: true })).toBe('already_has_tour')
    expect(upsellBlockedReason(booking({ email: null }), DUE, ok)).toBe('no_email')
    expect(upsellBlockedReason(booking({ dispatch: { [UPSELL_STAMP_KEY]: '2027-01-27T00:00:00Z' } }), DUE, ok)).toBe('already_sent')
  })

  test('only inside the window', () => {
    expect(upsellBlockedReason(booking(), DUE - 2 * DAY, ok)).toBe('too_early')
    expect(upsellBlockedReason(booking(), ARRIVAL - 1 * DAY, ok)).toBe('too_late')
    expect(upsellBlockedReason(booking(), ARRIVAL - UPSELL_MIN_LEAD_DAYS * DAY, ok)).toBeNull()
  })

  test('no email for an accessibility need, a baby or any child (the owner\'s rule)', () => {
    expect(upsellBlockedReason(booking({ special_requests: 'Folding wheelchair' }), DUE, ok)).toBe('accessibility_need')
    expect(upsellBlockedReason(booking({ special_requests: 'Travelling with our 6 month old' }), DUE, ok)).toBe('baby_in_party')
    expect(upsellBlockedReason(booking({ special_requests: 'Please bring a child seat for our three year old' }), DUE, ok)).toBe('child_in_party')
    expect(upsellBlockedReason(booking({ special_requests: 'Our two teens are coming' }), DUE, ok)).toBe('child_in_party')
    expect(upsellBlockedReason(booking({ special_requests: 'Late flight, please wait' }), DUE, ok)).toBeNull()
  })

  test('no email for a party of one, who would be offered the whole group\'s price', () => {
    expect(upsellBlockedReason(booking({}, { passengers: 1 }), DUE, ok)).toBe('solo_party')
    expect(upsellBlockedReason(booking({}, { passengers: 2 }), DUE, ok)).toBeNull()
  })

  test('a party too big to book, nothing within reach', () => {
    expect(upsellBlockedReason(booking({}, { passengers: 13 }), DUE, ok)).toBe('party_too_big')
    expect(upsellBlockedReason(booking(), DUE, { ...ok, nearbyCount: 0 })).toBe('nothing_nearby')
  })
})

describe('curation', () => {
  test('a Nassau stay gets all three tours, the shortest first, priced for the party', () => {
    const picks = curateForStay(HOTELS.nassau, 2)
    expect(picks).toHaveLength(UPSELL_PICKS)
    // Two hours of sights, four with a driver, five with the flamingos and lunch.
    expect(picks.map((p) => p.id)).toEqual([201, 203, 202])
    expect(picks.map((p) => p.duration)).toEqual(['2 hrs', '4 hrs', '5 hrs'])
    // A tour's duration is the whole outing, pickup to drop-off. Shortest first.
    const hours = picks.map((p) => parseDurationHours(p.duration))
    expect([...hours].sort((a, b) => a - b)).toEqual(hours)
    for (const p of picks) {
      expect(zonesSold(tour(p.title).pricing), p.title).toEqual(['nassau'])
      // "Full day" runs past eight hours: never offered.
      expect(p.duration, p.title).not.toBe('Full day')
      expect(parseDurationHours(p.duration), p.title).toBeLessThanOrEqual(UPSELL_MAX_DAY_HOURS)
      expect(p.total).toBe(tourPrice(tour(p.title).pricing, 2, 'nassau'))
      expect(p.slug).toBeTruthy()
    }
    // And no tour of the region left out is shorter than one offered (none is left out while there are three).
    const longest = Math.max(...hours)
    for (const e of experiences.filter((x) => x.kind === 'single' && zonesSold(x.pricing)[0] === 'nassau' && !picks.some((p) => p.id === x.id))) {
      expect(parseDurationHours(e.duration), e.title).toBeGreaterThanOrEqual(longest)
    }
  })

  test('the group\'s price is the party\'s: the same for two as for five, and a little more past the limit', () => {
    const totals = (party: number) => Object.fromEntries(curateForStay(HOTELS.nassau, party).map((p) => [p.id, p.total]))
    expect(totals(2)).toEqual({ 201: 180, 203: 240, 202: 299 })
    expect(totals(5)).toEqual(totals(2))
    // Five is the sightseeing tour's limit and seven the other two's.
    expect(totals(6)).toEqual({ 201: 216, 203: 240, 202: 299 })
    expect(totals(8)[203]).toBeGreaterThan(240)
    expect(totals(8)[202]).toBeGreaterThan(299)
  })

  test('a ride to or from the cruise port is offered none: that guest has a ship, not days in town', () => {
    expect(ridesToTheShip(PORT)).toBe(true)
    expect(curateForStay(PORT, 2)).toEqual([])
    for (const h of [...Object.values(HOTELS), PLACED, 'Sunrise Beach Club & Villas', null, 'Somewhere Nobody Has Heard Of']) expect(ridesToTheShip(h), String(h)).toBe(false)
  })

  test('a family with a three-year-old is offered only tours that take one: none, while none states an age', () => {
    expect(curateForStay(HOTELS.nassau, 3, experiences, { youngest: 3 })).toEqual([])
    // Two made-up age lines (test): the tour that takes a three-year-old is offered, the one that does not is not.
    const withAges = [{ ...tour('Nassau Sightseeing Tour'), id: 981, ages: 'All ages' }, { ...tour('Private Driver for Half a Day'), id: 982, ages: '8 and up' }]
    expect(curateForStay(HOTELS.nassau, 3, withAges, { youngest: 3 }).map((p) => p.id)).toEqual([981])
    expect(curateForStay(HOTELS.nassau, 3, withAges, { youngest: 9 }).map((p) => p.id)).toEqual([981, 982])
  })

  test('a tour outside the guest\'s own region is offered only within the drive, and only where it is sold', async () => {
    // Every tour picks up in the one region and none publishes a
    // door-to-door time. A hotel the drive table places at the region's town
    // is no drive from any of them (each tour stands on that town), so the
    // day planner ranks them all.
    for (const p of curateForStay(PLACED, 2)) {
      expect(p.doorToDoor, p.title).toBeNull()
      expect(p.driveMinutes, p.title).toBe(0)
    }
    // A hotel the table cannot place has no minutes, and still gets them: a tour that picks up in the guest's own
    // region is near whatever the drive.
    for (const p of curateForStay(HOTELS.nassau, 2)) expect(p.driveMinutes, p.title).toBeNull()
    // Two made-up tours priced the same from any pickup, not by area, at made-up sites (test): one at Adelaide, in the
    // south-west of the island, some 20 minutes from Nassau's point; one in Great Exuma, over 200, past the drive
    // ceiling. (Neither site is in the drive table, so the planner takes straight-line km at 60 km/h.)
    const base = tour('Nassau Sightseeing Tour')
    const nearby: Experience = { ...base, id: 961, title: 'Adelaide Sampler (test)', destination: 'Adelaide', pricing: { mode: 'per_person', baseRate: 80, tierMax: 12, extraPerPerson: 80 } }
    const far: Experience = { ...nearby, id: 962, title: 'Exuma Sampler (test)', destination: 'George Town' }
    vi.resetModules()
    vi.doMock('@/lib/drive-points', async (orig) => {
      const real = await orig<typeof import('@/lib/drive-points')>()
      const site = (destination: string, lat: number, lng: number) => ({ destination, name: destination, lat, lng, source: 'made up for this test' })
      return { ...real, TOUR_SITES: { ...real.TOUR_SITES, 961: site('Adelaide', 25.0, -77.4867), 962: site('George Town', 23.5106, -75.7872) } }
    })
    try {
      const { curateForStay: curate } = await import('../../lib/tour-upsell')
      const picks = curate(PLACED, 2, [nearby, far])
      expect(picks.map((p) => p.id)).toEqual([961])
      expect(picks[0].doorToDoor).toBeNull()
      expect(picks[0].driveMinutes).toBeGreaterThan(0)
      expect(picks[0].driveMinutes!).toBeLessThanOrEqual(UPSELL_MAX_DRIVE_MIN)
      // Priced for the guest's own region, the far one is offered: it picks up at their hotel.
      expect(curate(PLACED, 2, [{ ...far, pricing: { ...far.pricing, zoneRates: { nassau: 80 } } }]).map((p) => p.id)).toEqual([962])
      // Not sold from the guest's region: not offered, however near. The catalogue has one region, so this one is
      // priced only for a made-up second region (test).
      const elsewhere = { test_zone: 80 } as TourPricing['zoneRates']
      expect(curate(PLACED, 2, [{ ...nearby, pricing: { ...nearby.pricing, zoneRates: elsewhere } }])).toEqual([])
    } finally {
      vi.doUnmock('@/lib/drive-points')
      vi.resetModules()
    }
  })

  test('unknown hotel, packages', () => {
    expect(curateForStay('Somewhere Nobody Has Heard Of', 2)).toEqual([])
    expect(curateForStay(null, 2)).toEqual([])
    // A resort on another island is in no tour region: nothing.
    expect(curateForStay('Sandals Emerald Bay, Great Exuma', 2)).toEqual([])
    // A made-up package (test; the catalogue has none), as short as the region's shortest and first by name, is
    // never offered, though the same day sold as a single would be.
    const pkg: Experience = { ...tour('Nassau Sightseeing Tour'), id: 971, title: 'A Sights and Flamingos Day (test)', kind: 'package', includes: [201, 202], duration: '2 hrs' }
    const picks = curateForStay(HOTELS.nassau, 2, [...experiences, pkg])
    expect(picks.length).toBeGreaterThan(0)
    for (const p of picks) expect(experiences.find((e) => e.id === p.id)?.kind, p.title).toBe('single')
    expect(curateForStay(HOTELS.nassau, 2, [...experiences, { ...pkg, kind: 'single' }]).map((p) => p.id)).toContain(971)
  })

  test('every email photo is light enough for a phone inbox (100KB or less, 4:3, at least the 600px the email shows)', async () => {
    const { existsSync, readFileSync, statSync } = await import('node:fs')
    // The email shows each tour's own photo, cut for email (public/media/partners/email/tours/<slug>.jpg), and
    // every cut is listed with the site's media, so the deploy guard holds it until its permission is recorded.
    const listed = new Set((JSON.parse(readFileSync('lib/partner-media.json', 'utf8')).files as { file: string }[]).map((f) => f.file))
    for (const hotel of Object.values(HOTELS)) for (const p of curateForStay(hotel, 2)) expect(p.emailImage, p.title).toBe(`/media/partners/email/tours/${p.slug}.jpg`)
    for (const e of experiences.filter((x) => x.kind === 'single')) {
      const path = `public/media/partners/email/tours/${slugify(e.title)}.jpg`
      expect(existsSync(path), `${path} has not been cut yet (800x600 JPEG, 100 KB or less, listed in lib/partner-media.json)`).toBe(true)
      expect(listed.has(path.replace(/^public/, '')), `${path} is listed in lib/partner-media.json`).toBe(true)
      expect(path, e.title).toMatch(/\.jpe?g$/)
      expect(statSync(path).size, path).toBeLessThanOrEqual(100 * 1024)
      // JPEG SOF0/SOF2 marker: height then width, big-endian.
      const buf = readFileSync(path)
      let i = 2, w = 0, h = 0
      while (i < buf.length) {
        const marker = buf[i + 1], len = buf.readUInt16BE(i + 2)
        if (marker === 0xc0 || marker === 0xc2) { h = buf.readUInt16BE(i + 5); w = buf.readUInt16BE(i + 7); break }
        i += 2 + len
      }
      expect(w, path).toBeGreaterThanOrEqual(600)
      expect(Math.abs(w / h - 4 / 3), path).toBeLessThan(0.01)
    }
  })

  test('every tour\'s own photo is on disk (the email\'s cuts are the test above)', async () => {
    const { existsSync } = await import('node:fs')
    const missing = experiences.filter((e) => e.kind === 'single').map((e) => `public${e.image}`).filter((f) => !existsSync(f))
    expect(missing).toEqual([])
  })
})

describe('planUpsell and the food tip', () => {
  test('returns everything the email needs', () => {
    const r = planUpsell(booking(), DUE, { hasTour: false })
    if (!('plan' in r)) throw new Error('unexpected skip')
    expect(r.plan).toMatchObject({ email: 'taylor.guest@example.com', firstName: 'Taylor', hotel: 'Sunrise Beach Club & Villas', town: 'Nassau', party: 2, freeDays: 6, tourDay: '2027-02-11', youngest: null })
    expect(r.plan.picks).toHaveLength(UPSELL_PICKS)
    // No food stops yet in Nassau (lib/eats is empty), so no tip.
    expect(r.plan.eat).toBeNull()
  })

  test('passes the skip reason straight through', () => {
    expect(planUpsell(booking(), DUE, { hasTour: true })).toEqual({ skipped: 'already_has_tour' })
    expect(planUpsell(booking(), DUE - 30 * DAY, { hasTour: false })).toEqual({ skipped: 'too_early' })
    // A ride somewhere no tour picks up, and a ride to a ship: nothing to offer.
    expect(planUpsell(booking({}, { hotel: 'Sandals Emerald Bay, Great Exuma' }), DUE, { hasTour: false })).toEqual({ skipped: 'nothing_nearby' })
    expect(planUpsell(booking({}, { hotel: PORT }), DUE, { hasTour: false })).toEqual({ skipped: 'nothing_nearby' })
  })

  test('the food tip is deterministic and carries no price or rating', async () => {
    // Made-up stops (test; the real list is empty): two in Nassau with no door of their own, so timed from the town's
    // point, and one at a made-up door in George Town, Great Exuma, over 200 minutes away.
    const eats: Eat[] = [
      { name: 'Coconut Shack', town: 'Nassau', parish: 'New Providence', knownFor: 'fried snapper', image: '', mapsQuery: 'Coconut Shack Nassau', description: 'A made-up stop.' },
      { name: 'Beach Grill', town: 'Nassau', parish: 'New Providence', knownFor: 'conch salad', image: '', mapsQuery: 'Beach Grill Nassau', description: 'A made-up stop.' },
      { name: 'Harbour Grill', town: 'George Town', parish: 'Great Exuma', knownFor: 'lobster', image: '', mapsQuery: 'Harbour Grill George Town', description: 'A made-up stop.' },
    ]
    // No hotel, or the real list (empty): no tip.
    expect(curateEatForStay(null, eats)).toBeNull()
    expect(curateEatForStay(PLACED)).toBeNull()
    vi.resetModules()
    vi.doMock('@/lib/drive-points', async (orig) => ({
      ...(await orig<typeof import('@/lib/drive-points')>()),
      STOP_VENUES: { 'Harbour Grill': { town: 'George Town', lat: 23.5106, lng: -75.7872, source: 'made up for this test' } },
    }))
    try {
      const { curateEatForStay: eatFor } = await import('../../lib/tour-upsell')
      const { minutesBetween, placePoint, stopPoint } = await import('../../lib/drive-times')
      // A hotel the drive table places at the town: the two stops there are equally near, and the name breaks the tie.
      const runs = Array.from({ length: 5 }, () => eatFor(PLACED, eats)!.name)
      expect(new Set(runs).size).toBe(1)
      const eat = eatFor(PLACED, eats)!
      expect(eat.name).toBe('Beach Grill')
      expect(Object.keys(eat)).not.toContain('total')
      expect(Object.keys(eat)).not.toContain('rating')
      expect(eat.mapsUrl).toMatch(/^https:\/\/www\.google\.com\/maps\/search\/\?api=1&query=/)
      // Nothing within the drive: no tip.
      expect(minutesBetween(placePoint(PLACED), stopPoint(eats[2]))).toBeGreaterThan(UPSELL_MAX_DRIVE_MIN)
      expect(eatFor(PLACED, eats.slice(2))).toBeNull()
    } finally {
      vi.doUnmock('@/lib/drive-points')
      vi.resetModules()
    }
  })
})

describe('the email', async () => {
  const { upsellProps, bookLink, doorToDoorLabel, agesLabel } = await import('../../lib/email/tour-upsell')
  const TourUpsell = (await import('../../emails/TourUpsell')).default
  const { upsellSubject, upsellHeadline, upsellPreheader, partyPhrase } = await import('../../emails/TourUpsell')
  const plan = (() => { const r = planUpsell(booking(), DUE, { hasTour: false }); if (!('plan' in r)) throw new Error('skip'); return r.plan })()
  const props = upsellProps(plan, { unsubscribeUrl: 'https://mapltoursbahamas.com/api/trip-tips/unsubscribe?e=x&t=y', postalAddress: null })
  const escaped = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

  test('each button opens checkout with the tour, day, party and pickup filled in', () => {
    const u = new URL(bookLink('nassau-tour-with-flamingos-and-fish-fry', plan))
    expect(u.origin + u.pathname).toBe(`${SITE_ORIGIN}/book`)
    // The hotel's "&" comes back whole.
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ tour: 'nassau-tour-with-flamingos-and-fish-fry', guests: '2', date: '2027-02-11', hotel: 'Sunrise Beach Club & Villas', utm_campaign: 'tour_upsell', utm_medium: 'lifecycle' })
    for (const p of props.picks) expect(p.bookUrl).toMatch(new RegExp(`^${escaped(SITE_ORIGIN)}/book\\?tour=`))
  })

  test('a card is marked the shortest day out only when it alone is the shortest', () => {
    // Two, four and five hours: the sightseeing tour alone is marked.
    expect(props.picks.map((p) => p.duration)).toEqual(['2 hrs', '4 hrs', '5 hrs'])
    expect(props.picks.map((p) => p.shortest)).toEqual([true, false, false])
    // The same three with the first two equally short (test): neither is marked, for either would mislead.
    const at = (durations: string[]) => upsellProps({ ...plan, picks: curateForStay(HOTELS.nassau, plan.party, experiences.slice(0, durations.length).map((e, i) => ({ ...e, duration: durations[i] }))) }, { unsubscribeUrl: 'https://mapltoursbahamas.com/x', postalAddress: null })
    for (const durations of [['2 hrs', '2 hrs', '5 hrs'], ['4 hrs', '4 hrs', '4 hrs']]) {
      const equal = at(durations)
      expect(equal.picks).toHaveLength(3)
      expect(equal.picks.filter((p) => p.shortest), durations.join()).toHaveLength(0)
    }
  })

  test('the words: subject, headline, preheader, party', () => {
    // Within the 40 characters an iPhone inbox line shows, so the name stays.
    expect(upsellSubject(props)).toBe('Taylor, your 6 free days in Nassau')
    expect(upsellSubject({ ...props, firstName: null })).toBe('Your 6 free days in Nassau')
    expect(upsellSubject({ ...props, freeDays: 1 })).toBe('Taylor, your free day in Nassau')
    expect(upsellSubject({ ...props, freeDays: 0 })).toBe('Taylor, what to do near Nassau')
    expect(upsellSubject({ ...props, freeDays: null, firstName: null })).toBe('What to do near Nassau')
    for (const s of [upsellSubject(props), upsellPreheader(props)]) {
      expect(s).not.toMatch(/[–—!]|days out|don't miss|hurry|sale|deal|off\b|%|\$/i)
    }
    expect(upsellHeadline(props)).toBe('6 free days in Nassau. Three good ways to spend one.')
    expect(upsellHeadline({ ...props, freeDays: 0 })).toBe('Three good tours near Nassau')
    expect(upsellHeadline({ ...props, picks: props.picks.slice(0, 1) })).toBe('6 free days in Nassau. A good way to spend one.')
    expect(upsellPreheader(props)).toBe('Three tours that fit your trip, priced for both of you with pickup included.')
    expect(upsellPreheader({ ...props, party: 1, picks: props.picks.slice(0, 1) })).toBe('One tour that fits your trip, priced for you with pickup included.')
    expect([partyPhrase(1), partyPhrase(2), partyPhrase(4)]).toEqual(['you', 'both of you', 'all 4 of you'])
    expect(doorToDoorLabel({ lo: 3, hi: 3 })).toBe('About 3 hours door to door')
    expect(doorToDoorLabel({ lo: 3.5, hi: 4 })).toBe('3.5 to 4 hours door to door')
    expect([agesLabel('All ages'), agesLabel('8 and up'), agesLabel(null)]).toEqual(['All ages', 'Ages 8 and up', null])
  })

  test('the subject fits an iPhone inbox line for ordinary names, even with the longest town', () => {
    const longest = Object.values(ZONE_TOWN).reduce((a, b) => (b.length > a.length ? b : a))
    expect(upsellSubject({ ...props, firstName: 'Jerome', town: longest, freeDays: 12 }).length).toBeLessThanOrEqual(40)
  })

  test('renders with real prices, the stop link, alt text, and none of the banned words', async () => {
    const html = await render(TourUpsell(props))
    const text = await render(TourUpsell(props), { plainText: true })
    for (const p of props.picks) {
      expect(html).toContain(`$${p.total}`)
      expect(html).toContain(`alt="${p.title.replace(/&/g, '&amp;').replace(/'/g, '&#x27;')}"`)
    }
    expect(html).toContain('Book for Thu, Feb 11')
    expect(html).toContain('Stop these emails')
    expect(text).toContain('https://mapltoursbahamas.com/api/trip-tips/unsubscribe?e=x&t=y')
    const words = text.replace(/https?:\/\/\S+/g, '')
    expect(words).not.toMatch(/[–—]/)
    expect(words).not.toMatch(/MAPL Tours(?! Bahamas)/)
    // Urgency, never: the flamingo tour's own line says "no hurry", which is the opposite.
    expect(words).not.toMatch(/collect|only \d+ left|(?<!no )hurry|limited time/i)
    expect(words).not.toMatch(/Jamaica|Dominican|Puerto Plata/)
    // Our driver shows the guests around: no guide, no per-person price, and nothing nobody has confirmed.
    expect(words).not.toMatch(/\bguides?\b|per person|air.?condition|\bwi-?fi\b|on a sign|holding/i)
    expect(words.replace(/\s+/g, ' ')).toContain('Every price is for both of you together, with pickup and the ride back included. Each tour is private: your own local driver and vehicle, with nobody else on board.')
    expect(words.replace(/\s+/g, ' ')).toContain('waiting at arrivals with your name')
  })

  test('the template states no tour, parish or province count it cannot back', async () => {
    const { readFileSync } = await import('node:fs')
    const src = readFileSync('emails/TourUpsell.tsx', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/^\s*\*.*$/gm, '')
    expect(src).not.toMatch(/seven parishes/i)
    expect(src).not.toMatch(/\d+\s+(tours|parishes|provinces|regions)/i)
  })
})

describe('the send', async () => {
  const { sendTourUpsell } = await import('../../lib/email/tour-upsell')

  function fakeSvc(opts: { tours?: unknown[]; tips?: unknown[]; claim?: boolean; tipsError?: boolean } = {}) {
    const rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = []
    const table = (rows: unknown[], err = false) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const q: any = {}
      for (const m of ['select', 'eq', 'ilike', 'in', 'gte']) q[m] = () => q
      q.limit = () => Promise.resolve(err ? { data: null, error: { message: 'down' } } : { data: rows, error: null })
      return q
    }
    return {
      rpcCalls,
      from: (t: string) => (t === 'trip_tips_log' ? table(opts.tips ?? [], opts.tipsError) : table(opts.tours ?? [])),
      rpc: async (name: string, args: Record<string, unknown>) => {
        rpcCalls.push({ name, args })
        return { data: opts.claim === false ? [] : [{ id: 'row' }] }
      },
    }
  }
  const contact = (status: number, body: unknown = {}) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
  const deps = (over: Record<string, unknown> = {}) => ({ now: DUE, resendKey: 'rk', stopSecret: 's'.repeat(32), fetchImpl: contact(404), ...over })

  beforeEach(() => { sent.calls.length = 0; sent.ok = true })

  test('sends once: claims, then mails with the stop headers and an idempotency key', async () => {
    const svc = fakeSvc()
    const r = await sendTourUpsell(svc, booking(), deps())
    expect(r).toMatchObject({ ok: true, sentTo: 't***@example.com' })
    expect(svc.rpcCalls[0].args.p_patch).toHaveProperty(UPSELL_STAMP_KEY)
    expect(svc.rpcCalls[0].args.p_only_if_absent).toBe(UPSELL_STAMP_KEY)
    expect(sent.calls).toHaveLength(1)
    const mail = sent.calls[0] as { to: string; from: string; replyTo: string; headers: Record<string, string>; idempotencyKey: string; subject: string }
    expect(mail.to).toBe('taylor.guest@example.com')
    expect(mail.from).toBe(`${BRAND} <${CONTACT_EMAIL}>`)
    expect(mail.replyTo).toBe(CONTACT_EMAIL)
    expect(mail.headers['List-Unsubscribe']).toMatch(/^<https:\/\/mapltoursbahamas\.com\/api\/trip-tips\/unsubscribe\?e=.+&t=.+>, <mailto:contact@mapltoursbahamas\.com\?subject=stop>$/)
    expect(mail.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    expect(mail.idempotencyKey).toBe(`tour-upsell:${booking().id}`)
  })

  test('a dry run checks everything and writes nothing', async () => {
    const svc = fakeSvc()
    const r = await sendTourUpsell(svc, booking(), deps({ dry: true }))
    expect(r).toMatchObject({ ok: true, sentTo: 't***@example.com' })
    expect(svc.rpcCalls).toHaveLength(0)
    expect(sent.calls).toHaveLength(0)
  })

  test.each([
    // Any paid tour holds the whole email: it is for a guest with none, never a second pitch.
    ['a tour already bought', { tours: [{ id: 't' }] }, {}, 'already_has_tour'],
    ['a tip in the last week', { tips: [{ status: 'sent', sent_at: new Date(DUE - 2 * DAY).toISOString(), created_at: new Date(DUE - 2 * DAY).toISOString() }] }, {}, 'tip_recent'],
    ['the tips ledger unreadable', { tipsError: true }, {}, 'tip_recent'],
    ['stopped in Resend', {}, { fetchImpl: contact(200, { unsubscribed: true }) }, 'unsubscribed'],
    ['Resend unreadable', {}, { fetchImpl: contact(500) }, 'contact_check_failed'],
    ['no stop secret', {}, { stopSecret: '' }, 'no_unsubscribe_link'],
    ['claimed by another run', { claim: false }, {}, 'claimed_elsewhere'],
  ])('sends nothing when %s', async (_name, svcOpts, depOver, reason) => {
    const svc = fakeSvc(svcOpts as never)
    const r = await sendTourUpsell(svc, booking(), deps(depOver))
    expect(r.ok).toBe(false)
    expect(r.skipped).toBe(reason)
    expect(sent.calls).toHaveLength(0)
  })

  test('an old tip does not hold it, and a still-subscribed contact is fine', async () => {
    const svc = fakeSvc({ tips: [{ status: 'sent', sent_at: new Date(DUE - 10 * DAY).toISOString(), created_at: new Date(DUE - 10 * DAY).toISOString() }] })
    expect((await sendTourUpsell(svc, booking(), deps({ fetchImpl: contact(200, { unsubscribed: false }) }))).ok).toBe(true)
  })

  test('a refused send releases the claim so a later run retries', async () => {
    sent.ok = false
    const svc = fakeSvc()
    const r = await sendTourUpsell(svc, booking(), deps())
    expect(r).toMatchObject({ ok: false, error: 'refused' })
    expect(svc.rpcCalls.map((c) => c.args.p_remove ?? null)).toEqual([null, [UPSELL_STAMP_KEY]])
  })

  test.each([
    ['an accessibility need', 'Folding wheelchair and two suitcases', 'accessibility_need'],
    ['a baby', 'We are bringing our 9 month old', 'baby_in_party'],
    ['a child', 'Our two teens are coming', 'child_in_party'],
  ])('%s: no email to the guest and none about them, nothing claimed', async (_name, note, reason) => {
    const svc = fakeSvc()
    const r = await sendTourUpsell(svc, booking({ special_requests: note }), deps())
    expect(r).toMatchObject({ ok: false, skipped: reason })
    expect(sent.calls).toHaveLength(0)
    expect(svc.rpcCalls).toHaveLength(0)
  })

  test('a party of one: no email, nothing claimed', async () => {
    const svc = fakeSvc()
    const r = await sendTourUpsell(svc, booking({}, { passengers: 1 }), deps())
    expect(r).toMatchObject({ ok: false, skipped: 'solo_party' })
    expect(sent.calls).toHaveLength(0)
    expect(svc.rpcCalls).toHaveLength(0)
  })
})

test('the stamp filter is derived from the key, never hand written', () => {
  expect(UPSELL_STAMP_FILTER).toBe(`dispatch->${UPSELL_STAMP_KEY}`)
})

test('a run stops before Netlify cuts it off', () => {
  expect(upsellRunOverBudget(0, 0)).toBe(false)
  expect(upsellRunOverBudget(12, 0)).toBe(true)
  expect(upsellRunOverBudget(0, 7_000)).toBe(true)
})
