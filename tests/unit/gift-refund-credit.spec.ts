import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { refundToGiftCard } from '../../lib/gift-redemption'
import { moneyDb } from '../stubs/money-db'

/**
 * Returning gift value when a booking is refunded.
 *
 * Three callers can reach refundToGiftCard for one booking: the admin approval route, the charge.refunded webhook racing
 * it, and the job that finishes what was cut off. The credit is given once: the ledger remembers what went back
 * (migration 049). It used to be two writes, and a call lost between them credited nothing and said it had, or credited
 * the same money twice (Dec 21 2026).
 */

const CARD = 'card-1'
const BOOKING = 'booking-1'
const seed = (spent = 60, balance = 40, status = 'spent') => moneyDb({
  gift_cards: [{ id: CARD, balance, status: balance > 0 ? 'active' : 'depleted' }],
  bookings: [{ id: BOOKING, status: 'refunded', total_paid: 100 }],
  gift_card_redemptions: [{ id: 'r1', gift_card_id: CARD, booking_id: BOOKING, amount: spent, status, refunded: null, settled_at: 't', created_at: '2026-12-01' }],
})
type Db = ReturnType<typeof seed>
const give = (d: Db, amount: number, id = BOOKING) => refundToGiftCard(d.client, CARD, id, amount)
const state = (d: Db) => [d.tables.gift_cards[0].balance, d.tables.gift_card_redemptions[0].status, d.tables.gift_card_redemptions[0].amount]

beforeEach(() => { for (const m of ['error', 'warn'] as const) vi.spyOn(console, m).mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

describe('returning gift value on a refund', () => {
  test('credits the balance once and closes the ledger row', async () => {
    const d = seed()
    expect(await give(d, 60)).toBe(true)
    expect(state(d)).toEqual([100, 'released', 60])
  })

  test('a racing second call credits nothing and still reports success', async () => {
    const d = seed()
    expect(await Promise.all([give(d, 60), give(d, 60), give(d, 60)])).toEqual([true, true, true])
    expect(d.tables.gift_cards[0].balance).toBe(100)
  })

  test('never credits more than the booking actually debited', async () => {
    const d = seed()
    // A caller asking for more than was spent (bad quote, rounding drift).
    await give(d, 500)
    expect(d.tables.gift_cards[0].balance).toBe(100) // 40 + 60, not 40 + 500
  })

  test('a partial return leaves the row spent for the remainder, and asked again gives nothing of it', async () => {
    const d = seed()
    expect(await give(d, 25)).toBe(true)
    // Still 'spent', reduced: bought = left + spent, on every card.
    expect(state(d)).toEqual([65, 'spent', 35])
    // The rest is what we kept. A second request, or the job, must not give that back too.
    expect(await give(d, 25)).toBe(true)
    expect(state(d)).toEqual([65, 'spent', 35])
  })

  test('a value that was never marked spent goes back all the same', async () => {
    // Paid, and cut off before the mark: it had left the card. It was reported as returned, and never was.
    const d = seed(60, 40, 'reserved')
    expect(await give(d, 60)).toBe(true)
    expect(state(d)).toEqual([100, 'released', 60])
  })

  test('a zero or negative amount is a no-op, not a credit', async () => {
    const d = seed()
    expect(await give(d, 0)).toBe(true)
    expect(await give(d, -5)).toBe(true)
    expect(state(d)).toEqual([40, 'spent', 60])
  })

  test.each(['refused', 'lost'] as const)('one %s call: asked again, and credited once', async (how) => {
    const d = seed()
    d.trouble.push({ fn: 'gift_refund', how })
    expect(await give(d, 25)).toBe(true)
    expect(state(d)).toEqual([65, 'spent', 35])
  })

  test('no answer fails closed: no success is reported, and the next to ask finishes it', async () => {
    const d = seed()
    d.trouble.push({ fn: 'gift_refund', how: 'refused' }, { fn: 'gift_refund', how: 'refused' })
    expect(await give(d, 60)).toBe(false)
    expect(state(d)).toEqual([40, 'spent', 60])
    expect(await give(d, 60)).toBe(true)
    expect(state(d)).toEqual([100, 'released', 60])
  })

  test('a booking with nothing spent against it is a safe no-op', async () => {
    const d = seed()
    expect(await give(d, 60, 'no-such-booking')).toBe(true)
    expect(d.tables.gift_cards[0].balance).toBe(40)
  })

  test('a depleted card is revived when value comes back', async () => {
    const d = seed(60, 0)
    await give(d, 60)
    expect([d.tables.gift_cards[0].balance, d.tables.gift_cards[0].status]).toEqual([60, 'active'])
  })
})
