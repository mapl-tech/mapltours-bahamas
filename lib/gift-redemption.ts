import 'server-only'
import type { createServiceClient } from '@/lib/supabase/service'
import { normalizeGiftCode, applyGiftCard, giftBlockedMessage, type GiftApplication } from '@/lib/gift-cards'
import { readTwice } from '@/lib/read-twice'

/**
 * Spending a gift card.
 *
 * Everything here is written on the assumption that two requests will arrive
 * at the same instant with the same code, because eventually they will, and
 * that any one of them can lose its answer or be cut off half-way.
 *
 * So the money is moved in the database, never here: each step is one
 * function (migration 049) that locks the booking and the card and writes the
 * balance and the ledger together or not at all. Written one after the other
 * from here, a call lost between the two took $180 off a card with no row to
 * say where, or put it back twice (Dec 21 2026).
 */

type DB = ReturnType<typeof createServiceClient>
type Answer = { data: unknown; error: { message: string } | null }

/**
 * Call one of those functions, and once more if no answer came. Each answers a
 * repeat with what already happened, so asking twice never moves money twice,
 * and a single lost answer costs the guest nothing. (Each call is written out
 * where it is made: scripts/setup-supabase.mjs reads them there, to check that
 * a new database has every function the site uses.)
 */
async function ask<T>(call: () => PromiseLike<Answer>): Promise<{ data: T | null; error: { message: string } | null }> {
  let answer = await call()
  if (answer.error) {
    console.warn('[gift-redemption] the database did not answer, asking once more', answer.error.message)
    answer = await call()
  }
  return { data: answer.error ? null : (answer.data as T), error: answer.error }
}

/** How long a reservation may sit against an unpaid booking before it is swept. */
export const STALE_RESERVATION_MINUTES = 30

export interface GiftClaim {
  giftCardId: string
  code: string
  /** Whole dollars taken off this cart. */
  amount: number
  amountCents: number
  /** What is left on the card after this claim. */
  remainingCents: number
}

export type GiftClaimResult =
  | { ok: true; claim: GiftClaim; again?: undefined; ended?: undefined }
  /**
   * `again`: somebody did not answer, so nothing is known against the card. `ended`: the booking stopped waiting for a
   * payment while this was asked, and nothing is wrong with the card either. Only a refusal with neither is the card's.
   */
  | { ok: false; message: string; again?: boolean; ended?: boolean }

/**
 * Give back the balance held by reservations against bookings that never got
 * paid for. Runs before any new claim on the same card, so a traveler who
 * abandons a checkout and comes back gets their own value returned without
 * anyone having to run a cleanup job.
 *
 * It never throws. False when something it asked was not answered: some of the
 * card's value may still be held by a checkout nobody finished, so what is left
 * on it now is not all there is. Read as all there was, the card's owner was
 * told it had no balance and asked for the full price (Dec 21 2026).
 */
export async function releaseStaleGiftClaims(supabase: DB, giftCardId: string): Promise<boolean> {
  let all = true
  try {
    const cutoff = new Date(Date.now() - STALE_RESERVATION_MINUTES * 60_000).toISOString()

    const { data: stale, error: staleErr } = await readTwice(() => supabase
      .from('gift_card_redemptions')
      .select('id, booking_id, amount')
      .eq('gift_card_id', giftCardId)
      .eq('status', 'reserved')
      .lt('created_at', cutoff))

    if (staleErr) return false
    if (!stale?.length) return true

    const bookingIds = stale.map((r) => r.booking_id).filter(Boolean) as string[]
    const bookings = new Map<string, { status: string; stripe_payment_id: string | null }>()
    if (bookingIds.length) {
      const { data: rows, error: bkErr } = await readTwice(() => supabase
        .from('bookings')
        .select('id, status, stripe_payment_id')
        .in('id', bookingIds))
      // Fail closed. An unread error left `bookings` empty, which reads
      // downstream as "no such booking", and every stale reservation was then
      // credited back as if its checkout had vanished, including the ones
      // whose payment was mid-flight. A sweep that cannot classify its rows
      // must do nothing at all.
      if (bkErr) {
        console.error('[gift-redemption] stale sweep could not load bookings, skipping', bkErr)
        return false
      }
      for (const b of rows ?? []) {
        bookings.set(b.id as string, {
          status: b.status as string,
          stripe_payment_id: (b.stripe_payment_id as string | null) ?? null,
        })
      }
    }

    for (const row of stale) {
      const booking = row.booking_id ? bookings.get(row.booking_id as string) : undefined

      // A booking that already collected money keeps its reservation. Note
      // 'failed' and 'canceled' are NOT in this set: those payments can never
      // complete, so their value must come back (the old code lumped every
      // non-pending status together here and stranded declined payments
      // permanently).
      if (booking && (booking.status === 'paid' || booking.status === 'refunded')) continue

      // The dangerous case: still 'pending'. That is indistinguishable from a
      // payment in flight or a webhook that has not landed, so releasing on a
      // timer alone can hand back value the traveler is about to spend — they
      // would get the discount AND keep the balance.
      //
      // Stripe is the arbiter. Cancelling the PaymentIntent first makes the
      // payment permanently unable to succeed; only then is the value ours to
      // return. If the cancel fails because it already succeeded, we leave the
      // reservation alone and let the webhook settle it.
      // 'failed' belongs here too. A failed PaymentIntent is not a dead one:
      // Stripe leaves it at requires_payment_method, so the guest can retry
      // the card and succeed minutes later. Releasing the balance on the
      // strength of the status alone let the same gift value fund the retry
      // AND sit back on the card, spendable a second time.
      if (
        (booking?.status === 'pending' || booking?.status === 'failed') &&
        booking.stripe_payment_id
      ) {
        const payment = await endPayment(booking.stripe_payment_id)
        if (payment === 'unknown') all = false
        if (payment !== 'dead') continue
        // A CAS on the intent that was READ, like every sibling of this flip
        // (audit finding, 2026-08-22). Between the cancel above and this
        // write, a re-POST on the same row can find the dead intent and
        // attach a fresh, discounted one; flipping the row regardless and
        // falling through to credit the balance would leave that new intent
        // live at a discount the balance no longer backs — the same value
        // spendable twice. Zero rows means a concurrent request owns the
        // transition: the reservation is live again and stays.
        const { data: claimedCanceled, error: canceledErr } = await supabase
          .from('bookings')
          .update({ status: 'canceled' })
          .eq('id', row.booking_id as string)
          .in('status', ['pending', 'failed'])
          .eq('stripe_payment_id', booking.stripe_payment_id)
          .select('id')
          .maybeSingle()
        if (canceledErr) all = false
        if (!claimedCanceled) continue
      } else if (booking?.status === 'pending' || booking?.status === 'failed') {
        // No intent yet. The booking must still be claimed BEFORE its value
        // goes back: left 'pending' it stays reusable on the pending index,
        // and a re-POST landing on it could settle gift-covered, or attach a
        // discounted intent, against a claim this sweep just credited back.
        // Zero rows means a re-POST already moved the row (paid, or given an
        // intent); then the reservation is live again and stays.
        const { data: claimedDead, error: deadErr } = await supabase
          .from('bookings')
          .update({ status: 'canceled' })
          .eq('id', row.booking_id as string)
          .in('status', ['pending', 'failed'])
          .is('stripe_payment_id', null)
          .select('id')
          .maybeSingle()
        if (deadErr) all = false
        if (!claimedDead) continue
      }

      // By the ledger row, not the booking: a deleted booking leaves its row
      // behind. A row another request has let go already gives nothing back.
      const { error: releaseErr } = await ask(() => supabase.rpc('gift_release', { p_redemption: row.id }))
      if (releaseErr) {
        all = false
        console.error('[gift-redemption] a dead checkout still holds gift value, the next look at this card tries again', { giftCardId, redemption: row.id }, releaseErr.message)
      }
    }
  } catch (err) {
    console.warn('[gift-redemption] stale sweep failed', giftCardId, err instanceof Error ? err.message : err)
    return false
  }
  return all
}

/**
 * Cancel a payment so it can never succeed. 'alive' is the case that matters
 * most, one that has already gone through or is going through now: its value
 * is spoken for. 'unknown' is Stripe not saying.
 */
async function endPayment(paymentIntentId: string): Promise<'dead' | 'alive' | 'unknown'> {
  try {
    const Stripe = (await import('stripe')).default
    const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
    const pi = await stripe.paymentIntents.retrieve(paymentIntentId)
    if (pi.status === 'succeeded' || pi.status === 'processing') return 'alive'
    if (pi.status === 'canceled') return 'dead'
    await stripe.paymentIntents.cancel(paymentIntentId, { cancellation_reason: 'abandoned' })
    return 'dead'
  } catch (err) {
    // Could not prove the payment is dead, so treat the value as still spoken
    // for. Erring this way strands value temporarily; erring the other way
    // creates it from nothing.
    console.warn('[gift-redemption] could not cancel PI, keeping reservation', paymentIntentId, err instanceof Error ? err.message : err)
    return 'unknown'
  }
}

/**
 * Take `cartTotalCents` worth of value off a card and tie it to a booking.
 *
 * Returns the amount actually applied, which may be less than the balance
 * (small cart) or less than the cart (small card). Never returns a claim it
 * did not successfully debit.
 */
export async function claimGiftCard(
  supabase: DB,
  rawCode: string,
  cartTotalCents: number,
  bookingId: string,
): Promise<GiftClaimResult> {
  const code = normalizeGiftCode(rawCode)
  if (!code) return { ok: false, message: giftBlockedMessage('not_found') }

  const { data: card, error } = await readTwice(() => supabase
    .from('gift_cards')
    .select('id, code, status, balance, currency, expires_at')
    .eq('code', code)
    .maybeSingle())

  if (error) {
    console.error('[gift-redemption] lookup failed', error.message)
    return { ok: false, again: true, message: 'Could not check that gift card. Please try again.' }
  }
  if (!card) return { ok: false, message: giftBlockedMessage('not_found') }

  // What could not be swept matters only when the card, as it stands, falls short.
  const swept = await releaseStaleGiftClaims(supabase, card.id as string)
  if (!swept && Math.round(Number(card.balance) * 100) < cartTotalCents) {
    return { ok: false, again: true, message: 'Could not check that gift card. Please try again.' }
  }

  const { data, error: holdErr } = await ask<{ outcome: string; held: number | string | null; left_on_card: number | string | null }[]>(
    () => supabase.rpc('gift_hold', { p_code: code, p_booking: bookingId, p_total: cartTotalCents / 100 }),
  )
  const row = data?.[0]
  if (holdErr || !row) {
    // It may be held and the answer lost. Nothing is guessed: the guest's next
    // tap is answered with what is held already.
    console.error('[gift-redemption] hold failed', { bookingId }, holdErr?.message)
    return { ok: false, again: true, message: 'Could not apply that gift card. Please try again.' }
  }
  if (row.outcome === 'held') {
    const amount = Number(row.held)
    return {
      ok: true,
      claim: {
        giftCardId: card.id as string,
        code,
        amount,
        amountCents: Math.round(amount * 100),
        remainingCents: Math.round(Number(row.left_on_card) * 100),
      },
    }
  }
  if (row.outcome === 'not_usable') {
    // The words come from the card as it is now, not as it was before the sweep.
    const { data: fresh } = await supabase
      .from('gift_cards')
      .select('id, code, status, balance, currency, expires_at')
      .eq('id', card.id)
      .maybeSingle()
    const application: GiftApplication = applyGiftCard(fresh ?? card, cartTotalCents)
    return { ok: false, message: application.applicable ? 'That gift card was being used somewhere else. Please try again.' : giftBlockedMessage(application.reason) }
  }
  console.warn('[gift-redemption] hold refused', { bookingId, outcome: row.outcome })
  if (row.outcome === 'not_pending') return { ok: false, ended: true, message: 'Could not apply that gift card. Please try again.' }
  return { ok: false, message: row.outcome === 'no_card' ? giftBlockedMessage('not_found') : 'Could not apply that gift card. Please try again.' }
}

/**
 * Take the mark of a gift card off a booking that holds nothing of it: the sweep above let the value go. Left on, the
 * booking says a gift card paid part of it while the bank card is charged for all of it, and a refund later pays that
 * part twice. False when nobody answered. A hold another tap has just made is left as it is (gift_unmark).
 */
export async function unmarkGiftCard(supabase: DB, bookingId: string): Promise<boolean> {
  const { error } = await ask(() => supabase.rpc('gift_unmark', { p_booking: bookingId }))
  if (error) console.error('[gift-redemption] a gift card that holds nothing is still marked on its booking', { bookingId }, error.message)
  return !error
}

/**
 * Mark a booking's reservation as permanently spent. Called from the Stripe
 * webhook once the remaining balance actually cleared.
 *
 * Idempotent: the webhook retries, and a second call finds no reserved row.
 *
 * `capturedCents` is what Stripe actually took (pi.amount_received). When
 * provided, it is the arbiter of whether the charge really carried the gift
 * discount: a PaymentIntent created before the card was applied charges the
 * FULL price, and settling (or re-debiting) the claim on top of a full-price
 * charge makes the guest pay twice — once in cash, once in destroyed balance.
 * In that case the claim is released, and the booking's gift stamp cleared so
 * a later refund doesn't treat part of the cash as gift-funded.
 *
 * `tellOverspent`: a value that had been let go was spent on another trip
 * before this one settled, so one gift card has paid for both. Every way in is
 * shut; should there be another, the difference is money only a person can ask
 * for, and it is not left in a log.
 */
export async function settleGiftClaim(
  supabase: DB,
  bookingId: string,
  capturedCents?: number | null,
  tellOverspent?: () => Promise<void>,
): Promise<boolean> {
  const known = capturedCents != null && Number.isFinite(capturedCents)
  const { data, error } = await ask<string>(() => supabase.rpc('gift_settle', { p_booking: bookingId, p_captured: known ? capturedCents / 100 : null }))
  if (error) {
    console.error('[gift-redemption] settle failed, retry owed', bookingId, error.message)
    return false
  }
  if (data === 'returned') console.error('[gift-redemption] the charge took the FULL price, so what the gift card held is back on it', { bookingId, capturedCents })
  if (data === 'redebited') console.warn('[gift-redemption] a value that had been let go was spent after all, and has been taken off again', { bookingId })
  if (data === 'unknown') console.error('[gift-redemption] a value was let go and the booking is paid, but nobody can say what was charged: NOT taken off again', { bookingId })
  if (data === 'double_spend') {
    console.error('[gift-redemption] DOUBLE-SPEND: a value that was let go had been spent elsewhere before this booking settled', { bookingId })
    // Said once: the next time it is asked this booking is settled. So the
    // telling is tried again here, and never fails the rest of a paid booking.
    await tellOverspent?.().catch(() => tellOverspent()).catch((e: unknown) => console.error('[gift-redemption] CRITICAL: and the office could not be told', { bookingId, error: e instanceof Error ? e.message : String(e) }))
  }
  return true
}

/** What `payWithGift` settles besides the card itself. */
export interface GiftPayExtras {
  /** The guest's 5% reward this trip was priced with. */
  rewardId?: string | null
  /** The discount code it was priced with, and what it took off, in dollars. */
  coupon?: { id: string; email: string | null; amount: number } | null
}

export type GiftPayResult =
  | { state: 'paid'; rewardUsed: boolean | null; coupon: string | null }
  /** Paid before this call: another tap, or this one's own first try whose answer was lost. */
  | { state: 'already' }
  /** The booking can no longer be paid (a concurrent request ended it). */
  | { state: 'closed' }
  /** The database never answered: it may be paid. Take nothing back on a guess. */
  | { state: 'unknown' }

/**
 * Settle a trip its gift card covers in full: paid, spent, the reward used and
 * the code counted, together. No bank card is charged, so no message from
 * Stripe will ever come to finish what this leaves undone.
 *
 * On its own second try 'already' is this very call's work, so it says 'paid'.
 */
export async function payWithGift(supabase: DB, bookingId: string, extras: GiftPayExtras = {}): Promise<GiftPayResult> {
  const args = {
    p_booking: bookingId,
    p_reward: extras.rewardId ?? null,
    p_coupon: extras.coupon?.id ?? null,
    p_email: extras.coupon?.email ?? null,
    p_coupon_amount: extras.coupon?.amount ?? null,
  }
  type Row = { outcome: string; reward_used: boolean | null; coupon: string | null }
  let lost = false
  for (;;) {
    const { data, error } = await supabase.rpc('gift_pay', args)
    const row = (data as Row[] | null)?.[0]
    if (!error && row) {
      if (row.outcome === 'paid') return { state: 'paid', rewardUsed: row.reward_used, coupon: row.coupon }
      if (row.outcome === 'already') return lost ? { state: 'paid', rewardUsed: null, coupon: null } : { state: 'already' }
      console.warn('[gift-redemption] a gift card could not settle its booking', { bookingId, outcome: row.outcome })
      return { state: 'closed' }
    }
    console.error('[gift-redemption] gift_pay did not answer', { bookingId, again: !lost }, error?.message)
    if (lost) return { state: 'unknown' }
    lost = true
  }
}

/**
 * Hand back a booking's gift value — used when a checkout fails before the
 * traveler could pay, so the card is not left short.
 */
export async function releaseGiftClaim(supabase: DB, bookingId: string): Promise<boolean> {
  const { error } = await ask(() => supabase.rpc('gift_release', { p_booking: bookingId }))
  if (error) {
    // Still held, against a booking nobody will pay: the sweep above lets it
    // go the next time this card is looked at, half an hour on.
    console.error('[gift-redemption] release failed, left for the sweep', bookingId, error.message)
    return false
  }
  return true
}

/**
 * Return refunded value to a gift card.
 *
 * Used when a booking that was paid for (wholly or partly) with a card is
 * cancelled: the gift-funded share cannot go back through Stripe, because
 * Stripe never took it, so it goes back onto the balance instead.
 *
 * Once for a booking, however many ask: the admin approval route, the
 * charge.refunded webhook and the job that finishes what was cut off can all
 * reach this for the same one. The ledger remembers what was given back
 * (gift_refund, migration 049), so the first gives and the rest are told it is
 * done. A partial refund leaves the rest on the ledger as spent, and a refund
 * never gives more than the booking took.
 *
 * False means the credit is still owed: the caller says so, and asks again.
 */
export async function refundToGiftCard(
  supabase: DB,
  giftCardId: string,
  bookingId: string,
  amount: number,
): Promise<boolean> {
  if (!(amount > 0)) return true
  const { data, error } = await ask<{ outcome: string; credited: number | string }[]>(() => supabase.rpc('gift_refund', { p_booking: bookingId, p_amount: amount }))
  const row = data?.[0]
  if (error || !row) {
    console.error('[gift-redemption] REFUND CREDIT NOT LANDED, retry owed', { giftCardId, bookingId, amount }, error?.message)
    return false
  }
  if (row.outcome === 'none') console.warn('[gift-redemption] refund found nothing this booking had taken from a card', { bookingId, amount })
  return true
}
