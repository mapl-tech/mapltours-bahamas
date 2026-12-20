import { describe, test, expect } from 'vitest'
import { render } from '@react-email/render'
import {
  PARTY_COPY, PARTY_MAX, bookerName, driverUpdateForParty, partyCap, partyEmail, partyFooter, partyTripLines, signName,
} from '@/lib/travel-party'
import { buildDriverUpdate } from '@/lib/driver-update'
import { airportLine } from '@/lib/airports'
import type { Driver } from '@/lib/drivers'
import DriverUpdate from '@/emails/DriverUpdate'
import TransferDayOf from '@/emails/TransferDayOf'
import TravelPartyTrip from '@/emails/TravelPartyTrip'
import TravelPartyCancelled from '@/emails/TravelPartyCancelled'
import TransferConfirmed from '@/emails/TransferConfirmed'
import BookingConfirmed from '@/emails/BookingConfirmed'

/**
 * The travel party: after paying, a booker adds the
 * people travelling with them, and each gets their own copy of that trip's
 * emails and nothing else. These are the pure rules and every email a party
 * member can receive.
 */

describe('an address', () => {
  test('is stored trimmed and in lower case, or refused', () => {
    expect(partyEmail('  Ana.Brown+trip@Example.COM ')).toBe('ana.brown+trip@example.com')
    for (const bad of ['', 'ana', 'ana@', '@example.com', 'ana@example', 'ana @example.com', 'a@b.c d', null, undefined, 42, {}]) {
      expect(partyEmail(bad), String(bad)).toBeNull()
    }
    expect(partyEmail(`${'a'.repeat(250)}@x.co`)).toBeNull()
  })

  test('the same shape the database checks (migration 042)', () => {
    const db = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
    for (const raw of ['a@b.co', 'first.last@sub.example.org', 'x+y@ex.travel']) {
      const e = partyEmail(raw)!
      expect(e).toBe(e.trim().toLowerCase())
      expect(db.test(e)).toBe(true)
      expect(e.length).toBeGreaterThanOrEqual(6)
    }
  })
})

describe('how many people a booking may add', () => {
  test('the party size: passengers on a ride, guests on a tour', () => {
    expect(partyCap([{ item_type: 'transfer', passengers: 4 }])).toBe(4)
    expect(partyCap([{ item_type: 'experience', travelers: 3 }, { item_type: 'experience', travelers: 5 }])).toBe(5)
    expect(partyCap([{ item_type: 'transfer', passengers: 2, travelers: 9 }])).toBe(2)
  })
  test('at least one, at most twelve, whatever the data says', () => {
    expect(partyCap([])).toBe(1)
    expect(partyCap(null)).toBe(1)
    expect(partyCap([{ item_type: 'experience', travelers: 0 }])).toBe(1)
    expect(partyCap([{ item_type: 'experience', travelers: 40 }])).toBe(PARTY_MAX)
    expect(partyCap([{ item_type: 'transfer', passengers: Number.NaN }])).toBe(1)
  })
})

describe('naming the booker', () => {
  test('the first name only, never an address or a link', () => {
    expect(bookerName('  Ana Maria ')).toBe('Ana')
    expect(bookerName('ana@example.com')).toBeNull()
    expect(bookerName('https://x.y')).toBeNull()
    expect(bookerName('')).toBeNull()
    expect(bookerName(null)).toBeNull()
  })
  test('the name the driver waits with is theirs', () => {
    expect(signName('Ana')).toBe("Ana's name")
    expect(signName('James')).toBe("James' name")
    expect(signName(null)).toBe('the name on the booking')
  })
  test('every party email says why it came', () => {
    expect(partyFooter('Ana')).toBe("Ana added your email to their MAPL Tours Bahamas booking, so we email you about this trip, and once after it to ask for a review. We use your address for nothing else.")
    expect(partyFooter(null)).toMatch(/^The person who booked added your email/)
  })
})

describe('the trip in one line per ride or tour', () => {
  test('rides: where and the days, read from the wall clock in any zone', () => {
    expect(partyTripLines([{ item_type: 'transfer', title: null, destination: 'Paradise Island', date: null, hotel: 'Sunrise Beach Club & Villas', arrival_at: '2026-11-25T23:30:00+00:00', departure_at: '2026-12-02T09:00:00+00:00' }], true))
      .toEqual(['Airport ride · Sunrise Beach Club & Villas · arrival Wed, Nov 25, departure Wed, Dec 2'])
  })
  test('tours: by day, without any ride line, never money', () => {
    const lines = partyTripLines([
      { item_type: 'experience', title: 'Nassau Tour with Flamingos & Fish Fry', destination: 'Nassau', date: '2026-11-28', hotel: null, arrival_at: null, departure_at: null },
      { item_type: 'transfer', title: 'Transport', destination: 'x', date: '2026-11-20', hotel: 'x', arrival_at: null, departure_at: null },
      { item_type: 'experience', title: 'Nassau Sightseeing Tour', destination: 'Nassau', date: '2026-11-26', hotel: null, arrival_at: null, departure_at: null },
    ], false)
    expect(lines).toEqual(['Nassau Sightseeing Tour · Thu, Nov 26', 'Nassau Tour with Flamingos & Fish Fry · Sat, Nov 28'])
  })
})

describe('what the booker reads about an address', () => {
  test('plain sentences: no em dash, and the brand in full', () => {
    const all = [
      PARTY_COPY.invalid, PARTY_COPY.own, PARTY_COPY.exists, PARTY_COPY.stopped, PARTY_COPY.full(1), PARTY_COPY.full(4),
      PARTY_COPY.notPaid, PARTY_COPY.notAllowed, PARTY_COPY.busy, PARTY_COPY.failed, PARTY_COPY.added('a@b.co'),
      PARTY_COPY.addedNotSent('a@b.co'), PARTY_COPY.removed('a@b.co'),
    ]
    for (const s of all) {
      expect(s).not.toContain('—')
      expect(s).not.toMatch(/MAPL Tours(?! Bahamas)/)
      expect(s).toMatch(/[.]$/)
    }
    expect(PARTY_COPY.full(1)).toBe('You have added 1 person, the most for this booking. Remove someone to add another.')
    expect(PARTY_COPY.full(4)).toBe('You have added 4 people, the most for this booking. Remove someone to add another.')
  })
})

/* ── The emails ─────────────────────────────────────────────────────── */

const STOP = 'https://mapltoursbahamas.com/api/travel-party/stop?p=11111111-1111-4111-8111-111111111111&t=sig'

const rideProps = {
  bookingRef: 'MAPL-ABCD1234',
  addedBy: 'Ana',
  kind: 'transfer' as const,
  transfers: [{ destination: 'Sunrise Beach Club & Villas', tripType: 'round_trip' as const, passengers: 3, arrivalAt: '2026-11-25T15:09:00+00:00', arrivalFlight: 'aa1311', departureAt: '2026-12-02T09:30:00+00:00', departureFlight: 'aa922', airport: 'NAS', zone: 'NAS:paradise-island' }],
  tours: [],
  pickup: null,
  supportEmail: 'contact@mapltoursbahamas.com',
  stopUrl: STOP,
}

describe("a party member's copy of the confirmation", () => {
  test('the trip and nothing else: no price, no payment, no contact details, no way to cancel', async () => {
    const text = await render(TravelPartyTrip(rideProps), { plainText: true })
    expect(text).toContain('Ana booked this airport ride with MAPL Tours Bahamas and asked us to send you the details.')
    expect(text).toContain('Sunrise Beach Club & Villas')
    expect(text).toContain('Round trip · 3 passengers')
    // Each leg names the ride's own airport, as its signs print it.
    expect(text).toContain('Arrival · Lynden Pindling International Airport (NAS) to the hotel')
    expect(text).toContain('Departure · the hotel to Lynden Pindling International Airport (NAS)')
    // A time is never parted from its AM or PM at the end of a phone's line.
    expect(text).toMatch(/Wed, Nov 25, 2026, 3:09\u00a0PM Nassau time · flight AA1311/)
    expect(text).toMatch(/Hotel pickup Wed, Dec 2, 2026, 9:30\u00a0AM Nassau time · flight AA922/)
    // How the driver is found: the booker's name, since the party's own is on nothing.
    expect(text.replace(/\s+/g, ' ')).toContain("Walk out through the arrivals doors. Your driver will be waiting there with Ana's name.")
    expect(text).not.toMatch(/holding|on a sign|a sign with/i)
    expect(text).not.toMatch(/Jamaica|MBJ|Sangster|Dominican|Puerto Plata/)
    expect(text).not.toMatch(/\$\s?\d/)
    for (const word of ['Total', 'Paid', 'paid', 'refund', 'Refund', 'cancellation', 'Profile', 'Facebook']) expect(text).not.toContain(word)
    expect(text).not.toContain('—')
  })

  test('ends with why it came and a way to stop them', async () => {
    const html = await render(TravelPartyTrip(rideProps))
    expect(html).toContain('Ana added your email to their MAPL Tours Bahamas booking')
    expect(html).toContain(`href="${STOP.replace(/&/g, '&amp;')}"`)
    expect(html).toContain('Stop these emails')
  })

  test('from the cruise port: the port, never a hotel or a lobby', async () => {
    const port = { ...rideProps.transfers[0], destination: 'Nassau Cruise Port (Prince George Wharf)', zone: 'NAS:cruise-port' }
    const round = await render(TravelPartyTrip({ ...rideProps, transfers: [port] }), { plainText: true })
    expect(round).toContain('Arrival · Lynden Pindling International Airport (NAS) to the port')
    expect(round).toContain('Departure · the port to Lynden Pindling International Airport (NAS)')
    expect(round).toMatch(/Port pickup Wed, Dec 2, 2026, 9:30\u00a0AM Nassau time/)
    const home = await render(TravelPartyTrip({ ...rideProps, transfers: [{ ...port, tripType: 'one_way' as const, arrivalAt: null, arrivalFlight: null }] }), { plainText: true })
    expect(home.replace(/\s+/g, ' ')).toContain('Be ready a few minutes before the pickup time. Your driver will be waiting outside the port.')
    for (const t of [round, home]) expect(t).not.toMatch(/\bhotel\b|\blobby\b/i)
  })

  test('a tour: the days, the place and the pickup; we confirm the time with the booker', async () => {
    const text = await render(TravelPartyTrip({
      ...rideProps, kind: 'tour', transfers: [], pickup: 'Seaview Villa (Nassau & Paradise Island)',
      tours: [{ title: 'Nassau Tour with Flamingos & Fish Fry', destination: 'Nassau', date: '2026-11-26', travelers: 2 }],
    }), { plainText: true })
    expect(text).toContain('Ana booked this tour with MAPL Tours Bahamas')
    expect(text).toContain('Nassau Tour with Flamingos & Fish Fry')
    expect(text).toContain('Thu, Nov 26, 2026 · Nassau · 2 guests')
    expect(text).toContain('Seaview Villa (Nassau & Paradise Island)')
    expect(text).toContain('We confirm the pickup time with Ana before the day.')
    // The booker's own bring line (emails/BookingConfirmed), and no guide: the driver shows them around.
    expect(text.replace(/\s+/g, ' ')).toContain('Bring comfortable shoes, sunscreen, some water, and a card or cash for entry fees and lunch.')
    expect(text).not.toMatch(/\bguides?\b/i)
    expect(text).not.toMatch(/\$\s?\d/)
  })

  test('with no first name on the booking it still reads', async () => {
    const text = await render(TravelPartyTrip({ ...rideProps, addedBy: null }), { plainText: true })
    expect(text).toContain('Someone you are traveling with booked this airport ride')
    expect(text.replace(/\s+/g, ' ')).toContain('Your driver will be waiting there with the name on the booking.')
  })
})

describe("a party member's cancellation notice", () => {
  test('the trip is off, the trip only, never money', async () => {
    const text = await render(TravelPartyCancelled({ bookingRef: 'MAPL-ABCD1234', addedBy: 'Ana', isTransfer: true, lines: ['Airport ride · Sunrise Beach Club & Villas · arrival Wed, Nov 25'], supportEmail: 'contact@mapltoursbahamas.com' }), { plainText: true })
    expect(text.toLowerCase()).toContain('this airport ride is cancelled.')
    // The day stays on its month's line.
    expect(text).toContain('Airport ride · Sunrise Beach Club & Villas · arrival Wed, Nov\u00a025')
    expect(text).toContain('ask Ana or write to')
    expect(text).toContain('This is the last email about this trip.')
    expect(text).not.toMatch(/\$\s?\d|refund|Refund/)
  })
})

const dayOf = {
  bookingRef: 'MAPL-ABCD1234', firstName: 'Ana', leg: 'arrival' as const, whenLabel: 'Wed, Nov 25, 3:09 PM', dayLabel: 'Today' as const,
  pickupLabel: airportLine('NAS'), dropoffLabel: 'Sunrise Beach Club & Villas', flight: 'AA1311', passengers: 3,
  driverName: 'Marcus Rolle', driverPhone: '+1 242 555 0100', driverVehicle: 'Toyota HiAce, black', driverPlate: 'TN 123', supportEmail: 'contact@mapltoursbahamas.com',
}

describe('the driver details before pickup', () => {
  test("the booker's copy: their name, and the driver waiting with it", async () => {
    const text = await render(TransferDayOf(dayOf), { plainText: true })
    expect(text.toLowerCase()).toContain('welcome to the bahamas, ana.')
    expect(text.replace(/\s+/g, ' ')).toContain('will be waiting at arrivals with your name.')
    expect(text).toContain('Lynden Pindling International Airport (NAS), Nassau')
    expect(text).toContain('Your driver is waiting there with your name.')
    expect(text).not.toMatch(/holding|on a sign|a sign with/i)
    expect(text).not.toContain('Stop these emails')
  })
  test("a party member's copy: no name of their own, the booker's where the driver waits, and a way to stop", async () => {
    const html = await render(TransferDayOf({ ...dayOf, firstName: null, party: { addedBy: 'Ana', stopUrl: STOP } }))
    const text = await render(TransferDayOf({ ...dayOf, firstName: null, party: { addedBy: 'Ana', stopUrl: STOP } }), { plainText: true })
    expect(text.toLowerCase()).toContain('welcome to the bahamas.')
    expect(text.toLowerCase()).not.toContain('welcome to the bahamas, ')
    expect(text.replace(/\s+/g, ' ')).toContain("will be waiting at arrivals with Ana's name.")
    expect(text).toContain("Your driver is waiting there with Ana's name.")
    expect(text).not.toContain('your name')
    expect(text).toContain('Marcus Rolle')
    expect(text).toContain('TN 123')
    expect(html).toContain('Stop these emails')
  })
  test('the departure and tomorrow wording for a party member', async () => {
    const tomorrow = await render(TransferDayOf({ ...dayOf, dayLabel: 'Tomorrow', party: { addedBy: 'Ana', stopUrl: STOP } }), { plainText: true })
    expect(tomorrow.toLowerCase()).toContain('see you tomorrow.')
    const back = await render(TransferDayOf({ ...dayOf, leg: 'departure', party: { addedBy: 'Ana', stopUrl: STOP } }), { plainText: true })
    expect(back.toLowerCase()).toContain('safe travels.')
    expect(back.toLowerCase()).not.toContain('safe travels, ana')
  })
})

const driver: Driver = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Marcus Rolle', whatsapp: '+1 242 555-0100', vehicle: 'Toyota HiAce', colour: 'silver', plate: 'TN 123', email: null, active: true,
}
const rideBooking = {
  id: 'abcd1234-6c73-444e-83c6-1f79f15a59d1',
  booking_type: 'transfer', status: 'paid', email: 'guest@example.com', first_name: 'Ana',
  driver_name: 'Marcus Rolle', driver_phone: '+1 242 555 0100', driver_vehicle: 'Honda Odyssey, black', driver_plate: 'TN 142',
  dispatch: { dayof_arrival_sent: '2026-11-18T06:00:54.936Z' },
  booking_items: [{
    hotel: 'The Coral at Atlantis', airport: 'NAS', zone: 'NAS:paradise-island', trip_type: 'round_trip', passengers: 2,
    arrival_at: '2026-11-18T13:09:00+00:00', arrival_flight: '521', departure_at: '2026-11-25T16:22:00+00:00', departure_flight: '922',
  }],
}

describe('a driver change', () => {
  test("the party's copy differs from the booker's only where a name is waited with, plus why it came", async () => {
    const { props } = buildDriverUpdate(rideBooking as never, 'arrival', driver, Date.parse('2026-11-18T13:35:00Z'))
    // The booker's wording this depends on. If it changes, this test says so before a party member is told "your name".
    expect(props.lead).toContain('waiting at arrivals with your name')
    // The name is its own bold part of the arrival steps.
    expect(props.steps.flat().some((p) => p.b && p.t === 'your name')).toBe(true)

    const party = driverUpdateForParty(props, 'Ana', STOP)
    expect(party.steps.flat().some((p) => p.b && p.t === "Ana's name")).toBe(true)
    expect(party.steps.flat().some((p) => p.t === 'your name')).toBe(false)
    const text = await render(DriverUpdate(party), { plainText: true })
    expect(text).not.toContain('your name')
    expect(text.replace(/\s+/g, ' ')).toContain("will be waiting at arrivals with Ana's name.")
    expect(text).toContain("Marcus is waiting there with Ana's name.")
    expect(text).toContain('Ana added your email to their MAPL Tours Bahamas booking')
    expect(await render(DriverUpdate(party))).toContain('Stop these emails')
    // Everything else is the booker's email, line for line.
    expect({ ...party, lead: props.lead, steps: props.steps, party: undefined }).toEqual({ ...props, party: undefined })
    // And the booker's own copy never carries a stop link.
    expect(await render(DriverUpdate(props))).not.toContain('Stop these emails')
  })
})

describe("the booker's confirmation", () => {
  const base = {
    // Sunrise Beach Club & Villas, round trip for three: $130 (lib/ride-card.json).
    bookingRef: 'MAPL-ABCD1234', firstName: 'Ana', customerPhone: null, totalPaid: 130, currency: 'USD',
    transfers: rideProps.transfers.map((t) => ({ ...t, priceUsd: 130 })),
  }
  test('carries the travel party link only when there is one', async () => {
    const url = 'https://mapltoursbahamas.com/travel-party?b=abcd1234-6c73-444e-83c6-1f79f15a59d1&trip_proof=b_x'
    const withLink = await render(TransferConfirmed({ ...base, travelPartyUrl: url }))
    expect(withLink).toContain('Traveling with others?')
    expect(withLink).toContain('Add your travel party')
    expect(withLink).toContain(url.replace(/&/g, '&amp;'))
    // The card says what each person gets, and stops there.
    const text = await render(TransferConfirmed({ ...base, travelPartyUrl: url }), { plainText: true })
    expect(text.replace(/\s+/g, ' ')).toContain("Add their email addresses and each person gets their own copy of these trip details, plus the driver's name, plate and WhatsApp before pickup.")
    expect(text).not.toMatch(/each gets one request for a review|addresses for nothing else/)
    // The ride's area and airport in words, never the zone's key.
    expect(text).toContain('Paradise Island, from Nassau airport')
    expect(text).not.toContain('NAS:paradise-island')
    const without = await render(TransferConfirmed(base))
    expect(without).not.toContain('Add your travel party')
  })
  test('the tour confirmation too', async () => {
    const tour = {
      bookingRef: 'MAPL-ABCD1234', firstName: 'Ana', phone: null, pickup: null, dropoff: null, totalPaid: 180, currency: 'USD',
      items: [{ title: 'Nassau Sightseeing Tour', destination: 'Nassau', date: '2026-11-26', travelers: 2, linePrice: 180 }],
    }
    expect(await render(BookingConfirmed({ ...tour, travelPartyUrl: 'https://mapltoursbahamas.com/travel-party?b=x' }))).toContain('Add your travel party')
    expect(await render(BookingConfirmed(tour))).not.toContain('Add your travel party')
  })
})
