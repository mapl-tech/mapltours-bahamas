/**
 * How a booking's total was paid, when a gift card paid some of it: one calculation for the confirmation emails
 * (emails/BookingConfirmed, emails/TransferConfirmed) and the confirmation pages. Until Dec 17 2026 only the emails had
 * it, and a guest whose card was charged $19 read "Total paid $108" on the page with no word about the other $89.
 *
 * Pure and dependency-free.
 */

/** Stripe refuses to charge less than this, and checkout never asks it to. */
export const STRIPE_MIN_CHARGE = 0.5

/**
 * What the guest's card was actually charged, for the confirmation's
 * "Paid by card" line. The gift card's share is `gift_card_amount`; the card
 * took the rest ONLY if a PaymentIntent took anything. With no
 * stripe_payment_id there was no card charge at all. The same holds for any
 * remainder under Stripe's 50-cent minimum, even beside a stale intent id:
 * checkout absorbs a gift-card remainder that small and marks the booking
 * paid with no charge (and refuses a card-only charge that small), so
 * telling the guest their card paid it would be false.
 */
export function cardChargedFor(booking: {
  stripe_payment_id: string | null
  total_paid: number | string
  gift_card_amount?: number | string | null
}): number {
  if (!booking.stripe_payment_id) return 0
  const gift = booking.gift_card_amount != null ? Number(booking.gift_card_amount) : 0
  const rest = Math.round((Number(booking.total_paid) - gift) * 100) / 100
  return rest >= STRIPE_MIN_CHARGE ? rest : 0
}

export interface PaymentSplit { giftPaid: number; cardPaid: number; coveredByUs: number }

/**
 * The gift / card split of totalPaid. Every part is 0 unless a gift card
 * paid something. The card part is `cardCharged` when the caller knows it,
 * otherwise what the gift left over, rounded to the cent.
 *
 * `coveredByUs` is the gap checkout absorbs: a gift card that leaves less
 * than Stripe's 50-cent minimum settles the booking with no card charge, so
 * gift and card alone fall up to 49 cents short of the total, and without a
 * line of its own the parts would not add up. Only that sub-minimum gap is
 * shown; any larger gap is not something checkout produces, and nobody
 * guesses at it.
 */
export function paymentSplit(
  totalPaid: number,
  giftApplied: number | null | undefined,
  cardCharged: number | null | undefined,
): PaymentSplit {
  const giftPaid = giftApplied != null && giftApplied > 0 ? giftApplied : 0
  if (giftPaid === 0) return { giftPaid: 0, cardPaid: 0, coveredByUs: 0 }
  const card = cardCharged ?? totalPaid - giftPaid
  const cardPaid = Math.max(0, Math.round(card * 100) / 100)
  const gapCents = Math.round((totalPaid - giftPaid - cardPaid) * 100)
  return { giftPaid, cardPaid, coveredByUs: gapCents > 0 && gapCents < 50 ? gapCents / 100 : 0 }
}

/** The split of a booking row as the database holds it. */
export function splitOfBooking(row: { stripe_payment_id: string | null; total_paid: number | string | null; gift_card_amount: number | string | null }): PaymentSplit {
  const total = Number(row.total_paid ?? 0)
  return paymentSplit(total, row.gift_card_amount != null ? Number(row.gift_card_amount) : null, cardChargedFor({ ...row, total_paid: total }))
}
