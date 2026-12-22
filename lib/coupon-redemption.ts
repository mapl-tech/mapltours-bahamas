import 'server-only'
import type { createServiceClient } from '@/lib/supabase/service'
import { normalizeEmail } from '@/lib/coupons'

/**
 * Consuming a coupon.
 *
 * Nothing is reserved while a booking is pending; the code is counted once,
 * when the booking is PAID, so an abandoned checkout never locks a code.
 *
 * The ledger row and the count are one step in the database (coupon_use,
 * migration 049), once for a booking: a redelivered webhook, or a call asked
 * again because its answer was lost, finds the row and counts nothing. They
 * were two writes from here, and one lost between them left a code that could
 * be used once more than it allows. A code already at its limit (two checkouts
 * priced it before either paid) is counted all the same: the booking keeps the
 * discount it was charged with, the admin sees the extra use on the desk and
 * the log says CRITICAL.
 *
 * A trip its gift card pays for in full counts its code inside gift_pay
 * (lib/gift-redemption payWithGift), by the same function.
 */

type DB = ReturnType<typeof createServiceClient>

export interface CouponConsumeInput {
  couponId: string
  bookingId: string
  /** The guest's email as stored on the booking. */
  email: string | null
  /** Dollars taken off, as stored on the booking. */
  amount: number
}

export type CouponConsumeResult =
  | { ok: true; alreadyCounted: boolean; overRedeemed: boolean }
  | { ok: false; message: string }

export async function consumeCoupon(supabase: DB, input: CouponConsumeInput): Promise<CouponConsumeResult> {
  const args = {
    p_coupon: input.couponId,
    p_booking: input.bookingId,
    // Lowercased and trimmed: the per-address limit counts this column with
    // an equality, so the same person typing Jane@ and jane@ is one person.
    p_email: normalizeEmail(input.email) || null,
    p_amount: input.amount,
  }
  let { data, error } = await supabase.rpc('coupon_use', args)
  // Asked once more: a repeat counts nothing twice, and a lost answer is not a lost use.
  if (error) ({ data, error } = await supabase.rpc('coupon_use', args))
  if (error) return { ok: false, message: `coupon use not counted: ${error.message}` }
  if (data === 'no_coupon') return { ok: false, message: 'coupon vanished' }
  return { ok: true, alreadyCounted: data === 'already', overRedeemed: data === 'over' }
}
