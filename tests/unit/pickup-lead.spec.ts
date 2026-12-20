import { describe, test, expect } from 'vitest'
import {
  AIRPORT_TIME_MIN, MIN_PICKUP_LEAD_MIN, leadHoursText, leadWords, pickupLeadForDrive,
} from '../../lib/booking-window'
import { DESTINATIONS, ZONES, pickupLeadMinFor, zonePickupLeadMin, type TransferZone } from '../../lib/airport-transfers'
import { TRANSFER_FAQS } from '../../lib/airport-transfers-content'
import { PICKUP_RULE, pickupRuleFor } from '../../lib/webmcp-tools'
import card from '../../lib/ride-card.json'
import cardMeta from '../../lib/ride-card.meta.json'

/**
 * Every zone's lead, worked out by hand from the card of Dec 20 2026: the top
 * of the zone's published range + 180, up to the next quarter hour, never
 * under 210. 45 + 180 is 225; 35 + 180 is 215, so 225; 30 + 180 is 210.
 */
const LEADS: Record<string, number> = {
  'NAS:paradise-island': 225,
  'NAS:cable-beach': 210,
  'NAS:downtown': 210,
  'NAS:cruise-port': 210,
  'NAS:lyford-cay': 210,
  'NAS:south-ocean': 210,
  'NAS:montagu': 225,
}

/**
 * The suggested hotel pickup for the flight home allows for the drive (the
 * owner's rule on the first of these sites, Nov 29 2026: "Allow for the
 * drive"). Here the airport needs three hours, not two and a half, because a
 * guest flying to the United States clears US immigration and customs in
 * Nassau before boarding. So the rule is 3½ hours, or the zone's drive plus 3
 * hours when that is longer, to the next quarter hour.
 */

/**
 * The range a zone's `duration` shows guests, in minutes: "25–45 min from NAS"
 * is [25, 45], "About 25 min from NAS" is [25, 25]. Anything else is
 * unreadable, and fails the test that reads it.
 */
function rangeOf(duration: string): { lo: number; hi: number; airport: string } {
  const m = /^(?:About ([\d½]+)|([\d½]+)–([\d½]+)) (min|hrs) from (NAS)$/.exec(duration)
  if (!m) throw new Error(`unreadable duration "${duration}"`)
  const num = (s: string) => (s.endsWith('½') ? Number(s.slice(0, -1) || '0') + 0.5 : Number(s))
  const unit = m[4] === 'min' ? 1 : 60
  return { lo: num(m[1] ?? m[2]) * unit, hi: num(m[1] ?? m[3]) * unit, airport: m[5] }
}

describe('pickupLeadForDrive: the drive plus 3 hours to the next quarter hour, never under 3½', () => {
  test('3½ hours for half an hour or less of driving, more beyond it', () => {
    expect(MIN_PICKUP_LEAD_MIN).toBe(210)
    expect(AIRPORT_TIME_MIN).toBe(180)
    expect(pickupLeadForDrive(0)).toBe(210)
    expect(pickupLeadForDrive(30)).toBe(210)
    expect(pickupLeadForDrive(31)).toBe(225)
    expect(pickupLeadForDrive(45)).toBe(225)
    expect(pickupLeadForDrive(46)).toBe(240)
    expect(pickupLeadForDrive(60)).toBe(240)
  })
  test('always a quarter hour a guest can read off a clock, with at least the airport\'s three hours left', () => {
    for (let drive = 0; drive <= 120; drive++) {
      const lead = pickupLeadForDrive(drive)
      expect(lead % 15, String(drive)).toBe(0)
      expect(lead - drive, String(drive)).toBeGreaterThanOrEqual(AIRPORT_TIME_MIN)
      // And never more than a quarter hour over what the drive needs, once past the floor.
      if (lead > MIN_PICKUP_LEAD_MIN) expect(lead - drive, String(drive)).toBeLessThan(AIRPORT_TIME_MIN + 15)
    }
  })
  test('an unknown or nonsense drive gets 3½ hours', () => {
    for (const v of [null, undefined, Number.NaN, Number.POSITIVE_INFINITY, -5]) expect(pickupLeadForDrive(v as number)).toBe(210)
  })
})

describe('zonePickupLeadMin: by the drive the rate card shows guests', () => {
  test('the published ranges read the way guests read them', () => {
    expect(rangeOf('25–45 min from NAS')).toEqual({ lo: 25, hi: 45, airport: 'NAS' })
    expect(rangeOf('5–25 min from NAS')).toEqual({ lo: 5, hi: 25, airport: 'NAS' })
    expect(rangeOf('1–1½ hrs from NAS')).toEqual({ lo: 60, hi: 90, airport: 'NAS' })
    expect(rangeOf('About 25 min from NAS')).toEqual({ lo: 25, hi: 25, airport: 'NAS' })
    expect(() => rangeOf('25 to 35 minutes')).toThrow(/unreadable/)
    expect(() => rangeOf('10–15 min from POP')).toThrow(/unreadable/)
  })

  test('each zone\'s driveMaxMin is the top of its published range, and the range names the zone\'s own airport', () => {
    for (const z of Object.keys(ZONES) as TransferZone[]) {
      const r = rangeOf(ZONES[z].duration)
      expect(ZONES[z].driveMaxMin, z).toBe(r.hi)
      expect(r.lo, z).toBeLessThanOrEqual(r.hi)
      expect(r.airport, z).toBe(ZONES[z].airport)
    }
  })

  test('every zone\'s lead, worked out by hand: 3½ hours, or the top of its range plus 3 hours to the quarter hour', () => {
    const got = Object.fromEntries((Object.keys(ZONES) as TransferZone[]).map((z) => [z, zonePickupLeadMin(z)]))
    expect(got).toEqual(LEADS)
    for (const z of Object.keys(ZONES) as TransferZone[]) {
      expect(zonePickupLeadMin(z), z).toBe(Math.max(210, Math.ceil((ZONES[z].driveMaxMin + 180) / 15) * 15))
    }
  })

  test('anything else is 3½ hours, prototype keys included', () => {
    // A sister site's zone ('POP:sosua') is nothing here either.
    for (const z of [null, undefined, '', 'F', 'a', 'constructor', '__proto__', 'toString', 5, 'NAS', 'downtown', 'nas:downtown', 'NAS:nowhere', 'POP:sosua']) {
      expect(zonePickupLeadMin(z)).toBe(210)
    }
  })

  test('every hotel on the rate card takes its zone\'s lead, and an unknown id 3½ hours', () => {
    for (const d of DESTINATIONS) expect(pickupLeadMinFor(d.id), d.id).toBe(zonePickupLeadMin(d.zone))
    expect(pickupLeadMinFor('atlantis-the-cove')).toBe(225)
    expect(pickupLeadMinFor('nassau-harbour-club')).toBe(225)
    expect(pickupLeadMinFor('rosewood-baha-mar')).toBe(210)
    expect(pickupLeadMinFor('nassau-cruise-port')).toBe(210)
    expect(pickupLeadMinFor('no-such-hotel')).toBe(210)
    // A sister site's row.
    expect(pickupLeadMinFor('pop-casa-marina-beach-and-reef')).toBe(210)
    expect(pickupLeadMinFor(undefined)).toBe(210)
  })

  test('the routed drive behind each zone (the card\'s median, OSRM over OpenStreetMap roads) sits inside the range it shows guests', () => {
    // The card's own provenance (scripts/build-ride-card.mts): each zone's
    // range runs from its shortest routed drive to its longest with room for
    // Nassau's traffic, rounded out to the five minutes, and driveMin is the
    // median of those drives.
    expect(cardMeta.source.engine).toMatch(/^OSRM /)
    expect(cardMeta.about).toMatch(/OpenStreetMap contributors, ODbL/)
    expect(card.zones.length).toBe(Object.keys(ZONES).length)
    const minutes = cardMeta.minutes as Record<string, number>
    for (const z of card.zones) {
      const r = rangeOf(z.duration)
      const hotels = DESTINATIONS.filter((d) => d.zone === z.code && d.hotelId)
      // One hotel has no point on a map we may use, so no drive of its own; it takes its area's range.
      expect(hotels.filter((d) => !(minutes[`hotel:${d.hotelId}`] > 0)).map((d) => d.id), z.code).toEqual(z.area === 'paradise-island' ? ['warwick-paradise-island'] : [])
      const drives = hotels.map((d) => minutes[`hotel:${d.hotelId}`]).filter((m) => m > 0)
      expect(drives.length, z.code).toBeGreaterThan(0)
      // The shortest drive to the nearest five minutes; the longest with room for traffic (times 1.4), up to the next five.
      expect(r.lo, z.code).toBe(Math.max(5, Math.round(Math.min(...drives) / 5) * 5))
      expect(r.hi, z.code).toBe(Math.max(r.lo + 5, Math.ceil((Math.max(...drives) * 1.4) / 5) * 5))
      // The typical drive, with no traffic, is in it (the low end is rounded, so within the two minutes that rounds away).
      expect(z.driveMin, z.code).toBeGreaterThanOrEqual(r.lo - 2.5)
      expect(z.driveMin, z.code).toBeLessThanOrEqual(r.hi)
      expect(z.driveMaxMin, z.code).toBe(ZONES[z.code].driveMaxMin)
    }
  })
})

describe('the words', () => {
  test('for guests: 3½ hours, 4 hours, 4½ hours', () => {
    expect(leadHoursText(210)).toBe('3½ hours')
    expect(leadHoursText(240)).toBe('4 hours')
    expect(leadHoursText(270)).toBe('4½ hours')
    expect(leadHoursText(150)).toBe('2½ hours')
    expect(leadHoursText(60)).toBe('1 hour')
    expect(leadHoursText(225)).toBe('3 hours 45 minutes')
  })
  test('for agents: whole words', () => {
    expect(leadWords(210)).toBe('3 hours 30 minutes')
    expect(leadWords(240)).toBe('4 hours')
    expect(leadWords(270)).toBe('4 hours 30 minutes')
  })
  test('the transfers FAQ says the whole rule, read from the zones (each area from its own airport)', () => {
    const faq = TRANSFER_FAQS.find((f) => f.q === 'How do we set the pickup for our flight home?')
    // The areas past the floor are named with their own lead; the rest share the 3½ hours. How long the driver waits
    // in the lobby is not promised until our partner says.
    const past = (Object.keys(ZONES) as TransferZone[]).filter((z) => zonePickupLeadMin(z) > MIN_PICKUP_LEAD_MIN)
    expect(past.map((z) => ZONES[z].label)).toEqual(['Paradise Island', 'Montagu & Eastern Road'])
    expect(faq?.a).toContain('we suggest a hotel pickup that leaves time for the drive and 3 hours at the airport, because flights to the United States clear US customs in Nassau before you board: 3½ hours before the flight from most hotels, and 3 hours 45 minutes from Paradise Island and Montagu & Eastern Road. You can change it. Be checked out and in the lobby at that time.')
    expect(faq?.a).not.toMatch(/waits ten minutes/)
    expect(faq?.a).not.toMatch(/—/)
  })
  test('agents read the same rule: the shortest lead, up to the longest, and where to get one hotel\'s own', () => {
    // Before an assistant knows the hotel it is told this (get_booking_terms,
    // check_transfer_timing without a destination), and sent to the tools that
    // give one hotel's own pickup time. Both figures are read from the code, as
    // the rule reads them, and held to the leads worked out by hand above.
    const longest = Math.max(MIN_PICKUP_LEAD_MIN, ...(Object.keys(ZONES) as TransferZone[]).map((z) => zonePickupLeadMin(z)))
    expect(longest).toBe(Math.max(...Object.values(LEADS)))
    expect(longest).toBe(225) // Paradise Island, 25–45 min.
    expect(PICKUP_RULE).toContain(`is ${leadWords(MIN_PICKUP_LEAD_MIN)} before the flight departs, or up to ${leadWords(longest)} from places farther from the airport`)
    expect(PICKUP_RULE).toContain('is 3 hours 30 minutes before the flight departs, or up to 3 hours 45 minutes from places')
    // Why so long: the three hours at the airport, and US customs in Nassau.
    expect(PICKUP_RULE).toContain(`the drive plus ${leadWords(AIRPORT_TIME_MIN)} there, because flights to the United States clear US customs in Nassau`)
    expect(PICKUP_RULE).toContain("check_transfer_timing with a destination, or get_transfer_quote, gives that place's own pickup time")
    expect(PICKUP_RULE).not.toMatch(/[–—]/)
    // One hotel's own rule is its row's lead.
    expect(pickupRuleFor({ id: 'grand-hyatt-baha-mar', name: 'Grand Hyatt Baha Mar' }))
      .toBe('the pickup for the flight home from Grand Hyatt Baha Mar is 3 hours 30 minutes before the flight departs')
    expect(pickupRuleFor({ id: 'atlantis-the-coral', name: 'The Coral at Atlantis' }))
      .toBe('the pickup for the flight home from The Coral at Atlantis is 3 hours 45 minutes before the flight departs')
  })
})
