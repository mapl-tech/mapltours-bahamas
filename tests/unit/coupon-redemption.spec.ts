import { describe, it, expect } from 'vitest'
import { consumeCoupon } from '@/lib/coupon-redemption'
import { moneyDb } from '../stubs/money-db'

/** A code is counted once for a booking, whatever call is lost: the row and the count are one step (coupon_use, migration 049). */
const seed = (coupon: { uses: number; max_uses: number | null }) => moneyDb({ coupons: [{ id: 'c1', ...coupon }], coupon_redemptions: [] })
const use = (d: ReturnType<typeof seed>, bookingId: string, email: string | null = null, amount = 5) => consumeCoupon(d.client, { couponId: 'c1', bookingId, email, amount })

describe('consumeCoupon', () => {
  it('counts a paid booking once and records the ledger row', async () => {
    const d = seed({ uses: 0, max_uses: 1 })
    expect(await use(d, 'b1', 'a@example.com', 12.75)).toEqual({ ok: true, alreadyCounted: false, overRedeemed: false })
    expect(d.tables.coupons[0].uses).toBe(1)
    expect(d.tables.coupon_redemptions).toEqual([{ coupon_id: 'c1', booking_id: 'b1', email: 'a@example.com', amount: 12.75 }])
  })
  it('is idempotent under webhook redelivery', async () => {
    const d = seed({ uses: 0, max_uses: 1 })
    await use(d, 'b1')
    expect(await use(d, 'b1')).toEqual({ ok: true, alreadyCounted: true, overRedeemed: false })
    expect([d.tables.coupons[0].uses, d.tables.coupon_redemptions.length]).toEqual([1, 1])
  })
  it.each(['refused', 'lost'] as const)('asks once more after a %s call, and still counts one', async (how) => {
    const d = seed({ uses: 0, max_uses: 5 })
    d.trouble.push({ fn: 'coupon_use', how })
    expect((await use(d, 'b1')).ok).toBe(true)
    expect([d.tables.coupons[0].uses, d.tables.coupon_redemptions.length]).toEqual([1, 1])
  })
  it('says when it was not counted, so the webhook can ask Stripe for the message again', async () => {
    const d = seed({ uses: 0, max_uses: 5 })
    d.trouble.push({ fn: 'coupon_use', how: 'refused' }, { fn: 'coupon_use', how: 'refused' })
    expect((await use(d, 'b1')).ok).toBe(false)
    expect(await use({ ...d, client: moneyDb({ coupons: [] }).client }, 'b1')).toEqual({ ok: false, message: 'coupon vanished' })
  })
  it('flags an over-redemption instead of hiding it', async () => {
    const d = seed({ uses: 1, max_uses: 1 })
    expect(await use(d, 'b9')).toEqual({ ok: true, alreadyCounted: false, overRedeemed: true })
    expect(d.tables.coupons[0].uses).toBe(2)
  })
  it('an unlimited code is never over-redeemed', async () => {
    const d = seed({ uses: 500, max_uses: null })
    expect(await use(d, 'b500')).toEqual({ ok: true, alreadyCounted: false, overRedeemed: false })
    expect(d.tables.coupons[0].uses).toBe(501)
  })
  it('stores the ledger email lowercased so the per-address count can match it', async () => {
    const d = seed({ uses: 0, max_uses: null })
    await use(d, 'b1', '  Jane@Example.COM ')
    expect(d.tables.coupon_redemptions[0].email).toBe('jane@example.com')
  })
})
