import { describe, test, expect, afterAll, vi } from 'vitest'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  allFares,
  buildTip,
  cruisePort,
  ENTRY_RULES_URL,
  destinationByName,
  destinationsByName,
  fareFor,
  stayDestination,
  formatDay,
  formatTime,
  GROUP_INVITE,
  P2_TOUR_IDS,
  PHOTOS,
  PHOTO_WIDTH,
  PRIMARY_MARK,
  REPLY_PROMISE,
  RIDE_PHOTO,
  RIDE_PHOTO_2,
  SITE,
  TIP_TRACK,
  TIPS_MEDIA_BASE,
  TOUR_FALLBACK,
  TOUR_PHOTOS,
  TRIP_TIPS_POSTAL_ADDRESS,
  tourPhoto,
  toursPhoto,
  type BuiltTip,
  type TipContext,
  type TipKey,
} from '../../lib/trip-tips/emails'
import { FACEBOOK_GROUP } from '../../lib/facebook-group'
import { TIP_KEYS, TRACK_KEYS, planPerson, type Track } from '../../lib/trip-tips/plan'
import { AIRPORT_TIME_MIN, isExperienceDateBookable } from '../../lib/booking-window'
import { rideBooking, tourBooking } from './trip-tips-fakes'
import { DESTINATIONS, INCLUDED_PASSENGERS, MAX_TRANSFER_PASSENGERS, ZONES, getTransferPrice, zonePriceRange, type TransferDestination, type TransferZone } from '../../lib/airport-transfers'
import { AIRPORTS, AIRPORT_CODES } from '../../lib/airports'
import { experiences, tourPrice } from '../../lib/experiences'
import { TOUR_ZONE_OF_AREA } from '../../lib/tour-zones'
import { TRANSFER_AREAS, areaName } from '../../lib/transfer-areas'
import { PICKUP_PLACES } from '../../components/checkout/one-page/pickup-places'
import { POPUP_CODE, POPUP_PERCENT } from '../../lib/coupon-popup'
import { ADMIN_CHARGE_RATE } from '../../lib/refund-pricing'
import partnerMedia from '../../lib/partner-media.json'

/**
 * This site has no guests' Facebook group yet (lib/facebook-group: null), so no tip invites to one
 * (pinned below, against the real module). The invitation's code path is held here with a made-up
 * group, switchable per test.
 */
const fb = vi.hoisted(() => ({ group: { url: 'https://www.facebook.com/groups/test-guests-group', name: 'Test guests group' } as { url: string; name: string } | null }))
vi.mock('../../lib/facebook-group', () => ({ get FACEBOOK_GROUP() { return fb.group } }))

/*
 * The trip tips content, held to the site's own data. Every number in an
 * email must be one the site's pricing functions produce for that guest;
 * every tip carries one gold button with dark ink, the unsubscribe link and
 * at least one photo from the site, and no mailing address while the owner
 * wants none; nothing states a claim the fact base rules out. Fixtures are
 * fictional people on real rate-card places and catalogue tours: one airport,
 * one cruise port and three private tours in Nassau.
 */

const UNSUB = 'https://mapltoursbahamas.com/api/trip-tips/unsubscribe?e=guest%40example.com&t=abc123'
const base = { unsubscribeUrl: UNSUB }
/** The cruise port by the one name the fare card, the checkout's pickup list and a stored booking share. */
const PORT = 'Nassau Cruise Port (Prince George Wharf)'

const FIXTURES: Record<Track, TipContext[]> = {
  PROSPECT: [
    { ...base, track: 'PROSPECT', firstName: 'Maya' },
    { ...base, track: 'PROSPECT' },
  ],
  RIDE: [
    {
      ...base,
      track: 'RIDE',
      firstName: 'Jordan',
      hotel: 'Grand Hyatt Baha Mar',
      zone: 'NAS:cable-beach',
      arrival: { date: '2027-02-13', time: '13:40', flight: 'dl 1234' },
      departure: { date: '2027-02-20', time: '09:15', flight: 'DL 1235' },
      passengers: 2,
    },
    // An arrival only, after midnight, six of them.
    { ...base, track: 'RIDE', hotel: 'The Coral at Atlantis', zone: 'NAS:paradise-island', arrival: { date: '2027-03-01', time: '00:05', flight: null }, departure: null, passengers: 6 },
    // The least a RIDE tip can know: the landing day.
    { ...base, track: 'RIDE', arrival: { date: '2027-03-02', time: '', flight: null } },
    // Flying in to join a ship, and back from it: the ride's town end is the cruise port.
    {
      ...base,
      track: 'RIDE',
      firstName: 'Nina',
      hotel: PORT,
      zone: 'NAS:cruise-port',
      arrival: { date: '2027-03-06', time: '10:20', flight: 'AA 2417' },
      departure: { date: '2027-03-13', time: '08:30', flight: 'AA 2418' },
      passengers: 4,
    },
  ],
  TOUR: [
    {
      ...base,
      track: 'TOUR',
      firstName: 'Priya',
      // A TOUR booking stores no zone (plan.ts tripFacts): the hotel's own row on the card gives the fare.
      hotel: 'The Royal at Atlantis',
      tours: [{ title: 'Nassau Sightseeing Tour', date: '2027-02-18', experienceId: 201, travelers: 3 }],
      passengers: 3,
    },
    {
      ...base,
      track: 'TOUR',
      firstName: 'Sam',
      tours: [
        { title: 'Private Driver for Half a Day', date: '2027-03-10', experienceId: 203, travelers: 2 },
        { title: 'Nassau Tour with Flamingos & Fish Fry', date: '2027-03-08', experienceId: 202, travelers: 2 },
      ],
    },
    { ...base, track: 'TOUR', hotel: 'British Colonial Nassau', tours: [{ title: 'A tour we no longer list', date: '2027-03-12', experienceId: 999, travelers: 9 }], passengers: 9 },
    // A guest off a cruise ship: the tour picks them up at the port (the checkout's own place name).
    { ...base, track: 'TOUR', firstName: 'Lee', hotel: PORT, tours: [{ title: 'Nassau Tour with Flamingos & Fish Fry', date: '2027-03-12', experienceId: 202, travelers: 2 }], passengers: 2 },
    // A villa the guest typed, which is not on the fare card: the table of areas.
    { ...base, track: 'TOUR', firstName: 'Kai', hotel: 'Villa Sol, Cable Beach', tours: [{ title: 'Private Driver for Half a Day', date: '2027-03-05', experienceId: 203, travelers: 5 }], passengers: 5 },
  ],
  BOTH: [
    {
      ...base,
      track: 'BOTH',
      firstName: 'Alex',
      hotel: 'Grand Hyatt Baha Mar',
      zone: 'NAS:cable-beach',
      arrival: { date: '2027-04-10', time: '11:05', flight: 'AA 0987' },
      departure: { date: '2027-04-17', time: '08:30', flight: 'AA 0988' },
      tours: [{ title: 'Nassau Sightseeing Tour', date: '2027-04-12', experienceId: 201, travelers: 2 }],
      passengers: 2,
    },
    {
      ...base,
      track: 'BOTH',
      hotel: 'Sunrise Beach Club & Villas',
      zone: 'NAS:paradise-island',
      arrival: { date: '2027-02-20', time: '16:25', flight: 'WS 2700' },
      tours: [
        { title: 'Private Driver for Half a Day', date: '2027-02-24', experienceId: 203, travelers: 4 },
        { title: 'Nassau Tour with Flamingos & Fish Fry', date: '2027-02-22', experienceId: 202, travelers: 4 },
      ],
      passengers: 4,
    },
    // Only the ride HOME (hotel to the airport) and a tour: the planner picks b2 for
    // this guest; r1, r2 and b1 need a landing and refuse it.
    {
      ...base,
      track: 'BOTH',
      firstName: 'Sam',
      hotel: 'British Colonial Nassau',
      zone: 'NAS:downtown',
      arrival: null,
      departure: { date: '2027-03-25', time: '09:15', flight: 'AA 456' },
      tours: [{ title: 'Nassau Tour with Flamingos & Fish Fry', date: '2027-03-21', experienceId: 202, travelers: 2 }],
      passengers: 2,
    },
    // The same, off a ship at the end of a cruise.
    {
      ...base,
      track: 'BOTH',
      firstName: 'Nina',
      hotel: PORT,
      zone: 'NAS:cruise-port',
      arrival: null,
      departure: { date: '2027-03-25', time: '14:00', flight: 'AA 2418' },
      tours: [{ title: 'Nassau Sightseeing Tour', date: '2027-03-25', experienceId: 201, travelers: 4 }],
      passengers: 4,
    },
  ],
}

/** The keys that describe the landing and so need the arrival leg. */
const NEEDS_ARRIVAL: TipKey[] = ['r1_before_you_fly', 'r2_week_before', 'b1_before_you_fly']
const renders = (key: TipKey, ctx: TipContext) => !(NEEDS_ARRIVAL.includes(key) && !ctx.arrival)

type Case = { key: TipKey; ctx: TipContext; i: number; tip: BuiltTip }
const CASES: Case[] = TIP_KEYS.flatMap((key) =>
  FIXTURES[TIP_TRACK[key]].flatMap((ctx, i) => (renders(key, ctx) ? [{ key, ctx, i, tip: buildTip(key, ctx) }] : [])),
)
const name = (c: Case) => `${c.key}#${c.i}`

/** The words a reader sees: tags, comments and the doctype gone, entities decoded. */
const visible = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<!doctype[^>]*>/i, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#847;|&zwnj;/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim()

const all = (t: BuiltTip) => [t.subject, t.preheader, t.text, visible(t.html)]
const hrefs = (html: string) => Array.from(html.matchAll(/href="([^"]*)"/g)).map((m) => m[1].replace(/&amp;/g, '&').replace(/&quot;/g, '"'))
const dollars = (s: string) => Array.from(s.matchAll(/\$(\d[\d,]*)/g)).map((m) => Number(m[1].replace(/,/g, '')))
const range = (min: number, max: number) => (min === max ? `$${min}` : `$${min} to $${max}`)
/** The reply line as the HTML carries it: "24 hours" held together, so a phone never ends the email on "hours." alone. */
const REPLY_HTML = 'one of us will write back within 24&nbsp;hours.'
/** A source file of this site, its words as a reader gets them: JSX line breaks and &rsquo; undone. */
const sourceWords = (file: string) => readFileSync(join(__dirname, '../..', file), 'utf8').replace(/&rsquo;/g, '’').replace(/\\'/g, "'").replace(/\s+/g, ' ')

/**
 * The round-trip fare range of every zone, straight from zonePriceRange: the
 * fares every tip leads with (the owner's rule: "it should market the round trip").
 */
const ZONE_RANGES = (Object.keys(ZONES) as TransferZone[]).map((z) => ({ z, ...zonePriceRange(z, 'round_trip') }))
const ALL_MIN = Math.min(...ZONE_RANGES.map((r) => r.min))
const ALL_MAX = Math.max(...ZONE_RANGES.map((r) => r.max))
/**
 * The fare table (p1, and t1 for a place we cannot price): one row per area,
 * in the site's order, with the round-trip range over every row the card has
 * there. Worked out here from the card's rows, not from the builder.
 */
const AREA_RANGES = TRANSFER_AREAS.map((area) => {
  const fares = DESTINATIONS.filter((d) => ZONES[d.zone].area === area.slug).map((d) => getTransferPrice(d.id, 'round_trip')!)
  return { area: area.slug, name: areaName(area), min: Math.min(...fares), max: Math.max(...fares) }
})
const TABLE = AREA_RANGES.map((r) => `${r.name}: ${range(r.min, r.max)}`).join('\n')
/** The cheapest one-way fare on the rate card, the one one-way figure under a fare table; held to getTransferPrice too. */
const ONE_WAY_MIN = Math.min(...(Object.keys(ZONES) as TransferZone[]).map((z) => zonePriceRange(z, 'one_way').min))
/** What one more guest adds to a round trip, at every row and every party size past the one or two a fare covers. */
const EXTRAS = DESTINATIONS.flatMap((d) =>
  Array.from({ length: MAX_TRANSFER_PASSENGERS - INCLUDED_PASSENGERS }, (_, i) => INCLUDED_PASSENGERS + 1 + i).map((n) => getTransferPrice(d.id, 'round_trip', n)! - getTransferPrice(d.id, 'round_trip', n - 1)!),
)
const EXTRA_LINE = `Each extra guest adds ${range(Math.min(...EXTRAS), Math.max(...EXTRAS))} to a round trip, up to ${MAX_TRANSFER_PASSENGERS} of you in one vehicle.`
const GROUPS_LINE = `Groups of ${MAX_TRANSFER_PASSENGERS + 1} or more get a price by email.`
const UNDER_TABLE = `${EXTRA_LINE} Only need one way? Fares start at $${ONE_WAY_MIN}. ${GROUPS_LINE}`
/** p2's three, which are the catalogue's three: the flamingos and the Fish Fry, the sights in two hours, a driver for half a day. */
const P2_IDS = [202, 201, 203, 204]
const exp = (id: number) => experiences.find((e) => e.id === id)!
/** The row a tour guest's pickup place has on the card: their hotel's, or the port's when they come off a ship. */
const rowFor = (ctx: TipContext): TransferDestination | undefined =>
  DESTINATIONS.find((d) => d.name.toLowerCase() === (ctx.hotel ?? '').trim().toLowerCase())

/** Every dollar figure a tip may print for this guest, computed here from the site's functions, not from the builder. */
function allowedDollars(key: TipKey, ctx: TipContext): Set<number> {
  const s = new Set<number>()
  const extras = () => (s.add(Math.min(...EXTRAS)), s.add(Math.max(...EXTRAS)))
  // The fare table: its round-trip figures, and the two lines under it.
  const table = () => (AREA_RANGES.forEach((r) => (s.add(r.min), s.add(r.max))), s.add(ONE_WAY_MIN), extras())
  if (key === 'p1_ride_costs') table()
  if (key === 'p1_ride_costs' || key === 'p3_before_you_land') s.add(ALL_MIN)
  if (key === 'p2_tours') P2_IDS.forEach((id) => s.add(tourPrice(exp(id).pricing, 1)))
  if (key === 't1_airport_ride') {
    const row = rowFor(ctx)
    const party = ctx.passengers ?? ctx.tours?.[0]?.travelers ?? null
    // A party too big to price online is shown the fare for one or two, labelled as such.
    const pax = party === null || party > MAX_TRANSFER_PASSENGERS ? INCLUDED_PASSENGERS : party
    if (row) {
      s.add(getTransferPrice(row.id, 'one_way', pax)!)
      s.add(getTransferPrice(row.id, 'round_trip', pax)!)
      if (party === null || party > MAX_TRANSFER_PASSENGERS) extras()
    } else table()
  }
  return s
}

describe('the ten tips and their tracks', () => {
  test('every key the planner knows has a builder, on the same track', () => {
    expect(Object.keys(TIP_TRACK).sort()).toEqual([...TIP_KEYS].sort())
    for (const [track, keys] of Object.entries(TRACK_KEYS)) for (const k of keys) expect(TIP_TRACK[k], k).toBe(track)
  })

  test('a tip never renders for another track, so a booked guest can never get the code', () => {
    const legs = { arrival: { date: '2027-02-13', time: '13:40', flight: null }, departure: { date: '2027-02-20', time: '09:15', flight: null } }
    for (const key of TIP_KEYS) {
      for (const track of ['PROSPECT', 'RIDE', 'TOUR', 'BOTH'] as const) {
        const ctx = { ...base, track, ...legs }
        if (track === TIP_TRACK[key]) expect(() => buildTip(key, ctx)).not.toThrow()
        else expect(() => buildTip(key, ctx), `${key} for ${track}`).toThrow(/tip, not for track/)
      }
    }
    // Case is forgiven; anything else is not.
    expect(() => buildTip('p1_ride_costs', { ...base, track: 'prospect' as Track })).not.toThrow()
    expect(() => buildTip('p1_ride_costs', { ...base, track: undefined as unknown as Track })).toThrow()
  })

  test('no unsubscribe link means no email; no mailing address is needed', () => {
    expect(() => buildTip('p1_ride_costs', { ...base, track: 'PROSPECT', unsubscribeUrl: '' })).toThrow(/unsubscribe/)
    expect(() => buildTip('p1_ride_costs', { ...base, track: 'PROSPECT', unsubscribeUrl: 'http://mapltoursbahamas.com/x' })).toThrow(/unsubscribe/)
    expect(() => buildTip('p1_ride_costs', { ...base, track: 'PROSPECT', unsubscribeUrl: 'javascript:alert(1)' })).toThrow(/unsubscribe/)
    expect(() => buildTip('nope' as TipKey, { ...base, track: 'PROSPECT' })).toThrow(/unknown tip/)
    // The owner's choice: no address. The one constant is null (tests/unit/trip-tips-postal.spec.ts sets it).
    expect(TRIP_TIPS_POSTAL_ADDRESS).toBeNull()
    expect(() => buildTip('p1_ride_costs', { ...base, track: 'PROSPECT' })).not.toThrow()
  })
})

describe.each(CASES.map((c) => [name(c), c] as const))('%s', (_n, c) => {
  const { key, ctx, tip } = c
  const booked = TIP_TRACK[key] !== 'PROSPECT'

  test('no em or en dashes, no exclamation marks, the brand in full and in mixed case', () => {
    for (const s of all(tip)) {
      expect(s).not.toMatch(/[–—]/)
      expect(s).not.toMatch(/!/)
      expect(s).not.toMatch(/MAPL TOURS/)
      // "MAPL Tours" never stands without its country, and the country never loses its article in running text.
      expect(s).not.toMatch(/MAPL Tours(?! Bahamas)/)
      expect(s).not.toMatch(/\bin Bahamas\b|\bthe Bahamas\b/)
    }
    expect(tip.text).toMatch(/MAPL Tours Bahamas/)
    expect(visible(tip.html)).toMatch(/MAPL Tours Bahamas/)
  })

  test('no claim the fact base rules out', () => {
    const banned = [
      /\bcollect(s|ed|ing)? you\b/i,
      /most (booked|popular)|people book most|best.?sell/i,
      /\brating|\breviews?\b|testimonial|★|stars?\b/i,
      // A group price names its limit beside it, never "one price for any group".
      /one price (for|covers) (any|your|every) group|same price for any/i,
      // A round trip is twice one way on this card: never a saving.
      /\bsav(e|es|ing|ings)\b|\bcheaper\b|\bdiscount|less than two|% less/i,
      // What a fare covers is one or two guests, and what a tour costs is for the group.
      /per vehicle|whole vehicle|up to 4\b|1 to 4\b|\bflat (price|fare|rate)|per person|per head|\ba head\b/i,
      /no account needed/i,
      /itemi[sz]ed|all-in/i,
      /refunded in full or rescheduled/i,
      /child seat|car seat|luggage|suitcase|wait(s)? (up to|for) \d+ ?min/i,
      /UTC|GMT|time zone|daylight|\bEST\b|\bEDT\b/i,
      /\bSIM\b|Digicel|\bFlow\b|\bBTC\b|\bAliv\b/i,
      /\bvisa (is|are)? ?(not )?(required|needed)/i,
      /inside (the )?arrivals|outside (the )?arrivals|sixth car rental|the (evening|day) before (a|your) (morning|landing|pickup)/i,
      /entr(y|ies|ance)( fees?)? (is |are )?included|lunch (is )?included|seamless|hassle.?free|unforgettable|\bparadise\b(?! island)|last chance|don.t miss|limited spots/i,
      // Drive times: never stated in a tip, to or from the airport.
      /\b\d+ ?(to \d+ ?)?(min|mins|minutes|hrs?|hours?) (from|to) (NAS\b|Nassau airport|the airport|the port|your hotel)|\bunder \d+ min|\bthe drive\b|\d+ ?(to \d+ ?)?min(ute)?s?\b/i,
      // Lead time: tour days count from midnight in Nassau, not 12 (or 24) hours before they start.
      /(12|24) hours (before|ahead of) (a|the|your) tour|bookings close (12|24) hours (ahead|before a tour)/i,
      // A booked guest at the airport is not sent to an inbox that answers in 24 hours.
      /within ten minutes|details in your confirmation email/i,
      /one near each resort area|both days work|everything is booked/i,
      // Our tours are private (lib/help-faqs.ts, "Is transportation included?"): never shared with other guests.
      /\bshared\b|other guests|group (excursion|tour)s?\b/i,
      // What our partner has yet to confirm (docs/partners/jermaine-site.json, questions): the air conditioning,
      // what is on board, a sign, languages; and there is no guide, only the driver.
      /air.?condition|\bwi-?fi\b|(water|drinks?) on board|\bsign with\b|\b(on|holding) a sign\b|\bguid(e|es|ed)\b|\b(English|Spanish|Creole)\b/i,
      /ticket (is )?included|net rate/i,
      // The digital arrival card is a pilot on flights nobody has named (ENTRY_RULES_URL's note): not in a tip yet.
      /digital (arrival|entry|immigration) card|\bonline (arrival|entry) (card|form)/i,
      // Our cancellation is the 48-hour rule, paid online.
      /free cancellation|cancel for free|cash on arrival|PayPal/i,
    ]
    for (const s of all(tip)) for (const re of banned) expect(s, `${re}`).not.toMatch(re)
  })

  // A tour's detail fields are its own page's to state (and may change as our partner answers its
  // questions); a tip states only what the site says of every tour. "As written": the whole line,
  // never a longer word that starts with its last one.
  test('nothing from a tour’s detail fields is stated as written', () => {
    const text = tip.text.toLowerCase()
    const asWritten = (line: string) => new RegExp(`(?<![\\p{L}\\p{N}])${line.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u')
    expect(asWritten('A card or cash for lunch').test('a card or cash for lunch, please')).toBe(true)
    expect(asWritten('A card or cash for lunch').test('a card or cash for lunches')).toBe(false)
    for (const e of experiences) {
      const draft = [e.about, e.ages, e.fitness, ...(e.included ?? []), ...(e.notIncluded ?? []), ...(e.bring ?? []), ...(e.additionalInfo ?? [])]
      for (const line of draft) if (typeof line === 'string' && line.length >= 20) expect(text, `${e.id}: ${line}`).not.toMatch(asWritten(line))
    }
  })

  test('exactly one gold button, dark ink on it and never white, and it is in the text version too', () => {
    expect(PRIMARY_MARK).toBe('bgcolor="#FFC72C"')
    expect(tip.html.split(PRIMARY_MARK).length - 1).toBe(1)
    const pill = tip.html.slice(tip.html.indexOf(PRIMARY_MARK))
    const href = /href="([^"]+)"/.exec(pill)![1].replace(/&amp;/g, '&')
    expect(pill).toMatch(/color:#10262B;font-size:19px;font-weight:700/)
    expect(tip.text).toContain(href)
    expect(tip.html).not.toMatch(/color:#FFFFFF|color:#fff\b/i)
  })

  test('the unsubscribe link and the why line in both versions, and no mailing address', () => {
    expect(hrefs(tip.html)).toContain(UNSUB)
    expect(tip.text).toContain(`Unsubscribe: ${UNSUB}`)
    for (const s of [visible(tip.html), tip.text]) {
      expect(s).not.toMatch(/Jimmy Cliff|Boulevard|St\. James|P\.? ?O\.? Box/i)
    }
    // The footer comes last: the why line, the unsubscribe line, the privacy link, then, in an email that shows a
    // photo, the page that names who took it (some photos' licences ask for that), nothing between.
    const creditLine = /<img /.test(tip.html) ? `\\n<p [^>]*><a class="tl" href="[^"]*\\/credits\\?[^"]*_credits"[^>]*>Photo credits<\\/a><\\/p>` : ''
    expect(tip.html.lastIndexOf(UNSUB.replace(/&/g, '&amp;'))).toBeGreaterThan(tip.html.lastIndexOf(PRIMARY_MARK))
    expect(tip.text.endsWith(`Unsubscribe: ${UNSUB}\nPrivacy: ${SITE}/privacy?utm_source=trip_tips&utm_medium=email&utm_campaign=trip_tips&utm_content=${key}_privacy\n`)).toBe(true)
    expect(tip.html).toMatch(new RegExp(`>Unsubscribe<\\/a><\\/p>\\n<p [^>]*><a class="tl" href="[^"]*\\/privacy\\?[^"]*"[^>]*>Privacy<\\/a><\\/p>${creditLine}\\n<\\/div>`))
    // The why line, last so the footer's order above is checked whatever it says: the consent label's
    // own words (lib/trip-tips.ts TIPS_LABEL, "trip tips from MAPL Tours Bahamas").
    for (const s of [visible(tip.html), tip.text]) {
      expect(s).toMatch(booked ? /You asked MAPL Tours Bahamas for trip tips, so we send a few that fit your booking\./ : /You asked MAPL Tours Bahamas for trip tips\./)
    }
  })

  // The guests' Facebook group, once this site has one: in every tip, seen, not
  // tucked into the footer. Its own section, once, after the tip's content
  // and before the reply line, in both versions.
  test('invites to the guests’ Facebook group once, as its own section just before the reply line', () => {
    expect(hrefs(tip.html).filter((h) => h === FACEBOOK_GROUP!.url)).toHaveLength(1)
    const invite = tip.html.indexOf(FACEBOOK_GROUP!.url)
    expect(invite).toBeGreaterThan(tip.html.lastIndexOf(PRIMARY_MARK))
    expect(invite).toBeLessThan(tip.html.indexOf(REPLY_HTML))
    expect(invite).toBeLessThan(tip.html.indexOf('<hr '))
    // A card of its own: 32px above, the reply line 32px below.
    expect(tip.html).toMatch(new RegExp(`<table [^>]*style="width:100%;margin:32px 0 0;[^"]*"><tr><td bgcolor="#EAF4F6"[^>]*><p [^>]*font-weight:700;[^>]*>${GROUP_INVITE.lead.replace('?', '\\?')}</p><p [^>]*><a class="tl" href="${FACEBOOK_GROUP!.url}"[^>]*>${GROUP_INVITE.label}</a></p></td></tr></table>\n<p style="[^"]*margin-top:32px;">`))
    expect(tip.text).toContain(`${GROUP_INVITE.lead} ${GROUP_INVITE.label}: ${FACEBOOK_GROUP!.url}\n\n`)
    expect(tip.text.indexOf(FACEBOOK_GROUP!.url)).toBeLessThan(tip.text.indexOf(REPLY_PROMISE))
    expect(tip.text.split(FACEBOOK_GROUP!.url)).toHaveLength(2)
  })

  test('a hidden preheader, the subject as the title, a light document under Gmail’s clip size', () => {
    expect(tip.preheader.length).toBeGreaterThan(20)
    expect(tip.preheader.length).toBeLessThanOrEqual(150)
    expect(tip.html).toContain(`display:none;mso-hide:all;`)
    expect(visible(tip.html).startsWith(`${tip.subject} ${tip.preheader}`)).toBe(true)
    expect(tip.subject.length).toBeLessThanOrEqual(60)
    expect(Buffer.byteLength(tip.html)).toBeLessThan(102 * 1024)
    expect(tip.html).toMatch(/<html lang="en">/)
    expect(tip.html).toMatch(/role="article"/)
    expect(tip.html.match(/<h1\b/g)?.length).toBe(1)
  })

  // The group invitation is the same in every tip, so it has a ceiling of its
  // own and each tip keeps its 250 words for what only it says.
  test('short: 250 words or fewer on screen, footer included, plus the shared group invitation', () => {
    const words = (t: string) => t.split(/\s+/).filter((w) => /[A-Za-z0-9$]/.test(w)).length
    const invite = `${GROUP_INVITE.lead} ${GROUP_INVITE.label}`
    expect(words(invite)).toBeLessThanOrEqual(9)
    const shown = visible(tip.html.replace(/<head>[\s\S]*?<\/head>/, '').replace(/<div style="display:none[\s\S]*?<\/div>/, ''))
    expect(shown).toContain(invite)
    expect(words(shown.replace(invite, ''))).toBeLessThanOrEqual(250)
  })

  test('at least one photo, each a site-hosted JPEG with width, height, alt, display:block, no border and rounded corners, after the button', () => {
    const imgs = tip.html.match(/<img\b[^>]*>/g) ?? []
    expect(imgs.length).toBeGreaterThanOrEqual(1)
    expect(imgs.length).toBeLessThanOrEqual(2)
    for (const img of imgs) {
      const file = new RegExp(`src="${TIPS_MEDIA_BASE.replace(/[./]/g, '\\$&')}([a-z-]+\\.jpg)"`).exec(img)?.[1]
      expect(file, img).toBeTruthy()
      const photo = Object.values(PHOTOS).find((p) => p.file === file)!
      expect(photo, file).toBeTruthy()
      expect(img).toContain(` width="${PHOTO_WIDTH}"`)
      expect(img).toContain(` height="${Math.round((PHOTO_WIDTH * photo.height) / photo.width)}"`)
      expect(img).toMatch(/ alt="[^"]{20,}"/)
      expect(img).toMatch(/style="display:block;[^"]*border:0;border-radius:14px;/)
      expect(img).toContain(' border="0"')
    }
    // No photo sits above the one gold button, so none moves it down a phone's first screen.
    expect(tip.html.indexOf('<img ')).toBeGreaterThan(tip.html.indexOf(PRIMARY_MARK))
    // The plain text carries no pictures.
    expect(tip.text).not.toMatch(/\.jpg|media\/partners/)
  })

  test('every link is this site with trip tips attribution, the immigration department’s page, the unsubscribe link or the guests’ Facebook group', () => {
    for (const h of hrefs(tip.html)) {
      if (h === UNSUB || h === ENTRY_RULES_URL || h === FACEBOOK_GROUP!.url) continue
      expect(h.startsWith(`${SITE}/`), h).toBe(true)
      expect(h).toMatch(/[?&]utm_campaign=trip_tips(&|$)/)
      expect(h).toMatch(new RegExp(`[?&]utm_content=${key}_`))
    }
  })

  test('every dollar figure is the site’s own number for this guest', () => {
    const ok = allowedDollars(key, ctx)
    for (const s of all(tip)) for (const n of dollars(s)) expect(ok.has(n), `$${n} in ${s.slice(0, 80)}`).toBe(true)
    if (!['p1_ride_costs', 'p2_tours', 'p3_before_you_land', 't1_airport_ride'].includes(key)) expect(dollars(tip.text)).toEqual([])
  })

  // The administration charge is "a 10%", the usual tip "about 15%", the code's 5% its own: the word
  // before each tells them apart, and no other percentage belongs in a tip.
  test('percentages: the administration charge in p4 only, the usual tip beside the money line, and the code’s 5% for prospects only', () => {
    const charge = Math.round(ADMIN_CHARGE_RATE * 100)
    expect(charge).toBe(10)
    for (const s of all(tip)) {
      for (const m of Array.from(s.matchAll(/(\S+ )?(\d+)%/g))) {
        const pct = Number(m[2])
        if (pct === charge && m[1] === 'a ') expect(key).toBe('p4_booking_rules')
        else if (pct === 15 && m[1] === 'about ') expect(['p3_before_you_land', 'r2_week_before']).toContain(key)
        else if (pct === POPUP_PERCENT) expect(booked).toBe(false)
        else throw new Error(`unexpected ${m[0]}`)
      }
    }
  })

  test('the welcome code (BAHAMAS5 here) only for people who have not booked, and only as the popup states it', () => {
    expect(POPUP_CODE).toBe('BAHAMAS5')
    const line = `${POPUP_CODE} takes ${POPUP_PERCENT}% off your first ride or tour, once per email.`
    for (const s of [tip.text, visible(tip.html)]) {
      if (booked) {
        expect(s).not.toContain(POPUP_CODE)
        expect(s).not.toMatch(/% off/)
      } else {
        expect(s).toContain(line)
        expect(s.split(POPUP_CODE).length - 1).toBe(1)
      }
    }
  })

  if (TIP_TRACK[key] === 'RIDE') {
    test('the RIDE track never pitches a tour', () => {
      for (const s of [...all(tip), ...hrefs(tip.html)]) {
        const t = s.replace(/MAPL Tours/g, '').replace(/mapltoursbahamas/g, '')
        expect(t).not.toMatch(/\btours?\b/i)
        expect(t).not.toMatch(/\/explore|\/experience|day off the resort/i)
        // Our partner's tours: the flamingos, the Fish Fry, the sights and the half-day driver.
        expect(t).not.toMatch(/flamingo|fish fry|ardastra|arawak|staircase|\bforts?\b|sightseeing|old nassau|\blunch\b|half a day|all-aboard/i)
      }
    })
  }

  if (booked) {
    test('a booked guest’s button opens their booking, or prices the ride they have not booked', () => {
      const pill = tip.html.slice(tip.html.indexOf(PRIMARY_MARK))
      const href = /href="([^"]+)"/.exec(pill)![1]
      if (key === 't1_airport_ride') expect(href).toMatch(/^https:\/\/mapltoursbahamas\.com\/transfers[/?]/)
      else expect(href).toMatch(/^https:\/\/mapltoursbahamas\.com\/profile\?/)
    })
  }
})

describe('the numbers and names come from the site', () => {
  const pick = (key: TipKey, i = 0) => CASES.find((c) => c.key === key && c.i === i)!.tip

  test('r1: the owner’s preheader for every guest, never the date or the flight number as typed', () => {
    const r1s = CASES.filter((c) => c.key === 'r1_before_you_fly')
    expect(r1s.length).toBeGreaterThan(0)
    for (const c of r1s) {
      expect(c.tip.preheader).toBe('Your driver waits at arrivals with your name, even if your flight lands late.')
    }
  })

  test('t1: the round trip is the bold price; one way is a plain second line', () => {
    const html = pick('t1_airport_ride').html
    const rt = html.indexOf('Round trip'), ow = html.indexOf('One way')
    expect(rt).toBeGreaterThan(-1)
    expect(ow).toBeGreaterThan(rt)
    const oneWayRow = html.slice(ow, html.indexOf('</tr>', ow))
    expect(oneWayRow).not.toMatch(/<strong|<b[\s>]|font-weight:\s*(600|700|bold)/)
    const roundTripValue = html.slice(rt, ow).split('</th>')[1] ?? ''
    expect(roundTripValue).toMatch(/<b[\s>]/)
  })

  test('p1: every area we drive to and its round trip, in the site’s order, with no drive time', () => {
    const t = pick('p1_ride_costs').text
    expect(t).toContain(`\n\n${TABLE}\n\n${UNDER_TABLE}\n\n`)
    // Seven rows, one per area, Paradise Island first as the site lists them, the port among them.
    expect(AREA_RANGES.map((r) => r.name)).toEqual(['Paradise Island', 'Cable Beach & Baha Mar', 'Downtown Nassau', 'Nassau Cruise Port', 'Lyford Cay & Love Beach', 'South Ocean & Albany', 'Montagu & Eastern Road'])
    expect(new Set(AREA_RANGES.map((r) => r.area))).toEqual(new Set(Object.values(ZONES).map((z) => z.area)))
    expect(pick('p1_ride_costs').preheader).toBe(`From $${ALL_MIN} round trip for 1 or 2 guests: one fixed fare from Nassau airport, with nothing added at checkout.`)
    // Where every ride goes and who a fare covers, before any figure.
    expect(t).toContain('Know your fare before you land. We drive from Nassau airport to hotels, villas and the cruise port in Nassau and on Paradise Island, in a private car or van with nobody else on board. A fare covers 1 or 2 guests, bridge toll and all. Here’s the round trip:')
    expect(t).toContain('Know where you’re staying? See your hotel’s fare: ')
    for (const z of Object.values(ZONES)) expect(t).not.toContain(z.duration.replace(/\s*[–—]\s*/g, ' to ').replace(/ from [A-Z]{3}$/, ''))
  })

  test('p1: what it says a fare covers is the ride answers’ own: the vehicle, the driver and the bridge toll, for one or two, nothing added at checkout', () => {
    const answers = sourceWords('lib/airport-transfers-content.ts')
    expect(INCLUDED_PASSENGERS).toBe(2)
    for (const words of ['A private vehicle for your party alone, your driver and any bridge toll, for ${INCLUDED_WORDS}.', 'It is all-in: nothing is added at checkout.', 'or more get a price by email.', 'You never share it with other passengers']) expect(answers).toContain(words)
  })

  test('p1: once a fare depends on the hotel, its area’s row shows the range', () => {
    // A made-up villa dearer than the rest of Cable Beach, added for this test only.
    const hyatt = DESTINATIONS.find((d) => d.id === 'grand-hyatt-baha-mar')!
    const villa = { ...hyatt, id: 'test-dearer-villa', name: 'Test Dearer Villa', hotelId: null, baseRate: hyatt.baseRate + 30 }
    DESTINATIONS.push(villa)
    try {
      const dear = getTransferPrice(villa.id, 'round_trip')!
      expect(dear).toBeGreaterThan(ALL_MIN)
      expect(buildTip('p1_ride_costs', FIXTURES.PROSPECT[0]).text).toContain(`\nCable Beach & Baha Mar: $${ALL_MIN} to $${dear}\n`)
    } finally {
      DESTINATIONS.splice(DESTINATIONS.indexOf(villa), 1)
    }
    expect(buildTip('p1_ride_costs', FIXTURES.PROSPECT[0]).text).toContain(`\nCable Beach & Baha Mar: $${ALL_MIN}\n`)
  })

  test('p1: the fares by hand, from the card’s costs', () => {
    // What a ride costs us for one or two guests, one way (lib/ride-card.json; each zone's `basis` says where
    // the figure comes from): Cable Beach $22, Lyford Cay $29, South Ocean $35, Downtown $36, the cruise
    // port $39, Montagu $47, Paradise Island $50 with the bridge toll in it. The site's price is the cost x 1.15,
    // + $0.30, / 0.963, rounded up; a round trip is two one-way costs. Cable Beach: 44 x 1.15 = 50.60,
    // + 0.30 = 50.90, / 0.963 = 52.86, so $53. The port: 78 x 1.15 = 89.70, + 0.30 = 90.00, / 0.963 = 93.46,
    // so $94. Paradise Island: 100 x 1.15 = 115, + 0.30 = 115.30, / 0.963 = 119.73, so $120.
    expect(AREA_RANGES.map((r) => `${r.area} ${range(r.min, r.max)}`)).toEqual(['paradise-island $120', 'cable-beach $53', 'downtown $87', 'cruise-port $94', 'lyford-cay $70', 'south-ocean $84', 'montagu $113'])
    const site = (cost: number) => Math.ceil((cost * 1.15 + 0.3) / 0.963 - 1e-9)
    for (const r of AREA_RANGES) {
      const rows = DESTINATIONS.filter((d) => ZONES[d.zone].area === r.area)
      expect(rows.length, r.area).toBeGreaterThan(0)
      for (const d of rows) expect(getTransferPrice(d.id, 'round_trip'), d.id).toBe(site(2 * d.baseRate))
    }
  })

  test('the table’s fares are the card’s: one zone an area, the cheapest one way, the dearest round trip', () => {
    expect(Object.keys(ZONES)).toEqual(expect.arrayContaining(['NAS:paradise-island', 'NAS:cable-beach', 'NAS:downtown', 'NAS:cruise-port', 'NAS:lyford-cay', 'NAS:south-ocean', 'NAS:montagu']))
    expect(Object.keys(ZONES)).toHaveLength(7)
    // The cheapest one way: Cable Beach, $22 x 1.15 = 25.30, + 0.30 = 25.60, / 0.963 = 26.58, so $27.
    expect(ONE_WAY_MIN).toBe(27)
    expect(ONE_WAY_MIN).toBe(Math.min(...DESTINATIONS.map((d) => getTransferPrice(d.id, 'one_way')!)))
    expect(ALL_MIN).toBe(Math.min(...DESTINATIONS.map((d) => getTransferPrice(d.id, 'round_trip')!)))
    expect(ALL_MAX).toBe(Math.max(...DESTINATIONS.map((d) => getTransferPrice(d.id, 'round_trip')!)))
    expect(allFares('round_trip')).toEqual({ min: ALL_MIN, max: ALL_MAX })
    expect(allFares('one_way').min).toBe(ONE_WAY_MIN)
  })

  test('p3: the helper under the button prices the round trip: the card’s cheapest, with who it covers', () => {
    expect(pick('p3_before_you_land').text).toMatch(new RegExp(`\\nPrice my ride: \\S+\\nFixed fares to your hotel, from \\$${ALL_MIN} round trip for 1 or 2 guests\\.\\n`))
  })

  test('p1 and the t1 tables: what each guest past two adds, the one way, and the way for eight or more', () => {
    expect(Math.min(...EXTRAS)).toBeGreaterThan(0)
    expect(UNDER_TABLE).toBe('Each extra guest adds $9 to $11 to a round trip, up to 7 of you in one vehicle. Only need one way? Fares start at $27. Groups of 8 or more get a price by email.')
    expect(pick('p1_ride_costs').text).toContain(UNDER_TABLE)
    // No hotel, and a villa the guest typed.
    for (const i of [1, 4]) expect(pick('t1_airport_ride', i).text).toContain(`${TABLE}\n\n${UNDER_TABLE}`)
    // A party of 9 at a hotel on the card: the same two lines, without the one way its own rows show.
    expect(pick('t1_airport_ride', 2).text).toContain(`\n\n${EXTRA_LINE} ${GROUPS_LINE}\n\n`)
  })

  test('p2: the catalogue’s four tours, each with its duration and its price for the group, the limit beside it', () => {
    const t = pick('p2_tours').text
    expect([...P2_TOUR_IDS]).toEqual(P2_IDS)
    // All of them: a tour added to the catalogue makes "all four" untrue, so it fails here.
    expect(experiences.map((e) => e.id).sort()).toEqual([...P2_IDS].sort())
    for (const id of P2_IDS) {
      const e = exp(id)
      const zones = Object.keys(e.pricing.zoneRates ?? {})
      expect(zones, `${id}`).toEqual(['nassau'])
      expect(e.pricing.mode, `${id}`).toBe('group')
      // The price is the group's up to the limit it names, and one guest past it costs more.
      const limit = e.pricing.tierMax
      for (let n = 1; n <= limit; n++) expect(tourPrice(e.pricing, n), `${id} x${n}`).toBe(tourPrice(e.pricing, 1))
      expect(tourPrice(e.pricing, limit + 1), `${id}`).toBeGreaterThan(tourPrice(e.pricing, 1))
      expect(t).toContain(`${e.title.replace(/'/g, '’')} (${e.duration}): $${tourPrice(e.pricing, 1)} for up to ${limit} people`)
    }
    // Hotel or villa: the ride to the dolphins does not pick up at the port (Dolphin Encounters asks cruise guests to
    // book through their ship), so the line every tour shares no longer names it.
    expect(t).toContain('Every tour is just your group and your own licensed local driver, in a private car or van, with pickup at your hotel or your villa. Here are all four, each with one price for the group:')
    // The cruise line under the table of every tour names the exception (lib/tour-facts hotelOnlyTours).
    expect(t).toContain('Times run from pickup to drop-off. Entry fees and lunch are paid there, as you go. On a cruise? Your driver picks you up at the Nassau Cruise Port and plans the time around your ship’s all-aboard time, on every tour but the Ride to the Dolphins and Back, which starts at a hotel or villa.')
    // One region, every ride area in it, so one price a tour and no "from" in the table.
    expect(new Set(Object.values(TOUR_ZONE_OF_AREA))).toEqual(new Set(['nassau']))
    expect(t).not.toMatch(/: from \$/)
    // Private, never shared (lib/help-faqs.ts).
    for (const s of all(pick('p2_tours'))) expect(s).not.toMatch(/shared|other guests/i)
  })

  test('p2: the preheader’s price is the cheapest tour’s, with its unit, and stands beside nothing the price leaves out', () => {
    const pre = pick('p2_tours').preheader
    // Of the three days out it names: the ride to the dolphins' $120 leaves out the dolphin program, paid to the attraction.
    const cheapest = Math.min(...P2_IDS.filter((id) => id !== 204).map((id) => tourPrice(exp(id).pricing, 1)))
    for (const m of Array.from(pre.matchAll(/\$\d[\d,]*( for up to \d people)?/g))) expect(m[1], m[0]).toBeTruthy()
    expect(pre).toBe(`Flamingos and the Fish Fry, the sights of old Nassau, or a plan of your own: from $${cheapest} for up to 5 people, with pickup included.`)
    expect(tourPrice(exp(201).pricing, 5)).toBe(cheapest)
    // Lunch and entry fees are paid there (lib/help-faqs.ts, "Are entry fees and lunch included?"): the preheader promises neither.
    expect(pre).not.toMatch(/lunch|entry/i)
  })

  test('the tour lead time matches the booking window: a Friday tour by noon on Thursday, winter and summer', () => {
    // Nassau is five hours behind UTC in winter and four in summer: the same noon, two instants.
    for (const [friday, before, after] of [
      ['2027-01-15', '2027-01-14T16:59:00Z', '2027-01-14T17:01:00Z'],
      ['2027-07-16', '2027-07-15T15:59:00Z', '2027-07-15T16:01:00Z'],
    ]) {
      expect(formatDay(friday)).toMatch(/^Friday/)
      expect(isExperienceDateBookable(friday, new Date(before)), before).toBe(true)
      expect(isExperienceDateBookable(friday, new Date(after)), after).toBe(false)
    }
    expect(pick('p2_tours').text).toContain('Book a Friday tour by noon on Thursday: tour days count from midnight in Nassau.')
    expect(pick('p4_booking_rules').text).toContain('How far ahead: Book a ride at least 12 hours before pickup. Tour days count from midnight in Nassau, so book a Friday tour by noon on Thursday.')
  })

  test('p4: the cancel window also ends when the tour or pickup begins, and the preheader names the 10% charge', () => {
    const t = pick('p4_booking_rules')
    expect(t.text).toContain('If you cancel within 48 hours of booking, and before the tour or pickup begins, we refund what you paid, less a 10% administration charge.')
    expect(t.preheader).toContain('48 hours to cancel, less a 10% charge')
  })

  test('r1: the guest’s own landing, flight, airport, place, party and pickup home', () => {
    const t = pick('r1_before_you_fly').text
    expect(t).toContain('Flight lands: Saturday, February 13, 1:40 pm Nassau time, flight DL 1234')
    // The airport by the name its signs print (lib/airports).
    expect(t).toContain(`Airport: ${AIRPORTS.NAS.name} (NAS)\nTo: Grand Hyatt Baha Mar`)
    expect(AIRPORTS.NAS.name).toBe('Lynden Pindling International Airport')
    expect(t).toContain('Party: 2 guests')
    expect(t).toContain('Flying home: Hotel pickup Saturday, February 20, 9:15 am Nassau time')
    expect(pick('r1_before_you_fly').subject).toBe('How we meet you at Nassau airport (NAS)')
    expect(pick('r1_before_you_fly', 1).text).toContain('Flight lands: Monday, March 1, 12:05 am Nassau time\nAirport: Lynden Pindling International Airport (NAS)\nTo: The Coral at Atlantis\nParty: 6 guests\n')
    // No zone and no hotel: the one airport every ride meets a flight at, and nothing invented beside it.
    expect(AIRPORT_CODES).toEqual(['NAS'])
    expect(pick('r1_before_you_fly', 2).subject).toBe('How we meet you at Nassau airport (NAS)')
    expect(pick('r1_before_you_fly', 2).text).toContain('Flight lands: Tuesday, March 2\nAirport: Lynden Pindling International Airport (NAS)\n\nView my booking')
    // From the cruise port the pickup home is the port's, never a hotel's.
    expect(pick('r1_before_you_fly', 3).text).toContain(`To: ${PORT}\nParty: 4 guests\nFlying home: Port pickup Saturday, March 13, 8:30 am Nassau time`)
  })

  test('a name finds its own row on the card: one hotel, one fare; a name on two rows is priced only with its zone', () => {
    expect(destinationsByName('Grand Hyatt Baha Mar').map((d) => d.zone)).toEqual(['NAS:cable-beach'])
    expect(destinationByName('  grand hyatt  baha mar ')?.id).toBe('grand-hyatt-baha-mar')
    expect(destinationByName('Grand Hyatt Baha Mar', 'NAS:cable-beach')?.id).toBe('grand-hyatt-baha-mar')
    // A stored zone that is not the row's: not guessed.
    expect(destinationByName('Grand Hyatt Baha Mar', 'NAS:downtown')).toBeNull()
    expect(destinationByName('Villa Sol, Cable Beach')).toBeNull()
    // Two places of one name, made up for this test only: ambiguous without a zone.
    const hyatt = DESTINATIONS.find((d) => d.id === 'grand-hyatt-baha-mar')!
    const twin = { ...hyatt, id: 'test-twin', zone: 'NAS:downtown' as TransferZone }
    DESTINATIONS.push(twin)
    try {
      expect(destinationByName(hyatt.name)).toBeNull()
      expect(destinationByName(hyatt.name, 'NAS:downtown')?.id).toBe('test-twin')
      expect(destinationByName(hyatt.name, 'NAS:cable-beach')?.id).toBe('grand-hyatt-baha-mar')
    } finally {
      DESTINATIONS.splice(DESTINATIONS.indexOf(twin), 1)
    }
    // A place typed by the guest (not on the card) keeps its own words, and the ride still names the airport.
    const villa = buildTip('r2_week_before', { ...FIXTURES.RIDE[0], hotel: 'Villa Sol, Cable Beach' })
    expect(villa.text).toContain('From Nassau airport (NAS) to Villa Sol, Cable Beach, when you land')
  })

  test('r1 and b1: not met at arrivals? the day-of email’s own way out, not an inbox', () => {
    // r1 has just said the WhatsApp number comes by email; b1 leaves that fact to b2, so it says it here.
    expect(pick('r1_before_you_fly').text).toContain('Know who is coming. Before pickup, we email you your driver’s name, vehicle, plate and WhatsApp number.\n\nCan’t see your driver after a few minutes? Message them on WhatsApp.\n')
    expect(pick('b1_before_you_fly').text).not.toContain('Know who is coming.')
    expect(pick('b1_before_you_fly').text).toContain('Can’t see your driver after a few minutes? Message them on WhatsApp; we email you the number before pickup.')
  })

  test('how the driver is found is the ride answers’ own: immigration, bags, customs, the arrivals doors, then the name', () => {
    const line = 'Go through immigration, collect your bags, clear customs and walk out through the arrivals doors. Your driver will be waiting there with your name.'
    for (const key of ['p1_ride_costs', 'r1_before_you_fly', 'b1_before_you_fly'] as const) expect(pick(key).text).toContain(`Finding your driver. ${line}`)
    const answers = sourceWords('lib/airport-transfers-content.ts')
    expect(answers).toContain('go through immigration, collect your bags, clear customs and walk out through the arrivals doors. Your driver will be waiting there with your name.')
    expect(answers).toContain('We follow your flight, and if you land late your driver waits, at no extra charge.')
    expect(answers).toContain("Before your pickup we send your driver's name, the vehicle and its registration plate, and how to reach them.")
  })

  test('t1: the exact fare for a hotel on the card; the table of areas when the place is not on it', () => {
    // The Royal at Atlantis, a party of 3: their own fare, worked by hand. $100 for two there and back, + $8 for the
    // third = 108 x 1.15 = 124.20, + 0.30 = 124.50, / 0.963 = 129.28, so $130; one way 54 x 1.15 = 62.10, + 0.30 = 62.40, / 0.963 = 64.80, so $65.
    const priya = pick('t1_airport_ride')
    expect([getTransferPrice('atlantis-the-royal', 'round_trip', 3), getTransferPrice('atlantis-the-royal', 'one_way', 3)]).toEqual([130, 65])
    expect(fareFor(destinationByName('The Royal at Atlantis'), 3)).toEqual({ pax: 3, oneWay: 65, roundTrip: 130 })
    expect(priya.text).toContain('Priya, your Nassau Sightseeing Tour is on Thursday, February 18. If you still need a ride from Nassau airport (NAS) to your hotel, here’s what it costs.\n\nTo: The Royal at Atlantis\nRound trip: $130 for 3 guests\nOne way: $65\n')
    expect(priya.preheader).toBe('From Nassau airport (NAS) to The Royal at Atlantis: $130 round trip for 3 guests, with your driver waiting at arrivals.')
    expect(priya.html).toContain('/transfers/atlantis-the-royal?')
    // No hotel, two tours: the table, and the button opens the rides page.
    const sam = pick('t1_airport_ride', 1)
    expect(sam.text).toContain(`Sam, your 2 tours start Monday, March 8. If you still need a ride from Nassau airport (NAS), here’s what a round trip costs for 1 or 2 guests.\n\n${TABLE}\n\n${UNDER_TABLE}\n`)
    expect(sam.preheader).toBe('Our fares from Nassau airport (NAS), with your driver waiting at arrivals and your flight followed.')
    expect(sam.html).toContain(`${SITE}/transfers?`)
    // A villa the guest typed is not on the card, so it is not priced as a neighbour.
    expect(pick('t1_airport_ride', 4).text).toContain(TABLE)
    expect(pick('t1_airport_ride', 4).text).not.toContain('Villa Sol')
    // A party too big to price online, at a hotel on the card: the fare for one or two, said to be that, and the way to ask.
    const big = pick('t1_airport_ride', 2).text
    expect(big).toContain('here’s what it costs for 1 or 2 guests.\n\nTo: British Colonial Nassau\nRound trip: $87 for 1 or 2 guests\nOne way: $44\n')
    expect(big).toContain('For 9 of you, reply with your hotel and your dates, and one of us will send a price within 24 hours.')
  })

  test('a tour picked up at the cruise port is never priced as the guest’s hotel', () => {
    // The port is on the fare card (rides go there), so the name finds its row; it is nobody's hotel.
    expect(destinationByName(PORT)?.id).toBe('nassau-cruise-port')
    expect(stayDestination(PORT)).toBeNull()
    expect(stayDestination('The Royal at Atlantis')?.id).toBe('atlantis-the-royal')
    for (const s of all(pick('t1_airport_ride', 3))) expect(s).not.toMatch(/your hotel/)
  })

  test('a guest off a ship: t1 and t2 name the port and the all-aboard time; t1 prices the ride to the port for whoever flies in to join the ship', () => {
    // The checkout's own cruise place (kind 'cruise'), known by its stored name.
    const cruise = PICKUP_PLACES.filter((p) => p.kind === 'cruise')
    expect(cruise.map((p) => p.name)).toEqual([PORT])
    expect(cruisePort(PORT)).toBe('the Nassau Cruise Port')
    expect(cruisePort(`  ${PORT.toLowerCase()} `)).toBe('the Nassau Cruise Port')
    for (const other of ['Grand Hyatt Baha Mar', 'Lynden Pindling International Airport (NAS)', 'Other hotel or villa (tell us in the note)', '', null, undefined]) expect(cruisePort(other), String(other)).toBeNull()
    const t1 = pick('t1_airport_ride', 3)
    expect(t1.subject).toBe('Flying in to join your ship?')
    // $78 there and back for two: $94, as the table has it.
    expect(t1.preheader).toBe('From Nassau airport (NAS) to the Nassau Cruise Port: $94 round trip for 1 or 2 guests, with your driver waiting at arrivals.')
    expect(t1.text).toContain(`Lee, your Nassau Tour with Flamingos & Fish Fry is on Friday, March 12. Your driver picks you up at the Nassau Cruise Port and plans the time around your ship’s all-aboard time. If you fly in to join your ship, here’s what the ride from Nassau airport (NAS) to the port costs.\n\nTo: ${PORT}\nRound trip: $94 for 1 or 2 guests\nOne way: $47\n`)
    expect(t1.html).toContain('/transfers/nassau-cruise-port?')
    const t2 = pick('t2_week_before_tour', 3)
    expect(t2.text).toContain('Pickup. Your driver picks you up at the Nassau Cruise Port, in a private car or van, and plans the time around your ship’s all-aboard time. If your ship and that time aren’t in your booking note, reply with them.')
    // The week before, no airport ride for a guest who arrives by ship.
    expect(t2.text).not.toMatch(/airport/i)
    expect(hrefs(t2.html).some((h) => h.includes('/transfers'))).toBe(false)
    // A big group off a ship is asked for its flight and its ship, not its hotel.
    const nine = buildTip('t1_airport_ride', { ...FIXTURES.TOUR[3], passengers: 9 })
    expect(nine.text).toContain('For 9 of you, reply with your flight and your ship, and one of us will send a price within 24 hours.')
    expect(nine.text).toContain('here’s what the ride from Nassau airport (NAS) to the port costs for 1 or 2 guests.')
  })

  test('t2: the driver picks up where the guest said at checkout, in a private car or van, never assumed to drop off at the same place', () => {
    const t = pick('t2_week_before_tour').text
    expect(t).toContain('Pickup. Your driver picks you up where you told us at checkout, in a private car or van, and brings you back. The place is in your confirmation email.')
    expect(t).not.toMatch(/same place|shared|other guests/i)
  })

  test('tour days list every tour, soonest first, with the catalogue title and duration', () => {
    const t = pick('t2_week_before_tour', 1).text
    // A duration is the whole outing, pickup to drop-off.
    const a = t.indexOf('Monday, March 8: Nassau Tour with Flamingos & Fish Fry, 5 hrs, for 2 guests')
    const b = t.indexOf('Wednesday, March 10: Private Driver for Half a Day, 4 hrs, for 2 guests')
    expect(a).toBeGreaterThan(-1)
    expect(b).toBeGreaterThan(a)
    expect(pick('t2_week_before_tour', 1).subject).toBe('Your tours start Monday, March 8')
    expect(pick('t2_week_before_tour').subject).toBe('Your tour is on Thursday, February 18')
    // An id the catalogue no longer has keeps the booking's own title and invents no duration.
    expect(pick('t2_week_before_tour', 2).text).toContain('Friday, March 12: A tour we no longer list, for 9 guests')
  })

  test('tour day uses the confirmation email’s own lines and the help page’s weather rule; no driver’s call is promised', () => {
    // emails/BookingConfirmed.tsx, "Before you go": its pickup time line, its pickup line and its bring
    // line, word for word (read from the file, so a change there fails here). Under a "Before the day."
    // lead the pickup time line drops its own "before the day".
    const bring = 'Bring comfortable shoes, sunscreen, some water, and a card or cash for entry fees and lunch. For a beach, a towel and swimwear too.'
    const pickup = 'Your driver picks you up where you told us at checkout, in a private car or van, and brings you back.'
    const confirmation = sourceWords('emails/BookingConfirmed.tsx')
    for (const line of ['We will confirm your pickup time with you before the day.', pickup, bring]) expect(confirmation).toContain(line)
    for (const key of ['t2_week_before_tour', 'b1_before_you_fly', 'b2_week_before'] as const) {
      const t = pick(key).text
      expect(t).toContain(bring)
      expect(t).not.toMatch(/driver (will call|calls|rings|reaches)|reach out/i)
    }
    expect(pick('t2_week_before_tour').text).toContain(`Pickup. ${pickup}`)
    expect(pick('t2_week_before_tour').text).toContain('Before the day. We will confirm your pickup time with you.\n')
    expect(pick('b1_before_you_fly').text).toContain('Before the day. We will confirm your pickup time with you.\n')
    expect(pick('b2_week_before').text).toContain(`Tour day. We will confirm your pickup time with you before the day. ${bring}`)
    // lib/help-faqs.ts, "What happens if it rains?": the full refund only where no reschedule works.
    expect(sourceWords('lib/help-faqs.ts')).toContain('we reschedule you at no cost, to another day or another experience of the same value. A full refund is issued only where no reschedule works')
    expect(pick('t2_week_before_tour').text).toContain('A full refund is given only where no reschedule fits your time in The Bahamas.')
    expect(pick('p4_booking_rules').text).toContain('A full refund is given only where no reschedule fits your time in The Bahamas.')
  })

  test('private tours, the cruise pickup and what is paid there are the site’s own words, read from its help page', () => {
    const help = sourceWords('lib/help-faqs.ts')
    for (const words of [
      // p2's lede, t2 and every "private car or van". Where the tours pick up is the tours' own (lib/tour-facts
      // toursPickupPhrase): the ride to the dolphins starts at a hotel or villa, never the airport or the cruise port.
      'Every tour picks you up and brings you back in a private car or van, just your group and your driver. Our tours come with ${toursPickupPhrase()}.',
      'Either way the transport is in the price you see',
      // "Entry fees and lunch are paid there, as you go."
      "and lunch at the Fish Fry are paid there, so you choose what you do and what you eat.",
      // CRUISE_LINE.
      'Put your ship and its all-aboard time in the note at checkout, and your driver plans the day around it.',
    ]) expect(help).toContain(words)
    // "Licensed local driver": the ride answers', "Who drives us?": one team for rides and tours.
    expect(sourceWords('lib/airport-transfers-content.ts')).toContain('with licensed taxi drivers who know the island, the same team that runs our tours')
  })

  test('b2: the week starts with the earlier of landing and the first tour', () => {
    expect(pick('b2_week_before').subject).toBe('Your trip starts Saturday, April 10')
    expect(pick('b2_week_before', 1).subject).toBe('Your trip starts Saturday, February 20')
    expect(pick('b2_week_before', 1).text).toContain('Tours booked. Nassau Tour with Flamingos & Fish Fry on Monday, February 22, and Private Driver for Half a Day on Wednesday, February 24.')
  })

  test('the entry line points at the immigration department’s own page only, and says only what the official pages say', () => {
    for (const key of ['p3_before_you_land', 'r2_week_before', 'b2_week_before'] as const) {
      expect(hrefs(pick(key).html)).toContain(ENTRY_RULES_URL)
      // immigration.gov.bs/entry-requirements and the tourism office's pages, read Dec 20 2026: six months on
      // the passport, no passport cards, a card everyone fills in and signs on arrival, part of it kept to leave.
      expect(pick(key).text).toContain('Passport and entry card. Your passport needs six months left on it, and a passport card won’t do. Everyone fills in and signs an immigration card on arrival: keep the part you get back until you fly home. The rules are at immigration.gov.bs (https://www.immigration.gov.bs/entry-requirements/)')
    }
    // The page is on the Bahamian government's own address, never a look-alike.
    expect(new URL(ENTRY_RULES_URL).protocol).toBe('https:')
    expect(new URL(ENTRY_RULES_URL).hostname).toMatch(/(^|\.)gov\.bs$/)
    // Its link sits on a line of its own, so the 44px target never stretches a line of text.
    expect(pick('p3_before_you_land').html).toContain('until you fly home.<br>The rules are at <a class="tl" href="https://www.immigration.gov.bs/entry-requirements/"')
    // No tip says what a guest pays to enter, or sells them a form.
    for (const c of CASES) for (const s of all(c.tip)) expect(s, name(c)).not.toMatch(/\bfree\b|e-?ticket|entry (fee|tax)\b/i)
  })

  test('the flight home: US customs in Nassau, before boarding, and the three hours the airport asks for', () => {
    expect(AIRPORT_TIME_MIN).toBe(180)
    const line = 'Flights to the United States clear US customs in Nassau, before you board, so allow 3 hours at the airport.'
    // Wherever a tip covers the flight home, and only there.
    expect(pick('r2_week_before').text).toContain(`Flying home. Your hotel pickup is Saturday, February 20, 9:15 am Nassau time. Be in the lobby a few minutes before. ${line}`)
    expect(pick('b2_week_before').text).toContain(line)
    expect(pick('r2_week_before', 3).text).toContain(`Flying home. Your port pickup is Saturday, March 13, 8:30 am Nassau time. Be ready a few minutes before. ${line}`)
    expect(pick('r2_week_before', 1).text).not.toContain('customs in Nassau')
    // A guest already here: the flight home, and the part of the immigration card they kept for it.
    expect(pick('b2_week_before', 2).text).toContain(`At the airport. ${line} Have the part of your immigration card you kept.`)
    // The ride answers say the same (lib/airport-transfers-content, "How do we set the pickup for our flight home?").
    expect(sourceWords('lib/airport-transfers-content.ts')).toContain('because flights to the United States clear US customs in Nassau before you board')
  })

  test('money: the two dollars, the usual tip, our own prices paid online, and nothing an official page does not say', () => {
    for (const key of ['p3_before_you_land', 'r2_week_before'] as const) {
      expect(pick(key).text).toContain('Money. The Bahamian dollar and the US dollar are worth the same, and US dollars are widely accepted. A tip is up to you: about 15% is usual. Anything you book with us is paid online, up front.')
    }
    expect(sourceWords('lib/help-faqs.ts')).toContain('US and Bahamian dollars are worth the same')
    expect(sourceWords('lib/airport-transfers-content.ts')).toContain('A cash tip is up to you: around 15% is usual in Nassau.')
    for (const c of CASES) for (const s of all(c.tip)) expect(s, name(c)).not.toMatch(/\bATMs?\b|cambio|exchange (desk|rate)|\bpesos?\b|\bJMD\b|\bVAT\b/i)
  })

  test('a thin context still makes a whole email, with no empty rows or stray punctuation', () => {
    const land = { date: '2027-02-13', time: '', flight: null }
    const home = { date: '2027-02-20', time: '', flight: null }
    for (const [key, ctx] of [
      ['r1_before_you_fly', { arrival: land }],
      ['r2_week_before', { arrival: land }],
      ['b1_before_you_fly', { arrival: land }],
      ['b2_week_before', { arrival: land }],
      ['b2_week_before', { departure: home }],
      ['t1_airport_ride', {}],
      ['t2_week_before_tour', {}],
    ] as const) {
      const t = buildTip(key, { ...base, track: TIP_TRACK[key], ...ctx })
      expect(t.text, key).not.toMatch(/null|undefined|NaN|\s,|, \.|\.\./)
      expect(visible(t.html), key).not.toMatch(/null|undefined|NaN/)
    }
    expect(buildTip('t1_airport_ride', { ...base, track: 'TOUR' }).text).toContain('Your tour is coming up. If you still need a ride')
  })

  test('a tip that describes the landing refuses a context without one, so it can never invent an airport pickup', () => {
    for (const key of NEEDS_ARRIVAL) {
      expect(() => buildTip(key, { ...base, track: TIP_TRACK[key] }), key).toThrow(/needs the arrival leg/)
      expect(() => buildTip(key, { ...base, track: TIP_TRACK[key], departure: { date: '2027-02-20', time: '09:15', flight: null } }), key).toThrow(/needs the arrival leg/)
    }
    expect(() => buildTip('b2_week_before', { ...base, track: 'BOTH' })).toThrow(/needs a ride leg/)
  })

  test('b2 with only the ride home describes that ride, never an airport pickup', () => {
    const t = buildTip('b2_week_before', FIXTURES.BOTH[2])
    expect(t.text).toContain('[done] Ride booked. From British Colonial Nassau to Nassau airport (NAS), hotel pickup Thursday, March 25, 9:15 am Nassau time.')
    expect(t.text).toContain('before your hotel pickup')
    for (const s of [t.text, t.subject, t.preheader]) {
      // No landing: no "From Nassau airport", no arrival, no flight home item, and no entry rules for a guest who is already in.
      expect(s).not.toMatch(/From Nassau airport|when you land|Landing|Flying home|airport pickup|Passport and entry card/)
    }
    expect(t.text).toContain('At the airport. ')
    expect(t.subject).toBe('Your tour is on Sunday, March 21')
    expect(t.text).toContain('Sam, here’s your trip at a glance, and what happens next.')
    // Off a ship, the pickup is the port's, in the ride line and the driver's.
    const ship = buildTip('b2_week_before', FIXTURES.BOTH[3]).text
    expect(ship).toContain(`[done] Ride booked. From ${PORT} to Nassau airport (NAS), port pickup Thursday, March 25, 2:00 pm Nassau time.`)
    expect(ship).toContain('before your port pickup')
    expect(ship).not.toMatch(/hotel|lobby/i)
  })

  test('b2 with only the ride home lists the tour before the ride and tour day before the driver, in the order they happen', () => {
    const t = buildTip('b2_week_before', FIXTURES.BOTH[2]).text
    const at = (s: string) => {
      const i = t.indexOf(s)
      expect(i, s).toBeGreaterThan(-1)
      return i
    }
    expect(at('[done] Tour booked.')).toBeLessThan(at('[done] Ride booked.'))
    expect(at('1. Tour day.')).toBeLessThan(at('2. Your driver’s details.'))
    expect(at('2. Your driver’s details.')).toBeLessThan(at('3. At the airport.'))
    // A ride home before the tour (an odd trip, but possible) keeps the ride first.
    const early = buildTip('b2_week_before', { ...FIXTURES.BOTH[2], departure: { date: '2027-03-18', time: '09:15', flight: null } }).text
    expect(early.indexOf('[done] Ride booked.')).toBeLessThan(early.indexOf('[done] Tour booked.'))
  })

  test('b2: two tours join with ", and", three or more with semicolons, so the dates never run together', () => {
    const three = buildTip('b2_week_before', {
      ...FIXTURES.BOTH[1],
      tours: [...FIXTURES.BOTH[1].tours!, { title: 'Nassau Sightseeing Tour', date: '2027-02-25', experienceId: 201, travelers: 4 }],
    }).text
    expect(three).toContain('Nassau Tour with Flamingos & Fish Fry on Monday, February 22; Private Driver for Half a Day on Wednesday, February 24; and Nassau Sightseeing Tour on Thursday, February 25.')
  })

  test('planned and built together: a ride home plus a tour gets b2 about the ride home', () => {
    const email = 'sam@example.org'
    const d = planPerson({
      email,
      joinedAtMs: null,
      ledger: [],
      bookings: [
        rideBooking({ email, departure: '2027-03-25T09:15', hotel: 'British Colonial Nassau', zone: 'NAS:downtown', paidAt: '2027-02-01T00:00:00Z' }),
        tourBooking({ email, dates: ['2027-03-21'], experienceId: 202, paidAt: '2027-02-01T00:00:00Z' }),
      ],
    }, Date.parse('2027-03-14T14:00:00Z'))
    expect(d).toMatchObject({ send: true, key: 'b2_week_before', track: 'BOTH' })
    if (!d.send) return
    const t = buildTip(d.key, { ...d.facts, track: d.track, ...base })
    expect(t.text).not.toMatch(/when you land|Landing|Flying home/)
    expect(t.text).toContain('From British Colonial Nassau to Nassau airport (NAS), hotel pickup Thursday, March 25, 9:15 am Nassau time.')
  })
})

describe('t1: the ride fare reads true for every party size', () => {
  // A hotel on the card, and a tour that picks up there. As planned, a TOUR booking stores no zone.
  const HOTEL = 'The Royal at Atlantis'
  const ROW = DESTINATIONS.find((d) => d.name === HOTEL)!
  const t1For = (passengers: number | null, hotel: string | null = HOTEL) =>
    buildTip('t1_airport_ride', { ...base, track: 'TOUR', firstName: 'Priya', hotel, passengers, tours: [{ title: 'x', date: '2027-02-18', experienceId: 201, travelers: passengers }] })

  test('"for 1 or 2 guests" is true: one and two pay one fare at every place on the card, both ways, and a third adds to it', () => {
    for (const d of DESTINATIONS) {
      for (const trip of ['one_way', 'round_trip'] as const) {
        expect(getTransferPrice(d.id, trip, 2), `${d.id} ${trip}`).toBe(getTransferPrice(d.id, trip, 1))
        for (let n = 3; n <= MAX_TRANSFER_PASSENGERS; n++) expect(getTransferPrice(d.id, trip, n)!, `${d.id} ${trip} ${n}`).toBeGreaterThan(getTransferPrice(d.id, trip, n - 1)!)
      }
    }
  })

  test('1 or 2 guests, or a party we do not know: the fare is "for 1 or 2 guests", never an invented party size', () => {
    const rt = getTransferPrice(ROW.id, 'round_trip', 1), ow = getTransferPrice(ROW.id, 'one_way', 1)
    for (const n of [1, 2, null]) {
      const t = t1For(n)
      expect(t.text, String(n)).toContain(`here’s what it costs.\n\nTo: ${HOTEL}\nRound trip: $${rt} for 1 or 2 guests\nOne way: $${ow}\n`)
      expect(t.preheader, String(n)).toBe(`From Nassau airport (NAS) to ${HOTEL}: $${rt} round trip for 1 or 2 guests, with your driver waiting at arrivals.`)
      expect(t.text, String(n)).not.toMatch(/for \d guests?\b|for all \d/)
    }
    // A party nobody told us may be more than two, so what each guest past two adds is said; for one or two it is not.
    expect(t1For(null).text).toContain(`${EXTRA_LINE} ${GROUPS_LINE}`)
    for (const n of [1, 2]) expect(t1For(n).text).not.toContain('Each extra guest')
  })

  test('3 to 7 guests: the fare is the party’s own and names it, and the helper says they share one vehicle', () => {
    for (const n of [3, 4, 5, 6, 7]) {
      const t = t1For(n)
      const rt = getTransferPrice(ROW.id, 'round_trip', n)
      expect(t.text).toContain(`Round trip: $${rt} for ${n} guests\nOne way: $${getTransferPrice(ROW.id, 'one_way', n)}\n`)
      expect(t.text).toContain(`One fare for all ${n} of you, in one private vehicle. Your driver waits at arrivals with your name, and we follow your flight.`)
      expect(t.preheader).toContain(`$${rt} round trip for ${n} guests`)
      for (const s of [t.text, t.preheader]) expect(s, String(n)).not.toMatch(/1 or 2 guests|Each extra guest/)
    }
  })

  test('8 or more: their hotel’s fare for one or two, said to be that, what a price by email is for, and the way to ask for it', () => {
    for (const n of [8, 12]) {
      const t = t1For(n)
      expect(t.text).toContain(`If you still need a ride from Nassau airport (NAS) to your hotel, here’s what it costs for 1 or 2 guests.\n\nTo: ${HOTEL}\nRound trip: $${getTransferPrice(ROW.id, 'round_trip', 2)} for 1 or 2 guests\nOne way: $${getTransferPrice(ROW.id, 'one_way', 2)}\n\n${EXTRA_LINE} ${GROUPS_LINE}\n`)
      // With no place we can price: the table of areas, its own lede, and the same way to ask.
      const away = t1For(n, null)
      expect(away.text).toContain(`here’s what a round trip costs for 1 or 2 guests.\n\n${TABLE}\n\n${UNDER_TABLE}\n`)
      for (const tip of [t, away]) {
        expect(tip.text).toContain(`For ${n} of you, reply with your hotel and your dates, and one of us will send a price within 24 hours.`)
        expect(tip.text).not.toMatch(new RegExp(`for ${n} guests|for all ${n} of you`))
        expect(tip.preheader).toBe('Your group’s ride from Nassau airport (NAS): reply with your hotel and your dates, and we’ll price it.')
      }
    }
  })

  test('the ride is asked about, never presented as booked', () => {
    for (const n of [2, 3, 6, 9, null]) {
      for (const hotel of [HOTEL, null]) {
        const t = t1For(n, hotel)
        expect(t.subject).toBe('Getting from Nassau airport (NAS) to your hotel')
        expect(t.text).toMatch(/If you still need a ride from Nassau airport \(NAS\)/)
        expect(t.text).not.toMatch(/ride is booked|your ride from the airport/i)
      }
    }
  })
})

describe('every ride fare leads with the round trip (the owner’s rule: "it should market the round trip")', () => {
  const pick = (key: TipKey, i = 0) => CASES.find((c) => c.key === key && c.i === i)!.tip
  const HOTEL = 'The Royal at Atlantis'
  /** Every tip the fixtures render, plus t1 for every party size, the cruise port, an unknown place and a bare context. */
  const t1 = (ctx: Partial<TipContext>): BuiltTip => buildTip('t1_airport_ride', { ...base, track: 'TOUR', ...ctx })
  const PARTIES = [1, 2, 3, 4, 5, 6, 7, 8, 12, null]
  const TIPS: Array<[string, TipKey, BuiltTip]> = [
    ...CASES.map((c): [string, TipKey, BuiltTip] => [name(c), c.key, c.tip]),
    ...PARTIES.flatMap((n): Array<[string, TipKey, BuiltTip]> => [
      [`t1 ${HOTEL} x${n}`, 't1_airport_ride', t1({ hotel: HOTEL, passengers: n, tours: [{ title: 'x', date: '2027-02-18', experienceId: 201, travelers: n }] })],
      [`t1 ${PORT} x${n}`, 't1_airport_ride', t1({ hotel: PORT, passengers: n, tours: [{ title: 'x', date: '2027-02-18', experienceId: 201, travelers: n }] })],
    ]),
    ['t1 unknown place', 't1_airport_ride', t1({ hotel: 'A villa nobody listed', tours: [{ title: 'x', date: '2027-02-18', experienceId: 201, travelers: 2 }] })],
    ['t1 bare', 't1_airport_ride', t1({})],
  ]
  /** The fare table's header and values as the HTML shows them. */
  const fareTable = (html: string) => ({
    head: /<th scope="col" align="right"[^>]*>([^<]*)<\/th>/.exec(html)?.[1],
    values: Array.from(html.matchAll(/<td align="right" valign="top" style="[^"]*">([^<]*)/g)).map((m) => m[1]),
  })
  /** The paragraph right after the headline: the lede. */
  const lede = (t: BuiltTip) => {
    const blocks = t.text.split('\n\n')
    const h1 = /<h1 [^>]*>([^<]*)<\/h1>/.exec(t.html)![1].replace(/&nbsp;/g, ' ')
    expect(blocks.indexOf(h1), h1).toBeGreaterThan(0)
    return blocks[blocks.indexOf(h1) + 1]
  }

  test('p1’s table, and t1’s when it shows one, is the round trip: its header and every value, each with its area', () => {
    const want = AREA_RANGES.map((r) => range(r.min, r.max))
    for (const t of [pick('p1_ride_costs'), pick('t1_airport_ride', 1), pick('t1_airport_ride', 4)]) {
      expect(fareTable(t.html)).toEqual({ head: 'Round trip', values: want })
      expect(t.html).not.toMatch(/>One way</)
    }
    // A place on the card has its own two rows, not a table.
    for (const i of [0, 2, 3]) expect(fareTable(pick('t1_airport_ride', i).html)).toEqual({ head: undefined, values: [] })
  })

  test('every preheader and lede that states a ride fare states the round trip, and states it first', () => {
    let priced = 0
    for (const [label, key, t] of TIPS) {
      // p2's one price is a tour's, with its party limit; every other preheader price is a ride's.
      if (key !== 'p2_tours' && /\$\d/.test(t.preheader)) {
        priced++
        expect(t.preheader, label).toMatch(/\$\d[\d,]*( to \$\d[\d,]*)? round trip\b/)
        expect(t.preheader, label).not.toMatch(/one way/i)
      }
      // The first direction any version names is the round trip: a one-way
      // fare only ever follows it (the preheader leads the HTML's visible words).
      for (const s of [t.preheader, lede(t), t.text, visible(t.html)]) {
        const first = /round trip|one[ -]way/i.exec(s)
        if (first) expect(first[0].toLowerCase(), `${label}: ${s.slice(0, 120)}`).toBe('round trip')
      }
    }
    // The preheaders that price a ride: p1's two fixtures, t1 at a known place (Priya's hotel, Lee's port),
    // and the hotel and the port for parties of 1 to 7 and a party we do not know (8 each).
    expect(priced).toBe(2 + 2 + 8 + 8)
    expect(pick('p2_tours').preheader).not.toMatch(/round trip|one[ -]way/i)
    expect(lede(pick('p1_ride_costs'))).toMatch(/Here’s the round trip:$/)
    for (const i of [1, 4]) expect(lede(pick('t1_airport_ride', i))).toMatch(/here’s what a round trip costs for 1 or 2 guests\.$/)
  })

  test('the one-way fare is second everywhere a tip gives one: under a fare table, and under the round trip at a known place', () => {
    for (const [label, , t] of TIPS) {
      for (const m of Array.from(t.text.matchAll(/one way\b/gi))) {
        expect(t.text.slice(0, m.index).toLowerCase(), label).toContain('round trip')
      }
    }
    expect(pick('p3_before_you_land').text).not.toMatch(/one way/i)
  })

  test('written one way: "round trip", never "round-trip"', () => {
    for (const [label, , t] of TIPS) for (const s of all(t)) expect(s, label).not.toMatch(/round-trip/i)
  })

  test('a round trip is twice one way at every place, give or take a dollar of rounding, so no tip may call it a saving', () => {
    for (const d of DESTINATIONS) {
      for (let n = 1; n <= MAX_TRANSFER_PASSENGERS; n++) {
        const ow = getTransferPrice(d.id, 'one_way', n)!
        const rt = getTransferPrice(d.id, 'round_trip', n)!
        expect(Math.abs(2 * ow - rt), `${d.id} x${n}: $${rt} against 2 x $${ow}`).toBeLessThanOrEqual(2)
      }
    }
    for (const [label, , t] of TIPS) for (const s of all(t)) expect(s, label).not.toMatch(/\bsav(e|es|ing|ings)\b|\bless than\b|\bcheaper\b|\bdiscount|% less/i)
  })
})

describe('the ten tips read as one series', () => {
  test('every tip promises the same reply in the same words, once, and ends on it: no sign-off', () => {
    expect(REPLY_PROMISE).toBe('one of us will write back within 24 hours.')
    expect(REPLY_HTML.replace(/&nbsp;/g, ' ')).toBe(REPLY_PROMISE)
    for (const c of CASES) {
      for (const s of [c.tip.text, visible(c.tip.html)]) {
        expect(s.split(REPLY_PROMISE).length - 1, name(c)).toBe(1)
        expect(s, name(c)).not.toMatch(/a person here|writes back|answers within/)
        // The owner's rule: no sign-off.
        expect(s, name(c)).not.toMatch(/walk good|see you soon|cheers|irie|one love|best wishes|regards/i)
      }
      // The reply line is the last thing the email says before the footer, in
      // both versions. Only t1 shows anything after it: its one photo, so the
      // first screen holds only the fare and the button.
      expect(c.tip.text, name(c)).toContain(`${REPLY_PROMISE}\n\nYou asked MAPL Tours Bahamas`)
      const beforeRule = c.tip.html.slice(0, c.tip.html.indexOf('<hr '))
      expect(beforeRule, name(c)).toContain(`${REPLY_HTML}</p>`)
      const tail = beforeRule.slice(beforeRule.lastIndexOf(`${REPLY_HTML}</p>`) + `${REPLY_HTML}</p>`.length)
      if (c.key === 't1_airport_ride') expect(tail, name(c)).toMatch(/^\n<img [^>]*>\n$/)
      else expect(tail.trim(), name(c)).toBe('')
    }
  })

  test('every booked tip greets the guest by name before the facts, and none says "booked" again under the eyebrow', () => {
    for (const c of CASES.filter((x) => TIP_TRACK[x.key] !== 'PROSPECT')) {
      // The text version runs: brand, eyebrow, headline, lede, then the facts.
      const [, eyebrow, , lede] = c.tip.text.split('\n\n')
      expect(eyebrow, name(c)).toMatch(/ BOOKED$/)
      if (c.ctx.firstName) expect(lede.startsWith(`${c.ctx.firstName}, `), `${name(c)}: ${lede}`).toBe(true)
      expect(lede, name(c)).not.toMatch(/\bbooked\b/)
    }
  })

  test('p2 names its tours by what the catalogue holds: the flamingos, lunch at the Fish Fry, the old town, the half-day driver', () => {
    const t = buildTip('p2_tours', FIXTURES.PROSPECT[0])
    const [flamingos, sights, driver] = P2_IDS.map(exp)
    expect(t.subject).toBe('A day off the resort: flamingos, lunch and old Nassau')
    expect(flamingos.title).toBe('Nassau Tour with Flamingos & Fish Fry')
    expect(flamingos.description).toMatch(/marching flamingos at Ardastra Gardens, lunch at the Fish Fry .* and the sights of old Nassau/)
    expect(sights.title).toBe('Nassau Sightseeing Tour')
    expect(driver.title).toBe('Private Driver for Half a Day')
  })
})

describe('photos: the site’s own pictures of Nassau, email-safe, listed with their source, and of what the email is about', () => {
  const FOLDER = '/media/partners/email/tips/'
  const DIR = join(__dirname, '../../public', FOLDER)
  /** lib/partner-media.json: every picture in public/media/partners, with what it was cut from and whether we may publish it. */
  type MediaFile = { file: string; source: string; licence: string; owner: string; shows?: string; tourPlanId?: number; width: number; height: number; bytes: number }
  const media = partnerMedia as unknown as { files: MediaFile[] }
  const entry = (file: string) => media.files.find((f) => f.file === file)
  const pick = (key: TipKey, i = 0) => CASES.find((c) => c.key === key && c.i === i)!.tip
  const files = (t: BuiltTip) => Array.from(t.html.matchAll(/<img src="[^"]*\/([a-z-]+\.jpg)"/g)).map((m) => m[1])
  const alts = (t: BuiltTip) => Array.from(t.html.matchAll(/<img [^>]*alt="([^"]*)"/g)).map((m) => m[1])
  /** A missing cut says so in words, instead of a file system error. */
  const readCut = (file: string) => {
    const path = join(DIR, file)
    expect(existsSync(path), `public${FOLDER}${file} has not been cut yet (1200x600 progressive JPEG, 100 KB or less, listed in lib/partner-media.json)`).toBe(true)
    return readFileSync(path)
  }

  /** Width, height and whether it is progressive, from the JPEG's frame header. */
  function jpeg(buf: Buffer): { width: number; height: number; progressive: boolean } {
    expect(buf.readUInt16BE(0)).toBe(0xffd8)
    let i = 2
    while (i + 9 < buf.length) {
      expect(buf[i]).toBe(0xff)
      const marker = buf[i + 1]
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7), progressive: marker === 0xc2 }
      }
      i += 2 + buf.readUInt16BE(i + 2)
    }
    throw new Error('no frame header')
  }

  test('every photo is a file in public/media/partners/email/tips: a progressive JPEG, 2:1, 1200 wide, 100 KB or less, the size PHOTOS declares', () => {
    expect(TIPS_MEDIA_BASE).toBe(`https://mapltoursbahamas.com${FOLDER}`)
    for (const [name, p] of Object.entries(PHOTOS)) {
      expect(p.width, name).toBeLessThanOrEqual(1200)
      expect(p.width, name).toBeGreaterThanOrEqual(2 * PHOTO_WIDTH)
      expect(Math.abs(p.width / 2 - p.height), name).toBeLessThanOrEqual(1)
      const buf = readCut(p.file)
      expect(jpeg(buf), name).toEqual({ width: p.width, height: p.height, progressive: true })
      expect(buf.length, name).toBeLessThanOrEqual(100 * 1024)
    }
    // Nothing in the folder that PHOTOS does not list.
    expect(readdirSync(DIR).sort()).toEqual(Object.values(PHOTOS).map((p) => p.file).sort())
  })

  test('every photo is listed in lib/partner-media.json with its source, its size and what it shows, and is never freer than the picture it was cut from', () => {
    // scripts/check-partner-media.mjs refuses a deploy while any file is unlisted or not granted, so no tip can go out
    // with a picture nobody has the right to; tourPlanId would put a cut into a tour's gallery the next time
    // scripts/build-tour-catalogue.mts runs.
    /** The one thing each frame must hold, named by the file's own record and by its alt text alike. */
    const SHOWS: Record<keyof typeof PHOTOS, RegExp> = {
      paradiseIsland: /Paradise Island|Atlantis/,
      cableBeach: /Cable Beach|Baha Mar/,
      queensStaircase: /Queen[’']s Staircase/,
      flamingos: /flamingo/i,
      quietBeach: /beach/i,
      dolphins: /dolphin/i,
      parliamentSquare: /Parliament/,
    }
    for (const [name, p] of Object.entries(PHOTOS) as Array<[keyof typeof PHOTOS, (typeof PHOTOS)[keyof typeof PHOTOS]]>) {
      expect(p.alt, name).toMatch(SHOWS[name])
      const e = entry(`${FOLDER}${p.file}`)
      expect(e, `${p.file} is not listed in lib/partner-media.json`).toBeTruthy()
      expect(['granted', 'pending'], p.file).toContain(e!.licence)
      expect(e!.owner, p.file).toBeTruthy()
      expect(e!.tourPlanId, p.file).toBeUndefined()
      expect(e!.shows ?? '', p.file).toMatch(SHOWS[name])
      expect({ width: e!.width, height: e!.height, bytes: e!.bytes }, p.file).toEqual({ width: p.width, height: p.height, bytes: readCut(p.file).length })
      // Cut from one of the site's own listed pictures, or straight from the page it was taken from.
      if (e!.source.startsWith('/media/partners/')) {
        const from = entry(e!.source)
        expect(from, `${p.file} <- ${e!.source}`).toBeTruthy()
        expect(e!.licence, `${p.file} <- ${e!.source}`).toBe(from!.licence)
        // Never enlarged: a 2:1 cut of the source is never wider than the source.
        expect(p.width, p.file).toBeLessThanOrEqual(from!.width)
        expect(p.height, p.file).toBeLessThanOrEqual(from!.height)
      } else expect(e!.source, p.file).toMatch(/^https:\/\//)
    }
  })

  test('alt text follows the copy rules, names a place in Nassau, and says nothing a frame cannot show', () => {
    for (const [key, p] of Object.entries(PHOTOS)) {
      expect(p.alt, key).not.toMatch(/[–—!]|MAPL TOURS/)
      expect(p.alt.length, key).toBeGreaterThanOrEqual(20)
      expect(p.alt.length, key).toBeLessThanOrEqual(125)
      expect(p.alt, key).toMatch(/Nassau|New Providence|Paradise Island|Cable Beach/)
      // Never another island or a sister site's place, never our partner's name, and never a role the frame cannot show.
      expect(p.alt, key).not.toMatch(/Exuma|Bimini|Eleuthera|Andros|Harbour Island|Jamaica|Puerto Plata|Damajagua|Jermaine|\bguide\b|\bhost\b|\bcaptain\b|\bdriver\b|\bstaff\b|\bwaiter\b/i)
    }
    // The ride photos show no vehicle: the sea, never a car, van, bus, boat or ship.
    for (const k of [RIDE_PHOTO, RIDE_PHOTO_2]) {
      expect(PHOTOS[k].alt).toMatch(/water/)
      expect(PHOTOS[k].alt).not.toMatch(/\b(car|cars|van|bus|truck|taxi|vehicle|road|boat|catamaran|ship|cruise)\b/i)
    }
  })

  test('every catalogue tour has a photo of its own; a tour the catalogue no longer has gets the general one', () => {
    for (const e of experiences) expect(e.id in TOUR_PHOTOS, `${e.id} ${e.title}: choose its photo in TOUR_PHOTOS`).toBe(true)
    // Each of the three has its own, and no two share one.
    expect(Object.keys(TOUR_PHOTOS).map(Number).sort()).toEqual(experiences.map((e) => e.id).sort())
    expect(experiences.filter((e) => !TOUR_PHOTOS[e.id]).map((e) => e.id)).toEqual([])
    expect(new Set(experiences.map((e) => TOUR_PHOTOS[e.id])).size).toBe(experiences.length)
    // Its own: a sight the tour's own words name (the staircase, the flamingos, a beach).
    const words = (id: number) => JSON.stringify(exp(id)).replace(/’/g, "'")
    expect([tourPhoto(201), tourPhoto(202), tourPhoto(203)]).toEqual([PHOTOS.queensStaircase, PHOTOS.flamingos, PHOTOS.quietBeach])
    expect(words(201)).toContain("Queen's Staircase")
    expect(words(202)).toMatch(/flamingo/i)
    expect(words(203)).toMatch(/beach/i)
    expect(tourPhoto(999)).toBeNull()
    expect(tourPhoto(null)).toBeNull()
    expect(toursPhoto([{ experienceId: 999 }])).toBe(PHOTOS[TOUR_FALLBACK])
    expect(toursPhoto([])).toBe(PHOTOS[TOUR_FALLBACK])
    // The soonest tour with a photo of its own: an unknown id first, then the flamingos, shows the flamingos.
    expect(toursPhoto([{ experienceId: 999 }, { experienceId: 202 }])).toBe(PHOTOS.flamingos)
    // The general photo is the ride's, over the water to Paradise Island.
    expect(TOUR_FALLBACK).toBe(RIDE_PHOTO)
  })

  test('the ride and arrivals emails show the sea, never a vehicle: two photographs, so a guest who gets r1 and r2 sees two', () => {
    const ride = [PHOTOS[RIDE_PHOTO].file, PHOTOS[RIDE_PHOTO_2].file]
    expect(new Set(ride).size).toBe(2)
    for (const c of CASES.filter((x) => ['p1_ride_costs', 'p3_before_you_land', 'r1_before_you_fly', 'r2_week_before', 't1_airport_ride'].includes(x.key))) {
      expect(files(c.tip), name(c)).toHaveLength(1)
      expect(ride, name(c)).toContain(files(c.tip)[0])
    }
    // The same guest gets r1 and r2, and p1 and p3: two different shots.
    expect(files(pick('r1_before_you_fly'))).not.toEqual(files(pick('r2_week_before')))
    expect(files(pick('p1_ride_costs'))).not.toEqual(files(pick('p3_before_you_land')))
  })

  test('a booked tour email shows THAT tour: t2, b2 and b1 the soonest tour with a photo, or the general one', () => {
    for (const c of CASES.filter((x) => ['t2_week_before_tour', 'b2_week_before', 'b1_before_you_fly'].includes(x.key))) {
      const soonest = [...(c.ctx.tours ?? [])].sort((a, b) => (a.date < b.date ? -1 : 1))
      const own = soonest.map((t) => tourPhoto(t.experienceId)).find((p) => p)
      expect(files(c.tip), name(c)).toEqual([(own ?? PHOTOS[TOUR_FALLBACK]).file])
    }
    // Every catalogue tour, in t2.
    for (const e of experiences) {
      const t = buildTip('t2_week_before_tour', { ...base, track: 'TOUR', tours: [{ title: e.title, date: '2027-02-18', experienceId: e.id, travelers: 2 }] })
      expect(files(t), `${e.id}`).toEqual([(tourPhoto(e.id) ?? PHOTOS[TOUR_FALLBACK]).file])
    }
    // Sam's two tours, the flamingos (March 8) then the half-day driver (March 10): the sooner one's own photo.
    expect(files(pick('t2_week_before_tour', 1))).toEqual([PHOTOS.flamingos.file])
    // A tour the catalogue no longer lists: the general photo.
    expect(files(pick('t2_week_before_tour', 2))).toEqual([PHOTOS[TOUR_FALLBACK].file])
  })

  // The owner's rule (from Sentinel): a photo is never a link. The button above it is the one
  // large target, and a picture that went to the same page split the action and repeated the
  // destination for screen readers.
  test('p2 shows the tour it leads with, p4 the old town and none of the tours’ own; no photo is a link', () => {
    expect(files(pick('p2_tours'))).toEqual([tourPhoto(P2_IDS[0])!.file])
    expect(files(pick('p4_booking_rules'))).toEqual([PHOTOS.parliamentSquare.file])
    expect(P2_IDS.map((id) => TOUR_PHOTOS[id])).not.toContain('parliamentSquare')
    for (const c of CASES) {
      expect(c.tip.html, name(c)).not.toMatch(/<a [^>]*>\s*<img /)
      expect(c.tip.html, name(c)).not.toMatch(/_photo[&"]/)
      for (const alt of alts(c.tip)) expect(alt).not.toMatch(/[–—!]/)
    }
  })

  // The owner's rule (from Sentinel): the line right under the button answers the doubt that
  // stops the tap, so it is body size; any line after it is small print.
  test('the first line under every button is 16px body text, any later line 14px', () => {
    let twoLines = 0
    for (const c of CASES) {
      const after = c.tip.html.slice(c.tip.html.indexOf('</table>', c.tip.html.indexOf(PRIMARY_MARK)) + '</table>'.length)
      const first = /^<p style="([^"]*)">/.exec(after)
      expect(first, name(c)).not.toBeNull()
      expect(first![1], name(c)).toMatch(/^margin:0 0 16px;font-size:16px;line-height:1\.6;color:#2b2926;/)
      const second = /^<p style="[^"]*">[\s\S]*?<\/p><p style="([^"]*)">/.exec(after)
      if (/margin-bottom:4px;/.test(first![1])) {
        expect(second, name(c)).not.toBeNull()
        expect(second![1], name(c)).toMatch(/font-size:14px;/)
        twoLines++
      }
    }
    // p1, p2 and p3 carry the code line second.
    expect(twoLines).toBeGreaterThan(0)
  })

  describe('where each photo sits', () => {
    /** Where the gold pill's table ends: the helper lines, if any, come next. */
    const afterPill = (html: string) => html.indexOf('</table>', html.indexOf(PRIMARY_MARK)) + '</table>'.length
    const at = (html: string, s: string) => {
      const i = html.indexOf(s)
      expect(i, s).toBeGreaterThan(-1)
      return i
    }
    const land = { date: '2027-04-10', time: '11:05', flight: 'AA 0987' }

    test('b1: exactly ONE photo for every catalogue tour, an unknown id and no tour; the tour’s own under "Tour day", else the general photo in that same place', () => {
      const ctxs: Array<[string, TipContext]> = [
        ...[...experiences.map((e) => e.id), 999, null].map((id): [string, TipContext] => [
          String(id),
          { ...base, track: 'BOTH', hotel: 'Grand Hyatt Baha Mar', arrival: land, tours: [{ title: 'A tour', date: '2027-04-12', experienceId: id, travelers: 2 }] },
        ]),
        ['no tour', { ...base, track: 'BOTH', hotel: 'Grand Hyatt Baha Mar', arrival: land, tours: [] }],
        ...CASES.filter((c) => c.key === 'b1_before_you_fly').map((c): [string, TipContext] => [name(c), c.ctx]),
      ]
      for (const [label, ctx] of ctxs) {
        const t = buildTip('b1_before_you_fly', ctx)
        const own = [...(ctx.tours ?? [])].sort((x, y) => (x.date < y.date ? -1 : 1)).map((x) => tourPhoto(x.experienceId)).find((p) => p)
        expect(files(t), label).toEqual([(own ?? PHOTOS[TOUR_FALLBACK]).file])
        // Under "Tour day", before its first line.
        const img = at(t.html, '<img ')
        expect(img, label).toBeGreaterThan(at(t.html, '>Tour&nbsp;day</h2>'))
        expect(img, label).toBeLessThan(at(t.html, '>Before the day.</b>'))
        // Nothing directly under the button: its helper, then "When you land".
        const next = t.html.slice(afterPill(t.html), t.html.indexOf('<h2'))
        expect(next, label).toMatch(/^<p [^>]*>Flight changed\? [^<]*<\/p>\n$/)
        expect(t.html.slice(t.html.indexOf('<h2')), label).toMatch(/^<h2 [^>]*>When you&nbsp;land<\/h2>/)
      }
    })

    test('r1: the ride photo heads "When you land", never between the booking and that heading', () => {
      for (const c of CASES.filter((x) => x.key === 'r1_before_you_fly')) {
        const h = c.tip.html
        expect(h.slice(afterPill(h), h.indexOf('<h2')), name(c)).toMatch(/^<p [^>]*>Flight changed\? [^<]*<\/p>\n$/)
        const img = at(h, '<img ')
        expect(img, name(c)).toBeGreaterThan(at(h, '>When you&nbsp;land</h2>'))
        expect(img, name(c)).toBeLessThan(at(h, '>Finding your driver.</b>'))
      }
    })

    test('t1: the photo sits below the reply line, so the first screen holds only the fare and the button', () => {
      const variants: TipContext[] = [
        ...CASES.filter((c) => c.key === 't1_airport_ride').map((c) => c.ctx),
        ...[1, 3, 6, 9, null].flatMap((n): TipContext[] => ['The Royal at Atlantis', PORT].map((hotel) => ({ ...base, track: 'TOUR', hotel, passengers: n, tours: [{ title: 'x', date: '2027-02-18', experienceId: 201, travelers: n }] }))),
        { ...base, track: 'TOUR' },
      ]
      for (const ctx of variants) {
        const t = buildTip('t1_airport_ride', ctx)
        const label = `${ctx.hotel ?? 'no hotel'} ${ctx.passengers ?? ''}`
        expect(files(t), label).toEqual([PHOTOS[RIDE_PHOTO].file])
        const reply = at(t.html, REPLY_HTML)
        expect(at(t.html, '<img '), label).toBeGreaterThan(reply)
        // Between the button and the reply line: its helper lines and the
        // shared group invitation, nothing else.
        expect(t.html.slice(afterPill(t.html), reply), label).toMatch(/^(<p [^>]*>[^<]*<\/p>)+\n<table [^>]*><tr><td bgcolor="#EAF4F6"[^>]*><p [^>]*>Want more tips from locals\?<\/p><p [^>]*><a [^>]*>Join our Facebook group<\/a><\/p><\/td><\/tr><\/table>\n<p [^>]*>Anything else\? Just reply, and $/)
      }
    })

    test('t2: "Plans changed? Just reply." is under the button, said once, and the email still ends on the booked reply line', () => {
      for (const c of CASES.filter((x) => x.key === 't2_week_before_tour')) {
        const h = c.tip.html
        expect(h.slice(afterPill(h)), name(c)).toMatch(/^<p [^>]*>Plans changed\? Just reply\.<\/p>\n/)
        expect(c.tip.text, name(c)).toMatch(/View my booking: \S+\nPlans changed\? Just reply\.\n/)
        for (const s of [c.tip.text, visible(h)]) {
          expect(s.split('Plans changed?').length - 1, name(c)).toBe(1)
          expect(s, name(c)).toContain(`Anything else? Just reply, and ${REPLY_PROMISE}`)
        }
      }
    })

    test('a photo before a new question leaves 32px (t2, p2, p4); every other photo 16px', () => {
      for (const c of CASES) {
        const found = Array.from(c.tip.html.matchAll(/<img [^>]*margin:16px 0 (\d+)px;[^>]*>(<\/a>)?\n(.{0,160})/g))
        expect(found.length, name(c)).toBe(files(c.tip).length)
        for (const m of found) {
          const question = /^<p [^>]*margin-bottom:4px;">(Need|Know)/.test(m[3])
          expect(Number(m[1]), `${name(c)}: ${m[3]}`).toBe(question ? 32 : 16)
        }
      }
      for (const key of ['t2_week_before_tour', 'p2_tours', 'p4_booking_rules'] as const) expect(pick(key).html, key).toContain('margin:16px 0 32px;')
    })
  })
})

describe('the guests’ Facebook group', () => {
  test('this site has none yet, and then no tip invites to one', async () => {
    const real = await vi.importActual<typeof import('../../lib/facebook-group')>('../../lib/facebook-group')
    expect(real.FACEBOOK_GROUP).toBeNull()
    const saved = fb.group
    fb.group = null
    try {
      for (const c of CASES) {
        const t = buildTip(c.key, c.ctx)
        for (const s of [t.html, t.text]) expect(s, name(c)).not.toMatch(/facebook|Join our Facebook group|Want more tips from locals/i)
        // The reply line still comes right after the tip's own content.
        expect(t.text.split(REPLY_PROMISE).length - 1, name(c)).toBe(1)
      }
    } finally {
      fb.group = saved
    }
  })
})

describe('the tips are about Nassau', () => {
  /** Every render of every tip, its HTML and its links too, so a leftover in an attribute or an address is caught. */
  const everything = (c: Case) => [...all(c.tip), c.tip.html]
  const offenders = (re: RegExp) => Array.from(new Set(CASES.flatMap((c) => everything(c).flatMap((s) => {
    const m = re.exec(s)
    return m ? [`${name(c)}: ${m[0]}`] : []
  }))))

  test('no tip names a sister site’s country, its airports, towns, tours, money or arrival form', () => {
    expect(offenders(/Jamaica|\bMBJ\b|Sangster|Montego|Negril|Ocho Rios|Martha Brae|Rick.s Cafe|Dunn.s River|Nine Mile|Collin|enterjamaica|\bC5\b|Digicel/i)).toEqual([])
    expect(offenders(/Dominican|mapltoursdr|Puerto Plata|Sosúa|Sosua|Cabarete|Maimón|Cofresí|Playa Dorada|Damajagua|Amber Cove|Taino Bay|Malecón|Punta Cana|Santo Domingo|Santiago|Luperón|\b(POP|STI|SDQ|PUJ)\b|e-?ticket|migracion|\bpesos?\b|\bATVs?\b|\bbugg(y|ies)\b|waterfall|zip ?line|cable car|north coast/i)).toEqual([])
  })

  test('no tip names our partner, or a tour, sight or island we do not sell', () => {
    expect(offenders(/Jermaine|Lasanc|Alfredo/i)).toEqual([])
    expect(offenders(/Exuma|swimming pigs|\bpigs?\b|Rose Island|Blue Lagoon|Harbour Island|Eleuthera|Bimini|snorkel|jet ?ski|Fort Fincastle|water tower/i)).toEqual([])
  })
})

describe('guest data is shown as text, never as markup', () => {
  const hostile: TipContext = {
    ...base,
    track: 'BOTH',
    firstName: '<img src=x onerror=alert(1)> Ann–Marie',
    hotel: '[click](https://evil.example) **Resort**',
    arrival: { date: '2027-02-13', time: '13:40', flight: '"><script>x</script>' },
    tours: [{ title: '<b>Free</b> [tour](https://evil.example)', date: '2027-02-14', experienceId: null, travelers: 2 }],
  }
  const tip = buildTip('b1_before_you_fly', hostile)

  test('escaped in the HTML, no injected link, no dash smuggled in', () => {
    expect(tip.html).not.toMatch(/<img src=x|<script>|<b>Free<\/b>/)
    expect(tip.html).toContain('&lt;img src=x onerror=alert(1)&gt; Ann Marie')
    expect(hrefs(tip.html).some((h) => h.includes('evil.example'))).toBe(false)
    expect(tip.text).not.toMatch(/[–—]/)
    expect(tip.subject).not.toContain('<')
  })
})

describe('dates and times are calendar strings, the same in every time zone', () => {
  test('formatDay and formatTime', () => {
    expect(formatDay('2027-02-13')).toBe('Saturday, February 13')
    expect(formatDay('2028-02-29')).toBe('Tuesday, February 29')
    for (const bad of ['2026-02-30', '2026-13-01', '2026-1-01', '14/11/2026', '', null, undefined]) expect(formatDay(bad), String(bad)).toBeNull()
    expect(formatTime('13:40')).toBe('1:40 pm')
    expect(formatTime('00:05')).toBe('12:05 am')
    expect(formatTime('12:00')).toBe('12:00 pm')
    expect(formatTime('11:59')).toBe('11:59 am')
    for (const bad of ['24:00', '9:15', '12:60', '', null]) expect(formatTime(bad), String(bad)).toBeNull()
  })

  const original = process.env.TZ
  afterAll(() => {
    process.env.TZ = original
  })

  test('every fixture renders byte for byte the same under UTC, Los Angeles and Tokyo', () => {
    const render = () => CASES.map((c) => JSON.stringify(buildTip(c.key, c.ctx)))
    const outputs = ['UTC', 'America/Los_Angeles', 'Asia/Tokyo'].map((tz) => {
      process.env.TZ = tz
      return render()
    })
    expect(outputs[1]).toEqual(outputs[0])
    expect(outputs[2]).toEqual(outputs[0])
  })
})

describe('the visual system', () => {
  test('a number and what it counts never split across lines on a phone; the plain text keeps ordinary spaces', () => {
    for (const c of CASES) {
      // The words on screen: the hidden preheader and the title are not laid out.
      const shown = c.tip.html.replace(/<title>[\s\S]*?<\/title>|<div style="display:none[\s\S]*?<\/div>/g, ' ').replace(/<[^>]+>/g, ' ')
      expect(shown, name(c)).not.toMatch(/\d (hrs?|hours?|guests?|people|person|am|pm)\b/)
      // So the reply line never ends the email on "hours." alone.
      expect(c.tip.html, name(c)).toContain(`${REPLY_HTML}</p>`)
    }
    const flamingos = buildTip('t2_week_before_tour', { ...base, track: 'TOUR', tours: [{ title: 'x', date: '2027-02-18', experienceId: 202, travelers: 2 }] })
    expect(flamingos.html).toContain('5&nbsp;hrs, for 2&nbsp;guests')
    expect(flamingos.text).toContain('5 hrs, for 2 guests')
  })

  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const ratio = (a: string, b: string) => {
    const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
    return (x + 0.05) / (y + 0.05)
  }

  test('the colours are this site’s: ink on the gold button in all its states, deep aqua links, green only for the tick', () => {
    const html = CASES.map((c) => c.tip.html).join('\n')
    // The button: dark ink on gold, hovered and pressed. White on the gold would be 1.6:1.
    for (const [gold, least] of [['#FFC72C', 10], ['#F5B400', 8.5], ['#E0A200', 6.9]] as const) {
      expect(html, gold).toContain(gold)
      expect(ratio('#10262B', gold), gold).toBeGreaterThanOrEqual(least)
    }
    expect(ratio('#FFFFFF', '#FFC72C')).toBeLessThan(2)
    // Links, labels and the list's numbers: the deep aqua, on the page, on white, and on a pressed link's wash.
    for (const ground of ['#FAF9F7', '#FFFFFF', '#DDEEF1', '#EAF4F6']) expect(ratio('#005566', ground), ground).toBeGreaterThanOrEqual(7)
    for (const m of Array.from(html.matchAll(/<a class="tl"[^>]*style="[^"]*color:(#[0-9A-Fa-f]{6})/g))) expect(m[1]).toBe('#005566')
    // A link under the pointer and the focus ring.
    for (const ground of ['#FAF9F7', '#FFFFFF']) expect(ratio('#00778B', ground), ground).toBeGreaterThanOrEqual(4.5)
    // Body text and the small print.
    expect(ratio('#2b2926', '#FAF9F7')).toBeGreaterThanOrEqual(7)
    expect(ratio('#524F49', '#FFFFFF')).toBeGreaterThanOrEqual(7)
    // Green is the tick that says done, and nothing else.
    expect(ratio('#12563A', '#FAF9F7')).toBeGreaterThanOrEqual(7)
    for (const m of Array.from(html.matchAll(/.{0,60}#12563A/g))) expect(m[0]).toMatch(/aria-label="Done" style="color:#12563A$/)
    // No colour of a sister site: its reds, its navy, its golds, its green washes.
    expect(html).not.toMatch(/#CE1126|#B00E20|#9A0C1C|#002D62|#0A44A6|#E8EEF6|#A58326|#C9A94E|#B7873A|#1A1508|#EEF4EE/i)
  })

  test('the page, the column, the type and the pill', () => {
    const html = CASES[0].tip.html
    expect(html).toContain('background:#FAF9F7;font-family:\'DM Sans\',-apple-system,Segoe UI,Helvetica,Arial,sans-serif')
    expect(html).toContain('max-width:600px;margin:0 auto;padding:32px 20px 40px;')
    // Border-box: on a desktop the text column is the photos' 560px, so a photo ends where the boxes and the rule end.
    expect(html).toContain('padding:32px 20px 40px;box-sizing:border-box;')
    expect(PHOTO_WIDTH).toBe(600 - 2 * 20)
    expect(html).toContain('font-size:26px;line-height:1.15')
    expect(html).toContain('font-size:16px;line-height:1.6;color:#2b2926;')
    expect(html).toContain('max-width:320px')
    expect(html).toContain('<meta name="color-scheme" content="light only">')
  })
})
