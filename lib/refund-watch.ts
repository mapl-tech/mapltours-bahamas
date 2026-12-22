import 'server-only'
import type Stripe from 'stripe'
import { PAYMENT_SITE } from '@/lib/payment-labels'

/**
 * Refunds that Stripe took and that never reached the guest (docs.stripe.com/refunds, read Dec 21 2026).
 *
 * "A refund can appear to succeed and later fail": the guest's card is closed, and up to 30 days on their bank sends the
 * money back to our Stripe balance. And one that our balance cannot cover waits there, for 45 days at most, and then
 * fails. By that time the trip is off, the guest has been told the money is on its way, and everything here says
 * "refunded".
 *
 * Stripe tells of it with one message, `refund.failed`, and with no email. That message has to be ticked by hand when
 * the webhook is set up, and one that nobody ticked is missed in silence. So Stripe is asked instead, by the job that
 * finishes what was begun (lib/unfinished), and the office is told: only a person can find another way to pay a guest.
 */

/** 45 days of waiting, 30 for a bank to send it back, and a few to spare. */
export const WATCH_DAYS = 80
/** A page is a hundred refunds. */
const MOST_PAGES = 10

export interface StuckRefund {
  id: string
  why: 'came back' | 'waits'
  cents: number
  /** Stripe's own word for why it failed. */
  reason: string | null
  paymentId: string
  /** One of the two, or neither for a payment that says nothing of itself. */
  bookingId: string | null
  giftCardId: string | null
}

/** Never throws: `error` when Stripe could not be asked. */
export async function stuckRefunds(stripe: Pick<Stripe, 'refunds'>, nowMs: number): Promise<{ refunds: StuckRefund[]; error: string | null }> {
  const refunds: StuckRefund[] = []
  try {
    let after: string | undefined
    for (let page = 0; page < MOST_PAGES; page++) {
      const { data, has_more } = await stripe.refunds.list({
        created: { gte: Math.floor(nowMs / 1000) - WATCH_DAYS * 86_400 }, limit: 100, expand: ['data.payment_intent'], ...(after ? { starting_after: after } : {}),
      })
      for (const r of data) {
        const why = r.status === 'failed' ? 'came back' : r.status === 'pending' && r.pending_reason === 'insufficient_funds' ? 'waits' : null
        const pi = typeof r.payment_intent === 'object' ? r.payment_intent : null
        // The account may be shared with a sister site, whose refunds are its own office's.
        if (!why || pi?.metadata?.site !== PAYMENT_SITE) continue
        refunds.push({
          id: r.id, why, cents: r.amount, reason: r.failure_reason ?? null, paymentId: pi.id,
          bookingId: pi.metadata.booking_id ?? null, giftCardId: pi.metadata.gift_card_id ?? null,
        })
      }
      if (!has_more || !data.length) break
      after = data[data.length - 1].id
    }
    return { refunds, error: null }
  } catch (e) {
    return { refunds: [], error: e instanceof Error ? e.message : 'no answer' }
  }
}

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`

/** Stripe's reasons, in the office's words. */
const BECAUSE: Record<string, string> = {
  lost_or_stolen_card: 'the card was lost or stolen',
  expired_or_canceled_card: 'the card has expired or been canceled',
  declined: 'a bank declined it',
  merchant_request: 'it was called off from our side',
  insufficient_funds: 'our Stripe balance stayed too low to pay it for 45 days',
}

/** What the office is told about one, before the lines that say whose it is. */
export function stuckRefundWords(r: StuckRefund): { title: string; body: string; lines: string[] } {
  const lines = [`Refund: ${usd(r.cents)}, ${r.id}`, `Payment: ${r.paymentId}`]
  if (r.why === 'waits') {
    return {
      title: 'A refund is waiting for our Stripe balance',
      body: `Our Stripe balance is lower than this refund, so Stripe is holding it and the guest does not have their money yet. It goes by itself once the balance covers it, and fails after 45 days. Add money to the balance in the Stripe Dashboard, so that the guest is not kept waiting.`,
      lines,
    }
  }
  if (r.reason === 'charge_for_pending_refund_disputed') {
    return {
      title: 'A refund could not be sent',
      body: 'The guest disputed this payment with their bank while the refund was waiting, so Stripe did not send it. Do not pay them another way, or they are paid twice: accept the dispute in the Stripe Dashboard, or answer it.',
      lines,
    }
  }
  return {
    title: 'A refund came back',
    body: 'Stripe took this refund and could not get it to the guest. The money is back in our Stripe balance and the guest does not have it. Write to them and agree another way to pay them.',
    lines: [...lines, `Why: ${(r.reason && BECAUSE[r.reason]) || 'Stripe does not say'}`],
  }
}
