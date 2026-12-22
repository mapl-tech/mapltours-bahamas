import 'server-only'
import { createElement } from 'react'
import type Stripe from 'stripe'
import type { createServiceClient } from '@/lib/supabase/service'
import OpsAlert from '@/emails/OpsAlert'
import { announceOnce } from '@/lib/email/announce'
import { resolveOpsRecipients, type BookingItemRow, type BookingRow } from '@/lib/email/booking'
import { REFUND_EMAILS, sendRefundDeclinedEmail, sendRefundRequestEmails } from '@/lib/email/cancellation'
import { CONFIRMATION_SEND } from '@/lib/email/confirmation-send'
import { sendGiftCardEmails } from '@/lib/email/gift-card'
import { operatorAlertRecipients, sendEmail } from '@/lib/email/send'
import { addSettledBookingToOpsCalendar } from '@/lib/ops-calendar'
import { giftRef } from '@/lib/payment-labels'
import { REFUND_COLUMNS, finishRefund, refundShares, type RefundRow } from '@/lib/refund-finish'
import { stuckRefundWords, stuckRefunds } from '@/lib/refund-watch'
import { isUuid } from '@/lib/uuid'

/**
 * What was begun and never finished, finished.
 *
 * A purchase or a refund is a dozen calls to the database, Stripe and the mail server, from a function that has ten
 * seconds and can be cut off anywhere among them. Stripe repeats its message for three days, which heals a card
 * payment. Nothing repeats a trip a gift card paid for in full, a refund the office approved, or an email that was
 * marked as sent a moment before the function stopped. With every one of those calls failed in turn (Dec 21 2026), a
 * guest was owed money, and the partner had a ride nobody had told them about, with not a word anywhere.
 *
 * So every fifteen minutes this looks for each kind of loose end and calls the very code that should have finished it.
 * All of it can be called again: money moves once (migration 049, lib/refund-finish) and each email goes once
 * (lib/email/claim). What still cannot be finished is told to the office, for a person to do.
 *
 * A refund stays on the list until it is finished, however old. After three days it used to be nobody's: the office sent
 * the missing $112 by hand on the fourth, as they had been asked to, and the guest was never told and never had the gift
 * card's share (found by an independent review, Dec 21 2026).
 */

type Db = ReturnType<typeof createServiceClient>

/** No request is still working on its own by then. */
export const LEFT_ALONE_MIN = 5
/** For emails: as long as Stripe goes on repeating a message. Older than that they are the office's, who have been told each day. */
export const LOOK_BACK_DAYS = 3
/** Resend drops a repeat for 24 hours, so an email that MAY have gone is only asked for again well inside that. */
const MAY_HAVE_GONE_HOURS = 20
/** A request may be ended at 10 seconds (lib/email/announce). Nothing is begun that might not be finished: the next run is fifteen minutes away. */
export const LAST_START_MS = 4_500
/** An email to the office takes 3.5 seconds at most, so it may still go a little later than that. */
export const LAST_WORD_MS = 6_000

export interface UnfinishedRun {
  found: number
  finished: string[]
  stillOwed: string[]
  /** Left for the next run: there was no time to begin them. */
  deferred: number
  /** Lists that could not be read. The run reports itself failed. */
  unread: string[]
}

interface Alert { title: string; body: string; lines: string[] }
interface Loose {
  /** What it is, for the log and the office: "MAPL-1234ABCD, refund". */
  label: string
  id: string
  /** Newest first, whatever kind it is. */
  at: string
  finish: () => Promise<{ done: boolean; tell?: Alert }>
}

const refOf = (id: string) => `MAPL-${id.slice(0, 8).toUpperCase()}`
const said = (ok: boolean) => (ok ? 'sent' : 'NOT SENT')
const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`
const went = (e: string | undefined) => e === undefined || e === 'sent' || e === 'skipped'
const TRIED = 'It is tried again every fifteen minutes for three days.'
const TRIED_ON = 'It is tried again every fifteen minutes until it is done.'

type PaidRow = Pick<BookingRow, 'id' | 'first_name' | 'last_name' | 'email' | 'phone' | 'confirmation_email_sent_at' | 'operator_email_sent_at'> & { paid_at: string }
interface GiftCard { id: string; status: string; recipient_email: string | null; purchaser_email: string | null; paid_at: string; delivered_at: string | null; receipt_sent_at: string | null }

export async function finishWhatWasBegun(supabase: Db, stripe: Pick<Stripe, 'refunds'>, nowMs: number, dry = false): Promise<UnfinishedRun> {
  const startedAt = Date.now()
  const iso = (msAgo: number) => new Date(nowMs - msAgo).toISOString()
  const from = iso(LOOK_BACK_DAYS * 86_400_000)
  const to = iso(LEFT_ALONE_MIN * 60_000)
  const run: UnfinishedRun = { found: 0, finished: [], stillOwed: [], deferred: 0, unread: [] }
  const list = async <T,>(what: string, query: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> => {
    const { data, error } = await query
    if (error) {
      console.error('[unfinished] a list could not be read', what, error.message)
      run.unread.push(what)
    }
    return error ? [] : ((data ?? []) as T[])
  }
  // The newest first, and Supabase answers a thousand rows at most, whatever is asked.
  const between = (column: string, columns: string, table = 'bookings') => supabase.from(table).select(columns)
    .gte(column, from).lte(column, to).order(column, { ascending: false }).limit(1000)

  // Asked now and looked at last, so that a Stripe that does not answer holds up nothing else.
  const atStripe = stuckRefunds(stripe, nowMs)
  const [refunds, paid, asked, declined, cards] = await Promise.all([
    list<RefundRow & { refunded_at: string }>('refunds', supabase.from('bookings').select(`${REFUND_COLUMNS}, refunded_at`)
      .lte('refunded_at', to).order('refunded_at', { ascending: false }).limit(1000).eq('status', 'refunded').is('refund_settled_at', null)),
    list<PaidRow>('paid bookings', between('paid_at', 'id, first_name, last_name, email, phone, paid_at, confirmation_email_sent_at, operator_email_sent_at').eq('status', 'paid')),
    list<{ id: string; refund_requested_at: string }>('refund requests', between('refund_requested_at', 'id, refund_requested_at').eq('status', 'paid').eq('refund_state', 'requested')),
    list<{ id: string; refund_decided_at: string; refund_decline_reason: string | null }>('declined requests', between('refund_decided_at', 'id, refund_decided_at, refund_decline_reason').eq('refund_state', 'declined')),
    list<GiftCard>('gift cards', between('paid_at', 'id, status, recipient_email, purchaser_email, paid_at, delivered_at, receipt_sent_at', 'gift_cards').eq('status', 'active')),
  ])

  // ── Which emails have proof that they went ──
  const recent = (at: string) => Date.parse(at) >= nowMs - MAY_HAVE_GONE_HOURS * 3_600_000
  const names = [
    ...paid.filter((b) => recent(b.paid_at)).flatMap((b) => [`booking-confirmed/${b.id}`, `operator-alert/${b.id}`]),
    ...asked.filter((b) => recent(b.refund_requested_at)).flatMap((b) => [REFUND_EMAILS.requested(b.id), REFUND_EMAILS.approval(b.id)]),
    ...declined.filter((b) => recent(b.refund_decided_at)).map((b) => REFUND_EMAILS.declined(b.id)),
    ...cards.filter((c) => recent(c.paid_at)).flatMap((c) => [`gift-delivered/${c.id}`, `gift-receipt/${c.id}`]),
  ]
  const proven = new Set<string>()
  const chunks = Array.from({ length: Math.ceil(names.length / 80) }, (_, i) => names.slice(i * 80, i * 80 + 80))
  const answers = await Promise.all(chunks.map((some) => supabase.from('sent_emails').select('name').in('name', some)))
  // Nobody can say what went: then nothing that may have gone is asked for again.
  const proofs = answers.every((a) => !a.error)
  if (!proofs) {
    run.unread.push('sent emails')
    console.error('[unfinished] the record of sent emails could not be read', answers.find((a) => a.error)?.error?.message)
  }
  for (const a of answers) for (const row of (a.data ?? []) as { name: string }[]) proven.add(row.name)
  /** Never marked as sent, or marked a while ago with nothing to show for it. */
  const owes = (name: string, at: string, mark: string | null) =>
    mark === null || (proofs && recent(at) && !proven.has(name) && Date.parse(mark) <= nowMs - LEFT_ALONE_MIN * 60_000)
  /** The same for an email with no mark of its own. */
  const missing = (name: string, at: string) => proofs && recent(at) && !proven.has(name)

  const loose: Loose[] = []

  for (const b of refunds) {
    const label = `${refOf(b.id)}, refund`
    loose.push({
      label, id: b.id, at: b.refunded_at,
      finish: async () => {
        const owed = refundShares(b)
        const lines = [`Booking: ${refOf(b.id)}`, `Guest email: ${b.email ?? 'none on the booking'}`, `Payment: ${b.stripe_payment_id ?? 'none, paid by gift card'}`]
        const amounts = [`Owed back to the bank card: ${usd(owed.cash)}`, ...(owed.gift ? [`Owed back to the gift card: ${usd(owed.gift)}`] : [])]
        // The money is all back and an email has not gone in three days of trying: said once more, and finished.
        const lastWord = Date.parse(b.refunded_at) <= nowMs - LOOK_BACK_DAYS * 86_400_000
        const out = await finishRefund(supabase, stripe, b, {
          again: true,
          ...(lastWord ? {
            giveUp: () => tellOffice(label, `refund-emails-given-up/${b.id}`, {
              title: 'Cancellation emails never delivered',
              body: 'This trip is cancelled and the money is back, but an email about it could not be sent in three days of trying. It is not tried again: tell whoever has not heard yourself.',
              lines,
            }),
          } : {}),
          // Told before it goes back in the queue, where this job no longer looks (lib/refund-finish).
          tellRefused: (stripeSaid) => tellOffice(label, `refund-refused/${b.id}/${Date.parse(b.refund_decided_at ?? '') || 0}`, {
            title: 'Stripe refused a refund',
            body: `This refund was approved, but Stripe would not make it and no money moved. The request is back in the queue on the refunds page and the trip is still on. Approve it again, or refund ${usd(owed.cash)} by hand in the Stripe Dashboard and the rest finishes by itself.`,
            lines: [...lines, ...amounts, `Stripe said: ${stripeSaid}`],
          }),
        })
        if (out.state === 'done' && out.told) return { done: true }
        if (out.state === 'refused') return { done: false }
        if (out.state === 'unknown') {
          return {
            done: false,
            tell: out.back
              ? { title: 'A refund that is short', body: `This refund was approved, and Stripe would not send it: ${usd(out.back)} has gone back on this payment already, by hand. The trip is cancelled. Refund the other ${usd(owed.cash - out.back)} in the Stripe Dashboard, and the rest finishes by itself.`, lines: [...lines, ...amounts, `Gone back already: ${usd(out.back)}`] }
              : { title: 'A refund that cannot be confirmed', body: `This refund was approved and Stripe has not said whether it went through. The trip is cancelled. ${TRIED_ON} Look the payment up in the Stripe Dashboard: if ${usd(owed.cash)} has not gone back on it, refund exactly that by hand, and the rest finishes by itself.`, lines: [...lines, ...amounts] },
          }
        }
        if (out.state === 'gift_owed') {
          return { done: false, tell: { title: 'Gift card money still to go back', body: `This trip is cancelled and the guest is owed the amount below on their gift card. It could not be put there. ${TRIED_ON}`, lines: [...lines, `Owed to the gift card: ${usd(out.giftCents)}`] } }
        }
        // Marked a moment ago by somebody who may be sending it now, the office's own press: the next run knows. Said to be
        // undelivered, it was an alarm about an email on its way.
        if (![out.emails.customer, out.emails.ops, out.emails.driver].includes('failed')) return { done: false }
        return {
          done: false,
          tell: {
            title: 'Cancellation emails not delivered',
            body: `This trip is cancelled and the money is back, but an email about it could not be sent. ${TRIED_ON} Until it goes, tell whoever has not heard yourself.`,
            lines: [...lines, `The guest's: ${said(went(out.emails.customer))}`, `The office's: ${said(went(out.emails.ops))}`, `The partner's: ${said(went(out.emails.ops) && went(out.emails.driver))}`],
          },
        }
      },
    })
  }

  for (const b of paid) {
    if (!owes(`booking-confirmed/${b.id}`, b.paid_at, b.confirmation_email_sent_at) && !owes(`operator-alert/${b.id}`, b.paid_at, b.operator_email_sent_at)) continue
    loose.push({
      label: `${refOf(b.id)}, booking emails`, id: b.id, at: b.paid_at,
      finish: async () => {
        // The whole row and its lines, as the database holds them now: the same
        // email the first try would have sent, so a repeat is known for one.
        const { data, error } = await supabase.from('bookings').select('*, booking_items(*)').eq('id', b.id).maybeSingle()
        if (error) throw new Error(error.message)
        const row = data as (BookingRow & { booking_items: BookingItemRow[] | null }) | null
        if (row?.status !== 'paid') return { done: true }
        const lines = row.booking_items ?? []
        // Its place on the office's calendar too: whatever cut the emails off cut that off with them, and adding it twice does nothing.
        const [out] = await Promise.all([announceOnce(supabase, row, lines), addSettledBookingToOpsCalendar(row as never, lines as never, '[unfinished]')])
        if (out.traveler.ok && out.operator.ok) return { done: true }
        return {
          done: false,
          tell: {
            title: 'Booking emails not delivered',
            body: `This booking is paid, and an email about it could not be sent. ${TRIED} Check that the address below is right, and until it goes, tell whoever has not heard yourself.`,
            lines: [
              `Booking: ${refOf(b.id)}`,
              `Guest: ${[b.first_name, b.last_name].filter(Boolean).join(' ') || 'no name given'}`,
              `Guest email: ${b.email ?? 'none on the booking'}`,
              `Guest phone: ${b.phone ?? 'none on the booking'}`,
              `The guest's confirmation: ${said(out.traveler.ok)}`,
              `The booking alert to the office and the partner: ${said(out.operator.ok)}`,
            ],
          },
        }
      },
    })
  }

  for (const b of asked) {
    const owed = { guest: missing(REFUND_EMAILS.requested(b.id), b.refund_requested_at), office: missing(REFUND_EMAILS.approval(b.id), b.refund_requested_at) }
    if (!owed.guest && !owed.office) continue
    loose.push({
      label: `${refOf(b.id)}, refund request`, id: b.id, at: b.refund_requested_at,
      finish: async () => {
        const out = await sendRefundRequestEmails(b.id, owed)
        if (out.customer !== 'failed' && out.ops !== 'failed') return { done: true }
        return { done: false, tell: { title: 'A refund request is waiting', body: `A guest has asked to cancel this booking, and an email about it could not be sent. ${TRIED} The request is on the refunds page, waiting for a decision.`, lines: [`Booking: ${refOf(b.id)}`, `The guest's acknowledgement: ${said(out.customer !== 'failed')}`] } }
      },
    })
  }

  for (const b of declined) {
    if (!missing(REFUND_EMAILS.declined(b.id), b.refund_decided_at)) continue
    loose.push({
      label: `${refOf(b.id)}, declined request`, id: b.id, at: b.refund_decided_at,
      finish: async () => {
        const out = await sendRefundDeclinedEmail(b.id, b.refund_decline_reason)
        if (out.customer !== 'failed') return { done: true }
        return { done: false, tell: { title: 'A guest has not heard your answer', body: `You declined this guest's request to cancel, and the email telling them could not be sent. ${TRIED} Until it goes, tell them yourself.`, lines: [`Booking: ${refOf(b.id)}`] } }
      },
    })
  }

  for (const c of cards) {
    const delivery = owes(`gift-delivered/${c.id}`, c.paid_at, c.delivered_at)
    const receipt = !!c.purchaser_email && owes(`gift-receipt/${c.id}`, c.paid_at, c.receipt_sent_at)
    if (!delivery && !receipt) continue
    loose.push({
      label: `gift card ${c.id.slice(0, 8)}`, id: c.id, at: c.paid_at,
      finish: async () => {
        const out = await sendGiftCardEmails(c.id)
        if (out.recipient !== 'failed' && out.purchaser !== 'failed') return { done: true }
        return {
          done: false,
          tell: {
            title: 'A gift card has not been delivered',
            body: `This gift card is paid for, and an email about it could not be sent. ${TRIED} Check that the addresses are right, and until it goes, send the code yourself from the gift cards page.`,
            lines: [`For: ${c.recipient_email ?? 'no address'}, ${said(out.recipient !== 'failed')}`, `Bought by: ${c.purchaser_email ?? 'no address'}, ${said(out.purchaser !== 'failed')}`],
          },
        }
      },
    })
  }

  const inTime = () => Date.now() - startedAt <= LAST_START_MS
  const work = async (ends: Loose[]) => {
    run.found += ends.length
    for (const l of ends) {
      if (dry) { run.stillOwed.push(l.label); continue }
      if (!inTime()) { run.deferred += 1; continue }
      const out = await l.finish().catch((e: unknown) => {
        console.error('[unfinished] threw', l.label, e instanceof Error ? e.message : e)
        return { done: false } as Awaited<ReturnType<Loose['finish']>>
      })
      if (out.done) { run.finished.push(l.label); continue }
      run.stillOwed.push(l.label)
      console.error('[unfinished] still owed', l.label)
      // No time for it now, and it is still on the list: the next run says it.
      if (out.tell && Date.now() - startedAt <= LAST_WORD_MS) await tellOffice(l.label, `unfinished/${l.id}`, out.tell)
    }
  }
  // The newest first: one that cannot be finished must never stand in front of one that only needs asking.
  await work(loose.sort((a, b) => b.at.localeCompare(a.at)))
  await work(await neverArrived(supabase, await atStripe, run))
  return run
}

/**
 * Refunds Stripe took that never reached the guest, that the office has not been told of (lib/refund-watch). Nothing here
 * can finish one: telling a person is the end of it, once for each.
 */
async function neverArrived(supabase: Db, stuck: Awaited<ReturnType<typeof stuckRefunds>>, run: UnfinishedRun): Promise<Loose[]> {
  if (stuck.error) {
    console.error('[unfinished] Stripe could not be asked about its refunds', stuck.error)
    run.unread.push('refunds at Stripe')
  }
  if (!stuck.refunds.length) return []
  const named = stuck.refunds.map((r) => ({ r, name: `refund-${r.why.replace(' ', '-')}/${r.id}` }))
  const { data, error } = await supabase.from('sent_emails').select('name').in('name', named.map((x) => x.name))
  if (error) {
    run.unread.push('sent emails')
    return []
  }
  const told = new Set(((data ?? []) as { name: string }[]).map((x) => x.name))
  return named.filter((x) => !told.has(x.name)).map(({ r, name }) => {
    const ref = r.bookingId ? refOf(r.bookingId) : r.giftCardId ? giftRef(r.giftCardId) : r.paymentId
    const label = `${ref}, ${r.why === 'waits' ? 'refund waiting for our balance' : 'refund that came back'}`
    return {
      label, id: r.id, at: '',
      finish: async () => {
        const words = stuckRefundWords(r)
        return { done: await tellOffice(label, name, { ...words, lines: [...(await whose(supabase, r)), ...words.lines] }) }
      },
    }
  })
}

/** Who to write to, as far as our own rows say. */
async function whose(supabase: Db, r: { bookingId: string | null; giftCardId: string | null }): Promise<string[]> {
  if (isUuid(r.bookingId)) {
    const { data, error } = await supabase.from('bookings').select('first_name, last_name, email, phone').eq('id', r.bookingId).maybeSingle()
    if (error) throw new Error(error.message)
    const guest = [data?.first_name, data?.last_name].filter(Boolean).join(' ')
    return [`Booking: ${refOf(r.bookingId)}`, `Guest: ${guest || 'no name given'}`, `Guest email: ${data?.email ?? 'none on the booking'}`, `Guest phone: ${data?.phone ?? 'none on the booking'}`]
  }
  if (isUuid(r.giftCardId)) {
    const { data, error } = await supabase.from('gift_cards').select('purchaser_email').eq('id', r.giftCardId).maybeSingle()
    if (error) throw new Error(error.message)
    return [`Gift card: ${giftRef(r.giftCardId)}`, `Bought by: ${data?.purchaser_email ?? 'no address'}`]
  }
  return []
}

/**
 * The office hears of it, for a person to act on. The words are the same at every run while the same thing is owed, and
 * `dedupe` delivers the same words once a day, so three days of trying is three emails.
 */
async function tellOffice(label: string, name: string, alert: Alert): Promise<boolean> {
  const to = operatorAlertRecipients(resolveOpsRecipients(), 'ops')
  if (!to.length) return true
  const res = await sendEmail({
    to,
    subject: `ACTION NEEDED: ${alert.title}, ${label.split(',')[0]}`,
    react: createElement(OpsAlert, alert),
    tags: [{ name: 'category', value: 'ops_alert' }],
    ...CONFIRMATION_SEND,
    dedupe: name,
  })
  if (!res.ok) console.error('[unfinished] the office could not be told', { label, title: alert.title, error: res.error })
  return res.ok
}
