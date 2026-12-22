import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { sendRefundDeclinedEmail } from '@/lib/email/cancellation'
import { REFUND_COLUMNS, finishRefund, type RefundRow } from '@/lib/refund-finish'

/**
 * Admin decision on a pending cancellation request.
 *
 *   POST { action: 'approve' }                  refund via Stripe, cancel the trip
 *   POST { action: 'decline', reason?: string } refuse, booking stays live
 *
 * This is the ONLY route that moves money. The traveler-facing cancel route
 * merely lodges a request.
 *
 * SAFETY: verifies the caller is an admin (session -> admins allowlist)
 * before touching the service-role client, matching /api/admin/dispatch.
 *
 * The amount paid out is the figure QUOTED AT REQUEST TIME and stored on the
 * row. It is not recomputed here: by the time an admin looks, the 48-hour
 * window has often closed, and re-quoting would zero out a request that was
 * perfectly valid when the traveler made it.
 *
 * Approving is one write, then everything the refund owes (lib/refund-finish).
 * If that is cut off half-way, pressing Approve again carries on from where it
 * stopped, and the job that finishes things does the same on its own
 * (lib/unfinished): it used to answer "not awaiting a decision" to a booking
 * whose money had never been sent.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)

interface PendingRow extends RefundRow {
  refund_quoted_amount: number | string | null
  refund_quoted_admin_charge: number | string | null
}

/** What the office is told about a request with nothing left to decide: the job may have finished it since the page was opened. */
function decidedWords(b: PendingRow): string {
  if (b.refund_state === 'approved') return 'This refund was approved already, and the money is on its way back. Reload the page to see it.'
  if (b.refund_state === 'declined') return 'This request was declined already, and the trip is still on. Reload the page to see it.'
  return 'Nobody has asked for a refund on this booking.'
}

export async function POST(req: Request, { params }: { params: { id: string } }) {
  // 1) Auth: must be a signed-in admin.
  const session = createClient()
  const { data: { user } } = await session.auth.getUser()
  if (!user) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })

  const svc = createServiceClient()
  const { data: adminRow } = await svc
    .from('admins').select('user_id').eq('user_id', user.id).maybeSingle()
  if (!adminRow) return NextResponse.json({ error: 'forbidden' }, { status: 403 })

  // 2) Parse the decision.
  let body: { action?: string; reason?: string }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'invalid_body' }, { status: 400 })
  }
  const action = body.action
  if (action !== 'approve' && action !== 'decline') {
    return NextResponse.json({ error: 'action must be approve or decline' }, { status: 400 })
  }

  // 3) Load the pending request.
  const { data, error } = await svc
    .from('bookings')
    .select(`${REFUND_COLUMNS}, refund_quoted_amount, refund_quoted_admin_charge`)
    .eq('id', params.id)
    .maybeSingle()
  if (error) return NextResponse.json({ error: 'lookup_failed', message: 'The database did not answer, so nothing was changed. Try again.' }, { status: 500 })
  if (!data) return NextResponse.json({ error: 'not_found' }, { status: 404 })

  const booking = data as unknown as PendingRow
  // Approved already, and cut off before it was finished.
  const resume = action === 'approve' && booking.refund_state === 'approved' && booking.status === 'refunded'
    && !!booking.refund_decided_by && !booking.refund_settled_at
  if (resume) return finish(booking, true)
  if (booking.refund_state !== 'requested') {
    return NextResponse.json({ error: 'not_pending', message: decidedWords(booking) }, { status: 409 })
  }

  const decidedAt = new Date().toISOString()

  // ── Decline: no money moves, the trip stays live. ──
  if (action === 'decline') {
    const { data: declined, error: declineErr } = await svc
      .from('bookings')
      .update({
        refund_state: 'declined',
        refund_decided_at: decidedAt,
        refund_decided_by: user.id,
        refund_decline_reason: (body.reason ?? '').slice(0, 500) || null,
      })
      .eq('id', booking.id)
      .eq('refund_state', 'requested')
      .select('id')
    if (declineErr || !declined?.length) {
      return NextResponse.json({ error: 'decline_failed', message: 'The database did not answer. Reload the page: if the request is still waiting there, decline it again.' }, { status: 500 })
    }
    const emails = await sendRefundDeclinedEmail(booking.id, body.reason ?? null)
    return NextResponse.json({ ok: true, state: 'declined', emails })
  }

  // ── Approve: refund the stored quote. ──
  const quotedAmount = Number(booking.refund_quoted_amount)
  if (!Number.isFinite(quotedAmount) || quotedAmount <= 0) {
    return NextResponse.json(
      { error: 'no_quote', message: 'This request has no stored refund amount. Refund manually in Stripe.' },
      { status: 409 },
    )
  }
  const refundCents = Math.round(quotedAmount * 100)

  // A refund has two halves: cash back through Stripe, and gift-card value
  // back onto the card. The stored split is authoritative; older rows quoted
  // before gift cards existed fall back to "all cash", which is what they were.
  const giftRefundCents = Math.round(Number(booking.refund_quoted_gift ?? 0) * 100)
  const cashRefundCents = booking.refund_quoted_cash != null
    ? Math.round(Number(booking.refund_quoted_cash) * 100)
    : refundCents - (Number.isFinite(giftRefundCents) ? giftRefundCents : 0)

  // The cap is what Stripe actually CAPTURED, not the cart total. total_paid
  // includes any gift-funded portion that never touched a payment card, so
  // capping on it would let us ask Stripe for more than it took.
  const grossCents = Math.round(Number(booking.total_paid) * 100)
  const giftFundedCents = Math.round(Number(booking.gift_card_amount ?? 0) * 100)
  const storedCapturedCents = Math.max(0, grossCents - (Number.isFinite(giftFundedCents) ? giftFundedCents : 0))

  // Ask STRIPE what is still refundable rather than trusting stored columns.
  // A goodwill refund issued by hand in the Dashboard never reduces any
  // column here, so capping on stored values alone let the full policy
  // refund go out on top of it and paid out more than was ever captured.
  let refundableCents = storedCapturedCents
  /** Gone back on this payment already, by hand. */
  let backCents = 0
  if (booking.stripe_payment_id) {
    try {
      const pi = await stripe.paymentIntents.retrieve(booking.stripe_payment_id, { expand: ['latest_charge'] })
      const charge = pi.latest_charge as Stripe.Charge | null
      if (charge && typeof charge === 'object') {
        backCents = charge.amount_refunded ?? 0
        refundableCents = Math.max(0, (charge.amount_captured ?? 0) - backCents)
      }
    } catch (err) {
      // Cannot prove what is refundable, so refuse rather than guess: an
      // over-refund is unrecoverable, a retry is free.
      console.error('[admin-refund] could not read live charge state', booking.id, err instanceof Error ? err.message : err)
      return NextResponse.json(
        { error: 'charge_state_unavailable', message: 'Could not confirm the refundable amount with Stripe. Try again.' },
        { status: 503 },
      )
    }
  }

  // Refunded by hand in the Stripe Dashboard, all that was owed or more: there
  // is nothing left to send, and everything else this owes still is. It used to
  // answer "only $18.00 is still refundable" at every press, and the request
  // could never be closed: the trip stayed on, and nobody was told (Dec 21 2026).
  const byHand = cashRefundCents > 0 && backCents >= cashRefundCents
  if (!byHand && cashRefundCents > Math.min(storedCapturedCents, refundableCents)) {
    const usd = (c: number) => `$${(c / 100).toFixed(2)}`
    return NextResponse.json(
      {
        error: 'quote_exceeds_payment',
        message: backCents > 0
          ? `Stripe has already sent ${usd(backCents)} back on this payment, and this refund is ${usd(cashRefundCents)}. Refund the other ${usd(cashRefundCents - backCents)} in the Stripe Dashboard, then press Approve again: it finishes the rest.`
          : `This refund is ${usd(cashRefundCents)} and only ${usd(Math.min(storedCapturedCents, refundableCents))} was paid by card. Refund it by hand in the Stripe Dashboard, then press Approve again.`,
      },
      { status: 409 },
    )
  }
  // What went back is what is recorded, and what the guest is told.
  const sentCents = byHand ? Math.min(backCents, storedCapturedCents) + (Number.isFinite(giftRefundCents) ? giftRefundCents : 0) : refundCents

  // Only a refund that owes cash needs a PaymentIntent. A booking paid for
  // entirely with a gift card legitimately has none.
  if (cashRefundCents > 0 && !booking.stripe_payment_id) {
    return NextResponse.json({ error: 'no_payment_reference' }, { status: 409 })
  }

  // CLAIM before calling Stripe, same pattern as the rest of the money code:
  // two admins clicking approve at once must not refund twice.
  const { data: claimed, error: claimErr } = await svc
    .from('bookings')
    .update({
      status: 'refunded',
      refund_state: 'approved',
      refund_decided_at: decidedAt,
      refund_decided_by: user.id,
      refunded_at: decidedAt,
      refund_amount: sentCents / 100,
      ...(byHand ? { refund_quoted_cash: Math.min(backCents, storedCapturedCents) / 100 } : {}),
      admin_charge: Math.max(0, grossCents - sentCents) / 100,
    })
    .eq('id', booking.id)
    .eq('refund_state', 'requested')
    .select('id')

  if (claimErr) {
    console.error('[admin-refund] claim failed', booking.id, claimErr.message)
    return NextResponse.json({ error: 'claim_failed', message: 'The database did not answer. Press Approve again: it carries on from where it stopped, and nothing is paid twice.' }, { status: 500 })
  }
  if (!claimed?.length) {
    return NextResponse.json({ error: 'already_decided', message: 'Somebody decided this one a moment ago. Reload the page to see how.' }, { status: 409 })
  }

  return finish({
    ...booking, status: 'refunded', refund_state: 'approved', refund_decided_at: decidedAt, refund_decided_by: user.id, refund_amount: sentCents / 100,
    ...(byHand ? { refund_quoted_cash: Math.min(backCents, storedCapturedCents) / 100 } : {}),
  }, byHand)

  /** Everything the decision owes, and what the office is told about it. */
  async function finish(row: PendingRow, again: boolean) {
    const out = await finishRefund(svc, stripe, row, { again })
    if (out.state === 'refused') {
      return NextResponse.json({ error: 'refund_failed', message: 'Stripe refused the refund. The request has been left pending.' }, { status: 502 })
    }
    if (out.state === 'unknown') {
      return NextResponse.json(
        {
          error: 'refund_state_unknown',
          message: out.back
            ? `Stripe would not send it: $${(out.back / 100).toFixed(2)} has gone back on this payment already, by hand. The booking has been left cancelled. Refund the rest in the Stripe Dashboard, and it finishes by itself within fifteen minutes.`
            : 'Could not confirm with Stripe whether the refund went through. The booking has been left cancelled. Stripe is asked again every fifteen minutes, and you will be emailed if it still cannot be settled.',
        },
        { status: 502 },
      )
    }
    if (out.state === 'gift_owed') {
      return NextResponse.json(
        {
          error: 'gift_credit_failed',
          message: `Cash refund of $${(out.cashCents / 100).toFixed(2)} succeeded, but $${(out.giftCents / 100).toFixed(2)} of gift-card credit has not landed yet. It is tried again every fifteen minutes, and you will be emailed if it still cannot.`,
          cashRefunded: true,
          refundId: out.refundId,
          giftCreditOwedCents: out.giftCents,
        },
        { status: 500 },
      )
    }
    return NextResponse.json({
      ok: true,
      state: 'approved',
      refundId: out.refundId,
      refundCents: out.cashCents + out.giftCents,
      cashRefundCents: out.cashCents,
      giftRefundCents: out.giftCents,
      currency: row.currency ?? 'usd',
      emails: out.emails,
    })
  }
}
