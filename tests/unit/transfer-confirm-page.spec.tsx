import { describe, test, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const db = vi.hoisted(() => ({ item: {} as Record<string, unknown>, owner: true, booking: {} as Record<string, unknown> }))

// The page reads the booking and its items from Supabase. The gift-covered
// path (`booking_id`, no PaymentIntent) needs no Stripe, so a fake client that
// answers both queries is enough to render the confirmation for any ride.
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      const result =
        table === 'bookings'
          ? {
              data: {
                id: '1a2b3c4d-0000-0000-0000-000000000000', first_name: 'Ada', subtotal: 100, booking_fee: 26,
                coupon_code: null, coupon_discount: null, total_paid: 126, currency: 'usd',
                paid_at: '2026-09-01T12:00:00Z', status: 'paid', booking_type: 'transfer', ...db.booking,
              } as Record<string, unknown> | null,
            }
          // Its zone names the airport it meets (NAS:cable-beach is Nassau's) and the area.
          : { data: [{ hotel: 'Grand Hyatt Baha Mar', destination: 'Grand Hyatt Baha Mar', airport: 'NAS', zone: 'NAS:cable-beach', passengers: 2, price_per_person: 126, ...db.item }] }
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = () => chain
      // The booking is found only in a status the page asks for.
      chain.in = (col: string, wanted: unknown[]) => {
        const row = result.data as Record<string, unknown> | null
        if (table === 'bookings' && col === 'status' && !wanted.includes(row?.status)) result.data = null as never
        return chain
      }
      chain.maybeSingle = async () => result
      chain.then = (resolve: (v: unknown) => unknown) => resolve(result)
      return chain
    },
  }),
}))
vi.mock('../../app/transfers/confirm/ConfirmClient', () => ({ default: () => null }))
// Whether this browser booked the ride (lib/confirm-proof). Tested on its own
// in confirm-proof.spec.ts; here it is the switch between the two views.
vi.mock('@/lib/confirm-proof-server', () => ({ canSeeConfirmation: async () => db.owner }))
vi.mock('@/components/ClaimAccountCard', () => ({ default: () => null }))

import TransferConfirmPage from '../../app/transfers/confirm/page'

/**
 * The page a guest lands on after paying says the same thing as the
 * confirmation email: where they are picked up and what to do next.
 *
 * Two faults for a ONE-WAY hotel-to-airport ride: the departure leg was gated
 * on `tripType === 'round_trip'`, so the page showed no date, time or flight
 * at all, and the closing card told the guest to clear immigration and look
 * for a driver at arrivals.
 */

const page = async (item: Record<string, unknown>, owner = true, booking: Record<string, unknown> = {}) => {
  db.item = item
  db.owner = owner
  db.booking = booking
  const el = await TransferConfirmPage({
    searchParams: { booking_id: '1a2b3c4d-0000-0000-0000-000000000000' },
  })
  return renderToStaticMarkup(el).replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ')
}

// The page's arrival card is headed 'On arrival'; the legs above it name the airport.
const arrivalsCopy = ['On arrival', 'Clear immigration', 'out through the arrivals doors']

describe('a one-way hotel to airport ride', () => {
  const ride = { trip_type: 'one_way', departure_at: '2026-09-20T14:30:00+00:00', departure_flight: 'VS0166' }

  test('shows its only leg: the hotel pickup, time and flight', async () => {
    const text = await page(ride)
    expect(text).toContain('Departure · hotel to NAS')
    expect(text).toContain('Hotel pickup')
    expect(text).toMatch(/2:30\s?PM/)
    expect(text).toContain('VS0166')
    expect(text).not.toContain('Arrival · NAS to hotel')
  })

  test('the pickup is the stored wall clock; when it was paid is an instant, told in Nassau time', async () => {
    const text = await page(ride)
    expect(text).toMatch(/Hotel pickup Sun, Sep 20, 2026, 2:30\s?PM Nassau time/)
    // Paid at 12:00 UTC, 8:00 AM in Nassau in September: read as a leg is read, it said "12:00 PM" with no zone.
    expect(text).toMatch(/Tue, Sep 1, 2026, 8:00\s?AM Nassau time/)
    expect(text).not.toMatch(/12:00\s?PM/)
    // In winter the same hour is 7:00 AM there, and the pickup's own time does not move.
    const winter = await page({ ...ride, departure_at: '2027-01-20T14:30:00+00:00' }, true, { paid_at: '2027-01-05T12:00:00Z' })
    expect(winter).toMatch(/Tue, Jan 5, 2027, 7:00\s?AM Nassau time/)
    expect(winter).toMatch(/Hotel pickup Wed, Jan 20, 2027, 2:30\s?PM Nassau time/)
  })

  test('tells the guest about the pickup, not about arrivals', async () => {
    const text = await page(ride)
    expect(text).toContain('Before you go')
    expect(text).toContain('Your driver will be waiting outside your hotel')
    expect(text).toContain('reply to your confirmation email and we will adjust your pickup')
    expect(text).toContain('Reach us any time')
    expect(text).toContain('Flexible cancellation within 48 hours of booking')
    for (const line of arrivalsCopy) expect(text, line).not.toContain(line)
  })
})

describe('how it was paid, and after a refund (Dec 17 2026)', () => {
  const ride = { trip_type: 'one_way', arrival_at: '2026-09-20T21:05:00+00:00', arrival_flight: 'VS0165' }

  test('the gift card and the card each say their part, as in the email', async () => {
    const text = await page(ride, true, { gift_card_amount: 100, stripe_payment_id: 'pi_1' })
    expect(text).toMatch(/Total paid .*\$126\.00\s+Paid with gift card\s+\$100\.00\s+Paid by card\s+\$26\.00/)
    expect(await page(ride)).not.toContain('Paid with gift card')
    // A remainder too small to charge was ours, and the parts still add up.
    const ours = await page(ride, true, { gift_card_amount: 125.6, stripe_payment_id: null })
    expect(ours).toMatch(/Paid with gift card\s+\$125\.60\s+Covered by MAPL Tours Bahamas\s+\$0\.40/)
    expect(ours).not.toContain('Paid by card')
  })

  test('a refunded ride never says a driver will be there, whoever opens the link', async () => {
    for (const owner of [true, false]) {
      const text = await page(ride, owner, { status: 'refunded' })
      expect(text).toContain('This ride is cancelled.')
      expect(text).toContain('MAPL-1A2B3C4D')
      for (const no of ['driver will be there', 'is booked', 'Transfer confirmed', 'VS0165', 'Grand Hyatt', 'Ada']) expect(text, no).not.toContain(no)
      expect(text).toContain('Book another transfer')
    }
  })
})

describe('a one-way airport to hotel ride', () => {
  const ride = { trip_type: 'one_way', arrival_at: '2026-09-20T21:05:00+00:00', arrival_flight: 'VS0165' }

  test('keeps the arrival card and shows no departure leg', async () => {
    const text = await page(ride)
    expect(text).toContain('Arrival · NAS to hotel')
    for (const line of arrivalsCopy) expect(text, line).toContain(line)
    expect(text).not.toContain('Before you go')
    expect(text).not.toContain('Departure · hotel to NAS')
  })

  test("the driver has the guest's name, no sign is promised, and the brand is never cut short", async () => {
    // Whether our partner's drivers hold a sign is not known (GO-LIVE.md, "Ask Jermaine"), so none is promised.
    // Owner rule: the brand in full, never "MAPL Tours" alone.
    const text = await page(ride)
    expect(text).toContain('Your driver will be waiting there with your name')
    expect(text).not.toMatch(/\bsign with\b|holding a sign|branded sign/i)
    expect(text).not.toMatch(/MAPL Tours(?! Bahamas)/)
  })
})

describe('a one-way that carries both timestamps (an old phantom second leg)', () => {
  const ride = {
    trip_type: 'one_way',
    arrival_at: '2026-09-20T21:05:00+00:00', arrival_flight: 'VS0165',
    departure_at: '2026-09-27T14:30:00+00:00', departure_flight: 'VS0166',
  }

  test('shows only its arrival, exactly as before, and keeps the arrival card', async () => {
    const text = await page(ride)
    expect(text).toContain('Arrival · NAS to hotel')
    expect(text).not.toContain('Departure · hotel to NAS')
    expect(text).not.toContain('VS0166')
    for (const line of arrivalsCopy) expect(text, line).toContain(line)
    expect(text).not.toContain('Before you go')
  })
})

describe('a round trip', () => {
  const ride = {
    trip_type: 'round_trip',
    arrival_at: '2026-09-20T21:05:00+00:00', arrival_flight: 'VS0165',
    departure_at: '2026-09-27T14:30:00+00:00', departure_flight: 'VS0166',
  }

  test('shows both legs and keeps the arrival card', async () => {
    const text = await page(ride)
    expect(text).toContain('Arrival · NAS to hotel')
    expect(text).toContain('Departure · hotel to NAS')
    for (const line of arrivalsCopy) expect(text, line).toContain(line)
    expect(text).not.toContain('Before you go')
  })
})

// Guests coming off a ship are picked up at the port, and flying guests with a
// ship to catch are dropped there: "hotel" is never said of either.
describe('a ride to or from the cruise port', () => {
  const port = { hotel: 'Nassau Cruise Port (Prince George Wharf)', destination: 'Nassau Cruise Port (Prince George Wharf)', zone: 'NAS:cruise-port' }

  test('names the port at both ends of the words', async () => {
    const out = await page({ ...port, trip_type: 'one_way', departure_at: '2026-09-20T10:00:00+00:00', departure_flight: 'DL0432' })
    expect(out).toContain('Departure · port to NAS')
    expect(out).toContain('Port pickup')
    expect(out).toContain('will be waiting outside the port')
    expect(out).not.toMatch(/\bhotel\b/i)
    const into = await page({ ...port, trip_type: 'one_way', arrival_at: '2026-09-20T10:00:00+00:00', arrival_flight: 'DL0431' })
    expect(into).toContain('Arrival · NAS to port')
    expect(into).not.toMatch(/\bhotel\b/i)
  })
})

// Anyone holding a confirmation link once saw the guest's name, hotel, flights
// and pickup times, and the links sit in analytics. A browser that did not book
// the ride sees that it is booked and how to sign in, and nothing about the
// guest or the trip.
describe('a browser that did not book the ride', () => {
  const ride = {
    trip_type: 'round_trip', arrival_at: '2026-11-17T12:22:00+00:00', arrival_flight: 'AA1131',
    departure_at: '2026-11-24T08:00:00+00:00', departure_flight: 'AA1651',
  }

  test('learns nothing about the guest or the trip', async () => {
    const text = await page(ride, false)
    // 'Cable Beach' is the ride's area line (lib/airport-transfers zoneLine), shown only to the guest.
    for (const secret of ['Ada', 'Grand Hyatt Baha Mar', 'Cable Beach', 'AA1131', 'AA1651', '12:22', '8:00', '126', 'passenger', 'Zone']) {
      expect(text, secret).not.toContain(secret)
    }
  })

  test('is told the ride is booked and how the guest sees it', async () => {
    const text = await page(ride, false)
    expect(text).toContain('Your ride is booked.')
    expect(text).toContain('MAPL-1A2B3C4D')
    expect(text).toContain('Use the email you booked with')
    expect(text).toContain('Sign in to see my trip')
    expect(text).toContain('Create my account')
    expect(text).toContain('contact@mapltoursbahamas.com')
    expect(text).not.toContain('\u2014')
  })

  test('has one action, the sign-in, and it leads to the account', async () => {
    db.item = ride
    db.owner = false
    const html = renderToStaticMarkup(await TransferConfirmPage({ searchParams: { booking_id: '1a2b3c4d-0000-0000-0000-000000000000' } }))
    expect(html).toContain('href="/login?redirect=%2Fprofile"')
    // A guest who booked without an account goes straight to the sign-up form.
    expect(html).toContain('href="/login?mode=signup&amp;redirect=%2Fprofile"')
    expect(html).not.toContain('Add tours to your trip')
    expect(html).not.toContain('Book another transfer')
  })

  test('the browser that booked it still sees everything', async () => {
    const text = await page(ride, true)
    expect(text).toContain('Grand Hyatt Baha Mar')
    expect(text).toContain('Cable Beach')
    expect(text).toContain('AA1131')
    expect(text).not.toContain('Sign in to see my trip')
  })
})
