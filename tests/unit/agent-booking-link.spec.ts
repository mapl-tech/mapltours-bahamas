import { describe, expect, test } from 'vitest'
import { bookingLink, linkOrigin, parseHandoff, pickupText, viaOf, type Handoff } from '@/lib/agent/booking-link'

const NOW = new Date('2026-10-01T12:00:00Z')
const O = 'https://mapltoursbahamas.com'
// The Coral at Atlantis, Paradise Island. With one airport on the card, an id names the hotel alone.
const RIDE = 'atlantis-the-coral'
const TOUR = 'nassau-sightseeing-tour'

const params = (url: string) => new URL(url).searchParams

describe('viaOf', () => {
  test.each([
    ['muse', 'muse'], ['MUSE', 'muse'], [' claude ', 'claude'], ['chatgpt', 'chatgpt'], ['gemini', 'gemini'],
    ['evil', 'mcp'], ['', 'mcp'], [undefined, 'mcp'], [42, 'mcp'],
  ])('%s -> %s', (raw, want) => expect(viaOf(raw)).toBe(want))
})

describe('linkOrigin: links always name the public site', () => {
  test.each([
    // What the function sees behind the custom domain on Netlify: the deploy's own host.
    ['https://6abfa9bd03b6d300087ad7f1--mapltours-bahamas.netlify.app/mcp?via=muse', O],
    ['https://deploy-preview-12--mapltours-bahamas.netlify.app/mcp', O],
    ['https://mapltours-bahamas.netlify.app/mcp', O],
    ['https://www.mapltoursbahamas.com/mcp', O],
    ['https://mapltoursbahamas.com/mcp', O],
    // A sister site's address is someone else's links, never this one's.
    ['https://mapltours.com/mcp', O],
    ['https://mapltoursdr.com/mcp', O],
    ['https://evil.example/mcp', O],
    ['http://localhost:3180/mcp', 'http://localhost:3180'],
    ['http://127.0.0.1:3100/mcp', 'http://127.0.0.1:3100'],
  ])('%s -> %s', (url, want) => expect(linkOrigin(new URL(url))).toBe(want))
})

describe('bookingLink then parseHandoff round-trips', () => {
  const cases: Handoff[] = [
    { kind: 'ride', destinationId: RIDE, tripType: 'round_trip', passengers: 2, fromAirport: true, arrivalAt: '2027-03-05T14:30', arrivalFlight: 'AA1234', departureAt: '2027-03-12T12:35', departureFlight: 'AA1235' },
    { kind: 'ride', destinationId: RIDE, tripType: 'one_way', passengers: 3, fromAirport: true, arrivalAt: '2027-03-05T14:30', arrivalFlight: 'DL1997' },
    { kind: 'ride', destinationId: RIDE, tripType: 'one_way', passengers: 7, fromAirport: false, departureAt: '2027-03-12T09:00', departureFlight: 'B6123' },
    { kind: 'ride', destinationId: RIDE, tripType: 'round_trip', passengers: 1, fromAirport: true },
    { kind: 'ride', destinationId: RIDE, tripType: 'round_trip', passengers: 2, fromAirport: true, arrivalAt: '2027-03-05T14:30', arrivalFlight: 'AA1234', departureAt: '2027-03-12T12:35', departureFlight: 'AA1235', departureFlightAt: '2027-03-12T16:05' },
    { kind: 'ride', destinationId: RIDE, tripType: 'one_way', passengers: 2, fromAirport: false, departureAt: '2027-03-12T02:30', departureFlight: 'WS2600', departureFlightAt: '2027-03-12T06:00' },
    // A villa in a known area is that area's "Other hotel or villa" row, and the cruise port is a row of its own.
    { kind: 'ride', destinationId: 'cable-beach-other', tripType: 'one_way', passengers: 4, fromAirport: true, arrivalAt: '2027-03-05T14:30', arrivalFlight: 'B6509' },
    { kind: 'ride', destinationId: 'nassau-cruise-port', tripType: 'one_way', passengers: 5, fromAirport: false, departureAt: '2027-03-12T09:00', departureFlight: 'B6510' },
    { kind: 'tour', slug: TOUR, guests: 2, date: '2027-03-07', pickupHotel: 'Nassau Cruise Port (Prince George Wharf)' },
    { kind: 'tour', slug: TOUR, guests: 12, date: '2027-03-07' },
  ]
  test.each(cases)('%o', (h) => {
    const url = bookingLink(O, h, 'muse', 'start_x')
    expect(parseHandoff(params(url), NOW)).toEqual({ ok: true, handoff: h })
  })

  test('carries no personal data and tags the assistant and tool', () => {
    const url = new URL(bookingLink(O, cases[0], 'claude', 'start_transfer_booking'))
    const keys = Array.from(url.searchParams.keys()).sort()
    expect(keys).toEqual(['in', 'land', 'out', 'pax', 'pickup', 'ride', 'trip', 'utm_campaign', 'utm_content', 'utm_medium', 'utm_source'])
    expect(url.searchParams.get('utm_source')).toBe('claude')
    expect(url.searchParams.get('utm_medium')).toBe('ai_agent')
    expect(url.searchParams.get('utm_campaign')).toBe('connector')
    expect(url.searchParams.get('utm_content')).toBe('start_transfer_booking')
    expect(url.pathname).toBe('/book')
  })
})

describe('the flight home in a link is informational: dropped, never refused', () => {
  const base = `ride=${RIDE}&trip=round_trip&pax=2&land=2027-03-05T14:30&in=AA1234&pickup=2027-03-12T12:35&out=AA1235`
  const parsed = (q: string) => parseHandoff(new URLSearchParams(q), NOW)
  test('kept when it fits the pickup', () => {
    expect(parsed(`${base}&takeoff=2027-03-12T16:05`)).toMatchObject({ ok: true, handoff: { departureAt: '2027-03-12T12:35', departureFlightAt: '2027-03-12T16:05' } })
  })
  test.each([
    ['not a time', 'soon'],
    ['an impossible day', '2027-02-30T16:05'],
    ['with a zone', '2027-03-12T16:05Z'],
    ['before the pickup', '2027-03-12T12:00'],
    ['half a day after it', '2027-03-13T01:00'],
  ])('%s: the link opens without it', (_why, takeoff) => {
    expect(parsed(`${base}&takeoff=${encodeURIComponent(takeoff)}`)).toEqual(parsed(base))
  })
  test('on a ride with no ride home, or no pickup, it is left off', () => {
    const arrival = `ride=${RIDE}&trip=one_way&dir=from_airport&pax=2&land=2027-03-05T14:30&in=AA1234`
    expect(parsed(`${arrival}&takeoff=2027-03-05T18:00`)).toEqual(parsed(arrival))
    const noPickup = `ride=${RIDE}&trip=round_trip&pax=2&land=2027-03-05T14:30&in=AA1234`
    expect(parsed(`${noPickup}&takeoff=2027-03-12T16:05`)).toEqual(parsed(noPickup))
  })
})

describe('parseHandoff refuses, with a way forward', () => {
  const ride = (q: string) => parseHandoff(new URLSearchParams(q), NOW)
  test.each([
    ['', 'incomplete'],
    [`ride=${RIDE}&tour=${TOUR}`, 'incomplete'],
    ['ride=nowhere&trip=round_trip&pax=2', 'not on our rate card'],
    ['ride=__nas__&trip=round_trip&pax=2', 'not on our rate card'],
    // An id with an airport in front, as a card with several airports has, is not a ride on this one.
    [`ride=nas-${RIDE}&trip=round_trip&pax=2`, 'not on our rate card'],
    // A name is not an id.
    ['ride=The%20Coral%20at%20Atlantis&trip=round_trip&pax=2', 'not on our rate card'],
    [`ride=${RIDE}&trip=sideways&pax=2`, 'trip type'],
    [`ride=${RIDE}&pax=2`, 'trip type'],
    [`ride=${RIDE}&trip=round_trip&pax=0`, '1 to 7'],
    [`ride=${RIDE}&trip=round_trip&pax=8`, '1 to 7'],
    [`ride=${RIDE}&trip=round_trip&pax=2x`, '1 to 7'],
    [`ride=${RIDE}&trip=one_way&pax=2`, 'which way'],
    [`ride=${RIDE}&trip=one_way&dir=up&pax=2`, 'which way'],
    [`ride=${RIDE}&trip=one_way&dir=from_airport&pax=2&pickup=2027-03-12T09:00`, 'does not match'],
    [`ride=${RIDE}&trip=one_way&dir=to_airport&pax=2&in=AA1`, 'does not match'],
    [`ride=${RIDE}&trip=round_trip&pax=2&land=2027-03-12T10:00&pickup=2027-03-05T10:00`, 'before the arrival'],
    [`ride=${RIDE}&trip=round_trip&pax=2&land=2027-03-05`, 'not valid'],
    [`ride=${RIDE}&trip=round_trip&pax=2&land=2027-03-05T14:30Z`, 'not valid'],
    [`ride=${RIDE}&trip=round_trip&pax=2&land=2027-02-30T10:00`, 'not valid'],
    [`ride=${RIDE}&trip=round_trip&pax=2&land=2026-10-01T18:00`, "12 hours' notice"],
  ])('%s', (q, msg) => {
    const r = ride(q)
    expect(r.ok).toBe(false)
    if (!r.ok) {
      expect(r.reason).toContain(msg)
      expect(r.fallbackPath.startsWith('/')).toBe(true)
      expect(r.fallbackLabel.length).toBeGreaterThan(3)
    }
  })

  test.each([
    ['tour=nope&guests=2&date=2027-03-07', 'not on our list'],
    [`tour=${TOUR}&guests=0&date=2027-03-07`, '1 to 12'],
    [`tour=${TOUR}&guests=13&date=2027-03-07`, '1 to 12'],
    [`tour=${TOUR}&guests=2`, 'missing the tour date'],
    [`tour=${TOUR}&guests=2&date=2027-02-30`, 'missing the tour date'],
    [`tour=${TOUR}&guests=2&date=07/03/2027`, 'missing the tour date'],
    [`tour=${TOUR}&guests=2&date=2026-10-01`, "12 hours' notice"],
  ])('%s', (q, msg) => {
    const r = ride(q)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.reason).toContain(msg)
  })

  test('a link for the ride to the dolphins from the cruise port or the airport is refused with its reason, its page offered', () => {
    const DOLPHINS = 'ride-to-the-dolphins-and-back'
    for (const hotel of ['Nassau Cruise Port (Prince George Wharf)', 'cruise terminal', 'Lynden Pindling International Airport (NAS)', 'Nassau airport']) {
      const r = ride(`tour=${DOLPHINS}&guests=2&date=2027-03-07&hotel=${encodeURIComponent(hotel)}`)
      expect(r.ok, hotel).toBe(false)
      if (!r.ok) {
        expect(r.reason, hotel).toMatch(/^Ride to the Dolphins and Back starts at a hotel or villa only, not at /)
        expect(r.fallbackPath).toBe(`/experience/${DOLPHINS}`)
      }
    }
    // From a hotel it opens, and a tour that starts at the port is still booked from there.
    expect(ride(`tour=${DOLPHINS}&guests=2&date=2027-03-07&hotel=${encodeURIComponent('The Coral at Atlantis')}`))
      .toEqual({ ok: true, handoff: { kind: 'tour', slug: DOLPHINS, guests: 2, date: '2027-03-07', pickupHotel: 'The Coral at Atlantis' } })
    expect(ride(`tour=${TOUR}&guests=2&date=2027-03-07&hotel=${encodeURIComponent('cruise terminal')}`).ok).toBe(true)
  })

  test('a long hotel name is clipped, never refused', () => {
    const r = ride(`tour=${TOUR}&guests=2&date=2027-03-07&hotel=${'x'.repeat(500)}`)
    expect(r.ok && r.handoff.kind === 'tour' && r.handoff.pickupHotel?.length).toBe(120)
  })

  test('flight numbers are normalised the way the in-browser tools store them', () => {
    const r = ride(`ride=${RIDE}&trip=one_way&dir=from_airport&pax=2&land=2027-03-05T14:30&in=aa%201234`)
    expect(r.ok && r.handoff.kind === 'ride' && r.handoff.arrivalFlight).toBe('AA1234')
  })
})

describe('pickupText: a tour pickup from a link is only a place name', () => {
  test.each([
    ['Grand Hyatt Baha Mar', 'Grand Hyatt Baha Mar'],
    ['Nassau Cruise Port (Prince George Wharf)', 'Nassau Cruise Port (Prince George Wharf)'],
    ['Villa Esmée, Cable Beach', 'Villa Esmée, Cable Beach'],
    ['Villa #3 (Love Beach)', 'Villa #3 (Love Beach)'],
    ["A Stone's Throw & Spa", "A Stone's Throw & Spa"],
    ['  lots   of   space  ', 'lots of space'],
    ['<b>Riu</b>', 'bRiu/b'],
    ['Call 555-1234!!', 'Call 555-1234'],
    ['see www.example.com', ''],
    ['https://example.com/x', ''],
    ['me@example.com', ''],
    [42, ''],
    [undefined, ''],
  ])('%s -> %s', (raw, want) => {
    expect(pickupText(raw)).toBe(want)
  })

  test('a link built with a dirty pickup carries the clean one, and parses back to it', () => {
    const url = bookingLink(O, { kind: 'tour', slug: TOUR, guests: 2, date: '2027-03-07', pickupHotel: 'Cable Beach <Palm House> www.x.com' }, 'muse', 't')
    expect(new URL(url).searchParams.get('hotel')).toBeNull()
    const url2 = bookingLink(O, { kind: 'tour', slug: TOUR, guests: 2, date: '2027-03-07', pickupHotel: 'Cable Beach <Palm House>' }, 'muse', 't')
    expect(new URL(url2).searchParams.get('hotel')).toBe('Cable Beach Palm House')
  })
})
