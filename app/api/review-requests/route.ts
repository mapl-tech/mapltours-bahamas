import { NextRequest, NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/service'
import {
  sendReviewRequest,
  REVIEW_BOOKING_SELECT,
  REVIEW_PAGE_URL,
  type ReviewRequestResult,
} from '@/lib/email/review-request'
import {
  reviewRequestBlockedReason,
  reviewRunOverBudget,
  REVIEW_STAMP_FILTER,
  REVIEW_WINDOW_DAYS,
} from '@/lib/review-request'

/**
 * Daily job: ask guests whose trip has finished to leave a review.
 *
 * Runs once a day from `netlify/functions/review-request-cron.mjs`. Each run
 * looks at paid bookings whose last leg finished between one and thirty days
 * ago and mails the ones that have not been asked. Everything that makes it
 * safe to run unattended lives in `lib/review-request.ts`: it will not ask
 * twice, will not ask before the trip is over, will not ask about a refunded
 * trip, and will not chase a month-old one.
 *
 * Daily rather than hourly, unlike the day-of job: there is no time-of-day
 * precision to hit here, and a guest asked at an arbitrary hour of the day
 * after is no worse off than one asked on the hour.
 *
 * One run sends at most a small batch and stops itself before Netlify's
 * 10-second cutoff (see reviewRunOverBudget); whatever it defers stays
 * unstamped for the next day's run.
 *
 * SAFETY: strictly additive. Reads bookings, writes only the single
 * `dispatch.review_request_sent` key. No money column, booking status, Stripe
 * call or webhook is touched on this path.
 *
 * Auth: shared secret via `?secret=` or `Authorization: Bearer`. Fails closed
 * when CRON_SECRET is unset.
 *
 * `?dry=1` reports exactly what it would send, and sends nothing.
 * `?bookingId=<uuid>` targets one booking, for an operator resend.
 * `?force=1` with a bookingId bypasses the already-asked stamp only.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

/**
 * Rows to consider per run. The scan excludes already-stamped rows server
 * side, so every slot holds a live candidate: paid-but-future trips occupy
 * slots only until their trip finishes and they are asked (audit 2026-08-22).
 */
const BATCH = 200

export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    return NextResponse.json({ error: 'CRON_SECRET not set' }, { status: 500 })
  }
  const provided =
    request.nextUrl.searchParams.get('secret') ??
    (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (provided !== secret) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const dry = request.nextUrl.searchParams.get('dry') === '1'
  const force = request.nextUrl.searchParams.get('force') === '1'
  const bookingId = request.nextUrl.searchParams.get('bookingId')
  const svc = createServiceClient()

  let query = svc
    .from('bookings')
    .select(REVIEW_BOOKING_SELECT)
    .eq('status', 'paid')
    .limit(BATCH)

  if (bookingId) {
    query = svc.from('bookings').select(REVIEW_BOOKING_SELECT).eq('id', bookingId).limit(1)
  } else {
    // Cheap prefilter. The real decision is reviewRequestBlockedReason, which
    // reads the actual leg times; this only keeps the scan small. Paid dates
    // are a proxy for trip dates, so the window is generous on both sides.
    //
    // Already-asked rows are excluded SERVER-SIDE, not only by the JS
    // already_asked rule. This window is the newest BATCH rows by paid_at;
    // with stamped rows left in it every one displaced a candidate, so once
    // lifetime volume passed BATCH an advance-purchase booking (paid months
    // before its trip) fell out of the window before its review came due and
    // was never scanned again, while the run reported ok (audit 2026-08-22).
    // `dispatch->review_request_sent IS NULL` is true exactly when the key is
    // absent, i.e. never asked.
    const since = new Date(Date.now() - (REVIEW_WINDOW_DAYS + 400) * 24 * 3_600_000).toISOString()
    query = query
      .is(REVIEW_STAMP_FILTER, null)
      .gte('paid_at', since)
      .order('paid_at', { ascending: false })
  }

  const { data: rows, error } = await query
  if (error) {
    return NextResponse.json({ error: 'query failed', detail: error.message }, { status: 500 })
  }

  const results: ReviewRequestResult[] = []
  const considered: { bookingId: string; reason: string }[] = []
  const startedAt = Date.now()
  let sends = 0
  // Due rows this run had no budget left for. They are untouched and
  // unstamped, so the next daily run picks them up; non-zero here means a
  // backlog is draining, not mail lost.
  let deferred = 0

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const b of (rows ?? []) as any[]) {
    const blocked = reviewRequestBlockedReason(b)
    if (blocked && !(force && bookingId && blocked === 'already_asked')) {
      considered.push({ bookingId: b.id, reason: blocked })
      continue
    }
    // Stop before the platform stops us. A synchronous Netlify function is
    // cut off at 10 seconds (measured in app/api/abandoned-cart/route.ts),
    // and a kill here lands inside sendReviewRequest's claim-then-send
    // window: the stamp commits with no email behind it, and every later run
    // reads it as already_asked, dropping that guest permanently. Dry runs
    // spend the same budget so they report what a real run would do
    // (audit 2026-08-22).
    if (reviewRunOverBudget(sends, Date.now() - startedAt)) {
      deferred += 1
      continue
    }
    sends += 1
    if (dry) {
      results.push({ ok: true, bookingId: b.id, sentTo: `${b.email} (dry run, not sent)` })
      continue
    }
    results.push(await sendReviewRequest(svc, b, { force: force && !!bookingId }))
  }

  const sent = results.filter((r) => r.ok).length
  const failed = results.filter((r) => !r.ok && r.error)
  if (failed.length) console.error('[review-requests] some sends failed', failed)

  return NextResponse.json({
    ok: true,
    dry,
    // Whether REVIEW_URL reached this deploy: without it every send is skipped as no_review_page, which a dry run,
    // never calling the sender, would not show.
    reviewPage: REVIEW_PAGE_URL !== null,
    scanned: (rows ?? []).length,
    sent,
    deferred,
    results,
    // Only useful when debugging why nothing went out.
    ...(dry ? { considered } : {}),
  })
}
