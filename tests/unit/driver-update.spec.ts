import { describe, test, expect } from 'vitest'
import { render } from '@react-email/render'
import DriverUpdate from '@/emails/DriverUpdate'
import {
  airportLine, buildDriverUpdate, buildProblem, flightLabel, guestSendProblem, localDateKey, legsOf, toldBefore, whenWords,
} from '@/lib/driver-update'
import { airportLine as dayofAirportLine, localDateKey as dayofLocalDateKey } from '@/lib/dayof'
import { AIRPORT_CODES } from '@/lib/airports'
import { parseDriverFields, aVehicle, bookingDriverColumns, bookingHasDriver, type Driver } from '@/lib/drivers'

/**
 * The driver-update email (lib/driver-update.ts). The owner's rule: "the
 * information on the email should be perfect." So every line is read here
 * against the booking it came from: the day, the time, the flight, the
 * places, the party, the driver, the van, the plate and the number, and the
 * one sentence that may only be said when it is true ("This replaces the
 * driver and vehicle we sent you earlier").
 *
 * Made-up guest and drivers, on a ride to a hotel and on one to the cruise port.
 */

const HOUR = 3_600_000
/** 8:35 AM in Nassau on Wednesday, November 18 2026: 13:35 UTC, five hours ahead since November 1. */
const NOW = Date.parse('2026-11-18T13:35:00Z')

const driver = (over: Partial<Driver> = {}): Driver => ({
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Marcus Rolle', whatsapp: '+1 242 555-0100', vehicle: 'Toyota HiAce', colour: 'silver', plate: 'TN 123',
  email: null, active: true, ...over,
})

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function booking(over: Record<string, any> = {}, item: Record<string, any> = {}) {
  return {
    id: 'abcd1234-6c73-444e-83c6-1f79f15a59d1',
    booking_type: 'transfer', status: 'paid', email: 'guest@example.com', first_name: 'Ana',
    driver_name: 'Dwayne Moss', driver_phone: '+1 242 555 0142', driver_vehicle: 'Honda Odyssey van, white', driver_plate: 'TN 142',
    dispatch: { dayof_arrival_sent: '2026-11-18T06:00:54.936Z' },
    booking_items: [{
      hotel: 'Grand Hyatt Baha Mar', airport: 'NAS', zone: 'NAS:cable-beach', trip_type: 'round_trip', passengers: 2,
      // Local wall clock carrying a Z: lands 1:09 PM, hotel pickup 4:22 PM a week later.
      arrival_at: '2026-11-18T13:09:00+00:00', arrival_flight: '521',
      departure_at: '2026-11-25T16:22:00+00:00', departure_flight: '922',
      ...item,
    }],
    ...over,
  }
}
/** The same ride to the cruise port, for a guest joining a ship and coming off it a week later. */
const portBooking = (over: Record<string, unknown> = {}) => booking(over, { hotel: 'Nassau Cruise Port (Prince George Wharf)', zone: 'NAS:cruise-port' })

const textOf = async (b: ReturnType<typeof booking>, leg: 'arrival' | 'departure', d = driver(), now = NOW) => {
  const { subject, props } = buildDriverUpdate(b, leg, d, now)
  const el = DriverUpdate(props)
  return { subject, props, html: await render(el), text: await render(el, { plainText: true }) }
}

describe('the arrival email, line by line', () => {
  test('a guest who was sent a driver is told this one replaces them', async () => {
    const { subject, props } = await textOf(booking(), 'arrival')
    expect(subject).toBe('Your driver today: Marcus Rolle, silver Toyota HiAce (MAPL-ABCD1234)')
    expect(props.preheader).toBe('Your driver today is Marcus Rolle, silver Toyota HiAce, plate TN 123 · MAPL-ABCD1234')
    expect(props.eyebrow).toBe('Today · Driver update')
    expect(props.headline).toBe('A new driver for your arrival today.')
    // With the guest's name, and no more than our partner has told us: never "holding a sign".
    expect(props.lead).toBe('Marcus Rolle will be waiting at arrivals with your name. This replaces the driver and vehicle we sent you earlier. Everything else about your pickup stays the same.')
    expect(props.bookingRef).toBe('MAPL-ABCD1234')
    expect(props.driver).toEqual({ name: 'Marcus Rolle', vehicle: 'Toyota HiAce, silver', plate: 'TN 123', whatsapp: '+1 242 555-0100', whatsappLink: 'https://wa.me/12425550100' })
    expect(props.tripTitle).toBe('Your pickup')
    expect(props.tripRows).toEqual([
      { label: 'Flight lands', value: 'Wednesday, November 18, 1:09 PM Nassau time' },
      { label: 'Flight', value: '521' },
      { label: 'Pick up', value: 'Lynden Pindling International Airport (NAS), Nassau' },
      { label: 'Drop off', value: 'Grand Hyatt Baha Mar' },
      { label: 'Passengers', value: '2' },
    ])
    expect(props.stepsTitle).toBe('When you land')
    expect(props.steps.map((s) => s.map((p) => p.t).join(''))).toEqual([
      'Clear immigration, pick up your bags and go through customs. No rush, we are tracking the flight.',
      'Walk out through the arrivals doors.',
      'Marcus is waiting there with your name.',
      'If you do not see each other within a few minutes, message the WhatsApp number above, or reply to this email and we will call Marcus for you.',
    ])
    // These words are bold, and are what a party member's copy swaps for the booker's name (lib/travel-party).
    expect(props.steps[2].find((p) => p.b)?.t).toBe('your name')
    expect(props.notes).toEqual([
      'We will confirm your driver for the ride back to the airport on November 25 closer to the day.',
      'Anything at all, reply to this email or write to contact@mapltoursbahamas.com and a person will answer. Booking reference MAPL-ABCD1234.',
    ])
  })

  test('a guest never sent a driver is introduced to this one, with no talk of a change', async () => {
    const { subject, props } = await textOf(booking({ dispatch: {} }), 'arrival')
    expect(props.headline).toBe('Your driver for your arrival today.')
    expect(props.lead).toBe('Marcus Rolle will be waiting at arrivals with your name.')
    expect(subject).toBe('Your driver today: Marcus Rolle, silver Toyota HiAce (MAPL-ABCD1234)')
  })

  test('a one-way arrival has no ride-back sentence, and no flight number means no tracking claim and no flight row', async () => {
    const { props } = await textOf(booking({}, { trip_type: 'one_way', departure_at: null, arrival_flight: null }), 'arrival')
    expect(props.notes).toHaveLength(1)
    expect(props.tripRows.map((r) => r.label)).toEqual(['Flight lands', 'Pick up', 'Drop off', 'Passengers'])
    expect(props.steps[0][0].t).toBe('Clear immigration, pick up your bags and go through customs. No rush.')
  })

  test('the party size is the booking\'s', async () => {
    const { props } = await textOf(booking({}, { passengers: 5 }), 'arrival')
    expect(props.tripRows.find((r) => r.label === 'Passengers')?.value).toBe('5')
  })
})

describe('the ride to the airport, line by line', () => {
  const sevenDaysOn = Date.parse('2026-11-25T13:00:00Z') // 8 AM in Nassau, the day of the 4:22 PM pickup
  test('says the hotel pickup, the vehicle and plate, in the approved order', async () => {
    const { subject, props } = await textOf(booking(), 'departure', driver(), sevenDaysOn)
    expect(subject).toBe('Your ride to the airport today: Marcus Rolle, silver Toyota HiAce (MAPL-ABCD1234)')
    expect(props.headline).toBe('A new driver for your ride to the airport today.')
    expect(props.lead).toBe('Marcus Rolle will pick you up at your hotel at 4:22 PM in a silver Toyota HiAce, and take you to Lynden Pindling International Airport for your flight. This replaces the driver and vehicle we sent you earlier. Everything else about your pickup stays the same.')
    expect(props.tripTitle).toBe('Your departure')
    expect(props.tripRows).toEqual([
      { label: 'Hotel pickup', value: 'Wednesday, November 25, 4:22 PM Nassau time' },
      { label: 'Pick up', value: 'Grand Hyatt Baha Mar' },
      { label: 'Drop off', value: 'Lynden Pindling International Airport (NAS), Nassau' },
      { label: 'Flight', value: '922' },
      { label: 'Passengers', value: '2' },
    ])
    expect(props.stepsTitle).toBe('Before you go')
    expect(props.steps.map((s) => s.map((p) => p.t).join(''))).toEqual([
      'Be in the lobby a few minutes before the pickup time above.',
      'Marcus will be waiting in a silver Toyota HiAce, plate TN 123.',
      'Flights to the United States clear US customs in Nassau, before you board, so the airport asks for 3 hours.',
      'If anything changes with your flight or your plans, message the WhatsApp number above or reply to this email, and we will let Marcus know.',
    ])
    expect(props.notes).toHaveLength(1)
  })

  test('sent days ahead, it names the day, and "an" goes before a vowel', async () => {
    const { subject, props } = await textOf(booking(), 'departure', driver({ colour: 'orange' }), NOW)
    expect(subject).toBe('Your ride to the airport on Wednesday, November 25: Marcus Rolle, orange Toyota HiAce (MAPL-ABCD1234)')
    expect(props.headline).toBe('A new driver for your ride to the airport on Wednesday, November 25.')
    // Named once above the fold, once in the card: the eyebrow and the lead do not repeat it.
    expect(props.eyebrow).toBe('Driver update')
    expect(props.lead.startsWith('Marcus Rolle will pick you up at your hotel at 4:22 PM in an orange Toyota HiAce,')).toBe(true)
    expect(props.tripRows[0]).toEqual({ label: 'Hotel pickup', value: 'Wednesday, November 25, 4:22 PM Nassau time' })
  })

  test('from the cruise port, it says the port, and no hotel or lobby anywhere', async () => {
    const home = await textOf(portBooking(), 'departure', driver(), sevenDaysOn)
    expect(home.props.lead).toBe('Marcus Rolle will pick you up at the cruise port at 4:22 PM in a silver Toyota HiAce, and take you to Lynden Pindling International Airport for your flight. This replaces the driver and vehicle we sent you earlier. Everything else about your pickup stays the same.')
    expect(home.props.tripRows.slice(0, 2)).toEqual([
      { label: 'Port pickup', value: 'Wednesday, November 25, 4:22 PM Nassau time' },
      { label: 'Pick up', value: 'Nassau Cruise Port (Prince George Wharf)' },
    ])
    expect(home.props.steps[0][0].t).toBe('Be ready a few minutes before the pickup time above.')
    const lands = await textOf(portBooking(), 'arrival')
    expect(lands.props.tripRows.find((r) => r.label === 'Drop off')?.value).toBe('Nassau Cruise Port (Prince George Wharf)')
    for (const t of [home.text, lands.text]) expect(t).not.toMatch(/hotel|lobby/i)
  })

  test('the arrival day-of email counts as being told, for the ride back too', () => {
    expect(toldBefore(booking({ dispatch: { dayof_arrival_sent: 'x' } }), 'departure')).toBe(true)
    expect(toldBefore(booking({ dispatch: {} }), 'departure')).toBe(false)
  })
})

describe('when it is said to be', () => {
  test('today, tomorrow, a named day, and tonight for a flight met after midnight (local calendar)', () => {
    expect(whenWords('2026-11-18T13:09:00Z', NOW)).toEqual({ inline: 'today', eyebrow: 'Today' })
    expect(whenWords('2026-11-19T07:00:00Z', NOW)).toEqual({ inline: 'tomorrow', eyebrow: 'Tomorrow' })
    expect(whenWords('2026-11-25T16:22:00Z', NOW)).toEqual({ inline: 'on Wednesday, November 25', eyebrow: '' })
    // 12:30 AM Thursday in Nassau, meeting a flight that landed at 11:40 PM Wednesday.
    expect(whenWords('2026-11-18T23:40:00Z', Date.parse('2026-11-19T05:30:00Z'))).toEqual({ inline: 'tonight', eyebrow: 'Tonight' })
  })
  test('at 11 PM local time it is still that day (UTC has already moved on)', () => {
    const elevenPm = Date.parse('2026-11-19T04:00:00Z') // 11 PM Wednesday in Nassau, in winter
    expect(whenWords('2026-11-18T23:50:00Z', elevenPm).inline).toBe('today')
    expect(whenWords('2026-11-19T06:00:00Z', elevenPm).inline).toBe('tomorrow')
    // In summer 11 PM is 03:00 UTC, and 04:00 UTC is already midnight.
    expect(whenWords('2027-07-14T23:50:00Z', Date.parse('2027-07-15T03:00:00Z')).inline).toBe('today')
    expect(whenWords('2027-07-14T23:50:00Z', Date.parse('2027-07-15T04:00:00Z')).inline).toBe('tonight')
  })
  test('the same airport and the same calendar as the day-of email', () => {
    // One wording of a ride's airport for both emails (lib/airports airportLine).
    expect(airportLine).toBe(dayofAirportLine)
    for (const c of AIRPORT_CODES) expect(airportLine(c)).toBe(dayofAirportLine(c))
    expect(airportLine('NAS')).toBe('Lynden Pindling International Airport (NAS), Nassau')
    for (const t of [NOW, NOW + 11 * HOUR, NOW + 15 * HOUR, Date.parse('2026-12-31T04:59:00Z')]) expect(localDateKey(t)).toBe(dayofLocalDateKey(t))
  })
})

describe('the facts it may print', () => {
  test('flight numbers are tidied, never invented', () => {
    expect(flightLabel('aa1311')).toBe('AA 1311')
    expect(flightLabel('B6 123')).toBe('B6 123')
    expect(flightLabel('WN272')).toBe('WN 272')
    expect(flightLabel('521')).toBe('521')
    expect(flightLabel('  ')).toBeNull()
    expect(flightLabel(null)).toBeNull()
  })

  test('the rendered email holds every fact and breaks no copy rule', async () => {
    for (const [b, leg, now] of [[booking(), 'arrival', NOW], [booking({ dispatch: {} }), 'arrival', NOW], [booking(), 'departure', NOW]] as const) {
      const { html, text, props } = await textOf(b, leg, driver(), now)
      for (const fact of ['Marcus Rolle', 'Toyota HiAce, silver', 'TN 123', '+1 242 555-0100', 'Grand Hyatt Baha Mar', 'Lynden Pindling International Airport (NAS), Nassau', 'MAPL-ABCD1234', props.tripRows[0].value]) {
        expect(text).toContain(fact)
      }
      expect(html).toContain('href="https://wa.me/12425550100"')
      expect(text + html).not.toMatch(/[–—]/)
      expect(text.replace(/MAPL Tours Bahamas/g, '')).not.toMatch(/MAPL Tours/)
      expect(text + html).not.toMatch(/Dominican|Jamaica|mapltoursdr/i)
      expect(text).not.toMatch(/holding|on a sign|a sign with|air.?condition|\bguide\b/i)
      expect(text).not.toMatch(/collect you|undefined|null|NaN|\[object/i)
      expect(text).not.toMatch(/[→←⇒]/)
    }
  })
})

describe('when it may not be written or sent', () => {
  test('the booking must have the ride, a hotel and a party', () => {
    expect(buildProblem(booking(), 'arrival', driver())).toBeNull()
    expect(buildProblem(booking({}, { trip_type: 'one_way', departure_at: '2026-11-25T16:22:00Z' }), 'departure', driver())).toBe('This booking has no ride to the airport.')
    expect(buildProblem(booking({}, { hotel: '', destination: '' }), 'arrival', driver())).toMatch(/no hotel/)
    expect(buildProblem(booking({ booking_type: 'tour' }), 'arrival', driver())).toMatch(/not an airport transfer/)
  })
  test('the driver must be chosen, working and complete', () => {
    expect(buildProblem(booking(), 'arrival', null)).toBe('Choose a driver.')
    expect(buildProblem(booking(), 'arrival', driver({ active: false }))).toMatch(/retired/)
    expect(buildProblem(booking(), 'arrival', driver({ plate: '' }))).toMatch(/missing a detail/)
  })
  test('the guest gets it only while paid, with an email, and before the ride is over', () => {
    expect(guestSendProblem(booking(), 'arrival', driver(), NOW)).toBeNull()
    expect(guestSendProblem(booking({ status: 'refunded' }), 'arrival', driver(), NOW)).toMatch(/not paid/)
    expect(guestSendProblem(booking({ email: null }), 'arrival', driver(), NOW)).toMatch(/no email/)
    // Landed 1:09 PM in Nassau (18:09 UTC in winter): still useful until 3:09 PM, not after.
    expect(guestSendProblem(booking(), 'arrival', driver(), Date.parse('2026-11-18T20:08:00Z'))).toBeNull()
    expect(guestSendProblem(booking(), 'arrival', driver(), Date.parse('2026-11-18T20:10:00Z'))).toMatch(/arrival is over/)
    // The ride to the airport: until its pickup time, 4:22 PM in Nassau (21:22 UTC).
    expect(guestSendProblem(booking(), 'departure', driver(), Date.parse('2026-11-25T21:21:00Z'))).toBeNull()
    expect(guestSendProblem(booking(), 'departure', driver(), Date.parse('2026-11-25T21:23:00Z'))).toMatch(/pickup time has passed/)
    // The same clock in July is an hour nearer UTC: 1:09 PM is 17:09 UTC.
    const july = booking({}, { arrival_at: '2027-07-14T13:09:00+00:00', departure_at: '2027-07-21T16:22:00+00:00' })
    expect(guestSendProblem(july, 'arrival', driver(), Date.parse('2027-07-14T19:08:00Z'))).toBeNull()
    expect(guestSendProblem(july, 'arrival', driver(), Date.parse('2027-07-14T19:10:00Z'))).toMatch(/arrival is over/)
    expect(guestSendProblem(july, 'departure', driver(), Date.parse('2027-07-21T20:21:00Z'))).toBeNull()
    expect(guestSendProblem(july, 'departure', driver(), Date.parse('2027-07-21T20:23:00Z'))).toMatch(/pickup time has passed/)
  })
})

describe('which rides a booking has', () => {
  test('round trip, arrival only, airport only', () => {
    expect(legsOf(booking())).toEqual(['arrival', 'departure'])
    expect(legsOf(booking({}, { trip_type: 'one_way', departure_at: '2026-11-25T16:22:00Z' }))).toEqual(['arrival'])
    expect(legsOf(booking({}, { trip_type: 'one_way', arrival_at: null }))).toEqual(['departure'])
    expect(legsOf(booking({ booking_items: [] }))).toEqual([])
  })
})

describe('a saved driver', () => {
  test('is tidied once: spaces, colour in lower case, plate in capitals', () => {
    const r = parseDriverFields({ name: '  Marcus   Rolle ', whatsapp: '+1 242 555-0100', vehicle: 'Toyota  HiAce', colour: 'Silver', plate: 'tn 123', email: '' })
    expect(r).toEqual({ ok: true, fields: { name: 'Marcus Rolle', whatsapp: '+1 242 555-0100', vehicle: 'Toyota HiAce', colour: 'silver', plate: 'TN 123', email: null } })
  })
  test('refuses what a guest could not use', () => {
    const base = { name: 'Marcus Rolle', whatsapp: '+1 242 555-0100', vehicle: 'Toyota HiAce', colour: 'silver', plate: 'TN 123' }
    expect(parseDriverFields({ ...base, whatsapp: '242 555 0100' })).toMatchObject({ ok: false, field: 'whatsapp' })
    expect(parseDriverFields({ ...base, whatsapp: '+1 242' })).toMatchObject({ ok: false, field: 'whatsapp' })
    expect(parseDriverFields({ ...base, name: 'D' })).toMatchObject({ ok: false, field: 'name' })
    expect(parseDriverFields({ ...base, name: 'see https://x.co' })).toMatchObject({ ok: false, field: 'name' })
    expect(parseDriverFields({ ...base, colour: '#c0c0c0' })).toMatchObject({ ok: false, field: 'colour' })
    expect(parseDriverFields({ ...base, plate: '' })).toMatchObject({ ok: false, field: 'plate' })
    expect(parseDriverFields({ ...base, email: 'marcus@' })).toMatchObject({ ok: false, field: 'email' })
  })
  test('is written onto a booking the way the booking already stores a driver', () => {
    expect(bookingDriverColumns(driver({ name: 'Dwayne Moss', whatsapp: '+1 242 555 0142', vehicle: 'Honda Odyssey van', colour: 'white', plate: 'TN 142' })))
      .toEqual({ driver_name: 'Dwayne Moss', driver_phone: '+1 242 555 0142', driver_vehicle: 'Honda Odyssey van, white', driver_plate: 'TN 142' })
    expect(bookingHasDriver(booking(), driver({ name: 'Dwayne Moss', whatsapp: '+1 242 555 0142', vehicle: 'Honda Odyssey van', colour: 'white', plate: 'TN 142' }))).toBe(true)
    expect(aVehicle(driver())).toBe('a silver Toyota HiAce')
  })
})
