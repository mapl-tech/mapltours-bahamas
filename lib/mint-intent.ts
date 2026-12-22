import { createHash } from 'node:crypto'
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readTwice } from './read-twice'

/**
 * A PaymentIntent that can still be paid, made for one booking and written onto it. Both checkouts go through here.
 *
 * Keyed per booking row and per generation, never per cart: a cart's key outlived the intent it made, so once that one
 * was canceled Stripe served the same dead intent back for 24 hours and the cart could not be bought. A double tap is
 * still one intent: the same row and the same generation are the same key. `replaces` is the intent the row carries
 * now, or null for its first.
 *
 * Stripe answers a repeated key with what it answered the FIRST time, for a day, not with what the intent is now
 * (docs.stripe.com/api/idempotent_requests). Three things follow, each of which kept a guest from paying:
 *  · An attempt that mints, fails to attach the intent to the row and cancels it leaves its key behind, so the next tap
 *    was handed that canceled intent reading 'requires_payment_method'. A replayed answer is read again, and a dead
 *    intent is replaced by the next generation, keyed on its own id.
 *  · A failure of Stripe's own is repeated too. Past one of those the next key is tried. Should Stripe have made an
 *    intent before failing, nobody was ever handed it, so it can never be paid.
 *  · The same key with other details is refused, and an order's details can change under one key: its gift card had
 *    another balance at the second tap, or a newer reward. Every tap was "Something went wrong" until the next day
 *    (found by an independent review, Dec 21 2026). The details then have a key of their own, once the booking is seen
 *    to carry no payment still: the first may be on it by now, in another tap's hands.
 * Each step is the same on every retry, so there is still one live intent for the row.
 */

type Intent = Stripe.PaymentIntent & { lastResponse?: { headers?: Record<string, string> } }
type Payments = Pick<Stripe, 'paymentIntents'>
interface For { bookingId: string; replaces: string | null | undefined; log: string }

export type MadePayable =
  | { state: 'ready'; intent: Stripe.PaymentIntent }
  /** Paid for meanwhile, by another request. */
  | { state: 'paid' }
  /** Ended meanwhile: nothing is to be paid for it. */
  | { state: 'ended' }
  /** Nobody can say, or another tap has just given it a payment. No money is asked for; the next tap finds it as it is. */
  | { state: 'again' }

/** What the booking says of itself this moment, asked twice. */
const asItIs = (supabase: SupabaseClient, bookingId: string) =>
  readTwice(() => supabase.from('bookings').select('status, stripe_payment_id').eq('id', bookingId).maybeSingle())

/** The same key, first used with other details. ("In use this moment" wears the same type, and is a 409.) */
const otherDetails = (err: unknown): boolean => {
  const e = err as { type?: string; rawType?: string; statusCode?: number } | null
  return (e?.type === 'StripeIdempotencyError' || e?.rawType === 'idempotency_error') && e?.statusCode !== 409
}

/** The intent, or null when the booking has been given another payment, or cannot be read to see. */
export async function mintIntent(supabase: SupabaseClient, stripe: Payments, params: Stripe.PaymentIntentCreateParams, row: For): Promise<Stripe.PaymentIntent | null> {
  let generation = row.replaces ?? 'v1'
  for (let attempt = 0; ; attempt++) {
    let pi: Intent
    try {
      pi = await stripe.paymentIntents.create(params, { idempotencyKey: `pi:${row.bookingId}:${generation}` })
    } catch (err) {
      const status = (err as { statusCode?: number } | null)?.statusCode ?? 0
      if (attempt >= 4) throw err
      if (otherDetails(err)) {
        const { data: now, error } = await asItIs(supabase, row.bookingId)
        if (error || now?.status !== 'pending' || (now.stripe_payment_id ?? null) !== (row.replaces ?? null)) return null
        console.warn(row.log, 'this key was first used for other details of the same order, asking under its own', generation)
        generation = `${generation}:${createHash('sha256').update(JSON.stringify(params)).digest('hex').slice(0, 16)}`
        continue
      }
      if (status < 500 || attempt >= 2) throw err
      console.warn(row.log, 'Stripe answered this key with a failure of its own, trying the next', generation)
      generation = `${generation}:x`
      continue
    }
    if (pi.lastResponse?.headers?.['idempotent-replayed'] === 'true') pi = await stripe.paymentIntents.retrieve(pi.id)
    // Five dead ones in a row is a database refusing every attach: hand back what there is, and the page says so.
    if (pi.status !== 'canceled' || attempt >= 4) return pi
    console.warn(row.log, 'Stripe replayed a canceled intent, minting the next generation', pi.id)
    generation = pi.id
  }
}

/**
 * Make the payment and write it onto the booking, or say why there is none.
 *
 * Written only over what the booking was read to carry (`replaces`), and only while it waits to be paid: the webhook
 * stamps the intent that really paid, and a write landing after it named one nobody had. When it does not take, the
 * booking is looked at before anything is ended. A second tap is given this very intent under the same key and may have
 * written it first, and a write that was made can lose its answer: ending the intent then ended a live one, and the
 * guest was told their payment could not be set up (Dec 21 2026).
 */
export async function makePayable(supabase: SupabaseClient, stripe: Payments, params: Stripe.PaymentIntentCreateParams, row: For): Promise<MadePayable> {
  const intent = await mintIntent(supabase, stripe, params, row)
  if (!intent) return { state: 'again' }

  const write = supabase.from('bookings').update({ stripe_payment_id: intent.id }).eq('id', row.bookingId).eq('status', 'pending')
  const { data: written, error } = await (row.replaces ? write.eq('stripe_payment_id', row.replaces) : write.is('stripe_payment_id', null)).select('id')
  if (written?.length) return { state: 'ready', intent }

  const { data: now, error: nowErr } = await asItIs(supabase, row.bookingId)
  const onIt = now?.stripe_payment_id === intent.id
  if (onIt && now?.status === 'pending') return { state: 'ready', intent }
  // Not on it, so nobody may ever pay it.
  if (!onIt) await stripe.paymentIntents.cancel(intent.id, { cancellation_reason: 'abandoned' }).catch(() => {})
  console.warn(row.log, 'the payment made ready is not on its booking', { booking: row.bookingId, status: now?.status ?? null, said: error?.message ?? nowErr?.message ?? 'it had moved on' })
  if (now?.status === 'paid') return { state: 'paid' }
  // A declined one is still the guest's to pay for: the next tap starts it afresh.
  if (nowErr || now?.status === 'pending' || now?.status === 'failed') return { state: 'again' }
  return { state: 'ended' }
}
