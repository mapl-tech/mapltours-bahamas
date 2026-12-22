/**
 * Airport transfers by area: the /transfers/to/<area> pages, and the area links on /transfers, the hotel pages, the
 * home page, the sitemap and llms.txt. Travellers (and the assistants they ask) want to know how to get from the
 * airport to a place and what it costs, so each place has a page that answers it.
 *
 * A place is a ride area, the unit the fare card prices and times (lib/ride-card.json). Nothing here is typed that the
 * card already knows: an area's name is its zone's label, its fares are getTransferPrice (the checkout's own), its
 * drive is the zone's duration (the figure every hotel page shows). An area page books nothing itself: every hotel on
 * it links to that hotel's own page, whose quote card is the one /transfers uses. So checkout, Stripe and the webhook
 * never see an area.
 */

import { AIRPORT_CODES, AIRPORTS, HOME_AIRPORT, airportLabel, type AirportCode } from './airports'
import { DESTINATIONS, INCLUDED_PASSENGERS, INCLUDED_WORDS, MAX_TRANSFER_PASSENGERS, ZONES, extraGuestWords, getTransferPrice, reopensAhead, type TransferDestination, type TransferZone, type ZoneInfo } from './airport-transfers'
import { TRANSFER_FAQS } from './airport-transfers-content'

// The list itself lives in lib/transfer-area-list, light enough for the footer; it is the same list here.
import { TRANSFER_AREAS, areaPath, type TransferArea } from './transfer-area-list'
export { TRANSFER_AREAS, areaPath, type TransferArea }

export { HOME_AIRPORT }

/** Exact, lower case: the canonical address. Any other casing is a different page, so it 404s. */
export function areaBySlug(slug: string): TransferArea | undefined {
  return TRANSFER_AREAS.find((a) => a.slug === slug)
}

/** The area's zone from one airport ("NAS:cable-beach"). An area the card does not sell from that airport gives null. */
export function areaZone(area: Pick<TransferArea, 'slug'>, airport: AirportCode): ZoneInfo | null {
  return ZONES[`${airport}:${area.slug}` as TransferZone] ?? null
}

/** The area's name as the card writes it ("Cable Beach & Baha Mar", "Paradise Island"). */
export function areaName(area: Pick<TransferArea, 'slug'>): string {
  const z = areaZone(area, HOME_AIRPORT)
  if (!z) throw new Error(`The ride card sells no ride from ${HOME_AIRPORT} to ${area.slug}`)
  return z.label
}

/**
 * The area in a sentence or a question: "Cable Beach and Baha Mar", "the Nassau Cruise Port".
 */
export const areaInWords = (area: Pick<TransferArea, 'slug'>) => `${area.slug === 'cruise-port' ? 'the ' : ''}${areaName(area).replace(/ & /g, ' and ')}`

/**
 * Where something stands, with the right small word: "on Paradise Island", "in Downtown Nassau", "in the Cable Beach and
 * Baha Mar area", "on Bay Street, in Downtown Nassau" for the cruise port.
 */
export function inArea(area: Pick<TransferArea, 'slug'>): string {
  if (area.slug === 'cruise-port') return 'on Bay Street, in Downtown Nassau'
  const name = areaName(area)
  if (/ Island$/.test(name)) return `on ${name}`
  return name.includes(' & ') ? `in the ${name.replace(/ & /g, ' and ')} area` : `in ${name}`
}

/** The page's one heading: "Nassau airport to Paradise Island". */
export const areaHeading = (area: Pick<TransferArea, 'slug'>) => `${AIRPORTS[HOME_AIRPORT].short} to ${areaName(area)}`

/** True for an area that is one place, not a stretch of hotels: the cruise port has no "Other hotel or villa" row. */
export const isOnePlace = (area: Pick<TransferArea, 'slug'>) => areaHotels(area).length === 1

/** The area a rate-card row belongs to (its zone's area), or null. */
export function areaOf(d: Pick<TransferDestination, 'zone'>): TransferArea | null {
  const key = d.zone.split(':')[1]
  return TRANSFER_AREAS.find((a) => a.slug === key) ?? null
}

export const isOtherRow = (d: Pick<TransferDestination, 'id'>) => d.id.endsWith('-other')

export interface AreaHotel {
  /** The row's id ("grand-hyatt-baha-mar"). */
  id: string
  /** The hotel's id without an airport. With one airport the two are the same. */
  key: string
  /** The rate card's name: structured data, search, llms.txt. */
  name: string
  /** As the area's own page lists it ("Any other hotel or villa" for the area's catch-all row). */
  shortName: string
  oneWayUsd: number
  roundTripUsd: number
  /** A reopening still ahead ("Q1 2027"), else null. */
  reopens: string | null
  other: boolean
}

/** The area's hotels from one airport with their fares, A to Z, the "Other hotel or villa" row last (as on /transfers). */
export function areaHotels(area: Pick<TransferArea, 'slug'>, airport: AirportCode = HOME_AIRPORT, now: Date = new Date()): AreaHotel[] {
  const zone = `${airport}:${area.slug}`
  const prefix = `${airport.toLowerCase()}-`
  return DESTINATIONS.filter((d) => d.zone === zone)
    .map((d) => {
      const oneWayUsd = getTransferPrice(d.id, 'one_way')
      const roundTripUsd = getTransferPrice(d.id, 'round_trip')
      if (oneWayUsd == null || roundTripUsd == null) return null
      const other = isOtherRow(d)
      return {
        id: d.id,
        key: d.id.startsWith(prefix) ? d.id.slice(prefix.length) : d.id,
        name: d.name,
        shortName: other ? 'Any other hotel or villa' : d.name,
        oneWayUsd,
        roundTripUsd,
        reopens: reopensAhead(d.reopens, now) ?? null,
        other,
      }
    })
    .filter((h): h is AreaHotel => h !== null)
    .sort((a, b) => Number(a.other) - Number(b.other) || a.name.localeCompare(b.name, 'en'))
}

export interface FareRange { min: number; max: number }

/** "$61" or "$61 to $70". */
export function fareWords(r: FareRange): string {
  return r.min === r.max ? `$${r.min}` : `$${r.min} to $${r.max}`
}

/** The lowest and highest fare across the area's hotels, from one airport. */
export function areaFares(area: Pick<TransferArea, 'slug'>, airport: AirportCode = HOME_AIRPORT): { oneWay: FareRange; roundTrip: FareRange; hotels: number } {
  const hotels = areaHotels(area, airport)
  const range = (xs: number[]): FareRange => ({ min: Math.min(...xs), max: Math.max(...xs) })
  return { oneWay: range(hotels.map((h) => h.oneWayUsd)), roundTrip: range(hotels.map((h) => h.roundTripUsd)), hotels: hotels.length }
}

/** True while one fare, one way and round trip, covers every hotel in the area from that airport. */
export function oneFare(area: Pick<TransferArea, 'slug'>, airport: AirportCode = HOME_AIRPORT): boolean {
  const f = areaFares(area, airport)
  return f.oneWay.min === f.oneWay.max && f.roundTrip.min === f.roundTrip.max
}

/** The fare most of the area's hotels charge from the home airport, and how many: the price an area page leads with. */
export function areaUsualFare(area: Pick<TransferArea, 'slug'>): { oneWayUsd: number; roundTripUsd: number; count: number; of: number; every: boolean } {
  const named = areaHotels(area).filter((h) => !h.other)
  const tally = new Map<string, { oneWayUsd: number; roundTripUsd: number; count: number }>()
  for (const h of named) {
    const k = `${h.oneWayUsd}/${h.roundTripUsd}`
    const t = tally.get(k) ?? { oneWayUsd: h.oneWayUsd, roundTripUsd: h.roundTripUsd, count: 0 }
    t.count++
    tally.set(k, t)
  }
  // The commonest fare; a tie goes to the dearer one, so the headline never undersells the bill.
  const best = Array.from(tally.values()).sort((a, b) => b.count - a.count || b.oneWayUsd - a.oneWayUsd)[0]
  return { ...best, of: named.length, every: best.count === named.length }
}

/**
 * A zone's drive as the card states it, without its airport: "10–20 min", "about 25 min".
 * tests/unit/transfer-areas.spec.ts holds every zone's duration to the shapes read here.
 */
export function driveShort(zone: ZoneInfo): string {
  return zone.duration.replace(/ from [A-Z]{3}$/, '').replace(/^About /, 'about ')
}

/** The same in words for a sentence: "about 10 to 20 minutes", "about 25 minutes". */
export function driveWords(zone: ZoneInfo): string {
  const m = /^(?:About )?(\d+½?)(?:\s*[–-]\s*(\d+½?))?\s*(min|hrs?)\b/.exec(zone.duration)
  if (!m) throw new Error(`A ride zone's duration "${zone.duration}" is not "N min", "N–M min" or "N–M hrs"`)
  const unit = m[3] === 'min' ? 'minutes' : 'hours'
  return m[2] ? `about ${m[1]} to ${m[2]} ${unit}` : `about ${m[1]} ${unit}`
}

export interface AreaAirport {
  code: AirportCode
  /** "Nassau": the airport by its city. */
  city: string
  /** "Lynden Pindling International Airport". */
  name: string
  oneWay: FareRange
  roundTrip: FareRange
  /** "10–20 min". */
  drive: string
  /** The longest drive in minutes, for ordering. */
  driveMaxMin: number
}

/** Every airport that sells a ride to the area, nearest first, with its fares and drive. */
export function areaAirports(area: Pick<TransferArea, 'slug'>): AreaAirport[] {
  return AIRPORT_CODES.flatMap((code) => {
    const z = areaZone(area, code)
    if (!z) return []
    const f = areaFares(area, code)
    return [{ code, city: AIRPORTS[code].city, name: AIRPORTS[code].name, oneWay: f.oneWay, roundTrip: f.roundTrip, drive: driveShort(z), driveMaxMin: z.driveMaxMin }]
  }).sort((a, b) => a.driveMaxMin - b.driveMaxMin)
}

/** The area's fare line from the home airport, the way a hotel page writes its own. */
export function areaFareSentence(area: Pick<TransferArea, 'slug'>): string {
  const f = areaFares(area)
  return `${fareWords(f.oneWay)} one way or ${fareWords(f.roundTrip)} round trip for ${INCLUDED_WORDS}${oneFare(area) ? '' : ', depending on the hotel'}.`
}

/** "Each extra guest adds $4 to $6, up to 7 in all.": what a bigger party pays, one way, from the card. */
/**
 * What an extra guest adds, said for the trip it follows. Every use follows a one-way and a round-trip price, so by
 * default both: a bare "$4 to $6" after "$120 round trip" was read as what a third guest adds to the round trip, which is
 * $9 to $11 (an AI-engine audit, Dec 20 2026).
 */
export const extraGuestLine = (tripType: 'one_way' | 'round_trip' | 'both' = 'both') =>
  tripType === 'both'
    ? `Each extra guest adds ${extraGuestWords('one_way')} one way or ${extraGuestWords('round_trip')} to a round trip, up to ${MAX_TRANSFER_PASSENGERS} in all.`
    : `Each extra guest adds ${extraGuestWords(tripType)} ${tripType === 'round_trip' ? 'to a round trip' : 'one way'}, up to ${MAX_TRANSFER_PASSENGERS} in all.`

/**
 * What each extra guest adds to one place's fare, worked from the prices checkout charges: "$4", or "$5 to $6" where
 * rounding makes the step vary. A ride's own figure, for its page and its offer; extraGuestWords gives the whole card's.
 */
export function placeExtraGuestWords(destinationId: string, tripType: 'one_way' | 'round_trip'): string | null {
  const at = (n: number) => getTransferPrice(destinationId, tripType, n)
  const steps: number[] = []
  for (let n = INCLUDED_PASSENGERS + 1; n <= MAX_TRANSFER_PASSENGERS; n++) {
    const [a, b] = [at(n), at(n - 1)]
    if (a == null || b == null) return null
    steps.push(a - b)
  }
  if (!steps.length) return null
  const [lo, hi] = [Math.min(...steps), Math.max(...steps)]
  return lo === hi ? `$${lo}` : `$${lo} to $${hi}`
}

/** The price for each party size one way and round trip, for a table: from the fare's own party up to the largest. */
export function partyFares(destinationId: string): { guests: string; oneWay: number; roundTrip: number }[] {
  const sizes = Array.from({ length: MAX_TRANSFER_PASSENGERS - INCLUDED_PASSENGERS + 1 }, (_, i) => INCLUDED_PASSENGERS + i)
  return sizes.map((n) => ({
    guests: n === INCLUDED_PASSENGERS ? INCLUDED_WORDS : `${n} guests`,
    oneWay: getTransferPrice(destinationId, 'one_way', n) as number,
    roundTrip: getTransferPrice(destinationId, 'round_trip', n) as number,
  }))
}

export interface AreaFaq { q: string; a: string }

/** What an area's own questions say that the fare card cannot: the toll, the port's gate. */
const AREA_NOTES: Record<string, string> = {
  'paradise-island': 'The Paradise Island bridge toll is in the fare.',
  'cruise-port': 'Your driver takes you to the port on Bay Street, in the middle of Downtown Nassau.',
}

/** The answers that are this area's own: what it costs, for how many, and how long it takes. All from the card. */
export function areaFaqs(area: Pick<TransferArea, 'slug'>): AreaFaq[] {
  const place = areaInWords(area)
  const f = areaFares(area)
  const home = areaZone(area, HOME_AIRPORT)!
  const from = AIRPORTS[HOME_AIRPORT]
  const note = AREA_NOTES[area.slug] ? ` ${AREA_NOTES[area.slug]}` : ''
  const everywhere = isOnePlace(area) ? '' : oneFare(area) ? `, the same to every hotel ${inArea(area)}` : ', depending on the hotel'
  return [
    {
      q: `How much is a private transfer from ${from.short} to ${place}?`,
      a: `${fareWords(f.oneWay)} one way or ${fareWords(f.roundTrip)} round trip for ${INCLUDED_WORDS}${everywhere}. ${extraGuestLine()}${note} The price is all-in and locked when you pay.`,
    },
    {
      q: `How long is the drive from ${from.short} to ${place}?`,
      a: `The drive from ${airportLabel(HOME_AIRPORT)} is ${driveWords(home)}, depending on traffic, straight there in a private vehicle for your party alone.`,
    },
  ]
}

/** The rides' general answers an area page repeats, by their question (tests/unit/transfer-areas.spec.ts: each exists). */
export const AREA_GENERAL_FAQS = [
  'What does the price cover?',
  'What happens if my flight is delayed?',
  'How do I find my driver at the airport?',
  // What a family asks next, answered in the rides page's own words (an AI-engine audit, Dec 20 2026: the area pages
  // left them to /transfers).
  'How much luggage can we bring?',
  'We are traveling with a baby or young children. Do you have car seats?',
  'How do we set the pickup for our flight home?',
  'What is your cancellation policy?',
]

/** Every answer on an area page, in order: the area's own, then the general ones. */
export function faqsFor(area: Pick<TransferArea, 'slug'>): AreaFaq[] {
  const general = AREA_GENERAL_FAQS.map((q) => TRANSFER_FAQS.find((f) => f.q === q)).filter((f): f is AreaFaq => !!f)
  return [...areaFaqs(area), ...general]
}

/**
 * "[Cable Beach](/transfers/to/cable-beach)": an area's own page as an inline link in a journal post's words (lib/blog-posts-*,
 * read by app/blog/[slug]'s `[text](/path)` links). The text defaults to the area's short name; an area without a
 * page fails the build rather than print a dead link.
 */
export function areaMdLink(slug: string, text?: string): string {
  const a = areaBySlug(slug)
  if (!a) throw new Error(`A post links ride area "${slug}", which has no page (lib/transfer-area-list)`)
  return `[${text ?? a.linkName ?? a.mapName}](${areaPath(a)})`
}

/** An area as a link elsewhere (/transfers, a hotel page): its name, its page, its lowest one-way fare, its drive. */
export interface AreaLink { name: string; href: string; fromUsd: number; drive: string }

/** Every area as a link, in the list's order. */
export function areaLinks(): AreaLink[] {
  return TRANSFER_AREAS.map((a) => ({ name: areaName(a), href: areaPath(a), fromUsd: areaFares(a).oneWay.min, drive: driveShort(areaZone(a, HOME_AIRPORT)!) }))
}
