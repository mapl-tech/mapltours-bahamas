import { COUNTRY, CONTACT_EMAIL } from '../region'
import { createServiceClient } from '@/lib/supabase/service'
import { sendEmail, operatorAlertRecipients } from '@/lib/email/send'
import { claimEmailChannel, releaseEmailChannel } from '@/lib/email/claim'
import BookingCancelled from '@/emails/BookingCancelled'
import OperatorCancellationAlert from '@/emails/OperatorCancellationAlert'
import RefundRequested from '@/emails/RefundRequested'
import OperatorRefundApproval from '@/emails/OperatorRefundApproval'
import RefundDeclined from '@/emails/RefundDeclined'
import { earliestServiceStart } from '@/lib/booking-window'
import { transferTitle } from '@/lib/transfer-legs'
import { sendPartyCancellation } from '@/lib/travel-party-server'

/**
 * Cancellation notifications, shared by BOTH refund paths:
 *
 *   • POST /api/bookings/[id]/cancel  (traveler cancels in the app)
 *   • charge.refunded webhook          (someone refunds in the Dashboard)
 *
 * Living here rather than in either caller means a Dashboard refund notifies
 * the traveler and stands the driver down exactly like a self-serve one. A
 * refund that silently leaves a creator holding a slot is the failure this
 * exists to prevent.
 *
 * Every send is guarded by a claimed column, so the webhook's retries (it
 * returns 5xx on failure and Stripe redelivers) cannot double-send.
 */

const CUSTOMER_CHANNEL = 'cancellation_email_sent_at'
const OPS_CHANNEL = 'ops_cancellation_email_sent_at'

// Same distribution list as booking alerts. Kept in sync deliberately: ops
// needs cancellations at the same addresses that receive the bookings. Unset,
// this site's own contact inbox alone (lib/email/booking says why).
const OPS_RECIPIENTS_DEFAULT = [CONTACT_EMAIL]

function resolveOpsRecipients(): string[] {
  const raw = process.env.OPERATIONS_EMAIL
  if (!raw) return OPS_RECIPIENTS_DEFAULT
  const parsed = raw.split(',').map((s) => s.trim()).filter(Boolean)
  return parsed.length > 0 ? parsed : OPS_RECIPIENTS_DEFAULT
}

function humanizeId(id: string): string {
  return 'MAPL-' + id.slice(0, 8).toUpperCase()
}

/* eslint-disable-next-line @typescript-eslint/no-explicit-any */
type Row = any

interface CancellationItem {
  title: string
  destination: string
  date: string
  travelers: number
}

/** Shape tour items and transfer legs into one display row set. */
export function shapeItems(booking: Row, rows: Row[]): CancellationItem[] {
  const isTransfer = booking.booking_type === 'transfer'
  return (rows ?? []).map((i: Row) =>
    isTransfer
      ? {
          title: transferTitle(i),
          destination: i.hotel ?? i.destination ?? COUNTRY,
          // A hotel-to-airport one-way has no arrival_at: its date is the pickup.
          date: (i.arrival_at || i.departure_at || '').slice(0, 10),
          travelers: i.passengers ?? i.travelers ?? 1,
        }
      : {
          title: i.title ?? 'Experience',
          destination: i.destination ?? '',
          date: i.date ?? '',
          travelers: i.travelers ?? 1,
        },
  )
}

/**
 * The traveler's cancellation subject, chosen from where the refund went.
 * "Your refund is on its way" is only true of a card refund: gift-card
 * credit is back on the card straight away, and a gift-covered booking with
 * no PaymentIntent refunds entirely as credit (lib/refund-pricing). A subject
 * that promised money heading to a card that was never charged is how
 * "my bank never got it" tickets start.
 */
export function cancellationSubject(p: {
  bookingRef: string
  currency: string
  cashRefund: number
  giftRefund: number
  isTransfer?: boolean
  /** The gift credit has not landed yet; ops is adding it by hand. */
  giftCreditPending?: boolean
}): string {
  const money = (n: number) => `${p.currency === 'USD' ? '$' : `${p.currency} `}${n.toFixed(2)}`
  const cash = Number.isFinite(p.cashRefund) ? p.cashRefund : 0
  const gift = Number.isFinite(p.giftRefund) ? p.giftRefund : 0
  if (cash > 0 && gift > 0) {
    return p.giftCreditPending
      ? `Cancelled, ${money(cash)} back to your card and ${money(gift)} being added to your gift card (${p.bookingRef})`
      : `Cancelled, ${money(cash)} back to your card and ${money(gift)} to your gift card (${p.bookingRef})`
  }
  if (gift > 0) {
    return p.giftCreditPending
      ? `Cancelled, ${money(gift)} is being added to your gift card (${p.bookingRef})`
      : `Cancelled, ${money(gift)} is back on your gift card (${p.bookingRef})`
  }
  if (cash > 0) return `Cancelled, your ${money(cash)} refund is on its way (${p.bookingRef})`
  return `Your ${p.isTransfer ? 'transfer' : 'booking'} is cancelled (${p.bookingRef})`
}

export interface CancellationEmailResult {
  customer: 'sent' | 'skipped' | 'failed'
  ops: 'sent' | 'skipped' | 'failed'
  /** Cancellations only: the driver's blind copy of the stand-down, without the money (after the office's alert). */
  driver?: 'sent' | 'skipped' | 'failed'
}

/**
 * Send both cancellation emails for an already-refunded booking.
 *
 * Never throws: a refund has already succeeded by the time this runs, and
 * failing the caller over an email would misreport the money as un-refunded.
 * Failures are logged and reported in the return value instead.
 */
export async function sendCancellationEmails(
  bookingId: string,
  opts: {
    source?: 'self-serve' | 'dashboard'
    /**
     * The gift-card share of this refund did NOT land (the admin refund's
     * gift credit failed, and ops is adding it by hand). The guest is told
     * it is being added, never that it is available now.
     */
    giftCreditPending?: boolean
  } = {},
): Promise<CancellationEmailResult> {
  const result: CancellationEmailResult = { customer: 'skipped', ops: 'skipped' }
  let customerClaim: 'claimed' | 'lost' | 'error'
  let opsClaim: 'claimed' | 'lost' | 'error'

  try {
    const supabase = createServiceClient()
    const { data, error } = await supabase
      .from('bookings')
      .select(
        'id, email, first_name, last_name, phone, currency, booking_type, total_paid, refund_amount, admin_charge, refund_quoted_cash, refund_quoted_gift, gift_card_amount, cancellation_email_sent_at, ops_cancellation_email_sent_at, booking_items(*)',
      )
      .eq('id', bookingId)
      .maybeSingle()

    if (error || !data) {
      console.error('[cancellation-email] booking lookup failed', bookingId, error?.message)
      return { customer: 'failed', ops: 'failed' }
    }

    const booking = data as Row
    const bookingRef = humanizeId(booking.id)
    const currency = (booking.currency ?? 'USD').toUpperCase()
    const isTransfer = booking.booking_type === 'transfer'
    const items = shapeItems(booking, booking.booking_items)

    const totalPaid = Number(booking.total_paid ?? 0)
    const refundAmount = Number(booking.refund_amount ?? 0)
    // Derive rather than trust, so a Dashboard refund of an odd amount still
    // shows a charge line that reconciles against what was actually paid.
    const adminCharge = booking.admin_charge != null
      ? Number(booking.admin_charge)
      : Math.max(0, totalPaid - refundAmount)

    // Where the refund actually went. The stored quote is authoritative; a
    // Dashboard refund with no quote is all cash unless a gift funded part of
    // the booking, in which case the cash half is capped at what Stripe could
    // ever have captured and the remainder is store credit.
    const quotedCash = booking.refund_quoted_cash != null ? Number(booking.refund_quoted_cash) : null
    const quotedGift = booking.refund_quoted_gift != null ? Number(booking.refund_quoted_gift) : null
    const giftFunded = Number(booking.gift_card_amount ?? 0)
    const cashCaptured = Math.max(0, totalPaid - giftFunded)
    const cashRefund = quotedCash ?? Math.min(refundAmount, cashCaptured)
    // With no stored quote this is a refund made by hand in the Stripe
    // Dashboard, and `refund_amount` is then the CASH Stripe sent back, nothing
    // more. The gift card's share is credited separately by the webhook, by
    // one rule (app/api/webhooks/stripe handleChargeRefunded): all of it when
    // the cash was refunded in full, the same proportion when it was not.
    // The receipt used to leave it out: "Amount paid $100.00 ... Refunded to
    // your card $60.00" for a guest whose other $40 had gone back onto their
    // gift card, with nothing saying so. Same rule here, so the two agree.
    const dashboardGift = quotedGift == null && giftFunded > 0
    const giftRefund = quotedGift ?? (dashboardGift
      ? (cashCaptured > 0 && refundAmount < cashCaptured ? Math.round(giftFunded * (refundAmount / cashCaptured) * 100) / 100 : giftFunded)
      : Math.max(0, refundAmount - cashRefund))
    // What the receipt totals and reconciles against: card and gift together.
    const refundTotal = dashboardGift ? Math.round((cashRefund + giftRefund) * 100) / 100 : refundAmount
    const keptCharge = dashboardGift ? Math.max(0, Math.round((totalPaid - refundTotal) * 100) / 100) : adminCharge

    const firstName = booking.first_name ?? null
    const customerName = [booking.first_name, booking.last_name].filter(Boolean).join(' ') || 'Traveler'

    // ── Traveler receipt ──
    if (!booking.email) {
      console.warn('[cancellation-email] no email on booking', bookingId)
      result.customer = 'failed'
    } else if (booking.cancellation_email_sent_at) {
      result.customer = 'skipped'
    } else if ((customerClaim = await claimEmailChannel(supabase, bookingId, CUSTOMER_CHANNEL)) === 'error') {
      // Nobody holds the channel and nothing was sent; say failed, not skipped.
      result.customer = 'failed'
    } else if (customerClaim === 'claimed') {
      const res = await sendEmail({
        to: booking.email,
        subject: cancellationSubject({ bookingRef, currency, cashRefund, giftRefund, isTransfer, giftCreditPending: opts.giftCreditPending }),
        react: BookingCancelled({
          bookingRef, firstName, totalPaid, refundAmount: refundTotal, adminCharge: keptCharge, currency, isTransfer, items,
          cashRefund, giftRefund, giftCreditPending: opts.giftCreditPending,
        }),
        tags: [{ name: 'type', value: 'booking-cancelled' }],
      })
      if (res.ok) {
        result.customer = 'sent'
        // The travel party (lib/travel-party-server): anyone sent the trip is
        // told it is off, the trip only, no money. Best effort, after the
        // guest's receipt went; never changes this result.
        await sendPartyCancellation(supabase, bookingId)
      } else {
        await releaseEmailChannel(supabase, bookingId, CUSTOMER_CHANNEL)
        result.customer = 'failed'
      }
    }

    // ── Ops alert ──
    const opsRecipients = resolveOpsRecipients()
    if (opsRecipients.length === 0) {
      result.ops = 'failed'
    } else if (booking.ops_cancellation_email_sent_at) {
      result.ops = 'skipped'
    } else if ((opsClaim = await claimEmailChannel(supabase, bookingId, OPS_CHANNEL)) === 'error') {
      result.ops = 'failed'
    } else if (opsClaim === 'claimed') {
      const res = await sendEmail({
        to: opsRecipients,
        subject: `CANCELLED: ${bookingRef} · ${customerName} · stand down`,
        react: OperatorCancellationAlert({
          bookingRef,
          customerName,
          customerEmail: booking.email ?? null,
          customerPhone: booking.phone ?? null,
          totalPaid, refundAmount, adminCharge, currency, isTransfer,
          source: opts.source ?? 'self-serve',
          items,
        }),
        tags: [{ name: 'type', value: 'ops-cancellation' }],
      })
      if (res.ok) {
        result.ops = 'sent'
        // The partner who runs the trip is told it is off, as they are told when it is booked (the owner's rule:
        // BCC, never CC, and a copy without the money). Their inbox is the one the new-booking alert reaches
        // (operatorAlertRecipients). The copy goes to the office with the partner in BCC, never To or CC, and
        // without the Money section. Only after the office's alert went, so the office claim makes it once (and a
        // Resend key); it never throws and never changes what the office or the guest were sent.
        result.driver = 'skipped'
        try {
          const office = new Set(opsRecipients.map((e) => e.trim().toLowerCase()))
          const guest = String(booking.email ?? '').trim().toLowerCase()
          // The partner who runs this booking: the transport partner for a ride, the tour partner for a tour.
          const driver = operatorAlertRecipients([], booking.booking_type === 'transfer' ? 'transfer' : 'tour').filter((e) => !office.has(e) && e !== guest)
          if (driver.length) {
            const copy = await sendEmail({
              to: opsRecipients,
              bcc: driver,
              subject: `CANCELLED: ${bookingRef} · ${customerName} · stand down · driver's copy`,
              react: OperatorCancellationAlert({
                bookingRef,
                customerName,
                customerEmail: booking.email ?? null,
                customerPhone: booking.phone ?? null,
                totalPaid, refundAmount, adminCharge, currency, isTransfer,
                source: opts.source ?? 'self-serve',
                showMoney: false,
                items,
              }),
              tags: [{ name: 'type', value: 'driver-cancellation' }],
              idempotencyKey: `cancel-driver-copy/${bookingId}`,
              timeoutMs: 3500,
            })
            result.driver = copy.ok ? 'sent' : 'failed'
            if (!copy.ok) console.error('[cancellation-email] driver copy failed', bookingId)
          }
        } catch {
          result.driver = 'failed'
        }
      } else {
        await releaseEmailChannel(supabase, bookingId, OPS_CHANNEL)
        result.ops = 'failed'
      }
    }

    return result
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'unknown'
    console.error('[cancellation-email] threw', bookingId, msg)
    return { customer: 'failed', ops: 'failed' }
  }
}

/* ────────────────────────────────────────────────────────────────────────
 * Approval-flow notifications
 *
 * These fire on the traveler's request and on the admin's decision. Neither
 * is retried by an external system the way the Stripe webhook is, and both
 * call sites are already guarded by a conditional update on refund_state, so
 * they need no claim columns of their own to stay single-send.
 * ──────────────────────────────────────────────────────────────────────── */

/** Shared loader for the approval-flow emails. */
async function loadForRefundEmail(bookingId: string) {
  const supabase = createServiceClient()
  const { data, error } = await supabase
    .from('bookings')
    .select(
      'id, email, first_name, last_name, phone, currency, booking_type, total_paid, refund_quoted_amount, refund_quoted_admin_charge, booking_items(*)',
    )
    .eq('id', bookingId)
    .maybeSingle()
  if (error || !data) {
    console.error('[refund-email] lookup failed', bookingId, error?.message)
    return null
  }
  const booking = data as Row
  const totalPaid = Number(booking.total_paid ?? 0)
  const refundAmount = Number(booking.refund_quoted_amount ?? 0)
  const adminCharge = booking.refund_quoted_admin_charge != null
    ? Number(booking.refund_quoted_admin_charge)
    : Math.max(0, totalPaid - refundAmount)
  return {
    booking,
    bookingRef: humanizeId(booking.id),
    currency: (booking.currency ?? 'USD').toUpperCase(),
    isTransfer: booking.booking_type === 'transfer',
    items: shapeItems(booking, booking.booking_items),
    totalPaid,
    refundAmount,
    adminCharge,
    firstName: booking.first_name ?? null,
    customerName: [booking.first_name, booking.last_name].filter(Boolean).join(' ') || 'Traveler',
  }
}

/**
 * Traveler asked to cancel: acknowledge to them, and put it in front of ops.
 * Money has NOT moved at this point and both emails say so.
 */
export async function sendRefundRequestEmails(
  bookingId: string,
): Promise<CancellationEmailResult> {
  const result: CancellationEmailResult = { customer: 'skipped', ops: 'skipped' }
  try {
    const ctx = await loadForRefundEmail(bookingId)
    if (!ctx) return { customer: 'failed', ops: 'failed' }
    const {
      booking, bookingRef, currency, isTransfer, items,
      totalPaid, refundAmount, adminCharge, firstName, customerName,
    } = ctx

    if (booking.email) {
      const res = await sendEmail({
        to: booking.email,
        subject: `Got your cancellation request (${bookingRef})`,
        react: RefundRequested({
          bookingRef, firstName, totalPaid, refundAmount, adminCharge, currency, isTransfer,
        }),
        tags: [{ name: 'type', value: 'refund-requested' }],
      })
      result.customer = res.ok ? 'sent' : 'failed'
    } else {
      result.customer = 'failed'
    }

    const opsRecipients = resolveOpsRecipients()
    if (opsRecipients.length) {
      const start = earliestServiceStart(booking.booking_items ?? [])
      const res = await sendEmail({
        to: opsRecipients,
        subject: `APPROVAL NEEDED: ${bookingRef} · ${customerName} · refund requested`,
        react: OperatorRefundApproval({
          bookingRef,
          bookingId: booking.id,
          customerName,
          customerEmail: booking.email ?? null,
          customerPhone: booking.phone ?? null,
          totalPaid, refundAmount, adminCharge, currency, isTransfer,
          serviceStartsAt: start ? start.toISOString() : null,
          items,
        }),
        tags: [{ name: 'type', value: 'ops-refund-approval' }],
      })
      result.ops = res.ok ? 'sent' : 'failed'
    } else {
      result.ops = 'failed'
    }
    return result
  } catch (err) {
    console.error('[refund-email] request threw', bookingId, err instanceof Error ? err.message : 'unknown')
    return { customer: 'failed', ops: 'failed' }
  }
}

/**
 * Admin declined. Only the traveler is told; ops made the decision.
 */
export async function sendRefundDeclinedEmail(
  bookingId: string,
  reason: string | null,
): Promise<CancellationEmailResult> {
  try {
    const ctx = await loadForRefundEmail(bookingId)
    if (!ctx) return { customer: 'failed', ops: 'skipped' }
    if (!ctx.booking.email) return { customer: 'failed', ops: 'skipped' }

    const res = await sendEmail({
      to: ctx.booking.email,
      subject: `About your cancellation request: ${ctx.bookingRef}`,
      react: RefundDeclined({
        bookingRef: ctx.bookingRef,
        firstName: ctx.firstName,
        isTransfer: ctx.isTransfer,
        reason: reason && reason.trim() ? reason.trim() : null,
      }),
      tags: [{ name: 'type', value: 'refund-declined' }],
    })
    return { customer: res.ok ? 'sent' : 'failed', ops: 'skipped' }
  } catch (err) {
    console.error('[refund-email] decline threw', bookingId, err instanceof Error ? err.message : 'unknown')
    return { customer: 'failed', ops: 'skipped' }
  }
}
