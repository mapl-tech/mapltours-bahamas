import 'server-only'
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import { sendCancellationEmails, type CancellationEmailResult } from '@/lib/email/cancellation'
import { refundToGiftCard } from '@/lib/gift-redemption'
import { removeBookingFromCalendar, updateBookingInCalendar } from '@/lib/google-calendar'
import { REFUND_POLICY_TAG } from '@/lib/refund-pricing'
import { refundSplit, toCents, type Money } from '@/lib/refund-split'

/**
 * What a refund owes once it has been decided, in an order where every step can be done again.
 *
 * Deciding and paying are two things. The decision is one write: the booking becomes 'refunded', with its figures. After
 * it come Stripe, the gift card, the two emails and the calendar, and a request cut off among them left a guest with
 * nothing: the office's second press was told the booking was "not awaiting a decision", the money was never sent, and
 * nobody heard (Dec 21 2026, with each outside call failed in turn).
 *
 * So the booking carries `refund_settled_at` (migration 049), written when all of it is done, and whoever finds it
 * missing calls this again: the office pressing Approve once more, Stripe repeating its message, or the job that
 * finishes things (lib/unfinished). Stripe is asked what it has already sent back, the gift card is credited once
 * (gift_refund), and each email is claimed before it goes, so doing it twice pays nobody twice and writes to nobody twice.
 */

export const REFUND_COLUMNS =
  'id, status, email, refund_state, refund_decided_at, refund_decided_by, refund_settled_at, stripe_payment_id, total_paid, gift_card_id, gift_card_amount, refund_amount, refund_quoted_cash, refund_quoted_gift, currency'

export interface RefundRow {
  id: string
  status: string
  email: string | null
  refund_state: string | null
  refund_decided_at: string | null
  /** The admin who approved it. Null for a refund made by hand at Stripe. */
  refund_decided_by: string | null
  refund_settled_at?: string | null
  stripe_payment_id: string | null
  total_paid: Money
  gift_card_id: string | null
  gift_card_amount: Money
  /** Dollars back in all, or for one made at Stripe what Stripe sent back. */
  refund_amount: Money
  refund_quoted_cash: Money
  refund_quoted_gift: Money
  currency?: string | null
}

/** Cents still to go to the bank card, and to the gift card. One made by hand at Stripe has sent the first already, which is how we heard. */
export function refundShares(b: RefundRow): { cash: number; gift: number } {
  const byHand = !b.refund_decided_by
  const { cash, gift } = refundSplit(b, byHand)
  return { cash: byHand ? 0 : cash, gift }
}

/**
 * `cents`: what went back, which is more than was asked for when the office had sent all of it by hand meanwhile.
 * `back`: what Stripe shows on this payment already, in cents, when it is less than was owed.
 */
type Sent = { id: string; cents: number } | { state: 'refused'; message: string } | { state: 'unknown'; message: string; back?: number }

/**
 * Did Stripe say no? Only an answer of its own in the 400s, and not "busy" (409, 429), is one.
 *
 * Silence is not: a refund that Stripe was slow over was called refused because it was not on the list yet, the trip
 * went back on, and the money went back a moment later (found by an independent review, Dec 21 2026). Nor is a failure
 * of Stripe's own, which may come after the work was done.
 */
const saidNo = (e: unknown): boolean => {
  const status = (e as { statusCode?: number } | null)?.statusCode ?? 0
  return status >= 400 && status < 500 && status !== 409 && status !== 429
}
const failedItself = (e: unknown): boolean => ((e as { statusCode?: number } | null)?.statusCode ?? 0) >= 500

/** Send the bank card's part back, once for one decision. */
async function sendBack(stripe: Pick<Stripe, 'refunds'>, b: RefundRow, amount: number, again: boolean): Promise<Sent> {
  // Ours, or as much made by hand in the Dashboard while this one was stuck:
  // asked for again on top of that, Stripe refuses it, and a refused refund
  // puts the trip back on for a guest who has their money.
  //
  // Ours counts whatever became of it. One that the guest's bank sent back is
  // the office's to pay some other way, and they are told (lib/unfinished): made
  // again here on top of that, the guest would be paid twice.
  //
  // With ours, what was sent by hand after it counts too: the office let the
  // rest go as well, and the guest was told the smaller sum (a review, Dec 21
  // 2026). What went back before it was a kindness of its own.
  const onPayment = async (): Promise<{ made: { id: string; cents: number } | null; back: number }> => {
    const all = (await stripe.refunds.list({ payment_intent: b.stripe_payment_id!, limit: 100 })).data
    const ours = all.find((r) => r.metadata?.booking_id === b.id)
    const good = all.filter((r) => r.status !== 'failed' && r.status !== 'canceled')
    const back = good.reduce((sum, r) => sum + r.amount, 0)
    if (!ours) return { made: back >= amount ? { id: good[0].id, cents: back } : null, back }
    const since = good.filter((r) => r.id !== ours.id && r.created >= ours.created).reduce((sum, r) => sum + r.amount, 0)
    return { made: { id: ours.id, cents: Math.max(ours.amount, (good.includes(ours) ? ours.amount : 0) + since) }, back }
  }
  const say = (e: unknown) => (e instanceof Error ? e.message : 'no answer')
  if (again) {
    try {
      const before = await onPayment()
      if (before.made) return before.made
    } catch (e) {
      return { state: 'unknown', message: say(e) }
    }
  }
  // One key for one decision. Stripe gives a repeated key its FIRST answer
  // for a day, a failure included: keyed on the booking alone, a refund
  // that failed once and was approved again failed all day.
  let key = `refund:${b.id}:${Date.parse(b.refund_decided_at ?? '') || 0}`
  for (let attempt = 0; ; attempt++) {
    try {
      const refund = await stripe.refunds.create(
        {
          payment_intent: b.stripe_payment_id!,
          amount,
          reason: 'requested_by_customer',
          metadata: {
            booking_id: b.id,
            approved_by: b.refund_decided_by ?? '',
            // Read from the rule itself (lib/refund-pricing), never typed, so
            // the record cannot fall behind the rule.
            policy: REFUND_POLICY_TAG,
          },
        },
        { idempotencyKey: key },
      )
      return { id: refund.id, cents: amount }
    } catch (e) {
      // Whatever it said, look before believing it: the refund may be there.
      let now: Awaited<ReturnType<typeof onPayment>>
      try {
        now = await onPayment()
      } catch {
        return { state: 'unknown', message: say(e) }
      }
      if (now.made) return now.made
      // Part of it has gone back by hand. That is money moved, so nothing here
      // puts the trip back on; a person sends the rest.
      if (saidNo(e)) return now.back > 0 ? { state: 'unknown', message: say(e), back: now.back } : { state: 'refused', message: say(e) }
      // A failure of Stripe's own is what that key answers for a day. Asked
      // before, and still nothing on the payment: the next key. Were both to
      // go through after all, the second would be more than the payment holds,
      // and Stripe refuses that.
      if (again && failedItself(e) && attempt < 2) { key = `${key}:x`; continue }
      return { state: 'unknown', message: say(e) }
    }
  }
}

/** The most the ops calendar may add. It runs after the money and the emails, and a Google stall must not hold up either answer. */
const CALENDAR_BUDGET_MS = 3_000

/**
 * Take a refunded booking off the shared ops calendar. Best-effort and never a gate: a failure is logged for a human.
 * Without it the office was emailed "CANCELLED, stand down" while the calendar still showed the pickup with the guest's
 * name, phone and hotel.
 */
async function removeFromOpsCalendar(bookingId: string): Promise<void> {
  return onOpsCalendar(bookingId, 'removal', () => removeBookingFromCalendar(bookingId))
}

/** A refund nobody could confirm took the trip off the calendar, and then Stripe said no: the trip is on, so it goes back. */
async function putBackOnOpsCalendar(supabase: SupabaseClient, bookingId: string): Promise<void> {
  return onOpsCalendar(bookingId, 'return', async () => {
    const { data, error } = await supabase.from('bookings').select('*, booking_items(*)').eq('id', bookingId).eq('status', 'paid').maybeSingle()
    if (error || !data) return { ok: false, reason: error?.message ?? 'the booking is not paid' }
    const { booking_items: items, ...booking } = data as Record<string, unknown> & { booking_items: never[] }
    return updateBookingInCalendar(booking as never, items ?? [])
  })
}

async function onOpsCalendar(bookingId: string, what: 'removal' | 'return', call: () => Promise<{ ok: boolean; reason?: string }>): Promise<void> {
  const byHand = what === 'removal' ? '[refund] ops calendar event NOT removed, delete it by hand' : '[refund] ops calendar event NOT put back, add it by hand'
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const res = await Promise.race([
      call(),
      new Promise<{ ok: false; reason: string }>((resolve) => {
        timer = setTimeout(() => resolve({ ok: false, reason: `no answer within ${CALENDAR_BUDGET_MS} ms` }), CALENDAR_BUDGET_MS)
      }),
    ])
    if (!res.ok && res.reason !== 'not configured') console.error(byHand, { booking: bookingId, reason: res.reason })
  } catch (err) {
    console.error(byHand, { booking: bookingId, error: err instanceof Error ? err.message : String(err) })
  } finally {
    if (timer) clearTimeout(timer)
  }
}

interface Shares { refundId: string | null; cashCents: number; giftCents: number }
export type RefundOutcome =
  /** The money is all back. `told` is false while an email is still owed: the caller, or the job, comes back for it. */
  | ({ state: 'done'; told: boolean; emails: CancellationEmailResult } & Shares)
  /** The bank card's part is back and the gift card's is not, yet. */
  | ({ state: 'gift_owed'; emails: CancellationEmailResult } & Shares)
  /** Stripe said no and nothing moved: the request is back in the office's queue and the trip is on. */
  | { state: 'refused'; message: string }
  /**
   * Nobody can say whether the money went, or part of it went by hand (`back`, in cents). The booking stays cancelled,
   * and Stripe is asked again.
   */
  | { state: 'unknown'; message: string; back?: number }

/**
 * Finish a refund that has been decided. `again`: it may have been begun before, so Stripe is asked first.
 *
 * `tellRefused` is for a caller with no screen to say it on (lib/unfinished): the office is told of a refusal first, and
 * the request goes back in the queue only once they have been. The other way round it was off the job's list with the
 * email still to send, and with the mail server down for that minute nobody ever heard (Dec 21 2026).
 *
 * `giveUp` is the job's too, for an email that has not gone in three days of trying while the money is all back: an
 * address the mail server refuses alarmed the office every day for ever. The office is told once more, and when they
 * have been it is finished.
 */
export async function finishRefund(
  supabase: SupabaseClient,
  stripe: Pick<Stripe, 'refunds'>,
  b: RefundRow,
  { again = false, tellRefused, giveUp }: { again?: boolean; tellRefused?: (stripeSaid: string) => Promise<boolean>; giveUp?: () => Promise<boolean> } = {},
): Promise<RefundOutcome> {
  const { cash, gift } = refundShares(b)
  const byOffice = !!b.refund_decided_by
  /** Write to the booking only while it still stands on THIS decision. */
  const onThisDecision = (patch: Record<string, unknown>) => {
    const q = supabase.from('bookings').update(patch).eq('id', b.id).eq('status', 'refunded').is('refund_settled_at', null)
    return b.refund_decided_at ? q.eq('refund_decided_at', b.refund_decided_at) : q
  }

  let refundId: string | null = null
  let cashCents = cash
  if (cash > 0) {
    const sent: Sent = b.stripe_payment_id ? await sendBack(stripe, b, cash, again) : { state: 'unknown', message: 'the booking has no payment on record' }
    if (!('id' in sent)) {
      if (sent.state === 'refused') {
        if (tellRefused && !(await tellRefused(sent.message))) return sent
        console.error('[refund] Stripe refused it and nothing moved, back in the queue', b.id, sent.message)
        // Never a later one: the job, still busy with a refund Stripe had
        // refused, put the trip back on after the office had approved it
        // again and the money had gone (Dec 21 2026, with the two racing).
        const { error } = await onThisDecision({
          status: 'paid', refund_state: 'requested', refund_decided_at: null, refund_decided_by: null,
          refunded_at: null, refund_amount: null, admin_charge: null,
        })
        if (error) console.error('[refund] could not be put back in the queue, the job tries it again', b.id, error.message)
        else if (again) await putBackOnOpsCalendar(supabase, b.id)
      } else {
        console.error('[refund] nobody can say whether it went, the booking stays cancelled', b.id, sent.message)
        // Cancelled either way: the guest asked for it.
        await removeFromOpsCalendar(b.id)
      }
      return sent
    }
    refundId = sent.id
    // More went back than was approved: the office sent all of it by hand while
    // this one was cut off, or in the same moment. That is what is written down
    // and what the guest is told. They read "$162.00 refund" and a 10% charge
    // over a receipt for $180 (found by an independent review, Dec 21 2026).
    if (sent.cents > cash) {
      cashCents = Math.min(sent.cents, Math.max(cash, toCents(b.total_paid) - toCents(b.gift_card_amount)))
      const { error } = await onThisDecision({
        refund_quoted_cash: cashCents / 100, refund_amount: (cashCents + gift) / 100,
        admin_charge: Math.max(0, toCents(b.total_paid) - cashCents - gift) / 100,
      })
      // Told by the wrong figure is worse than told a little later.
      if (error) return { state: 'unknown', message: `what went back could not be written down: ${error.message}` }
    }
  }

  // After Stripe, so that a refused refund has credited nothing.
  const credited = gift > 0 && b.gift_card_id ? await refundToGiftCard(supabase, b.gift_card_id, b.id, gift / 100) : true
  if (!credited) console.error('[refund] CRITICAL: the gift card share has not landed, retry owed', { booking: b.id, gift_card: b.gift_card_id, owed: gift / 100 })

  // The guest gets their receipt either way: the trip IS cancelled. While the
  // credit is still owed it says the money is being added, never that it is there.
  const emails = await sendCancellationEmails(b.id, { source: byOffice ? 'self-serve' : 'dashboard', ...(credited ? {} : { giftCreditPending: true }) })
  await removeFromOpsCalendar(b.id)

  const shares = { refundId, cashCents, giftCents: gift, emails }
  if (!credited) return { state: 'gift_owed', ...shares }

  // Told means the email went, by this call or with proof that it went before.
  // One that is only marked may be on its way or may never have left, so the
  // refund stays unfinished until somebody knows. A booking with no address
  // can never be written to; that is not work left undone.
  const went = (e: CancellationEmailResult['driver']) => e === undefined || e === 'sent' || e === 'skipped'
  let told = (went(emails.customer) || !b.email) && went(emails.ops) && went(emails.driver)
  // Not one that another request is sending this moment: only one that failed.
  if (!told && giveUp && [emails.customer, emails.ops, emails.driver].includes('failed')) told = await giveUp()
  if (told) {
    // What we kept, by the one rule (lib/refund-split). For one made at Stripe
    // it is measured against what the bank card paid, never the whole price;
    // and the gift card's part kept is kept too, which once read as nothing.
    const kept = byOffice ? {} : { admin_charge: refundSplit(b, true).kept / 100 }
    const settle = onThisDecision({ refund_settled_at: new Date().toISOString(), ...kept })
    // Made at Stripe and more sent since: never finished under the old figure.
    const { data: settled, error } = await (byOffice ? settle : settle.eq('refund_amount', Number(b.refund_amount))).select('id')
    // Unmarked, it is done once more by the job, and every step finds itself done.
    if (error) console.error('[refund] finished, but not marked as finished', b.id, error.message)
    else if (!settled?.length && !byOffice) told = false
  }
  return { state: 'done', told, ...shares }
}
