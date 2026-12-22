import 'server-only'
import { BRAND, CONTACT_EMAIL, COUNTRY_SHORT } from '@/lib/region'
import type { createServiceClient } from '@/lib/supabase/service'
import { sendEmail, operatorAlertRecipients, confirmationBcc } from '@/lib/email/send'
import { CONFIRMATION_SEND } from '@/lib/email/confirmation-send'
import { cardChargedFor } from '@/lib/payment-split'
import {
  claimEmailChannel as sharedClaimEmailChannel,
  whatBecameOf,
  releaseEmailChannel as sharedReleaseEmailChannel,
  type ClaimOutcome,
} from '@/lib/email/claim'
import BookingConfirmed from '@/emails/BookingConfirmed'
import OperatorBookingAlert from '@/emails/OperatorBookingAlert'
import TransferConfirmed from '@/emails/TransferConfirmed'
import TransferOperatorAlert from '@/emails/TransferOperatorAlert'
import { travelPartyUrl } from '@/lib/travel-party-server'

/**
 * Confirmation + operations email for a paid booking.
 *
 * This lived inside the Stripe webhook until gift cards arrived. A booking
 * paid for entirely with a gift card has no PaymentIntent and so no webhook
 * ever fires for it, but it still has to produce exactly the same traveler
 * confirmation and the same operator dispatch, and so must the job that
 * finishes what was cut off (lib/unfinished). The webhook kept a copy of its
 * own, which fell behind twice (the pickup time the guest chose, the price of
 * a line), so since Dec 21 2026 all of them call this one.
 *
 * Each email is claimed before it goes, so repeats send it once, and a claim
 * with no send behind it is taken over (lib/email/claim). For that the message
 * must be the same whoever sends it: the row as the database holds it, paid
 * date included, and the lines in one order.
 */

export interface BookingItemRow {
  experience_id: number | null
  title: string
  destination: string
  travelers: number
  date: string
  price_per_person: number
  /** Exact amount charged for this line. Null on rows written before 020. */
  line_total?: number | null
  // transfer fields (null for experience items)
  item_type: 'experience' | 'transfer'
  airport: string | null
  hotel: string | null
  zone: string | null
  trip_type: 'one_way' | 'round_trip' | null
  arrival_flight: string | null
  arrival_at: string | null
  departure_flight: string | null
  departure_at: string | null
  passengers: number | null
}
export interface BookingRow {
  id: string
  status: string
  booking_type: 'tour' | 'transfer'
  /** Read by the webhook's default-driver assignment, never by these emails. */
  driver_name?: string | null
  driver_phone?: string | null
  paid_at?: string | null
  first_name: string | null
  last_name: string | null
  email: string | null
  phone: string | null
  country: string | null
  pickup: string | null
  dropoff: string | null
  special_requests: string | null
  total_paid: number
  subtotal: number | null
  booking_fee: number | null
  transport_cost: number | null
  reward_discount: number | null
  coupon_code?: string | null
  coupon_discount?: number | string | null
  currency: string
  stripe_payment_id: string | null
  /** Portion of total_paid redeemed from a gift card, null when none. */
  gift_card_amount: number | null
  pickup_time: string | null
  confirmation_email_sent_at: string | null
  operator_email_sent_at: string | null
}

// `retryable` distinguishes a transient send failure (worth having Stripe
// re-deliver the webhook) from a permanent one (no email on record, no ops
// address configured) where retrying can never succeed.
export type EmailResult = { ok: true } | { ok: false; reason: string; retryable: boolean }

export { cardChargedFor }

/**
 * An email about a trip with no trip in it is worse than none: the guest was told "0 experiences" and the partner was
 * told to drive nobody anywhere, because the lines could not be read and that was taken for there being none (Dec 21
 * 2026). So it is not sent, and is still owed: whoever asked tries again, and the job tells the office (lib/unfinished).
 */
const noTrip = (bookingId: string): EmailResult => {
  console.error('[booking-email] CRITICAL: no lines on this booking, so nothing is written about it', bookingId)
  return { ok: false, reason: 'no_lines', retryable: true }
}

/** By the day, then the hour, then the name: the order the trip runs in, and the same one every time it is asked. */
const when = (i: BookingItemRow) => `${i.date ?? ''} ${i.arrival_at ?? i.departure_at ?? ''} ${i.title ?? ''}`
const inOrder = (items: BookingItemRow[]) => [...items].sort((a, b) => when(a).localeCompare(when(b)))

/**
 * Atomically CLAIM one email channel before sending, so two concurrent /
 * duplicate webhook deliveries can't both pass a check-then-act gate and
 * double-send. The conditional UPDATE ... WHERE <col> IS NULL RETURNING is
 * the lock: exactly one delivery flips NULL->now() and proceeds; the loser
 * gets 0 rows and skips. On a send failure we release the claim so a Stripe
 * retry can try again (see `retryable`).
 */
async function claimEmailChannel(
  supabase: ReturnType<typeof createServiceClient>,
  bookingId: string,
  column: 'confirmation_email_sent_at' | 'operator_email_sent_at',
  at: string,
): Promise<ClaimOutcome> {
  // Implementation lives in lib/email/claim.ts so the cancellation path
  // shares it. Signature kept column-typed for the callers below.
  // The paid-status guard matches the webhook: these senders only ever run
  // for a booking already marked paid (the gift-covered path marks it before
  // calling), so a refund landing in between must not let an email escape.
  return sharedClaimEmailChannel(supabase, bookingId, column, 'bookings', { requireStatus: 'paid', at })
}

async function releaseEmailChannel(
  supabase: ReturnType<typeof createServiceClient>,
  bookingId: string,
  column: 'confirmation_email_sent_at' | 'operator_email_sent_at',
  at: string,
): Promise<void> {
  await sharedReleaseEmailChannel(supabase, bookingId, column, 'bookings', at)
}

export async function maybeSendTravelerConfirmation(
  supabase: ReturnType<typeof createServiceClient>,
  booking: BookingRow,
  lines: BookingItemRow[],
): Promise<EmailResult> {
  const items = inOrder(lines)
  const name = `booking-confirmed/${booking.id}`
  /** Our mark, should this send have to be taken back. */
  const at = new Date().toISOString()
  const marked = booking.confirmation_email_sent_at
  // Unsure is left to the job, which looks at every paid booking again (lib/unfinished).
  if (marked && (await whatBecameOf(supabase, { name, id: booking.id, column: 'confirmation_email_sent_at', markedAt: marked })) !== 'never') return { ok: true }
  if (!items.length) return noTrip(booking.id)
  if (!booking.email) {
    console.warn('[booking-email] no email on booking', booking.id)
    return { ok: false, reason: 'no_email_on_record', retryable: false }
  }

  {
    // Three outcomes, and only one of them is "someone else is sending".
    // 'error' used to wear the same boolean as 'lost', so a transient
    // database blip during the claim was read as a lost race, the handler
    // answered ok, Stripe got its 200, and a PAID booking's email was
    // dropped forever. An errored claim is now retryable: nobody holds the
    // channel, so asking Stripe to redeliver is safe and correct.
    const claim = await claimEmailChannel(supabase, booking.id, 'confirmation_email_sent_at', at)
    if (claim === 'lost') return { ok: true }
    if (claim === 'error') return { ok: false, reason: 'claim_error', retryable: true }
  }

  const bookingRef = humanizeId(booking.id)
  const isTransfer = booking.booking_type === 'transfer'

  const res = isTransfer
    ? await sendEmail({
        to: booking.email,
        // Operations and the driver hold exactly what the guest holds.
        bcc: confirmationBcc(booking.email),
        subject: `Transfer confirmed, your ${COUNTRY_SHORT} airport ride (${bookingRef})`,
        react: TransferConfirmed({
          bookingRef,
          // The booker's own link to add their travel party (lib/travel-party-server).
          travelPartyUrl: travelPartyUrl(booking.id),
          firstName: booking.first_name,
          lastName: booking.last_name,
          email: booking.email,
          customerPhone: booking.phone,
          country: booking.country,
          subtotal: booking.subtotal != null ? Number(booking.subtotal) : null,
          bookingFee: booking.booking_fee != null ? Number(booking.booking_fee) : null,
          couponCode: booking.coupon_code ?? null,
          couponDiscount: booking.coupon_discount != null ? Number(booking.coupon_discount) : null,
          totalPaid: Number(booking.total_paid),
          // The gift-funded split. total_paid is the gross cart; the email
          // must match the card, which may not have been charged at all.
          giftApplied: booking.gift_card_amount != null ? Number(booking.gift_card_amount) : null,
          cardCharged: cardChargedFor(booking),
          currency: booking.currency.toUpperCase(),
          paidAt: (booking as { paid_at?: string | null }).paid_at ?? null,
          specialRequests: booking.special_requests,
          transfers: items.map((i) => ({
            destination: i.hotel ?? i.destination,
            zone: i.zone ?? '',
            tripType: (i.trip_type ?? 'one_way') as 'one_way' | 'round_trip',
            passengers: i.passengers ?? i.travelers,
            priceUsd: Number(i.price_per_person),
            arrivalFlight: i.arrival_flight,
            arrivalAt: i.arrival_at,
            departureFlight: i.departure_flight,
            departureAt: i.departure_at,
          })),
        }),
        tags: [
          { name: 'category', value: 'transfer_confirmed' },
          { name: 'booking_id', value: booking.id },
        ],
        ...CONFIRMATION_SEND,
        dedupe: name,
      })
    : await sendEmail({
        to: booking.email,
        // Operations and the driver hold exactly what the guest holds.
        bcc: confirmationBcc(booking.email),
        subject: `Booking confirmed, your trip with ${BRAND} (${bookingRef})`,
        react: BookingConfirmed({
          bookingRef,
          // The booker's own link to add their travel party (lib/travel-party-server).
          travelPartyUrl: travelPartyUrl(booking.id),
          firstName: booking.first_name,
          lastName: booking.last_name,
          email: booking.email,
          phone: booking.phone,
          country: booking.country,
          pickup: booking.pickup,
          dropoff: booking.dropoff,
          specialRequests: booking.special_requests,
          subtotal: booking.subtotal != null ? Number(booking.subtotal) : null,
          bookingFee: booking.booking_fee != null ? Number(booking.booking_fee) : null,
          transportCost: booking.transport_cost != null ? Number(booking.transport_cost) : null,
          rewardDiscount: booking.reward_discount != null ? Number(booking.reward_discount) : null,
          couponCode: booking.coupon_code ?? null,
          couponDiscount: booking.coupon_discount != null ? Number(booking.coupon_discount) : null,
          totalPaid: Number(booking.total_paid),
          // The gift-funded split. total_paid is the gross cart; the email
          // must match the card, which may not have been charged at all.
          giftApplied: booking.gift_card_amount != null ? Number(booking.gift_card_amount) : null,
          cardCharged: cardChargedFor(booking),
          currency: booking.currency.toUpperCase(),
          paidAt: (booking as { paid_at?: string | null }).paid_at ?? null,
          items: items.map((i) => ({
            // The tour's id tells the template whether a per-person price is real.
            experienceId: i.experience_id,
            title: i.title,
            destination: i.destination,
            date: i.date,
            travelers: i.travelers,
            pricePerPerson: Number(i.price_per_person),
            // Stored total when we have it; the old product for rows written
            // before line_total existed.
            linePrice: i.line_total != null ? Number(i.line_total) : Number(i.price_per_person) * i.travelers,
          })),
        }),
        tags: [
          { name: 'category', value: 'booking_confirmed' },
          { name: 'booking_id', value: booking.id },
        ],
        ...CONFIRMATION_SEND,
        dedupe: name,
      })

  if (res.ok) {
    return { ok: true } // channel already stamped by claimEmailChannel
  }
  await releaseEmailChannel(supabase, booking.id, 'confirmation_email_sent_at', at)
  return { ok: false, reason: res.error ?? 'unknown_send_error', retryable: true }
}

// Operations distribution list: every operator alert (tour bookings AND
// transfer bookings) goes to it. OPERATIONS_EMAIL sets it as a
// comma-separated list; empty or unset falls back to this site's own contact
// inbox alone, never a person's: a default that names somebody mails every
// guest's name, phone and hotel to them. lib/email/cancellation.ts keeps
// the same rule.
const OPS_RECIPIENTS_DEFAULT = [CONTACT_EMAIL]

export function resolveOpsRecipients(): string[] {
  // Only OPERATIONS_EMAIL can override. The default is the same address as
  // EMAIL_SUPPORT by the owner's decision (operator alerts and guest
  // enquiries share one inbox), but it does not read EMAIL_SUPPORT: these
  // are different concerns that happen to
  // share a value today, and coupling them means changing the public reply-to
  // would silently redirect every booking alert.
  const raw = process.env.OPERATIONS_EMAIL
  if (!raw) return OPS_RECIPIENTS_DEFAULT
  const parsed = raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  return parsed.length > 0 ? parsed : OPS_RECIPIENTS_DEFAULT
}

export async function maybeSendOperatorAlert(
  supabase: ReturnType<typeof createServiceClient>,
  booking: BookingRow,
  lines: BookingItemRow[],
): Promise<EmailResult> {
  const items = inOrder(lines)
  const name = `operator-alert/${booking.id}`
  const at = new Date().toISOString()
  const marked = booking.operator_email_sent_at
  if (marked && (await whatBecameOf(supabase, { name, id: booking.id, column: 'operator_email_sent_at', markedAt: marked })) !== 'never') return { ok: true }
  if (!items.length) return noTrip(booking.id)
  // Operations AND the partner who runs it (operatorAlertRecipients): a ride's
  // alert reaches the transport partner, a tour's the tour partner, never the
  // other one, so the alert that announces a trip reaches whoever runs it.
  const opsRecipients = operatorAlertRecipients(resolveOpsRecipients(), booking.booking_type === 'transfer' ? 'transfer' : 'tour')
  if (opsRecipients.length === 0) return { ok: false, reason: 'no_ops_email_configured', retryable: false }

  {
    // Three outcomes, and only one of them is "someone else is sending".
    // 'error' used to wear the same boolean as 'lost', so a transient
    // database blip during the claim was read as a lost race, the handler
    // answered ok, Stripe got its 200, and a PAID booking's email was
    // dropped forever. An errored claim is now retryable: nobody holds the
    // channel, so asking Stripe to redeliver is safe and correct.
    const claim = await claimEmailChannel(supabase, booking.id, 'operator_email_sent_at', at)
    if (claim === 'lost') return { ok: true }
    if (claim === 'error') return { ok: false, reason: 'claim_error', retryable: true }
  }

  const bookingRef = humanizeId(booking.id)
  const customerName =
    `${booking.first_name ?? ''} ${booking.last_name ?? ''}`.trim() || 'Guest'
  const isTransfer = booking.booking_type === 'transfer'

  const res = isTransfer
    ? await sendEmail({
        to: opsRecipients,
        subject: `${BRAND} · New transfer · ${bookingRef} · ${items.length} ride${items.length !== 1 ? 's' : ''}`,
        react: TransferOperatorAlert({
          bookingRef,
          customerName,
          customerEmail: booking.email ?? '(no email)',
          customerPhone: booking.phone,
          customerCountry: booking.country,
          specialRequests: booking.special_requests,
          totalPaid: Number(booking.total_paid),
          currency: booking.currency.toUpperCase(),
          transfers: items.map((i) => ({
            destination: i.hotel ?? i.destination,
            zone: i.zone ?? '',
            tripType: (i.trip_type ?? 'one_way') as 'one_way' | 'round_trip',
            passengers: i.passengers ?? i.travelers,
            priceUsd: Number(i.price_per_person),
            arrivalFlight: i.arrival_flight,
            arrivalAt: i.arrival_at,
            departureFlight: i.departure_flight,
            departureAt: i.departure_at,
          })),
        }),
        tags: [
          { name: 'category', value: 'transfer_operator_alert' },
          { name: 'booking_id', value: booking.id },
        ],
        ...CONFIRMATION_SEND,
        dedupe: name,
      })
    : await sendEmail({
        to: opsRecipients,
        subject: `${BRAND} · New booking · ${bookingRef} · ${items.length} experience${items.length !== 1 ? 's' : ''}`,
        react: OperatorBookingAlert({
          bookingRef,
          customerName,
          customerEmail: booking.email ?? '(no email)',
          customerPhone: booking.phone,
          customerCountry: booking.country,
          pickup: booking.pickup,
          dropoff: booking.dropoff,
          pickupTime: booking.pickup_time,
          specialRequests: booking.special_requests,
          totalPaid: Number(booking.total_paid),
          currency: booking.currency.toUpperCase(),
          items: items.map((i) => ({
            title: i.title,
            destination: i.destination,
            date: i.date,
            travelers: i.travelers,
            // Stored total when we have it; the old product for rows written
            // before line_total existed.
            linePrice: i.line_total != null ? Number(i.line_total) : Number(i.price_per_person) * i.travelers,
          })),
        }),
        tags: [
          { name: 'category', value: 'operator_alert' },
          { name: 'booking_id', value: booking.id },
        ],
        ...CONFIRMATION_SEND,
        dedupe: name,
      })

  if (res.ok) {
    return { ok: true }
  }
  await releaseEmailChannel(supabase, booking.id, 'operator_email_sent_at', at)
  return { ok: false, reason: res.error ?? 'unknown_send_error', retryable: true }
}


// Short, user-friendly booking reference, first 8 of the uuid, upper-cased.
function humanizeId(id: string): string {
  return 'MAPL-' + id.slice(0, 8).toUpperCase()
}
