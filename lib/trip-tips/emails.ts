/**
 * Trip tips v2: the words and the markup of the ten tips (lib/trip-tips/run.ts
 * sends them, lib/trip-tips/plan.ts decides which one and when).
 *
 * buildTip(key, ctx) returns { subject, preheader, html, text }. It is pure:
 * no clock, no I/O, no environment, so the same booking renders the same
 * email in any time zone. Dates and times arrive as Nassau wall clock strings
 * ('YYYY-MM-DD', 'HH:MM') and are only reformatted, never parsed into an
 * instant.
 *
 * Written for Nassau: one airport, one cruise port, seven areas we drive to
 * and three private tours, each with one price for the whole group. The job
 * that sends them stays off (TRIP_TIPS_ENABLED unset) until the owner has read
 * them: scripts/trip-tips-preview.mts writes every one to a folder.
 *
 * VISUAL SYSTEM. Plain HTML strings: #FAF9F7 page, a 600px column with 32px
 * 20px 40px padding, the DM Sans stack, a 26/18/16/14px type scale on an 8px
 * spacing grid, 16px-radius table boxes with solid hex borders (Outlook drops
 * rgba), bulletproof table pills, and photos with width, height and alt. Every
 * tip carries at least one photo (the owner's rule), an email-safe JPEG cut
 * from the site's own photos (PHOTOS below), always AFTER the first gold
 * button so no photo moves the button down a phone's first screen. The pill is
 * the site's call to action: dark ink #10262B on the brand's gold #FFC72C
 * (10.1:1), never white on it (1.6:1). Small labels and links are the brand's
 * deep aqua #005566 (8.0:1 on the page); green is kept for the tick that says
 * done. Every email has exactly ONE gold pill; anything else is a plain
 * underlined text link.
 *
 * FACTS. Every number is computed here from the site's own functions
 * (getTransferPrice, extraGuestWords and INCLUDED_WORDS in
 * lib/airport-transfers.ts, areaFares in lib/transfer-areas.ts, tourPrice and
 * priceUnitLabel in lib/experiences.ts, AIRPORT_TIME_MIN in
 * lib/booking-window.ts, the popup's code in lib/coupon-popup.ts), never typed
 * by hand. A ride fare always says who it is for: the first one or two guests
 * (INCLUDED_WORDS), or the guest's own party by number, because each guest past
 * two adds a little. Every sentence of fact carries its source in the comment
 * beside it: a page of this site the guest can already read, or an official
 * page read on Dec 20 2026. Deliberately NOT stated, because no page of ours
 * says them, or because our partner has yet to answer
 * (docs/partners/jermaine-site.json, questions): anything from a tour's detail
 * fields (about, fitness, included, notIncluded, bring, additionalInfo; the
 * cruise pickup and what to bring are in the words of the confirmation email
 * and the help page), drive times, driver wait limits, luggage, child seats,
 * tour start times, a sign with a name on it, air conditioning, WiFi or drinks
 * on board, languages, and any rating, review or "most booked" claim. Every
 * ride fare leads with the round trip (the owner's rule: "it should market the
 * round trip"), and one way comes second; a round trip here is twice one way,
 * so no tip ever calls it a saving. The emails write it "round trip", as the
 * site does beside a price, never "round-trip". The welcome code appears only
 * in the four PROSPECT tips.
 *
 * TOURS ARE PRIVATE. Every tour is the guest's own group and a licensed local
 * driver who shows them around, in a private car or van that picks them up and
 * brings them back (lib/help-faqs.ts, "Is transportation included?"; the tour
 * confirmation, emails/BookingConfirmed.tsx): at a hotel or villa, at the
 * airport or at the Nassau Cruise Port, where a day is planned around the
 * ship's all-aboard time. There is no separate guide. The airport rides are
 * private too. Nothing here says a tour is shared, and nothing promises a call
 * from a driver: the tour confirmation says we confirm the pickup time before
 * the day.
 *
 * COPY. Warm, short, first person plural, US English. No em or en dashes and
 * no exclamation marks anywhere (a range reads "$X to $Y"), "MAPL Tours
 * Bahamas" in full, drivers "pick you up" and wait at arrivals with the
 * guest's name, never "collect". The partner who drives the rides and runs the
 * tours is never named. The RIDE track never mentions a tour (the owner's
 * separate tour upsell does that); the booked tracks never carry the code.
 * Every booked tip greets the guest by name before the facts; where the
 * eyebrow already says "booked", the lede does not say it again (t1's lede
 * opens on the tour's own day). Every reply line promises "one of us will
 * write back within 24 hours" (REPLY_PROMISE), and every email ends on that
 * reply line: no sign-off after it.
 */
import type { TipKey, Track } from './plan'
import { FACEBOOK_GROUP } from '../facebook-group'
import {
  DESTINATIONS,
  INCLUDED_PASSENGERS,
  INCLUDED_WORDS,
  MAX_TRANSFER_PASSENGERS,
  cheapestFare,
  endWord,
  extraGuestWords,
  getTransferPrice,
  type TransferDestination,
  type TransferTripType,
} from '../airport-transfers'
import { AIRPORTS, HOME_AIRPORT, MANY_AIRPORTS, airportLabel, rideAirport, type AirportCode } from '../airports'
import { AIRPORT_TIME_MIN, leadWords } from '../booking-window'
import { experiences, getSlug, priceUnitLabel, tourPrice, zonesSold, type Experience } from '../experiences'
import type { TourZone } from '../tour-zones'
import { isTourPaused } from '../tour-pause'
import { hotelOnlyTours } from '../tour-facts'
import { TRANSFER_AREAS, areaFares, areaName } from '../transfer-areas'
import { POPUP_CODE, POPUP_PERCENT } from '../coupon-popup'
import { ADMIN_CHARGE_PERCENT } from '../refund-pricing'
import { BRAND, COUNTRY, HOME_CITY, SITE_ORIGIN, TIME_LABEL } from '../region'
import { PICKUP_PLACES } from '../../components/checkout/one-page/pickup-places'
import { TRIP_TIPS_POSTAL_ADDRESS } from './postal'

export type { TipKey, Track }
export { TRIP_TIPS_POSTAL_ADDRESS }

/* ── Public types ───────────────────────────────────────────────────────── */

/** One transfer leg on Nassau's wall clock. For the departure leg `time` is the PICKUP in town (bookings store the pickup, not the flight). */
export interface TipLeg {
  date: string
  time: string
  flight: string | null
}

export interface TipTourLine {
  title: string
  /** The tour day, a local calendar day 'YYYY-MM-DD'. */
  date: string
  experienceId: number | null
  travelers: number | null
}

export interface TipContext {
  firstName?: string | null
  track: Track
  /**
   * The fare-card name (lib/airport-transfers.ts DESTINATIONS[].name), or a place a guest typed. For a
   * TOUR guest it is the tour's pickup (plan.ts tripFacts), which may be the cruise port (cruisePort).
   */
  hotel?: string | null
  /** The ride's zone, an airport and an area ("NAS:cable-beach", booking_items.zone): it names the ride's airport and its town end. */
  zone?: string | null
  /** The ride's airport code (booking_items.airport), when the caller has it; else the zone's prefix is read. */
  airport?: string | null
  arrival?: TipLeg | null
  departure?: TipLeg | null
  tours?: TipTourLine[]
  passengers?: number | null
  /** The signed one-click stop link for this address. Required. */
  unsubscribeUrl: string
}

export interface BuiltTip {
  subject: string
  preheader: string
  html: string
  text: string
}

/** Which track each tip belongs to. Mirrors TRACK_KEYS in plan.ts (a test holds them together). */
export const TIP_TRACK = {
  p1_ride_costs: 'PROSPECT',
  p2_tours: 'PROSPECT',
  p3_before_you_land: 'PROSPECT',
  p4_booking_rules: 'PROSPECT',
  r1_before_you_fly: 'RIDE',
  r2_week_before: 'RIDE',
  t1_airport_ride: 'TOUR',
  t2_week_before_tour: 'TOUR',
  b1_before_you_fly: 'BOTH',
  b2_week_before: 'BOTH',
} as const satisfies Record<TipKey, Track>

/* ── Links ──────────────────────────────────────────────────────────────── */

export const SITE = SITE_ORIGIN

/** Every site link, attributed to this series; `content` names the tip and the slot. */
export const siteLink = (path: string, content: string) =>
  `${SITE}${path}${path.includes('?') ? '&' : '?'}utm_source=trip_tips&utm_medium=email&utm_campaign=trip_tips&utm_content=${content}`

/**
 * The Bahamas' entry rules on the Department of Immigration's own site (read
 * 2026-12-20). It asks for "a passport that is valid for at least six months
 * (passport cards will not be accepted)" and "a completed Bahamas Immigration
 * Disembarkation/Embarkation Card". The tourism office says how the card goes
 * on the day (nassauparadiseisland.com/getting-here/entry-requirements and
 * bahamas.com/plan-your-trip/island-faq/visa-immigration, both read the same
 * day): "Upon arriving in Nassau, everyone must fill out and sign an
 * immigration form, keeping a portion of the card in hand until departing".
 *
 * A digital arrival card has been on trial since May 5 2026, for "selected
 * flights", with the paper card kept beside it
 * (bahamas.com/pressroom, "soft launch of digital arrival card"). The notice
 * names no flight and gives no address for the form, so no tip mentions it:
 * read that page again before the tips are turned on. Never a third-party
 * "Bahamas entry form" site.
 */
export const ENTRY_RULES_URL = 'https://www.immigration.gov.bs/entry-requirements/'

/* ── Photos ─────────────────────────────────────────────────────────────── */

/**
 * Where every tip photo is served from: public/media/partners/email/tips/ in
 * this repo, deployed with the site. The one place to change the host.
 * scripts/trip-tips-preview.mts swaps it for the local folder so previews show
 * the files before they are deployed. Each is listed in lib/partner-media.json
 * with its source and licence, so the deploy guard
 * (scripts/check-partner-media.mjs) holds one back while its permission is
 * pending.
 */
export const TIPS_MEDIA_BASE = `${SITE}/media/partners/email/tips/`

/** A photo file: its natural size (never wider than 1200) and what it shows. */
export interface TipPhoto {
  file: string
  width: number
  height: number
  /** What is in the frame, and nothing the frame does not show. */
  alt: string
}

/**
 * The tip photos: email-safe JPEGs (Outlook desktop cannot show WebP), 2:1,
 * 1200x600, progressive, each 100 KB or less, cut from the site's own photos
 * (a tour's `image` in lib/catalogue, AREA_PHOTOS and GUIDE_PHOTOS in
 * lib/images) and never enlarged: 1200 is more than twice the 560px column.
 *
 * A ride tip shows the sea a guest is on their way to, never a vehicle. A
 * booked tour's tip shows that tour's own photo (TOUR_PHOTOS). When a cut
 * changes, its alt changes with it: it says what the frame shows.
 */
export const PHOTOS = {
  // The ride photos: where most of the rides go, seen over the water.
  paradiseIsland: { file: 'paradise-island.jpg', width: 1200, height: 600, alt: 'Paradise Island across bright turquoise water, the towers of Atlantis above the palms' },
  cableBeach: { file: 'cable-beach.jpg', width: 1200, height: 600, alt: 'Turquoise water and a long curve of pale sand at Cable Beach, the resort hotels behind it' },
  // The tours' own.
  queensStaircase: { file: 'queens-staircase.jpg', width: 1200, height: 600, alt: 'The Queen’s Staircase in Nassau, stone steps climbing between high limestone walls and palms' },
  flamingos: { file: 'flamingos.jpg', width: 1200, height: 600, alt: 'Bright pink Caribbean flamingos walking together at Ardastra Gardens in Nassau' },
  quietBeach: { file: 'quiet-beach.jpg', width: 1200, height: 600, alt: 'A quiet beach in the west of New Providence, old wooden posts standing in clear turquoise water' },
  dolphins: { file: 'dolphins.jpg', width: 1200, height: 600, alt: 'A bottlenose dolphin leaping above the lagoon at Dolphin Cay, Atlantis, Paradise Island, palms behind' },
  // For p4, a reader with nothing booked: the old town, none of p2's lead.
  parliamentSquare: { file: 'parliament-square.jpg', width: 1200, height: 600, alt: 'The pink House of Assembly and the statue of Queen Victoria on Parliament Square in downtown Nassau' },
} as const satisfies Record<string, TipPhoto>
export type PhotoName = keyof typeof PHOTOS

/** The ride photos: Paradise Island in p1, r1 and t1, Cable Beach in p3 and r2 (the same guest gets r1 and r2, so two places). */
export const RIDE_PHOTO: PhotoName = 'paradiseIsland'
export const RIDE_PHOTO_2: PhotoName = 'cableBeach'

/**
 * The photo a booked tour shows, by catalogue id: its own. Every catalogue id
 * is listed, so a new tour fails the test until someone picks its photo; null
 * would mean none of its own, and the general photo shows.
 */
export const TOUR_PHOTOS: Record<number, PhotoName | null> = {
  201: 'queensStaircase',
  202: 'flamingos',
  203: 'quietBeach',
  204: 'dolphins',
}

/** The general photo, for a tour with no photo of its own (or one the catalogue no longer has): the one the ride tips show. */
export const TOUR_FALLBACK: PhotoName = RIDE_PHOTO

/** A tour's own photo, or null when it has none (TOUR_PHOTOS null, or an id the catalogue no longer has). */
export const tourPhoto = (experienceId: number | null | undefined): TipPhoto | null => {
  const name = typeof experienceId === 'number' ? TOUR_PHOTOS[experienceId] : null
  return name ? PHOTOS[name] : null
}

/** The photo for a booking's tours, soonest first: the first tour with a photo of its own, else the general one. */
export const toursPhoto = (tours: Array<{ experienceId: number | null }>): TipPhoto =>
  tours.map((t) => tourPhoto(t.experienceId)).find((p): p is TipPhoto => p !== null) ?? PHOTOS[TOUR_FALLBACK]


/* ── Small pure helpers ─────────────────────────────────────────────────── */

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
/** A URL inside an href: the &s and quotes escaped, as HTML wants. */
const attr = (u: string) => u.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/** Straight apostrophes to typographic ones, for display only. */
const typo = (s: string) => s.replace(/'/g, '’')

/**
 * Guest-supplied text (a first name, a hotel, a flight number) as it may be
 * shown: control characters and dashes gone, whitespace collapsed, clipped.
 * Dashes become spaces so a name like "Mary-Ann" never trips the no-dash
 * rule on an en dash typed on a phone, and hyphens stay.
 */
const clean = (s: unknown, max: number): string | null => {
  if (typeof s !== 'string') return null
  const t = s.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[–—]/g, ' ').replace(/\s+/g, ' ').trim()
  if (!t) return null
  return t.length > max ? t.slice(0, max).trim() : t
}

export const usd = (n: number) => `$${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`

/** "$65 to $237", or "$75" when both ends match. Never a dash. */
export const usdRange = (min: number, max: number) => (min === max ? usd(min) : `${usd(min)} to ${usd(max)}`)

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/**
 * 'YYYY-MM-DD' to "Saturday, November 14". Calendar arithmetic only
 * (Date.UTC on the three numbers), so the machine's time zone can never
 * move the day. Null for anything that is not a real calendar date.
 */
export function formatDay(ymd: string | null | undefined): string | null {
  if (typeof ymd !== 'string') return null
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const t = new Date(Date.UTC(y, mo - 1, d))
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null
  return `${WEEKDAYS[t.getUTCDay()]}, ${MONTHS[mo - 1]} ${d}`
}

/** 'HH:MM' (24h) to "1:40 pm". Null for anything else. */
export function formatTime(hhmm: string | null | undefined): string | null {
  if (typeof hhmm !== 'string') return null
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (h > 23 || min > 59) return null
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${h12}:${m[2]} ${h < 12 ? 'am' : 'pm'}`
}

/** A leg's "Saturday, November 14, 1:40 pm Nassau time" (every email labels a time with lib/region TIME_LABEL). */
const legWhen = (leg: TipLeg | null | undefined): string | null => {
  const day = formatDay(leg?.date)
  if (!day) return null
  const time = formatTime(leg?.time)
  return time ? `${day}, ${time} ${TIME_LABEL}` : day
}

const flightOf = (leg: TipLeg | null | undefined) => {
  const f = clean(leg?.flight, 12)
  return f ? f.toUpperCase() : null
}

/* ── The airport and the fare card's rows ───────────────────────────────── */

/** "Nassau airport (NAS)": an airport in running text (lib/airports `short` and its code). */
const airportWords = (code: AirportCode | null): string => (code ? `${AIRPORTS[code].short} (${code})` : 'the airport')
/** Its everyday name alone, where the code is already in the email: "Nassau airport". */
const airportShort = (code: AirportCode | null): string => (code ? AIRPORTS[code].short : 'the airport')
/** The airport a guest flies into, while there is only one to fly into (lib/airports MANY_AIRPORTS). */
const ONLY_AIRPORT: AirportCode | null = MANY_AIRPORTS ? null : HOME_AIRPORT

/** Every fare-card row with exactly this name, case and space insensitive: one per airport the place is sold from, so one today. */
export function destinationsByName(name: string | null | undefined): TransferDestination[] {
  const want = clean(name, 120)?.toLowerCase()
  if (!want) return []
  return DESTINATIONS.filter((d) => d.name.toLowerCase() === want)
}

/**
 * The one fare-card row a booking names (what booking_items.hotel and .zone
 * store): the row of that name in the booking's own zone, or, with no zone,
 * the row of that name when there is only one. Null when the name is not on
 * the card (a place a guest typed) or is ambiguous.
 */
export function destinationByName(name: string | null | undefined, zone?: string | null): TransferDestination | null {
  const rows = destinationsByName(name)
  if (typeof zone === 'string' && zone) return rows.find((d) => d.zone === zone) ?? null
  return rows.length === 1 ? rows[0] : null
}

/**
 * The fare-card row a tour guest stays at, for pricing their airport ride:
 * never the cruise port (a tour picked up there says nothing about where the
 * guest sleeps; t1 prices the port for whoever flies in to join a ship). Null
 * for a place that is not on the card.
 */
export function stayDestination(name: string | null | undefined, zone?: string | null): TransferDestination | null {
  const row = destinationByName(name, zone) ?? destinationByName(name)
  return row && endWord(row.zone) !== 'port' ? row : null
}

/** The airport of the guest's own ride: the ride's airport column, else its zone's prefix, else its hotel's row, else the only one there is. */
function rideAirportOf(ctx: TipContext): AirportCode | null {
  return rideAirport(ctx.airport, ctx.zone) ?? destinationByName(ctx.hotel, ctx.zone)?.airport ?? ONLY_AIRPORT
}

/** "Hotel pickup", or "Port pickup" for a guest coming off a ship: the town end of their own ride. */
const pickupLabel = (ctx: TipContext) => (endWord(ctx.zone) === 'port' ? 'Port pickup' : 'Hotel pickup')

/** The cheapest and dearest fare on the whole card, for the party a fare covers. */
export function allFares(trip: TransferTripType): { min: number; max: number } {
  const fares = DESTINATIONS.map((d) => getTransferPrice(d.id, trip)).filter((n): n is number => n !== null)
  return fares.length ? { min: Math.min(...fares), max: Math.max(...fares) } : { min: 0, max: 0 }
}

/** The fare for this row and party, when the site prices it online (1 to 7); an unknown party is priced as the one or two a fare covers. */
export function fareFor(dest: TransferDestination | null, passengers: number | null | undefined): { pax: number; oneWay: number; roundTrip: number } | null {
  if (!dest) return null
  const pax = typeof passengers === 'number' && Number.isFinite(passengers) ? Math.round(passengers) : INCLUDED_PASSENGERS
  if (pax < 1 || pax > MAX_TRANSFER_PASSENGERS) return null
  const oneWay = getTransferPrice(dest.id, 'one_way', pax)
  const roundTrip = getTransferPrice(dest.id, 'round_trip', pax)
  return oneWay !== null && roundTrip !== null ? { pax, oneWay, roundTrip } : null
}

const guests = (n: number) => `${n} ${n === 1 ? 'guest' : 'guests'}`

/** A catalogue duration inside a sentence: "Full day" reads "full day"; "5 hrs" is left alone. */
const durIn = (d: string) => d.replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase())

/* ── Tours ──────────────────────────────────────────────────────────────── */

const byId = (id: number | null | undefined): Experience | null => (typeof id === 'number' ? experiences.find((e) => e.id === id) ?? null : null)

/** What the tour tips show for one booked tour: the catalogue's title and duration when the id is known, the booking's title otherwise. */
export interface TourShown {
  title: string
  day: string | null
  date: string
  duration: string | null
  travelers: number | null
  /** The catalogue id when the catalogue still has it (picks the photo), otherwise null. */
  experienceId: number | null
}

export function toursShown(ctx: TipContext): TourShown[] {
  const list = Array.isArray(ctx.tours) ? ctx.tours : []
  return list
    .map((t) => {
      const e = byId(t.experienceId)
      const title = e ? e.title : clean(t.title, 80)
      if (!title) return null
      const trav = typeof t.travelers === 'number' && t.travelers >= 1 ? Math.round(t.travelers) : null
      return { title: typo(title), day: formatDay(t.date), date: t.date, duration: e ? e.duration : null, travelers: trav, experienceId: e ? e.id : null }
    })
    .filter((x): x is TourShown => x !== null)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/**
 * The four tours p2 shows, by catalogue id, in the order the home page leads
 * with them: the flamingos and the Fish Fry, the day nobody else's island has
 * (202), the sights in two hours (201), a driver for half a day (203), and the
 * ride to the dolphins (204).
 * Each has one price for the whole group. Throws if one disappears or is
 * paused, so a renamed tour stops the build instead of mailing a dead
 * reference.
 */
export const P2_TOUR_IDS = [202, 201, 203, 204] as const
export function p2Tours(): Experience[] {
  return P2_TOUR_IDS.map((id) => {
    const e = byId(id)
    if (!e) throw new Error(`trip-tips: tour ${id} is no longer in lib/experiences.ts`)
    if (isTourPaused(id)) throw new Error(`trip-tips: tour ${id} is paused (lib/tour-pause), so p2 cannot offer it`)
    if (!zonesSold(e.pricing).length) throw new Error(`trip-tips: tour ${id} is not sold from any region`)
    return e
  })
}

/** The region a tour picks up in: its first (for every tour today, its only) zone. */
const tourZone = (e: Experience): TourZone | null => zonesSold(e.pricing)[0] ?? null

/**
 * The cruise port as a sentence names it, "the Nassau Cruise Port", when a
 * tour guest is picked up there: their pickup (a TOUR guest's ctx.hotel,
 * plan.ts tripFacts) is one of the checkout's own cruise places
 * (components/checkout/one-page/pickup-places, kind 'cruise', the names
 * bookings.pickup stores). Null for any other pickup.
 */
export function cruisePort(pickup: string | null | undefined): string | null {
  const want = clean(pickup, 120)?.toLowerCase()
  if (!want) return null
  const place = PICKUP_PLACES.find((p) => p.kind === 'cruise' && p.name.toLowerCase() === want)
  return place ? `the ${place.name.replace(/\s*\([^)]*\)$/, '')}` : null
}

/** The unit after a price, read as a phrase: "for up to 5 people", "for 1 person", "per person". */
const unitWords = (e: Experience) => `${e.pricing.mode === 'group' && !e.pricing.perPersonAddon ? 'for ' : ''}${priceUnitLabel(e.pricing)}`
/**
 * "$180" and its unit. A tour sold from one region has one price, so no
 * "from" (lib/stay-area shownPrice says the same); a tour sold from several
 * regions would be a "from" price, the cheapest region's.
 */
const tourPriceShown = (e: Experience) => `${zonesSold(e.pricing).length > 1 ? 'from ' : ''}${usd(tourPrice(e.pricing, 1, tourZone(e)))}`

/* ── Inline text: plain strings, bold runs and links, never markup parsed from data ── */

/** A run of text, a bold run, a link, or a line break (a space in the plain text). */
type Seg = string | { b: string } | { a: string; href: string } | { br: true }
type Inline = string | Seg[]
const b = (s: string): Seg => ({ b: s })
const a = (label: string, href: string): Seg => ({ a: label, href })
const br: Seg = { br: true }
/** A helper given as one Inline or as several lines. An array of plain strings is several lines; an array of segments is one line. */
const helperLines = (h: Inline | Inline[] | undefined): Inline[] =>
  h === undefined ? [] : typeof h === 'string' ? [h] : h.length > 0 && h.every((x) => typeof x === 'string' || Array.isArray(x)) ? (h as Inline[]) : [h as Inline]
/** True when an Inline ends with a link: its 44px target already adds 12px below, so the block's own bottom gap shrinks by that much. */
const endsWithLink = (x: Inline) => typeof x !== 'string' && x.length > 0 && typeof x[x.length - 1] === 'object' && 'a' in (x[x.length - 1] as object)
const segs = (x: Inline): Seg[] => (typeof x === 'string' ? [x] : x)

/**
 * Every text link: underlined #005566, the brand's deep aqua (8.0:1 on the page), and a 44px tall
 * target (16px line + 12px above and below) that never wraps mid-label. The
 * `tl` class carries the hover and focus states from HEAD_STYLE.
 */
const TEXT_LINK = 'display:inline-block;padding:12px 0;color:#005566;font-weight:700;text-decoration:underline;white-space:nowrap;'
const textLink = (href: string, label: string, style = TEXT_LINK) => `<a class="tl" href="${attr(href)}" style="${style}">${esc(label)}</a>`

/**
 * Units a phone must never split across lines: "1:40 pm", a flight number
 * such as "DL 1234", a number and what it counts ("5 hrs", "3 guests",
 * "24 hours", so the reply line never ends on "hours." alone). HTML only;
 * the plain text keeps ordinary spaces.
 */
const keepTogether = (html: string) =>
  html
    .replace(/(\d) (am|pm)\b/g, '$1&nbsp;$2')
    .replace(/\b([A-Z0-9]{2}) (\d{1,4})\b/g, '$1&nbsp;$2')
    .replace(/(\d) (hrs?|hours?|guests?|people|person)\b/g, '$1&nbsp;$2')

const inlineHtml = (x: Inline) =>
  segs(x)
    .map((s) =>
      typeof s === 'string'
        ? keepTogether(esc(s))
        : 'br' in s
          ? '<br>'
          : 'b' in s
            ? `<b style="color:#171614;">${keepTogether(esc(s.b))}</b>`
            : textLink(s.href, s.a),
    )
    .join('')
const inlineText = (x: Inline) => segs(x).map((s) => (typeof s === 'string' ? s : 'br' in s ? ' ' : 'b' in s ? s.b : `${s.a} (${s.href})`)).join('')

/** A non-breaking space before the last word, so a 320px phone never leaves one word alone on a line. HTML only. */
const bindLast = (html: string) => html.replace(/ (\S+)$/, '&nbsp;$1')

/* ── Blocks: one list renders both the HTML and the plain text ──────────── */

type Block =
  | { t: 'eyebrow'; text: string }
  | { t: 'h1'; text: string }
  | { t: 'h2'; text: string }
  | { t: 'p'; text: Inline }
  | { t: 'small'; text: Inline }
  /**
   * A photo, never a link: the button above it is the one large target, so a
   * tap on the picture is not a second way to the same page.
   */
  | { t: 'photo'; photo: TipPhoto }
  /** helper: one line, or several short lines (one idea each) under the pill. */
  | { t: 'button'; href: string; label: string; helper?: Inline | Inline[] }
  /** A question and a standalone 44px text link under it, for the one quiet secondary action. */
  | { t: 'link'; lead: string; label: string; href: string }
  | { t: 'rows'; rows: Array<[string, Inline]> }
  | { t: 'table'; head: [string, string]; rows: Array<{ main: string; sub?: string; value: string; valueSub?: string; href?: string }> }
  | { t: 'facts'; items: Array<{ lead: string; text: Inline }> }
  | { t: 'checklist'; items: Array<{ done: boolean; lead: string; text: Inline }> }
type PhotoBlock = Extract<Block, { t: 'photo' }>

const P = 'margin:0 0 16px;font-size:16px;line-height:1.6;color:#2b2926;'
const SMALL = 'margin:0 0 16px;font-size:14px;line-height:1.55;color:#524F49;'
const RULE = '<hr style="border:0;border-top:1px solid #DFDEDC;margin:32px 0 16px;">'
/**
 * The column's content width (600 less 20px each side; the column is
 * border-box, so on a desktop the text, the boxes and the photos all end at
 * the same 560px edge): the width every photo is declared at.
 */
export const PHOTO_WIDTH = 560

/** A one-cell table box: Word-engine Outlook drops padding on a div. */
const box = (cell: string, margin: string, inner: string) =>
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:${margin};border-collapse:separate;"><tr><td bgcolor="#FFFFFF" style="background:#FFFFFF;border-radius:16px;${cell}">${inner}</td></tr></table>`

/** The one gold pill: dark ink on the brand's gold (10.1:1), 19px bold, about 55px tall, the cell carries colour and Outlook padding. Never white on it. */
export const PRIMARY_MARK = 'bgcolor="#FFC72C"'
const pill = (href: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 8px;width:100%;max-width:320px;border-collapse:separate;"><tr><td align="center" ${PRIMARY_MARK} style="background:#FFC72C;border-radius:999px;mso-padding-alt:16px 24px;"><a class="pill" href="${attr(href)}" style="display:block;padding:16px 24px;color:#10262B;font-size:19px;font-weight:700;text-decoration:none;line-height:1.2;border-radius:999px;">${esc(label)}</a></td></tr></table>`

/**
 * Interaction states, for the clients that read a head <style> (Apple Mail,
 * iOS Mail, Outlook.com, most webmail). Everything else stays inline, so a
 * client that drops this block loses only the states.
 * - Pointer: hover deepens the pill to #F5B400 (its ink 8.6:1, the site's
 *   --cta-hover) and turns text links #00778B (5.0:1) with a 2px underline.
 * - Touch, where hover never fires: a pressed (:active) state deepens the
 *   pill further to #E0A200 (its ink 7.0:1) and tints a text link's ground
 *   #DDEEF1 (#005566 on it 7.1:1), and WebKit's tap highlight is the brand's
 *   deep aqua at 18% instead of the default grey.
 * - Keyboard: every link gets a 3px #00778B focus ring (5.0:1 on the page).
 * The only motion is the 150ms colour change, off under prefers-reduced-motion.
 */
const HEAD_STYLE =
  '<style>.pill,.tl{-webkit-tap-highlight-color:rgba(0,85,102,.18)}.pill,.tl{transition:background-color .15s ease-out,color .15s ease-out}.pill:hover{background-color:#F5B400 !important}.pill:active{background-color:#E0A200 !important}.pill:focus-visible,.tl:focus-visible{outline:3px solid #00778B;outline-offset:3px}.tl:hover{color:#00778B !important;text-decoration-thickness:2px}.tl:active{color:#005566 !important;background-color:#DDEEF1 !important}@media (prefers-reduced-motion:reduce){.pill,.tl{transition:none}}</style>'

/** One block's HTML. `next` is the block after it, for the one spacing rule that depends on it (a photo before a new question). */
function blockHtml(x: Block, next?: Block): string {
  switch (x.t) {
    case 'eyebrow':
      return `<p style="margin:0 0 8px;font-size:12px;letter-spacing:.14em;text-transform:uppercase;font-weight:700;color:#005566;">${esc(x.text)}</p>`
    case 'h1':
      return `<h1 style="margin:0 0 16px;font-size:26px;line-height:1.15;letter-spacing:-.02em;color:#171614;">${bindLast(esc(x.text))}</h1>`
    case 'h2':
      return `<h2 style="margin:32px 0 8px;font-size:18px;line-height:1.25;color:#171614;">${bindLast(esc(x.text))}</h2>`
    case 'p':
      return `<p style="${P}">${inlineHtml(x.text)}</p>`
    case 'small':
      return `<p style="${SMALL}">${inlineHtml(x.text)}</p>`
    case 'photo': {
      // Declared at the column width with the file's own ratio, so the space
      // is held before it loads and Outlook (which ignores max-width) draws
      // it at 560x280; 16px above and below, which collapses with the gap
      // under the button's helper line. Before a new question (a 'link'
      // block: p2, p4, t2) it leaves 32px, the gap every section starts
      // with, so the question reads as its own idea, not a caption.
      const { photo } = x
      const h = Math.round((PHOTO_WIDTH * photo.height) / photo.width)
      const below = next?.t === 'link' ? 32 : 16
      const img = `<img src="${TIPS_MEDIA_BASE}${photo.file}" width="${PHOTO_WIDTH}" height="${h}" alt="${esc(photo.alt)}" border="0" style="display:block;width:100%;max-width:${PHOTO_WIDTH}px;height:auto;aspect-ratio:${photo.width}/${photo.height};border:0;border-radius:14px;margin:16px 0 ${below}px;">`
      return img
    }
    case 'button':
      // The line right under the button answers the doubt that stops the tap
      // (a late landing, a changed flight, the Thursday cut-off), so it is body
      // size; any line after it is small print.
      return pill(x.href, x.label) + helperLines(x.helper).map((h, i, all) => `<p style="${i === 0 ? P : SMALL}${i < all.length - 1 ? 'margin-bottom:4px;' : ''}">${inlineHtml(h)}</p>`).join('')
    case 'link':
      return `<p style="${P}margin-bottom:4px;">${esc(x.lead)}<br>${textLink(x.href, x.label)}</p>`
    case 'rows':
      // Label over value: each pair is a real row header (th scope=row) and
      // its cell, stacked by display:block so a date or a long label never
      // squeezes the value on a phone. Word-engine Outlook ignores the
      // display and shows the pair side by side at 600px, where it fits; the
      // mso border keeps its row rule full width.
      return box(
        'border:1px solid #DFDEDC;padding:8px 16px;',
        '0 0 16px',
        `<table cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;">${x.rows
          .map(
            ([k, v], i) =>
              `<tr><th scope="row" align="left" valign="top" style="display:block;padding:8px 16px 0 0;font-size:14px;line-height:1.5;font-weight:700;color:#524F49;text-align:left;white-space:nowrap;${i ? 'border-top:1px solid #DFDEDC;' : ''}">${esc(k)}</th><td valign="top" style="display:block;padding:0 0 8px;font-size:16px;line-height:1.5;color:#171614;${i ? 'mso-border-top-alt:solid #DFDEDC .75pt;' : ''}">${inlineHtml(v)}</td></tr>`,
          )
          .join('')}</table>`,
      )
    case 'table': {
      const head = 'padding:8px 0;font-size:14px;line-height:1.5;font-weight:700;color:#524F49;'
      // A row with an href makes its whole name cell (title and sub-line) one
      // link: a target of 48px or more, and one tap from choosing to the page.
      const main = (r: { main: string; sub?: string; href?: string }) =>
        r.href
          ? `<a class="tl" href="${attr(r.href)}" style="display:block;color:#005566;font-weight:700;text-decoration:underline;">${bindLast(esc(r.main))}${r.sub ? `<br><span style="font-size:14px;font-weight:400;color:#524F49;text-decoration:none;display:inline-block;">${keepTogether(esc(r.sub))}</span>` : ''}</a>`
          : `${bindLast(esc(r.main))}${r.sub ? `<br><span style="font-size:14px;color:#524F49;">${keepTogether(esc(r.sub))}</span>` : ''}`
      return box(
        'border:1px solid #DFDEDC;padding:8px 16px;',
        '0 0 16px',
        `<table cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;border-collapse:collapse;"><tr><th scope="col" align="left" style="${head}text-align:left;">${esc(x.head[0])}</th><th scope="col" align="right" style="${head}padding-left:16px;white-space:nowrap;text-align:right;">${esc(x.head[1])}</th></tr>${x.rows
          .map(
            (r) =>
              `<tr><td style="padding:8px 0;font-size:16px;line-height:1.5;color:#2b2926;border-top:1px solid #DFDEDC;">${main(r)}</td><td align="right" valign="top" style="padding:8px 0 8px 16px;font-size:16px;line-height:1.5;font-weight:700;color:#171614;white-space:nowrap;text-align:right;border-top:1px solid #DFDEDC;">${esc(r.value)}${r.valueSub ? `<br><span style="font-size:14px;font-weight:400;color:#524F49;">${keepTogether(esc(r.valueSub))}</span>` : ''}</td></tr>`,
          )
          .join('')}</table>`,
      )
    }
    case 'facts':
      return x.items.map((f) => `<p style="${P}${endsWithLink(f.text) ? 'margin-bottom:4px;' : ''}"><b style="color:#171614;">${esc(f.lead)}</b> ${inlineHtml(f.text)}</p>`).join('\n')
    case 'checklist': {
      // The marks are read aloud: the tick as "Done", the numbers as they
      // are, so a screen reader hears the progress a sighted reader sees.
      // A list to assistive technology ("list, 5 items"), a two-column table
      // to every mail client: role=list/listitem on the table and rows,
      // role=none on the cells.
      let n = 0
      return `<table role="list" cellpadding="0" cellspacing="0" border="0" width="100%" style="width:100%;margin:0 0 8px;border-collapse:collapse;"><tbody role="none">${x.items
        .map((c) => {
          const mark = c.done ? '<span role="img" aria-label="Done" style="color:#12563A;">✓</span>' : `<span style="color:#005566;">${++n}</span>`
          const pb = endsWithLink(c.text) ? 4 : 16
          return `<tr role="listitem"><td role="none" valign="top" style="width:32px;padding:0 0 ${pb}px;font-size:16px;line-height:1.6;font-weight:700;">${mark}</td><td role="none" valign="top" style="padding:0 0 ${pb}px;font-size:16px;line-height:1.6;color:#2b2926;"><b style="color:#171614;">${esc(c.lead)}</b> ${inlineHtml(c.text)}</td></tr>`
        })
        .join('')}</tbody></table>`
    }
  }
}

function blockText(x: Block): string {
  switch (x.t) {
    case 'eyebrow':
      return x.text.toUpperCase()
    case 'h1':
    case 'h2':
      return x.text
    case 'p':
    case 'small':
      return inlineText(x.text)
    case 'photo':
      return ''
    case 'button':
      return [`${x.label}: ${x.href}`, ...helperLines(x.helper).map(inlineText)].join('\n')
    case 'link':
      return `${x.lead} ${x.label}: ${x.href}`
    case 'rows':
      return x.rows.map(([k, v]) => `${k}: ${inlineText(v)}`).join('\n')
    case 'table':
      return x.rows.map((r) => `${r.main}${r.sub ? ` (${r.sub})` : ''}: ${r.value}${r.valueSub ? ` ${r.valueSub}` : ''}${r.href ? `\n${r.href}` : ''}`).join('\n')
    case 'facts':
      return x.items.map((f) => `${f.lead} ${inlineText(f.text)}`).join('\n\n')
    case 'checklist': {
      let n = 0
      return x.items.map((c) => `${c.done ? '[done]' : `${++n}.`} ${c.lead} ${inlineText(c.text)}`).join('\n')
    }
  }
}

/** The hidden inbox preview line, padded so the client does not fill the rest with body text. */
const preheaderHtml = (t: string) =>
  `<div style="display:none;mso-hide:all;max-height:0;overflow:hidden;opacity:0;color:transparent;font-size:1px;line-height:1px;">${esc(t)}${'&#847;&zwnj;&nbsp;'.repeat(40)}</div>`

interface Draft {
  subject: string
  preheader: string
  body: Block[]
  /** The closing line: the last words of every email, above the footer rule. */
  closing: Inline
  /**
   * A photo shown below the closing line (t1 only), so the fare and the
   * button lead and only the helper and the reply line follow them before
   * the photo. Photos only: the closing stays the last thing the email SAYS,
   * and the plain text (which has no photos) still ends on it.
   */
  after?: PhotoBlock[]
}

/**
 * The guests' Facebook group, the same in every tip once this site has one: its
 * own short section after the tip's content and before the reply line, so it
 * reads as an invitation rather than footer housekeeping, and the reply line
 * stays the last thing the tip says. Shared by every tip, so it sits outside
 * each tip's 250-word budget and has a ceiling of its own in the tests. Shown
 * only once this site has a group (lib/facebook-group; none yet).
 */
export const GROUP_INVITE = { lead: 'Want more tips from locals?', label: 'Join our Facebook group' } as const

function render(key: TipKey, d: Draft, unsubscribeUrl: string, postal: string | null): BuiltTip {
  const booked = TIP_TRACK[key] !== 'PROSPECT'
  // Why they get it: they asked for trip tips (the consent label,
  // lib/trip-tips.ts TIPS_LABEL: "Send me trip tips from ..."). After a
  // booking the tips are about the trip.
  const why = booked
    ? `You asked ${BRAND} for trip tips, so we send a few that fit your booking.`
    : `You asked ${BRAND} for trip tips.`
  const privacy = siteLink('/privacy', `${key}_privacy`)
  const credits = siteLink('/credits', `${key}_credits`)
  const showsPhoto = [...d.body, ...(d.after ?? [])].some((x) => x.t === 'photo')
  const small14 = 'margin:0;font-size:14px;line-height:1.6;color:#524F49;'
  // Each line of the footer on its own: the padded 44px links sit on lines
  // of their own, so they never stretch a line of running text. The mailing
  // address line appears only when TRIP_TIPS_POSTAL_ADDRESS is set (null by
  // the owner's decision; see lib/trip-tips/postal.ts).
  // 8px above the privacy link keeps its 44px target off the unsubscribe
  // link's, which it would otherwise touch with no address line between.
  const footer = [
    `<p style="${small14}">${esc(why)}</p>`,
    `<p style="${small14}">Changed your mind? ${textLink(unsubscribeUrl, 'Unsubscribe')}</p>`,
    ...(postal ? [`<p style="${small14}">${esc(postal)}</p>`] : []),
    `<p style="${small14}margin-top:8px;">${textLink(privacy, 'Privacy')}</p>`,
    // Some of the photos are free to use on the condition that their maker is named (Creative Commons Attribution): the
    // site's credits page names each one (lib/photo-credits), so an email that shows a photo links it.
    ...(showsPhoto ? [`<p style="${small14}margin-top:8px;">${textLink(credits, 'Photo credits')}</p>`] : []),
  ].join('\n')

  // A soft aqua card, a treatment no other block uses, so the invitation
  // does not read as one more link to the tip's own page. 32px around it; the
  // 4px bottom padding plus the link's own 12px matches the 16px at the top.
  const groupCard = FACEBOOK_GROUP ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;margin:32px 0 0;border-collapse:separate;"><tr><td bgcolor="#EAF4F6" style="background:#EAF4F6;border:1px solid #C5DDE2;border-radius:16px;padding:16px 16px 4px;"><p style="margin:0;font-size:16px;line-height:1.6;font-weight:700;color:#171614;">${esc(GROUP_INVITE.lead)}</p><p style="margin:0;font-size:16px;line-height:1.6;">${textLink(FACEBOOK_GROUP.url, GROUP_INVITE.label)}</p></td></tr></table>` : ''

  const title = esc(d.subject)
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="x-apple-disable-message-reformatting"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><title>${title}</title>${HEAD_STYLE}</head>
<body style="margin:0;background:#FAF9F7;font-family:'DM Sans',-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#171614;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%;">
${preheaderHtml(d.preheader)}
<!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<div role="article" aria-roledescription="email" aria-label="${title}" lang="en" style="max-width:600px;margin:0 auto;padding:32px 20px 40px;box-sizing:border-box;">
<p style="margin:0 0 16px;font-size:13px;font-weight:700;color:#005566;">${esc(BRAND)}</p>
${d.body.map((x, i) => blockHtml(x, d.body[i + 1])).join('\n')}
${groupCard}
<p style="${P}margin-top:32px;">${inlineHtml(d.closing)}</p>
${(d.after ?? []).map((x) => `${blockHtml(x)}\n`).join('')}${RULE}
${footer}
</div>
<!--[if mso]></td></tr></table><![endif]-->
</body></html>`

  const text = [
    BRAND,
    ...d.body.map(blockText).filter((s) => s !== ''),
    ...(FACEBOOK_GROUP ? [`${GROUP_INVITE.lead} ${GROUP_INVITE.label}: ${FACEBOOK_GROUP.url}`] : []),
    inlineText(d.closing),
    [why, `Unsubscribe: ${unsubscribeUrl}`, ...(postal ? [postal] : []), `Privacy: ${privacy}`].join('\n'),
  ].join('\n\n')

  return { subject: d.subject, preheader: d.preheader, html, text: `${text}\n` }
}

/* ── Shared lines, each with its source ─────────────────────────────────── */

/** "3 hours": what Nassau airport asks for before a flight home (lib/booking-window AIRPORT_TIME_MIN, which says where it comes from). */
const AIRPORT_TIME = leadWords(AIRPORT_TIME_MIN)

/**
 * Arrival facts for anyone with (or pricing) a ride. Sources in each line.
 * `driverDetails` false leaves out "Know who is coming" (b1, whose
 * week-before tip carries it); the booked fallback then says where the
 * driver's number comes from itself.
 */
function arrivalFacts(booked: boolean, driverDetails = true): Array<{ lead: string; text: Inline }> {
  return [
    {
      lead: 'Finding your driver.',
      // lib/airport-transfers-content.ts TRANSFER_FAQS, "How do I find my
      // driver at the airport?": "go through immigration, collect your bags,
      // clear customs and walk out through the arrivals doors. Your driver
      // will be waiting there with your name" (the order the airport's own
      // page gives: nassaulpia.com, Customs & Immigration). Its next sentence
      // (contact us after ten minutes) is the confirmation inbox, which
      // answers within 24 hours, so a booked guest gets the day-of email's way
      // out instead (below). Where in the hall the driver stands, and whether
      // they hold a sign, our partner has not told us, so no more.
      text: 'Go through immigration, collect your bags, clear customs and walk out through the arrivals doors. Your driver will be waiting there with your name.',
    },
    {
      lead: 'Land late, still met.',
      // TRANSFER_FAQS, "What happens if my flight is delayed?": "We follow
      // your flight, and if you land late your driver waits, at no extra
      // charge."
      text: 'We follow your flight, and if you land late, your driver waits at no extra charge.',
    },
    ...(driverDetails ? [{
      lead: 'Know who is coming.',
      // TRANSFER_FAQS, "Will we know who our driver is?": "Before your pickup
      // we send your driver's name, the vehicle and its registration plate,
      // and how to reach them"; the day-of email's "Driver WhatsApp" row
      // (emails/TransferDayOf.tsx). The exact hour is left out.
      text: 'Before pickup, we email you your driver’s name, vehicle, plate and WhatsApp number.',
    }] : []),
    // For a booked guest, the way out their own day-of email gives them
    // (emails/TransferDayOf.tsx: "If you do not see each other within a few
    // minutes, message {driver} on WhatsApp above"), with where the number
    // comes from. The lead names who is missing, so a nervous reader never
    // hears "are YOU not there?". Last, so the facts run in the order things
    // happen.
    ...(booked
      ? [{ lead: 'Can’t see your driver after a few minutes?', text: driverDetails ? 'Message them on WhatsApp.' : 'Message them on WhatsApp; we email you the number before pickup.' }]
      : []),
  ]
}

/**
 * Tour-day lines, word for word from the tour confirmation email
 * (emails/BookingConfirmed.tsx, "Before you go"; a test reads that file): our
 * partner sets each tour's pickup time and we pass it on before the day, so no
 * driver's call is promised; where the driver picks the guest up; and what to
 * bring.
 */
const PICKUP_TIME_LINE = 'We will confirm your pickup time with you before the day.'
/** The same line under a "Before the day." lead, which already says when. */
const PICKUP_TIME_SHORT = 'We will confirm your pickup time with you.'
const BRING_LINE = 'Bring comfortable shoes, sunscreen, some water, and a card or cash for entry fees and lunch. For a beach, a towel and swimwear too.'
/** The confirmation's pickup line, then where the place is written down (the confirmation shows it). */
const TOUR_PICKUP_LINE = 'Your driver picks you up where you told us at checkout, in a private car or van, and brings you back. The place is in your confirmation email.'

/**
 * Cruise guests, a big part of our partner's days. lib/help-faqs.ts, "We are
 * coming on a cruise ship. How does the pickup work?": "Your driver picks you
 * up at the Nassau Cruise Port, on Bay Street in the middle of town ... Put
 * your ship and its all-aboard time in the note at checkout, and your driver
 * plans the day around it." CRUISE_LINE is for a reader who may be on a ship
 * (p2); the two below are for a guest whose pickup is the port (cruisePort).
 */
// Under the table of every tour: the exception said, for a tour that starts at a hotel or villa only (the ride to the
// dolphins: Dolphin Encounters asks cruise guests to book through their ship).
const HOTEL_ONLY = hotelOnlyTours().map((e) => e.title)
const CRUISE_LINE = `On a cruise? Your driver picks you up at the Nassau Cruise Port and plans the time around your ship’s all-aboard time${HOTEL_ONLY.length ? `, on every tour but the ${HOTEL_ONLY.join(' and the ')}, which starts at a hotel or villa` : ''}.`
/** t2, the week before: the confirmation's pickup line at the port, and the one thing to check. */
const cruisePickupLine = (port: string) =>
  `Your driver picks you up at ${port}, in a private car or van, and plans the time around your ship’s all-aboard time. If your ship and that time aren’t in your booking note, reply with them.`
/** t1, a lede's middle: where we meet a guest who arrives by ship. */
const cruiseMeetLine = (port: string) =>
  `Your driver picks you up at ${port} and plans the time around your ship’s all-aboard time.`

/**
 * The weather rule (lib/help-faqs.ts, "What happens if it rains?": "If severe
 * weather forces a cancellation, we reschedule you at no cost, to another day
 * or another experience of the same value. A full refund is issued only where
 * no reschedule works, for example if you are leaving the country before the
 * next available date").
 */
const WEATHER_LINE =
  `If severe weather cancels a tour, we reschedule you at no cost, to another day or another tour of the same value. A full refund is given only where no reschedule fits your time in ${COUNTRY}.`

/**
 * Money. The airport's island tips (nassaulpia.com/island-guide/island-tips,
 * read 2026-12-20): "a one-to-one conversion rate to the US dollar ... The US
 * currency is widely accepted"; lib/help-faqs.ts, "What should I bring?", says
 * the same. The tip: TRANSFER_FAQS, "Can I pay in cash?": "A cash tip is up to
 * you: around 15% is usual in Nassau." Our own fact: every ride and tour is
 * paid online up front (the same answer). "Anything you book" and not "rides
 * and tours": the RIDE track never names a tour.
 */
const MONEY_LINE = 'The Bahamian dollar and the US dollar are worth the same, and US dollars are widely accepted. A tip is up to you: about 15% is usual. Anything you book with us is paid online, up front.'

/**
 * The entry line, its link last so the 44px link ends the item instead of
 * stretching a line mid-sentence. Every fact from the official pages at
 * ENTRY_RULES_URL: six months on the passport, no passport cards, and a card
 * everyone fills in and signs on arrival, part of which they keep.
 */
const entryLine = (): Inline => [
  'Your passport needs six months left on it, and a passport card won’t do. Everyone fills in and signs an immigration card on arrival: keep the part you get back until you fly home.',
  br,
  'The rules are at ',
  a('immigration.gov.bs', ENTRY_RULES_URL),
]
/** The lead every item with the entry line carries. */
const ENTRY_LEAD = 'Passport and entry card.'

/**
 * The flight home. nassaulpia.com/airport-guide/airport-checklist and its
 * Customs & Immigration page (read 2026-12-20): US customs and immigration
 * are cleared at Nassau "before boarding", and the airport asks for "at least
 * three hours before your U.S.-bound flight"; TRANSFER_FAQS, "How do we set
 * the pickup for our flight home?", says the same.
 */
const PRECLEARANCE_LINE = `Flights to the United States clear US customs in Nassau, before you board, so allow ${AIRPORT_TIME} at the airport.`

/** The booked pickup home, the day-of email's lobby line, then the airport's own rule. */
const homeLine = (ctx: TipContext, home: string) =>
  `Your ${pickupLabel(ctx).toLowerCase()} is ${home}. ${endWord(ctx.zone) === 'port' ? 'Be ready a few minutes before.' : 'Be in the lobby a few minutes before.'} ${PRECLEARANCE_LINE}`

/** The prospect-only code line: lib/coupon-popup.ts POPUP_CODE / POPUP_PERCENT; CouponPopup.tsx "5% off your first ride or tour." and "Once per email". */
const codeLine = () => `${POPUP_CODE} takes ${POPUP_PERCENT}% off your first ride or tour, once per email.`

/**
 * lib/contact.ts REPLY_PROMISE: "A person replies within 24 hours." The tips
 * come from and reply to that inbox. "One of us" is that person, in the first
 * person plural the brand speaks in; every reply line in the series uses the
 * same words, and every email ends on its reply line, with no sign-off after
 * it (the owner's rule).
 */
export const REPLY_PROMISE = 'one of us will write back within 24 hours.'
/** A prospect's fare depends on where they stay, so the reply asks for it. */
const PROSPECT_CLOSING: Inline = `Got a question? Reply with your hotel and your dates, and ${REPLY_PROMISE}`
const BOOKED_CLOSING: Inline = `Anything else? Just reply, and ${REPLY_PROMISE}`

/**
 * Flight changes on a booked ride: the day-of email's own promise
 * (emails/TransferDayOf.tsx, "If anything changes with your flight or your
 * plans, reply to this email and we will let your driver know and adjust the
 * pickup for you").
 */
const FLIGHT_CHANGE = 'Flight changed? Reply with the new details and we’ll let your driver know.'

/**
 * The tour tip's reassurance under its button (t2), cut to the invitation so
 * the 24-hour promise stays the closing's alone (REPLY_PROMISE, once per
 * email).
 */
const PLANS_CHANGED = 'Plans changed? Just reply.'

/**
 * Bigger parties, and the one-way fare. TRANSFER_FAQS, "What does the price
 * cover?": "Each extra guest adds ... to a one-way ride, up to 7 of you ...
 * Groups of 8 or more get a price by email"; the fare hero: "Up to 7 in one
 * vehicle". A round trip is twice one way on this card, so nothing here calls
 * it a saving (lib/airport-transfers ROUND_TRIP_DISCOUNT).
 */
const EXTRA_GUEST_LINE = `Each extra guest adds ${extraGuestWords('round_trip')} to a round trip, up to ${MAX_TRANSFER_PASSENGERS} of you in one vehicle.`
/**
 * For the reader who needs only one direction, under a round-trip table: the
 * cheapest one-way fare it covers (the whole card's: cheapestFare, the
 * /transfers page's own "from" figure).
 */
const oneWayLine = () => `Only need one way? Fares start at ${usd(cheapestFare('one_way'))}.`
const GROUP_LINE = `Groups of ${MAX_TRANSFER_PASSENGERS + 1} or more get a price by email.`

/**
 * What the driver does at arrivals, for the lines under a ride price:
 * TRANSFER_FAQS, as arrivalFacts.
 */
const DRIVER_LINE = 'Your driver waits at arrivals with your name, and we follow your flight.'

/**
 * Tour lead time. lib/help-faqs.ts, "How far in advance should I book?":
 * "Bookings close 12 hours before an experience or pickup begins, and
 * experience days are counted from midnight in Nassau, so a tour can be booked
 * until noon the day before" (lib/booking-window.ts isExperienceDateBookable).
 * So a Friday tour is bookable until noon on Thursday, not "12 hours before it
 * starts". A test holds this to isExperienceDateBookable.
 */
const TOUR_NOTICE = `Book a Friday tour by noon on Thursday: tour days count from midnight in ${HOME_CITY}.`

/**
 * The fare table (p1, and t1 when we cannot price the place): every area we
 * drive to, most asked for first as the site lists them
 * (lib/transfer-area-list), each with its round trip for the party a fare
 * covers: one figure an area on today's card, a range should two of its
 * hotels ever differ. No drive times (see the header).
 */
function areaTable(): Block {
  return {
    t: 'table',
    head: ['Going to', 'Round trip'],
    rows: TRANSFER_AREAS.map((area) => {
      const r = areaFares(area).roundTrip
      return { main: areaName(area), value: usdRange(r.min, r.max) }
    }),
  }
}

/** Under the table: what a bigger party adds, the one-way fare for who needs it, then groups. */
const fareNotes = () => `${EXTRA_GUEST_LINE} ${oneWayLine()} ${GROUP_LINE}`

/** A photo block, by name or as a photo. */
const photo = (name: PhotoName | TipPhoto): PhotoBlock => ({
  t: 'photo',
  photo: typeof name === 'string' ? PHOTOS[name] : name,
})

const nameLead = (ctx: TipContext) => {
  const n = clean(ctx.firstName, 40)
  return n ? `${n}, ` : ''
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** The booked guest's own ride, as rows: when they land, at which airport, where to, the party, the pickup home. */
function rideRows(ctx: TipContext, dest: TransferDestination | null, airport: AirportCode | null): Array<[string, Inline]> {
  const rows: Array<[string, Inline]> = []
  const landing = legWhen(ctx.arrival)
  const flight = flightOf(ctx.arrival)
  // "Flight lands": the checkout's own label for this time.
  if (landing) rows.push(['Flight lands', flight ? [landing, `, flight ${flight}`] : landing])
  // The airport's full name, as its signs and the boarding pass print it (lib/airports airportLabel).
  if (landing && airport) rows.push(['Airport', airportLabel(airport)])
  const hotel = dest ? dest.name : clean(ctx.hotel, 80)
  if (hotel) rows.push(['To', hotel])
  if (typeof ctx.passengers === 'number' && ctx.passengers >= 1) rows.push(['Party', guests(Math.round(ctx.passengers))])
  // TransferConfirmed labels this leg "Hotel pickup ... Nassau time", or "Port pickup" from the cruise port.
  const home = legWhen(ctx.departure)
  if (home) rows.push(['Flying home', `${pickupLabel(ctx)} ${home}`])
  return rows
}

const tourRows = (tours: TourShown[]): Array<[string, Inline]> =>
  tours.map((t) => [
    t.day ?? 'Tour',
    [b(t.title), `${t.duration ? `, ${durIn(t.duration)}` : ''}${t.travelers ? `, for ${guests(t.travelers)}` : ''}`],
  ])

/**
 * "your Nassau Sightseeing Tour is on Monday, January 11." or "your 2 tours
 * start Monday, January 11.", for a lede. "Your" reads right before every title
 * the catalogue has, the half-day driver's included.
 */
const toursSentence = (tours: TourShown[]) =>
  tours.length > 1
    ? `your ${tours.length} tours ${tours[0].day ? `start ${tours[0].day}` : 'are coming up'}.`
    : `your ${tours[0]?.title ?? 'tour'} is ${tours[0]?.day ? `on ${tours[0].day}` : 'coming up'}.`

/* ── The ten tips ───────────────────────────────────────────────────────── */

function p1(): Draft {
  const all = allFares('round_trip')
  const from = airportShort(HOME_AIRPORT)
  return {
    subject: 'What your airport ride costs',
    // The answer the subject asks for comes first, round trip as the series
    // leads: the cheapest round trip on the card and who it covers, then the
    // rule (TRANSFER_FAQS: "It is all-in: nothing is added at checkout").
    preheader: `From ${usd(all.min)} round trip for ${INCLUDED_WORDS}: one fixed fare from ${from}, with nothing added at checkout.`,
    body: [
      { t: 'h1', text: 'What your airport ride costs' },
      // Where every ride goes and who a fare covers, before any figure
      // (TRANSFER_FAQS, "What does the price cover?": "The whole private
      // vehicle, your driver and any bridge toll, for 1 or 2 guests. Each
      // extra guest adds ...").
      { t: 'p', text: `Know your fare before you land. We drive from ${from} to hotels, villas and the cruise port in ${HOME_CITY} and on Paradise Island, in a private car or van with nobody else on board. A fare covers ${INCLUDED_WORDS}, bridge toll and all. Here’s the round trip:` },
      areaTable(),
      { t: 'small', text: fareNotes() },
      // The late-landing answer sits at the button (the risk a first-timer
      // weighs before paying up front), so the facts below skip it.
      { t: 'button', href: siteLink('/transfers', 'p1_ride_costs_button'), label: 'Price my ride', helper: ['We follow your flight, and a late landing costs nothing extra.', codeLine()] },
      // Below the button, not above it: a top photo pushes the first button
      // about 260px further down a 390px phone.
      photo(RIDE_PHOTO),
      { t: 'h2', text: 'What happens when you land' },
      { t: 'facts', items: arrivalFacts(false).filter((f) => f.lead !== 'Land late, still met.') },
      // The quiet repeat of the one action, after the proof: the quote card
      // asks for the hotel.
      { t: 'link', lead: 'Know where you’re staying?', label: 'See your hotel’s fare', href: siteLink('/transfers', 'p1_ride_costs_more') },
    ],
    closing: PROSPECT_CLOSING,
  }
}

function p2(): Draft {
  const tours = p2Tours()
  const [lead] = tours
  // The cheapest of the three days out the preheader names. Not the ride to the dolphins (204): its price leaves out
  // the dolphin program, paid to the attraction, so it never stands as a "from" beside a day.
  const cheapest = tours.filter((e) => e.id !== 204).reduce((a, e) => (tourPrice(e.pricing, 1, tourZone(e)) < tourPrice(a.pricing, 1, tourZone(a)) ? e : a))
  return {
    // What the first two tours hold (lib/catalogue: the flamingo march at
    // Ardastra, lunch at the Fish Fry, the sights of the old town).
    subject: 'A day off the resort: flamingos, lunch and old Nassau',
    // One phrase a tour, then the cheapest price with its unit. Pickup is in
    // every price (lib/help-faqs.ts, "Is transportation included?"); lunch and
    // entry are not, so no price stands beside them.
    preheader: `Flamingos and the Fish Fry, the sights of old Nassau, or a plan of your own: from ${tourPriceShown(cheapest)} ${unitWords(cheapest)}, with pickup included.`,
    body: [
      { t: 'h1', text: 'A day off the resort' },
      // lib/help-faqs.ts, "Is transportation included?": "Every tour picks you
      // up and brings you back in a private car or van, just your group and
      // your driver: at your hotel or villa ... or at the Nassau Cruise Port";
      // "Can I book for a group?": "A tour has one price for your whole group,
      // up to ... guests", so each price below names its limit.
      { t: 'p', text: 'Every tour is just your group and your own licensed local driver, in a private car or van, with pickup at your hotel or your villa. Here are all four, each with one price for the group:' },
      {
        t: 'table',
        head: ['Tour', 'Price'],
        // Title and duration (pickup to drop-off) from lib/experiences.ts;
        // the price is tourPrice for the group's smallest party, which is the
        // group's, with priceUnitLabel's unit. Each name opens its own tour
        // page (/experience/<getSlug>).
        rows: tours.map((e) => ({
          main: typo(e.title),
          sub: e.duration,
          value: tourPriceShown(e),
          valueSub: unitWords(e),
          href: siteLink(`/experience/${getSlug(e)}`, `p2_tours_tour_${e.id}`),
        })),
      },
      // lib/experiences `duration`: the whole outing, pickup to drop-off;
      // lib/help-faqs.ts, "Are entry fees and lunch included?": "No ... are
      // paid there"; the cruise pickup (CRUISE_LINE).
      { t: 'small', text: `Times run from pickup to drop-off. Entry fees and lunch are paid there, as you go. ${CRUISE_LINE}` },
      { t: 'button', href: siteLink('/explore', 'p2_tours_button'), label: 'Choose my tour', helper: [TOUR_NOTICE, codeLine()] },
      // Below the button: above the table it pushes the button past the
      // first screen on small phones. The first tour in the table, its own photo.
      photo(tourPhoto(lead.id) ?? PHOTOS[TOUR_FALLBACK]),
      { t: 'link', lead: 'Need the ride from the airport too?', label: 'Price my ride', href: siteLink('/transfers', 'p2_tours_ride') },
    ],
    closing: PROSPECT_CLOSING,
  }
}

function p3(): Draft {
  const all = allFares('round_trip')
  return {
    subject: 'Before you land: three things',
    preheader: 'Your passport and entry card, money, and how your driver finds you at the airport.',
    body: [
      { t: 'h1', text: 'Before you land' },
      { t: 'p', text: `Sort these three before you fly, and your first hour in ${COUNTRY} goes easy.` },
      {
        // Numbered, so the three the lede promises are visible as three.
        t: 'checklist',
        items: [
          { done: false, lead: ENTRY_LEAD, text: entryLine() },
          { done: false, lead: 'Money.', text: MONEY_LINE },
          {
            done: false,
            lead: 'Your ride.',
            // The tip first, whoever they book with; then the offer.
            // TRANSFER_FAQS (as arrivalFacts).
            text: 'Know how you’re getting to your hotel before you land. With us, your driver waits at arrivals with your name, and we follow your flight.',
          },
        ],
      },
      {
        t: 'button',
        href: siteLink('/transfers', 'p3_before_you_land_button'),
        label: 'Price my ride',
        // The card's cheapest round trip, with who it covers.
        helper: [`Fixed fares to your hotel, from ${usd(all.min)} round trip for ${INCLUDED_WORDS}.`, codeLine()],
      },
      // The water the third item's ride ends at, after the button.
      photo(RIDE_PHOTO_2),
    ],
    closing: PROSPECT_CLOSING,
  }
}

function p4(): Draft {
  return {
    // The three worries a planner has.
    subject: 'Paying, cancellation and weather: how it works',
    preheader: 'Pay up front in US dollars, book a Friday tour by noon on Thursday, and get 48 hours to cancel, less a ' + ADMIN_CHARGE_PERCENT + ' charge.',
    body: [
      { t: 'h1', text: 'How booking with us works' },
      // The four rows below, in order, as a guest would ask them.
      { t: 'p', text: 'How you pay, when to book, and what happens if your plans or the weather change.' },
      {
        // One labelled card, so the four rules read as a set.
        t: 'rows',
        rows: [
          // lib/help-faqs.ts, "What currencies and payment methods do you
          // accept?": cards, Apple Pay, Google Pay, charged in US dollars;
          // TRANSFER_FAQS: "taken online up front".
          ['Paying', 'Online when you book, in US dollars, by card, or with Apple Pay, Google Pay or Link where your device offers them.'],
          // lib/help-faqs.ts, "How far in advance should I book?" (rides: the
          // pickup is a real time, isPickupBookable; tours: TOUR_NOTICE).
          ['How far ahead', `Book a ride at least 12 hours before pickup. Tour days count from midnight in ${HOME_CITY}, so book a Friday tour by noon on Thursday.`],
          // lib/help-faqs.ts, "Can I cancel my booking?" (within 48 hours of
          // booking; nothing refundable once the experience has started; the
          // refund is what was paid less the administration charge,
          // ADMIN_CHARGE_PERCENT in lib/refund-pricing).
          ['Changing your mind', 'If you cancel within 48 hours of booking, and before the tour or pickup begins, we refund what you paid, less a ' + ADMIN_CHARGE_PERCENT + ' administration charge. After that, the booking is non-refundable.'],
          ['Weather', WEATHER_LINE],
        ],
      },
      // A product, not the home page: the ready reader lands one tap from a
      // tour, with the ride as the one quiet alternative.
      { t: 'button', href: siteLink('/explore', 'p4_booking_rules_button'), label: 'Choose my tour', helper: codeLine() },
      // The old town, after the button: the sights of 201, not p2's lead.
      photo('parliamentSquare'),
      { t: 'link', lead: 'Need the ride from the airport too?', label: 'Price my ride', href: siteLink('/transfers', 'p4_booking_rules_ride') },
    ],
    closing: PROSPECT_CLOSING,
  }
}

/**
 * The tips that describe the guest's landing (r1, r2, b1) need the arrival
 * leg: without it they would describe an airport pickup nobody booked. The
 * planner only picks them with an arrival; this keeps a later change from
 * ever rendering one without it (the run then skips it as build_failed).
 */
function needArrival(key: TipKey, ctx: TipContext): void {
  if (!formatDay(ctx.arrival?.date)) throw new Error(`trip-tips: ${key} needs the arrival leg`)
}

function r1(ctx: TipContext): Draft {
  needArrival('r1_before_you_fly', ctx)
  const dest = destinationByName(ctx.hotel, ctx.zone)
  const airport = rideAirportOf(ctx)
  const title = `How we meet you at ${airportWords(airport)}`
  return {
    subject: title,
    // The owner's pick for the series: the two questions a guest has at the
    // airport (who do I look for, what if I land late), the same for every
    // guest. True to the body: "if you land late, your driver waits".
    preheader: 'Your driver waits at arrivals with your name, even if your flight lands late.',
    body: [
      { t: 'eyebrow', text: 'Your ride is booked' },
      { t: 'h1', text: title },
      // The eyebrow already says booked; the rows right below name the hotel.
      { t: 'p', text: `${cap(`${nameLead(ctx)}here’s your ride, and what happens when you land.`)}` },
      ...(rideRows(ctx, dest, airport).length ? [{ t: 'rows', rows: rideRows(ctx, dest, airport) } as Block] : []),
      // The confirmation's own button ("View your booking" to /profile).
      // Right under the booking it opens, so it sits on a phone's first screen.
      { t: 'button', href: siteLink('/profile', 'r1_before_you_fly_button'), label: 'View my booking', helper: FLIGHT_CHANGE },
      { t: 'h2', text: 'When you land' },
      // The photo heads the section, never between the booking and "When you
      // land", which read as one story. The sea, never a vehicle.
      photo(RIDE_PHOTO),
      { t: 'facts', items: arrivalFacts(true) },
    ],
    closing: BOOKED_CLOSING,
  }
}

function r2(ctx: TipContext): Draft {
  needArrival('r2_week_before', ctx)
  const dest = destinationByName(ctx.hotel, ctx.zone)
  const airport = rideAirportOf(ctx)
  const day = formatDay(ctx.arrival?.date)
  const landing = legWhen(ctx.arrival)
  const flight = flightOf(ctx.arrival)
  const hotel = dest ? dest.name : clean(ctx.hotel, 80)
  const home = legWhen(ctx.departure)
  const items: Array<{ done: boolean; lead: string; text: Inline }> = [
    {
      done: true,
      lead: 'Ride booked.',
      // Route first, then when: planes land at the airport, not at the hotel.
      text: [`From ${airportWords(airport)}${hotel ? ` to ${hotel}` : ''}, when you land on ${landing}`, flight ? `, flight ${flight}` : '', '.'].join(''),
    },
    { done: false, lead: ENTRY_LEAD, text: entryLine() },
    // TRANSFER_FAQS (as arrivalFacts).
    { done: false, lead: 'Your driver’s details.', text: 'We email you their name, vehicle, plate and WhatsApp number before pickup. Keep an eye on this inbox.' },
    { done: false, lead: 'Money.', text: MONEY_LINE },
  ]
  // emails/TransferDayOf.tsx "Be in the lobby a few minutes before the pickup
  // time above"; TransferConfirmed labels the departure leg's time "Hotel
  // pickup ... Nassau time".
  if (home) items.push({ done: false, lead: 'Flying home.', text: homeLine(ctx, home) })
  return {
    // The airport's everyday name; the code is in the checklist (the subject
    // stays whole on a phone with the longest date).
    subject: day ? `See you at ${airportShort(airport)} on ${day}` : 'Your airport pickup is almost here',
    preheader: 'Before you fly: your passport and entry card, your driver’s details, and money.',
    body: [
      { t: 'eyebrow', text: 'Your ride is booked' },
      { t: 'h1', text: 'Almost time' },
      { t: 'p', text: `${cap(`${nameLead(ctx)}here’s what to check before you fly, and a few things to know.`)}` },
      { t: 'checklist', items },
      { t: 'button', href: siteLink('/profile', 'r2_week_before_button'), label: 'View my booking', helper: FLIGHT_CHANGE },
      // The sea again, another place than r1's (the same guest gets both).
      photo(RIDE_PHOTO_2),
    ],
    closing: BOOKED_CLOSING,
  }
}

function t1(ctx: TipContext): Draft {
  const tours = toursShown(ctx)
  const first = tours[0]
  // For a TOUR guest, ctx.hotel is the tour's pickup place (plan.ts
  // tripFacts): the ride is priced to it when it is a hotel on the fare card.
  // A guest picked up at the cruise port is priced the ride to the port, for
  // whoever flies to Nassau to join the ship; any other place gets the table.
  const port = cruisePort(ctx.hotel)
  const dest = port ? destinationByName(ctx.hotel) : stayDestination(ctx.hotel, ctx.zone)
  const party = ctx.passengers ?? first?.travelers ?? null
  // Tours take parties up to 12 (lib/checkout-pricing.ts) and the ride prices
  // up to 7 online, so a bigger party gets the site's route for it (GROUP_LINE).
  // It is shown the fare for one or two, labelled as such.
  const big = typeof party === 'number' && Number.isFinite(party) && Math.round(party) > MAX_TRANSFER_PASSENGERS ? Math.round(party) : null
  // Who the fare is for, in words true for every party: a fare covers one or
  // two, so 1, 2 and a party we do not know read INCLUDED_WORDS (without
  // inventing a party size); from 3 up the fare is the party's own, so it
  // names them, and the helper says they share one vehicle.
  const fare = fareFor(dest, big ? INCLUDED_PASSENGERS : party)
  const covered = fare === null || fare.pax <= INCLUDED_PASSENGERS
  const fareWho = covered ? INCLUDED_WORDS : guests(fare.pax)
  // "If you still need": this guest has booked a tour, not a ride, and may
  // have one sorted already; the offer is a question they can ignore.
  const tourLine = cap(`${nameLead(ctx)}${toursSentence(tours)}`)
  const from = airportWords(dest?.airport ?? HOME_AIRPORT)
  const lede = port
    ? `${tourLine} ${cruiseMeetLine(port)} If you fly in to join your ship, here’s what the ride from ${from} to the port costs${big ? ` for ${INCLUDED_WORDS}` : ''}.`
    : dest && fare
      ? `${tourLine} If you still need a ride from ${from} to your hotel, here’s what it costs${big ? ` for ${INCLUDED_WORDS}` : ''}.`
      : // The table's fares are for one or two, so the lede says so; the
        // table's own header cannot. "A round trip" as a noun, the one form
        // the emails use (see the header).
        `${tourLine} If you still need a ride from ${from}, here’s what a round trip costs for ${INCLUDED_WORDS}.`
  // Their open question, not "Your ride from the airport": under a "booked"
  // eyebrow that reads as if the ride were booked too. The subject says the same.
  const title = port ? 'Flying in to join your ship?' : `Getting from ${from} to your hotel`
  const body: Block[] = [
    { t: 'eyebrow', text: tours.length > 1 ? 'Your tours are booked' : 'Your tour is booked' },
    { t: 'h1', text: title },
    { t: 'p', text: lede },
  ]
  if (dest && fare) {
    // getTransferPrice for their own place and party, the round trip first
    // with who it covers, one way second. The photo comes after the reply line
    // so the fare and the button share the first screen.
    body.push({
      t: 'rows',
      rows: [
        ['To', dest.name],
        ['Round trip', [b(usd(fare.roundTrip)), ` for ${fareWho}`]],
        // Regular weight, so the bold round trip above is the one that stands out.
        ['One way', usd(fare.oneWay)],
      ],
    })
    // A party we do not know may be more than two; one of eight or more is told its own way.
    if (big || party === null) body.push({ t: 'small', text: `${EXTRA_GUEST_LINE} ${GROUP_LINE}` })
  } else {
    body.push(areaTable())
    // The rule for bigger parties goes with the table.
    body.push({ t: 'small', text: fareNotes() })
  }
  const asks = port ? 'your flight and your ship' : 'your hotel and your dates'
  body.push({
    t: 'button',
    href: siteLink(dest ? `/transfers/${dest.id}` : '/transfers', 't1_airport_ride_button'),
    label: 'Price my ride',
    // TRANSFER_FAQS and TransferDayOf (DRIVER_LINE); the route for a big group.
    helper: big
      ? [`For ${big} of you, reply with ${asks}, and one of us will send a price within 24 hours.`, DRIVER_LINE]
      : fare && !covered
        ? `One fare for all ${fare.pax} of you, in one private vehicle. ${DRIVER_LINE}`
        : DRIVER_LINE,
  })
  return {
    // The guest's own question, short enough to show whole on a phone; the
    // preheader carries their fare.
    subject: title,
    preheader: big
      ? `Your group’s ride from ${from}: reply with ${asks}, and we’ll price it.`
      : dest && fare
        ? `From ${from} to ${port ?? dest.name}: ${usd(fare.roundTrip)} round trip for ${fareWho}, with your driver waiting at arrivals.`
        : `Our fares from ${from}, with your driver waiting at arrivals and your flight followed.`,
    body,
    closing: BOOKED_CLOSING,
    // Where the ride ends, below the reply line, so the fare and the button lead.
    after: [photo(RIDE_PHOTO)],
  }
}

function t2(ctx: TipContext): Draft {
  const tours = toursShown(ctx)
  const first = tours[0]
  const plural = tours.length > 1
  // The guest's own day first, short enough to show whole on a phone (the
  // shape of b2's "Your tour is on Sunday, November 8").
  const subject = first?.day ? `Your tour is on ${first.day}` : 'Your tour day is almost here'
  // A TOUR guest's ctx.hotel is the tour's pickup (plan.ts tripFacts).
  const port = cruisePort(ctx.hotel)
  return {
    subject: plural && first?.day ? `Your tours start ${first.day}` : subject,
    // PICKUP_TIME_LINE, paraphrased; BRING_LINE below.
    preheader: 'We confirm your pickup time before the day. Here’s what to bring.',
    body: [
      { t: 'eyebrow', text: plural ? 'Your tours are booked' : 'Your tour is booked' },
      { t: 'h1', text: 'Almost tour day' },
      // Every booked tip greets the guest before the facts.
      { t: 'p', text: cap(`${nameLead(ctx)}here’s what happens before your ${plural ? 'tours' : 'tour'}, and what to pack.`) },
      ...(tours.length ? [{ t: 'rows', rows: tourRows(tours) } as Block] : []),
      {
        t: 'facts',
        items: [
          { lead: 'Before the day.', text: PICKUP_TIME_SHORT },
          // The confirmation's own line: the driver picks the guest up where
          // they told us at checkout, in a private car or van, and brings them
          // back (BookingConfirmed shows the place, the drop-off only when it
          // differs). Not "the same place": a guest may give another drop-off.
          // Off a ship, the port and the all-aboard time (CRUISE_LINE's
          // source).
          { lead: 'Pickup.', text: port ? cruisePickupLine(port) : TOUR_PICKUP_LINE },
          { lead: 'Packing.', text: BRING_LINE },
          { lead: 'Weather.', text: WEATHER_LINE },
        ],
      },
      // The reassurance at the button, as FLIGHT_CHANGE is in the ride tips:
      // the question a guest has in the week before, answered where they
      // decide. The promise itself is the closing's, said once.
      { t: 'button', href: siteLink('/profile', 't2_week_before_tour_button'), label: 'View my booking', helper: PLANS_CHANGED },
      // THEIR tour, by catalogue id: the soonest one with a photo of its own.
      // 32px below it before the question (the photo block's rule).
      photo(toursPhoto(tours)),
      // The one quiet cross-sell. "To or from": a tour guest may already be
      // here, or may only need the ride home. Not for a guest off a ship,
      // whose t1 already offered the ride for a flight they may take.
      ...(port ? [] : [{ t: 'link', lead: 'Need a ride to or from the airport too?', label: 'Price my ride', href: siteLink('/transfers', 't2_week_before_tour_ride') } as Block]),
    ],
    // The series' booked closing: "Plans changed?" is already at the button,
    // so the email does not ask it twice.
    closing: BOOKED_CLOSING,
  }
}

function b1(ctx: TipContext): Draft {
  needArrival('b1_before_you_fly', ctx)
  const dest = destinationByName(ctx.hotel, ctx.zone)
  const airport = rideAirportOf(ctx)
  const tours = toursShown(ctx)
  // In trip order: the landing rows, each tour on its day, the pickup home.
  // Keys are 'YYYY-MM-DD' strings, so a string sort is a calendar sort.
  const ride = rideRows(ctx, dest, airport)
  const home = ride.filter(([k]) => k === 'Flying home')
  const groups: Array<{ key: string; rows: Array<[string, Inline]> }> = [
    { key: formatDay(ctx.arrival?.date) ? ctx.arrival!.date : '', rows: ride.filter(([k]) => k !== 'Flying home') },
    ...tours.map((t, i) => ({ key: t.date, rows: [tourRows(tours)[i]] })),
    { key: formatDay(ctx.departure?.date) ? ctx.departure!.date : '￿', rows: home },
  ]
  const rows = groups
    .map((g, i) => ({ ...g, i }))
    .sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : x.i - y.i))
    .flatMap((g) => g.rows)
  const day = formatDay(ctx.arrival?.date)
  return {
    subject: tours.length > 1 ? 'Before you fly: your ride and your tours' : 'Before you fly: your ride and your tour',
    // Their landing day first, as r1's preheader does; the tour half
    // paraphrases PICKUP_TIME_LINE. No "then": a tour is not always after landing.
    preheader: `${day ? `${day}: your` : 'Your'} driver meets you at ${airportShort(airport)}, and we confirm your tour pickup time before the day.`,
    body: [
      { t: 'eyebrow', text: 'Your trip is booked' },
      { t: 'h1', text: 'Before you fly' },
      // The eyebrow already says booked; the rows are the trip in date order.
      { t: 'p', text: `${cap(`${nameLead(ctx)}here’s your trip in order, and how landing and tour day work.`)}` },
      ...(rows.length ? [{ t: 'rows', rows } as Block] : []),
      { t: 'button', href: siteLink('/profile', 'b1_before_you_fly_button'), label: 'View my booking', helper: FLIGHT_CHANGE },
      // Nothing between the button and "When you land": the booking and the
      // landing read as one story.
      { t: 'h2', text: 'When you land' },
      // All but the driver's details: the week-before tip (b2) carries
      // those, and this one stays under 250 words.
      { t: 'facts', items: arrivalFacts(true, false) },
      // "Tour day", not "On tour day": the first line is about the days before.
      { t: 'h2', text: 'Tour day' },
      // ONE photo, by one rule: their tour's own (the soonest one with a
      // photo) under "Tour day", or the general photo in the same place when
      // no tour has one. Never a second photo.
      photo(toursPhoto(tours)),
      { t: 'facts', items: [{ lead: 'Before the day.', text: PICKUP_TIME_SHORT }, { lead: 'Packing.', text: BRING_LINE }] },
    ],
    closing: BOOKED_CLOSING,
  }
}

function b2(ctx: TipContext): Draft {
  const dest = destinationByName(ctx.hotel, ctx.zone)
  const airport = rideAirportOf(ctx)
  const tours = toursShown(ctx)
  const landing = legWhen(ctx.arrival)
  const hotel = dest ? dest.name : clean(ctx.hotel, 80)
  const home = legWhen(ctx.departure)
  // BOTH always has a ride; the planner may pick b2 with only the ride HOME
  // (to the airport) and a tour. Neither leg is a context b2 cannot describe.
  if (!landing && !home) throw new Error('trip-tips: b2_week_before needs a ride leg')
  const firstDay = [landing ? ctx.arrival?.date : null, tours[0]?.date].filter((x): x is string => typeof x === 'string' && formatDay(x) !== null).sort()[0]
  // The ride as booked: from the airport when they land with us, otherwise
  // the pickup in town for the airport (TransferConfirmed "Hotel pickup ...
  // Nassau time"). Never "from the airport" for a ride that goes to it.
  const rideLine = landing
    ? `From ${airportWords(airport)}${hotel ? ` to ${hotel}` : ''}, when you land on ${landing}.`
    : `${hotel ? `From ${hotel} to` : 'To'} ${airportWords(airport)}, ${pickupLabel(ctx).toLowerCase()} ${home}.`
  // The tours as one list a phone reads cleanly: the dates carry commas, so
  // two tours join with ", and", three or more with semicolons.
  const tourList = tours.map((t) => `${t.title}${t.day ? ` on ${t.day}` : ''}`)
  const toursLine = `${tourList.length > 2 ? `${tourList.slice(0, -1).join('; ')}; and ${tourList[tourList.length - 1]}` : tourList.join(', and ')}.`
  const rideDone = { done: true, lead: 'Ride booked.', text: rideLine as Inline }
  const toursDone = tours.length ? [{ done: true, lead: tours.length > 1 ? 'Tours booked.' : 'Tour booked.', text: toursLine as Inline }] : []
  const driverItem = { done: false, lead: 'Your driver’s details.', text: `We email you their name, vehicle, plate and WhatsApp number before your ${landing ? 'airport' : endWord(ctx.zone)} pickup.` as Inline }
  const tourDay = { done: false, lead: 'Tour day.', text: `${PICKUP_TIME_LINE} ${BRING_LINE}` as Inline }
  // A guest who is already here has the entry behind them: what is left is
  // the flight home, and the part of the immigration card they kept for it
  // (ENTRY_RULES_URL's sources).
  const leaving = { done: false, lead: 'At the airport.', text: `${PRECLEARANCE_LINE} Have the part of your immigration card you kept.` as Inline }
  // With only the ride home, the tour comes first when it is on or before
  // the pickup day, so the list still runs in the order things happen.
  const tourFirst = !landing && tours.length > 0 && typeof ctx.departure?.date === 'string' && tours[0].date <= ctx.departure.date
  const items: Array<{ done: boolean; lead: string; text: Inline }> = tourFirst
    ? [...toursDone, rideDone, tourDay, driverItem, leaving]
    : [
        rideDone,
        ...toursDone,
        // In the order they happen: the passport before the flight (only for
        // a guest we meet off the plane), the driver's details before the
        // pickup, then tour day.
        ...(landing ? [{ done: false, lead: ENTRY_LEAD, text: entryLine() }] : []),
        driverItem,
        tourDay,
        ...(landing ? [] : [leaving]),
      ]
  if (landing && home) items.push({ done: false, lead: 'Flying home.', text: homeLine(ctx, home) })
  const firstShown = firstDay ? formatDay(firstDay) : null
  return {
    subject: landing
      ? firstShown ? `Your trip starts ${firstShown}` : 'Your trip starts soon'
      : firstShown ? `Your ${tours.length > 1 ? 'tours start' : 'tour is on'} ${firstShown}` : 'Almost time',
    preheader: landing
      ? 'Before you fly: your passport and entry card, your driver’s details, and tour day.'
      : 'Coming up: tour day, and your driver’s details for the ride to the airport.',
    body: [
      { t: 'eyebrow', text: 'Your trip is booked' },
      { t: 'h1', text: 'Almost time' },
      { t: 'p', text: `${cap(`${nameLead(ctx)}here’s your trip at a glance, and ${landing ? 'what to know before you fly' : 'what happens next'}.`)}` },
      { t: 'checklist', items },
      { t: 'button', href: siteLink('/profile', 'b2_week_before_button'), label: 'View my booking', helper: FLIGHT_CHANGE },
      // The week before, the tour day is what comes next: their tour (the
      // soonest one with a photo), or the general photo when none has one.
      photo(toursPhoto(tours)),
    ],
    closing: BOOKED_CLOSING,
  }
}

const BUILDERS: Record<TipKey, (ctx: TipContext) => Draft> = {
  p1_ride_costs: p1,
  p2_tours: p2,
  p3_before_you_land: p3,
  p4_booking_rules: p4,
  r1_before_you_fly: r1,
  r2_week_before: r2,
  t1_airport_ride: t1,
  t2_week_before_tour: t2,
  b1_before_you_fly: b1,
  b2_week_before: b2,
}

/**
 * Render one tip. Throws (the run releases its claim and sends nothing) when
 * the key is unknown, when the context's track is not the tip's own (a
 * prospect tip, with its code, must never reach someone who booked), or
 * when the unsubscribe link is missing. The mailing address is
 * TRIP_TIPS_POSTAL_ADDRESS (lib/trip-tips/postal.ts): printed when set,
 * left out while it is null.
 */
export function buildTip(key: TipKey, ctx: TipContext): BuiltTip {
  const builder = BUILDERS[key]
  if (!builder) throw new Error(`trip-tips: unknown tip "${String(key)}"`)
  const want = TIP_TRACK[key]
  const track = String(ctx?.track ?? '').toUpperCase()
  if (track !== want) throw new Error(`trip-tips: ${key} is a ${want} tip, not for track "${String(ctx?.track)}"`)
  const unsubscribeUrl = typeof ctx.unsubscribeUrl === 'string' ? ctx.unsubscribeUrl.trim() : ''
  if (!/^https:\/\/\S+$/.test(unsubscribeUrl)) throw new Error('trip-tips: an https unsubscribe link is required')
  return render(key, builder(ctx), unsubscribeUrl, clean(TRIP_TIPS_POSTAL_ADDRESS, 200))
}
