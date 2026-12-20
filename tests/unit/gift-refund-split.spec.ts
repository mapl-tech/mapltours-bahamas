import { describe, test, expect } from 'vitest'
import { quoteRefund, ADMIN_CHARGE_RATE, type RefundableBooking } from '../../lib/refund-pricing'

/**
 * Refunding a booking that was part-paid with a gift card.
 *
 * The bug these guard against: `total_paid` is the whole cart, but Stripe only
 * ever captured `total_paid - gift_card_amount`. Quoting the refund off
 * total_paid asks Stripe for more than it took, which it rejects outright —
 * and it rejects it for MOST real redemptions, because the ask exceeds the
 * capture whenever the gift covered more than the admin charge.
 */

const HOUR = 3_600_000

function bookingPaidHoursAgo(
  hours: number,
  fields: Partial<RefundableBooking> = {},
): RefundableBooking {
  return {
    total_paid: 0,
    status: 'paid',
    paid_at: new Date(Date.now() - hours * HOUR).toISOString(),
    created_at: new Date(Date.now() - hours * HOUR).toISOString(),
    // Far future so the service-started rule never interferes.
    serviceStartsAt: new Date(Date.now() + 90 * 24 * HOUR).toISOString(),
    ...fields,
  }
}

describe('refund split across cash and gift card', () => {
  test('a booking with no gift card refunds entirely in cash', () => {
    const q = quoteRefund(bookingPaidHoursAgo(2, { total_paid: 500 }))
    expect(q.refundable).toBe(true)
    if (!q.refundable) return
    expect(q.adminChargeCents).toBe(5_000)
    expect(q.refundCents).toBe(45_000)
    expect(q.cashRefundCents).toBe(45_000)
    expect(q.giftRefundCents).toBe(0)
  })

  test('never asks Stripe for more than it captured', () => {
    // $500 cart, $200 on a gift card, so Stripe only ever took $300.
    // The old code quoted the whole refund ($450 at 10%) against a $300
    // charge, and Stripe refused.
    const q = quoteRefund(bookingPaidHoursAgo(2, { total_paid: 500, gift_card_amount: 200 }))
    expect(q.refundable).toBe(true)
    if (!q.refundable) return
    expect(q.cashCapturedCents).toBe(30_000)
    expect(q.refundCents).toBe(45_000)
    expect(q.cashRefundCents).toBeLessThanOrEqual(q.cashCapturedCents)
    expect(q.cashRefundCents).toBe(30_000)
    expect(q.giftRefundCents).toBe(15_000)
  })

  test('a fully gift-covered booking refunds entirely to the card', () => {
    const q = quoteRefund(bookingPaidHoursAgo(5, { total_paid: 145, gift_card_amount: 145 }))
    expect(q.refundable).toBe(true)
    if (!q.refundable) return
    expect(q.cashCapturedCents).toBe(0)
    expect(q.cashRefundCents).toBe(0)
    expect(q.giftRefundCents).toBe(q.refundCents)
    expect(q.giftRefundCents).toBe(14_500 - Math.round(14_500 * ADMIN_CHARGE_RATE))
  })

  test('the two halves always sum to the total refund, at awkward amounts', () => {
    for (const [total, gift] of [[333, 111], [99.99, 33.33], [250, 249], [75, 1], [1000, 999]]) {
      const q = quoteRefund(bookingPaidHoursAgo(1, { total_paid: total, gift_card_amount: gift }))
      if (!q.refundable) continue
      expect(q.cashRefundCents + q.giftRefundCents).toBe(q.refundCents)
      expect(q.cashRefundCents).toBeGreaterThanOrEqual(0)
      expect(q.giftRefundCents).toBeGreaterThanOrEqual(0)
      expect(q.cashRefundCents).toBeLessThanOrEqual(q.cashCapturedCents)
    }
  })

  test('the admin charge comes out of gift credit first, so the card is made whole', () => {
    // $100 cart, $15 gift, so the card paid $85. The $10 charge comes off the
    // gift's share: the card gets all $85 back and the gift card $5.
    const q = quoteRefund(bookingPaidHoursAgo(1, { total_paid: 100, gift_card_amount: 15 }))
    expect(q.refundable).toBe(true)
    if (!q.refundable) return
    expect(q.refundCents).toBe(9_000)
    expect(q.cashRefundCents).toBe(8_500) // capture was $85, so all of it goes back
    expect(q.giftRefundCents).toBe(500)
  })

  test('a charge bigger than the gift share leaves nothing on the gift card', () => {
    // $100 cart, $5 gift. The $10 charge exceeds the gift, so no gift credit
    // returns and the card gets the rest of the refund.
    const q = quoteRefund(bookingPaidHoursAgo(1, { total_paid: 100, gift_card_amount: 5 }))
    expect(q.refundable).toBe(true)
    if (!q.refundable) return
    expect(q.refundCents).toBe(9_000)
    expect(q.cashRefundCents).toBe(9_000) // capture was $95, so all of it fits
    expect(q.giftRefundCents).toBe(0)
  })

  test('a string gift amount from the database is handled like a number', () => {
    const q = quoteRefund(bookingPaidHoursAgo(1, { total_paid: '500.00', gift_card_amount: '200.00' }))
    expect(q.refundable).toBe(true)
    if (!q.refundable) return
    expect(q.cashRefundCents).toBe(30_000)
    expect(q.giftRefundCents).toBe(15_000)
  })

  test('a missing gift_card_amount is treated as no gift, not as NaN', () => {
    const q = quoteRefund(bookingPaidHoursAgo(1, { total_paid: 200, gift_card_amount: null }))
    expect(q.refundable).toBe(true)
    if (!q.refundable) return
    expect(Number.isFinite(q.cashRefundCents)).toBe(true)
    expect(q.cashRefundCents).toBe(18_000)
    expect(q.giftRefundCents).toBe(0)
  })
})
