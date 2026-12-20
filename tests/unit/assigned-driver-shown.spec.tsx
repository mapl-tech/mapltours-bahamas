import { describe, test, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }))

import DriverDashboard, { TripCard, TourCard } from '../../components/driver/DriverDashboard'
import { BookingCard } from '../../components/admin/BookingsDashboard'
import { NextUp } from '../../components/schedule/TripCalendar'
import DispatchConsole from '../../components/admin/DispatchConsole'
import { driverTrip, type DriverTour } from '../../lib/driver'
import { rideTimes } from '../../lib/ride-times'
import { scheduleFromBookings } from '../../lib/trip-schedule'

/**
 * The admin and a fleet manager see who is driving without opening the change
 * button, and the ride's times as the guest gave them, as booked and as
 * changed (migration 046). A regular driver's view has neither. Made-up guests
 * and drivers.
 */

const page = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')
/** The whole element with this id, to the span that closes it, however many spans it holds. */
const spanOf = (html: string, id: string) => {
  const start = html.indexOf(`<span id="${id}"`)
  if (start < 0) return ''
  let depth = 0
  for (const tag of Array.from(html.slice(start).matchAll(/<(\/?)span\b[^>]*>/g))) {
    depth += tag[1] ? -1 : 1
    if (depth === 0) return html.slice(start, start + tag.index! + tag[0].length)
  }
  return ''
}
const fleet = { lastChange: null, onChange: () => {} }

const booking = (item: Record<string, unknown>, over: Record<string, unknown> = {}) => ({
  id: '1a2b3c4d-0000-0000-0000-000000000000',
  first_name: 'Ada', last_name: 'Lovelace', phone: '+1 555 0100',
  subtotal: 100, special_requests: null, dispatch: {},
  driver_name: 'Marcus Rolle', driver_vehicle: 'Toyota HiAce, silver', driver_plate: 'TN 234',
  booking_items: [{ item_type: 'transfer', hotel: 'Grand Hyatt Baha Mar', passengers: 2, ...item }],
  ...over,
})
const RT = {
  trip_type: 'round_trip',
  arrival_at: '2099-10-11T21:05:00+00:00', arrival_flight: 'VS0165',
  departure_at: '2099-10-18T10:30:00+00:00', departure_flight: 'VS0166',
  departure_flight_at: '2099-10-18T14:30:00+00:00', departure_pickup_calculated_at: '2099-10-18T11:00:00+00:00', departure_pickup_booked_at: '2099-10-18T11:00:00+00:00',
}
const edits = { departure: { by: 'Lee Grant', savedAt: '2099-10-16T15:00:00Z', to: '2099-10-18T10:30:00+00:00' } }
/** The trip as the fleet manager's portal builds it (lib/driver-portal-data): with its times. */
const fleetTrip = (over: Record<string, unknown> = {}) => {
  const b = booking(RT, over)
  return { ...driverTrip(b, { withPay: true })!, times: rideTimes(b.booking_items[0], edits) }
}
const tour = (driver: DriverTour['driver']): DriverTour => ({
  id: 't-1', ref: 'MAPL-TOUR0001', guestName: 'Grace Hopper', guestPhone: null, specialRequests: null, firstDate: '2099-10-12',
  items: [{ title: 'Nassau Sightseeing Tour', destination: 'Nassau', date: '2099-10-12', travelers: 2 }],
  pickup: 'Grand Hyatt Baha Mar', pickupTime: '08:30', driver,
})

describe('the fleet manager sees the driver on the closed card', () => {
  test('a ride: the driver by name, inside the header button\'s description', () => {
    const html = renderToStaticMarkup(<TripCard t={fleetTrip()} open={false} onToggle={() => {}} fleet={fleet} />)
    expect(page(html)).toContain('Driver Marcus Rolle')
    // The words sit in the summary the header button is described by.
    const id = 'trip-1a2b3c4d-0000-0000-0000-000000000000'
    expect(html).toContain(`aria-describedby="${id}-kind ${id}-pay ${id}-sum"`)
    const sum = page(spanOf(html, `${id}-sum`))
    expect(sum).toContain('Ada Lovelace')
    expect(sum).toContain('Driver Marcus Rolle')
  })

  test('a ride with no driver says so in the warning style', () => {
    const html = renderToStaticMarkup(<TripCard t={fleetTrip({ driver_name: null, driver_vehicle: null, driver_plate: null })} open={false} onToggle={() => {}} fleet={fleet} />)
    expect(page(html)).toContain('No driver yet')
    expect(html).toMatch(/background:#FCF6E4;border:1px solid #E8D9A8;color:#7A5A08[^"]*">No driver yet</)
  })

  test('a tour: the driver, or none yet', () => {
    const named = page(renderToStaticMarkup(<TourCard t={tour({ name: 'Marcus Rolle', vehicle: 'silver Toyota HiAce', plate: 'TN 234' })} open={false} onToggle={() => {}} mode="fleet" fleet={fleet} />))
    expect(named).toContain('Driver Marcus Rolle')
    const none = page(renderToStaticMarkup(<TourCard t={tour(null)} open={false} onToggle={() => {}} mode="fleet" fleet={fleet} />))
    expect(none).toContain('No driver yet')
  })

  test('the opened ride reads its times as the guest gave them and as changed, in place of the old line', () => {
    const t = page(renderToStaticMarkup(<TripCard t={fleetTrip()} open onToggle={() => {}} fleet={fleet} />))
    expect(t).toContain('Flight departs 2:30 PM (from the guest)')
    expect(t).toContain('Pickup we set: 11:00 AM')
    expect(t).toContain('Pickup now 10:30 AM, changed by Lee Grant, Oct 16')
    expect(t).not.toContain('This is the pickup time the guest requested.')
  })

  test('with nothing on record beyond the card\'s own time, the old line stays', () => {
    const b = booking({ trip_type: 'one_way', departure_at: '2099-10-18T14:30:00+00:00', departure_flight: 'VS0166' })
    const trip = { ...driverTrip(b)!, times: rideTimes(b.booking_items[0]) }
    const t = page(renderToStaticMarkup(<TripCard t={trip} open onToggle={() => {}} fleet={fleet} />))
    expect(t).toContain('This is the pickup time the guest requested.')
  })
})

describe('a regular driver\'s view does not change', () => {
  test('no driver line on the closed card, and no times record even if a trip carried one', () => {
    const t = fleetTrip()
    const closed = page(renderToStaticMarkup(<TripCard t={t} open={false} onToggle={() => {}} showPay={false} />))
    expect(closed).not.toMatch(/Driver Marcus Rolle|No driver yet/)
    const open = page(renderToStaticMarkup(<TripCard t={t} open onToggle={() => {}} showPay={false} />))
    expect(open).not.toMatch(/Flight departs|Pickup we set|Pickup now|changed by/)
    expect(open).toContain('This is the pickup time the guest requested.')
    const tourCard = page(renderToStaticMarkup(<TourCard t={tour(null)} open={false} onToggle={() => {}} mode="driver" />))
    expect(tourCard).not.toContain('No driver yet')
  })

  test('the card renders byte for byte the same with or without the fleet-only fields', () => {
    const plain = driverTrip(booking(RT), { withPay: false })!
    const withTimes = { ...plain, times: rideTimes(booking(RT).booking_items[0], edits) }
    for (const open of [false, true]) {
      expect(renderToStaticMarkup(<TripCard t={withTimes} open={open} onToggle={() => {}} showPay={false} />))
        .toBe(renderToStaticMarkup(<TripCard t={plain} open={open} onToggle={() => {}} showPay={false} />))
    }
    expect(renderToStaticMarkup(<DriverDashboard trips={[withTimes]} driverLabel="Marcus" role="driver" showPay={false} />))
      .toBe(renderToStaticMarkup(<DriverDashboard trips={[plain]} driverLabel="Marcus" role="driver" showPay={false} />))
  })
})

const adminRow = (over: Record<string, unknown> = {}) => ({
  id: 'b0000000-0000-4000-8000-000000000001', booking_type: 'transfer', status: 'paid', currency: 'usd', total_paid: 194,
  paid_at: '2026-11-20T15:00:00.000Z', created_at: '2026-11-20T14:55:00.000Z', first_name: 'Guest', last_name: 'Example',
  driver_name: 'Marcus Rolle',
  booking_items: [{ item_type: 'transfer', hotel: 'Grand Hyatt Baha Mar', airport: 'NAS', trip_type: 'one_way', passengers: 2, arrival_at: '2099-12-01T14:30:00+00:00', arrival_flight: 'AA1234' }],
  ...over,
})
const adminCard = (b: Record<string, unknown>, variant: 'paid' | 'abandoned' = 'paid') => renderToStaticMarkup(<BookingCard b={b} variant={variant} open={false} onToggle={() => {}} />)

describe('the admin bookings card names the driver on the closed card', () => {
  test('a paid ride: the driver by name, inside the header button\'s description', () => {
    const html = adminCard(adminRow())
    const head = html.match(/<button[^>]*class="adm-bk-head"[\s\S]*?<\/button>/)?.[0] ?? ''
    expect(page(head)).toContain('Driver Marcus Rolle')
    const driverId = head.match(/<span id="([^"]+)" class="adm-bk-drv"/)?.[1]
    expect(driverId).toBeTruthy()
    expect(head).toMatch(new RegExp(`aria-describedby="[^"]*${driverId!.replace(/[:]/g, '\\$&')}[^"]*"`))
  })

  test('a paid tour with no driver: the warning badge', () => {
    const html = adminCard(adminRow({ booking_type: 'tour', driver_name: '  ', booking_items: [{ title: 'Nassau Sightseeing Tour', destination: 'Nassau', date: '2099-12-02', travelers: 2, price_per_person: 90 }] }))
    expect(html).toContain('<span class="adm-badge adm-badge--warn">No driver yet</span>')
  })

  test('nothing for a refunded booking or an abandoned cart', () => {
    for (const html of [adminCard(adminRow({ status: 'refunded' })), adminCard(adminRow({ status: 'pending' }), 'abandoned')]) {
      expect(page(html)).not.toMatch(/Driver Marcus Rolle|No driver yet/)
      expect(html).not.toContain('adm-bk-drv')
    }
  })
})

describe('the next-up card names the driver when asked', () => {
  const rows = [adminRow(), adminRow({ id: 'b0000000-0000-4000-8000-000000000002', driver_name: null, booking_items: [{ item_type: 'transfer', hotel: 'Grand Hyatt Baha Mar', airport: 'NAS', trip_type: 'one_way', passengers: 2, arrival_at: '2099-11-30T09:00:00+00:00' }] })]
  const events = scheduleFromBookings(rows)
  const drivers = new Map(rows.map((r) => [r.id, typeof r.driver_name === 'string' && r.driver_name.trim() ? r.driver_name.trim() : null]))

  test('the next ride has no driver yet: said in the warning style', () => {
    const html = renderToStaticMarkup(<NextUp events={events} driverOf={(e) => drivers.get(e.bookingId)} />)
    expect(html).toContain('<p class="cal-next-driver"><span class="cal-next-nodriver">No driver yet</span></p>')
  })

  test('a named driver, and nothing at all for a caller that does not ask', () => {
    const named = renderToStaticMarkup(<NextUp events={events.filter((e) => e.bookingId === rows[0].id)} driverOf={(e) => drivers.get(e.bookingId)} />)
    expect(named).toContain('<p class="cal-next-driver">Driver <strong>Marcus Rolle</strong></p>')
    expect(renderToStaticMarkup(<NextUp events={events} />)).not.toContain('cal-next-driver')
  })
})

describe('the dispatch page reads the ride\'s times', () => {
  const b = {
    id: '1a2b3c4d-0000-4000-8000-000000000000', status: 'paid', booking_type: 'transfer',
    first_name: 'Ana', last_name: 'Example', phone: '+1 305 555 0101',
    subtotal: 140, booking_fee: 21, total_paid: 161, dispatch: {},
    driver_name: 'Marcus Rolle', driver_phone: '+1 242 555 0199', driver_vehicle: null, driver_plate: null,
    booking_items: [{
      item_type: 'transfer', hotel: 'Sandals Bahamas Nassau', airport: 'NAS', trip_type: 'round_trip', passengers: 2,
      arrival_flight: 'WS2702', arrival_at: '2099-02-01T17:20:00+00:00', arrival_booked_at: '2099-02-01T16:05:00+00:00',
      departure_flight: 'WS2703', departure_at: '2099-02-08T09:30:00+00:00', departure_flight_at: '2099-02-08T13:00:00+00:00',
      departure_pickup_calculated_at: '2099-02-08T09:30:00+00:00', departure_pickup_booked_at: '2099-02-08T09:30:00+00:00',
    }],
  }
  const times = rideTimes(b.booking_items[0], { arrival: { by: 'MAPL Tours Bahamas', savedAt: '2099-01-31T20:00:00Z', to: '2099-02-01T17:20:00+00:00' } })

  test('as the guest gave them, and a landing changed by the office, named in full', () => {
    const t = page(renderToStaticMarkup(<DispatchConsole booking={b} stripeFee={null} rideTimes={times} />))
    expect(t).toContain('Landing booked: 4:05 PM (from the guest)')
    expect(t).toContain('Landing now 5:20 PM, changed by MAPL Tours Bahamas, Jan 31')
    expect(t).toContain('Flight departs 1:00 PM (from the guest)')
    expect(t).toContain('Pickup we set: 9:30 AM')
    expect(t).toContain('Check the pickup against the flight below.')
    expect(t).not.toContain('This is the pickup time the guest requested.')
  })

  test('with nothing on record (a ride booked before 046), the console says the guest asked for the time', () => {
    const plain = { ...b, booking_items: [{ ...b.booking_items[0], arrival_booked_at: null, departure_flight_at: null, departure_pickup_calculated_at: null, departure_pickup_booked_at: null }] }
    const html = renderToStaticMarkup(<DispatchConsole booking={plain} stripeFee={null} rideTimes={rideTimes(plain.booking_items[0])} />)
    expect(html).toBe(renderToStaticMarkup(<DispatchConsole booking={plain} stripeFee={null} />))
    expect(page(html)).toContain('This is the pickup time the guest requested. Check it against the flight below.')
  })
})
