import 'server-only'
import type { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requestHoldsBooking } from './confirm-proof-server'
import { isUuid } from './uuid'

/**
 * One trip is paid for once (Dec 17 2026).
 *
 * A checkout page names the booking it was last given (`supersedeBookingId`) on every POST for a changed order, and on
 * the one it sends when Stripe says the intent it holds is already settled (components/checkout/one-page/intent-session
 * payableIntent). Both checkout routes looked that booking up among PENDING and DECLINED rows only. So a guest whose
 * card was charged while their phone lost Stripe's answer, who tapped Pay again a few seconds later, was charged twice:
 * the webhook had marked the booking paid, the route no longer saw it, and it minted a second intent for the same trip.
 * Reproduced in a browser on both checkouts before this was written.
 *
 * A page that has paid leaves for the confirmation and never asks again, so a page that asks while naming a paid booking
 * of its own is one that never heard it was paid. The answer is that booking's confirmation, whatever the order now says.
 */

type Kind = 'tour' | 'transfer'

export type NamedBooking =
  /** Paid, and this guest's: send them to its confirmation. */
  | { state: 'paid'; bookingId: string }
  /** No booking named, or one that is not paid, or not theirs: check out as ever. */
  | { state: 'open' }
  /** It could not be read, so it cannot be ruled out: take no money on a guess. */
  | { state: 'unreadable' }

export const PAYMENT_STATE_UNKNOWN = 'Could not confirm your payment state just now. Please try again in a moment.'

const normalised = (email: string | null | undefined) => (email ?? '').trim().toLowerCase()

/**
 * The state of the booking a checkout page names as its own.
 *
 * Theirs means the email matches, the rule the routes' supersede uses, or this browser holds the signed proof it was
 * given with that booking (lib/confirm-proof-server), which survives an email corrected between the two taps. Anyone
 * else naming it is told nothing.
 */
export async function namedBooking(
  supabase: SupabaseClient,
  request: NextRequest,
  named: { id: unknown; kind: Kind; email: string | null | undefined },
): Promise<NamedBooking> {
  if (!isUuid(named.id)) return { state: 'open' }
  const { data, error } = await supabase
    .from('bookings')
    .select('id, email')
    .eq('id', named.id)
    .eq('booking_type', named.kind)
    .eq('status', 'paid')
    .maybeSingle()
  if (error) {
    console.error('[already-paid] the named booking could not be read', { booking: named.id, error: error.message })
    return { state: 'unreadable' }
  }
  if (!data) return { state: 'open' }
  const row = data as { id: string; email: string | null }
  const theirs = (!!normalised(row.email) && normalised(row.email) === normalised(named.email)) || requestHoldsBooking(request, row.id)
  return theirs ? { state: 'paid', bookingId: row.id } : { state: 'open' }
}

/** How long after a gift card settles an order the same order with the same card is taken for a repeat. */
export const GIFT_REPEAT_MIN = 10

/**
 * The booking this very order, gift card code included, was settled by a moment ago, or null.
 *
 * Asked only once a gift card has been refused. A card that covered the whole order settles it inside that one request,
 * and a guest whose phone lost the answer asks again with a card this order has just emptied: they were told it had no
 * balance and shown the card form for the full price of a trip they had paid for. `cartHash` is the route's own, over
 * the email, the items, the dates, the amount and the codes, so only the same order matches. A failed read is null: the
 * refusal stands, as before.
 */
export async function settledByThisGift(supabase: SupabaseClient, order: { cartHash: string; kind: Kind; now?: number }): Promise<string | null> {
  const { data, error } = await supabase
    .from('bookings')
    .select('id, paid_at')
    .eq('cart_hash', order.cartHash)
    .eq('booking_type', order.kind)
    .eq('status', 'paid')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error || !data) return null
  const row = data as { id: string; paid_at: string | null }
  const paidAt = Date.parse(row.paid_at ?? '')
  return Number.isFinite(paidAt) && (order.now ?? Date.now()) - paidAt <= GIFT_REPEAT_MIN * 60_000 ? row.id : null
}
