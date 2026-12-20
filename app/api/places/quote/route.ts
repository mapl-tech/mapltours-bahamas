import { isAirportCode } from '@/lib/airports'
import { NextResponse } from 'next/server'
import { rateLimit, getIp } from '@/lib/rate-limit'
import { sameSiteRequest } from '@/lib/same-site'
import { GOOGLE_PLACE_ID, SESSION_TOKEN, lookupPlace } from '@/lib/places-lookup'
import { inCountryBox, placeSecret, quotePlace } from '@/lib/unlisted-place-server'

/**
 * The fare for a place the guest picked from the Google list on /transfers:
 * which hotel we price it as, how far that is, and our signature over where
 * the place is (lib/unlisted-place-server). The page then books an ordinary
 * ride to that hotel carrying the signature, and the checkout checks it
 * again. Read-only: nothing is booked, priced for payment or stored here.
 *
 * Answers, by `kind`:
 *   priced     the place, the hotel it is priced as, the distance, the token
 *   too_far    more than 3 km from every hotel we price: the page offers the
 *              hand-priced request
 *   outside    Google places it outside The Bahamas
 *   unpriced   Google's answer could not be used
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const json = (status: number, body: unknown) =>
  NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } })

export async function POST(request: Request) {
  if (!sameSiteRequest(request)) return json(403, { error: 'forbidden' })
  if (rateLimit(getIp(request), { windowMs: 60_000, max: 20, bucket: 'places-quote' })) return json(429, { error: 'rate_limited' })
  const body = (await request.json().catch(() => null)) as { placeId?: unknown; session?: unknown; airport?: unknown } | null
  // The airport the guest flies into: the place is priced as the nearest hotel served from it.
  // Required: every hotel has a row per airport it is sold from, all at one point, and without
  // the airport the nearest would be whichever row the tie rule picks (the dearest), not the
  // guest's. Refused before Google is asked, so a bad request costs nothing.
  const airport = isAirportCode(body?.airport) ? body.airport : null
  const placeId = typeof body?.placeId === 'string' ? body.placeId : ''
  const session = typeof body?.session === 'string' && SESSION_TOKEN.test(body.session) ? body.session : null
  if (!airport || !GOOGLE_PLACE_ID.test(placeId)) return json(400, { error: 'invalid' })
  const secret = placeSecret()
  if (!secret) return json(503, { error: 'unavailable' })
  const r = await lookupPlace(placeId, session)
  if ('error' in r) return json(r.error === 'unconfigured' ? 503 : 502, { error: 'unavailable' })
  if ('outside' in r || !inCountryBox(r.place.lat, r.place.lng)) return json(200, { kind: 'outside' })
  const quote = quotePlace(r.place, secret, Date.now(), airport)
  if (!quote) return json(200, { kind: 'unpriced' })
  return json(200, quote)
}
