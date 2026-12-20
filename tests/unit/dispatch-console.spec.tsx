import { describe, test, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import DispatchConsole from '../../components/admin/DispatchConsole'
import { MIN_PICKUP_LEAD_MIN } from '../../lib/booking-window'
import { dayOfNoDriverKey } from '../../lib/dispatch'
import { BRAND } from '../../lib/region'

/**
 * The dispatch console as it first renders: the page outline, the workflow
 * ticks' names and states, the honest pickup-lead note (checkout's own
 * MIN_PICKUP_LEAD_MIN), what it says of a ride with no driver, and the way
 * back to this booking. The save behaviour (revert on failure, the payout
 * question) runs in the browser.
 */

const booking = {
  id: '1a2b3c4d-0000-4000-8000-000000000000', status: 'paid', booking_type: 'transfer',
  first_name: 'Ana', last_name: 'Example', phone: '+1 305 555 0101',
  subtotal: 140, booking_fee: 21, total_paid: 161, dispatch: { sent_to_driver: '2099-01-01T12:00:00Z' },
  driver_name: 'Marcus Rolle', driver_phone: '+1 242 555 0199', driver_vehicle: null, driver_plate: null,
  // A Cable Beach ride, whose pickup lead is the minimum, MIN_PICKUP_LEAD_MIN.
  booking_items: [{ item_type: 'transfer', hotel: 'Grand Hyatt Baha Mar', airport: 'NAS', zone: 'NAS:cable-beach', trip_type: 'round_trip', passengers: 2, arrival_flight: 'WS2702', arrival_at: '2099-02-01T16:05:00+00:00', departure_flight: 'WS2703', departure_at: '2099-02-08T09:30:00+00:00' }],
}
const html = renderToStaticMarkup(<DispatchConsole booking={booking} stripeFee={6.58} />)

describe('the dispatch console', () => {
  test('the cards are headings under the page heading', () => {
    expect(html).toMatch(/<h1[^>]*>Dispatch<\/h1>/)
    for (const t of ['Money', 'Trip (Nassau time)', 'Flight tracking', 'Driver + vehicle', 'Workflow']) expect(html).toContain(`>${t}</h2>`)
  })

  test('each tick is a 44px button named by its step, pressed when done', () => {
    expect(html).toMatch(/id="tick-sent_to_driver" class="adm-dsp-tick" aria-pressed="true" aria-label="Mark step \d+ not done: Send booking to the transport partner"/)
    expect(html).toMatch(/id="tick-paid_first" class="adm-dsp-tick" aria-pressed="false" aria-label="Mark step \d+ done: Pay driver/)
  })

  test('the pickup note states the lead checkout uses', () => {
    const h = Math.floor(MIN_PICKUP_LEAD_MIN / 60), m = MIN_PICKUP_LEAD_MIN % 60
    expect(html).toContain(`Checkout suggests a departure pickup ${h} h ${m} min before the flight`)
    // The clock the calendar events are on, named as Google names it.
    expect(html).toContain('Trip times are Nassau time exactly as the customer entered them; calendar events use the America/Nassau timezone')
  })

  test('the money card names the brand in full, and nothing on the page names a sister site', () => {
    expect(html).toContain(`${BRAND} keeps`)
    expect(html).not.toMatch(/Dominican|Jamaica|mapltoursdr|Santo_Domingo/)
  })

  test('a ride with no driver yet opens with empty fields and the partner\'s alert as its evidence', () => {
    const bare = { ...booking, dispatch: {}, driver_name: null, driver_phone: null, operator_email_sent_at: '2099-01-01T12:00:00Z', confirmation_email_sent_at: '2099-01-01T12:00:00Z' }
    const out = renderToStaticMarkup(<DispatchConsole booking={bare} stripeFee={6.58} />)
    expect(out).toContain('booking alert emailed to the partner')
    expect(out).toMatch(/id="tick-driver_confirmed" class="adm-dsp-tick" aria-pressed="false"/)
    expect(out).not.toMatch(/value="(null|undefined)"/)
  })

  test('a day-of email that went without a driver says so until a driver update has gone', () => {
    const note = 'This email went without a driver.'
    const render = (dispatch: Record<string, string>) => renderToStaticMarkup(<DispatchConsole booking={{ ...booking, dispatch }} stripeFee={6.58} />)
    const sent = { dayof_arrival_sent: '2099-02-01T12:00:00Z' }
    expect(render(sent)).not.toContain(note)
    const without = { ...sent, [dayOfNoDriverKey('arrival')]: sent.dayof_arrival_sent }
    expect(render(without)).toContain(note)
    expect(render({ ...without, driver_update_arrival_sent: '2099-02-01T13:00:00Z' })).not.toContain(note)
    // The marker alone, with no email sent, is nothing to say.
    expect(render({ [dayOfNoDriverKey('arrival')]: 'x' })).not.toContain(note)
  })

  test('the way back opens this booking in the bookings list', () => {
    expect(html).toContain('href="/admin/bookings?booking=1a2b3c4d-0000-4000-8000-000000000000"')
  })
})
