/**
 * WebMCP tools: what a visitor's in-browser agent (Gemini in Chrome and the
 * like) can do on this site without scraping the screen.
 *
 * https://developer.chrome.com/docs/ai/webmcp. The page registers each tool
 * with `document.modelContext.registerTool`; the browser hands the agent the
 * name, description and JSON Schema, and calls `execute(input)` with a parsed
 * object. Whatever `execute` returns is serialised for the agent, and a THROWN
 * error reaches it only as "invocation failed", so every failure here is a
 * returned object with an `error` the agent can act on.
 *
 * Pure by design: the module knows nothing about React or the stores. Side
 * effects (cart writes, navigation) come in through `actions`, so the tools
 * are unit-tested with fakes and the component that registers them is thin.
 *
 * Rules the tools enforce, not merely describe:
 *   - Read tools are read-only (annotations.readOnlyHint) and touch nothing.
 *   - The two "start" tools put the ride or tour in the cart and open the
 *     checkout. They never pay. Payment is the traveler's own tap on the
 *     Stripe form, which needs a human gesture; consequentialHint tells the
 *     agent to confirm with the person before calling them. They also refuse
 *     to touch the cart while a Stripe confirm is in flight on the page.
 *   - Leg times are "YYYY-MM-DDTHH:MM" on the local wall clock, validated to
 *     that shape and judged against the 12-hour rule as a fixed instant, so
 *     the answer is the same in Tokyo, Berlin and Nassau. The checkout view
 *     avoids isPickupBookable in the browser for the same reason.
 *   - A one-way carries only the legs its direction allows. Fields for the
 *     other leg are an error, never silently stored: the server refuses such
 *     a cart and the form cannot show the stray field.
 *   - Prices come from the same buildQuote / tourPrice the checkout uses.
 *   - A tour is listed, priced and booked from the airport or the cruise
 *     port only when its own pickup line names that place (lib/tour-facts):
 *     the ride to the dolphins starts at a hotel or villa only.
 *   - Descriptions stay under 500 characters and outputs compact, per
 *     Chrome's prompt-injection guidance; agent input is echoed back only
 *     after validation, and clipped.
 */
import { AIRPORTS, AIRPORT_CODES, HOME_AIRPORT, MANY_AIRPORTS, airportLabel, type AirportCode } from './airports'
import { BRAND, CONTACT_EMAIL, HOME_CITY, TIME_LABEL } from './region'
import { wallIso } from './local-time'
import {
  DESTINATIONS,
  INCLUDED_PASSENGERS,
  INCLUDED_WORDS,
  MAX_TRANSFER_PASSENGERS,
  ZONES,
  buildQuote,
  getDestination,
  getTransferPrice,
  placeSpelling,
  searchDestinations,
  type TransferDestination,
  type TransferQuote,
  type TransferTripType,
  type TransferZone,
  pickupLeadMinFor,
  reopensAhead,
  zonePickupLeadMin,
} from './airport-transfers'
import {
  AIRPORT_TIME_MIN,
  MIN_LEAD_TIME_HOURS,
  MIN_PICKUP_LEAD_MIN,
  earliestBookableExperienceDate,
  isExperienceDateBookable,
  isPickupBookable,
  leadTimeCutoff,
  leadWords,
} from './booking-window'
import type { CartItem } from './cart'
import { fitTourToDay, type DayContext } from './day-route'
import { flightFitsPickup } from './ride-times'
import {
  experiences,
  getExperienceBySlug,
  getSlug,
  perTravelerPrice,
  placeLabel,
  priceUnitLabel,
  tourPrice,
  isZonePriced,
  isPerPersonByArea,
  zonePrices,
  zoneSells,
  zonesSold,
  soldFromPhrase,
  type Experience,
  type TourPricing,
} from './experiences'
import { isTourPaused, pausedLine, pauseNotice } from './tour-pause'
import { CANCELLATION_SUMMARY } from './refund-pricing'
import { TOUR_ZONE_LABEL, TOUR_ZONE_OF_AREA, type TourZone } from './tour-zones'
import { inTownOffTheCard, pickupNeedsArea, zoneFromPlaceText, zoneOfPickup } from './tour-zone-of'
import { airportOrPort, cruiseReason, notPickedUpThere, pickupPlaceName, picksUpAtSpot, type PickupSpot } from './area-pickups'
// Where a tour starts: one rule with checkout, kept in lib/area-pickups and said here as it was.
export { airportOrPort, cruiseReason, notPickedUpThere, picksUpAtSpot }
export type { PickupSpot }
import { PAYMENT_METHODS } from './payment-methods'
import { MAX_TOUR_GUESTS, extraTourGuestUsd, hotelOnlyTours, picksUpAtAirport, picksUpAtPort, toursPickupPhrase } from './tour-facts'

export interface WebMcpTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: { readOnlyHint?: boolean; consequentialHint?: boolean; untrustedContentHint?: boolean }
  execute: (input: Record<string, unknown>) => Promise<Record<string, unknown>>
}

/** What happened when a tour was put in the cart. The store can refuse or evict. */
export interface AddTourResult {
  added: boolean
  /** Why the store refused, in words the agent can relay. */
  reason?: string
  /** Titles evicted to make room: a package replaces single tours and vice versa. */
  replaced?: string[]
  /** Other tours still in the cart, which now share this date and party size. */
  sharedWith?: string[]
}

/** Side effects the tools may cause, supplied by the component (or a test). */
export interface WebMcpActions {
  addTransferQuote: (quote: TransferQuote, opts: { fromAirport: boolean }) => string
  /** `departureFlightAt`: when the flight home departs, kept with the ride for the booking's record (lib/ride-times). */
  updateTransferItem: (id: string, patch: { arrivalAt?: string; arrivalFlight?: string; departureAt?: string; departureFlight?: string; departureFlightAt?: string }) => void
  addTour: (exp: Experience, guests: number, date?: string, pickupHotel?: string) => AddTourResult
  navigate: (path: string) => void
  /** Called just before a consequential tool opens checkout, so the
   *  booking can be attributed to the agent (see markAgentAttribution). */
  onBookingStarted?: (tool: 'start_transfer_booking' | 'start_tour_booking') => void
  /** True while stripe.confirmPayment is in flight on this page (lib/payment-lock). */
  paymentInFlight?: () => boolean
  /** Absolute origin for links in results (lib/region SITE_ORIGIN) */
  origin: string
  now?: () => Date
}

/* ── The slice of the cart store the tour tools need ─────────────────────── */

export interface TourCartLike {
  items: CartItem[]
  stops: DayContext['stops']
  isInCart: (id: number) => boolean
  conflictsInCart: (exp: Experience) => CartItem[]
  addItem: (exp: Experience) => void
  updateTravelers: (id: number, travelers: number) => void
  updateDate: (id: number, date: string) => void
  setPickup: (location: string) => void
  setDropoff: (location: string) => void
  /** The real store has both; a test double may leave them out. */
  setPickupArea?: (area: string) => void
  setPickupZone?: (zone: TourZone | null) => void
}

/**
 * Put a tour in the cart through the real store and report what happened.
 *
 * addItem() is silent by design: it evicts the other kind (a day is one
 * package or self-built single tours), evicts packages that overlap, and
 * refuses a tour too far from the day's others to drive between, or one the
 * day has no room for (eight hours, the drives between tours included). An agent
 * that is not told about those reports a checkout that does not contain what
 * the traveler asked for. The date and party size go on EVERY line because
 * checkout treats the cart as one day with one party and applies the first
 * line's values to all of them.
 */
export function addTourToCart(
  getState: () => TourCartLike,
  exp: Experience,
  guests: number,
  date?: string,
  pickupHotel?: string,
): AddTourResult {
  const s = getState()
  // Not taking bookings (lib/tour-pause): said, never added.
  if (isTourPaused(exp.id)) return { added: false, reason: pausedLine(exp.title) }
  const already = s.isInCart(exp.id)
  const evicted = already ? [] : s.conflictsInCart(exp)
  if (!already) {
    const evictedIds = new Set(evicted.map((i) => i.id))
    const kept = s.items.filter((i) => !evictedIds.has(i.id))
    const fit = fitTourToDay(exp, { items: kept, stops: s.stops })
    if (!fit.allowed) {
      return { added: false, reason: fit.reason ?? `${exp.title} does not fit in the same day as the tours already in the cart.` }
    }
    s.addItem(exp)
    if (!getState().isInCart(exp.id)) return { added: false, reason: `${exp.title} could not be added to the day already in the cart.` }
  }
  const after = getState()
  for (const i of after.items) {
    after.updateTravelers(i.id, guests)
    if (date) after.updateDate(i.id, date)
  }
  // A hotel on our lists by the words a traveler used ("Grand Hyatt"), spelled as the list spells it, so checkout
  // shows it as chosen (lib/area-pickups pickupPlaceName); anything it cannot place stays as typed.
  const pickup = pickupHotel ? pickupPlaceName(pickupHotel) : ''
  if (pickup) {
    after.setPickup(pickup)
    after.setDropoff(pickup)
    // A place no list knows ("a villa in Lyford Cay") opens checkout with its
    // area already chosen from the words in it, the area this tool's quote
    // used; the guest can change it there.
    const area = pickupNeedsArea(pickup) ? tourZoneOfText(pickup) ?? '' : ''
    after.setPickupArea?.(area)
    after.setPickupZone?.(zoneOfPickup(pickup, area))
  }
  const sharedWith = getState().items.filter((i) => i.id !== exp.id).map((i) => i.title)
  return { added: true, replaced: evicted.map((i) => i.title), sharedWith }
}

/* ── Input parsing ───────────────────────────────────────────────────────── */

type Input = Record<string, unknown>
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
const num = (v: unknown, fallback: number) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? n : fallback
}
/** Agent text is never echoed back whole; it can be arbitrarily long. */
const clip = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n)}...` : s)
/** "Pickup at ...": a phrase that opens a sentence. */
const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** "1 guest", "3 guests": a count with its noun. */
const guestsWord = (n: number) => `${n} ${n === 1 ? 'guest' : 'guests'}`
const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
/**
 * Party sizes a tour is booked online for, as the checkout server takes them (lib/checkout-pricing): a bigger group
 * is priced by email. lib/agent/booking-link reads it from here.
 */
// The most guests a tour books online, and what each one past the group adds: kept in lib/tour-facts (a page says
// them too, without bundling these tools) and said here as they were.
export { MAX_TOUR_GUESTS, extraTourGuestUsd }
/** A ride for more than the vehicle seats: said by the tool, never left to a schema check that only says "must be <= 7". */
export const BIG_PARTY_RIDE = `Parties of ${MAX_TRANSFER_PASSENGERS + 1} or more are quoted by email at ${CONTACT_EMAIL}.`
const BIG_PARTY_TOUR = `Tours are booked online for 1 to ${MAX_TOUR_GUESTS} guests. For a group of ${MAX_TOUR_GUESTS + 1} or more, email ${CONTACT_EMAIL} for a price.`
/** Text past `max` characters stops at its last full sentence, never mid-word: an assistant reads it out as it is. */
export function sentencesUpTo(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '))
  return end > 0 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' '))}...`
}
const norm = (v: unknown) => str(v).toLowerCase().replace(/[\s-]+/g, '_')
/**
 * Lower case with the accents taken off, "Café" as "cafe": people type a name
 * with them or without, and every comparison of a traveler's text goes
 * through here. The accent goes, never the letter under it.
 */
const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
const squash = (s: string) => fold(s).replace(/[^a-z0-9]/g, '')
const STOP_WORDS = new Set(['tour', 'tours', 'trip', 'trips', 'package', 'packages', 'day', 'the', 'and', 'with', 'for', 'from', 'near', 'bahamas', 'bahamian'])
/**
 * Words travelers type for what the tours' own text says another way: a driver by other names, the conch people go
 * to the Fish Fry for, and the birds spelled with an e.
 */
const SYNONYMS: Record<string, string[]> = { chauffeur: ['driver'], taxi: ['driver'], conch: ['fish', 'fry'], flamingoes: ['flamingos'] }
/** Content words of a query: accents and punctuation off, stop words out, synonyms in the tours' own words. */
const words = (s: string) =>
  fold(s).split(/\s+/).map((w) => w.replace(/[^a-z0-9']/g, '')).flatMap((w) => SYNONYMS[w] ?? [w]).filter((w) => w.length > 2 && !STOP_WORDS.has(w))

/** null when absent, 'invalid' when not one of the documented values. */
export function tripTypeOf(v: unknown): TransferTripType | null | 'invalid' {
  const s = norm(v)
  if (!s) return null
  if (s === 'round_trip' || s === 'roundtrip' || s === 'return') return 'round_trip'
  if (s === 'one_way' || s === 'oneway' || s === 'single') return 'one_way'
  return 'invalid'
}
type Direction = 'airport_to_hotel' | 'hotel_to_airport'
export function directionOf(v: unknown): Direction | null | 'invalid' {
  const s = norm(v)
  if (!s) return null
  if (s === 'airport_to_hotel' || s === 'hotel_to_airport') return s
  return 'invalid'
}
export const flightNo = (v: unknown) => str(v).toUpperCase().replace(/\s+/g, '').slice(0, 10)

export const LEG_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
/**
 * A leg time is "YYYY-MM-DDTHH:MM" on the local wall clock and nothing else.
 * Anything looser is a real hazard, not pedantry: a date-only value
 * parses as midnight and books a driver to the airport at 00:00, and a "Z"
 * or offset suffix shifts the stored pickup by hours.
 */
export function legTime(field: string, v: unknown): { value?: string; error?: string } {
  const s = str(v)
  if (!s) return {}
  if (!LEG_TIME.test(s)) {
    return { error: `${field} must be "YYYY-MM-DDTHH:MM" ${TIME_LABEL}, no seconds or timezone suffix, e.g. 2026-10-10T14:30` }
  }
  const ms = Date.parse(`${s}:00Z`)
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 16) !== s) return { error: `${field} is not a real date and time: ${s}` }
  return { value: s }
}
/**
 * Judge a local wall-clock time against the 12-hour rule as a fixed
 * instant. isPickupBookable parses what it is given and then reads it on
 * the local clock (lib/local-time); a bare "YYYY-MM-DDTHH:MM" would parse in the BROWSER'S
 * zone, so the same input would be bookable in Los Angeles and refused in
 * Berlin. With the Z the parse is the same everywhere.
 */
export const legBookable = (wallClock: string, now: Date) => isPickupBookable(`${wallClock}:00Z`, now)
/** Earliest bookable moment as the local wall clock. */
const earliestLocal = (now: Date) => wallIso(leadTimeCutoff(now).getTime()).slice(0, 16)
const shiftWallClock = (wallClock: string, minutes: number) => new Date(Date.parse(`${wallClock}:00Z`) + minutes * 60_000).toISOString().slice(0, 16)
/** The longest pickup lead on the card: the area farthest from the airport. */
const LONGEST_PICKUP_LEAD_MIN = Math.max(MIN_PICKUP_LEAD_MIN, ...(Object.keys(ZONES) as TransferZone[]).map((z) => zonePickupLeadMin(z)))
/**
 * The pickup rule for the flight home, in words: the shortest lead, the
 * longest, and why they are that long. Pointing to the tools that give one
 * place's own, so nobody works it out from a range. Read from the zones
 * (lib/airport-transfers zonePickupLeadMin), never typed.
 */
export const PICKUP_RULE = `the pickup for the flight home is ${leadWords(MIN_PICKUP_LEAD_MIN)} before the flight departs, or up to ${leadWords(LONGEST_PICKUP_LEAD_MIN)} from places farther from the airport: the drive plus ${leadWords(AIRPORT_TIME_MIN)} there, because flights to the United States clear US customs in ${HOME_CITY}; check_transfer_timing with a destination, or get_transfer_quote, gives that place's own pickup time`
/** The same rule for one place. */
export const pickupRuleFor = (d: { id: string; name: string }) =>
  `the pickup for the flight home from ${d.name} is ${leadWords(pickupLeadMinFor(d.id))} before the flight departs`
const PAYMENT_BUSY = 'A payment is being confirmed on this page. Wait for it to finish before changing the cart.'

/* ── Transfers ───────────────────────────────────────────────────────────── */

/** "Nassau airport (NAS)": the airports, read from lib/airports. */
const AIRPORTS_OR = ((xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} or ${xs[xs.length - 1]}`))(AIRPORT_CODES.map((c) => `${AIRPORTS[c].short} (${c})`))
/** "Paradise Island, Cable Beach, ..., South Ocean and Montagu": each ride area once, by its short name, read from the card. */
const RIDE_AREAS = ((xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`))(Array.from(new Set(Object.values(ZONES).map((z) => z.label.split(' & ')[0]))))
/** "$4 to $6", "$36": what one more guest adds, as the range it falls in (prices round up to the dollar, so the step does too). */
const dollarRange = (steps: number[]) => {
  const [lo, hi] = [Math.min(...steps), Math.max(...steps)]
  return lo === hi ? `$${lo}` : `$${lo} to $${hi}`
}
/** A range in words, without the card's dash: "25 to 45 min from NAS". */
const rangeWords = (text: string) => text.replace(/(\d½?)\s*[–—]\s*(\d)/g, '$1 to $2')

/**
 * The cays round New Providence and Paradise Island that no road reaches: near enough to look like a short ride
 * (lib/road-islands refuses them by their place on the map; these are their names).
 */
const NO_ROAD = /\b(?:blue lagoon|rose island|salt cay|balmoral island)\b/
/**
 * Whether text names a place our drivers cannot reach: another island (lib/tour-zone-of OUT_OF_AREA, the list the
 * checkout refuses by) or a cay with no road.
 */
export const offOurIslands = (text: string) => inTownOffTheCard(text) || NO_ROAD.test(fold(text))
const outOfAreaHint = `Our drivers work on New Providence and Paradise Island only. A place on another island, such as Exuma, Eleuthera or Grand Bahama, or on a cay with no road cannot be booked online; the traveler can ask by email at ${CONTACT_EMAIL}.`

/**
 * Places travelers ask for by name that no tour goes to, each with why, in the one sentence llms.txt, llms-full.txt,
 * get_booking_terms and list_tours all say. Lucaya National Park is on Grand Bahama: our local partner's own page names
 * it only as a place to go, with no tour or price, and it is not sold until our partner confirms a tour there and its
 * price (CLAUDE.md).
 */
export const NOT_SOLD_PLACES: ReadonlyArray<{ words: RegExp; line: string }> = [
  { words: /\blucaya\b/, line: 'Lucaya National Park, on Grand Bahama: no tour goes there, and our local partner has not confirmed one.' },
]
/** The sentence for a place a traveler's words name from NOT_SOLD_PLACES, or null. */
export const notSoldPlaceLine = (text: string): string | null => NOT_SOLD_PLACES.find((p) => p.words.test(fold(text)))?.line ?? null

/**
 * Every ride is sold between the airport and one place: a quote is one destination and its airport (lib/airport-transfers
 * buildQuote), and its legs are the arrival and the ride back for the flight home (lib/transfer-legs). A ride between
 * two places on the islands is not sold online, whatever they are.
 */
export const NO_AIRPORT_RIDE = `A ride that does not start or end at ${AIRPORTS[HOME_AIRPORT].short}, such as from the cruise port to a hotel: every ride runs between the airport and one hotel, villa or the cruise port.`
/**
 * The traveler named a place off the two islands, and no hotel found carries every word they typed: a hotel of the
 * same brand here is not the one they mean ("Sandals Emerald Bay, Exuma" is not Sandals in Nassau), so the answer is
 * the email, never a ride somewhere else.
 */
function offTheCard(q: string, found: TransferDestination[]): boolean {
  if (!offOurIslands(q)) return false
  const typed = fold(q).split(/[^a-z0-9]+/).filter((w) => w.length > 2)
  return !found.some((d) => {
    const hay = fold(`${d.name} ${d.parish} ${ZONES[d.zone].label}`)
    return typed.every((w) => hay.includes(w))
  })
}

type Candidate = { id: string; name: string; area: string; airport: AirportCode }
const candidate = (d: TransferDestination): Candidate => ({ id: d.id, name: d.name, area: ZONES[d.zone].label, airport: d.airport })
/** An area's "Other hotel or villa" row: its name is always that and the area, so it is left out. */
type Fallback = { id: string; area: string; airport: AirportCode }

/**
 * When nothing matches: the "Other hotel or villa" rows, each naming its
 * airport. Every area, from the airport given or from the only one there is;
 * with several and none given, the area nearest each, and the tip says to give
 * airport for the rest. An area the traveler named comes first: "Casa Luna,
 * Love Beach" is no hotel on the card, but it is at Love Beach, whose area's
 * row prices it.
 */
function areaFallbacks(airport?: AirportCode, named?: string | null): Fallback[] {
  const others = DESTINATIONS.filter((d) => d.id.endsWith('-other'))
  const first = named ? others.filter((d) => d.area === named && (!airport || d.airport === airport)) : []
  const from = airport ?? (MANY_AIRPORTS ? undefined : HOME_AIRPORT)
  const rest = from
    ? others.filter((d) => d.airport === from)
    : AIRPORT_CODES.flatMap((code) => {
        const nearest = others
          .filter((d) => d.airport === code)
          .reduce<TransferDestination | null>((best, d) => (!best || ZONES[d.zone].driveMaxMin < ZONES[best.zone].driveMaxMin ? d : best), null)
        return nearest ? [nearest] : []
      })
  return [...first, ...rest.filter((d) => !first.includes(d))].map((d) => ({ id: d.id, area: ZONES[d.zone].label, airport: d.airport }))
}
const noMatchTip = (airport?: AirportCode, named?: string | null) => {
  const ask = MANY_AIRPORTS && !airport
  return named
    ? `It names ${AREA_LABEL[named]}: use that area's "Other hotel or villa" id (first below), priced like the hotels there; the traveler gives the address at checkout.${ask ? ' Each id is from one airport; give airport for one.' : ''}`
    : `Try the area's name, or use the "Other hotel or villa" id for the area it is in; the fare is set by area.${ask ? ' Give airport for all its areas.' : ''} On another island it cannot be booked online; the traveler can ask at ${CONTACT_EMAIL}.`
}

/** Each ride area's name as guests read it ("Paradise Island", "Cable Beach & Baha Mar"), by its key. */
const AREA_LABEL: Record<string, string> = Object.fromEntries(Object.values(ZONES).map((z) => [z.area, z.label]))
/**
 * Districts, beaches and spellings travelers name that are in no area's label, by the area they are in. The hotel
 * search files the same words under the same areas (lib/airport-transfers AREA_WORDS), and webmcp-tools.spec holds
 * the two together.
 */
const ALSO_IN: Record<string, string[]> = {
  'paradise-island': ['atlantis', 'cabbage beach'],
  'cable-beach': ['sandyport', 'delaporte'],
  downtown: ['junkanoo beach'],
  'lyford-cay': ['old fort bay', 'gambier', 'orange hill'],
  'south-ocean': ['coral harbour', 'adelaide'],
  montagu: ['montague', 'winton', 'port new providence'],
}
/**
 * The words that name each ride area with a row for a place we do not list: its label's parts ("Cable Beach & Baha
 * Mar" is cable beach and baha mar, "Downtown Nassau" is downtown), then ALSO_IN. The cruise port has no such row: it
 * is one place, found by its own name. Folded, as a traveler's text is.
 */
const AREA_PHRASES: Array<[string, string[]]> = Object.entries(AREA_LABEL)
  .filter(([area]) => DESTINATIONS.some((d) => d.area === area && d.id.endsWith('-other')))
  .map(([area, label]) => [
    area,
    [...label.split(' & ').map((p) => fold(p).replace(/[^a-z0-9]+/g, ' ').replace(` ${HOME_CITY.toLowerCase()}`, '').trim()), ...(ALSO_IN[area] ?? [])],
  ])
/**
 * The one ride area a traveler's words name, or null: "Casa Luna, Love Beach" is Lyford Cay & Love Beach, and "a villa
 * on Paradise Island, Nassau" is Paradise Island (Nassau on its own names none of them). Two areas named is neither.
 */
export function areaNamedIn(text: string): string | null {
  const t = ` ${placeSpelling(fold(text).replace(/[^a-z0-9]+/g, ' '))} `
  const hits = AREA_PHRASES.filter(([, phrases]) => phrases.some((p) => t.includes(` ${p} `))).map(([area]) => area)
  return hits.length === 1 ? hits[0] : null
}
/**
 * The tour region a traveler's words put them in: a hotel, a pickup place or an area the checkout knows
 * (lib/tour-zone-of zoneFromPlaceText), else the region of the one ride area they name ("a house in Coral Harbour"),
 * so a place a ride is priced for is never "no area we know" to the tour tools.
 */
function tourZoneOfText(text: string): TourZone | null {
  const known = zoneFromPlaceText(text)
  if (known || !pickupNeedsArea(text) || offOurIslands(text)) return known
  const area = areaNamedIn(text)
  return area ? TOUR_ZONE_OF_AREA[area] ?? null : null
}
/** For the tests: the area words typed here, which the hotel search has to file the same way. */
export const AREA_WORDS_TYPED: Readonly<Record<string, readonly string[]>> = ALSO_IN

/**
 * The airport an agent named, by its code or the name people use ("Nassau", "Lynden Pindling International Airport"):
 * undefined when absent, 'invalid' for one our rides do not serve.
 */
function airportOf(v: unknown): AirportCode | undefined | 'invalid' {
  const s = fold(str(v))
  if (!s) return undefined
  return AIRPORT_CODES.find((c) => [c, AIRPORTS[c].city, AIRPORTS[c].short, AIRPORTS[c].name].some((n) => fold(n) === s)) ?? 'invalid'
}
const AIRPORT_ERROR = MANY_AIRPORTS ? `airport must be one of ${AIRPORT_CODES.join(', ')}` : `Our rides run to and from ${airportLabel(HOME_AIRPORT)} only.`
/** The airport field of the tools that take a destination: offered only while there is more than one to choose from. */
const AIRPORT_PROP = MANY_AIRPORTS
  ? { airport: { type: 'string', enum: [...AIRPORT_CODES], description: 'The airport the flight lands at (or leaves from). Needed with a hotel name sold from more than one airport' } }
  : {}
/** One hotel, or one area's "Other hotel or villa", whichever airport its row is from. */
const placeOf = (d: TransferDestination) => d.hotelId ?? `other:${d.area}`
/**
 * The same hotel sold from several airports, should the card ever have more than one: which airport is the traveler's
 * to say, so each airport's id and fare (for the party it covers) comes back and nothing is booked from a guess.
 */
function eachAirport(ds: TransferDestination[]) {
  return {
    error: `${ds[0].name} is on the rate card from ${ds.length} airports (${ds.map((d) => d.airport).join(', ')}). Call again with the id for the airport the traveler flies into, or give airport.`,
    matches: ds.map((d) => ({ ...candidate(d), oneWayUsd: getTransferPrice(d.id, 'one_way'), roundTripUsd: getTransferPrice(d.id, 'round_trip') })),
  }
}

/** "listed as closed until Q1 2027"; dropped once that date is behind us (reopensAhead). */
function closedUntil(dest: TransferDestination | undefined, now: Date): { closedUntil?: string } {
  const s = reopensAhead(dest?.reopens, now)
  if (!s) return {}
  return { closedUntil: `listed as closed until ${s}; confirm with the hotel before booking` }
}

/**
 * A destination by id, or the best name match, from the airport given when
 * there is one; ambiguity is returned, never guessed, and that includes one
 * hotel sold from several airports.
 */
export function resolveDestination(raw: unknown, airportRaw?: unknown):
  | { dest: TransferDestination }
  | { error: string; matches?: Candidate[]; fallbacks?: Fallback[] } {
  const q = str(raw)
  if (!q) return { error: 'destination is required: a hotel or villa name, or an id from find_transfer_destination.' }
  const airport = airportOf(airportRaw)
  if (airport === 'invalid') return { error: AIRPORT_ERROR }
  const byId = getDestination(q)
  if (byId) {
    if (!airport || byId.airport === airport) return { dest: byId }
    // The id names one airport and airport another: say so, never pick one.
    const twin = DESTINATIONS.find((d) => placeOf(d) === placeOf(byId) && d.airport === airport)
    return { error: `${byId.id} is the ride from ${byId.airport}, not ${airport}. ${twin ? `From ${airport} the id is ${twin.id}.` : `${byId.name} is not on the rate card from ${airport}.`}` }
  }
  // A name as the card writes it, accents or not: one ride, or one hotel from several airports.
  const named = DESTINATIONS.filter((d) => fold(d.name) === fold(q))
  if (named.length) {
    const here = airport ? named.filter((d) => d.airport === airport) : named
    if (here.length === 1) return { dest: here[0] }
    if (here.length > 1) return eachAirport(here)
    return { error: `${named[0].name} is not on the rate card from ${airport}; it is from ${named.map((d) => d.airport).join(', ')}.`, matches: named.map(candidate) }
  }
  const results = searchDestinations(q, 6, airport)
  if (offTheCard(q, results)) return { error: `No hotel matches "${clip(q)}". ${outOfAreaHint}${insteadOfARide(q)}` }
  if (results.length === 0) {
    const named = areaNamedIn(q)
    return { error: `No hotel matches "${clip(q)}". ${noMatchTip(airport, named)}`, fallbacks: areaFallbacks(airport, named) }
  }
  const qWords = fold(q).split(/\s+/).filter((w) => w.length > 2)
  const strong = results.filter((d) => qWords.every((w) => fold(d.name).includes(w)))
  if (strong.length === 1) return { dest: strong[0] }
  if (strong.length > 1 && strong.every((d) => placeOf(d) === placeOf(strong[0]))) return eachAirport(strong)
  if (results.length === 1) return { dest: results[0] }
  if (results.every((d) => placeOf(d) === placeOf(results[0]))) return eachAirport(results)
  return {
    error: `"${clip(q)}" matches ${results.length} places; call again with one of these ids or exact names.`,
    matches: results.map(candidate),
  }
}

/**
 * Both fares for this party, as checkout charges them, so an agent can compare without a second call. A round trip is
 * two rides at the one-way rate with no discount (lib/airport-transfers ROUND_TRIP_DISCOUNT), so nothing here says it
 * saves.
 */
export function bothFares(destinationId: string, passengers: number): { oneWayUsd: number; roundTripUsd: number } | null {
  const oneWayUsd = getTransferPrice(destinationId, 'one_way', passengers)
  const roundTripUsd = getTransferPrice(destinationId, 'round_trip', passengers)
  return oneWayUsd == null || roundTripUsd == null ? null : { oneWayUsd, roundTripUsd }
}

/** What a bigger party pays for this ride: "The fare covers 1 or 2 guests; each guest after that adds $4 to $5 one way, up to 7 in all." */
export function extraGuestNote(destinationId: string, tripType: TransferTripType): string {
  const at = (n: number) => getTransferPrice(destinationId, tripType, n) ?? 0
  const steps = Array.from({ length: MAX_TRANSFER_PASSENGERS - INCLUDED_PASSENGERS }, (_, i) => at(INCLUDED_PASSENGERS + i + 1) - at(INCLUDED_PASSENGERS + i))
  return `The fare covers ${INCLUDED_WORDS}; each guest after that adds ${dollarRange(steps)} ${tripType === 'round_trip' ? 'to the round trip' : 'one way'}, up to ${MAX_TRANSFER_PASSENGERS} in all.`
}

function describeQuote(q: TransferQuote, fromAirport: boolean, origin: string, now: Date) {
  const dest = getDestination(q.destinationId)
  return {
    destination: q.destinationName,
    area: q.zoneLabel,
    airport: `${AIRPORTS[q.airport].name} (${q.airport})`,
    driveTimeFromAirport: rangeWords(q.zoneDuration),
    tripType: q.tripType,
    direction: q.tripType === 'round_trip' ? 'airport_to_hotel_and_back' : fromAirport ? 'airport_to_hotel' : 'hotel_to_airport',
    passengers: q.passengers,
    priceUsd: q.priceUsd,
    priceCovers: `a private car or van for ${q.passengers <= INCLUDED_PASSENGERS ? INCLUDED_WORDS : `all ${q.passengers} guests`}, all-in, nothing added at checkout`,
    extraGuests: extraGuestNote(q.destinationId, q.tripType),
    ...bothFares(q.destinationId, q.passengers),
    includes: [
      'a private car or van and its driver, for this party alone',
      ...(q.tripType === 'round_trip' || fromAirport ? ["the driver waits at arrivals with the traveler's name", 'flight tracking, and a wait at no extra charge if the flight lands late'] : []),
      'any bridge toll',
      'driver name, vehicle and plate sent before pickup',
    ],
    bookingNotice: `pickups need ${MIN_LEAD_TIME_HOURS} hours' notice`,
    departurePickupGuide: `${pickupRuleFor({ id: q.destinationId, name: q.destinationName })}; give start_transfer_booking departure_flight_at and it works the pickup out`,
    cancellation: CANCELLATION_SUMMARY.short,
    ...closedUntil(dest, now),
    // The hotel's own page (its fares, the drive, the quote card). Not the booking link: that is the connector's bookingUrl.
    pageUrl: `${origin}/transfers/${q.destinationId}`,
  }
}

/** Which legs a ride has, from the STATED direction alone (mirrors lib/transfer-legs on the server). */
export function legsFor(tripType: TransferTripType, fromAirport: boolean) {
  return {
    hasArrivalLeg: tripType === 'round_trip' || fromAirport,
    hasDepartureLeg: tripType === 'round_trip' || !fromAirport,
  }
}

/* ── Tours ───────────────────────────────────────────────────────────────── */

/**
 * What a tour's price covers, and where it picks up when that is one region:
 * "up to 5 people, pickup in Nassau & Paradise Island" for a tour priced for
 * the group, "per person, pickup in ..." for one priced by the head. Only a
 * card sold from several regions is "priced by pickup area"; a tour sold from
 * one has one price, and nobody staying elsewhere can book it online.
 */
function priceUnitOf(p: TourPricing): string {
  const sold = zonesSold(p)
  if (sold.length === 1) return `${priceUnitLabel(p)}, pickup in ${TOUR_ZONE_LABEL[sold[0]]}`
  return isZonePriced(p) ? `${priceUnitLabel(p)}, priced by pickup area` : priceUnitLabel(p)
}

/** The same for a list row or a tour's facts: "each guest after 5 adds $36, up to 12 in all". */
function extraGuestsOf(exp: Experience): { extraGuests?: string } {
  const sold = zonesSold(exp.pricing)
  const usd = extraTourGuestUsd(exp.pricing, sold.length === 1 ? sold[0] : null)
  return usd ? { extraGuests: `each guest after ${exp.pricing.tierMax} adds ${usd}, up to ${MAX_TOUR_GUESTS} in all` } : {}
}

/**
 * Where a list row's tour picks up, read from its own pickup line (lib/tour-facts picksUpAtAirport, picksUpAtPort):
 * "hotel or villa, Nassau airport or the Nassau Cruise Port", or "hotel or villa only" for the ride to the dolphins.
 * Nothing for a tour with no pickup line, which says nothing to read it from.
 */
function pickupOf(exp: Experience): { pickup?: string } {
  if (!exp.fromHotel) return {}
  const also = [picksUpAtAirport(exp) ? AIRPORTS[HOME_AIRPORT].short : null, picksUpAtPort(exp) ? 'the Nassau Cruise Port' : null].filter((x): x is string => !!x)
  return { pickup: also.length ? `hotel or villa, ${also.join(' or ')}` : 'hotel or villa only' }
}

/** The smallest party a tour runs for: 1 when it names none. */
const minGuestsOf = (exp: Pick<Experience, 'minGuests'>) => Math.max(1, exp.minGuests ?? 1)
/**
 * "This tour runs for two or more guests.": what an assistant tells a smaller party, as the tour's page says it ("For
 * two or more guests."). Said, never enforced: whether a smaller party is refused, charged for two or booked as it is
 * stays the owner's decision (lib/experiences minGuests), and checkout takes it as it always has.
 */
export const minGuestsNote = (exp: Pick<Experience, 'minGuests'>) => `This tour runs for ${NUMBER_WORDS[minGuestsOf(exp)] ?? minGuestsOf(exp)} or more guests.`

/**
 * A row of list_tours: enough to choose from and to cite, without a second call. A tour sold from one region carries
 * that region in priceUnit instead of an area: where it goes is in its title, and get_tour has the rest. Only a
 * package says its kind. Each row says what the tour is (summary), what its one price covers and what each guest past
 * that adds, where it picks up, that it is private, the smallest party it runs for, its ages (null when it names none)
 * and its page.
 */
export function tourRow(exp: Experience, origin: string) {
  const oneRegion = zonesSold(exp.pricing).length === 1
  return {
    slug: getSlug(exp),
    title: exp.title,
    ...(exp.kind === 'package' ? { kind: 'package' as const } : {}),
    ...(oneRegion ? {} : { area: placeLabel(exp) }),
    summary: exp.description,
    category: exp.category,
    duration: exp.duration,
    fromPriceUsd: exp.price,
    priceUnit: priceUnitOf(exp.pricing),
    ...extraGuestsOf(exp),
    ...pickupOf(exp),
    minGuests: minGuestsOf(exp),
    ages: exp.ages ?? null,
    private: true,
    url: `${origin}/experience/${getSlug(exp)}`,
  }
}

/** One tour in full, for get_tour and start_tour_booking. */
function tourSummary(exp: Experience, origin: string) {
  return {
    slug: getSlug(exp),
    title: exp.title,
    kind: exp.kind === 'package' ? 'package' : 'single',
    area: placeLabel(exp),
    category: exp.category,
    duration: exp.duration,
    fromPriceUsd: exp.price,
    priceUnit: priceUnitOf(exp.pricing),
    ...extraGuestsOf(exp),
    minGuests: minGuestsOf(exp),
    private: true,
    url: `${origin}/experience/${getSlug(exp)}`,
  }
}

/**
 * The one number the traveler pays for this party, and what it covers. A
 * tour priced by where the traveler is staying is quoted for their area when
 * the pickup names one; otherwise every area's price is listed and priceUsd is
 * only the lowest, said so in so many words.
 */
/** The agent's sentence when a tour priced by area is not booked online from the traveler's area. */
function notSoldForAgent(exp: Experience, zone: TourZone): string {
  return `${exp.title} is not booked online for a pickup in ${TOUR_ZONE_LABEL[zone]}; online it is booked only for pickups ${soldFromPhrase(exp.pricing)}. The traveler can write to ${CONTACT_EMAIL} for a price, or offer another tour from list_tours.`
}
/** The agent's sentence when the pickup is in no tour region at all (another island, a cay with no road). */
function notBookedThereForAgent(exp: Experience): string {
  return `${exp.title} is not booked online for a pickup there; online it is booked only for pickups ${soldFromPhrase(exp.pricing)}. The traveler can write to ${CONTACT_EMAIL} for a price.`
}

function priceForParty(exp: Experience, guests: number, zone: TourZone | null = null, pickup = '') {
  const p = exp.pricing
  const pickupGiven = !!pickup.trim()
  const party = guestsWord(guests)
  // A pickup on another island is in no tour region; a name we cannot place
  // (a villa) may well be in one, and checkout asks the traveler which area it is in.
  const pickupOffCard = pickupGiven && offOurIslands(pickup)
  // What one price covers: the group it is for, and what each guest past that adds.
  const group = (z: TourZone | null) =>
    p.mode !== 'group' ? ''
      : guests > p.tierMax ? `: the price covers a group of up to ${p.tierMax}, and each guest after that adds ${extraTourGuestUsd(p, z)}`
        : `, one price for a group of up to ${p.tierMax}`
  if (isZonePriced(p)) {
    const only = zonesSold(p)
    // The traveler's area is known and the tour is not booked from it: no
    // price to quote them (a tour from outside its pickup region).
    if (zone && !zoneSells(p, zone)) {
      return { guests, pickupArea: TOUR_ZONE_LABEL[zone], bookableOnline: false, covers: notSoldForAgent(exp, zone) }
    }
    if (zone && zoneSells(p, zone)) {
      return { guests, pickupArea: TOUR_ZONE_LABEL[zone], priceUsd: tourPrice(p, guests, zone), covers: only.length === 1
        ? `total for ${party} picked up in ${TOUR_ZONE_LABEL[zone]}${group(zone)}`
        : `total for ${party} picked up in ${TOUR_ZONE_LABEL[zone]}; this tour is priced ${isPerPersonByArea(p) ? 'per person, ' : ''}by pickup area` }
    }
    // A pickup off the two islands is in no tour region: checkout refuses every tour priced by area for it, so there
    // is no price to quote, only where the tour IS booked from.
    if (!zone && pickupOffCard) {
      return { guests, bookableOnline: false, covers: notBookedThereForAgent(exp) }
    }
    // Sold from one region only (every tour on this site): that region's price is THE price, not a "from".
    if (!zone && only.length === 1) {
      const where = pickupGiven
        ? 'the pickup names no area we know, so checkout asks the traveler which area it is in; outside this region it is not booked online'
        : 'staying elsewhere it is not booked online (give pickup_hotel to check)'
      return { guests, pickupArea: TOUR_ZONE_LABEL[only[0]], priceUsd: tourPrice(p, guests, only[0]), covers: `total for ${party} picked up in ${TOUR_ZONE_LABEL[only[0]]}, the only region it picks up in${group(only[0])}; ${where}` }
    }
    return {
      guests,
      priceUsd: tourPrice(p, guests),
      priceIsFrom: true,
      covers: `priced by where the traveler is staying; priceUsd is the lowest area's price. Quote the price for their area from pricesByArea${zone ? '' : ', or give pickup_hotel'}`,
      pricesByArea: zonePrices(p, guests).map((x) => ({ area: TOUR_ZONE_LABEL[x.zone], priceUsd: x.price })),
    }
  }
  const total = tourPrice(p, guests)
  const per = perTravelerPrice(p, guests)
  const covers =
    p.mode === 'group'
      ? guests > p.tierMax
        ? `total for ${party}: the flat rate covers up to ${p.tierMax}, extra guests at a per-person rate`
        : `total for ${party}, a flat rate that covers up to ${p.tierMax}`
      : `total for ${party}`
  return { guests, priceUsd: total, covers, ...(per !== null ? { perGuestUsd: per } : {}) }
}

/** The tours an agent may offer: the catalogue less any paused one (lib/tour-pause). */
const onSale = experiences.filter((e) => !isTourPaused(e.id))

/* ── Where a tour starts ─────────────────────────────────────────────────── */



/** What an assistant does instead, after notPickedUpThere, which has just named the place. */
const PICKUP_INSTEAD = "Give pickup_hotel as the traveler's hotel or villa, or offer a tour that picks up there (list_tours with that area)."

/**
 * Each tour on sale that starts at a hotel or villa only (lib/tour-facts hotelOnlyTours), as the sentence that follows
 * one saying where the others pick up, with its own catalogue line as the reason: "The Ride to the Dolphins and Back is
 * the exception: Dolphin Encounters asks cruise guests to book through their ship, so this ride starts at a hotel or
 * villa." None while every tour picks up at the port, or while none does: then the pickup words already say it all.
 */
export function hotelOnlySentences(tours: Experience[] = onSale): string[] {
  const only = hotelOnlyTours(tours)
  if (!only.length || only.length === tours.length) return []
  const which = only.length === 1 ? 'the exception' : 'an exception'
  return only.map((e) => `The ${e.title} is ${which}: ${cruiseReason(e) || 'it starts at a hotel or villa only.'}`)
}

/**
 * Where the tours on sale pick up, for a sentence about them all (lib/tour-facts toursPickupPhrase): "pickup at your
 * hotel or villa, and for three of them at Nassau airport or the Nassau Cruise Port too". True whatever is on sale.
 */
export const toursPickupWords = (tours: Experience[] = onSale) => toursPickupPhrase(tours, AIRPORTS[HOME_AIRPORT].short)

/**
 * What each guest past a tour's group adds, said once for all the tours on sale: "$35 to $36" while every one of them
 * steps by that (lib/tour-facts extraTourGuestUsd, worked from the prices checkout charges); null when they differ, or
 * one is priced by the head, and then each tour's own line says it.
 */
export function toursExtraGuestUsd(tours: Experience[] = onSale): string | null {
  const each = tours.map((e) => {
    const sold = zonesSold(e.pricing)
    return extraTourGuestUsd(e.pricing, sold.length === 1 ? sold[0] : null)
  })
  return each.length && each.every((x) => x !== null && x === each[0]) ? each[0] : null
}

/** The tours on sale whose own words carry every word of a place ("Blue Lagoon Island" is in the ride to the dolphins'). */
function toursNaming(text: string): Experience[] {
  const ws = words(text)
  return ws.length ? onSale.filter((e) => ws.every((w) => tourText(e).includes(w))) : []
}

/**
 * For a place no ride reaches that a tour on sale names (a cay with no road: Dolphin Encounters' boat goes to Blue Lagoon
 * Island, and the ride to the dolphins takes guests to that boat and back), that tour in its own words; else nothing.
 */
function insteadOfARide(text: string): string {
  return toursNaming(text).map((e) => ` On sale instead: the ${e.title} (get_tour "${getSlug(e)}"). ${e.description}`).join('')
}

/** The tours by name for list_tours' description: all of them while that stays short, else the first three and a count. */
const TOUR_NAMES = ((titles: string[]) => {
  const all = titles.join(', ')
  return all.length <= 130 ? all : `${titles.slice(0, 3).join(', ')} and ${titles.length - 3} more`
})(onSale.map((e) => e.title))

/** What a tour's words are searched in: its title, description, tags and category, folded. */
const tourText = (e: Experience) => fold(`${e.title} ${e.description} ${e.tags.join(' ')} ${e.category}`)

/** A tour an assistant can offer instead: enough to name it, price it and link it. */
interface TourLink { slug: string; title: string; url: string; fromPriceUsd: number; priceUnit: string }
const tourLink = (e: Experience, origin: string): TourLink => ({ slug: getSlug(e), title: e.title, url: `${origin}/experience/${getSlug(e)}`, fromPriceUsd: e.price, priceUnit: priceUnitOf(e.pricing) })

/**
 * Why paused tours are off sale and what is on sale instead (lib/tour-pause PAUSE_NOTICE), in words an assistant can
 * pass on, and the alternatives to offer. None is paused today.
 */
function pausedNotice(tours: Experience[], origin: string): { notice: string; alternatives: TourLink[] } {
  const titles = tours.map((e) => e.title)
  const lead = titles.length === 1 ? pausedLine(titles[0]) : `${titles.slice(0, -1).join(', ')} and ${titles[titles.length - 1]} are not taking bookings right now.`
  const notices = tours.map((e) => pauseNotice(e.id)).filter((n): n is NonNullable<typeof n> => !!n)
  const reasons = Array.from(new Set(notices.map((n) => n.reason)))
  const alternatives = Array.from(new Set(notices.map((n) => n.instead)))
    .map((id) => onSale.find((e) => e.id === id))
    .filter((e): e is Experience => !!e)
    .map((e) => tourLink(e, origin))
  return { notice: [lead, ...reasons].join(' '), alternatives }
}

/** A paused tour asked for by name: an error (nothing to book) that says why, and what to offer instead. */
function pausedAnswer(tours: Experience[], origin: string): { error: string; alternatives?: TourLink[] } {
  const { notice, alternatives } = pausedNotice(tours, origin)
  if (!alternatives.length) return { error: `${notice} Offer the traveler another tour from list_tours.` }
  return { error: `${notice} Offer the traveler ${alternatives.map((a) => a.title).join(' or ')} instead (alternatives), or another tour from list_tours.`, alternatives }
}

type TourAnswer = { exp: Experience } | { error: string; matches?: { slug: string; title: string }[]; alternatives?: TourLink[] }

function resolveTour(raw: unknown, origin: string): TourAnswer {
  const q = str(raw)
  if (!q) return { error: 'tour is required: a tour title or slug from list_tours.' }
  // Named exactly, a paused tour is said to be paused, with why and what to book instead; a search never finds one.
  const named = (e: Experience): TourAnswer => (isTourPaused(e.id) ? pausedAnswer([e], origin) : { exp: e })
  const bySlug = getExperienceBySlug(q.toLowerCase())
  if (bySlug) return named(bySlug)
  const exact = experiences.find((e) => fold(e.title) === fold(q))
  if (exact) return named(exact)
  const ws = words(q)
  if (ws.length === 0) return { error: `"${clip(q)}" is too general. Use list_tours to see the ${onSale.length} on offer.` }
  // An accent or an apostrophe left out still finds the title: match it folded, spaced and squashed.
  const has = (e: Experience, w: string) => fold(e.title).includes(w) || squash(e.title).includes(squash(w))
  const hits = onSale.filter((e) => ws.every((w) => has(e, w)))
  if (hits.length === 1) return { exp: hits[0] }
  // A word can be in several titles; the tour whose title STARTS with the query wins.
  const phrase = ws.join(' ')
  const starts = hits.filter((e) => fold(e.title).startsWith(phrase) || squash(e.title).startsWith(squash(phrase)))
  if (starts.length === 1) return { exp: starts[0] }
  // Every word in a paused tour and in no tour on sale: why it is paused, not "no tour matches".
  if (!hits.length) {
    const paused = experiences.filter((e) => isTourPaused(e.id) && ws.every((w) => tourText(e).includes(w)))
    if (paused.length) return pausedAnswer(paused, origin)
  }
  const loose = hits.length ? hits : onSale.filter((e) => ws.some((w) => has(e, w)))
  if (loose.length === 0) {
    // A place asked for by name that no tour goes to (Lucaya National Park) says so, not just "no tour matches".
    const notSold = notSoldPlaceLine(q)
    return { error: `${notSold ? `${notSold} ` : ''}No tour matches "${clip(q)}". Use list_tours to see the ${onSale.length} on offer.` }
  }
  if (loose.length === 1) return { exp: loose[0] }
  return { error: `"${clip(q)}" matches ${loose.length} tours; call again with one slug.`, matches: loose.slice(0, 8).map((e) => ({ slug: getSlug(e), title: e.title })) }
}

/* ── The tools ───────────────────────────────────────────────────────────── */

const LIST_MAX = 12

export function buildWebMcpTools(actions: WebMcpActions): WebMcpTool[] {
  const now = actions.now ?? (() => new Date())
  const origin = actions.origin.replace(/\/$/, '')
  const busy = () => actions.paymentInFlight?.() === true

  /** A rate-card row as find_transfer_destination returns it: the id to quote with, its fares for the party they cover and its page. */
  const destinationRow = (d: TransferDestination, t: Date) => ({
    id: d.id,
    name: d.name,
    area: ZONES[d.zone].label,
    airport: d.airport,
    driveTimeFromAirport: rangeWords(ZONES[d.zone].duration),
    oneWayUsd: getTransferPrice(d.id, 'one_way'),
    roundTripUsd: getTransferPrice(d.id, 'round_trip'),
    url: `${origin}/transfers/${d.id}`,
    ...closedUntil(d, t),
  })

  const find_transfer_destination: WebMcpTool = {
    name: 'find_transfer_destination',
    description: `Find a hotel, resort, villa area or the cruise port on New Providence and Paradise Island (${RIDE_AREAS}) with a private ride to or from ${AIRPORTS_OR}. Returns up to 8 matches, each with its id for get_transfer_quote, its fares for ${INCLUDED_WORDS} and its page; when nothing matches, the "Other hotel or villa" ids, the area named first. Other islands are not booked online.`,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Hotel, villa, resort or area name, e.g. "Grand Hyatt Baha Mar" or "Cable Beach"' },
        ...AIRPORT_PROP,
      },
      required: ['query'],
    },
    annotations: { readOnlyHint: true },
    execute: async (input: Input) => {
      const q = str(input.query)
      if (!q) return { error: 'query is required' }
      const airport = airportOf(input.airport)
      if (airport === 'invalid') return { error: AIRPORT_ERROR }
      const results = searchDestinations(q, 8, airport)
      if (offTheCard(q, results)) {
        // No road reaches Blue Lagoon Island, but the ride to the dolphins takes guests to the boat that goes there:
        // a tour on sale that names the place is offered with its link, in its own words.
        const instead = toursNaming(q)
        return { matches: [], hint: `${outOfAreaHint}${insteadOfARide(q)}`, ...(instead.length ? { tours: instead.map((e) => tourLink(e, origin)) } : {}) }
      }
      const t = now()
      if (results.length === 0) {
        // No hotel by that name, but the words name an area ("Casa Luna, Love Beach"): its "Other hotel or villa" row
        // is the ride, priced like the hotels there.
        const named = areaNamedIn(q)
        if (named) {
          const rows = DESTINATIONS.filter((d) => d.id.endsWith('-other') && d.area === named && (!airport || d.airport === airport))
          return { matches: rows.map((d) => destinationRow(d, t)), hint: `No hotel named "${clip(q)}" is on our list. ${noMatchTip(airport, named).replace(' (first below)', '')}` }
        }
        return { matches: [], hint: `No match. ${noMatchTip(airport)}`, fallbacks: areaFallbacks(airport) }
      }
      return { matches: results.map((d) => destinationRow(d, t)) }
    },
  }

  const get_transfer_quote: WebMcpTool = {
    name: 'get_transfer_quote',
    description: `Exact all-in price in USD for a private airport ride between ${AIRPORTS_OR} and a hotel, villa or the cruise port, for the party given. The fare covers ${INCLUDED_WORDS}; the answer says what each extra guest adds, up to ${MAX_TRANSFER_PASSENGERS} in all (${MAX_TRANSFER_PASSENGERS + 1} or more are quoted by email at ${CONTACT_EMAIL}). Round trip or one way, either direction. Also says how long before the flight home the pickup should be. Use before start_transfer_booking. Read-only.`,
    inputSchema: {
      type: 'object',
      properties: {
        destination: { type: 'string', description: 'Hotel or villa name, or an id from find_transfer_destination' },
        ...AIRPORT_PROP,
        trip_type: { type: 'string', enum: ['round_trip', 'one_way'], description: 'Default round_trip (airport to hotel and back)' },
        // No maximum: a schema check answers 8 with only "must be <= 7"; the tool says where a big party goes.
        passengers: { type: 'integer', minimum: 1, description: `Number of passengers, 1 to ${MAX_TRANSFER_PASSENGERS} online (${MAX_TRANSFER_PASSENGERS + 1} or more are quoted by email); leave out children under three, who ride free. Default 2` },
        direction: { type: 'string', enum: ['airport_to_hotel', 'hotel_to_airport'], description: 'One-way only. Default airport_to_hotel' },
      },
      required: ['destination'],
    },
    annotations: { readOnlyHint: true },
    execute: async (input: Input) => {
      const r = resolveDestination(input.destination, input.airport)
      if ('error' in r) return r
      const tripType = tripTypeOf(input.trip_type) ?? 'round_trip'
      if (tripType === 'invalid') return { error: 'trip_type must be round_trip or one_way' }
      const passengers = Math.round(num(input.passengers, 2))
      if (passengers > MAX_TRANSFER_PASSENGERS) return { error: BIG_PARTY_RIDE }
      if (passengers < 1) return { error: `passengers must be between 1 and ${MAX_TRANSFER_PASSENGERS}` }
      const dir = directionOf(input.direction)
      if (dir === 'invalid') return { error: 'direction must be airport_to_hotel or hotel_to_airport' }
      const quote = buildQuote(r.dest.id, tripType, passengers)
      if (!quote) return { error: `This destination is quoted individually. Email ${CONTACT_EMAIL} with the dates.` }
      return describeQuote(quote, tripType === 'round_trip' || dir !== 'hotel_to_airport', origin, now())
    },
  }

  const check_transfer_timing: WebMcpTool = {
    name: 'check_transfer_timing',
    description: `Check whether a pickup can be booked online. Bookings need ${MIN_LEAD_TIME_HOURS} hours' notice in ${TIME_LABEL}. Give arrival_at (flight lands) and, for the flight home, departure_at (pickup) or departure_flight_at (flight departs; the pickup is worked out from it, for the place in destination), each as "YYYY-MM-DDTHH:MM" ${TIME_LABEL} with no timezone suffix. Returns whether each leg is bookable and the earliest bookable time. Read-only.`,
    inputSchema: {
      type: 'object',
      properties: {
        arrival_at: { type: 'string', description: `Flight arrival, "YYYY-MM-DDTHH:MM" ${TIME_LABEL}` },
        departure_at: { type: 'string', description: `Pickup for the flight home, "YYYY-MM-DDTHH:MM" ${TIME_LABEL}` },
        departure_flight_at: { type: 'string', description: `Flight home departs, "YYYY-MM-DDTHH:MM" ${TIME_LABEL}; the pickup is ${leadWords(MIN_PICKUP_LEAD_MIN)} earlier, or more from places farther from the airport (give destination)` },
        destination: { type: 'string', description: 'Hotel or villa name, or id from find_transfer_destination: sets how early the pickup for departure_flight_at is' },
        ...AIRPORT_PROP,
      },
    },
    annotations: { readOnlyHint: true },
    execute: async (input: Input) => {
      const a = legTime('arrival_at', input.arrival_at)
      if (a.error) return { error: a.error }
      const d = legTime('departure_at', input.departure_at)
      if (d.error) return { error: d.error }
      const f = legTime('departure_flight_at', input.departure_flight_at)
      if (f.error) return { error: f.error }
      // The hotel sets how early the pickup is (pickupLeadMinFor), from its
      // airport. Without one, the general rule.
      let dest: TransferDestination | null = null
      if (f.value && input.destination !== undefined && input.destination !== null && input.destination !== '') {
        const r = resolveDestination(input.destination, input.airport)
        if ('error' in r) return r
        dest = r.dest
      }
      const lead = dest ? pickupLeadMinFor(dest.id) : MIN_PICKUP_LEAD_MIN
      const recommended = f.value ? shiftWallClock(f.value, -lead) : undefined
      const departureAt = d.value ?? recommended
      if (!a.value && !departureAt) return { error: 'give arrival_at, departure_at or departure_flight_at' }
      const t = now()
      const legs: Record<string, unknown> = {}
      if (a.value) legs.arrival = { at: a.value, bookable: legBookable(a.value, t) }
      if (departureAt) {
        legs.departure = {
          at: departureAt,
          bookable: legBookable(departureAt, t),
          ...(recommended ? { recommendedHotelPickup: recommended, rule: dest ? pickupRuleFor(dest) : PICKUP_RULE } : {}),
          ...(recommended && d.value && d.value > recommended ? { warning: `departure_at leaves less than ${leadWords(lead)} before the flight; ${recommended} is safer` } : {}),
        }
      }
      const ok = [a.value, departureAt].filter((v): v is string => !!v).every((v) => legBookable(v, t))
      return {
        bookable: ok,
        ...legs,
        earliestBookableLocalTime: earliestLocal(t),
        ...(ok ? {} : { alternative: `For a pickup sooner than that, the traveler can email ${CONTACT_EMAIL}; it cannot be booked online.` }),
      }
    },
  }

  const start_transfer_booking: WebMcpTool = {
    name: 'start_transfer_booking',
    description: `Put an airport transfer in the cart and open the checkout page with the ride and flight details filled in. Does NOT pay: the traveler reviews and pays ${PAYMENT_METHODS}. A one-way needs direction: airport_to_hotel takes arrival_at and arrival_flight; hotel_to_airport takes departure_at (or departure_flight_at) and departure_flight. Confirm hotel, trip type, passengers and price with the traveler first (get_transfer_quote).`,
    inputSchema: {
      type: 'object',
      properties: {
        destination: { type: 'string', description: 'Hotel or villa name, or id from find_transfer_destination' },
        ...AIRPORT_PROP,
        trip_type: { type: 'string', enum: ['round_trip', 'one_way'] },
        passengers: { type: 'integer', minimum: 1, description: `1 to ${MAX_TRANSFER_PASSENGERS}, children under three left out; ${MAX_TRANSFER_PASSENGERS + 1} or more are quoted by email` },
        direction: { type: 'string', enum: ['airport_to_hotel', 'hotel_to_airport'], description: 'Required for a one-way' },
        arrival_at: { type: 'string', description: `Flight arrival, "YYYY-MM-DDTHH:MM" ${TIME_LABEL}` },
        arrival_flight: { type: 'string', description: 'Arrival flight number, e.g. AA1234' },
        departure_at: { type: 'string', description: `Pickup for the flight home, "YYYY-MM-DDTHH:MM" ${TIME_LABEL}. If you only know the flight time, pass departure_flight_at instead` },
        departure_flight_at: { type: 'string', description: `Flight home departs, "YYYY-MM-DDTHH:MM" ${TIME_LABEL}; the pickup is set from it for this place, ${leadWords(MIN_PICKUP_LEAD_MIN)} earlier or more from places farther from the airport` },
        departure_flight: { type: 'string', description: 'Departure flight number' },
      },
      required: ['destination', 'trip_type', 'passengers'],
    },
    annotations: { consequentialHint: true },
    execute: async (input: Input) => {
      if (busy()) return { error: PAYMENT_BUSY }
      const r = resolveDestination(input.destination, input.airport)
      if ('error' in r) return r
      const tripType = tripTypeOf(input.trip_type)
      if (tripType === null) return { error: 'trip_type is required: round_trip or one_way' }
      if (tripType === 'invalid') return { error: 'trip_type must be round_trip or one_way' }
      const passengers = Math.round(num(input.passengers, 0))
      if (passengers > MAX_TRANSFER_PASSENGERS) return { error: BIG_PARTY_RIDE }
      if (passengers < 1) return { error: `passengers must be between 1 and ${MAX_TRANSFER_PASSENGERS}` }
      const dir = directionOf(input.direction)
      if (dir === 'invalid') return { error: 'direction must be airport_to_hotel or hotel_to_airport' }
      if (tripType === 'one_way' && dir === null) return { error: 'direction is required for a one-way: airport_to_hotel (an arrival) or hotel_to_airport (a departure)' }
      const fromAirport = tripType === 'round_trip' || dir === 'airport_to_hotel'

      const a = legTime('arrival_at', input.arrival_at)
      if (a.error) return { error: a.error }
      const d = legTime('departure_at', input.departure_at)
      if (d.error) return { error: d.error }
      const f = legTime('departure_flight_at', input.departure_flight_at)
      if (f.error) return { error: f.error }
      const arrivalFlight = flightNo(input.arrival_flight)
      const departureFlight = flightNo(input.departure_flight)
      const lead = pickupLeadMinFor(r.dest.id)
      const recommended = f.value ? shiftWallClock(f.value, -lead) : undefined
      const departureAt = d.value ?? recommended

      // Only the legs the stated direction allows. A stray leg is refused,
      // not dropped: the server refuses such a cart and the form cannot show it.
      const legs = legsFor(tripType, fromAirport)
      if (!legs.hasArrivalLeg && (a.value || arrivalFlight)) {
        return { error: 'A hotel_to_airport one-way has no arrival leg. Give departure_at (pickup time) or departure_flight_at, and departure_flight; or set direction to airport_to_hotel, or trip_type to round_trip.' }
      }
      if (!legs.hasDepartureLeg && (departureAt || departureFlight)) {
        return { error: 'An airport_to_hotel one-way has no departure leg. Give arrival_at and arrival_flight; or set direction to hotel_to_airport, or trip_type to round_trip.' }
      }
      if (tripType === 'round_trip' && a.value && departureAt && departureAt <= a.value) {
        return { error: 'departure_at (the pickup for the flight home) must be after arrival_at' }
      }
      const t = now()
      const scheduled = [a.value, departureAt].filter((v): v is string => !!v)
      if (scheduled.some((v) => !legBookable(v, t))) {
        return { error: `That pickup is inside the ${MIN_LEAD_TIME_HOURS}-hour booking window and cannot be booked online. The earliest bookable time is ${earliestLocal(t)} ${TIME_LABEL}; sooner than that, the traveler can email ${CONTACT_EMAIL}.` }
      }
      const quote = buildQuote(r.dest.id, tripType, passengers)
      if (!quote) return { error: `This destination is quoted individually. Email ${CONTACT_EMAIL}.` }

      const id = actions.addTransferQuote(quote, { fromAirport })
      const patch: Parameters<WebMcpActions['updateTransferItem']>[1] = {}
      if (a.value) patch.arrivalAt = a.value
      if (arrivalFlight) patch.arrivalFlight = arrivalFlight
      if (departureAt) patch.departureAt = departureAt
      if (departureFlight) patch.departureFlight = departureFlight
      // The flight time the agent gave, kept with the ride for the booking's
      // record only (lib/ride-times): when it fits the pickup, else left out.
      // Never refused, and it changes no price or pickup.
      if (f.value && legs.hasDepartureLeg && departureAt && flightFitsPickup(departureAt, f.value)) patch.departureFlightAt = f.value
      if (Object.keys(patch).length) actions.updateTransferItem(id, patch)
      actions.onBookingStarted?.('start_transfer_booking')
      actions.navigate('/transfers/checkout')
      return {
        status: 'checkout_opened',
        url: `${origin}/transfers/checkout`,
        ride: describeQuote(quote, fromAirport, origin, t),
        prefilled: Object.keys(patch),
        ...(recommended && !d.value ? { departurePickupSet: `${departureAt}, ${leadWords(lead)} before the ${f.value} flight` } : {}),
        ...(recommended && d.value && d.value > recommended ? { warning: `departure_at leaves less than ${leadWords(lead)} before the flight; ${recommended} is safer` } : {}),
        nextStep: 'The traveler checks the ride, adds name, email, phone and any missing flight details, then pays on this page. Nothing is charged until they complete payment.',
      }
    },
  }

  const list_tours: WebMcpTool = {
    name: 'list_tours',
    // Where they pick up from the tours' own lines (lib/tour-facts), never one sentence for all: the ride to the
    // dolphins starts at a hotel or villa only. "your" is the traveler's on a page; here it is "a".
    description: `List the ${onSale.length} private tours ${BRAND} sells: ${TOUR_NAMES}. ${capFirst(toursPickupWords().replace(/\byour hotel\b/, 'a hotel'))}: each row says its pickup. One price for the group: priceUnit says how many it covers, extraGuests what each guest after that adds; get_tour with guests gives the exact total. Optional keyword or area filter. Read-only.`,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Keyword, e.g. "flamingos", "beaches", "staircase"' },
        area: { type: 'string', description: 'Where the traveler is staying, e.g. "Paradise Island", "Cable Beach" or "cruise port": lists the tours that pick up there' },
      },
    },
    annotations: { readOnlyHint: true },
    execute: async (input: Input) => {
      const query = str(input.query)
      const ws = words(query)
      // A hotel by the words the traveler used ("Grand Hyatt") is placed like its full name (lib/area-pickups).
      const areaText = pickupPlaceName(str(input.area).slice(0, 120))
      // A traveler can book only the tours sold where they stay, so an area
      // that names a pickup region (a town, an area or a hotel) lists those;
      // text naming no region matches where tours go, and another island none.
      const zone = areaText ? tourZoneOfText(areaText) : null
      const place = fold(areaText)
      const inArea = (e: Experience) => !areaText || (zone ? zoneSells(e.pricing, zone) : fold(`${e.destination} ${e.parish}`).includes(place))
      // Every content word first; any word only when that finds nothing.
      let hits = onSale.filter((e) => inArea(e) && ws.every((w) => tourText(e).includes(w)))
      if (hits.length === 0 && ws.length) hits = onSale.filter((e) => inArea(e) && ws.some((w) => tourText(e).includes(w)))
      // At the airport or the cruise port, only the tours whose own pickup line names it: the ride to the dolphins
      // starts at a hotel or villa only, and a cruise guest offered it could not book it. Those left out say why.
      const spot = areaText ? airportOrPort(areaText) : null
      const leftOut = spot ? hits.filter((e) => !picksUpAtSpot(e, spot)) : []
      if (spot) hits = hits.filter((e) => picksUpAtSpot(e, spot))
      // Asked for a tour that is paused: say why, and what to offer.
      const paused = ws.length ? experiences.filter((e) => isTourPaused(e.id) && ws.every((w) => tourText(e).includes(w))) : []
      // Asked for a place no tour goes to: Lucaya National Park (NOT_SOLD_PLACES), or another island.
      const notSold = !hits.length && !leftOut.length && !paused.length && ws.length ? notSoldPlaceLine(query) ?? (offOurIslands(query) ? `No tour goes to "${clip(query)}".` : null) : null
      return {
        count: hits.length,
        ...(zone ? { pickupArea: TOUR_ZONE_LABEL[zone] } : {}),
        tours: hits.slice(0, LIST_MAX).map((e) => tourRow(e, origin)),
        ...(hits.length > LIST_MAX ? { more: true, hint: `${hits.length - LIST_MAX} more; filter by query or area` } : {}),
        // Staying on another island: no tour picks up there, and the traveler is told who to ask.
        ...(areaText && !zone && offOurIslands(areaText) ? { hint: `Our tours pick up ${soldFromPhrase(onSale[0].pricing)} only. From another island the traveler can ask by email at ${CONTACT_EMAIL}.` }
          // A place we cannot put anywhere (a street, a villa's name): an empty list on its own would read as "no tours".
          : areaText && !zone && !hits.length ? { hint: `"${clip(areaText)}" names no area we know. Our tours pick up ${soldFromPhrase(onSale[0].pricing)}; leave area out to see all ${onSale.length}.` }
            : notSold ? { hint: `${notSold} Our tours pick up ${soldFromPhrase(onSale[0].pricing)} only. From another island the traveler can ask by email at ${CONTACT_EMAIL}.` }
              : {}),
        ...(leftOut.length ? { note: `${leftOut.slice(0, 3).map((e) => notPickedUpThere(e, spot!)).join(' ')}${leftOut.length > 3 ? ` ${leftOut.length - 3} more tours do not pick up there either.` : ''}` } : {}),
        ...(paused.length ? pausedNotice(paused, origin) : {}),
      }
    },
  }

  const get_tour: WebMcpTool = {
    name: 'get_tour',
    description: `Details for one tour: what it is, what it includes and what is paid on the day, fitness, what to bring, where it picks up (fromHotelAndBack; duration is pickup to drop-off), the exact total for a party size (1 to ${MAX_TOUR_GUESTS}) and what that price covers, and the earliest bookable date. A paused tour answers why, and what to offer instead. Read-only.`,
    inputSchema: {
      type: 'object',
      properties: {
        tour: { type: 'string', description: 'Tour title or slug from list_tours' },
        // No maximum: the tool itself says where a group too big to book online goes.
        guests: { type: 'integer', minimum: 1, description: `Party size to price, 1 to ${MAX_TOUR_GUESTS}; default 2` },
        pickup_hotel: { type: 'string', description: 'Where the traveler is staying (hotel or area): the price from there, or that the tour is not booked from there' },
      },
      required: ['tour'],
    },
    annotations: { readOnlyHint: true },
    execute: async (input: Input) => {
      const r = resolveTour(input.tour, origin)
      if ('error' in r) return r
      const e = r.exp
      const guests = Math.round(num(input.guests, 2))
      if (guests > MAX_TOUR_GUESTS) return { error: BIG_PARTY_TOUR }
      if (guests < 1) return { error: `guests must be between 1 and ${MAX_TOUR_GUESTS}` }
      const pickup = pickupPlaceName(str(input.pickup_hotel).slice(0, 120))
      const few = (arr?: string[]) => (arr ?? []).slice(0, 6)
      const earliest = earliestBookableExperienceDate(now())
      // A pickup at the airport or the cruise port for a tour that does not start there (the ride to the dolphins starts
      // at a hotel or villa only): said, and not priced, as start_tour_booking would refuse it.
      const spot = pickup ? airportOrPort(pickup) : null
      const notThere = spot && !picksUpAtSpot(e, spot) ? notPickedUpThere(e, spot) : null
      const note = [guests < minGuestsOf(e) ? minGuestsNote(e) : null, notThere ? `${notThere} ${PICKUP_INSTEAD}` : null].filter((x): x is string => !!x).join(' ')
      return {
        ...tourSummary(e, origin),
        ...(note ? { note } : {}),
        ...(notThere ? { bookableFromPickup: false } : {}),
        summary: e.description,
        about: sentencesUpTo(e.about ?? e.description, 1200),
        priceForParty: notThere ? { guests, bookableOnline: false, covers: notThere } : priceForParty(e, guests, tourZoneOfText(pickup), pickup),
        ...(pickup ? { pickupHotel: pickup } : {}),
        highlights: few(e.highlights),
        included: few(e.included),
        notIncluded: few(e.notIncluded),
        ages: e.ages ?? null,
        fitness: sentencesUpTo(e.fitness ?? '', 400),
        bring: few(e.bring),
        goodToKnow: few(e.additionalInfo),
        pickup: e.meetingPoint ?? 'Hotel pickup',
        fromHotelAndBack: e.fromHotel ?? null,
        earliestDate: earliest,
        bookingNotice: `${MIN_LEAD_TIME_HOURS} hours' notice counted from midnight ${TIME_LABEL}, so the earliest date is ${earliest}`,
        cancellation: CANCELLATION_SUMMARY.short,
      }
    },
  }

  const start_tour_booking: WebMcpTool = {
    name: 'start_tour_booking',
    description: `Put a tour in the cart for a date and party size and open the checkout page. Does NOT pay: the traveler adds contact details, accepts the activity waiver and pays ${PAYMENT_METHODS}. The date and party size apply to every tour in the cart (one day, one party); a tour the day has no room for is refused, and the result says why. Confirm tour, date, guests and price with the traveler first (get_tour).`,
    inputSchema: {
      type: 'object',
      properties: {
        tour: { type: 'string', description: 'Tour title or slug from list_tours' },
        guests: { type: 'integer', minimum: 1, description: `1 to ${MAX_TOUR_GUESTS}; a bigger group is priced by email` },
        date: { type: 'string', description: `Tour date "YYYY-MM-DD" (${HOME_CITY}); needs ${MIN_LEAD_TIME_HOURS} hours' notice, get_tour gives the earliest date` },
        pickup_hotel: { type: 'string', description: 'Where the traveler is staying, for the pickup: a hotel, a villa and its area, or the airport or the cruise port for a tour that picks up there (get_tour says)' },
      },
      required: ['tour', 'guests'],
    },
    annotations: { consequentialHint: true },
    execute: async (input: Input) => {
      if (busy()) return { error: PAYMENT_BUSY }
      const r = resolveTour(input.tour, origin)
      if ('error' in r) return r
      const guests = Math.round(num(input.guests, 0))
      if (guests > MAX_TOUR_GUESTS) return { error: BIG_PARTY_TOUR }
      if (guests < 1) return { error: `guests must be between 1 and ${MAX_TOUR_GUESTS}` }
      const date = str(input.date) || undefined
      if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'date must be "YYYY-MM-DD"' }
      const t = now()
      const earliest = earliestBookableExperienceDate(t)
      if (date && !isExperienceDateBookable(date, t)) {
        return { error: `Tours need ${MIN_LEAD_TIME_HOURS} hours' notice counted from midnight ${TIME_LABEL}; the earliest date is ${earliest}.` }
      }
      // A tour not booked online from the traveler's area is refused here, not at checkout: a pickup in
      // another tour region, or one on another island, which is in no region (every tour picks up in one, so
      // this is the usual out-of-area case). A name we cannot place (a villa) goes on: checkout asks the
      // traveler which area it is in. A hotel on our lists by the words the traveler used ("Grand Hyatt")
      // goes in under its own name (lib/area-pickups).
      const pickupText = pickupPlaceName(clip(str(input.pickup_hotel), 120))
      const area = tourZoneOfText(pickupText)
      if (area && !zoneSells(r.exp.pricing, area)) return { error: notSoldForAgent(r.exp, area) }
      if (!area && isZonePriced(r.exp.pricing) && offOurIslands(pickupText)) return { error: notBookedThereForAgent(r.exp) }
      // The airport or the cruise port for a tour whose own pickup line does not name it (the ride to the dolphins starts
      // at a hotel or villa only: Dolphin Encounters asks cruise guests to book through their ship). Refused before the
      // cart, with why, in the tour's own words.
      const spot = pickupText ? airportOrPort(pickupText) : null
      if (spot && !picksUpAtSpot(r.exp, spot)) return { error: `${notPickedUpThere(r.exp, spot)} ${PICKUP_INSTEAD}` }
      const res = actions.addTour(r.exp, guests, date, pickupText || undefined)
      if (!res.added) {
        return { error: `${res.reason ?? `${r.exp.title} could not be added to the day already in the cart.`} Remove the other tour on the checkout page first, or book it separately.` }
      }
      actions.onBookingStarted?.('start_tour_booking')
      actions.navigate('/checkout')
      return {
        status: 'checkout_opened',
        url: `${origin}/checkout`,
        tour: tourSummary(r.exp, origin),
        priceForParty: priceForParty(r.exp, guests, area, pickupText),
        ...(guests < minGuestsOf(r.exp) ? { note: minGuestsNote(r.exp) } : {}),
        ...(pickupText ? { pickupHotel: pickupText } : {}),
        date: date ?? `to be chosen on the page (earliest ${earliest})`,
        ...(res.replaced?.length ? { replaced: res.replaced, replacedWhy: 'They could not share a day with this tour, so they were removed.' } : {}),
        ...(res.sharedWith?.length ? { sharedWith: res.sharedWith, sharedWhy: 'One day, one party: every tour in the cart now has this date and party size.' } : {}),
        nextStep: 'The traveler confirms the date and pickup, adds contact details, accepts the activity waiver and pays on this page. Nothing is charged until they complete payment.',
      }
    },
  }

  return [find_transfer_destination, get_transfer_quote, check_transfer_timing, start_transfer_booking, list_tours, get_tour, start_tour_booking]
}

/** Minimal shape of document.modelContext we rely on (Chrome 149+). */
export interface ModelContextLike {
  registerTool: (tool: { name: string; description: string; inputSchema: unknown; annotations?: unknown; execute: (input: Record<string, unknown>) => Promise<unknown> }, options?: { signal?: AbortSignal }) => unknown
}

export function registerWebMcpTools(mc: ModelContextLike, tools: WebMcpTool[], signal?: AbortSignal): number {
  let n = 0
  for (const t of tools) {
    try {
      // Every result goes back as an object; a thrown error would reach the agent only as "invocation failed".
      const execute = async (input: Record<string, unknown>) => {
        try { return await t.execute(input ?? {}) } catch (e) { return { error: e instanceof Error ? e.message : 'unexpected error' } }
      }
      const reg = mc.registerTool({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: t.annotations, execute }, signal ? { signal } : undefined)
      // registerTool returns a promise in Chrome; it rejects when the signal aborts. Swallow that, it is not a failure.
      if (reg && typeof (reg as Promise<unknown>).catch === 'function') (reg as Promise<unknown>).catch(() => {})
      n++
    } catch { /* a bad descriptor must not break the rest */ }
  }
  return n
}
