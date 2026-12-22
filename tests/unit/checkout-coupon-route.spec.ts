import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'
import { priceTourCart } from '@/lib/checkout-pricing'
import { couponDiscountCents } from '@/lib/coupons'
import { WELCOME_CODE } from '@/lib/region'
// vi.mock calls are hoisted above this import by vitest, so the handler loads over the fakes.
import { POST } from '@/app/api/checkout/route'

/**
 * Drives the real tours checkout handler over a fake Supabase and a fake
 * Stripe, and checks the one thing that costs money if it is wrong: the
 * PaymentIntent is sized to the server's net total, the booking row records
 * the same figures, and a code that fails a rule is refused before any
 * intent exists.
 */

const state = vi.hoisted(() => ({
  coupon: null as Record<string, unknown> | null,
  /** How the lookup of a code fails, for as many questions as `times`. */
  couponDown: null as null | { message: string; times: number },
  /** Paid redemptions by this guest's address, what the per-address limit reads. */
  emailUses: 0,
  inserts: [] as { table: string; row: Record<string, unknown> }[],
  updates: [] as { table: string; patch: Record<string, unknown> }[],
  intents: [] as Record<string, unknown>[],
}))

vi.mock('stripe', () => {
  class Stripe {
    paymentIntents = {
      create: async (params: Record<string, unknown>) => {
        state.intents.push(params)
        return { id: 'pi_test', client_secret: 'cs_test', status: 'requires_payment_method', amount: params.amount }
      },
      retrieve: async () => { throw new Error('not used') },
      update: async () => ({}),
      cancel: async () => ({}),
    }
  }
  return { default: Stripe }
})

vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => false, getIp: () => '203.0.113.9' }))
vi.mock('@/lib/checkout-schema', () => ({
  assertCheckoutSchema: async () => ({ hasAttribution: false, hasPickupTime: false, hasCoupon: true, hasWaiver: false }),
  SchemaNotReadyError: class extends Error {},
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
}))
vi.mock('@/lib/gift-redemption', () => ({ claimGiftCard: async () => ({ ok: false, message: 'no' }), releaseGiftClaim: async () => {}, settleGiftClaim: async () => {} }))
vi.mock('@/lib/email/booking', () => ({ maybeSendTravelerConfirmation: async () => ({ ok: true }), maybeSendOperatorAlert: async () => ({ ok: true }), resolveOpsRecipients: async () => [] }))
// The rewritten routes replace booking items atomically and resolve ops recipients; neither touches money here.
vi.mock('@/lib/booking-items', () => ({ replaceBookingItems: async () => ({ error: null }) }))
vi.mock('@/lib/email/send', () => ({ sendEmail: async () => ({ ok: true }), operatorAlertRecipients: () => [] }))
vi.mock('@/lib/coupon-redemption', () => ({ consumeCoupon: async () => ({ ok: true, alreadyCounted: false, overRedeemed: false }) }))

/** A chainable fake of the PostgREST builder: records writes, answers reads. */
function builder(table: string) {
  const ctx: { op: string; row?: Record<string, unknown>; cols?: string; list?: boolean } = { op: 'select' }
  const resolve = () => {
    if (table === 'coupons' && ctx.op === 'select') return state.couponDown && state.couponDown.times-- > 0 ? { data: null, error: { message: state.couponDown.message } } : { data: state.coupon, error: null }
    if (table === 'coupon_redemptions' && ctx.op === 'select') return { data: null, error: null, count: state.emailUses }
    if (table === 'bookings' && ctx.op === 'insert') { state.inserts.push({ table, row: ctx.row! }); return { data: { id: 'b_test' }, error: null } }
    if (table === 'booking_items' && ctx.op === 'insert') { state.inserts.push({ table, row: ctx.row! }); return { data: null, error: null } }
    if (table === 'bookings' && ctx.op === 'select') return { data: ctx.list ? [] : { gift_card_id: null, gift_card_amount: null, stripe_payment_id: null, status: 'pending' }, error: null }
    // The verified attach awaits the update as a list and requires one row back.
    if (table === 'bookings' && ctx.op === 'update') { state.updates.push({ table, patch: ctx.row! }); return { data: ctx.list ? [{ id: 'b_test' }] : { id: 'b_test' }, error: null } }
    return { data: null, error: null }
  }
  const b: Record<string, unknown> = {}
  const chain = (fn?: (...a: unknown[]) => void) => (...a: unknown[]) => { fn?.(...a); return b }
  Object.assign(b, {
    select: chain((c) => { if (ctx.op === 'select') ctx.cols = String(c) }),
    insert: chain((row) => { ctx.op = 'insert'; ctx.row = Array.isArray(row) ? (row as Record<string, unknown>[])[0] : (row as Record<string, unknown>) }),
    update: chain((row) => { ctx.op = 'update'; ctx.row = row as Record<string, unknown> }),
    delete: chain(() => { ctx.op = 'delete' }),
    eq: chain(), neq: chain(), in: chain(), is: chain(), not: chain(), order: chain(), limit: chain(),
    maybeSingle: async () => resolve(),
    single: async () => resolve(),
    then: (onOk: (v: unknown) => unknown, onErr?: (e: unknown) => unknown) => { ctx.list = true; return Promise.resolve(resolve()).then(onOk, onErr) },
  })
  return b
}
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ from: (t: string) => builder(t) }) }))

const DATE = '2027-06-15'
const items = [{ id: 202, title: 'x', destination: 'x', travelers: 2, date: DATE, price: 0 }]
const pricing = priceTourCart(items.map((i) => ({ id: i.id, travelers: i.travelers, date: i.date })), {}, { zone: 'nassau' })
const baseCents = Math.round(pricing.total * 100)
// Tour 202 (the Nassau Tour with Flamingos & Fish Fry) is sold from the Nassau &
// Paradise Island region, the only one. A fare-card hotel on Cable Beach prices
// it from the nassau zone, here and in the route (lib/tour-zone-of
// zoneOfPickup); the page sends no pickupArea for a hotel it knows.
const customer = { email: 'jane@example.com', firstName: 'Jane', lastName: 'Doe', pickup: 'Grand Hyatt Baha Mar' }
const waiverAccepted = true

const liveCoupon = () => ({ id: 'c_test', code: 'MAPL-AAAA-AAAA', kind: 'percent', value: 5, applies_to: 'tour', email: null, max_uses: 1, uses: 0, uses_per_email: null, min_total: null, starts_at: '2026-01-01T00:00:00Z', expires_at: '2030-01-01T00:00:00Z', status: 'active' })
// The public welcome code (lib/region WELCOME_CODE, BAHAMAS5): shared, once per address.
const sharedCoupon = () => ({ ...liveCoupon(), id: 'c_shared', code: WELCOME_CODE, applies_to: 'both', max_uses: null, uses: 4321, uses_per_email: 1, expires_at: null })

function post(body: Record<string, unknown>) {
  return POST(new NextRequest('http://localhost/api/checkout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))
}

beforeEach(() => { state.coupon = null; state.emailUses = 0; state.inserts.length = 0; state.updates.length = 0; state.intents.length = 0 })

describe('POST /api/checkout with a coupon', () => {
  it('sizes the intent to the net total and records the discount on the booking', async () => {
    state.coupon = liveCoupon()
    const res = await post({ amount: pricing.total, items, customer, waiverAccepted, couponCode: 'mapl-aaaa-aaaa' })
    const data = await res.json()
    expect(res.status).toBe(200)
    const discount = couponDiscountCents('percent', 5, baseCents)
    expect(state.intents).toHaveLength(1)
    expect(state.intents[0].amount).toBe(baseCents - discount)
    expect((state.intents[0].metadata as Record<string, string>).coupon_id).toBe('c_test')
    expect((state.intents[0].metadata as Record<string, string>).coupon_code).toBe('MAPL-AAAA-AAAA')
    expect(data.couponDiscount).toBeCloseTo(discount / 100, 2)
    expect(data.amountDue).toBeCloseTo((baseCents - discount) / 100, 2)
    const booking = state.inserts.find((i) => i.table === 'bookings')!.row
    expect(booking.coupon_code).toBe('MAPL-AAAA-AAAA')
    expect(Number(booking.coupon_discount)).toBeCloseTo(discount / 100, 2)
    expect(Number(booking.total_paid)).toBeCloseTo((baseCents - discount) / 100, 2)
  })

  it('refuses a used code before any intent exists, with the flag the page reads', async () => {
    state.coupon = { ...liveCoupon(), uses: 1 }
    const res = await post({ amount: pricing.total, items, customer, waiverAccepted, couponCode: 'MAPL-AAAA-AAAA' })
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.couponCode).toBe(true)
    expect(data.error).toMatch(/already been used/)
    expect(state.intents).toHaveLength(0)
    expect(state.inserts).toHaveLength(0)
  })

  it('refuses a code bound to another address', async () => {
    state.coupon = { ...liveCoupon(), email: 'someone.else@example.com' }
    const res = await post({ amount: pricing.total, items, customer, waiverAccepted, couponCode: 'MAPL-AAAA-AAAA' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/different email/)
    expect(state.intents).toHaveLength(0)
  })

  it('refuses an unknown code the same way', async () => {
    state.coupon = null
    const res = await post({ amount: pricing.total, items, customer, waiverAccepted, couponCode: 'NOPE99' })
    expect(res.status).toBe(400)
    expect((await res.json()).couponCode).toBe(true)
  })

  it('keeps the amount contract: the client claims the pre-coupon total', async () => {
    state.coupon = liveCoupon()
    const discount = couponDiscountCents('percent', 5, baseCents)
    // A client that (wrongly) claimed the net total is outside the $1 tolerance on any real cart.
    const res = await post({ amount: (baseCents - discount) / 100, items, customer, waiverAccepted, couponCode: 'MAPL-AAAA-AAAA' })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/mismatch/)
    expect(state.intents).toHaveLength(0)
  })

  it('accepts the shared code once per address and refuses it the second time', async () => {
    state.coupon = sharedCoupon()
    const first = await post({ amount: pricing.total, items, customer, waiverAccepted, couponCode: WELCOME_CODE.toLowerCase() })
    expect(first.status).toBe(200)
    expect(state.intents[0].amount).toBe(baseCents - couponDiscountCents('percent', 5, baseCents))
    expect((state.intents[0].metadata as Record<string, string>).coupon_code).toBe(WELCOME_CODE)

    state.emailUses = 1
    state.intents.length = 0; state.inserts.length = 0
    const second = await post({ amount: pricing.total, items, customer, waiverAccepted, couponCode: WELCOME_CODE })
    expect(second.status).toBe(400)
    expect((await second.json()).error).toMatch(/already been used with this email/)
    expect(state.intents).toHaveLength(0)
  })

  it('never lets a code reach the operator\'s price: the discount is capped at MAPL\'s margin', async () => {
    state.coupon = { ...liveCoupon(), kind: 'fixed', value: 900 }
    const res = await post({ amount: pricing.total, items, customer, waiverAccepted, couponCode: 'MAPL-AAAA-AAAA' })
    const data = await res.json()
    expect(res.status).toBe(200)
    const marginCents = Math.round((pricing.fee - pricing.rewardDiscount) * 100)
    expect(Math.round(data.couponDiscount * 100)).toBe(marginCents)
    expect(state.intents[0].amount).toBe(baseCents - marginCents)
    const booking = state.inserts.find((i) => i.table === 'bookings')!.row
    expect(Number(booking.subtotal)).toBeCloseTo(pricing.subtotal, 2)
  })

  // A partner's code, exactly as create_referral_code (migration 045) writes the row: 5% on tours and rides, no limits,
  // plus source and referrer_id, which checkout never reads. It must price like any 5% code.
  const referralCode = () => ({ id: 'c_ref', code: 'CASITA5', kind: 'percent', value: 5, applies_to: 'both', email: null, max_uses: null, uses: 0, uses_per_email: null, min_total: null, starts_at: '2026-11-26T00:00:00Z', expires_at: null, status: 'active', source: 'referral', referrer_id: 'r1' })

  it('prices a partner\'s referral code like any 5% code, records it on the booking, and lets the same guest use it again', async () => {
    state.coupon = referralCode()
    const res = await post({ amount: pricing.total, items, customer, waiverAccepted, couponCode: 'casita5' })
    const data = await res.json()
    expect(res.status).toBe(200)
    const discount = couponDiscountCents('percent', 5, baseCents)
    expect(state.intents[0].amount).toBe(baseCents - discount)
    expect((state.intents[0].metadata as Record<string, string>).coupon_id).toBe('c_ref')
    expect((state.intents[0].metadata as Record<string, string>).coupon_code).toBe('CASITA5')
    expect(data.couponDiscount).toBeCloseTo(discount / 100, 2)
    const booking = state.inserts.find((i) => i.table === 'bookings')!.row
    expect(booking.coupon_code).toBe('CASITA5')
    expect(Number(booking.subtotal)).toBeCloseTo(pricing.subtotal, 2) // the operator's share, as without a code
    expect(Number(booking.total_paid)).toBeCloseTo((baseCents - discount) / 100, 2)

    state.emailUses = 3 // no per-address limit on a partner's code
    state.intents.length = 0; state.inserts.length = 0
    const again = await post({ amount: pricing.total, items, customer, waiverAccepted, couponCode: 'CASITA5' })
    expect(again.status).toBe(200)
    expect(state.intents[0].amount).toBe(baseCents - discount)
  })

  it('refuses a partner\'s code that is paused, held by MAPL, or retired, before any intent or row exists', async () => {
    for (const status of ['paused', 'void']) {
      state.coupon = { ...referralCode(), status, referral_hold: status === 'paused' }
      state.intents.length = 0; state.inserts.length = 0
      const res = await post({ amount: pricing.total, items, customer, waiverAccepted, couponCode: 'CASITA5' })
      expect(res.status).toBe(400)
      expect((await res.json()).couponCode).toBe(true)
      expect(state.intents).toHaveLength(0)
      expect(state.inserts).toHaveLength(0)
    }
  })

  it('leaves a cart without a code exactly as before', async () => {
    const res = await post({ amount: pricing.total, items, customer, waiverAccepted })
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(state.intents[0].amount).toBe(baseCents)
    expect((state.intents[0].metadata as Record<string, string>).coupon_id).toBeUndefined()
    expect(data.couponDiscount).toBe(0)
    const booking = state.inserts.find((i) => i.table === 'bookings')!.row
    expect(booking.coupon_code).toBeNull()
    expect(Number(booking.coupon_discount)).toBe(0)
  })
})

/**
 * `couponCode` in the answer makes the page take the code off, and the next tap asks for the full price. It went with
 * every failed lookup, so a second of silence from the database cost a guest their discount (Dec 21 2026).
 */
describe('POST /api/checkout: a code that could not be looked up', () => {
  beforeEach(() => { state.couponDown = null; vi.spyOn(console, 'error').mockImplementation(() => {}) })
  const tap = async () => { const res = await post({ amount: pricing.total, items, customer, waiverAccepted, couponCode: 'MAPL-AAAA-AAAA' }); return { status: res.status, body: await res.json() } }

  it('one blip is asked again, and the guest never knows', async () => {
    state.coupon = liveCoupon()
    state.couponDown = { message: 'statement timeout', times: 1 }
    expect((await tap()).body).toMatchObject({ clientSecret: expect.any(String), couponDiscount: expect.any(Number) })
  })

  it.each([['the database did not answer', 'statement timeout', 500], ['nor could it be reached', 'TypeError: fetch failed', 503]])('%s: said, and the code stays on the page for the next tap', async (_l, message, status) => {
    state.coupon = liveCoupon()
    state.couponDown = { message, times: 9 }
    const { status: got, body } = await tap()
    expect([got, body.couponCode, state.intents.length, state.inserts.length]).toEqual([status, undefined, 0, 0])
    expect(body.error).toMatch(/[Pp]lease try again/)
    state.couponDown = null
    expect((await tap()).body.couponDiscount).toBeGreaterThan(0)
  })

  it('a site with no codes to look in: no other tap would find it, so the page goes on without it', async () => {
    state.couponDown = { message: 'relation "public.coupons" does not exist', times: 9 }
    expect(await tap()).toMatchObject({ status: 503, body: { couponCode: true } })
  })
})
