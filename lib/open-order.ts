import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { replaceBookingItems } from './booking-items'
import { readTwice } from './read-twice'
import { dropCheckout } from './retire-booking'

/**
 * The booking row a checkout request stands on: a new one, or the one already waiting for the very same order.
 *
 * One order has one waiting row at a time (the index on `cart_hash`), and the hash holds only what the price is made of:
 * the hotel, the phone and the flight number are not in it. So a request for the same order writes its details over the
 * row's, and the newest must be the last. Which is the newest is the page's to say: it names each request, and closes the
 * names of those it has moved on from (lib/already-paid unheardBookings).
 *
 * One that had hung used to wake up after the guest had corrected their hotel and paid, and put the old hotel back on the
 * booking: in the confirmation, and in the partner's alert (found by an independent review, Dec 21 2026). Now the database
 * refuses anything written under a closed name (migration 049), and only a booking that waits to be paid is written to.
 * Both checkouts did this in a copy each.
 */

export type OpenedOrder =
  /** `reused`: it was waiting already. `paymentId`: the payment it carries. */
  | { state: 'open'; id: string; reused: boolean; paymentId: string | null }
  /** The page has moved on from this request, so nothing of its is written. */
  | { state: 'given_up' }
  /** The very same order was paid for while this was asked. */
  | { state: 'paid'; id: string }
  | { state: 'failed' }

/** Migration 049's word for a write under a name the page has closed. */
export const isGivenUp = (error: { message?: string } | null | undefined): boolean => !!error?.message?.includes('closed_attempt')

export async function openOrder(
  supabase: SupabaseClient,
  order: { kind: 'tour' | 'transfer'; cartHash: string; fields: Record<string, unknown>; log: string },
): Promise<OpenedOrder> {
  const failed = (what: string, error: unknown): OpenedOrder => {
    console.error(order.log, what, error)
    return { state: 'failed' }
  }
  for (let round = 0; ; round++) {
    const { data: made, error } = await supabase.from('bookings')
      .insert({ booking_type: order.kind, ...order.fields, cart_hash: order.cartHash, status: 'pending' })
      .select('id').single()
    if (!error && made) return { state: 'open', id: made.id as string, reused: false, paymentId: null }
    if (isGivenUp(error)) return { state: 'given_up' }
    if (error?.code !== '23505') return failed('booking insert failed', error)

    // Another request of this same order has made the row. Its details become
    // this one's; its lines are replaced after, in one step (lib/booking-items).
    const { data: waiting, error: waitingErr } = await readTwice(() => supabase.from('bookings')
      .select('id, stripe_payment_id').eq('cart_hash', order.cartHash).eq('booking_type', order.kind).eq('status', 'pending')
      .order('created_at', { ascending: false }).limit(1).maybeSingle())
    if (waitingErr) return failed('the waiting booking of this order could not be read', waitingErr)
    if (waiting) {
      const { data: written, error: writeErr } = await supabase.from('bookings').update(order.fields).eq('id', waiting.id).eq('status', 'pending').select('id')
      if (isGivenUp(writeErr)) return { state: 'given_up' }
      if (writeErr) return failed('the waiting booking of this order could not be written to', writeErr)
      if (written?.length) return { state: 'open', id: waiting.id as string, reused: true, paymentId: (waiting.stripe_payment_id as string | null) ?? null }
      const { data: now, error: nowErr } = await readTwice(() => supabase.from('bookings').select('status').eq('id', waiting.id).maybeSingle())
      if (nowErr) return failed('what became of the waiting booking could not be read', nowErr)
      if (now?.status === 'paid') return { state: 'paid', id: waiting.id as string }
    }
    // It ended in the moment between, so the order starts afresh.
    if (round >= 2) return failed('the waiting booking of this order keeps ending', waiting?.id)
  }
}

/** How an order's lines were taken: `given_up` and `paid` as above; `ended`, the booking no longer waits to be paid. */
export type OrderLines = 'written' | 'given_up' | 'paid' | 'ended' | 'failed'

/**
 * Write the order's lines, in one step and only while this request still speaks for it. Asked before anything of the
 * guest's is ended or held, so a request the page has moved on from stops here.
 */
export async function writeOrderLines(
  supabase: SupabaseClient,
  order: { id: string; rows: Record<string, unknown>[]; attempt: string | null; log: string },
): Promise<OrderLines> {
  const { error, refused } = await replaceBookingItems(supabase, order.id, order.rows, order.attempt)
  if (error) {
    console.error(order.log, 'the lines of the order were not written', error)
    return 'failed'
  }
  if (!refused) return 'written'
  if (refused === 'closed') {
    // A row of its own is ended. One that a newer request has taken is not.
    if (order.attempt) await dropCheckout(supabase, order.id, order.attempt)
    return 'given_up'
  }
  const { data: now, error: nowErr } = await readTwice(() => supabase.from('bookings').select('status').eq('id', order.id).maybeSingle())
  if (nowErr) console.error(order.log, 'what became of the booking could not be read', nowErr.message)
  return now?.status === 'paid' ? 'paid' : 'ended'
}

/**
 * Delete a row this request made, whose lines could not be written: only while it is still nobody's but this request's.
 * Unpaid, with no payment on it, and under this request's name: a second tap may have found it and taken it over.
 */
export async function discardOrder(supabase: SupabaseClient, id: string, attempt: string | null): Promise<void> {
  const gone = supabase.from('bookings').delete().eq('id', id).eq('status', 'pending').is('stripe_payment_id', null)
  const { error } = await (attempt ? gone.eq('attempt_id', attempt) : gone)
  if (error) console.warn('[open-order] a row whose lines failed could not be deleted; it is never paid for', { id, error: error.message })
}
