/**
 * Where a refund's money goes: the bank card, the gift card, and what we keep. One rule, for the code that sends it back
 * (lib/refund-finish) and for the emails that say so (lib/email/cancellation).
 *
 * They worked it out apart, and a refund made by hand at Stripe after the guest had asked to cancel was told by the
 * figures they had been quoted, not by what Stripe had sent: "$162.00 refund" above a receipt for $180 (Dec 21 2026).
 */

export type Money = number | string | null | undefined

export interface RefundMoney {
  total_paid: Money
  gift_card_amount: Money
  /** Dollars back in all, or for one made by hand at Stripe what Stripe sent back. */
  refund_amount: Money
  refund_quoted_cash: Money
  refund_quoted_gift: Money
}

export const toCents = (v: Money): number => {
  const n = Math.round(Number(v ?? 0) * 100)
  return Number.isFinite(n) ? n : 0
}

export interface RefundSplit { cash: number; gift: number; total: number; kept: number }

/**
 * In cents.
 *
 * Approved by the office: the split quoted when the guest asked. By hand at Stripe: `refund_amount` is what the bank card
 * got back and nothing more, whatever was quoted to it, and the gift card's share follows: what was quoted, or all of it
 * when the card was refunded in full, or the same proportion when it was not.
 */
export function refundSplit(b: RefundMoney, byHand: boolean): RefundSplit {
  const paid = toCents(b.total_paid)
  const held = toCents(b.gift_card_amount)
  const back = toCents(b.refund_amount)
  /** What the bank card paid. */
  const captured = Math.max(0, paid - held)
  const quotedGift = b.refund_quoted_gift != null ? toCents(b.refund_quoted_gift) : null
  const cash = byHand || b.refund_quoted_cash == null ? Math.min(back, captured) : toCents(b.refund_quoted_cash)
  const gift = quotedGift ?? (byHand ? (captured > 0 && back < captured ? Math.round(held * (back / captured)) : held) : Math.max(0, back - cash))
  return { cash, gift, total: cash + gift, kept: Math.max(0, paid - cash - gift) }
}
