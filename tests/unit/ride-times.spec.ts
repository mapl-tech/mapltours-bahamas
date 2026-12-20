import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { FLIGHT_AFTER_PICKUP_MAX_MIN, calculatedPickup, departureFlightRecord, flightFitsPickup, rideTimes, storedLegTime, type LegEdits } from '@/lib/ride-times'
import { MIN_PICKUP_LEAD_MIN } from '@/lib/booking-window'

/**
 * A ride's times as the guest gave them, as booked, and as changed since
 * (the owner's rule on the first of these sites: "We should save what the guest
 * entered, what our system calculated and what [the fleet manager] entered").
 * Made-up rides and people; Andre is a made-up fleet manager.
 */

const ORIGINAL_TZ = process.env.TZ
afterAll(() => { process.env.TZ = ORIGINAL_TZ })

describe('flightFitsPickup: a flight time belongs with the pickup it came with', () => {
  test.each([
    ['2026-12-08T11:00', '2026-12-08T14:30', true],
    ['2026-12-08T10:00', '2026-12-08T14:30', true],
    ['2026-12-08T13:00', '2026-12-08T14:30', true],
    ['2026-12-07T23:00', '2026-12-08T06:00', true],
    ['2026-12-08T02:30', '2026-12-08T14:30', true],
    ['2026-12-08T02:29', '2026-12-08T14:30', false],
    ['2026-12-08T14:30', '2026-12-08T14:30', false],
    ['2026-12-08T15:00', '2026-12-08T14:30', false],
    ['2026-02-27T11:00', '2026-02-30T14:30', false],
    ['2026-12-08T11:00', '2026-12-08T25:30', false],
    ['2026-12-08T11:00', '2026-12-08T14:30Z', false],
    ['2026-12-08T11:00', '2026-12-08T14:30:00', false],
    ['2026-12-08T11:00:00.000Z', '2026-12-08T14:30', false],
    ['2026-12-08T11:00', '2026-12-08', false],
    ['2026-12-08T11:00', '', false],
  ])('pickup %s, flight %s: %s', (pickup, flight, fits) => expect(flightFitsPickup(pickup, flight)).toBe(fits))

  test('anything that is not a string never fits', () => {
    for (const v of [null, undefined, 1765206000000, {}, [], true]) {
      expect(flightFitsPickup('2026-12-08T11:00', v)).toBe(false)
      expect(flightFitsPickup(v, '2026-12-08T14:30')).toBe(false)
    }
    expect(FLIGHT_AFTER_PICKUP_MAX_MIN).toBe(720)
  })
})

describe('calculatedPickup: the pickup checkout sets for a flight home', () => {
  test('is MIN_PICKUP_LEAD_MIN (3 hours 30 minutes) before the flight, across midnight too', () => {
    expect(MIN_PICKUP_LEAD_MIN).toBe(210)
    expect(calculatedPickup('2026-12-08T14:30')).toBe('2026-12-08T11:00')
    expect(calculatedPickup('2026-12-08T01:30')).toBe('2026-12-07T22:00')
    expect(calculatedPickup('2027-01-01T02:00')).toBe('2026-12-31T22:30')
    expect(calculatedPickup('2026-02-30T14:30')).toBeNull()
    expect(calculatedPickup('soon')).toBeNull()
  })
})

describe('departureFlightRecord: what the transfers checkout stores beside the ride', () => {
  const home = { tripType: 'one_way' as const, fromAirport: false, departureAt: '2026-12-08T11:00' }
  const round = { tripType: 'round_trip' as const, fromAirport: true, arrivalAt: '2026-12-01T14:30', departureAt: '2026-12-08T11:00' }

  test('the flight time and the pickup worked out from it, as the leg columns store times', () => {
    expect(departureFlightRecord({ ...home, departureFlightAt: '2026-12-08T14:30' })).toEqual({
      departure_flight_at: '2026-12-08T14:30:00.000Z',
      departure_pickup_calculated_at: '2026-12-08T11:00:00.000Z',
    })
    // The guest moved the pickup to 10:00: (b) is still ours, worked out here, never sent by the page.
    expect(departureFlightRecord({ ...round, departureAt: '2026-12-08T10:00', departureFlightAt: '2026-12-08T14:30', departure_pickup_calculated_at: 'ignored' } as never)).toEqual({
      departure_flight_at: '2026-12-08T14:30:00.000Z',
      departure_pickup_calculated_at: '2026-12-08T11:00:00.000Z',
    })
    // A cart saved before the direction was asked: no arrival means a ride home.
    expect(departureFlightRecord({ tripType: 'one_way', departureAt: '2026-12-08T11:00', departureFlightAt: '2026-12-08T14:30' })).not.toBeNull()
  })

  test('the pickup worked out is the hotel\'s own lead, as checkout suggested it ("Allow for the drive")', () => {
    // Atlantis, over the bridge on Paradise Island (25–45 min): 3 hours 45 minutes before the flight. The Grand Hyatt
    // at Baha Mar (10–20 min): 3½ hours.
    expect(departureFlightRecord({ ...home, destinationId: 'atlantis-the-coral', departureAt: '2026-12-07T12:45', departureFlightAt: '2026-12-07T16:30' })).toEqual({
      departure_flight_at: '2026-12-07T16:30:00.000Z',
      departure_pickup_calculated_at: '2026-12-07T12:45:00.000Z',
    })
    expect(departureFlightRecord({ ...home, destinationId: 'grand-hyatt-baha-mar', departureAt: '2026-12-07T13:00', departureFlightAt: '2026-12-07T16:30' })?.departure_pickup_calculated_at).toBe('2026-12-07T13:00:00.000Z')
    expect(departureFlightRecord({ ...home, destinationId: 'nassau-harbour-club', departureAt: '2026-12-07T12:45', departureFlightAt: '2026-12-07T16:30' })?.departure_pickup_calculated_at).toBe('2026-12-07T12:45:00.000Z')
    // The guest moved the Atlantis pickup to 1:15 PM: we still record the 12:45 PM we set.
    expect(departureFlightRecord({ ...home, destinationId: 'atlantis-the-coral', departureAt: '2026-12-07T13:15', departureFlightAt: '2026-12-07T16:30' })?.departure_pickup_calculated_at).toBe('2026-12-07T12:45:00.000Z')
    // An unknown hotel id takes 3½ hours, never a throw.
    expect(departureFlightRecord({ ...home, destinationId: 'no-such-hotel', departureAt: '2026-12-07T13:00', departureFlightAt: '2026-12-07T16:30' })?.departure_pickup_calculated_at).toBe('2026-12-07T13:00:00.000Z')
    expect(calculatedPickup('2026-12-07T16:30', 225)).toBe('2026-12-07T12:45')
  })

  test('nothing without a ride home, a fitting time, or a wall-clock pickup', () => {
    const none = [
      { ...home },
      { ...home, departureFlightAt: undefined },
      { ...home, departureFlightAt: '2026-12-08T10:00' },
      { ...home, departureFlightAt: '2026-12-08T23:30' },
      { ...home, departureFlightAt: '2026-12-08T14:30Z' },
      { ...home, departureFlightAt: 'tomorrow afternoon' },
      { ...home, departureFlightAt: 1765206000000 },
      { ...home, departureFlightAt: { at: '2026-12-08T14:30' } },
      { ...home, departureAt: '2026-12-08T11:00:00-05:00', departureFlightAt: '2026-12-08T14:30' },
      { tripType: 'one_way' as const, fromAirport: true, arrivalAt: '2026-12-01T14:30', departureFlightAt: '2026-12-01T18:00' },
    ]
    for (const item of none) expect(departureFlightRecord(item as never), JSON.stringify(item)).toBeNull()
  })

  test('never throws, whatever the request carried', () => {
    const odd = [
      { tripType: 'one_way', fromAirport: true, departureAt: 42, departureFlightAt: '2026-12-08T14:30' },
      { tripType: 'one_way', fromAirport: true, arrivalAt: [], departureFlight: {} },
      { tripType: null, departureFlightAt: null },
      {},
    ]
    for (const item of odd) expect(() => departureFlightRecord(item as never)).not.toThrow()
    for (const item of odd) expect(departureFlightRecord(item as never)).toBeNull()
  })
})

const item = (o: Record<string, unknown>) => ({ item_type: 'transfer', trip_type: 'round_trip', ...o })
const fleet = (to: string, savedAt = '2026-11-27T20:00:00Z'): LegEdits => ({ departure: { by: 'Andre', savedAt, to } })

describe('rideTimes: the record in words', () => {
  test('a ride booked before 046, or never changed with no flight time: nothing beyond the card', () => {
    expect(rideTimes(item({ arrival_at: '2026-12-01T14:30:00+00:00', departure_at: '2026-12-08T11:00:00+00:00' }))).toEqual({ arrival: [], departure: [] })
    expect(rideTimes(item({ departure_at: '2026-12-08T11:00:00Z', departure_pickup_booked_at: '2026-12-08T11:00:00Z' }))).toEqual({ arrival: [], departure: [] })
    expect(rideTimes(null)).toEqual({ arrival: [], departure: [] })
    expect(rideTimes(undefined)).toEqual({ arrival: [], departure: [] })
  })

  test('the owner\'s words: the flight from the guest and the pickup we set', () => {
    const r = rideTimes(item({
      departure_at: '2026-12-08T11:00:00+00:00', departure_flight_at: '2026-12-08T14:30:00+00:00',
      departure_pickup_calculated_at: '2026-12-08T11:00:00+00:00', departure_pickup_booked_at: '2026-12-08T11:00:00+00:00',
    }))
    expect(r.departure).toEqual([
      { text: 'Flight departs 2:30 PM (from the guest)', tone: 'plain' },
      { text: 'Pickup we set: 11:00 AM', tone: 'plain' },
    ])
  })

  test('the guest moved it at checkout, then the fleet manager moved it: every step, with who and when', () => {
    const at = '2026-12-08T10:30:00.000Z'
    const r = rideTimes(item({
      departure_at: at, departure_flight_at: '2026-12-08T14:30:00Z',
      departure_pickup_calculated_at: '2026-12-08T11:00:00Z', departure_pickup_booked_at: '2026-12-08T10:00:00Z',
    }), fleet('2026-12-08T10:30:00Z'))
    expect(r.departure.map((l) => l.text)).toEqual([
      'Flight departs 2:30 PM (from the guest)',
      'Pickup we set: 11:00 AM',
      'Pickup the guest chose: 10:00 AM',
      'Pickup now 10:30 AM, changed by Andre, Nov 27',
    ])
    expect(r.departure.map((l) => l.tone)).toEqual(['plain', 'plain', 'plain', 'changed'])
  })

  test('a change the log cannot account for says only that it changed', () => {
    const base = { departure_at: '2026-12-08T10:30:00Z', departure_pickup_booked_at: '2026-12-08T11:00:00Z' }
    // No flight time on the ride: the booked pickup is named as such.
    expect(rideTimes(item(base)).departure.map((l) => l.text)).toEqual(['Pickup booked: 11:00 AM', 'Pickup now 10:30 AM, changed after booking'])
    // The newest logged edit set another time (somebody changed it by hand since).
    expect(rideTimes(item(base), fleet('2026-12-08T10:15:00Z')).departure.at(-1)!.text).toBe('Pickup now 10:30 AM, changed after booking')
    // A log row with no name, or no readable date.
    expect(rideTimes(item(base), { departure: { by: ' ', savedAt: '2026-11-27T20:00:00Z', to: '2026-12-08T10:30:00Z' } }).departure.at(-1)!.text).toBe('Pickup now 10:30 AM, changed after booking')
    expect(rideTimes(item(base), { departure: { by: 'Andre', savedAt: 'yesterday', to: '2026-12-08T10:30:00Z' } }).departure.at(-1)!.text).toBe('Pickup now 10:30 AM, changed after booking')
  })

  test('the day a change was saved is Nassau\'s day, winter and summer, and the office is named in full', () => {
    const base = { departure_at: '2026-12-08T10:30:00Z', departure_pickup_booked_at: '2026-12-08T11:00:00Z' }
    const on = (savedAt: string) => rideTimes(item(base), fleet('2026-12-08T10:30:00Z', savedAt)).departure.at(-1)!.text
    // 04:30 UTC on Nov 28 is 11:30 PM on Nov 27 in Nassau in winter (UTC-5) ...
    expect(on('2026-11-28T04:30:00Z')).toBe('Pickup now 10:30 AM, changed by Andre, Nov 27')
    // ... and on Oct 28, before the clocks go back, it is already 12:30 AM that day (UTC-4).
    expect(on('2026-10-28T04:30:00Z')).toBe('Pickup now 10:30 AM, changed by Andre, Oct 28')
    expect(rideTimes(item(base), { departure: { by: 'MAPL Tours Bahamas', savedAt: '2026-11-27T20:00:00Z', to: '2026-12-08T10:30:00Z' } }).departure.at(-1)!.text).toBe('Pickup now 10:30 AM, changed by MAPL Tours Bahamas, Nov 27')
  })

  test('a time on another day than the one beside it carries its day', () => {
    const r = rideTimes(item({
      departure_at: '2026-12-07T22:30:00Z', departure_flight_at: '2026-12-08T01:30:00Z',
      departure_pickup_calculated_at: '2026-12-07T22:00:00Z', departure_pickup_booked_at: '2026-12-07T22:00:00Z',
    }), fleet('2026-12-07T22:30:00Z'))
    expect(r.departure.map((l) => l.text)).toEqual([
      'Flight departs Tue, Dec 8 · 1:30 AM (from the guest)',
      'Pickup we set: 10:00 PM',
      'Pickup now 10:30 PM, changed by Andre, Nov 27',
    ])
    const moved = rideTimes(item({ departure_at: '2026-12-07T23:00:00Z', departure_pickup_booked_at: '2026-12-08T06:00:00Z' }))
    // Moved to the evening before: both days are said.
    expect(moved.departure.map((l) => l.text)).toEqual(['Pickup booked: Tue, Dec 8 · 6:00 AM', 'Pickup now Mon, Dec 7 · 11:00 PM, changed after booking'])
  })

  test('noon and midnight are said in words, as the change dialog says them', () => {
    const r = rideTimes(item({
      departure_at: '2026-12-08T08:30:00Z', departure_flight_at: '2026-12-08T12:00:00Z',
      departure_pickup_calculated_at: '2026-12-08T08:30:00Z', departure_pickup_booked_at: '2026-12-08T08:30:00Z',
    }))
    expect(r.departure[0].text).toBe('Flight departs 12:00 noon (from the guest)')
  })

  test('a landing time only when it was changed', () => {
    expect(rideTimes(item({ arrival_at: '2026-12-01T14:30:00Z', arrival_booked_at: '2026-12-01T14:30:00+00:00' })).arrival).toEqual([])
    const r = rideTimes(item({ arrival_at: '2026-12-01T15:45:00Z', arrival_booked_at: '2026-12-01T14:30:00Z' }), { arrival: { by: 'Lee Grant', savedAt: '2026-11-30T18:00:00Z', to: '2026-12-01T15:45:00+00:00' } })
    expect(r.arrival).toEqual([
      { text: 'Landing booked: 2:30 PM (from the guest)', tone: 'plain' },
      { text: 'Landing now 3:45 PM, changed by Lee Grant, Nov 30', tone: 'changed' },
    ])
    expect(r.departure).toEqual([])
  })

  test('the same words in any time zone, with no em or en dash and no time read in the viewer\'s zone', () => {
    const ride = item({
      arrival_at: '2026-12-02T00:20:00Z', arrival_booked_at: '2026-12-01T14:30:00Z',
      departure_at: '2026-12-07T22:30:00Z', departure_flight_at: '2026-12-08T01:30:00Z',
      departure_pickup_calculated_at: '2026-12-07T22:00:00Z', departure_pickup_booked_at: '2026-12-07T21:00:00Z',
    })
    const edits: LegEdits = {
      arrival: { by: 'Lee Grant', savedAt: '2026-11-28T03:30:00Z', to: '2026-12-02T00:20:00Z' },
      departure: { by: 'Andre', savedAt: '2026-11-27T20:00:00Z', to: '2026-12-07T22:30:00Z' },
    }
    const seen = new Set<string>()
    for (const tz of ['UTC', 'America/Nassau', 'America/Los_Angeles', 'Europe/Berlin', 'Asia/Tokyo', 'Pacific/Kiritimati']) {
      process.env.TZ = tz
      seen.add(JSON.stringify(rideTimes(ride, edits)))
    }
    expect(seen.size).toBe(1)
    const lines = [...rideTimes(ride, edits).arrival, ...rideTimes(ride, edits).departure].map((l) => l.text)
    expect(lines).toEqual([
      'Landing booked: Tue, Dec 1 · 2:30 PM (from the guest)',
      'Landing now Wed, Dec 2 · 12:20 AM, changed by Lee Grant, Nov 27',
      'Flight departs Tue, Dec 8 · 1:30 AM (from the guest)',
      'Pickup we set: 10:00 PM',
      'Pickup the guest chose: 9:00 PM',
      'Pickup now 10:30 PM, changed by Andre, Nov 27',
    ])
    for (const l of lines) {
      expect(l).not.toMatch(/[–—]/)
      expect(l).not.toMatch(/\bMAPL\b(?! Tours Bahamas)/)
    }
  })
})

describe('a typed leg time is stored as its own wall clock, whatever zone the server runs in', () => {
  // Found booking a sister site's ride through a build on a Mac in New York: 2:30 PM was stored, emailed and
  // dispatched as 7:30 PM. Netlify runs in UTC, where the old line gave this same answer.
  const ZONES = ['UTC', 'America/New_York', 'America/Nassau', 'Asia/Tokyo']
  test('2:30 PM is 2:30 PM in every zone, in winter and in summer', () => {
    for (const tz of ZONES) {
      process.env.TZ = tz
      expect(storedLegTime('2027-01-06T14:30'), tz).toBe('2027-01-06T14:30:00.000Z')
      expect(storedLegTime('2027-07-06T00:05'), tz).toBe('2027-07-06T00:05:00.000Z')
      expect(storedLegTime('2027-01-06T14:30:15'), tz).toBe('2027-01-06T14:30:15.000Z')
      // It agrees with the pickup worked out beside it, from the same typed time.
      expect(storedLegTime('2027-01-13T12:30').slice(0, 16)).toBe(calculatedPickup('2027-01-13T16:00'))
    }
  })
  test('on the live server it is exactly what the old line gave; a time with its own zone is read as it says', () => {
    process.env.TZ = 'UTC'
    for (const v of ['2027-01-06T14:30', '2026-12-29T11:00', '2027-03-01T23:59:59', '2027-01-06T14:30Z', '2027-01-06T14:30:00-04:00']) {
      expect(storedLegTime(v), v).toBe(new Date(v).toISOString())
    }
    process.env.TZ = 'America/New_York'
    expect(storedLegTime('2027-01-06T14:30Z')).toBe('2027-01-06T14:30:00.000Z')
    expect(storedLegTime('2027-01-06T14:30:00-04:00')).toBe('2027-01-06T18:30:00.000Z')
  })
  test('what is not a time still fails as it did, and the payment route uses nothing else', () => {
    expect(() => storedLegTime('soon')).toThrow()
    const route = readFileSync(join(process.cwd(), 'app/api/transfers/checkout/route.ts'), 'utf8')
    expect(route.match(/storedLegTime\(p\.input\.(arrivalAt|departureAt)\)/g)).toHaveLength(2)
    expect(route).not.toMatch(/new Date\(p\.input\.(arrivalAt|departureAt)\)/)
  })
})
