import { COUNTRY, CONTACT_EMAIL } from '../region'
import { createServiceClient } from '@/lib/supabase/service'
import { sendEmail, operatorAlertRecipients } from '@/lib/email/send'
import { claimEmailChannel, releaseEmailChannel, whatBecameOf } from '@/lib/email/claim'
import { CONFIRMATION_SEND } from '@/lib/email/confirmation-send'
import BookingCancelled from '@/emails/BookingCancelled'
import OperatorCancellationAlert from '@/emails/OperatorCancellationAlert'
import RefundRequested from '@/emails/RefundRequested'
import OperatorRefundApproval from '@/emails/OperatorRefundApproval'
import RefundDeclined from '@/emails/RefundDeclined'
import { earliestServiceStart } from '@/lib/booking-window'
import { refundSplit } from '@/lib/refund-split'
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
 * returns 5xx on failure and Stripe redelivers) cannot double-send. Every one
 * has a name and leaves its proof under it (lib/email/send), so an email that
 * was claimed or asked for and never went is found and sent
 * (lib/refund-finish, lib/unfinished).
 */

const CUSTOMER_CHANNEL = 'cancellation_email_sent_at'
const OPS_CHANNEL = 'ops_cancellation_email_sent_at'

/** What each of these emails is called in the record of what went. */
export const REFUND_EMAILS = {
  guestCancelled: (id: string) => `booking-cancelled/${id}`,
  standDown: (id: string) => `stand-down/${id}`,
  driverCopy: (id: string) => `cancel-driver-copy/${id}`,
  requested: (id: string) => `refund-requested/${id}`,
  approval: (id: string) => `refund-approval/${id}`,
  declined: (id: string) => `refund-declined/${id}`,
} as const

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

/** 'skipped': it had gone already. 'pending': marked by a request that may still be sending it, with no proof yet. */
type Told = 'sent' | 'skipped' | 'failed' | 'pending'
export interface CancellationEmailResult {
  customer: Told
  ops: Told
  /** Cancellations only: the driver's blind copy of the stand-down, without the money (after the office's alert). */
  driver?: Told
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

    // Where the refund went, by the rule that sent it (lib/refund-split), so the
    // subject, the receipt's lines and its total are one set of figures, and
    // what was kept is what is left of the price, whatever was sent by hand.
    const totalPaid = Number(booking.total_paid ?? 0)
    const split = refundSplit(booking, opts.source === 'dashboard')
    const cashRefund = split.cash / 100
    const giftRefund = split.gift / 100
    const refundTotal = split.total / 100
    const keptCharge = split.kept / 100

    const firstName = booking.first_name ?? null
    const customerName = [booking.first_name, booking.last_name].filter(Boolean).join(' ') || 'Traveler'

    /** What its mark says, or null when it is this call's to send. */
    const before = async (column: string, name: string, at: string | null): Promise<'skipped' | 'pending' | null> => {
      const became = at ? await whatBecameOf(supabase, { name, id: bookingId, column, markedAt: at }) : 'never'
      return became === 'went' ? 'skipped' : became === 'unsure' ? 'pending' : null
    }

    /** Our mark on either, should a send have to be taken back. */
    const at = new Date().toISOString()

    // ── Traveler receipt ──
    const tellGuest = async () => {
      let customerClaim: 'claimed' | 'lost' | 'error'
      const name = REFUND_EMAILS.guestCancelled(bookingId)
      const already = await before(CUSTOMER_CHANNEL, name, booking.cancellation_email_sent_at)
      if (!booking.email) {
        console.warn('[cancellation-email] no email on booking', bookingId)
        result.customer = 'failed'
      } else if (already) {
        result.customer = already
      } else if ((customerClaim = await claimEmailChannel(supabase, bookingId, CUSTOMER_CHANNEL, 'bookings', { at })) === 'error') {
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
          ...CONFIRMATION_SEND,
          dedupe: name,
        })
        if (res.ok) {
          result.customer = 'sent'
          // The travel party (lib/travel-party-server): anyone sent the trip is
          // told it is off, the trip only, no money. Best effort, after the
          // guest's receipt went; never changes this result.
          await sendPartyCancellation(supabase, bookingId).catch(() => {})
        } else {
          await releaseEmailChannel(supabase, bookingId, CUSTOMER_CHANNEL, 'bookings', at)
          result.customer = 'failed'
        }
      } else {
        // Another request marked it a moment ago.
        result.customer = 'pending'
      }
    }

    // ── Ops alert ──
    const opsRecipients = resolveOpsRecipients()
    const forOffice = (showMoney: boolean) => OperatorCancellationAlert({
      bookingRef,
      customerName,
      customerEmail: booking.email ?? null,
      customerPhone: booking.phone ?? null,
      totalPaid, refundAmount: refundTotal, adminCharge: keptCharge, currency, isTransfer,
      source: opts.source ?? 'self-serve',
      ...(showMoney ? {} : { showMoney: false }),
      items,
    })
    const tellOffice = async () => {
      let opsClaim: 'claimed' | 'lost' | 'error'
      const name = REFUND_EMAILS.standDown(bookingId)
      const already = await before(OPS_CHANNEL, name, booking.ops_cancellation_email_sent_at)
      if (opsRecipients.length === 0) {
        result.ops = 'failed'
      } else if (already) {
        result.ops = already
      } else if ((opsClaim = await claimEmailChannel(supabase, bookingId, OPS_CHANNEL, 'bookings', { at })) === 'error') {
        result.ops = 'failed'
      } else if (opsClaim === 'claimed') {
        const res = await sendEmail({
          to: opsRecipients,
          subject: `CANCELLED: ${bookingRef} · ${customerName} · stand down`,
          react: forOffice(true),
          tags: [{ name: 'type', value: 'ops-cancellation' }],
          ...CONFIRMATION_SEND,
          dedupe: name,
        })
        if (!res.ok) await releaseEmailChannel(supabase, bookingId, OPS_CHANNEL, 'bookings', at)
        result.ops = res.ok ? 'sent' : 'failed'
      } else {
        result.ops = 'pending'
      }
      await tellDriver()
    }

    // The partner who runs the trip is told it is off, as they are told when it is booked (the owner's rule: BCC, never
    // CC, and a copy without the money). Their inbox is the one the new-booking alert reaches (operatorAlertRecipients).
    // The copy goes to the office with the partner in BCC, never To or CC, and without the Money section. Only after the
    // office's alert went: at once, or, when that went in an earlier run, only if there is no record of this one, for a
    // request that stopped between the two left the partner driving to a trip that was off. It never changes what the
    // office or the guest were sent.
    const tellDriver = async () => {
      const name = REFUND_EMAILS.driverCopy(bookingId)
      try {
        // Not before the office's has gone, by this call or an earlier one.
        if (result.ops !== 'sent' && result.ops !== 'skipped') return
        const office = new Set(opsRecipients.map((e) => e.trim().toLowerCase()))
        const guest = String(booking.email ?? '').trim().toLowerCase()
        // The partner who runs this booking: the transport partner for a ride, the tour partner for a tour.
        const driver = operatorAlertRecipients([], booking.booking_type === 'transfer' ? 'transfer' : 'tour').filter((e) => !office.has(e) && e !== guest)
        result.driver = 'skipped'
        if (!driver.length) return
        if (result.ops === 'skipped') {
          const { data: proof, error: proofErr } = await supabase.from('sent_emails').select('name').eq('name', name).maybeSingle()
          if (proof) return
          if (proofErr) { result.driver = 'pending'; return }
        }
        const copy = await sendEmail({
          to: opsRecipients,
          bcc: driver,
          subject: `CANCELLED: ${bookingRef} · ${customerName} · stand down · driver's copy`,
          react: forOffice(false),
          tags: [{ name: 'type', value: 'driver-cancellation' }],
          ...CONFIRMATION_SEND,
          dedupe: name,
        })
        result.driver = copy.ok ? 'sent' : 'failed'
        if (!copy.ok) console.error('[cancellation-email] driver copy failed', bookingId)
      } catch {
        result.driver = 'failed'
      }
    }

    // Side by side: one after the other, two slow sends alone could outlast the request.
    await Promise.all([tellGuest(), tellOffice()])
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
 * These fire on the traveler's request and on the admin's decision. Both call
 * sites are already guarded by a conditional update on refund_state, so they
 * need no claim columns of their own to stay single-send. Each leaves its proof
 * under its name, and the job that finishes things sends the one that has none
 * (lib/unfinished), or a guest's request could wait for an office that was
 * never told of it.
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
  /** Which of the two to send: both, unless the job knows one of them went. */
  owed: { guest: boolean; office: boolean } = { guest: true, office: true },
): Promise<CancellationEmailResult> {
  const result: CancellationEmailResult = { customer: 'skipped', ops: 'skipped' }
  try {
    const ctx = await loadForRefundEmail(bookingId)
    if (!ctx) return { customer: 'failed', ops: 'failed' }
    const {
      booking, bookingRef, currency, isTransfer, items,
      totalPaid, refundAmount, adminCharge, firstName, customerName,
    } = ctx

    const tellGuest = async () => {
      if (!booking.email) { result.customer = 'failed'; return }
      const res = await sendEmail({
        to: booking.email,
        subject: `Got your cancellation request (${bookingRef})`,
        react: RefundRequested({
          bookingRef, firstName, totalPaid, refundAmount, adminCharge, currency, isTransfer,
        }),
        tags: [{ name: 'type', value: 'refund-requested' }],
        ...CONFIRMATION_SEND,
        dedupe: REFUND_EMAILS.requested(bookingId),
      })
      result.customer = res.ok ? 'sent' : 'failed'
    }

    const tellOffice = async () => {
      const opsRecipients = resolveOpsRecipients()
      if (!opsRecipients.length) { result.ops = 'failed'; return }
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
        ...CONFIRMATION_SEND,
        dedupe: REFUND_EMAILS.approval(bookingId),
      })
      result.ops = res.ok ? 'sent' : 'failed'
    }

    await Promise.all([owed.guest ? tellGuest() : null, owed.office ? tellOffice() : null])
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
      ...CONFIRMATION_SEND,
      dedupe: REFUND_EMAILS.declined(bookingId),
    })
    return { customer: res.ok ? 'sent' : 'failed', ops: 'skipped' }
  } catch (err) {
    console.error('[refund-email] decline threw', bookingId, err instanceof Error ? err.message : 'unknown')
    return { customer: 'failed', ops: 'skipped' }
  }
}
