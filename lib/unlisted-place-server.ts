import 'server-only'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { getDestination, getTransferPrice } from '@/lib/airport-transfers'
import pointsFile from '@/lib/transfer-points.json'
import { PLACE_MAX_DISTANCE_M, PLACE_STALE_MESSAGE, cleanPlaceText, placeLine, withoutCountry } from '@/lib/unlisted-place'
import { roadIslandOf, type RoadIsland } from '@/lib/road-islands'

/**
 * Pricing a place that is not on the rate card as the nearest hotel that is
 * (lib/unlisted-place has the owner's words). Server only: the hotel points,
 * the secret and the signature never reach the browser.
 *
 * How a place reaches a checkout:
 *   1. /api/places/quote asks Google where the place the guest picked is,
 *      finds the nearest hotel we price (`placeVerdict`) and, within 3 km,
 *      signs what Google said (`signPlaceClaim`): the place id, its name and
 *      address, and its coordinates, valid 30 days (as long as Google's terms
 *      let anyone keep a place's coordinates).
 *   2. The cart line is an ordinary ride to that hotel, carrying the signature.
 *   3. /api/transfers/checkout prices the hotel exactly as it prices any ride,
 *      then `verifyPlaceForRide` checks the signature and works the nearest
 *      hotel out AGAIN from the signed coordinates. Only when it is the very
 *      hotel being priced does the booking name the place; otherwise the
 *      request is refused and nothing is booked.
 *
 * So a guest can change where they are staying only by asking Google again,
 * and the price can never come from anything but the rate card.
 */

/** Rows of the card a place is never priced as, each with why. They are still booked from the list at their own fare. */
export const NOT_A_PRICE_REFERENCE: Record<string, string> = {
  'nassau-cruise-port': 'A pier, not a hotel: a guesthouse beside it is priced as its neighbours Downtown.',
}

/**
 * A box around The Bahamas, a little wider than the country. Its west edge
 * reaches the Florida coast, so Google's own country (the place's "BS",
 * lib/places-lookup) is the check that keeps a place in the country; the box
 * only stops a coordinate from anywhere else. Whether a car can reach it is
 * lib/road-islands' to say.
 */
export const COUNTRY_BOX = { minLat: 20.7, maxLat: 27.5, minLng: -80.6, maxLng: -72.6 }

export function inCountryBox(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= COUNTRY_BOX.minLat && lat <= COUNTRY_BOX.maxLat && lng >= COUNTRY_BOX.minLng && lng <= COUNTRY_BOX.maxLng
}

const POINTS: Record<string, number[]> = pointsFile.points

export interface PriceReference {
  id: string
  lat: number
  lng: number
  /** The airport the row's rides meet: a place is priced from the airport the guest chose. */
  airport: string
  /** The island it is on: a place is priced as a hotel on its own side of the harbour. */
  island: RoadIsland
}

/**
 * The hotels a place may be priced as: a checked point (lib/transfer-points,
 * a pair of finite numbers on an island we drive to), a fare, and not an area row.
 */
export const PRICE_REFERENCES: PriceReference[] = Object.entries(POINTS)
  .filter(([id, p]) =>
    Array.isArray(p) && p.length === 2 && inCountryBox(p[0], p[1]) &&
    !id.endsWith('-other') && !(id in NOT_A_PRICE_REFERENCE) &&
    !!getDestination(id) && getTransferPrice(id, 'one_way') !== null)
  .flatMap(([id, p]) => {
    const island = roadIslandOf(p[0], p[1])
    return island ? [{ id, lat: p[0], lng: p[1], airport: getDestination(id)!.airport, island }] : []
  })

/** Metres along the ground between two points (mean Earth radius). */
export function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * The nearest hotel we price on the place's own island, however far, or null
 * for a place no car can reach (lib/road-islands). Two at the same spot (one
 * resort mapped once) go to the dearer fare, then the id, so the answer never
 * depends on the order of a file.
 */
export function nearestReference(lat: number, lng: number, airport?: string | null): { id: string; distanceM: number } | null {
  const island = roadIslandOf(lat, lng)
  if (!island) return null
  let best: { id: string; distanceM: number; fare: number } | null = null
  for (const r of PRICE_REFERENCES) {
    if (r.island !== island) continue
    if (airport && r.airport !== airport) continue
    const distanceM = Math.round(metresBetween({ lat, lng }, r))
    const fare = getTransferPrice(r.id, 'one_way') ?? 0
    if (
      !best ||
      distanceM < best.distanceM ||
      (distanceM === best.distanceM && (fare > best.fare || (fare === best.fare && r.id < best.id)))
    ) {
      best = { id: r.id, distanceM, fare }
    }
  }
  return best && { id: best.id, distanceM: best.distanceM }
}

export type PlaceVerdict =
  | { kind: 'priced'; hotelId: string; distanceM: number }
  | { kind: 'too_far'; nearestId: string | null; distanceM: number | null }

/** Priced as the nearest hotel when it is within PLACE_MAX_DISTANCE_M; otherwise by hand. */
export function placeVerdict(lat: number, lng: number, airport?: string | null): PlaceVerdict {
  const near = nearestReference(lat, lng, airport)
  if (near && near.distanceM <= PLACE_MAX_DISTANCE_M) return { kind: 'priced', hotelId: near.id, distanceM: near.distanceM }
  return { kind: 'too_far', nearestId: near?.id ?? null, distanceM: near?.distanceM ?? null }
}

/* ── The signature ───────────────────────────────────────────────────── */

/** What the quote route signs: what Google said about the place, and until when. */
export interface PlaceClaim {
  v: 1
  /** Google place id. */
  p: string
  /** Latitude and longitude, five decimals (about a metre). */
  la: number
  lo: number
  /** Name and address as Google gave them (cleaned, cut). */
  n: string
  a: string
  /** Expiry, Unix seconds. */
  x: number
}

const CLAIM_PREFIX = 'unlisted-place:v1:'
/** As long as Google's terms allow a place's coordinates to be kept. */
export const PLACE_CLAIM_TTL_S = 30 * 24 * 3600
const PLACE_ID = /^[A-Za-z0-9_-]{10,300}$/
const B64URL = /^[A-Za-z0-9_-]+$/
/** The cart reminders' key (or the mention or trip-tips key), under this module's own prefix: no new environment variable. */
export function placeSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const s = env.CART_REMINDER_SECRET || env.MENTIONS_SECRET || env.TRIP_TIPS_SECRET
  return s && s.length >= 16 ? s : null
}

function mac(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(CLAIM_PREFIX + payload).digest('base64url')
}

export function signPlaceClaim(claim: PlaceClaim, secret: string): string {
  const payload = Buffer.from(JSON.stringify(claim)).toString('base64url')
  return `${payload}.${mac(payload, secret)}`
}

/** The claim inside a token, when the signature is ours, the shape is right and it has not expired; else null. */
export function readPlaceClaim(token: unknown, secret: string, nowMs: number): PlaceClaim | null {
  if (typeof token !== 'string' || token.length > 1200) return null
  const parts = token.split('.')
  if (parts.length !== 2 || !B64URL.test(parts[0]) || !B64URL.test(parts[1])) return null
  const want = Buffer.from(mac(parts[0], secret))
  const got = Buffer.from(parts[1])
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null
  let c: unknown
  try { c = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) } catch { return null }
  if (!c || typeof c !== 'object' || Array.isArray(c)) return null
  const k = c as Record<string, unknown>
  const nowS = Math.floor(nowMs / 1000)
  if (
    k.v !== 1 ||
    typeof k.p !== 'string' || !PLACE_ID.test(k.p) ||
    typeof k.la !== 'number' || typeof k.lo !== 'number' || !inCountryBox(k.la, k.lo) ||
    typeof k.n !== 'string' || k.n.length > 100 ||
    typeof k.a !== 'string' || k.a.length > 160 ||
    (k.n.trim() === '' && k.a.trim() === '') ||
    typeof k.x !== 'number' || !Number.isInteger(k.x) || k.x <= nowS || k.x > nowS + PLACE_CLAIM_TTL_S + 60
  ) return null
  return { v: 1, p: k.p, la: k.la, lo: k.lo, n: k.n, a: k.a, x: k.x }
}

/* ── The quote ───────────────────────────────────────────────────────── */

/** What Google said about the place the guest picked. */
export interface GooglePlace {
  id: string
  name: string
  address: string
  lat: number
  lng: number
}

export type PlaceQuote =
  | {
      kind: 'priced'
      place: { id: string; name: string; address: string; label: string }
      hotel: { id: string; name: string }
      distanceM: number
      token: string
    }
  | {
      kind: 'too_far'
      place: { name: string; address: string; label: string }
      nearest: { name: string; distanceM: number } | null
    }

/** Price a place Google found, and sign it when it is priced. Null when it is not in the country or not usable. */
export function quotePlace(g: GooglePlace, secret: string, nowMs: number, airport?: string | null): PlaceQuote | null {
  if (!PLACE_ID.test(g.id) || !inCountryBox(g.lat, g.lng)) return null
  const name = cleanPlaceText(g.name, 100)
  const address = cleanPlaceText(withoutCountry(g.address), 160)
  if (!name && !address) return null
  const label = placeLine(name, address)
  // Judged once, from the rounded point that is signed and that the checkout
  // judges again. Two hotels the same distance off swap places within a metre,
  // so judging the exact point too left such an address with no price.
  const la = Math.round(g.lat * 1e5) / 1e5
  const lo = Math.round(g.lng * 1e5) / 1e5
  const verdict = placeVerdict(la, lo, airport)
  if (verdict.kind === 'too_far') {
    const near = verdict.nearestId ? getDestination(verdict.nearestId) : undefined
    return {
      kind: 'too_far',
      place: { name, address, label },
      nearest: near && verdict.distanceM != null ? { name: near.name, distanceM: verdict.distanceM } : null,
    }
  }
  const hotel = getDestination(verdict.hotelId)
  if (!hotel) return null
  const claim: PlaceClaim = {
    v: 1,
    p: g.id,
    la,
    lo,
    n: name,
    a: address,
    x: Math.floor(nowMs / 1000) + PLACE_CLAIM_TTL_S,
  }
  return {
    kind: 'priced',
    place: { id: g.id, name, address, label },
    hotel: { id: hotel.id, name: hotel.name },
    distanceM: verdict.distanceM,
    token: signPlaceClaim(claim, secret),
  }
}

/* ── The checkout's check ────────────────────────────────────────────── */

export interface VerifiedPlace {
  id: string
  name: string
  address: string
  label: string
  hotelId: string
  distanceM: number
}

/**
 * A ride's `place` as the checkout received it. It must be exactly
 * `{ token }`, signed by us, unexpired, and the nearest hotel to the signed
 * coordinates must be the very hotel this line is priced as. Anything else
 * is refused, and the request books nothing.
 */
export function verifyPlaceForRide(
  input: unknown,
  destinationId: string,
  nowMs: number,
  env: NodeJS.ProcessEnv = process.env,
): { ok: true; place: VerifiedPlace } | { ok: false; message: string } {
  const stale = { ok: false as const, message: PLACE_STALE_MESSAGE }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return stale
  const keys = Object.keys(input)
  if (keys.length !== 1 || keys[0] !== 'token') return stale
  const secret = placeSecret(env)
  if (!secret) return stale
  const claim = readPlaceClaim((input as { token: unknown }).token, secret, nowMs)
  if (!claim) return stale
  // From the priced row's own airport, as the quote was.
  const verdict = placeVerdict(claim.la, claim.lo, getDestination(destinationId)?.airport)
  if (verdict.kind !== 'priced' || verdict.hotelId !== destinationId) return stale
  const label = placeLine(claim.n, claim.a)
  if (!label) return stale
  return {
    ok: true,
    place: { id: claim.p, name: claim.n, address: claim.a, label, hotelId: verdict.hotelId, distanceM: verdict.distanceM },
  }
}
