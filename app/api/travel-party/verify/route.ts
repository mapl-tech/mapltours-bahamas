import { NextResponse, type NextRequest } from 'next/server'
import { createServiceClient } from '@/lib/supabase/service'
import { canSeeConfirmation } from '@/lib/confirm-proof-server'
import { getIp, rateLimit } from '@/lib/rate-limit'
import { sameSiteRequest } from '@/lib/same-site'
import { PARTY_COPY, bookingRef, partyCap, partyEmail, partyTripLines, refCode, type PartyUnlockedView } from '@/lib/travel-party'
import { PARTY_ACCESS_TTL_S, partyAccessCookie, partySecret, partyView, readPartyRows, signPartyAccess } from '@/lib/travel-party-server'

/**
 * The booking number and email check in front of the travel party (owner,
 * Nov 29 2026: "For safety and security, we can't have this. We need the
 * person to also enter the booking number and then enter the email so it can
 * be more secure.").
 *
 *   POST { bookingId, ref, email }
 *
 * In this order, so that nothing typed is ever compared for someone who may
 * not see the booking, and nothing about the booking is said before both match:
 *   1. our own pages only (JSON with our Origin), and only so often per address;
 *   2. the shape of what was typed (says nothing about any booking);
 *   3. this browser holds the booking's proof, or its owner is signed in
 *      (lib/confirm-proof-server canSeeConfirmation): the link, the browser
 *      that paid, or the account;
 *   4. only so many tries per booking, whoever makes them;
 *   5. the booking number AND the email it was booked with, answered with one
 *      identical refusal whichever was wrong;
 *   6. only then whether the booking is still paid.
 *
 * A match sets the HttpOnly access cookie for half an hour (lib/travel-party-
 * server hasPartyAccess) and answers what the page shows next. Nothing here
 * writes to a booking or sends an email.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const WINDOW_MS = 15 * 60_000
/** Tries per address in WINDOW_MS: a guest who mistypes a few times is never stopped. */
const PER_IP = 10
/** Tries per booking in WINDOW_MS, from anywhere: guessing someone's email stops here. */
const PER_BOOKING = 6

interface Answer {
  ok: boolean
  message: string
  /** Which field a shape problem is about, so the form can mark it. */
  field?: 'ref' | 'email'
  view?: PartyUnlockedView
}

const answer = (status: number, body: Answer) =>
  NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } })

type Booking = {
  id: string
  email: string | null
  user_id: string | null
  status: string
  booking_type: string | null
  booking_items: Parameters<typeof partyTripLines>[0] & Parameters<typeof partyCap>[0] | null
}

export async function POST(req: NextRequest) {
  if (!sameSiteRequest(req)) return answer(403, { ok: false, message: PARTY_COPY.notAllowed })
  if (rateLimit(getIp(req), { bucket: 'travel-party-verify', max: PER_IP, windowMs: WINDOW_MS })) {
    return answer(429, { ok: false, message: PARTY_COPY.tooMany })
  }

  const body = (await req.json().catch(() => null)) as { bookingId?: unknown; ref?: unknown; email?: unknown } | null
  const bookingId = typeof body?.bookingId === 'string' && UUID.test(body.bookingId) ? body.bookingId.toLowerCase() : null
  if (!bookingId) return answer(403, { ok: false, message: PARTY_COPY.notAllowed })
  const code = refCode(body?.ref)
  if (!code) {
    const typed = typeof body?.ref === 'string' && body.ref.trim() !== ''
    return answer(400, { ok: false, field: 'ref', message: typed ? PARTY_COPY.refInvalid : PARTY_COPY.refMissing })
  }
  const email = partyEmail(body?.email)
  if (!email) {
    const typed = typeof body?.email === 'string' && body.email.trim() !== ''
    return answer(400, { ok: false, field: 'email', message: typed ? PARTY_COPY.gateEmailInvalid : PARTY_COPY.gateEmailMissing })
  }

  const secret = partySecret()
  if (!secret) {
    console.error('[travel-party] verify: no signing key')
    return answer(500, { ok: false, message: PARTY_COPY.failed })
  }
  const svc = createServiceClient()
  const { data, error } = await svc
    .from('bookings')
    .select('id, email, user_id, status, booking_type, booking_items(item_type, title, destination, date, travelers, hotel, trip_type, passengers, arrival_at, departure_at)')
    .eq('id', bookingId)
    .maybeSingle()
  if (error) {
    console.error('[travel-party] verify: booking read failed', error.message)
    return answer(500, { ok: false, message: PARTY_COPY.failed })
  }
  const b = data as Booking | null
  // The same answer for "no such booking" and "not yours", before anything typed is compared.
  if (!b || !(await canSeeConfirmation({ id: b.id, email: b.email ?? null, user_id: b.user_id ?? null }))) {
    return answer(403, { ok: false, message: PARTY_COPY.notAllowed })
  }
  if (rateLimit(b.id, { bucket: 'travel-party-verify-booking', max: PER_BOOKING, windowMs: WINDOW_MS })) {
    return answer(429, { ok: false, message: PARTY_COPY.tooMany })
  }

  // Both are always compared, and either failing gives the same words.
  const refMatches = code === b.id.slice(0, 8).toUpperCase()
  const emailMatches = email === (b.email ?? '').trim().toLowerCase()
  if (!refMatches || !emailMatches) return answer(403, { ok: false, message: PARTY_COPY.mismatch })

  if (b.status === 'pending') return answer(409, { ok: false, message: PARTY_COPY.notPaid })
  if (b.status !== 'paid') return answer(409, { ok: false, message: PARTY_COPY.inactive })

  const items = b.booking_items ?? []
  const kind = b.booking_type === 'transfer' ? 'transfer' : 'tour'
  const rows = await readPartyRows(svc, b.id)
  const res = answer(200, {
    ok: true,
    message: PARTY_COPY.confirmed,
    view: {
      ref: bookingRef(b.id),
      kind,
      cap: partyCap(items),
      lines: partyTripLines(items, kind === 'transfer'),
      members: rows ? partyView(rows) : [],
    },
  })
  const expS = Math.floor(Date.now() / 1000) + PARTY_ACCESS_TTL_S
  res.cookies.set(partyAccessCookie(signPartyAccess(b.id, expS, secret), req.nextUrl.protocol === 'https:'))
  return res
}
