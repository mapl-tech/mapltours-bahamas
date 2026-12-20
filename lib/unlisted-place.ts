/**
 * A ride to a place that is not on the rate card, priced as the nearest hotel
 * that is.
 *
 * Owner, Nov 28 2026: "When someone can not find their hotel and they choose to
 * contact us, can their transfer be priced when they enter their location and
 * be able to check out". Google finds the place; the guest pays the fare of the
 * nearest listed hotel on the same island when it is within 3 km, and otherwise
 * asks for a price.
 *
 * This module is the part the browser may load: the shape of a place on a
 * cart line and the words it is shown in. Where the place IS, which hotel it
 * is priced as and the signature that proves it live in
 * lib/unlisted-place-server.ts, which never reaches the browser.
 *
 * Nothing here prices anything. A place ride is an ordinary rate-card ride to
 * the hotel it is priced as (`destinationId`), and the checkout prices that
 * exactly as it prices any other ride; the place only changes where the
 * driver goes and what the booking says.
 */

/** A place further than this from every hotel we price is priced by hand. */
export const PLACE_MAX_DISTANCE_M = 3000

/** How the guest reads that distance. */
export const PLACE_MAX_DISTANCE_TEXT = '3 km'

/** The place on a cart line, as the quote route answered it. */
export interface PlaceOnRide {
  /** Google's place id. */
  id: string
  /** The place's name as Google gives it ("Villa Serena"). */
  name: string
  /** Its address as Google gives it, without ", The Bahamas". */
  address: string
  /** What the booking, the emails and the driver show: name and address, said once. */
  label: string
  /** The rate-card hotel the fare is priced as; equals the line's destinationId. */
  hotelId: string
  hotelName: string
  /** Straight-line metres from the place to that hotel. */
  distanceM: number
  /**
   * The quote route's signature over the place and where it is. The checkout
   * route verifies it and works out the hotel again from the coordinates it
   * carries; nothing is priced from it.
   */
  token: string
}

const PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/
const RATE_CARD_ID = /^[a-z0-9-]{2,80}$/

/** C0 and C1 control characters and the two Unicode line separators, written as escapes. */
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = new RegExp('[\\u0000-\\u001f\\u007f-\\u009f\\u2028\\u2029]', 'g')

/** Control characters out, runs of space closed up, trimmed, cut at `max`. */
export function cleanPlaceText(v: unknown, max: number): string {
  if (typeof v !== 'string') return ''
  const flat = v.replace(CONTROL_CHARS, ' ').replace(/\s+/g, ' ').trim()
  return flat.length <= max ? flat : flat.slice(0, max).trimEnd()
}

/**
 * "West Bay St, Nassau, The Bahamas" reads "West Bay St, Nassau": every place we drive is in The Bahamas. Only the
 * country after the last comma goes: "Breezes Resort & Spa Bahamas" is a name, and keeps its word.
 */
export function withoutCountry(address: string): string {
  return address.replace(/(^|,)\s*(?:The )?Bahamas\s*$/i, '').trim()
}

/**
 * Name and address, said once: a street address picked from the list is its
 * own name ("12 Bay St" at "12 Bay St, Nassau"), and a resort's address often
 * repeats it.
 */
export function placeLine(name: string, address: string): string {
  const n = cleanPlaceText(name, 100)
  const a = cleanPlaceText(withoutCountry(address), 160)
  if (!n) return a
  if (!a) return n
  if (a.toLowerCase().startsWith(n.toLowerCase())) return a
  return `${n}, ${a}`.slice(0, 200)
}

/** "350 m" under a kilometre, "1.2 km" above it. */
export function distanceText(metres: number): string {
  const m = Math.max(0, Math.round(metres))
  if (m < 1000) return `${Math.max(10, Math.round(m / 10) * 10)} m`
  return `${(m / 1000).toFixed(1).replace(/\.0$/, '')} km`
}

/**
 * A saved cart line's place, checked for shape only (the server checks the
 * signature). Anything else is not a place, and the line carrying it is
 * dropped rather than kept as a ride to the hotel itself: that would send the
 * driver to the wrong door.
 */
export function isPlaceOnRide(v: unknown, destinationId: string): v is PlaceOnRide {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false
  const p = v as Record<string, unknown>
  return (
    typeof p.id === 'string' && PLACE_ID.test(p.id) &&
    typeof p.name === 'string' && p.name.length <= 100 &&
    typeof p.address === 'string' && p.address.length <= 160 &&
    typeof p.label === 'string' && p.label.length > 0 && p.label.length <= 200 &&
    typeof p.hotelId === 'string' && RATE_CARD_ID.test(p.hotelId) && p.hotelId === destinationId &&
    typeof p.hotelName === 'string' && p.hotelName.length <= 120 &&
    typeof p.distanceM === 'number' && Number.isFinite(p.distanceM) && p.distanceM >= 0 && p.distanceM <= PLACE_MAX_DISTANCE_M &&
    typeof p.token === 'string' && p.token.length > 0 && p.token.length <= 1200
  )
}

/**
 * The one sentence the checkout answers when it cannot confirm a place (the
 * signature, its age, or which hotel is nearest). The page knows it, and
 * offers the way back to the place search beside it.
 */
export const PLACE_STALE_MESSAGE =
  'Please find where you are staying again on the transfers page, so we can confirm its price.'

/** Where "find it again" goes: /transfers with the place search open. */
export const FIND_PLACE_HREF = '/transfers?find=1#quote'

/** "Priced as Breezes Bahamas, the nearest hotel on our list (1.2 km away)." */
export function pricedAsLine(p: Pick<PlaceOnRide, 'hotelName' | 'distanceM'>): string {
  return `Priced as ${p.hotelName}, the nearest hotel on our list (${distanceText(p.distanceM)} away).`
}
