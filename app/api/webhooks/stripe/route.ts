import { isGiftPaymentKind } from '@/lib/gift-cards'
import { isUuid } from '@/lib/uuid'
import { NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createServiceClient } from '@/lib/supabase/service'
import { defaultDriverColumns } from '@/lib/default-driver'
import { reportServerPurchase } from '@/lib/ga4-server'
import { reportMetaPurchase } from '@/lib/meta-capi'
import { syncBookingToCalendar } from '@/lib/google-calendar'
import { activateGiftCard } from '@/lib/gift-activation'
import { settleGiftClaim, releaseGiftClaim } from '@/lib/gift-redemption'
import { consumeCoupon } from '@/lib/coupon-redemption'
import { sendEmail, operatorAlertRecipients } from '@/lib/email/send'
import { maybeSendOperatorAlert, maybeSendTravelerConfirmation, resolveOpsRecipients, type BookingItemRow, type BookingRow } from '@/lib/email/booking'
import { REFUND_COLUMNS, finishRefund, type RefundRow } from '@/lib/refund-finish'
import { refundSplit, toCents } from '@/lib/refund-split'
import { earliestServiceStart } from '@/lib/booking-window'
import { PAYMENT_SITE } from '@/lib/payment-labels'
import OpsAlert, { type OpsAlertProps } from '@/emails/OpsAlert'

/**
 * Stripe webhook, single source of truth for payment status.
 *
 * The client-side `onPaymentSuccess` is only an optimistic UI cue. The flip
 * from 'pending' → 'paid', the confirmation email, and the ops notification
 * all happen HERE so a closed browser / failed redirect can't leave a paid
 * cart unfulfilled.
 *
 * Configure in Stripe dashboard → Developers → Webhooks:
 *   Endpoint URL: https://<this site's domain>/api/webhooks/stripe
 *   Events:
 *     - payment_intent.succeeded
 *     - payment_intent.payment_failed
 *     - payment_intent.canceled
 *     - charge.refunded        (full refunds release the trip: -> 'refunded')
 *   Copy the "Signing secret" → STRIPE_WEBHOOK_SECRET env var.
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)

export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  if (!secret) {
    console.error('[stripe-webhook] STRIPE_WEBHOOK_SECRET not configured')
    return NextResponse.json({ error: 'webhook_not_configured' }, { status: 500 })
  }

  const sig = req.headers.get('stripe-signature')
  if (!sig) return NextResponse.json({ error: 'missing_signature' }, { status: 400 })

  const raw = await req.text()

  let event: Stripe.Event
  try {
    event = stripe.webhooks.constructEvent(raw, sig, secret)
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'verification_failed'
    console.warn('[stripe-webhook] signature verification failed', msg)
    return NextResponse.json({ error: 'invalid_signature' }, { status: 400 })
  }

  try {
    switch (event.type) {
      case 'payment_intent.succeeded':
        await handlePaymentSucceeded(event.data.object as Stripe.PaymentIntent)
        break
      case 'payment_intent.payment_failed':
        await handlePaymentFailed(event.data.object as Stripe.PaymentIntent)
        break
      case 'payment_intent.canceled':
        await handlePaymentCanceled(event.data.object as Stripe.PaymentIntent)
        break
      case 'charge.refunded':
        await handleChargeRefunded(event.data.object as Stripe.Charge)
        break
      default:
        // Ignore unsubscribed events; keep Stripe happy with 200.
        break
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'handler_error'
    console.error('[stripe-webhook] handler threw', event.type, msg)
    // Return 500 so Stripe retries. Idempotency in the handlers makes retries safe.
    return NextResponse.json({ error: msg }, { status: 500 })
  }

  return NextResponse.json({ received: true })
}

/**
 * Load booking + line items for a PaymentIntent.
 *
 * Adversarial-review fix: the previous implementation swallowed Supabase
 * lookup errors and returned `booking: null`, which the success handler
 * treated identically to an unknown booking. That meant a transient DB
 * outage during webhook processing caused us to acknowledge a paid charge
 * without flipping the booking row, fulfillment dropped on the floor.
 *
 * Now: lookup errors throw (so the top-level handler returns 500 and
 * Stripe retries), and we use `pi.metadata.booking_id` as a recovery path
 * if the `stripe_payment_id` column was never written (e.g., the PI
 * attach update failed mid-flight in the checkout API).
 *
 * `carry` writes that payment onto a booking that carries none, never over
 * another. A payment that has been canceled is not one to carry
 * (handlePaymentCanceled).
 */
async function loadBooking(pi: Stripe.PaymentIntent, opts: { carry: boolean } = { carry: true }) {
  const supabase = createServiceClient()

  // Primary lookup, by stripe_payment_id.
  const { data: byPi, error: byPiErr } = await supabase
    .from('bookings')
    .select('*')
    .eq('stripe_payment_id', pi.id)
    .maybeSingle()

  if (byPiErr) {
    // Schema/database failure, fail closed so Stripe retries.
    console.error('[stripe-webhook] booking lookup by stripe_payment_id failed', byPiErr)
    throw new Error(`booking lookup failed: ${byPiErr.message}`)
  }

  let booking = byPi as BookingRow | null

  // Fallback: pi.metadata.booking_id. Covers the orphan case where checkout
  // created the PI but the attach update never persisted.
  if (!booking) {
    // Only a UUID can be one of our bookings (lib/uuid). The account may be
    // shared with a sister site, so this metadata may have been written by
    // anyone, and Postgres errors on a uuid compared with any
    // other text, which used to answer Stripe 500 for an event that is simply
    // not ours.
    const metaId = isUuid(pi.metadata?.booking_id) ? pi.metadata.booking_id : null
    if (metaId) {
      const { data: byMeta, error: byMetaErr } = await supabase
        .from('bookings')
        .select('*')
        .eq('id', metaId)
        .maybeSingle()
      if (byMetaErr) {
        console.error('[stripe-webhook] booking lookup by metadata.booking_id failed', byMetaErr)
        throw new Error(`booking metadata lookup failed: ${byMetaErr.message}`)
      }
      if (byMeta) {
        booking = byMeta as BookingRow
        // Heal the orphan: stamp the PI id onto the row so future webhook
        // deliveries take the fast path.
        if (!booking.stripe_payment_id && opts.carry) {
          // Read above and written here: in between, the guest's next tap can
          // have given it another payment, and that one stays.
          const { data: healed, error: healErr } = await supabase
            .from('bookings')
            .update({ stripe_payment_id: pi.id })
            .eq('id', booking.id)
            .is('stripe_payment_id', null)
            .select('stripe_payment_id')
          if (healErr) throw new Error(`payment not written onto its booking: ${healErr.message}`)
          if (healed?.length) booking.stripe_payment_id = pi.id
          else {
            const { data: now, error: nowErr } = await supabase.from('bookings').select('*').eq('id', booking.id).maybeSingle()
            if (nowErr || !now) throw new Error(`booking re-read failed: ${nowErr?.message ?? 'it is gone'}`)
            booking = now as BookingRow
          }
        }
      }
    }
  }

  if (!booking) {
    return { supabase, booking: null, items: [] as BookingItemRow[] }
  }

  const { data: items, error: itemsErr } = await supabase
    .from('booking_items')
    .select(
      'experience_id, title, destination, travelers, date, price_per_person, line_total, item_type, airport, hotel, zone, trip_type, arrival_flight, arrival_at, departure_flight, departure_at, passengers',
    )
    .eq('booking_id', booking.id)

  if (itemsErr) {
    console.error('[stripe-webhook] booking_items lookup failed', itemsErr)
    throw new Error(`booking items lookup failed: ${itemsErr.message}`)
  }

  return { supabase, booking, items: (items ?? []) as BookingItemRow[] }
}

async function handlePaymentSucceeded(pi: Stripe.PaymentIntent) {
  // Gift-card purchases are not bookings. Branch before loadBooking, which
  // would otherwise log them as unknown and drop them. This site's own kind
  // only: a sister site's sale in a shared Stripe account is an unknown
  // booking here, and acknowledged below (lib/gift-cards).
  if (isGiftPaymentKind(pi.metadata?.kind)) {
    await handleGiftPaid(pi)
    return
  }

  const { supabase, booking, items } = await loadBooking(pi)
  if (!booking) {
    // Truly unknown, neither stripe_payment_id nor metadata.booking_id
    // resolved to a row. Acknowledge so Stripe stops retrying; this is
    // either a webhook for a different system or a permanently lost
    // booking that needs manual reconciliation in the dashboard.
    console.warn('[stripe-webhook] succeeded for unknown booking', pi.id, pi.metadata)
    // One this site made ready itself is money taken with nothing to show for
    // it, and only a person can put that right.
    if (pi.metadata?.site === PAYMENT_SITE) {
      await sendOpsAlert(
        `payment-no-booking/${pi.id}`,
        `ACTION NEEDED: a payment with no booking, ${pi.id}`,
        {
          title: 'A payment with no booking',
          body: 'Stripe took this payment for a booking that is no longer in the database. Find the guest in the Stripe Dashboard, then book their trip by hand or refund them.',
          lines: [`Payment: ${pi.id}`, `Amount: ${((pi.amount_received || pi.amount) / 100).toFixed(2)} ${(pi.currency ?? 'usd').toUpperCase()}`, `Booking it was for: ${pi.metadata?.booking_id ?? 'not recorded'}`, `What was bought: ${pi.metadata?.summary ?? 'not recorded'}`],
        },
      )
    }
    return
  }

  // 'refunded' is TERMINAL. A refund can land while a succeeded delivery is
  // still in Stripe's retry queue (our own throw-on-transient-email-failure
  // makes multi-day retries normal), and without this gate the retry would
  // resurrect the refunded booking to paid, re-email the guest, and put the
  // dead trip back on the driver's schedule. Belt AND suspenders: an early
  // return here, plus a .neq guard on the write below for the read-update
  // race where the refund commits between our read and our write.
  if (booking.status === 'refunded') {
    console.log('[stripe-webhook] succeeded delivery for refunded booking ignored', booking.id)
    return
  }

  // A SECOND successful intent on an already-paid booking is a double
  // charge, and it used to be absorbed in silence: the row was already
  // 'paid', the email claims were already stamped, so the handler fell
  // through every branch and answered 200 with nothing logged. The guest's
  // first sign of it was their card statement, and ours was the dispute.
  // The checkout route now refuses to mint a second intent on a settled
  // booking, so reaching this line means the guest paid twice through some
  // path that guard did not cover. It cannot be refunded automatically,
  // because which of the two charges the guest wants kept is their call,
  // but it must never again be invisible.
  if (
    booking.status === 'paid' &&
    booking.stripe_payment_id &&
    booking.stripe_payment_id !== pi.id
  ) {
    console.error(
      '[stripe-webhook] CRITICAL: second successful PaymentIntent on a paid booking, guest likely charged twice, refund one in the dashboard',
      { booking_id: booking.id, kept_pi: booking.stripe_payment_id, duplicate_pi: pi.id, duplicate_amount: pi.amount },
    )
    await alertDoubleCharge(booking.id, booking.stripe_payment_id, pi)
    return
  }

  // Mark paid only if we haven't already. We DO NOT short-circuit when
  // status is already 'paid', instead we fall through to the email step
  // which has its own per-channel idempotency. That way a transient
  // Resend outage during the first delivery is healed by Stripe's retry.
  if (booking.status !== 'paid') {
    const { data: transitioned, error } = await supabase
      .from('bookings')
      // stripe_payment_id is re-stamped here with the intent that ACTUALLY
      // paid. The row may still carry a later intent's id (checkout stamps
      // each mint onto the pending row), and if that later intent then also
      // succeeded, the double-charge guard above would compare it against
      // itself and stay silent. Recording the paying intent makes any other
      // intent's success trip the guard.
      .update({ status: 'paid', paid_at: new Date().toISOString(), stripe_payment_id: pi.id })
      .eq('id', booking.id)
      .neq('status', 'refunded')
      // 'paid' is excluded too, so exactly ONE delivery can win this
      // transition. Two intents on one booking succeeding within the same
      // second both read 'pending' above, and with only the refund guard
      // both updates matched (the second re-evaluated against the committed
      // 'paid' row, which is not 'refunded'), so both claimed the win and the
      // duplicate charge passed in silence. The loser now gets zero rows and
      // must find out WHY below.
      .neq('status', 'paid')
      // The whole row: the emails below are written from it, and must read
      // the same as a repeat's (lib/email/booking), the paid date included.
      .select('*')
    if (error) {
      console.error('[stripe-webhook] failed to mark booking paid', error)
      throw new Error(error.message) // → Stripe retries
    }
    if (!transitioned || transitioned.length === 0) {
      // Somebody else moved the row between our read and this update. Read
      // it back: a refund means the booking is dead; a paid row means a
      // concurrent delivery won, and whether THAT was the same intent (a
      // Stripe redelivery, harmless) or a different one (a second charge on
      // the same trip) is the whole question.
      const { data: after, error: afterErr } = await supabase
        .from('bookings')
        .select('*')
        .eq('id', booking.id)
        .maybeSingle()
      if (afterErr) throw new Error(`booking re-read failed: ${afterErr.message}`)
      if (after?.status !== 'paid') {
        console.log('[stripe-webhook] paid transition skipped, booking no longer payable', { booking_id: booking.id, status: after?.status })
        return
      }
      if (after.stripe_payment_id && after.stripe_payment_id !== pi.id) {
        console.error(
          '[stripe-webhook] CRITICAL: second successful PaymentIntent on a paid booking (concurrent), guest likely charged twice, refund one in the dashboard',
          { booking_id: booking.id, kept_pi: after.stripe_payment_id, duplicate_pi: pi.id, duplicate_amount: pi.amount },
        )
        await alertDoubleCharge(booking.id, after.stripe_payment_id, pi)
        return
      }
      // Same intent, concurrent delivery: fall through to the email step,
      // whose per-channel claims make a second pass harmless.
      Object.assign(booking, after)
    } else {
      Object.assign(booking, transitioned[0], { status: 'paid', stripe_payment_id: pi.id })

      // Server-side purchase for GA4/Google Ads and for Meta, exactly once: on
      // the delivery that flipped this booking to paid, so a Stripe redelivery
      // never double counts. Each confirm page fires the same id client-side
      // and both platforms dedupe on it (GA4 on transaction_id, Meta on
      // event_id), so these land even when the guest never returns from 3DS or
      // closes the tab.
      //
      // Run in PARALLEL, deliberately. Each reporter carries its own 4s
      // timeout, and everything below still has to happen inside Stripe's
      // ~10s webhook budget: the driver assign, the traveller and operator
      // emails, the calendar sync. Awaiting them in sequence would put 8s of
      // analytics in front of fulfilment and risk a timeout, which Stripe
      // answers by redelivering. Promise.all cannot reject here because
      // neither function throws: both resolve to 'sent' | 'skipped' | 'failed'
      // and swallow their own errors. Never fatal.
      await Promise.all([
        reportServerPurchase(booking),
        reportMetaPurchase(booking),
      ])

      // Auto-assign the default driver, exactly once: on the delivery that
      // flipped this booking to paid. Living inside the transition means a
      // Stripe redelivery can never re-stamp a driver an operator deliberately
      // cleared, and a fresh paid transfer always has null driver columns, so
      // nothing manual can be overwritten. Non-fatal: the charge already
      // succeeded, so a failure here is logged for the console rather than
      // failing the webhook; the dispatch console shows the missing driver.
      if (booking.booking_type === 'transfer' && !booking.driver_name && !booking.driver_phone) {
        // The default driver's details as saved now (lib/default-driver), the constant if they cannot be read.
        const defaults = await defaultDriverColumns(supabase)
        // None configured (lib/dispatch DEFAULT_DRIVER): the ride waits for dispatch to name its driver.
        const { error: driverErr } = defaults
          ? await supabase
              .from('bookings')
              .update(defaults)
              .eq('id', booking.id)
              .is('driver_name', null)
              .is('driver_phone', null)
              .eq('status', 'paid')
          : { error: null }
        if (driverErr) {
          console.warn('[stripe-webhook] default driver assign failed', { booking_id: booking.id, error: driverErr.message })
        } else if (defaults) {
          Object.assign(booking, defaults)
        }
      }
    }
  }

  // Turn any gift-card reservation on this cart into a permanent spend. The
  // balance already came off at checkout — this only closes the ledger row so
  // the stale sweep can never hand the value back on a booking that was paid.
  // amount_received is the arbiter: if Stripe took the FULL total, the charge
  // never carried the discount and the claim is released, not settled.
  //
  // From here on every step is done once however often this message is sent.
  // One the database would not take is noted, the others still run, and the
  // message is refused at the end, so Stripe sends it again.
  const owed: string[] = []
  const tellOverspent = () => sendOpsAlert(
    `gift-overspent/${booking.id}`,
    `ACTION NEEDED: one gift card paid for two trips, ${humanizeId(booking.id)}`,
    {
      title: 'One gift card paid for two trips',
      body: 'The price of this trip was lowered by a gift card whose money had already gone to another trip. Both are booked and paid. Decide whether to ask the guest for the difference.',
      lines: [`Booking: ${humanizeId(booking.id)} (${booking.id})`, `Taken off for the gift card: $${Number(booking.gift_card_amount ?? 0).toFixed(2)}`, `Payment: ${pi.id}`],
    },
  )
  if (!(await settleGiftClaim(supabase, booking.id, pi.amount_received, tellOverspent))) owed.push('gift card')

  // Consume the video-upload reward, if one was applied to this checkout.
  // This is THE consume point for card-paid bookings: the client never
  // touches the reward row (a client-side consume used to race this and
  // wipe used_on_booking_id), and the gift-covered path settles server-side
  // in the checkout route. Idempotent, keyed on this booking.
  const rewardId = typeof pi.metadata?.reward_id === 'string' && pi.metadata.reward_id ? pi.metadata.reward_id : null
  const usedStamp = { status: 'used', used_on_booking_id: booking.id, used_at: new Date().toISOString() }
  let consumedId: string | null = null
  /** The reward the intent names, as it stands when this booking does not hold it. */
  let named: { status: string; used_on_booking_id: string | null } | null = null
  if (rewardId) {
    // 1. The reward the intent names, if this booking holds it. The row
    //    count is the real check: zero rows with no error means this
    //    booking does NOT hold that reward any more.
    const { data: consumed, error: rewardErr } = await supabase
      .from('user_rewards')
      .update(usedStamp)
      .eq('id', rewardId)
      .eq('status', 'reserved')
      .eq('used_on_booking_id', booking.id)
      .select('id')
    if (rewardErr) {
      console.warn('[stripe-webhook] reward consume failed', { reward_id: rewardId, error: rewardErr.message })
      owed.push('reward')
    } else if (consumed?.length) {
      consumedId = consumed[0].id
    } else {
      // A repeat of this message finds it used by this very booking, and that
      // is all there is to do. Seen after the step below, a second reward still
      // tied to the booking (step 4) was used up on the repeat as well.
      const { data: row, error: rowErr } = await supabase
        .from('user_rewards').select('status, used_on_booking_id').eq('id', rewardId).maybeSingle()
      if (rowErr) owed.push('reward')
      else if (row?.status === 'used' && row.used_on_booking_id === booking.id) consumedId = rewardId
      named = row
    }
  }
  if (rewardId && !consumedId && !owed.includes('reward')) {
    // 2. Whatever reward this booking holds NOW (only when the charge named
    //    one: the full price used up nothing, and a reward left tied to it is
    //    given back below). A re-POST between the mint
    //    and the payment can move the booking's reservation to a newer
    //    reward (all milestones are the same percent, so the intent's
    //    amount is still right): the discount this charge carried is
    //    backed by the reward the booking holds, not by the id the intent
    //    remembers. Consuming the held one keeps "one paid discount, one
    //    used reward" true; consuming the remembered one would have used a
    //    released row and left the held one 'reserved' on a paid booking,
    //    where nothing can ever free it.
    const { data: heldNow, error: heldErr } = await supabase
      .from('user_rewards')
      .update(usedStamp)
      .eq('status', 'reserved')
      .eq('used_on_booking_id', booking.id)
      .select('id')
    if (heldErr) owed.push('reward')
    if (heldNow?.length) {
      consumedId = heldNow[0].id
      if (rewardId && consumedId !== rewardId) {
        console.warn('[stripe-webhook] consumed the reward the booking holds, not the one the intent named', { booking_id: booking.id, named: rewardId, consumed: consumedId })
      }
    }
  }
  if (!consumedId && rewardId && !owed.includes('reward')) {
    // 3. Nothing held. Either it was let go in between, or ANOTHER booking
    //    consumed this reward and the discount this charge carried is backed
    //    by nothing: the double-spend the reservation exists to prevent, and
    //    it must never pass in silence.
    if (named?.status === 'available' && !named.used_on_booking_id) {
      // Released between mint and payment (intent predates the reservation
      // shipping, or a takeover freed it): the discount was real, so spend
      // it rather than hand the guest a free 5%.
      const { data: late, error: lateErr } = await supabase
        .from('user_rewards').update(usedStamp).eq('id', rewardId).eq('status', 'available').is('used_on_booking_id', null).select('id')
      if (lateErr) owed.push('reward')
      else if (late?.length) consumedId = rewardId
    }
    if (!consumedId && !owed.includes('reward')) {
      console.error(
        '[stripe-webhook] CRITICAL: reward already consumed elsewhere, this charge carried an unbacked discount',
        { reward_id: rewardId, booking_id: booking.id, holder: named?.used_on_booking_id, holder_status: named?.status },
      )
    }
  }
  // 4. A paid booking can back exactly ONE reward. Free any other row still
  //    reserved by it, or it sits there for good: the takeover refuses paid
  //    holders and no release path runs for a settled booking. Never while it
  //    is unsettled which one was used: that one would be handed back too.
  if (!owed.includes('reward')) {
    let q = supabase
      .from('user_rewards')
      .update({ status: 'available', used_on_booking_id: null })
      .eq('status', 'reserved')
      .eq('used_on_booking_id', booking.id)
    if (consumedId) q = q.neq('id', consumedId)
    const { data: freed, error: freedErr } = await q.select('id')
    // Left held by a paid booking, nothing would ever give it back to the guest.
    if (freedErr) owed.push('a second reward')
    if (freed?.length) console.warn('[stripe-webhook] released extra reward reservation(s) on a paid booking', { booking_id: booking.id, rewards: freed.map((r) => r.id) })
  }

  // Count the coupon, if one priced this checkout. Same authority as the
  // reward: this is the only place that sees every successful payment,
  // including 3DS and wallet flows. Idempotent under redelivery (one ledger
  // row per booking).
  const couponId = typeof pi.metadata?.coupon_id === 'string' ? pi.metadata.coupon_id : null
  if (couponId) {
    const used = await consumeCoupon(supabase, {
      couponId,
      bookingId: booking.id,
      email: (booking as { email?: string | null }).email ?? null,
      amount: Number(pi.metadata?.coupon_discount ?? 0) || 0,
    })
    if (!used.ok) {
      console.error('[stripe-webhook] coupon consume failed', { booking_id: booking.id, coupon_id: couponId, error: used.message })
      if (used.message !== 'coupon vanished') owed.push('discount code')
    }
    else if (used.overRedeemed) console.error('[stripe-webhook] CRITICAL: coupon over-redeemed', { booking_id: booking.id, coupon_id: couponId })
  }

  // Emails, gated on per-channel sent-at columns, NOT on booking status.
  // If a previous delivery sent the traveler email but Resend bounced the
  // operator email, the next webhook retry will try only the operator side.
  // Side by side: one after the other, a mail server slow to answer the first
  // left no time for the second, and it is the partner's (lib/email/announce).
  const [traveler, operator] = await Promise.all([
    maybeSendTravelerConfirmation(supabase, booking, items),
    maybeSendOperatorAlert(supabase, booking, items),
  ])

  if (!traveler.ok || !operator.ok) {
    console.warn('[stripe-webhook] partial email delivery', {
      booking_id: booking.id,
      traveler: traveler.ok ? 'sent' : traveler.reason,
      operator: operator.ok ? 'sent' : operator.reason,
    })
    // A TRANSIENT send failure (Resend blip) must NOT be silently dropped,
    // a paid booking with no confirmation / no operator dispatch is a real
    // fulfillment gap. Owed, so Stripe re-delivers; the released claim means
    // only the still-unsent channel retries (the other short-circuits).
    const retryable = (!traveler.ok && traveler.retryable) || (!operator.ok && operator.retryable)
    if (retryable) owed.push('emails')
  }

  // Ops calendar, LAST and best-effort: the paid booking appears on the
  // shared "MAPL Bookings" Google Calendar. Event ids derive from the
  // booking id, so a Stripe redelivery re-inserting is a harmless 409, and
  // a failure here is logged, never thrown — the payment path stays sacred.
  const calendar = await syncBookingToCalendar(booking, items)
  if (!calendar.ok && calendar.reason !== 'not configured') {
    console.warn('[stripe-webhook] ops calendar sync failed', { booking_id: booking.id, reason: calendar.reason })
  }

  if (owed.length) throw new Error(`booking ${booking.id} is paid and not finished (${owed.join(', ')}), asking Stripe to send this again`)
}

async function handlePaymentFailed(pi: Stripe.PaymentIntent) {
  const { supabase, booking } = await loadBooking(pi)
  // 'paid' and 'refunded' are both ahead of 'failed' in the lifecycle: a
  // late-delivered failure from an earlier attempt must not scrub either.
  // 'canceled' is too: checkout only cancels a row once its intent is proven
  // dead (a supersede or twin sweep cancels the intent first), so a decline
  // arriving afterwards is stale. Reviving the row to 'failed' made a
  // superseded checkout read as a declined one in the admin and put it back
  // in reach of the supersede lookup and the declined-twin sweep.
  // In-memory check plus a status predicate on the write for the race.
  if (!booking || booking.status === 'paid' || booking.status === 'refunded' || booking.status === 'canceled') return

  // Same superseded-intent guard as handlePaymentCanceled: a decline on an
  // intent the checkout has already replaced must not stamp failed_at onto a
  // booking whose CURRENT intent the guest is still paying.
  if (booking.stripe_payment_id && booking.stripe_payment_id !== pi.id) {
    console.log('[stripe-webhook] ignoring failure of superseded intent', {
      booking_id: booking.id, failed_pi: pi.id, current_pi: booking.stripe_payment_id,
    })
    return
  }

  // DELIBERATELY no releaseGiftClaim here. payment_failed fires on every
  // decline while the PaymentIntent is STILL PAYABLE — Stripe Elements
  // retries on the same intent, and that retry regularly succeeds. Releasing
  // on failure returned the balance while the discounted charge could still
  // complete, so one card could fund a second cart and then have the first
  // succeed: two discounts from one balance. The value comes back on
  // payment_intent.canceled (terminal, released below in
  // handlePaymentCanceled) or via the stale-reservation sweep, which cancels
  // the PaymentIntent FIRST and only then releases.

  // The decline reason is logged, never written to the booking. It used to be
  // appended to special_requests, and when the retry on the same intent
  // succeeded, the confirmation email and the driver's trip sheet both
  // carried "[failure: Your card was declined.]" into the guest's inbox.
  const errMsg =
    pi.last_payment_error?.message ??
    pi.last_payment_error?.code ??
    'payment_failed'
  console.log('[stripe-webhook] payment failed', { booking_id: booking.id, reason: errMsg })

  const { error } = await supabase
    .from('bookings')
    .update({
      status: 'failed',
      failed_at: new Date().toISOString(),
    })
    .eq('id', booking.id)
    .not('status', 'in', '("paid","refunded","canceled")')
  if (error) throw new Error(`decline not recorded: ${error.message}`) // → Stripe retries
}

async function handlePaymentCanceled(pi: Stripe.PaymentIntent) {
  const { supabase, booking } = await loadBooking(pi, { carry: false })
  if (!booking || booking.status === 'paid' || booking.status === 'refunded') return

  // The cancellation of a payment this booking does not carry says nothing
  // about it: one that was superseded, or one the checkout could not write
  // down and canceled itself, whose guest is about to tap again.
  //
  // When checkout replaces a PaymentIntent (cart edited, gift code applied,
  // a transient retrieve failure), it attaches the NEW intent to the row and
  // explicitly cancels the old one. That cancellation still finds this
  // booking through metadata.booking_id, and acting on it released the gift
  // claim out from under a LIVE intent and flipped a payable booking to
  // 'canceled' while the guest sat on the Stripe form. And one that carries
  // none yet was ended between a guest's two taps: the second was told their
  // gift card could not be applied, and asked for the full price (Dec 21
  // 2026). Only the intent the booking currently holds may speak for it.
  if (booking.stripe_payment_id !== pi.id) {
    console.log('[stripe-webhook] ignoring cancellation of an intent this booking does not carry', {
      booking_id: booking.id, canceled_pi: pi.id, current_pi: booking.stripe_payment_id,
    })
    return
  }

  // The row first: gift value is let go only for a booking that has ended, and
  // a repeat of this message finds each of the three already done.
  // Only while it still carries this payment, as it was read.
  const { data: ended, error: rowErr } = await supabase.from('bookings').update({ status: 'canceled' }).eq('id', booking.id)
    .eq('stripe_payment_id', pi.id).not('status', 'in', '("paid","refunded")').select('id')
  if (!rowErr && !ended?.length) return

  // A cancelled intent must hand the reserved gift-card value back, or the
  // balance stays debited for a booking that will never be paid until the
  // stale sweep catches it.
  const released = await releaseGiftClaim(supabase, booking.id)

  // Same for a reserved reward: cancellation is terminal for this intent, so
  // the discount goes back on the shelf. Conditional on OUR booking holding
  // it, so a reservation this row has already moved on from is untouched.
  const { error: rewardErr } = await supabase
    .from('user_rewards')
    .update({ status: 'available', used_on_booking_id: null })
    .eq('used_on_booking_id', booking.id)
    .eq('status', 'reserved')

  if (rowErr || !released || rewardErr) throw new Error(`cancellation of ${booking.id} not finished: ${rowErr?.message ?? rewardErr?.message ?? 'gift card value still held'}`) // → Stripe retries
}

// An ops alert may cost the webhook this long at most. Resend has no timeout
// of its own, and the refund path still has calendar cleanup to run after it.
const OPS_ALERT_TIMEOUT_MS = 4_000

/**
 * Page operations about something only a human can fix: the office alone, for
 * a guest's payment is not the partner's business.
 *
 * Money that only a person can put right, and nobody told, is work not
 * finished: an alert that did not go refuses the message, so Stripe sends it
 * again. `name` keeps a repeat to one email (lib/email/send dedupe).
 */
async function sendOpsAlert(name: string, subject: string, alert: OpsAlertProps, tags: { name: string; value: string }[] = []): Promise<void> {
  const to = operatorAlertRecipients(resolveOpsRecipients(), 'ops')
  let timer: ReturnType<typeof setTimeout> | undefined
  const res = await Promise.race([
    sendEmail({ to, subject, react: OpsAlert(alert), tags: [{ name: 'category', value: 'ops_alert' }, ...tags], dedupe: name }),
    new Promise<{ ok: false; error: string }>((resolve) => { timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), OPS_ALERT_TIMEOUT_MS) }),
  ]).finally(() => clearTimeout(timer))
  if (!res.ok) throw new Error(`the office could not be told (${subject}): ${res.error}`) // → Stripe retries
}

/**
 * A second intent succeeded on a booking that another intent already paid.
 * Nothing refunds it automatically (which charge the guest keeps is their
 * call), so a person has to be told, not just a log.
 */
async function alertDoubleCharge(bookingId: string, keptPi: string, duplicate: Stripe.PaymentIntent): Promise<void> {
  const ref = humanizeId(bookingId)
  const amount = `${((duplicate.amount_received || duplicate.amount) / 100).toFixed(2)} ${(duplicate.currency ?? 'usd').toUpperCase()}`
  await sendOpsAlert(
    `paid-twice/${duplicate.id}`,
    `ACTION NEEDED: ${ref} was paid twice, refund the duplicate charge`,
    {
      title: 'A guest was charged twice for one booking',
      body: 'A second payment succeeded on a booking that was already paid, so the guest has most likely been charged twice for the same trip. Open the duplicate payment below in the Stripe Dashboard and refund it in full. Refunding the duplicate leaves the booking, its emails and its dispatch as they are. Refunding the kept payment instead would cancel the booking.',
      lines: [
        `Booking: ${ref} (${bookingId})`,
        `Kept payment: ${keptPi}`,
        `Duplicate payment: ${duplicate.id}, ${amount}`,
      ],
    },
    [{ name: 'booking_id', value: bookingId }],
  )
}

// Short, user-friendly booking reference, first 8 of the uuid, upper-cased.
function humanizeId(id: string): string {
  return 'MAPL-' + id.slice(0, 8).toUpperCase()
}

/**
 * A gift card was paid for.
 *
 * This is the ONLY place a card becomes spendable. The checkout route creates
 * it 'pending'; if the payment never completes, the row stays inert rather
 * than becoming free credit.
 *
 * The status flip is conditional on still being 'pending', so Stripe's
 * retries cannot re-activate a card that was later voided, and the delivery
 * email is claimed the same way the booking emails are, so a redelivered
 * webhook cannot email the recipient twice.
 */
async function handleGiftPaid(pi: Stripe.PaymentIntent) {
  const giftId = typeof pi.metadata?.gift_card_id === 'string' ? pi.metadata.gift_card_id : null
  if (!giftId) {
    console.warn('[stripe-webhook] gift payment with no gift_card_id', pi.id)
    return
  }

  // A card this site never sold is a sister site's: acknowledged, never
  // failed. The family's sites may share one Stripe account, and a sister's
  // gift sales then reach this webhook too. A card that is not in this
  // database used to read as a failed delivery and answer 500, which
  // Stripe retried for three days. Only a UUID can be one of our cards
  // (lib/uuid). A lookup that errors is not an answer: thrown, so Stripe
  // retries, because a real card of ours must never be dropped by a blip.
  if (!isUuid(giftId)) {
    console.log('[stripe-webhook] gift payment for a card id this site never issues, acknowledged', { pi: pi.id })
    return
  }
  const { data: ours, error: lookupErr } = await createServiceClient()
    .from('gift_cards')
    .select('id')
    .eq('id', giftId)
    .maybeSingle()
  if (lookupErr) throw new Error(`gift card lookup failed: ${lookupErr.message}`)
  if (!ours) {
    console.log('[stripe-webhook] gift payment for a card not in this database (the other site\'s), acknowledged', { pi: pi.id })
    return
  }

  // Shared with the buyer's own return-from-payment path, so a slow or
  // missing webhook cannot leave a paid card undelivered. Idempotent.
  const { delivered } = await activateGiftCard(giftId, pi.id)

  // Fail the event when the code did not reach the recipient. The card is
  // already active and the flip is conditional, so Stripe's retry re-runs a
  // no-op activation and one more delivery attempt. Answering 200 here meant a
  // transient mail failure was final: money taken, card live, and nobody ever
  // told the recipient what their code was.
  if (!delivered) {
    throw new Error(`gift card ${giftId} activated but delivery email failed`)
  }
}

/**
 * Part of a payment has gone back, by hand in the Stripe Dashboard. Is that the end of the trip?
 *
 * It is when the guest has asked to cancel and this covers what they are owed: the approval, made at Stripe. And when
 * the office had said no and has changed its mind about a trip still ahead: the refunds page has no way back from a no,
 * so the guest had their money, the trip stayed on, and nobody was told (found by an independent review, Dec 21 2026).
 *
 * Anything else is a kindness and the trip stays on. The office is told so, while there is still time: whoever meant to
 * call the trip off would have heard it from the driver. The same for a gift card, which is still good for all of it.
 */
async function partOfItEndsTheTrip(piId: string, backCents: number): Promise<boolean> {
  const supabase = createServiceClient()
  const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`
  const { data: b, error } = await supabase
    .from('bookings').select('id, first_name, last_name, total_paid, gift_card_amount, refund_state, refund_quoted_cash, booking_items(date, arrival_at, departure_at)')
    .eq('stripe_payment_id', piId).eq('status', 'paid').maybeSingle()
  if (error) throw new Error(`refund request lookup failed: ${error.message}`)

  if (!b) {
    const { data: card, error: cardErr } = await supabase.from('gift_cards').select('id, code, balance').eq('stripe_payment_id', piId).eq('status', 'active').maybeSingle()
    if (cardErr) throw new Error(`gift card lookup failed: ${cardErr.message}`)
    if (card) {
      await sendOpsAlert(`part-refunded/${piId}/${backCents}`, 'Part of a gift card was refunded, and the card is still good', {
        title: 'Part of a gift card was refunded, and the card is still good',
        body: `Part of what was paid for this gift card has gone back, and it can still be spent for ${usd(toCents(card.balance))}. If it should not be, refund the rest in the Stripe Dashboard: the card is then closed by itself.`,
        lines: [`Gift card: ${card.code}`, `Refunded so far: ${usd(backCents)}`, `Purchase: ${piId}`],
      })
    }
    return false
  }

  const start = earliestServiceStart(b.booking_items ?? [])
  const ahead = !start || start.getTime() > Date.now()
  const owed = toCents(b.refund_quoted_cash)
  const covered = owed > 0 && backCents >= owed
  if (covered && (b.refund_state === 'requested' || (b.refund_state === 'declined' && ahead))) return true
  if (ahead) {
    const title = 'Part of a payment was refunded, and the trip is still on'
    await sendOpsAlert(`part-refunded/${piId}/${backCents}`, `${humanizeId(b.id)}: ${title.toLowerCase()}`, {
      title,
      body: b.refund_state === 'requested' && owed > 0
        ? `This guest has asked to cancel, and less than they are owed has gone back. Refund the other ${usd(owed - backCents)} in the Stripe Dashboard: the trip is then taken off and everybody told, by itself.`
        : 'Part of a payment sent back is taken as a kindness, so the trip goes ahead and the driver still comes. If this guest is not traveling, refund the rest in the Stripe Dashboard: the trip is then taken off and everybody told, by itself.',
      lines: [
        `Booking: ${humanizeId(b.id)}`,
        `Guest: ${[b.first_name, b.last_name].filter(Boolean).join(' ') || 'no name given'}`,
        `Refunded so far: ${usd(backCents)} of ${usd(Math.max(0, toCents(b.total_paid) - toCents(b.gift_card_amount)))}`,
        `Payment: ${piId}`,
      ],
    }, [{ name: 'booking_id', value: b.id }])
  }
  return false
}

/**
 * What Stripe says went back, on a trip whose refund is under way or done: the office sent more by hand, or the rest.
 *
 * Our record follows Stripe's, or the guest is told the smaller sum, their account page goes on saying "$162.00
 * refunded", and the reports count the 10% as kept (found by an independent review, Dec 21 2026). One made at Stripe is
 * written down before it is finished, so the guest is told the larger sum. One the office approved may be telling the
 * guest this very moment: Stripe is asked to say it again, and by then it is finished, and written down. A figure that
 * moved under this is asked about again the same way.
 */
async function recordWhatWentBack(piId: string, backCents: number): Promise<void> {
  const supabase = createServiceClient()
  const { data: b, error } = await supabase
    .from('bookings').select('id, total_paid, gift_card_amount, refund_amount, refund_quoted_cash, refund_quoted_gift, refund_decided_by, refund_settled_at, admin_charge')
    .eq('stripe_payment_id', piId).eq('status', 'refunded').maybeSingle()
  if (error) throw new Error(`refunded booking lookup failed: ${error.message}`)
  if (!b) return
  const byHand = !b.refund_decided_by
  const was = refundSplit(b, byHand)
  const captured = Math.max(0, toCents(b.total_paid) - toCents(b.gift_card_amount))
  const back = Math.min(backCents, captured)
  const more = back > was.cash
  if (!more && !(b.refund_settled_at && toCents(b.admin_charge) !== was.kept)) return
  if (!byHand && !b.refund_settled_at) throw new Error(`the refund of ${humanizeId(b.id)} is being finished, asking Stripe to send this again`)
  // Written as each kind is (lib/booking-sync): with the gift card's share when the office approved it, without when it
  // was made at Stripe. What was kept is written when it is finished.
  const now = more ? { refund_amount: (byHand ? back : back + was.gift) / 100, ...(byHand ? {} : { refund_quoted_cash: back / 100 }) } : {}
  const patch = { ...now, ...(b.refund_settled_at ? { admin_charge: refundSplit({ ...b, ...now }, byHand).kept / 100 } : {}) }
  const write = supabase.from('bookings').update(patch).eq('id', b.id).eq('status', 'refunded').eq('refund_amount', b.refund_amount)
  const { data: written, error: writeErr } = await (b.refund_settled_at ? write.not('refund_settled_at', 'is', null) : write.is('refund_settled_at', null)).select('id')
  if (writeErr) throw new Error(`what went back was not recorded: ${writeErr.message}`)
  if (!written?.length) throw new Error(`the refund of ${humanizeId(b.id)} moved while this was written, asking Stripe to send this again`)
  console.log('[stripe-webhook] what went back on a refunded booking, recorded', { booking: b.id, was: was.cash / 100, now: back / 100 })
}

/**
 * A refund happened on Stripe's side. This exists so refunds issued BY HAND
 * in the Stripe Dashboard land in the database too, instead of leaving the
 * row reading 'paid' while the money has gone back. The office's own Approve
 * decides and finishes its refunds itself (app/api/admin/refunds), so for
 * those this finds the work done.
 *
 * A FULL refund releases the trip: the guest is not traveling with us, so the
 * booking leaves the operational world. Setting status to 'refunded' makes
 * every downstream surface drop it at once, because they all filter on
 * status = 'paid': the day-of email cron and its guard, the driver portal,
 * the dispatch console list, and the cash-flow revenue view.
 *
 * Partial refunds (a goodwill credit) leave the trip on: charge.refunded is
 * true only when the charge is fully refunded. The exceptions, and who is told,
 * are partOfItEndsTheTrip's.
 *
 * A repeat finds what is already done, and does the rest (lib/refund-finish).
 * A database error throws so Stripe retries, the same healing path the paid
 * transition uses.
 */
async function handleChargeRefunded(charge: Stripe.Charge) {
  const piId = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id
  if (piId) await recordWhatWentBack(piId, charge.amount_refunded ?? 0)
  if (!charge.refunded && !(piId && (await partOfItEndsTheTrip(piId, charge.amount_refunded ?? 0)))) return
  // Only a UUID can be one of our bookings (lib/uuid, Dec 12 2026): any other
  // text in a shared account's metadata made Postgres error, and the refund
  // answered 500 for days. Anything else is simply not found here.
  const metaBookingId = isUuid(charge.metadata?.booking_id) ? charge.metadata.booking_id : null
  if (!piId && !metaBookingId) return
  const supabase = createServiceClient()

  // A refunded gift-card PURCHASE, which is not a booking and would otherwise
  // fall straight through: the update below matches on bookings, finds
  // nothing, and the card is left active with its full balance. The buyer
  // gets their money back and the recipient can still spend the card, so the
  // same value leaves twice. handlePaymentSucceeded branches on this metadata
  // for exactly the same reason; this is the other half of that pair.
  if (piId) {
    const { data: card, error: cardErr } = await supabase
      .from('gift_cards')
      .select('id, code, status, initial_amount, balance')
      .eq('stripe_payment_id', piId)
      .maybeSingle()
    // Not an answer: thrown, so Stripe asks again. Read as "no such card", the
    // buyer had the money back and the card stayed good for all of it.
    if (cardErr) throw new Error(`gift card lookup failed: ${cardErr.message}`)
    if (card) {
      // From the ledger, not the balance: a repeat of this message finds the
      // balance already emptied, and must still say what had been spent.
      const { data: uses, error: usesErr } = await supabase
        .from('gift_card_redemptions').select('amount').eq('gift_card_id', card.id).in('status', ['reserved', 'spent'])
      if (usesErr) throw new Error(`gift card uses not read: ${usesErr.message}`)
      const spent = (uses ?? []).reduce((sum, u) => sum + Number(u.amount), 0)
      const { data: voided, error: voidErr } = await supabase
        .from('gift_cards')
        .update({ status: 'void', balance: 0 })
        .eq('id', card.id)
        .neq('status', 'void')
        .select('id')
        .maybeSingle()
      if (voidErr) throw new Error(`gift card not voided: ${voidErr.message}`)
      if (voided) {
        console.warn('[stripe-webhook] gift card voided after its purchase was refunded', {
          giftCardId: card.id, code: card.code, pi: piId,
        })
      }
      // Value already redeemed cannot be clawed back from the bookings it
      // discounted, so a person is told rather than it being quietly zeroed.
      if (spent > 0) {
        console.error(
          '[stripe-webhook] CRITICAL: refunded gift card had already been spent, manual reconciliation required',
          { giftCardId: card.id, code: card.code, spent, refunded: (charge.amount_refunded ?? 0) / 100 },
        )
        await sendOpsAlert(
          `gift-refunded-spent/${card.id}`,
          'ACTION NEEDED: a refunded gift card had already been spent',
          {
            title: 'A refunded gift card had already been spent',
            body: 'The purchase of this gift card was refunded in Stripe after part of it had paid for a trip. The card can no longer be used, but the trip it paid for still stands. Decide whether that trip goes ahead.',
            lines: [`Gift card: ${card.code}`, `Bought for: $${Number(card.initial_amount).toFixed(2)}`, `Already spent: $${spent.toFixed(2)}`, `Purchase: ${piId}`],
          },
        )
      }
      return
    }
  }

  // Matches EVERY status except 'refunded' itself. Stripe guarantees neither
  // event order nor single delivery, and a refund consumed as a 200 no-op is
  // never redelivered, leaving a later succeeded retry free to resurrect the
  // booking. Three review rounds each found a status being reasoned out of
  // this list ('pending', then 'failed', then 'canceled' via a sibling
  // PaymentIntent cancelling the row while the charging PI refunds), so the
  // rule is now structural: charge.refunded proves money moved, therefore it
  // terminates the booking whatever transient state the row is in. Flipping
  // an already-dead canceled row to refunded is harmless; missing one is not.
  // Refund bookkeeping rides on the SAME conditional update that flips the
  // status, so amounts can never be recorded for a row the guard rejected.
  // Stripe's figure is what actually left the account (a Dashboard refund
  // can be any amount); admin_charge is derived from it per row below.
  const refundedCents = charge.amount_refunded ?? 0
  const refundFields = {
    status: 'refunded',
    refund_state: 'approved',
    refund_decided_at: new Date().toISOString(),
    // Decided at Stripe, whoever had turned the request down before: with their
    // name left on it, the guest was told the amount they had been quoted and a
    // charge, over a refund of all of it (Dec 21 2026).
    refund_decided_by: null,
    refunded_at: new Date().toISOString(),
    refund_amount: refundedCents / 100,
  }
  const refundByPi = () => supabase
    .from('bookings').update(refundFields).neq('status', 'refunded')
    .eq('stripe_payment_id', piId!).select(REFUND_COLUMNS)
  // The metadata fallback may only terminate a booking whose current intent
  // IS this charge's intent, or that never had one stamped (the orphan the
  // fallback exists for). When the row holds a DIFFERENT intent, the charge
  // being refunded belongs to a superseded or duplicate intent: the
  // double-charge CRITICAL log tells ops to refund exactly such a charge,
  // and this fallback used to answer that refund by marking the real, kept
  // booking refunded, cancelling the guest and standing the driver down.
  const refundByMeta = () => {
    let q = supabase
      .from('bookings').update(refundFields).neq('status', 'refunded')
      .eq('id', metaBookingId!)
    if (piId) q = q.or(`stripe_payment_id.is.null,stripe_payment_id.eq.${piId}`)
    return q.select(REFUND_COLUMNS)
  }
  // Rows this very refund ended in an earlier delivery that was cut off before
  // it finished. The office's own refunds finish themselves (refund_decided_by).
  const unfinished = () => {
    const q = supabase.from('bookings').select(REFUND_COLUMNS).eq('status', 'refunded').is('refund_decided_by', null).is('refund_settled_at', null)
    return metaBookingId ? q.eq('id', metaBookingId).or(`stripe_payment_id.is.null${piId ? `,stripe_payment_id.eq.${piId}` : ''}`) : q.eq('stripe_payment_id', piId!)
  }

  // Two-step lookup, mirroring loadBooking: an orphan booking whose
  // stripe_payment_id was never healed matches zero rows by PI, and the
  // refund must then resolve through metadata rather than being consumed.
  type Ended = { data: RefundRow[] | null; error: { message: string } | null }
  let ended = (piId ? await refundByPi() : { data: null, error: null }) as unknown as Ended
  if (!ended.error && !ended.data?.length && metaBookingId) ended = (await refundByMeta()) as unknown as Ended
  if (!ended.error && !ended.data?.length) ended = (await unfinished()) as unknown as Ended
  const { data, error } = ended

  if (error) {
    console.error('[stripe-webhook] refund status update failed', { pi: piId, error: error.message })
    throw new Error(error.message)
  }
  if (!data || data.length === 0) {
    // Either an idempotent redelivery (already refunded), a refund for a
    // booking we cannot resolve, or a refund of a charge that is NOT the
    // booking's current intent (see refundByMeta). The last one is the
    // double-charge cleanup and deserves its own, louder line: the booking
    // is deliberately left as it is, and the money movement is Stripe's.
    let foreignIntent = false
    if (metaBookingId && piId) {
      const { data: bk } = await supabase
        .from('bookings').select('status, stripe_payment_id').eq('id', metaBookingId).maybeSingle()
      foreignIntent = !!bk?.stripe_payment_id && bk.stripe_payment_id !== piId
      if (foreignIntent) {
        console.warn('[stripe-webhook] charge.refunded is for a non-current intent on this booking; booking left untouched', {
          booking_id: metaBookingId, booking_status: bk?.status, booking_pi: bk?.stripe_payment_id, refunded_pi: piId,
          refunded: refundedCents / 100,
        })
      }
    }
    if (!foreignIntent) {
      console.warn('[stripe-webhook] charge.refunded matched no refundable booking', { pi: piId, meta: metaBookingId })
    }
  }
  if (!data?.length) return

  // The gift card's share, the emails, the calendar and what we kept, each once
  // however often it is asked (lib/refund-finish). Stripe's refund only ever
  // covers the CASH it captured: without the first, a refund made by hand
  // destroyed the guest's gift value.
  //
  // This used to run only for the rows the update above had just flipped, so a
  // delivery cut off after it was never picked up again: Stripe repeated the
  // message, found the booking refunded, and was told all was well.
  const owed: string[] = []
  for (const row of data) {
    // When we learned of the refund, for support conversations.
    const { error: stampErr } = await supabase.rpc('merge_dispatch', {
      p_booking_id: row.id,
      p_patch: { refunded_at: new Date().toISOString() },
      p_only_if_absent: 'refunded_at',
    })
    if (stampErr) console.error('[stripe-webhook] refunded_at stamp failed', { booking: row.id, error: stampErr.message })

    const out = await finishRefund(supabase, stripe, row)
    if (out.state !== 'done' || !out.told) owed.push(humanizeId(row.id))
  }
  console.log('[stripe-webhook] booking refunded, dispatch released', data.map((r) => r.id))
  if (owed.length) throw new Error(`refund of ${owed.join(', ')} not finished, asking Stripe to send this again`)
}
