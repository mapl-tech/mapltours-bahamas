import { describe, test, expect } from 'vitest'
import { render } from '@react-email/render'
import TransferConfirmed from '../../emails/TransferConfirmed'
import TransferOperatorAlert from '../../emails/TransferOperatorAlert'
import OperatorBookingAlert from '../../emails/OperatorBookingAlert'

/**
 * A transfer email must say when the guest is picked up.
 *
 * The departure block used to be gated on `tripType === 'round_trip'`, so a
 * ONE-WAY hotel-to-airport ride rendered neither leg: the guest got a
 * confirmation with a price and a destination and no date, no time and no
 * flight number, and the operator alert dropped it the same way. Each leg is
 * now gated on its own timestamp, which is the only thing that decides
 * whether the leg exists.
 */

const strip = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ')

// A Cable Beach ride: the zone names the airport the ride meets and the area it serves.
const leg = {
  destination: 'Grand Hyatt Baha Mar',
  zone: 'NAS:cable-beach',
  passengers: 2,
  priceUsd: 27,
}
/** A ride whose town end is the cruise port, which has no hotel and no lobby. */
const portLeg = { ...leg, destination: 'Nassau Cruise Port (Prince George Wharf)', zone: 'NAS:cruise-port', priceUsd: 47 }

const guest = {
  bookingRef: 'MAPL-TEST', firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com',
  customerPhone: null, country: 'US', subtotal: null, bookingFee: null,
  totalPaid: 111, currency: 'USD', paidAt: null, specialRequests: null,
}

const ops = {
  bookingRef: 'MAPL-TEST', customerName: 'Ada Lovelace', customerEmail: 'ada@example.com',
  customerPhone: null, customerCountry: 'US', specialRequests: null,
  totalPaid: 111, currency: 'USD',
}

describe('a one-way hotel to airport transfer', () => {
  const oneWay = {
    ...leg,
    tripType: 'one_way' as const,
    arrivalFlight: null,
    arrivalAt: null,
    departureFlight: 'VS0166',
    departureAt: '2026-09-20T14:30:00+00:00',
  }

  test('the guest is told when they are picked up', async () => {
    const text = strip(await render(TransferConfirmed({ ...guest, transfers: [oneWay] } as never)))
    expect(text).toContain('Hotel pickup')
    expect(text).toContain('VS0166')
    // Stored as the local wall clock, so it must read back as 2:30 PM, in Nassau's name.
    expect(text).toMatch(/2:30\s?PM Nassau time/)
  })

  test('the driver is told the same thing', async () => {
    const text = strip(await render(TransferOperatorAlert({ ...ops, transfers: [oneWay] } as never)))
    expect(text).toContain('VS0166')
    expect(text).toMatch(/2:30\s?PM/)
  })
})

describe('the partner reads words, not our codes', () => {
  const ride = { ...leg, tripType: 'round_trip' as const, arrivalFlight: 'B6829', arrivalAt: '2027-01-06T21:15:00+00:00', departureFlight: 'B6830', departureAt: '2027-01-13T12:30:00+00:00' }
  test('where the ride goes, and what was paid however it was paid', async () => {
    const text = strip(await render(TransferOperatorAlert({ ...ops, transfers: [ride] } as never)))
    expect(text).toContain('Cable Beach & Baha Mar, from Nassau airport · Round-trip · 2 pax'.replace(' & ', ' '))
    // A ride that only goes to the airport says so, to the partner and to the guest alike.
    const home = { ...ride, tripType: 'one_way' as const, arrivalFlight: null, arrivalAt: null }
    for (const el of [TransferOperatorAlert({ ...ops, transfers: [home] } as never), TransferConfirmed({ ...guest, transfers: [home] } as never)]) {
      const t = strip(await render(el))
      expect(t).toContain('Cable Beach Baha Mar, to Nassau airport · One-way · 2 pa')
      expect(t).not.toContain('from Nassau airport')
    }
    expect(text).toContain('Total paid')
    // Never the zone's code, nor "captured via Stripe" over a total a gift card may have paid most of.
    for (const no of ['NAS:cable-beach', 'Zone ', 'via Stripe', 'payment_intent']) expect(text, no).not.toContain(no)
    const tour = strip(await render(OperatorBookingAlert({ ...ops, pickup: 'Sunrise Beach Club & Villas', dropoff: null, pickupTime: null, items: [{ title: 'Nassau Sightseeing Tour', destination: 'Nassau', date: '2026-12-29', travelers: 2, linePrice: 180 }] } as never)))
    expect(tour).toContain('Total paid')
    for (const no of ['via Stripe', 'payment_intent']) expect(tour, no).not.toContain(no)
  })
})

describe('a coupon on a transfer', () => {
  const ride = { ...leg, tripType: 'one_way' as const, arrivalFlight: 'VS0165', arrivalAt: '2026-09-20T21:05:00+00:00', departureFlight: null, departureAt: null }

  test('the guest sees the fare, the code and the total, never the driver split', async () => {
    const text = strip(await render(TransferConfirmed({ ...guest, totalPaid: 119.7, subtotal: 100, bookingFee: 26, couponCode: 'BAHAMAS5', couponDiscount: 6.3, transfers: [ride] } as never)))
    expect(text).toContain('Code BAHAMAS5')
    expect(text).toContain('6.30')
    expect(text).toContain('126.00')
    expect(text).not.toContain('Subtotal')
    expect(text).not.toContain('Service fee')
    expect(text).not.toContain('100.00')
  })

  test('without a code the summary is the total alone', async () => {
    const text = strip(await render(TransferConfirmed({ ...guest, totalPaid: 126, subtotal: 100, bookingFee: 26, transfers: [ride] } as never)))
    expect(text).not.toContain('Code ')
    expect(text).not.toContain('Subtotal')
    expect(text).not.toContain('100.00')
  })
})

describe('a one-way airport to hotel transfer', () => {
  const arrival = {
    ...leg,
    tripType: 'one_way' as const,
    arrivalFlight: 'VS0165',
    arrivalAt: '2026-09-20T21:05:00+00:00',
    departureFlight: null,
    departureAt: null,
  }

  test('still renders its own leg and nothing else', async () => {
    const text = strip(await render(TransferConfirmed({ ...guest, transfers: [arrival] } as never)))
    expect(text).toContain('VS0165')
    expect(text).toMatch(/9:05\s?PM/)
    expect(text).not.toContain('Hotel pickup')
  })
})

describe('a round trip', () => {
  const round = {
    ...leg,
    tripType: 'round_trip' as const,
    arrivalFlight: 'VS0165',
    arrivalAt: '2026-09-20T21:05:00+00:00',
    departureFlight: 'VS0166',
    departureAt: '2026-09-27T14:30:00+00:00',
  }

  test('renders both legs', async () => {
    const text = strip(await render(TransferConfirmed({ ...guest, transfers: [round] } as never)))
    expect(text).toContain('VS0165')
    expect(text).toContain('VS0166')
    expect(text).toContain('Hotel pickup')
  })
})

/**
 * What the confirmation PROMISES has to match which way the ride runs. It used
 * to say "your driver will be waiting in the arrivals area" and print an "On
 * arrival at <the airport>" card for every transfer, including a hotel-to-airport
 * one-way, where the guest is picked up at the hotel and dropped at the
 * airport and nobody is waiting in arrivals.
 */
describe('the confirmation copy follows the direction of the ride', () => {
  const departureOnly = {
    ...leg,
    tripType: 'one_way' as const,
    arrivalFlight: null,
    arrivalAt: null,
    departureFlight: 'VS0166',
    departureAt: '2026-09-20T14:30:00+00:00',
  }
  const arrivalOnly = {
    ...leg,
    tripType: 'one_way' as const,
    arrivalFlight: 'VS0165',
    arrivalAt: '2026-09-20T21:05:00+00:00',
    departureFlight: null,
    departureAt: null,
  }
  const roundTrip = {
    ...leg,
    tripType: 'round_trip' as const,
    arrivalFlight: 'VS0165',
    arrivalAt: '2026-09-20T21:05:00+00:00',
    departureFlight: 'VS0166',
    departureAt: '2026-09-27T14:30:00+00:00',
  }
  const arrivalsCopy = ['Your driver will be waiting at arrivals with your name.', 'On arrival at Nassau airport (NAS)', 'Clear immigration, collect your bags and go through customs.', 'Walk out through the arrivals doors. Your driver will be waiting there with your name.']
  const flyingHome = 'For your flight home, allow 3 hours at the airport: flights to the United States clear US customs in Nassau, before you board.'

  test('a hotel-to-airport one-way is picked up at the hotel, not met in arrivals', async () => {
    const text = strip(await render(TransferConfirmed({ ...guest, transfers: [departureOnly] } as never)))
    expect(text).toContain('Your driver will pick you up at your hotel and take you to Lynden Pindling International Airport.')
    expect(text).toContain('Before you go')
    expect(text).toContain('Your driver will be waiting outside your hotel')
    expect(text).toContain('If your flight time changes, reply to this email and we will adjust your pickup')
    // The shared last step and the cancellation note are still there.
    expect(text).toContain(flyingHome)
    expect(text).toContain('Reach us any time at contact@mapltoursbahamas.com')
    expect(text).toContain('Flexible cancellation within 48 hours of booking')
    for (const line of arrivalsCopy) expect(text, line).not.toContain(line)
    // House rule: no em dashes in guest copy.
    expect(text).not.toContain('—')
  })

  test('an airport-to-hotel one-way keeps the arrival copy', async () => {
    const text = strip(await render(TransferConfirmed({ ...guest, transfers: [arrivalOnly] } as never)))
    for (const line of arrivalsCopy) expect(text, line).toContain(line)
    expect(text).not.toContain('Before you go')
    expect(text).not.toContain('pick you up at your hotel')
    // Nobody flies home on this booking.
    expect(text).not.toContain('For your flight home')
  })

  test('a round trip keeps the arrival copy, since the guest lands first', async () => {
    const text = strip(await render(TransferConfirmed({ ...guest, transfers: [roundTrip] } as never)))
    for (const line of arrivalsCopy) expect(text, line).toContain(line)
    expect(text).toContain(flyingHome)
    expect(text).not.toContain('Before you go')
  })

  test('a booking with an arrival leg anywhere in it keeps the arrival copy', async () => {
    const text = strip(await render(TransferConfirmed({ ...guest, transfers: [departureOnly, arrivalOnly] } as never)))
    expect(text).toContain('On arrival at Nassau airport (NAS)')
    expect(text).not.toContain('Before you go')
  })

  test('a ride with no timestamps at all keeps the arrival copy', async () => {
    const bare = { ...leg, tripType: 'one_way' as const, arrivalFlight: null, arrivalAt: null, departureFlight: null, departureAt: null }
    const text = strip(await render(TransferConfirmed({ ...guest, transfers: [bare] } as never)))
    expect(text).toContain('On arrival at Nassau airport (NAS)')
    expect(text).not.toContain('Before you go')
  })

  test('the operator alert asks for the pickup to be checked against the flight, not for an arrival to be tracked', async () => {
    const text = strip(await render(TransferOperatorAlert({ ...ops, transfers: [departureOnly] } as never)))
    expect(text).toContain('check the pickup time against the flight')
    expect(text).not.toContain('flight-track arrival')
  })

  test('the operator alert still flight-tracks any ride with an arrival', async () => {
    for (const ride of [arrivalOnly, roundTrip]) {
      const text = strip(await render(TransferOperatorAlert({ ...ops, transfers: [ride] } as never)))
      expect(text).toContain('flight-track arrival')
      expect(text).not.toContain('check the pickup time against the flight')
    }
  })
})

/**
 * The cruise port is on the fare card, so a ride's town end may be a pier: the confirmation then says the port, never a
 * hotel or a lobby the guest does not have.
 */
describe('a ride to or from the cruise port', () => {
  const back = { ...portLeg, tripType: 'one_way' as const, arrivalFlight: null, arrivalAt: null, departureFlight: 'B6510', departureAt: '2027-01-20T14:30:00+00:00' }
  const there = { ...portLeg, tripType: 'one_way' as const, arrivalFlight: 'B6511', arrivalAt: '2027-01-10T09:05:00+00:00', departureFlight: null, departureAt: null }

  test('from the port to the airport', async () => {
    const text = strip(await render(TransferConfirmed({ ...guest, transfers: [back] } as never)))
    expect(text).toContain('Your driver will pick you up at the cruise port and take you to Lynden Pindling International Airport.')
    expect(text).toContain('Your driver will be waiting outside the port')
    expect(text).toMatch(/Departure · port → NAS/)
    expect(text).toMatch(/Port pickup Wed, Jan 20, 2027, 2:30\s?PM Nassau time/)
    expect(text).not.toMatch(/hotel|lobby/i)
  })

  test('from the airport to the port', async () => {
    const text = strip(await render(TransferConfirmed({ ...guest, transfers: [there] } as never)))
    expect(text).toMatch(/Arrival · NAS → port/)
    expect(text).toContain('Your driver will be waiting at arrivals with your name.')
    expect(text).not.toMatch(/hotel|lobby/i)
  })
})

/** One airport (lib/airports), read from the ride's zone; and nothing the partner has not confirmed is promised. */
describe("the confirmation names the ride's airport and promises only what is so", () => {
  test('Nassau airport by name, no other, and no sign, air conditioning or guide', async () => {
    const round = { ...leg, tripType: 'round_trip' as const, arrivalFlight: 'B6511', arrivalAt: '2027-01-10T21:05:00+00:00', departureFlight: 'B6510', departureAt: '2027-01-17T14:30:00+00:00' }
    for (const t of [round, { ...round, ...portLeg }]) {
      const html = await render(TransferConfirmed({ ...guest, transfers: [t] } as never))
      const text = strip(html)
      expect(text).toContain('On arrival at Nassau airport (NAS)')
      expect(text).toContain('Before your pickup we email you your driver')
      expect(text).not.toMatch(/\b(PUJ|POP|STI|SDQ|MBJ)\b|Sangster|Jamaica|Dominican|Puerto Plata/)
      expect(text).not.toMatch(/on a sign|holding|air.?condition|\bwi-?fi\b|\bguide\b/i)
      expect(html).not.toContain('mapltoursdr')
    }
  })
})
