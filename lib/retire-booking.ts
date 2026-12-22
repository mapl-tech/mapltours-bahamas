import 'server-only'
import { NextResponse, type NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { EARLIER_COLUMNS, PAYMENT_STATE_UNKNOWN, type EarlierRow } from './already-paid'
import type { IntentControls } from './booking-abort'
import { requestHoldsBooking } from './confirm-proof-server'
import { releaseGiftClaim } from './gift-redemption'
import { readTwice } from './read-twice'
import { isUuid } from './uuid'

/**
 * Ending an earlier checkout of the same guest's, so that it and the new one can never both be paid.
 *
 * An order changed after its payment was made ready is a new booking row with a payment of its own. The one before it is
 * still payable, and may be paid already: the phone lost Stripe's answer, or the webhook has not landed. So its payment
 * is canceled FIRST and Stripe's refusal is the answer that counts, for only Stripe knows whether money moved. Whatever
 * cannot be settled is said out loud, and the checkout then takes no money: a guest asked to tap once more is not a
 * guest charged twice.
 *
 * Both checkouts did this in two places each. The copies read the row among the unpaid ones only, so a payment the
 * webhook recorded between two reads was not seen at all; took the guest for somebody else once they had corrected
 * their email; and went on when Stripe could not be asked. Each sold the trip a second time (found by an independent
 * review, Dec 21 2026).
 */

type Kind = 'tour' | 'transfer'

export type Retired =
  /** Nothing of the guest's stands in the way: it was never there, or it can never be paid now. */
  | { state: 'gone' }
  /** They have paid for it. */
  | { state: 'paid'; bookingId: string }
  /** Their payment for it is going through. */
  | { state: 'processing'; bookingId: string }
  /** Nobody could say. */
  | { state: 'unknown'; bookingId: string }

const GONE: Retired = { state: 'gone' }
const normalised = (email: string | null | undefined) => (email ?? '').trim().toLowerCase()

/**
 * End one earlier checkout, already known to be this guest's.
 *
 * `attempt` is the name of the request that asks. The page may have moved on from it while it hung, and gone back to the
 * very order it is about to end: the guest's card form went dead under them. So it is asked once more, last thing before
 * a payment is canceled (found by an independent review, Dec 21 2026).
 */
export async function retire(supabase: SupabaseClient, intents: IntentControls, row: EarlierRow, log: string, attempt: string | null = null): Promise<Retired> {
  const say = (state: 'paid' | 'processing' | 'unknown', why: string): Retired => {
    console.warn(log, 'an earlier checkout of this guest stands in the way', { booking: row.id, state, why })
    return { state, bookingId: row.id }
  }
  if (row.status === 'paid') return say('paid', 'the booking is paid')
  if (row.status === 'refunded') return GONE

  if (row.status !== 'canceled') {
    if (attempt) {
      const { data: closed, error: closedErr } = await readTwice(() => supabase.from('closed_attempts').select('id').eq('id', attempt).maybeSingle())
      if (closed || closedErr) return say('unknown', closed ? 'the page has moved on from this request' : closedErr!.message)
    }
    const pi = row.stripe_payment_id
    if (pi && !(await intents.cancel(pi, { cancellation_reason: 'duplicate' }).then(() => true, () => false))) {
      // Refused: canceled already, or money is moving. An intent this account
      // has never heard of cannot be paid either.
      const live = await intents.retrieve(pi).catch((e: { code?: string } | null) => (e?.code === 'resource_missing' ? { status: 'canceled' } : null))
      if (live?.status === 'succeeded') return say('paid', 'Stripe has the money, its message is on the way')
      if (live?.status === 'processing' || live?.status === 'requires_capture') return say('processing', live.status)
      if (live?.status !== 'canceled') return say('unknown', live ? `still ${live.status}` : 'Stripe did not answer')
    }

    // Only the row as it was read. Between that read and this write another
    // request can give it a fresh payment, or settle it with a gift card.
    // 'failed' too: a declined card leaves its payment open at Stripe.
    const flip = supabase.from('bookings').update({ status: 'canceled' }).eq('id', row.id).in('status', ['pending', 'failed'])
    const { data: flipped, error } = await (pi ? flip.eq('stripe_payment_id', pi) : flip.is('stripe_payment_id', null)).select('id')
    if (error) return say('unknown', error.message)
    if (!flipped?.length) {
      const { data: now, error: nowErr } = await supabase.from('bookings').select('status').eq('id', row.id).maybeSingle()
      if (now?.status === 'paid') return say('paid', 'paid while this was asked')
      if (nowErr || (now && !['canceled', 'refunded'].includes(now.status as string))) return say('unknown', 'another request is using it')
    }
  }

  // Its gift card's value comes back NOW, not when the canceled payment's own
  // message lands: this same request may be about to use the card, and with
  // the old claim still on it the guest is told their own balance is spent.
  return (await releaseGiftClaim(supabase, row.id)) === false ? say('unknown', 'its gift card value could not be let go') : GONE
}

/**
 * The booking a checkout page names as the last it was given (`supersedeBookingId`), when the order has changed since.
 *
 * The page's own word is the authority, and only for a booking that is theirs: the email matches, or this browser holds
 * the signed proof it was given with it (which survives a corrected email), or it holds the reward this order is priced
 * with. Anybody else's is left alone, and nothing is said about it.
 */
export async function retireNamed(
  supabase: SupabaseClient,
  request: NextRequest,
  intents: IntentControls,
  named: { id: unknown; kind: Kind; email: string; rewardId?: string | null; attempt?: string | null; log: string },
): Promise<Retired> {
  if (!isUuid(named.id)) return GONE
  const unread = (why: string): Retired => {
    console.error(named.log, 'the booking this page names could not be read', { booking: named.id, why })
    return { state: 'unknown', bookingId: named.id as string }
  }
  // Whatever state it is in, in one read: asked twice, it can change in between.
  const { data, error } = await supabase.from('bookings').select(EARLIER_COLUMNS).eq('id', named.id).eq('booking_type', named.kind).maybeSingle()
  if (error) return unread(error.message)
  if (!data) return GONE
  const row = data as unknown as EarlierRow
  let theirs = (!!normalised(row.email) && normalised(row.email) === normalised(named.email)) || requestHoldsBooking(request, row.id)
  if (!theirs && named.rewardId) {
    const { data: holds, error: holdsErr } = await supabase
      .from('user_rewards').select('id').eq('id', named.rewardId).eq('used_on_booking_id', row.id).maybeSingle()
    if (holdsErr) return unread(holdsErr.message)
    theirs = !!holds
  }
  return theirs ? retire(supabase, intents, row, named.log, named.attempt) : GONE
}

/**
 * Declined checkouts of this very order.
 *
 * Only unpaid rows are held to one an order, so after a declined card the same order makes a new row, and a fresh tab
 * names no earlier one. Left alone, the guest pays the new payment and can still retry the old tab's to success. The
 * order's hash holds the email, so a match is the same guest's same order.
 */
export async function retireDeclinedTwins(
  supabase: SupabaseClient,
  intents: IntentControls,
  order: { cartHash: string; kind: Kind; except: string; attempt?: string | null; log: string },
): Promise<Retired> {
  const { data, error } = await supabase
    .from('bookings').select(EARLIER_COLUMNS)
    .eq('cart_hash', order.cartHash).eq('booking_type', order.kind).eq('status', 'failed').neq('id', order.except)
  if (error) {
    console.error(order.log, 'declined checkouts of this order could not be read', error.message)
    return { state: 'unknown', bookingId: order.except }
  }
  for (const twin of (data ?? []) as unknown as EarlierRow[]) {
    const out = await retire(supabase, intents, twin, order.log, order.attempt)
    if (out.state !== 'gone') return out
  }
  return GONE
}

/**
 * Everything of this guest's that must be ended before the order in hand (`except`) takes any money: the booking the
 * page names as its last, the ones it never heard about, and declined checkouts of this very order. The first that
 * cannot be ended is the answer.
 */
export async function retireEarlier(
  supabase: SupabaseClient,
  request: NextRequest,
  intents: IntentControls,
  order: { except: string; named: unknown; unheard: EarlierRow[]; cartHash: string; kind: Kind; email: string; rewardId?: string | null; attempt: string | null; log: string },
): Promise<Retired> {
  // The names first: a random name of the page's own is proof enough. An order
  // it also names by its booking was left to the second question, whose proof is
  // the email, and a guest who had corrected theirs was told that their own gift
  // card was used up (found by an independent review, Dec 21 2026).
  const known = new Set<unknown>([order.except])
  for (const row of order.unheard) {
    if (known.has(row.id)) continue
    known.add(row.id)
    const out = await retire(supabase, intents, row, order.log, order.attempt)
    if (out.state !== 'gone') return out
  }
  if (!known.has(order.named)) {
    const out = await retireNamed(supabase, request, intents, { id: order.named, kind: order.kind, email: order.email, rewardId: order.rewardId, attempt: order.attempt, log: order.log })
    if (out.state !== 'gone') return out
  }
  return retireDeclinedTwins(supabase, intents, { cartHash: order.cartHash, kind: order.kind, except: order.except, attempt: order.attempt, log: order.log })
}

/** What a checkout answers when an earlier one stands in the way, or null when nothing does. */
export function standsInTheWay(r: Retired, requestId: string): NextResponse | null {
  if (r.state === 'gone') return null
  if (r.state === 'paid') return NextResponse.json({ alreadyPaid: true, bookingId: r.bookingId, requestId })
  if (r.state === 'unknown') return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, requestId }, { status: 503 })
  return NextResponse.json(
    { paymentProcessing: true, bookingId: r.bookingId, error: 'Your payment is still being confirmed. Give it a moment, we will email your confirmation as soon as it clears.', requestId },
    { status: 409 },
  )
}

/**
 * End the row this request made, when it is not to be paid for after all. One that carries a payment is left to it.
 * With `attempt`, only while the row still stands under that name: a newer request of the same order may have it by now,
 * and a request that woke late ended it, under the guest's next tap (found by an independent review, Dec 21 2026).
 */
export async function dropCheckout(supabase: SupabaseClient, bookingId: string, attempt: string | null): Promise<void> {
  const drop = supabase.from('bookings').update({ status: 'canceled' }).eq('id', bookingId).eq('status', 'pending').is('stripe_payment_id', null)
  const { data, error } = await (attempt ? drop.eq('attempt_id', attempt) : drop).select('id')
  // Left waiting, it takes nothing, and whatever it holds comes free by itself.
  if (error) console.warn('[retire-booking] a checkout that is not to be paid for could not be ended', { booking: bookingId, error: error.message })
  if (data?.length) await releaseGiftClaim(supabase, bookingId)
}
