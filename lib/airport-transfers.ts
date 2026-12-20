/**
 * Private airport rides in Nassau and Paradise Island, at a fixed fare by area, with our transport partner, Jermaine's
 * Taxi & Tours. A fare is for the whole private vehicle and the first two guests, and each guest after them adds the
 * same small amount, to 7: the way he charges, so the way the site does. In USD, which the Bahamian dollar equals.
 *
 * The card is built, not typed: scripts/build-ride-card.mts writes lib/ride-card.json from his fares
 * (docs/partners/nassau-fares.json), the hotels and OpenStreetMap drive times. A ZONE is an airport and an area
 * ("NAS:cable-beach") and a DESTINATION a hotel in it, or its "Other hotel or villa" row, and everything that prices,
 * stores or pays a ride works from one destination id.
 *
 * The rates are SAMPLES until Jermaine confirms them (lib/partner-status.json; a deploy is refused until then).
 */

import { pickupLeadForDrive } from './booking-window'
import { fromWallMs } from './local-time'
import { AIRPORTS, type AirportCode } from './airports'
import card from './ride-card.json'

export type TransferAirport = AirportCode
/** An airport and an area: "NAS:cable-beach". */
export type TransferZone = string
export type TransferTripType = 'one_way' | 'round_trip'

export interface ZoneInfo {
  code: TransferZone
  /** The area as guests read it: "Cable Beach & Baha Mar". */
  label: string
  airport: TransferAirport
  /** The area's key (docs/partners/nassau-fares.json). */
  area: string
  /** The island: Paradise Island, or Nassau (New Providence). */
  province: string
  /** True when this is the airport that serves the area (the nearest). */
  home: boolean
  /** The drive from the airport as guests read it: "10–20 min from NAS". */
  duration: string
  /**
   * The longest drive `duration` shows, in minutes: the drive the suggested
   * hotel pickup allows for (zonePickupLeadMin).
   */
  driveMaxMin: number
  /** What the driver is paid for ONE direction and the first INCLUDED_PASSENGERS guests, the bridge toll included. */
  baseRate: number
  /** What each guest past them adds, per direction. */
  extraPerPerson: number
}

interface CardZone { code: string; airport: string; area: string; label: string; province: string; home: boolean; duration: string; driveMin: number; driveMaxMin: number; baseRate: number; extraPerPerson: number }
interface CardDestination { id: string; hotelId: string | null; name: string; parish: string; zone: string }

const CARD_ZONES = card.zones as CardZone[]

/** How many guests a fare covers before each extra one adds to it: two, as Jermaine and the government's taxi fares have it. */
export const INCLUDED_PASSENGERS: number = card.includedPassengers

export const ZONES: Record<TransferZone, ZoneInfo> = Object.fromEntries(
  CARD_ZONES.map((z) => [z.code, {
    code: z.code, label: z.label, airport: z.airport as TransferAirport, area: z.area, province: z.province, home: z.home,
    duration: z.duration, driveMaxMin: z.driveMaxMin, baseRate: z.baseRate, extraPerPerson: z.extraPerPerson,
  }]),
)

/** Zones in the card's order: area by area, each from its home airport first. */
export const ZONE_ORDER: TransferZone[] = CARD_ZONES.map((z) => z.code)

/** "Cable Beach & Baha Mar, from Nassau airport": a zone in a line of text. */
export function zoneLine(zone: unknown): string {
  const z = typeof zone === 'string' && Object.prototype.hasOwnProperty.call(ZONES, zone) ? ZONES[zone] : null
  return z ? `${z.label}, from ${AIRPORTS[z.airport].short}` : ''
}

/** True for a row that is a named hotel: not an area's "Other hotel or villa", and not the cruise port, which is a pier. */
export const isHotelRow = (d: Pick<TransferDestination, 'hotelId' | 'zone'>): boolean => !!d.hotelId && endWord(d.zone) === 'hotel'

/**
 * What the town end of a ride is called in a sentence: "hotel" (or villa), or "port" for the cruise port, which is a
 * pier: "Hotel pickup 9:15 AM" was wrong for a guest coming off a ship. By the zone, which a stored ride keeps.
 */
export function endWord(zone: unknown): 'hotel' | 'port' {
  return typeof zone === 'string' && zone.endsWith(':cruise-port') ? 'port' : 'hotel'
}

/** The airport a ride to this destination meets, or null for an id that is not on the card. */
export function airportForDestination(destinationId: unknown): TransferAirport | null {
  return typeof destinationId === 'string' ? getDestination(destinationId)?.airport ?? null : null
}

/**
 * Minutes before the flight home to suggest the hotel pickup for a ride in
 * `zone`: the zone's longest drive (driveMaxMin, the range the rate card shows
 * guests) plus 3 hours at the airport, rounded up to the quarter hour, and never
 * less than 3½ hours (lib/booking-window pickupLeadForDrive). An unknown zone
 * gets 3½ hours.
 *
 * Checkout's suggested pickup and the server's record of it read this
 * function, and so do the agent tools, the dispatch and driver-portal
 * warnings, and the fleet manager's change dialog. They always agree.
 */
export function zonePickupLeadMin(zone: unknown): number {
  const info = typeof zone === 'string' && Object.prototype.hasOwnProperty.call(ZONES, zone) ? ZONES[zone as TransferZone] : null
  return pickupLeadForDrive(info ? info.driveMaxMin : null)
}

/** The same lead for a rate-card hotel by id. A place off the card is priced as one, and so takes that hotel's lead. */
export function pickupLeadMinFor(destinationId: unknown): number {
  return zonePickupLeadMin(typeof destinationId === 'string' ? getDestination(destinationId)?.zone : null)
}

export interface TransferDestination {
  id: string
  name: string
  /** Nassau or Paradise Island (the field keeps the family code's name for it). */
  parish: string
  zone: TransferZone
  /** The airport the ride meets: the zone's. */
  airport: TransferAirport
  /** The area's key: the zone's. */
  area: string
  /** The hotel this row is for (the same hotel's rows from other airports share it); null for an area's "Other hotel or villa". */
  hotelId: string | null
  /**
   * What the driver is paid for ONE direction and the first INCLUDED_PASSENGERS
   * guests: the zone's rate. Source of truth for the payout; the guest's price
   * is derived from it.
   */
  baseRate: number
  /** What each guest past them adds, per direction. */
  extraPerPerson?: number
  /**
   * True when the rate is not the partner's agreed net rate: every row until
   * Jermaine confirms his. Listed for confirmation in the admin rates view.
   */
  estimated?: boolean
  /**
   * Set when the property is not operating yet, e.g. "18 Dec 2026". Operator
   * information only; read through reopensAhead, so a passed date stops being
   * said. Free text ("25 Aug 2026", "Q1 2027", "2027").
   */
  reopens?: string
}

const REOPEN_MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/**
 * A hotel's reopening label while that date is still ahead, and null once it
 * has passed (or when there is none).
 *
 * The labels are typed by hand from a tracker and nobody comes back on the
 * day to delete them: in November the hotel pages, the fare tables, llms.txt
 * and the agents' tools were all still saying "reopens 25 Aug 2026". Whether
 * the hotel did reopen that day is not something this file knows, but "it is
 * closed until a date three months ago" is wrong either way, so every reader
 * goes through here and a passed date simply stops being said.
 *
 * Reads the three shapes the labels come in ("25 Aug 2026", "Q1 2027",
 * "2027"), each to the END of what it names, on the local clock. A label in any
 * other shape is returned as written.
 */
export function reopensAhead(reopens: string | null | undefined, now: Date = new Date()): string | null {
  if (!reopens) return null
  const label = reopens.trim()
  let end: number | null = null
  const day = /^(\d{1,2}) ([A-Za-z]{3}) (\d{4})$/.exec(label)
  const quarter = /^Q([1-4]) (\d{4})$/.exec(label)
  const year = /^(\d{4})$/.exec(label)
  // Each of these is the first local midnight AFTER the period.
  if (day && REOPEN_MONTHS.includes(day[2].toLowerCase())) end = Date.UTC(Number(day[3]), REOPEN_MONTHS.indexOf(day[2].toLowerCase()), Number(day[1]) + 1)
  else if (quarter) end = Date.UTC(Number(quarter[2]), Number(quarter[1]) * 3, 1)
  else if (year) end = Date.UTC(Number(year[1]) + 1, 0, 1)
  return end == null || now.getTime() < fromWallMs(end) ? label : null
}

/**
 * Every hotel in the areas Jermaine's fares cover, each area ending in its "Other hotel or villa" row. A row's rate is
 * its zone's: he prices a ride by area, not by hotel.
 */
export const DESTINATIONS: TransferDestination[] = (card.destinations as CardDestination[]).map((d) => {
  const z = ZONES[d.zone]
  if (!z) throw new Error(`ride card: ${d.id} names an unknown zone ${d.zone}`)
  return {
    id: d.id, name: d.name, parish: d.parish, zone: d.zone, airport: z.airport, area: z.area, hotelId: d.hotelId,
    baseRate: z.baseRate, extraPerPerson: z.extraPerPerson, ...(card.sample === true ? { estimated: true } : {}),
  }
})


/**
 * The slug an ad may use in a path: `grand-hyatt-baha-mar` written
 * `Grand-Hyatt-Baha-Mar`. Kept beside the id rather than inlined in the route
 * so the two can never disagree.
 */
export function resortSlug(id: string): string {
  return id
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('-')
}

/**
 * Resolve a path segment back to a destination, whatever its casing. The ads
 * use title case, the sitemap and internal links use the canonical lower-case
 * id, and both have to land on the same page.
 *
 * No decodeURIComponent here: Next's route matcher has already decoded the
 * segment, and every id is plain [a-z0-9-], so a second decode can only turn
 * a real slug into itself. What it could do was throw: /transfers/%25E0
 * reaches the page as "%E0", and decoding that raised URIError, a 500 in
 * both generateMetadata and the page. Anything that is not an id is simply
 * no match, which the page turns into a 404.
 */
export function destinationFromSlug(slug: string): TransferDestination | undefined {
  const want = slug.toLowerCase()
  return DESTINATIONS.find((d) => d.id.toLowerCase() === want)
}

export function getDestination(id: string): TransferDestination | undefined {
  return DESTINATIONS.find((d) => d.id === id)
}

export function getZoneForDestination(id: string): ZoneInfo | undefined {
  const d = getDestination(id)
  return d ? ZONES[d.zone] : undefined
}

/**
 * MAPL's profit on a ride, as a share of the driver's rate, after card fees
 * and after paying the driver: 15% since Nov 24 2026 (owner, asking whether
 * MAPL made 15% on rides and tours: "reduce both to 15%", and in the question
 * dialog "Exactly 15% on every ride").
 *
 * A ride carries no payout allowance: paying the partner is taken as free.
 * How this partner is paid is not settled (GO-LIVE.md, "The partner"). If it
 * is by a route that costs money, add that cost here, because the price has to
 * carry it. tests/unit/transfer-price-rule.spec.ts holds every hotel, trip and
 * party size to the rule.
 */
export const TRANSFER_MARGIN = 0.15
/**
 * Card processing, built INTO the displayed price so the customer sees a
 * single all-in number and the margin survives intact. Since Nov 18 2026 the
 * Stripe account settles US-dollar charges in US dollars, so nothing is
 * converted: 2.9% + 0.8% (international card) + a fixed fee taken as US$0.30,
 * the same as tours (lib/experiences.ts), until a charge settled in US
 * dollars shows Stripe's real fixed fee.
 *
 * Until Nov 21 2026 this was 5.7% + US$0.22: the same 3.7%, Stripe's 2%
 * conversion to Canadian dollars and C$0.30, verified to the cent against
 * live charges (the last one, Nov 17: C$10.83 processing and C$5.69
 * conversion on a US$199 ride). Owner, Nov 21 2026: remove the 2% conversion
 * from ride prices and keep the profit margin.
 *
 * Confirmed on the first charge settled in US dollars (Nov 23 2026): US$7.52
 * on US$195, exactly 3.7% plus US$0.30.
 */
export const CARD_RATE = 0.037
export const CARD_FIXED = 0.30

/**
 * What the driver is paid for the whole trip: one direction, or both for a
 * round trip. This is the booking's subtotal and the driver's payout.
 */
/**
 * What a round trip takes off two one-way rides: nothing. Jermaine quotes one fare for each direction and no price for
 * the two together, so the driver is paid twice the fare. The guest still pays a dollar or two less than two separate
 * bookings, because the card fee's fixed part is charged once; the site never calls that a discount. Set a share here
 * (0.10 is a tenth) if he agrees one, and the price, the stored subtotal and his payout move together, with the badge
 * on the quote card.
 */
export const ROUND_TRIP_DISCOUNT = 0

/** The largest party booked online. A bigger one needs a second vehicle, and a price by email. */
export const MAX_TRANSFER_PASSENGERS = 7

/** "1 or 2 guests": the party a fare covers, in words for a guest. */
export const INCLUDED_WORDS = INCLUDED_PASSENGERS === 1 ? '1 guest' : INCLUDED_PASSENGERS === 2 ? '1 or 2 guests' : `1 to ${INCLUDED_PASSENGERS} guests`

/** What the driver is paid, one direction, for a party of this size: the fare, and so much for each guest past the ones it covers. */
function legRate(dest: TransferDestination, passengers: number): number {
  const pax = Math.max(1, Math.round(passengers))
  const extra = dest.extraPerPerson ?? ZONES[dest.zone].extraPerPerson
  return Math.round((dest.baseRate + extra * Math.max(0, pax - INCLUDED_PASSENGERS)) * 100) / 100
}

export function driverCost(
  destinationId: string,
  tripType: TransferTripType,
  passengers = 1,
): number | null {
  const dest = getDestination(destinationId)
  if (!dest) return null
  const rate = legRate(dest, passengers)
  if (tripType === 'round_trip') {
    return Math.round(rate * 2 * (1 - ROUND_TRIP_DISCOUNT) * 100) / 100
  }
  return rate
}

/**
 * The all-in price the customer pays: driver cost plus MAPL's margin, grossed
 * up so card processing does not eat the margin. Rounded UP to the dollar so a
 * booking can never come in under cost. Paying the driver costs nothing (see
 * TRANSFER_MARGIN), so nothing else is in it.
 */
export function getTransferPrice(
  destinationId: string,
  tripType: TransferTripType,
  passengers = 1,
): number | null {
  const cost = driverCost(destinationId, tripType, passengers)
  if (cost === null) return null
  return Math.ceil((cost * (1 + TRANSFER_MARGIN) + CARD_FIXED) / (1 - CARD_RATE))
}

/** Cheapest and dearest all-in price in a zone. Prices are set per resort, so
 *  a single "from" figure can hide real spread; the UI shows the full range
 *  instead. On this card an area has one fare, so both ends are the same. */
export function zonePriceRange(
  zone: TransferZone,
  tripType: TransferTripType,
): { min: number; max: number } {
  const prices = DESTINATIONS.filter((d) => d.zone === zone)
    .map((d) => getTransferPrice(d.id, tripType))
    .filter((p): p is number => p !== null)
  return prices.length
    ? { min: Math.min(...prices), max: Math.max(...prices) }
    : { min: 0, max: 0 }
}

/** Cheapest all-in price in a zone, for "from $X" display. */
export function zoneFromPrice(
  zone: TransferZone,
  tripType: TransferTripType,
): number {
  const prices = DESTINATIONS.filter((d) => d.zone === zone)
    .map((d) => getTransferPrice(d.id, tripType))
    .filter((p): p is number => p !== null)
  return prices.length ? Math.min(...prices) : 0
}

/** The cheapest fare on the whole rate card, for "from $X" lines that name no
 *  place (the home hero, the /transfers description, the blog). Read from the
 *  card so it can never be typed and left behind ($22 was, until Nov 21 2026). */
export function cheapestFare(tripType: TransferTripType): number {
  const prices = DESTINATIONS.map((d) => getTransferPrice(d.id, tripType))
    .filter((p): p is number => p !== null && p > 0)
  return prices.length ? Math.min(...prices) : 0
}

/**
 * What each extra guest adds to the price a guest pays, across the card, as a range of whole dollars: prices round up
 * to the dollar, so the step is $4 on one fare and $5 on the next. For "about $5 for each extra guest", never typed.
 */
export function extraGuestRange(tripType: TransferTripType): { min: number; max: number } {
  const steps = DESTINATIONS.flatMap((d) => {
    const at = (n: number) => getTransferPrice(d.id, tripType, n) as number
    return Array.from({ length: MAX_TRANSFER_PASSENGERS - INCLUDED_PASSENGERS }, (_, i) => at(INCLUDED_PASSENGERS + i + 1) - at(INCLUDED_PASSENGERS + i))
  })
  return { min: Math.min(...steps), max: Math.max(...steps) }
}

/** "$4 to $6": what one more guest adds to a one-way or a round trip, in words. */
export function extraGuestWords(tripType: TransferTripType): string {
  const { min, max } = extraGuestRange(tripType)
  return min === max ? `$${min}` : `$${min} to $${max}`
}

/**
 * Cheapest all-in price to a named AREA, for "from $X" display.
 *
 * Matching on the destination's name keeps the figure honest for a place that
 * is not an area of its own ("Atlantis"), and derives it from the rate table
 * rather than pinning the display to one hotel id that may not stay the
 * cheapest. 0 for a name on no row: a caller must not print it.
 */
export function areaFromPrice(area: string, tripType: TransferTripType): number {
  const needle = area.toLowerCase()
  const prices = DESTINATIONS.filter((d) => d.name.toLowerCase().includes(needle))
    .map((d) => getTransferPrice(d.id, tripType))
    .filter((p): p is number => p !== null)
  return prices.length ? Math.min(...prices) : 0
}

/** Destinations whose rate is still an estimate, for operator confirmation. */
export function estimatedRateDestinations(): TransferDestination[] {
  return DESTINATIONS.filter((d) => d.estimated)
}

/**
 * Free-text search over the destination list, for the type-ahead on the quote
 * form.
 *
 * Guests type what is on their booking confirmation, which is rarely the
 * name in this table: "riu palace", "atlantis royal", "hyatt", "bahamar". So
 * the haystack is the name plus the island plus the area's label, every token
 * of the query has to appear SOMEWHERE in it (order ignored), and punctuation
 * and accents are flattened first: otherwise "stones throw" misses Stone's.
 *
 * Results keep table order, which is zone order: the closest places to the
 * airport first, and each area's "Other hotel or villa" entry last within its
 * own zone, where it reads as the fallback it is.
 */
/** Place spellings read alike on both sides of a search (flatten): nicknames and misspellings nothing else catches. */
const AREA_REWRITES: Array<[RegExp, string]> = [
  [/\bbahamar\b/g, 'baha mar'],
  [/\bbah?amar\b/g, 'baha mar'],
  [/\bmontague\b/g, 'montagu'],
  // American guests type "Harbor Island" and "Coral Harbor"; unmatched, the first one found the Harborside Resort.
  [/\bharbor\b/g, 'harbour'],
]

/** The same spelling for a place written two ways ("montague", "bahamar"), in text already lowercased. */
export function placeSpelling(text: string): string {
  return AREA_REWRITES.reduce((t, [re, word]) => t.replace(re, word), text)
}

function flatten(text: string): string {
  let t = text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
  // The same place spellings on both sides, so a row written one way and a guest who types it another meet.
  for (const [re, word] of AREA_REWRITES) t = t.replace(re, word)
  return t
}

/** Same, with the separators closed up: "stone's throw" -> "stonesthrow". */
function squash(text: string): string {
  return flatten(text).replace(/ /g, '')
}

/**
 * Words that say nothing about WHICH place. "the riu hotel" is the Riu;
 * requiring every token to appear made any of these a guaranteed miss.
 * "Bahamas" is one: half the resorts carry it ("Breezes Resort & Spa Bahamas") and the other half are given it.
 */
const STOP_WORDS = new Set([
  'the', 'a', 'an', 'at', 'in', 'of', 'and', 'to', 'my', 'our',
  'hotel', 'hotels', 'resort', 'resorts', 'spa', 'all', 'inclusive', 'villas',
  'bahamas', 'bahama', 'new', 'providence',
])
/**
 * The country's name, flattened, however it is written: says nothing about which place, so it leaves the query whole.
 * Left in, "royal bahamas" found only Sandals Bahamas Nassau, the one row with both words, and never The Royal.
 */
const COUNTRY = /\b((the )?commonwealth of )?(the )?bahamas?\b/g

/**
 * A guest who types one of these is not staying at a hotel we list, so the
 * right answer is the area rows: the fare is set by area and "Other hotel or
 * villa, Cable Beach" prices exactly like the hotel next door.
 */
const LODGING_WORDS = new Set([
  'airbnb', 'bnb', 'vrbo', 'villa', 'apartment', 'apartments', 'apt', 'condo', 'condos',
  'rental', 'rentals', 'house', 'home', 'cottage', 'guesthouse', 'guest', 'private', 'stay',
])

/**
 * Places guests name that are in no hotel's name: beaches, districts, marinas and nicknames. Attached to every row in
 * the area, so "junkanoo beach" lists the downtown rows and "love beach" the western ones.
 */
const AREA_WORDS: Record<string, string> = {
  'paradise-island': 'paradise island atlantis cabbage beach marina village aquaventure casino drive',
  'cable-beach': 'cable beach baha mar bahamar goodmans bay saunders beach sandyport delaporte west bay street',
  downtown: 'downtown nassau bay street junkanoo beach the pointe arawak cay fish fry straw market',
  'cruise-port': 'cruise port prince george wharf dock pier ship terminal downtown nassau bay street',
  'lyford-cay': 'lyford cay old fort bay love beach gambier orange hill west bay street mount pleasant charlotteville western',
  'south-ocean': 'south ocean albany adelaide clifton coral harbour southwest',
  montagu: 'montagu eastern road east bay street harbour bay winton',
}

/**
 * Where people live and rent rather than stay in a hotel: on each area's "Other hotel or villa" row alone, because a
 * hotel next door is not the place. "Ocean Club Estates" is the houses beside The Ocean Club, never the hotel.
 */
const VILLA_WORDS: Record<string, string> = {
  'paradise-island': 'ocean club estates',
  'lyford-cay': 'lyford cay old fort bay estates',
  montagu: 'port new providence yamacraw estates',
}

function areaWords(d: TransferDestination): string {
  const words = AREA_WORDS[d.area] ?? ''
  return d.hotelId ? words : `${words} ${VILLA_WORDS[d.area] ?? ''}`
}

/**
 * Names a guest may know a place by that the row does not carry: a former
 * brand, a booking-site spelling, a short name (docs/partners/nassau-hotels.json
 * `formerly` holds the former ones). Keyed by hotel id.
 */
const NAME_ALIASES: Record<string, string> = {
  'atlantis-the-royal': 'Royal Towers',
  'atlantis-the-coral': 'Coral Towers',
  'the-ocean-club-four-seasons': 'One and Only Ocean Club',
  'bay-view-suites-paradise-island': 'Best Western Bay View Suites',
  'sandals-bahamas-nassau': 'Sandals Royal Bahamian',
  'breezes-bahamas': 'SuperClubs Breezes',
  'british-colonial-nassau': 'British Colonial Hilton',
  'graycliff-hotel': 'Gray Cliff Grey Cliff',
  'westwind-club': 'Westwind 2',
  'margaritaville-beach-resort': 'The Pointe',
  'nassau-cruise-port': 'Prince George Wharf cruise ship terminal',
}
export const aliasOf = (d: TransferDestination) => (d.hotelId ? NAME_ALIASES[d.hotelId] : undefined)

/**
 * Shown before a guest types anything: the places most people are going. The big resorts first, then downtown's.
 */
export const POPULAR_HOTEL_IDS: string[] = [
  'atlantis-the-royal', 'grand-hyatt-baha-mar', 'sandals-bahamas-nassau', 'atlantis-the-coral', 'atlantis-the-cove',
  'riu-palace-paradise-island', 'breezes-bahamas', 'british-colonial-nassau', 'margaritaville-beach-resort',
]

/** The popular rows for an airport, or each hotel's home-airport row. */
export function popularDestinations(airport?: TransferAirport): TransferDestination[] {
  return POPULAR_HOTEL_IDS
    .map((h) => DESTINATIONS.find((d) => d.hotelId === h && (airport ? d.airport === airport : ZONES[d.zone].home)))
    .filter((d): d is TransferDestination => !!d)
}
export const POPULAR_DESTINATION_IDS = popularDestinations().map((d) => d.id)

/**
 * Optimal string alignment distance: insert, delete, substitute, or swap two
 * neighbours, each costing one. "Rui" is one swap from "riu"; "sandles" one
 * substitution from "sandals".
 */
function editDistance(a: string, b: string): number {
  const m = a.length, n = b.length
  const d: number[][] = Array.from({ length: m + 1 }, (_, i) => [i, ...new Array<number>(n).fill(0)])
  for (let j = 0; j <= n; j++) d[0][j] = j
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost)
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1)
    }
  }
  return d[m][n]
}

/** How far off a typed token may be from a word in a name, by length. */
function tolerance(token: string): number {
  if (token.length <= 2) return 0
  if (token.length <= 6) return 1
  return 2
}

/**
 * Town and area words. A query made only of these ("cable beach", "paradise
 * island") is browsing a place, so the list keeps table order instead of
 * promoting whichever hotel happens to start with the town.
 */
const TOWN_WORDS = new Set([
  'nassau', 'paradise', 'island', 'cable', 'downtown', 'lyford', 'cay', 'love', 'south', 'ocean', 'montagu', 'eastern',
  'road', 'west', 'bay', 'street', 'beach', 'old', 'fort', 'cruise', 'port', 'harbour', 'village',
])

/**
 * Words that can only mean a place we do not drive to: the other islands of The Bahamas and their towns, and other
 * countries' resort towns. A guest who
 * names one is flying somewhere else, so a hotel of the same brand here is never offered for it ("Sandals Emerald
 * Bay, Exuma" is not Sandals in Nassau). Kept apart from TOWN_WORDS, which hold words hotels use in their own names.
 */
const PLACE_NAMES = new Set([
  'freeport', 'lucaya', 'exuma', 'exumas', 'eleuthera', 'abaco', 'abacos', 'bimini', 'andros', 'inagua', 'acklins', 'mayaguana',
  'spanish', 'wells', 'marsh', 'treasure', 'staniel', 'farmers', 'governors',
  'salvador', 'rum', 'berry', 'cococay', 'emerald', 'elbow', 'guana', 'turks', 'caicos', 'miami', 'florida',
  // Where the brands we drive to (Riu, Sandals, Hyatt, Margaritaville) have their other resorts.
  'jamaica', 'negril', 'montego', 'ochi', 'barbados', 'antigua', 'lucia', 'grenada', 'curacao', 'aruba', 'antillas', 'vincent',
  'punta', 'cana', 'bavaro', 'cancun', 'cozumel', 'mujeres', 'cabo', 'vallarta', 'mexico', 'vegas', 'orlando', 'hollywood',
])
const NAME_JOINERS = new Set(['by', 'on'])
/**
 * Words that join a house to its place, "a villa on Paradise Island", and name neither. Left in, "on" matched the start
 * of "One and Only", so that query found The Ocean Club alone, and an assistant that takes one match as the answer
 * would have booked it.
 */
const PLACE_JOINERS = new Set(['on', 'by', 'near', 'off', 'next', 'close', 'beside', 'around'])

/** A row's own name as words, its bracketed note ("(Prince George Wharf)") and filler left out. */
function nameWords(text: string): string[] {
  return flatten(text.replace(/\([^)]*\)/g, ' ')).split(' ').filter((w) => w && !STOP_WORDS.has(w) && !NAME_JOINERS.has(w))
}

/**
 * 3.5 when the name's opening words are exactly what was typed ("the cove"
 * is The Cove at Atlantis), 3 when they merely start with it, else 0.
 */
function prefixScore(name: string, tokens: string[]): number {
  if (tokens.every((t) => TOWN_WORDS.has(t))) return 0
  const words = flatten(name).split(' ')
  if (words.length < tokens.length) return 0
  let exact = true
  for (let i = 0; i < tokens.length; i++) {
    const last = i === tokens.length - 1
    if (words[i] === tokens[i]) continue
    if (last && words[i].startsWith(tokens[i])) { exact = false; continue }
    return 0
  }
  return exact ? 3.5 : 3
}

export function searchDestinations(query: string, limit = 40, airport?: TransferAirport): TransferDestination[] {
  // The rows from the airport the guest flies into; every airport's when they have not said.
  const POOL = airport ? DESTINATIONS.filter((d) => d.airport === airport) : DESTINATIONS
  const text = flatten(query).replace(COUNTRY, ' ')
  const typed = text.split(' ').filter(Boolean)
  // A pasted "Resort, Region" (how booking sites write names): trailing comma segments made only of region words
  // ("Nassau", "Paradise Island", "The Bahamas") say where the resort is, not what it is called, so the passes below
  // run on the rest. A segment with any other word stays (resort names can hold a comma: "The Ocean Club, A Four
  // Seasons Resort"), and a place named in a stripped segment must be the row's own.
  const segments = query.split(',')
  const tailPlaces: string[] = []
  while (segments.length > 1) {
    const last = flatten(segments[segments.length - 1]).replace(COUNTRY, ' ').split(' ').filter(Boolean)
    if (!last.every((t) => TOWN_WORDS.has(t) || STOP_WORDS.has(t) || PLACE_NAMES.has(t))) break
    tailPlaces.push(...last.filter((t) => PLACE_NAMES.has(t)))
    segments.pop()
  }
  const core = flatten(segments.join(',')).replace(COUNTRY, ' ').split(' ').filter(Boolean)
  const joined = core.some((t) => !STOP_WORDS.has(t)) ? core : typed
  const plain = joined.filter((t) => !PLACE_JOINERS.has(t))
  const raw = plain.length ? plain : joined
  const meaningful = raw.filter((t) => !STOP_WORDS.has(t))

  if (raw.length > 0 && meaningful.length > 0 && meaningful.every((t) => LODGING_WORDS.has(t))) {
    return POOL.filter((d) => d.id.endsWith('-other')).slice(0, limit)
  }
  // "A villa in Cable Beach": a house in a place we name is that area's "Other hotel or villa" row, and no hotel's.
  // Unless those words are a hotel's own ("The Island House"). "villa" is inside "village", so a hotel was offered.
  const where = meaningful.filter((t) => !LODGING_WORDS.has(t))
  if (where.length > 0 && where.length < meaningful.length && where.every((t) => TOWN_WORDS.has(t))) {
    const wholly = (d: TransferDestination) => { const own = new Set(flatten(`${d.name} ${aliasOf(d) ?? ''}`).split(' ')); return meaningful.every((t) => own.has(t)) }
    const rows = POOL.filter((d) => !d.hotelId && where.every((t) => flatten(`${d.name} ${d.parish} ${ZONES[d.zone].label} ${areaWords(d)}`).split(' ').includes(t)))
    if (rows.length > 0 && !POOL.some((d) => d.hotelId && wholly(d))) return rows.slice(0, limit)
  }

  if (raw.length === 0) {
    const popular = popularDestinations(airport)
    const seen = new Set(popular.map((d) => d.id))
    const areas = POOL.filter((d) => d.id.endsWith('-other'))
    for (const d of areas) seen.add(d.id)
    const rest = POOL.filter((d) => !seen.has(d.id))
    return [...popular, ...areas, ...rest].slice(0, limit)
  }

  const haystacks = (d: TransferDestination) => {
    // Two haystacks per field: spaced and squashed. An apostrophe becomes a
    // space when flattened, so a guest typing "stones throw" would otherwise
    // miss "A Stone's Throw Away", the spelling nobody reproduces.
    const alias = aliasOf(d) ?? ''
    const own = `${d.name} ${d.parish} ${alias}`
    const area = `${own} ${ZONES[d.zone].label} ${areaWords(d)}`
    return { own, strong: [flatten(own), squash(own)], weak: [flatten(area), squash(area)] }
  }
  // A one-to-three-letter token has to START a word: "rui" is a typo for
  // Riu, not a reason to list every cruise port.
  const has = (h: string, t: string) => (t.length <= 3 ? (' ' + h).includes(' ' + t) : h.includes(t))
  const hits = (hay: string[], tokens: string[]) =>
    tokens.every((t) => hay.some((h) => has(h, t) || has(h, t.replace(/ /g, ''))))

  // Pass 1: every word as typed. Pass 2: without filler ("the riu hotel" is
  // the Riu). Pass 3: typo tolerance, word by word. Later passes only run
  // when the earlier ones found nothing, so "riu" never has "rui"-shaped
  // noise mixed into an exact list.
  // A row whose alias holds every typed word, as whole words, is the place the guest means: "royal bahamian" is Sandals
  // Bahamas Nassau (its name until 2026), ahead of The Royal at Atlantis. Place words ("Nassau") say where, not which
  // hotel, so they are left out of that test. When the name typed is wholly a hotel's former name, only that hotel is
  // offered.
  const aliasHolds = (d: TransferDestination, tokens: string[]) => {
    const alias = aliasOf(d)
    if (!alias) return false
    const words = new Set(flatten(alias).split(' '))
    const named = tokens.filter((t) => !TOWN_WORDS.has(t) && !PLACE_NAMES.has(t))
    return named.length > 0 && named.every((t) => words.has(t))
  }
  // A typed word that is a whole word of the place beats the same letters inside a longer one: "port" is the cruise
  // port before it is Sandyport.
  const wholeWords = (d: TransferDestination, tokens: string[]) => {
    const own = new Set(flatten(`${d.name} ${d.parish} ${aliasOf(d) ?? ''}`).split(' '))
    return tokens.every((t) => STOP_WORDS.has(t) || own.has(t))
  }
  const exact = (tokens: string[]) => {
    const out: { d: TransferDestination; score: number }[] = []
    for (const d of POOL) {
      const h = haystacks(d)
      if (hits(h.strong, tokens)) out.push({ d, score: aliasHolds(d, tokens) ? 10 : Math.max(wholeWords(d, tokens) ? 2.5 : 2, prefixScore(d.name, tokens)) })
      else if (hits(h.weak, tokens)) out.push({ d, score: 1 })
    }
    const formerName = out.filter((o) => o.score === 10)
    return formerName.length ? formerName : out
  }
  const fuzzy = (tokens: string[]) => {
    const out: { d: TransferDestination; score: number }[] = []
    for (const d of POOL) {
      const words = flatten(haystacks(d).own).split(' ')
      const near = tokens.every((t) => {
        const tol = tolerance(t)
        return tol > 0 && words.some((w) => Math.abs(w.length - t.length) <= 1 && editDistance(t, w) <= tol)
      })
      if (near) out.push({ d, score: 0.5 })
    }
    return out
  }

  // Pass 4: the row's name inside what was typed. A guest who pastes the
  // name from a booking ("Riu Palace Paradise Island - All Inclusive, Adults
  // Only") types more than the row carries, and every pass above needs every
  // typed word in the row: on a sister site a guest's full hotel name found
  // nothing, although the hotel was on the card, and they priced the ride
  // through the map instead. Here every word of the row's name or alias
  // (filler aside) has to be among the typed words, except a town word, which
  // the guest may leave out; at least two of them have to be typed, one of
  // them a word of three letters or more that is not a town; and a place the
  // guest named has to be the row's own. Only the best rows are kept: the most
  // of the row's own words typed, then the most town words, then the largest
  // share of its name.
  const contained = () => {
    const typed = new Set(raw)
    const places = raw.filter((t) => PLACE_NAMES.has(t))
    const out: { d: TransferDestination; score: number }[] = []
    for (const d of POOL) {
      if (d.id.endsWith('-other')) continue
      if (places.length) {
        const where = new Set(haystacks(d).weak[0].split(' '))
        if (!places.every((p) => where.has(p))) continue
      }
      let score = 0
      for (const text of [d.name, aliasOf(d)]) {
        if (!text) continue
        const words = nameWords(text)
        if (!words.every((w) => typed.has(w) || TOWN_WORDS.has(w))) continue
        const said = words.filter((w) => typed.has(w))
        const own = said.filter((w) => !TOWN_WORDS.has(w))
        if (said.length < 2 || !own.some((w) => w.length > 2)) continue
        // A typed place that is in the row's own name outranks the generic area words its neighbours carry too.
        const placeSaid = said.filter((w) => TOWN_WORDS.has(w) && PLACE_NAMES.has(w)).length
        score = Math.max(score, own.length * 1000 + placeSaid * 100 + (said.length - own.length - placeSaid) * 10 + said.length / words.length)
      }
      if (score > 0) out.push({ d, score })
    }
    const best = Math.max(0, ...out.map((m) => m.score))
    return out.filter((m) => m.score === best)
  }

  let pool = exact(raw)
  // Also when the word "hotel" left only "Other hotel or villa" rows, whose own name holds it as almost no hotel's does:
  // "hotel paradise island" listed that row alone. A place typed by its own words ("Port New Providence") keeps its row.
  if (meaningful.length > 0 && meaningful.length < raw.length && (pool.length === 0 || (raw.some((t) => /^hotels?$/.test(t)) && pool.every((m) => !m.d.hotelId)))) {
    const without = exact(meaningful)
    if (without.length) pool = without
  }
  if (pool.length === 0 && meaningful.length > 0) pool = fuzzy(meaningful)
  if (pool.length === 0 && meaningful.length > 0) pool = contained()
  // A place named after the comma is where the row has to be. Every place in PLACE_NAMES is one we do not drive to, so
  // "Breezes, Freeport" finds nothing rather than the Breezes in Nassau.
  if (tailPlaces.length) pool = pool.filter((m) => tailPlaces.every((pl) => haystacks(m.d).weak[0].split(' ').includes(pl)))

  // Name starts with what was typed first, then name-and-island matches, then
  // places that only matched through their area's words: "lyford cay" lists
  // Lyford Cay Club before the hotels along Love Beach, which share the area.
  // Inside a band, table order holds.
  const ranked = pool
    .sort((a, b) => b.score - a.score)
    .map((m) => m.d)

  // The "Other hotel or villa" rows are pinned to the end of the RESULT, not
  // just sorted there, because a word like "Nassau" can match more properties
  // than a short list shows: sorting alone pushed the fallback past the cut, and
  // the guest who most needs it, the one whose hotel is not in the table,
  // is exactly the one who would never scroll to it.
  const fallbacks = ranked.filter((d) => d.id.endsWith('-other'))
  const rest = ranked.filter((d) => !d.id.endsWith('-other'))
  return [...rest.slice(0, Math.max(0, limit - fallbacks.length)), ...fallbacks]
}

export function groupDestinationsByZone(): Array<{ zone: ZoneInfo; items: TransferDestination[] }> {
  return (Object.keys(ZONES) as TransferZone[]).map((z) => ({
    zone: ZONES[z],
    items: DESTINATIONS.filter((d) => d.zone === z),
  }))
}

export interface TransferQuote {
  destinationId: string
  destinationName: string
  parish: string
  zone: TransferZone
  zoneLabel: string
  zoneDuration: string
  /** The airport the ride meets, and its name as guests read it ("Nassau airport"). */
  airport: TransferAirport
  airportName: string
  tripType: TransferTripType
  passengers: number // 1-4
  priceUsd: number
}

export function buildQuote(
  destinationId: string,
  tripType: TransferTripType,
  passengers: number,
): TransferQuote | null {
  const dest = getDestination(destinationId)
  const zone = dest ? ZONES[dest.zone] : null
  if (!dest || !zone) return null
  // All-in price for this specific resort. MUST come from getTransferPrice so
  // the quote the customer sees matches what the server recomputes and charges.
  const clampedPax = Math.max(1, Math.min(MAX_TRANSFER_PASSENGERS, Math.round(passengers)))
  const price = getTransferPrice(destinationId, tripType, clampedPax)
  if (price === null) return null
  return {
    destinationId: dest.id,
    destinationName: dest.name,
    parish: dest.parish,
    zone: dest.zone,
    zoneLabel: zone.label,
    zoneDuration: zone.duration,
    airport: zone.airport,
    airportName: AIRPORTS[zone.airport].short,
    tripType,
    passengers: clampedPax,
    priceUsd: price,
  }
}
