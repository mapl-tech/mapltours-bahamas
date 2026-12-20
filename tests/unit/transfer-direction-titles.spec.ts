import { describe, test, expect, vi } from 'vitest'

const state = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }))

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({
        data: { user: { id: 'u1', email: 'ada@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' } },
      }),
    },
  }),
}))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: () => {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      Object.assign(chain, {
        select: self, in: self, order: self, limit: self, or: self, eq: self, update: self, is: self,
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: state.rows, error: null }).then(resolve),
      })
      return chain
    },
  }),
}))

vi.mock('@/lib/email/send', () => ({ sendEmail: async () => ({ ok: true }) }))

import { transferTitle } from '../../lib/transfer-legs'
import { shapeItems } from '../../lib/email/cancellation'
import { GET } from '../../app/api/profile/bookings/route'

/**
 * A booked ride is titled in the direction it runs.
 *
 * The cancellation and refund emails, and the guest's own Profile, titled
 * every transfer "{airport} to {hotel}". A guest who booked a hotel-to-airport
 * one-way read that they had been picked up at the airport, and the
 * cancellation email left the date blank because it read arrival_at alone.
 */

// A stored ride names its airport (booking_items.airport) and its zone.
const ride = { hotel: 'Grand Hyatt Baha Mar', airport: 'NAS', zone: 'NAS:cable-beach' }
const arrival = { ...ride, trip_type: 'one_way', arrival_at: '2026-10-18T21:05:00+00:00', departure_at: null }
const departure = { ...ride, trip_type: 'one_way', arrival_at: null, departure_at: '2026-10-18T14:30:00+00:00' }
const round = {
  ...ride, trip_type: 'round_trip',
  arrival_at: '2026-10-18T21:05:00+00:00', departure_at: '2026-10-25T14:30:00+00:00',
}

describe('transferTitle', () => {
  test('an airport-to-hotel ride reads the airport to the hotel, as it always did', () => {
    expect(transferTitle(arrival)).toBe('Airport transfer: NAS to Grand Hyatt Baha Mar')
  })

  test('a hotel-to-airport one-way reads the hotel to the airport', () => {
    expect(transferTitle(departure)).toBe('Airport transfer: Grand Hyatt Baha Mar to NAS')
  })

  test('a round trip keeps its label and starts at the airport', () => {
    expect(transferTitle(round)).toBe('Airport transfer (round trip): NAS to Grand Hyatt Baha Mar')
  })

  test('falls back to the destination, then to "your hotel"', () => {
    expect(transferTitle({ destination: 'Grand Hyatt Baha Mar', airport: 'NAS', arrival_at: arrival.arrival_at })).toBe('Airport transfer: NAS to Grand Hyatt Baha Mar')
    expect(transferTitle({ airport: 'NAS', departure_at: departure.departure_at })).toBe('Airport transfer: your hotel to NAS')
  })

  test("names the ride's own airport: the stored code, else its zone's, else 'the airport'", () => {
    expect(transferTitle({ hotel: 'Grand Hyatt Baha Mar', zone: 'NAS:cable-beach', departure_at: departure.departure_at })).toBe('Airport transfer: Grand Hyatt Baha Mar to NAS')
    expect(transferTitle({ hotel: 'Grand Hyatt Baha Mar', arrival_at: arrival.arrival_at })).toBe('Airport transfer: the airport to Grand Hyatt Baha Mar')
    // A code that is no airport of ours is never printed as one.
    expect(transferTitle({ hotel: 'Grand Hyatt Baha Mar', airport: 'POP', zone: 'POP:sosua', arrival_at: arrival.arrival_at })).toBe('Airport transfer: the airport to Grand Hyatt Baha Mar')
  })

  test('the cruise port is the place it goes to, like any hotel', () => {
    const port = { hotel: 'Nassau Cruise Port (Prince George Wharf)', airport: 'NAS', zone: 'NAS:cruise-port' }
    expect(transferTitle({ ...port, arrival_at: arrival.arrival_at })).toBe('Airport transfer: NAS to Nassau Cruise Port (Prince George Wharf)')
    expect(transferTitle({ ...port, departure_at: departure.departure_at })).toBe('Airport transfer: Nassau Cruise Port (Prince George Wharf) to NAS')
  })

  test('a ride with no timestamps at all keeps the old reading', () => {
    expect(transferTitle({ ...ride, trip_type: 'one_way' })).toBe('Airport transfer: NAS to Grand Hyatt Baha Mar')
  })
})

describe('the cancellation and refund emails', () => {
  const transferBooking = { booking_type: 'transfer' }

  test('a hotel-to-airport one-way carries its direction and its pickup date', () => {
    const [item] = shapeItems(transferBooking, [{ ...departure, passengers: 2 }])
    expect(item.title).toBe('Airport transfer: Grand Hyatt Baha Mar to NAS')
    expect(item.date).toBe('2026-10-18')
    expect(item.travelers).toBe(2)
  })

  test('an airport-to-hotel one-way is unchanged', () => {
    const [item] = shapeItems(transferBooking, [{ ...arrival, passengers: 3 }])
    expect(item.title).toBe('Airport transfer: NAS to Grand Hyatt Baha Mar')
    expect(item.date).toBe('2026-10-18')
  })

  test('a round trip is dated by its arrival, as before', () => {
    const [item] = shapeItems(transferBooking, [{ ...round, passengers: 2 }])
    expect(item.title).toBe('Airport transfer (round trip): NAS to Grand Hyatt Baha Mar')
    expect(item.date).toBe('2026-10-18')
  })

  test('tours are untouched', () => {
    const [item] = shapeItems({ booking_type: 'tour' }, [
      { title: 'Nassau Sightseeing Tour', destination: 'Nassau', date: '2026-10-20', travelers: 2 },
    ])
    expect(item).toEqual({ title: 'Nassau Sightseeing Tour', destination: 'Nassau', date: '2026-10-20', travelers: 2 })
  })
})

describe("the guest's Profile", () => {
  const paid = (id: string, item: Record<string, unknown>) => ({
    id, created_at: '2026-10-01T12:00:00Z', paid_at: '2026-10-01T12:01:00Z', total_paid: 126, status: 'paid',
    booking_type: 'transfer', email: 'ada@example.com', user_id: 'u1', dispatch: {},
    booking_items: [{ passengers: 2, ...item }],
  })

  test('titles each ride in the direction it runs', async () => {
    state.rows = [
      paid('11111111-0000-0000-0000-000000000000', departure),
      paid('22222222-0000-0000-0000-000000000000', arrival),
    ]
    const res = await GET()
    const { data } = (await res.json()) as { data: Array<{ booking_items: Array<{ title: string; date: string }> }> }
    expect(data[0].booking_items[0].title).toBe('Airport transfer: Grand Hyatt Baha Mar to NAS')
    expect(data[0].booking_items[0].date).toBe('2026-10-18')
    expect(data[1].booking_items[0].title).toBe('Airport transfer: NAS to Grand Hyatt Baha Mar')
  })
})
