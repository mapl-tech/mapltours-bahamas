import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { dropCheckout, retireDeclinedTwins, retireEarlier, retireNamed, standsInTheWay } from '@/lib/retire-booking'
import { moneyDb, type Row } from '../stubs/money-db'

/**
 * Ending an earlier checkout before a new one can be paid (lib/retire-booking).
 *
 * Both checkouts' own tests run it through the whole route; these are the answers that are hard to reach from there. The
 * rule in all of them: 'gone' only when the earlier one can never be paid, and its gift card value is back.
 */
const holds = vi.hoisted(() => ({ proof: false }))
vi.mock('@/lib/confirm-proof-server', () => ({ requestHoldsBooking: () => holds.proof }))

const ID = '3bdec877-1111-4222-8333-444444444444'
const EMAIL = 'guest@example.com'
const seed = (over: Row = {}) => moneyDb({
  bookings: [{ id: ID, email: 'Guest@Example.com ', booking_type: 'tour', status: 'pending', stripe_payment_id: 'pi_1', cart_hash: 'h', total_paid: 180, gift_card_id: 'gc_1', gift_card_amount: 100, ...over }],
  gift_cards: [{ id: 'gc_1', code: 'MAPL-ACDE-FHJK', balance: 0, status: 'depleted' }],
  gift_card_redemptions: [{ id: 'r1', gift_card_id: 'gc_1', booking_id: ID, amount: 100, status: 'reserved', refunded: null, created_at: '1' }],
  user_rewards: [],
})
type Db = ReturnType<typeof seed>
/** Stripe: cancels what it can, and says what an intent is. */
const intents = (status: string | { code: string } | null) => {
  const canceled: string[] = []
  return {
    canceled,
    cancel: async (id: string) => { if (status !== 'requires_payment_method') throw new Error('You cannot cancel this PaymentIntent'); canceled.push(id); return {} },
    retrieve: async () => { if (status === null || typeof status === 'object') throw Object.assign(new Error('no'), status); return { status } },
  }
}
const named = (d: Db, stripe: ReturnType<typeof intents>, over = {}) => retireNamed(d.client, {} as never, stripe, { id: ID, kind: 'tour', email: EMAIL, log: '[test]', ...over })
const after = (d: Db) => [d.tables.bookings[0].status, d.tables.gift_cards[0].balance]

beforeEach(() => { holds.proof = false; for (const m of ['warn', 'error'] as const) vi.spyOn(console, m).mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

describe('the booking a page names', () => {
  test('still unpaid: its payment is canceled, then the row, and its gift value is back', async () => {
    const d = seed()
    const stripe = intents('requires_payment_method')
    expect(await named(d, stripe)).toEqual({ state: 'gone' })
    expect([stripe.canceled, after(d)]).toEqual([['pi_1'], ['canceled', 100]])
  })

  test.each([
    ['succeeded', 'paid'], ['processing', 'processing'], ['requires_capture', 'processing'],
    ['requires_action', 'unknown'], [null, 'unknown'],
  ] as const)('its payment says %s: %s, and nothing of it is touched', async (status, state) => {
    const d = seed()
    expect(await named(d, intents(status))).toEqual({ state, bookingId: ID })
    expect(after(d)).toEqual(['pending', 0])
  })

  test.each([['canceled'], [{ code: 'resource_missing' }]] as const)('its payment is dead already (%o): gone', async (status) => {
    const d = seed()
    expect(await named(d, intents(status))).toEqual({ state: 'gone' })
    expect(after(d)).toEqual(['canceled', 100])
  })

  test('ended before, with its gift value still held: let go now, or the guest\'s own card reads as used up', async () => {
    const d = seed({ status: 'canceled' })
    expect(await named(d, intents(null))).toEqual({ state: 'gone' })
    expect(after(d)).toEqual(['canceled', 100])
  })

  test('a gift value that could not be let go is not gone: the next tap does it', async () => {
    const d = seed()
    d.trouble.push({ fn: 'gift_release', how: 'refused' }, { fn: 'gift_release', how: 'refused' })
    expect(await named(d, intents('requires_payment_method'))).toEqual({ state: 'unknown', bookingId: ID })
    expect(await named(d, intents('canceled'))).toEqual({ state: 'gone' })
    expect(after(d)).toEqual(['canceled', 100])
  })

  test('refunded, it stands in nobody\'s way; paid, it is the answer', async () => {
    expect(await named(seed({ status: 'refunded' }), intents(null))).toEqual({ state: 'gone' })
    expect(await named(seed({ status: 'paid' }), intents(null))).toEqual({ state: 'paid', bookingId: ID })
  })

  test('theirs by the email, by the proof this browser holds, or by the reward it is priced with; anybody else\'s is left alone', async () => {
    const other = { email: 'typo@example.com' }
    expect(after(await (async () => { const d = seed(); await named(d, intents('requires_payment_method'), other); return d })())).toEqual(['pending', 0])
    holds.proof = true
    expect(await named(seed({ status: 'paid' }), intents(null), other)).toMatchObject({ state: 'paid' })
    holds.proof = false
    const d = seed()
    d.tables.user_rewards.push({ id: 'w1', used_on_booking_id: ID })
    expect(await named(d, intents('requires_payment_method'), { ...other, rewardId: 'w1' })).toEqual({ state: 'gone' })
    expect(after(d)).toEqual(['canceled', 100])
    // No reward of theirs, no row of that id, no id at all.
    for (const over of [{ ...other, rewardId: 'w2' }, { id: '00000000-0000-4000-8000-000000000000' }, { id: undefined }, { id: 'MAPL-1' }, { kind: 'transfer' as const }]) {
      expect(await named(seed(), intents('requires_payment_method'), over)).toEqual({ state: 'gone' })
    }
  })

  test('what cannot be read is unknown, never gone', async () => {
    const d = seed()
    d.failing.select.add('bookings')
    expect(await named(d, intents('requires_payment_method'))).toMatchObject({ state: 'unknown' })
    const flip = seed()
    flip.failing.update.add('bookings')
    expect(await named(flip, intents('requires_payment_method'))).toMatchObject({ state: 'unknown' })
  })
})

describe('declined checkouts of the same order', () => {
  const twins = (d: Db, stripe: ReturnType<typeof intents>) => retireDeclinedTwins(d.client, stripe, { cartHash: 'h', kind: 'tour', except: 'mine', log: '[test]' })
  test('each is ended, and the first that may be paid stops everything', async () => {
    const d = seed({ status: 'failed' })
    expect(await twins(d, intents('requires_payment_method'))).toEqual({ state: 'gone' })
    expect(after(d)).toEqual(['canceled', 100])
    expect(await twins(seed({ status: 'failed' }), intents('succeeded'))).toEqual({ state: 'paid', bookingId: ID })
    expect(await twins(seed({ status: 'failed' }), intents(null))).toEqual({ state: 'unknown', bookingId: ID })
    // A pending one is this very row's business, by the one-pending-order rule.
    expect(await twins(seed(), intents(null))).toEqual({ state: 'gone' })
    const unread = seed({ status: 'failed' })
    unread.failing.select.add('bookings')
    expect((await twins(unread, intents('requires_payment_method'))).state).toBe('unknown')
  })
})

describe('everything of the guest\'s before the order in hand', () => {
  const NAME = '1a1a1a1a-0000-4000-8000-000000000001'
  const row = (d: Db) => d.tables.bookings[0] as { id: string; email: string; status: string; stripe_payment_id: string | null }
  const earlier = (d: Db, stripe: ReturnType<typeof intents>, over = {}) => retireEarlier(d.client, {} as never, stripe, {
    except: 'b-now', named: ID, unheard: [{ ...row(d) }], cartHash: 'another', kind: 'tour', email: 'corrected@example.com', attempt: NAME, log: '[test]', ...over,
  })

  // Its answer was a refusal with the booking's number in it, so the page names it both ways. Left to the second, whose
  // proof is the email, the guest's own order kept their gift card: "already used up" (found by a review, Dec 21 2026).
  test('named by the page\'s own name and by its booking, with the email corrected since: ended, and the gift card is free', async () => {
    const d = seed()
    const stripe = intents('requires_payment_method')
    expect(await earlier(d, stripe)).toEqual({ state: 'gone' })
    expect([stripe.canceled, after(d)]).toEqual([['pi_1'], ['canceled', 100]])
  })

  test('named by its booking alone, it is ended only for its owner; and the order in hand is never ended', async () => {
    const d = seed()
    expect(await earlier(d, intents('requires_payment_method'), { unheard: [] })).toEqual({ state: 'gone' })
    expect(await earlier(d, intents('requires_payment_method'), { except: ID, named: ID })).toEqual({ state: 'gone' })
    expect(after(d)).toEqual(['pending', 0])
    expect(await earlier(d, intents('requires_payment_method'), { unheard: [], email: EMAIL })).toEqual({ state: 'gone' })
    expect(after(d)).toEqual(['canceled', 100])
  })

  test('asked by a request the page has moved on from, or that cannot find out: no payment is ended', async () => {
    const d = seed()
    const stripe = intents('requires_payment_method')
    d.tables.closed_attempts = [{ id: NAME }]
    expect(await earlier(d, stripe)).toEqual({ state: 'unknown', bookingId: ID })
    d.tables.closed_attempts = []
    d.failing.select.add('closed_attempts')
    expect(await earlier(d, stripe)).toEqual({ state: 'unknown', bookingId: ID })
    expect([stripe.canceled, after(d)]).toEqual([[], ['pending', 0]])
  })
})

test('what the checkout answers: a confirmation, "still going through", "try again", or nothing in the way', async () => {
  expect(standsInTheWay({ state: 'gone' }, 'r')).toBeNull()
  const say = async (state: 'paid' | 'processing' | 'unknown') => { const r = standsInTheWay({ state, bookingId: ID }, 'r')!; return [r.status, await r.json()] as const }
  expect(await say('paid')).toEqual([200, { alreadyPaid: true, bookingId: ID, requestId: 'r' }])
  expect(await say('processing')).toMatchObject([409, { paymentProcessing: true, bookingId: ID }])
  expect((await say('unknown'))[0]).toBe(503)
})

test('a row that is not to be paid for is dropped with its gift value, but never one that carries a payment', async () => {
  const d = seed({ stripe_payment_id: null })
  await dropCheckout(d.client, ID, null)
  expect(after(d)).toEqual(['canceled', 100])
  const live = seed()
  await dropCheckout(live.client, ID, null)
  expect(after(live)).toEqual(['pending', 0])
})

// A request that hung woke after the guest's next tap had taken the same order's row over, and ended it under them:
// "This booking can no longer be paid for", or a new order left with nobody to end the first (a review, Dec 21 2026).
test('a row is dropped only while it is still under the name of the request that drops it', async () => {
  const [MINE, NEWER] = ['1a1a1a1a-0000-4000-8000-000000000001', '2b2b2b2b-0000-4000-8000-000000000002']
  const taken = seed({ stripe_payment_id: null, attempt_id: NEWER })
  await dropCheckout(taken.client, ID, MINE)
  expect(after(taken)).toEqual(['pending', 0])
  const mine = seed({ stripe_payment_id: null, attempt_id: MINE })
  await dropCheckout(mine.client, ID, MINE)
  expect(after(mine)).toEqual(['canceled', 100])
})
