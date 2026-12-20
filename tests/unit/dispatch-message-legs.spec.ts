import { describe, test, expect } from 'vitest'
import { moneyBlock, msgCustomerConfirmation, msgCustomerFollowup, msgDriverReminder, msgDriverRequest, msgFlightDetailsRequest, msgReviewRequest, type Bk } from '../../lib/dispatch'
import { BRAND, CONTACT_EMAIL } from '../../lib/region'

/**
 * The messages the operator pastes into WhatsApp must describe the ride the
 * guest actually booked.
 *
 * Both builders once printed an ARRIVAL block for every transfer ("Pick up:
 * the airport") and only added the DEPARTURE block for a round trip. For a
 * one-way hotel-to-airport ride the driver was told to collect the guest at
 * the airport on a date of "-", the departure never appeared, and the guest's
 * own copy promised a driver at arrivals.
 */

// The ride names its airport as a map or a calendar reads it (lib/airports airportPlace).
const AIRPORT = 'Lynden Pindling International Airport (NAS), Nassau, The Bahamas'

const booking = (item: Record<string, unknown>): Bk => ({
  id: '1a2b3c4d-0000-0000-0000-000000000000',
  first_name: 'Ada',
  last_name: 'Lovelace',
  phone: '+1 555 0100',
  country: 'US',
  subtotal: 100,
  booking_fee: 26,
  total_paid: 126,
  driver_name: 'Marcus Rolle',
  driver_phone: '+1 242 555 0142',
  driver_vehicle: 'Toyota HiAce, white',
  driver_plate: 'TN 142',
  booking_items: [{ hotel: 'Grand Hyatt Baha Mar', airport: 'NAS', zone: 'NAS:cable-beach', passengers: 2, price_per_person: 126, ...item }],
})

const departureOnly = booking({
  trip_type: 'one_way', departure_at: '2026-09-20T14:30:00+00:00', departure_flight: 'VS0166',
})
const arrivalOnly = booking({
  trip_type: 'one_way', arrival_at: '2026-09-20T21:05:00+00:00', arrival_flight: 'VS0165',
})
const roundTrip = booking({
  trip_type: 'round_trip',
  arrival_at: '2026-09-20T21:05:00+00:00', arrival_flight: 'VS0165',
  departure_at: '2026-09-27T14:30:00+00:00', departure_flight: 'VS0166',
})

// Recent ICU puts a narrow no-break space before "PM"; read it as a plain space.
const norm = (s: string) => s.replace(/[\u202f\u00a0]/g, ' ')
const driverMsg = (b: Bk) => norm(msgDriverRequest(b, moneyBlock(b, null)))
const customerMsg = (b: Bk) => norm(msgCustomerConfirmation(b))

describe('the driver request', () => {
  test('a hotel-to-airport one-way sends the driver to the hotel, not the airport', () => {
    const m = driverMsg(departureOnly)
    expect(m).toContain('DEPARTURE')
    expect(m).toContain('Pick up: Grand Hyatt Baha Mar')
    expect(m).toContain(`Drop-off: ${AIRPORT}`)
    expect(m).toContain('Date: Sunday, September 20, 2026')
    expect(m).toContain('Hotel pickup: 2:30 PM Nassau time')
    expect(m).toContain('Departure flight: VS0166')
    expect(m).not.toContain('ARRIVAL')
    expect(m).not.toContain('Flight lands')
    expect(m).not.toContain(`Pick up: ${AIRPORT}`)
    expect(m).not.toContain('Date: -')
  })

  test('an airport-to-hotel one-way carries the arrival alone', () => {
    const m = driverMsg(arrivalOnly)
    expect(m).toContain('ARRIVAL')
    expect(m).toContain(`Pick up: ${AIRPORT}`)
    expect(m).toContain('Drop-off: Grand Hyatt Baha Mar')
    expect(m).toContain('Flight lands: 9:05 PM Nassau time (flight VS0165)')
    expect(m).not.toContain('DEPARTURE')
  })

  test('a round trip carries both legs, paid per leg', () => {
    const m = driverMsg(roundTrip)
    expect(m).toContain('ARRIVAL')
    expect(m).toContain('DEPARTURE')
    expect(m).toContain('Hotel pickup: 2:30 PM Nassau time')
    expect(m).toContain('per leg')
  })
})

describe(`every message names the brand in full ("${BRAND}", never "MAPL Tours" alone)`, () => {
  const BARE = /MAPL Tours(?! Bahamas)/
  const shapes: Array<[string, Bk]> = [
    ['a hotel-to-airport one-way', departureOnly],
    ['an airport-to-hotel one-way', arrivalOnly],
    ['a round trip', roundTrip],
  ]

  test.each(shapes)('the customer message for %s', (_name, b) => {
    const m = customerMsg(b)
    expect(m).toContain(`Your ${BRAND} airport transfer is confirmed.`)
    expect(m).toContain(`contact ${BRAND} at ${CONTACT_EMAIL} right away.`)
    expect(m).not.toMatch(BARE)
  })

  test.each(shapes)('the driver request for %s', (_name, b) => {
    const m = driverMsg(b)
    expect(m.split('\n')[0]).toBe(`${BRAND} - NEW TRANSFER REQUEST`)
    expect(m).not.toMatch(BARE)
  })

  test('the reminder, the flight request, the follow-up and the review request too, each about this country', () => {
    const reminder = norm(msgDriverReminder(roundTrip, 'arrival'))
    expect(reminder.split('\n')[0]).toBe(`${BRAND} - TRANSFER REMINDER`)
    expect(reminder).toContain('Time: 9:05 PM Nassau time')
    expect(msgFlightDetailsRequest(roundTrip)).toContain('your upcoming trip to The Bahamas')
    expect(msgCustomerFollowup(roundTrip)).toBe(`Hi Ada. We hope you arrived safely and are enjoying The Bahamas. Thank you for choosing ${BRAND}.`)
    expect(msgReviewRequest(roundTrip)).toMatch(new RegExp(`^Thank you for choosing ${BRAND}, Ada\\.`))
    for (const m of [reminder, msgFlightDetailsRequest(roundTrip), msgCustomerFollowup(roundTrip), msgReviewRequest(roundTrip)]) {
      expect(m).not.toMatch(BARE)
      expect(m).not.toMatch(/the The|Dominican|Jamaica|[—–]/)
    }
  })
})

describe('the customer confirmation message', () => {
  test('a hotel-to-airport one-way promises a pickup at the hotel, not a driver at arrivals', () => {
    const m = customerMsg(departureOnly)
    expect(m).toContain('DEPARTURE')
    expect(m).toContain('Pick up: Grand Hyatt Baha Mar')
    expect(m).toContain(`Drop-off: ${AIRPORT}`)
    expect(m).toContain('Hotel pickup: 2:30 PM Nassau time')
    expect(m).toContain('Your driver will pick you up at your hotel and take you to Lynden Pindling International Airport (NAS).')
    expect(m).toContain(`If you have any difficulty finding your driver, contact ${BRAND} at ${CONTACT_EMAIL} right away.`)
    expect(m).toContain('Driver: Marcus Rolle')
    expect(m).not.toContain('ARRIVAL')
    expect(m).not.toContain('at arrivals')
    expect(m).not.toContain('clearing customs')
    expect(m).not.toContain('Flight lands')
  })

  test('an airport-to-hotel one-way promises the driver at arrivals with the name, and no sign', () => {
    const m = customerMsg(arrivalOnly)
    expect(m).toContain('ARRIVAL')
    // Nobody has confirmed a sign, so none is promised (lib/airport-transfers-content says the same on the page).
    expect(m).toContain('Your driver will be waiting at arrivals with your name.')
    expect(m).not.toMatch(/\bsign\b/)
    expect(m).toContain('after clearing customs')
    expect(m).not.toContain('DEPARTURE')
  })

  test('a round trip keeps the arrival promise and lists the departure', () => {
    const m = customerMsg(roundTrip)
    expect(m).toContain('ARRIVAL')
    expect(m).toContain('DEPARTURE')
    expect(m).toContain('Your driver will be waiting at arrivals with your name.')
    expect(m).not.toContain('pick you up at your hotel')
  })
})

describe('a ride to or from the cruise port is never called a hotel', () => {
  const port = (item: Record<string, unknown>) => booking({ hotel: 'Nassau Cruise Port (Prince George Wharf)', zone: 'NAS:cruise-port', ...item })

  test('off the ship and to the airport: the pickup is the port\'s, in both messages', () => {
    const b = port({ trip_type: 'one_way', departure_at: '2026-09-20T08:30:00+00:00', departure_flight: 'AA0166' })
    expect(driverMsg(b)).toContain('Port pickup: 8:30 AM Nassau time (time requested by the guest)')
    expect(customerMsg(b)).toContain('Port pickup: 8:30 AM Nassau time')
    expect(customerMsg(b)).toContain('Your driver will pick you up outside the port and take you to Lynden Pindling International Airport (NAS).')
    for (const m of [driverMsg(b), customerMsg(b)]) expect(m).not.toMatch(/hotel/i)
  })

  test('from the airport to the ship and back', () => {
    const b = port({ trip_type: 'round_trip', arrival_at: '2026-09-20T09:05:00+00:00', arrival_flight: 'AA0165', departure_at: '2026-09-27T08:30:00+00:00', departure_flight: 'AA0166' })
    expect(customerMsg(b)).toContain('Drop-off: Nassau Cruise Port (Prince George Wharf)')
    expect(customerMsg(b)).toContain('Port pickup: 8:30 AM Nassau time')
    for (const m of [driverMsg(b), customerMsg(b)]) expect(m).not.toMatch(/hotel/i)
  })
})

/**
 * A ride's airport is the one it was booked from, read from the stored
 * booking_items.airport, or from its zone ("NAS:cable-beach") when a row has
 * no airport column (lib/airports).
 */
describe("each message names the ride's own airport", () => {
  test('a stored row without its airport column reads it from its zone', () => {
    const b = booking({ airport: undefined, zone: 'NAS:paradise-island', hotel: 'The Coral at Atlantis', trip_type: 'one_way', arrival_at: '2026-09-20T21:05:00+00:00', arrival_flight: 'VS0165' })
    expect(driverMsg(b)).toContain(`Pick up: ${AIRPORT}`)
    expect(customerMsg(b)).toContain('Drop-off: The Coral at Atlantis')
  })

  test('an airport we do not serve is never printed as ours, nor is a sister site\'s', () => {
    for (const b of [departureOnly, arrivalOnly, roundTrip]) for (const m of [driverMsg(b), customerMsg(b)]) expect(m).not.toMatch(/Gregorio Luperón|\bPOP\b|Puerto Plata|Sangster|\bMBJ\b|Jamaica|Dominican/)
  })
})
