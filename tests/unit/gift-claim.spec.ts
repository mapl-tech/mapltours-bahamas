import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { claimGiftCard, payWithGift, releaseGiftClaim, settleGiftClaim, unmarkGiftCard } from '../../lib/gift-redemption'
import { moneyDb, type Row } from '../stubs/money-db'

/**
 * Taking value off a gift card, spending it and letting it go, whatever call is lost on the way (Dec 21 2026).
 *
 * The balance and the ledger were two writes from the server. With one lost between them $180 left a card with no row to
 * say where, a card bought for $500 came back holding $614, a trip was paid and its money was back on the card, and a
 * guest could not use their own card for half an hour. Each is one database function now, asked once more when no answer
 * comes. What is held here is that a refused call moves nothing, and a lost answer moves nothing twice.
 */

const CODE = 'MAPL-ACDE-FHJK'
const seed = (balance: number, total = 180, booking: Row = {}) => moneyDb({
  gift_cards: [{ id: 'gc_1', code: CODE, status: 'active', balance, currency: 'USD', expires_at: null }],
  bookings: [{ id: 'b1', status: 'pending', total_paid: total, stripe_payment_id: null, gift_card_id: null, gift_card_amount: null, ...booking }],
  gift_card_redemptions: [], coupons: [{ id: 'c1', uses: 0, max_uses: 1 }], coupon_redemptions: [],
  user_rewards: [{ id: 'w1', status: 'reserved', used_on_booking_id: 'b1' }],
})
type Db = ReturnType<typeof seed>
const card = (d: Db) => [d.tables.gift_cards[0].balance, d.tables.gift_cards[0].status]
const ledger = (d: Db) => d.tables.gift_card_redemptions.map((r) => [r.status, r.amount])
const booked = (d: Db) => [d.tables.bookings[0].status, d.tables.bookings[0].gift_card_amount]

beforeEach(() => { for (const m of ['error', 'warn'] as const) vi.spyOn(console, m).mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

describe('holding a gift card for a booking', () => {
  test('takes what the order costs, records it, and writes it on the booking', async () => {
    const d = seed(500)
    expect(await claimGiftCard(d.client, 'mapl acde fhjk', 18_000, 'b1')).toMatchObject({ ok: true, claim: { giftCardId: 'gc_1', code: CODE, amount: 180, amountCents: 18_000, remainingCents: 32_000 } })
    expect([card(d), ledger(d), booked(d)]).toEqual([[320, 'active'], [['reserved', 180]], ['pending', 180]])
  })

  test('or as much of it as the card has', async () => {
    const d = seed(100)
    expect(await claimGiftCard(d.client, CODE, 18_000, 'b1')).toMatchObject({ ok: true, claim: { amountCents: 10_000, remainingCents: 0 } })
    expect(card(d)).toEqual([0, 'depleted'])
  })

  test.each(['refused', 'lost'] as const)('one %s call costs the guest nothing: it is asked again, and held once', async (how) => {
    const d = seed(100)
    d.trouble.push({ fn: 'gift_hold', how })
    expect(await claimGiftCard(d.client, CODE, 18_000, 'b1')).toMatchObject({ ok: true, claim: { amountCents: 10_000 } })
    expect([card(d), ledger(d)]).toEqual([[0, 'depleted'], [['reserved', 100]]])
  })

  test('no answer at all is no word against the card: said as "again", and the next tap is given what is held already', async () => {
    const d = seed(100)
    d.trouble.push({ fn: 'gift_hold', how: 'lost' }, { fn: 'gift_hold', how: 'refused' })
    // `again`, so the route never answers `giftCode`, which made the page drop the code and ask for the full price.
    expect(await claimGiftCard(d.client, CODE, 18_000, 'b1')).toMatchObject({ ok: false, again: true })
    // The card reads as used up now, by this very booking. It used to be refused for half an hour.
    expect(card(d)).toEqual([0, 'depleted'])
    expect(await claimGiftCard(d.client, CODE, 18_000, 'b1')).toMatchObject({ ok: true, claim: { amountCents: 10_000 } })
    expect(ledger(d)).toEqual([['reserved', 100]])
  })

  test('a card that cannot be used says why, and it is a word against the card', async () => {
    for (const [over, words] of [[{ balance: 0, status: 'depleted' }, 'not active yet, or has already been used up'], [{ status: 'active', balance: 0 }, 'no balance left'], [{ status: 'void', balance: 0 }, 'not active yet'], [{ expires_at: '2020-01-01T00:00:00Z' }, 'expired']] as const) {
      const d = seed(100)
      Object.assign(d.tables.gift_cards[0], over)
      const r = await claimGiftCard(d.client, CODE, 18_000, 'b1')
      expect(r).toMatchObject({ ok: false, message: expect.stringContaining(words) })
      expect((r as { again?: boolean }).again).toBeUndefined()
    }
    expect(await claimGiftCard(seed(100).client, 'MAPL-ZZZZ-ZZZZ', 18_000, 'b1')).toMatchObject({ ok: false, message: 'We could not find that gift card code.' })
    expect(await claimGiftCard(seed(100).client, 'nonsense', 18_000, 'b1')).toMatchObject({ ok: false, message: 'We could not find that gift card code.' })
  })

  test('short, while something held on it could not be asked about: that is no word against it. Enough on it, and it is used', async () => {
    const d = seed(100)
    d.failing.select.add('gift_card_redemptions')
    expect(await claimGiftCard(d.client, CODE, 18_000, 'b1')).toMatchObject({ ok: false, again: true })
    expect([card(d), ledger(d)]).toEqual([[100, 'active'], []])
    expect(await claimGiftCard(d.client, CODE, 10_000, 'b1')).toMatchObject({ ok: true, claim: { amountCents: 10_000 } })
  })

  // The guest never heard and has moved on; that request is still at work, and comes to the card a minute later.
  test('a request the guest has given up on neither holds the card nor pays with what it holds', async () => {
    const late = (extra: Row = {}) => seed(500, 180, { attempt_id: 'n1', ...extra })
    const before = late()
    before.tables.closed_attempts = [{ id: 'n1' }]
    expect(await claimGiftCard(before.client, CODE, 18_000, 'b1')).toMatchObject({ ok: false, ended: true })
    expect([card(before), ledger(before)]).toEqual([[500, 'active'], []])
    const between = late()
    await claimGiftCard(between.client, CODE, 18_000, 'b1')
    between.tables.closed_attempts = [{ id: 'n1' }]
    expect((await payWithGift(between.client, 'b1')).state).toBe('closed')
    expect(booked(between)[0]).toBe('pending')
    // Paid before it was given up on: it is paid, and says so.
    const after = late()
    await claimGiftCard(after.client, CODE, 18_000, 'b1')
    await payWithGift(after.client, 'b1')
    after.tables.closed_attempts = [{ id: 'n1' }]
    expect((await payWithGift(after.client, 'b1')).state).toBe('already')
  })

  test('a booking that stopped waiting for a payment meanwhile: nothing is wrong with the card, and it says that', async () => {
    const d = seed(500, 180, { status: 'canceled' })
    const said = await claimGiftCard(d.client, CODE, 18_000, 'b1')
    expect(said).toMatchObject({ ok: false, ended: true })
    expect([card(d), ledger(d)]).toEqual([[500, 'active'], []])
  })

  test('a card that could not even be looked up is not refused either', async () => {
    const d = seed(100)
    d.failing.select.add('gift_cards')
    expect(await claimGiftCard(d.client, CODE, 18_000, 'b1')).toMatchObject({ ok: false, again: true })
  })
})

describe('a trip its gift card pays for in full', () => {
  const held = async (balance = 500) => { const d = seed(balance); await claimGiftCard(d.client, CODE, 18_000, 'b1'); return d }

  test('paid, spent, the reward used and the code counted, together', async () => {
    const d = await held()
    expect(await payWithGift(d.client, 'b1', { rewardId: 'w1', coupon: { id: 'c1', email: 'A@Guest.test', amount: 9 } })).toEqual({ state: 'paid', rewardUsed: true, coupon: 'counted' })
    expect([booked(d)[0], ledger(d), card(d), d.tables.user_rewards[0].status, d.tables.coupons[0].uses]).toEqual(['paid', [['spent', 180]], [320, 'active'], 'used', 1])
  })

  test.each(['refused', 'lost'] as const)('one %s call: asked again, and paid once', async (how) => {
    const d = await held()
    d.trouble.push({ fn: 'gift_pay', how })
    expect((await payWithGift(d.client, 'b1')).state).toBe('paid')
    expect([booked(d)[0], ledger(d), card(d)]).toEqual(['paid', [['spent', 180]], [320, 'active']])
  })

  test('nobody can say whether it is paid: then nothing is taken back, for the trip may stand', async () => {
    const d = await held()
    d.trouble.push({ fn: 'gift_pay', how: 'lost' }, { fn: 'gift_pay', how: 'refused' })
    expect(await payWithGift(d.client, 'b1')).toEqual({ state: 'unknown' })
    // It did land. Letting the value go now is refused by the database: a paid trip keeps its price.
    await releaseGiftClaim(d.client, 'b1')
    expect([booked(d)[0], card(d)]).toEqual(['paid', [320, 'active']])
  })

  test('a second tap finds it paid, and one for a booking that has ended is told so', async () => {
    const d = await held()
    await payWithGift(d.client, 'b1')
    expect(await payWithGift(d.client, 'b1')).toEqual({ state: 'already' })
    const gone = await held()
    gone.tables.bookings[0].status = 'canceled'
    expect(await payWithGift(gone.client, 'b1')).toEqual({ state: 'closed' })
    // Never for a card that covers only part of it.
    expect(await payWithGift((await held(100)).client, 'b1')).toEqual({ state: 'closed' })
  })
})

describe('letting it go, and marking it spent', () => {
  test.each([null, 'refused', 'lost'] as const)('let go once, with one call %s', async (how) => {
    const d = seed(100)
    await claimGiftCard(d.client, CODE, 18_000, 'b1')
    if (how) d.trouble.push({ fn: 'gift_release', how })
    expect(await releaseGiftClaim(d.client, 'b1')).toBe(true)
    expect(await releaseGiftClaim(d.client, 'b1')).toBe(true)
    expect([card(d), ledger(d)]).toEqual([[100, 'active'], [['released', 100]]])
  })

  test('still held when nobody answers, and says so', async () => {
    const d = seed(100)
    await claimGiftCard(d.client, CODE, 18_000, 'b1')
    d.trouble.push({ fn: 'gift_release', how: 'refused' }, { fn: 'gift_release', how: 'refused' })
    expect(await releaseGiftClaim(d.client, 'b1')).toBe(false)
    expect(ledger(d)).toEqual([['reserved', 100]])
  })

  test('spent once the rest is charged; handed back when the whole price was', async () => {
    const paid = async (cents: number | null) => {
      const d = seed(100)
      await claimGiftCard(d.client, CODE, 18_000, 'b1')
      d.tables.bookings[0].status = 'paid'
      expect(await settleGiftClaim(d.client, 'b1', cents)).toBe(true)
      expect(await settleGiftClaim(d.client, 'b1', cents)).toBe(true)
      return [ledger(d), card(d), booked(d)[1]]
    }
    expect(await paid(8_000)).toEqual([[['spent', 100]], [0, 'depleted'], 100])
    expect(await paid(18_000)).toEqual([[['released', 100]], [100, 'active'], null])
  })

  test('let go, and spent on another trip before this one settled: the office is told, tried twice, and the booking is settled whatever comes of that', async () => {
    for (const [fails, asked] of [[0, 1], [1, 2], [9, 2]] as const) {
      const d = seed(100)
      await claimGiftCard(d.client, CODE, 18_000, 'b1')
      await releaseGiftClaim(d.client, 'b1')
      d.tables.gift_cards[0].balance = 20
      d.tables.bookings[0].status = 'paid'
      const tell = vi.fn(async () => { if (tell.mock.calls.length <= fails) throw new Error('mail server down') })
      expect(await settleGiftClaim(d.client, 'b1', 8_000, tell)).toBe(true)
      expect(tell).toHaveBeenCalledTimes(asked)
      // The card is never taken below what is on it.
      expect(d.tables.gift_cards[0].balance).toBe(20)
    }
  })

  test('a mark the database would not take is owed, and the webhook asks Stripe for the message again', async () => {
    const d = seed(100)
    await claimGiftCard(d.client, CODE, 18_000, 'b1')
    d.tables.bookings[0].status = 'paid'
    d.trouble.push({ fn: 'gift_settle', how: 'refused' }, { fn: 'gift_settle', how: 'refused' })
    expect(await settleGiftClaim(d.client, 'b1', 8_000)).toBe(false)
    expect(await settleGiftClaim(d.client, 'b1', 8_000)).toBe(true)
    expect(ledger(d)).toEqual([['spent', 100]])
  })
})

// The sweep lets a hold go and leaves the card's mark on the booking. Wiped from the server, by its number alone, a late
// request took off the mark of a hold another tap had just made: charged for part, and nothing to say who paid the rest.
describe('the mark of a card that holds nothing any more', () => {
  test('comes off, asked twice when no answer comes; and stays while something is held', async () => {
    for (const how of ['refused', 'lost'] as const) {
      const d = seed(100, 180, { gift_card_id: 'gc_1', gift_card_amount: 100 })
      d.trouble.push({ fn: 'gift_unmark', how })
      expect(await unmarkGiftCard(d.client, 'b1')).toBe(true)
      expect(d.tables.bookings[0]).toMatchObject({ gift_card_id: null, gift_card_amount: null })
    }
    const held = seed(100)
    await claimGiftCard(held.client, CODE, 18_000, 'b1')
    expect(await unmarkGiftCard(held.client, 'b1')).toBe(true)
    expect(held.tables.bookings[0]).toMatchObject({ gift_card_id: 'gc_1', gift_card_amount: 100 })
  })

  test('nobody answers: false, and the checkout asks for no money', async () => {
    const d = seed(100, 180, { gift_card_id: 'gc_1', gift_card_amount: 100 })
    d.trouble.push({ fn: 'gift_unmark', how: 'refused' }, { fn: 'gift_unmark', how: 'refused' })
    expect(await unmarkGiftCard(d.client, 'b1')).toBe(false)
    expect(d.tables.bookings[0].gift_card_amount).toBe(100)
  })
})
