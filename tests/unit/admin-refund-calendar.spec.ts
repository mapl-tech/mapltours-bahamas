import { describe, test, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'

/**
 * An approved refund takes the booking off the shared ops calendar
 * (batch review, Sept 2026).
 *
 * The admin refund route sets status 'refunded' BEFORE it calls Stripe, so
 * the charge.refunded webhook that follows matches no row it can flip, and
 * its calendar removal never runs. Ops were emailed "CANCELLED · stand down"
 * while the calendar still showed the pickup with the guest's name, phone
 * and hotel. The route now removes the events itself, after the cancellation
 * emails, on every exit that leaves the booking refunded, and never lets a
 * calendar failure touch the refund's outcome.
 *
 * Drives the real POST handler over a scripted Stripe, a fake service
 * client and a faked calendar, and records the order of the side effects.
 */

const state = vi.hoisted(() => ({
  row: {} as Record<string, unknown>,
  /** Side effects in the order they happened. */
  events: [] as string[],
  /** The options each sendCancellationEmails call carried. */
  emailOpts: [] as Array<Record<string, unknown> | undefined>,
  bookingUpdates: [] as Array<Record<string, unknown>>,
  refundCreate: (async () => ({ id: 're_1' })) as () => Promise<unknown>,
  /** What each refund was created with. */
  refundParams: [] as Array<Record<string, unknown>>,
  refundKeys: [] as (string | undefined)[],
  refundList: (async () => ({ data: [] })) as () => Promise<unknown>,
  giftCredited: true,
  /** Cents sent back on the payment already, in the Stripe Dashboard. */
  byHand: 0,
  calendar: (async () => ({ ok: true })) as (id: string) => Promise<{ ok: boolean; reason?: string }>,
}))

vi.mock('stripe', () => ({
  default: class StripeStub {
    paymentIntents = {
      retrieve: async () => ({ latest_charge: { amount_captured: 15000, amount_refunded: state.byHand } }),
    }
    refunds = {
      create: (params: Record<string, unknown>, opts?: { idempotencyKey?: string }) => { state.refundParams.push(params); state.refundKeys.push(opts?.idempotencyKey); return state.refundCreate() },
      list: () => state.refundList(),
    }
  },
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'admin-1' } } }) } }),
}))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      let patch: Record<string, unknown> | null = null
      const chain: Record<string, unknown> = {}
      const self = () => chain
      Object.assign(chain, {
        select: self,
        eq: self,
        is: self,
        update: (p: Record<string, unknown>) => {
          patch = p
          if (table === 'bookings') state.bookingUpdates.push(p)
          return chain
        },
        maybeSingle: async () =>
          table === 'admins' ? { data: { user_id: 'admin-1' }, error: null } : { data: state.row, error: null },
        // Every conditional update wins in this store.
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: patch ? [{ id: state.row.id }] : null, error: null }).then(resolve),
      })
      return chain
    },
  }),
}))

vi.mock('@/lib/email/cancellation', () => ({
  sendCancellationEmails: async (_id: string, opts?: Record<string, unknown>) => {
    state.events.push('emails')
    state.emailOpts.push(opts)
    return { customer: 'sent', ops: 'sent' }
  },
  sendRefundDeclinedEmail: async () => ({ customer: 'sent', ops: 'skipped' }),
}))

vi.mock('@/lib/gift-redemption', () => ({
  refundToGiftCard: async (_s: unknown, card: string, _id: string, amount: number) => { state.events.push(`gift:${card}:${amount}`); return state.giftCredited },
}))

vi.mock('@/lib/google-calendar', () => ({
  removeBookingFromCalendar: (id: string) => {
    state.events.push(`calendar:${id}`)
    return state.calendar(id)
  },
}))

const ID = 'd00dfeed-1111-4222-8333-444444444444'

let POST: (req: Request, ctx: { params: { id: string } }) => Promise<Response>

beforeAll(async () => {
  POST = (await import('../../app/api/admin/refunds/[id]/route')).POST as never
})

beforeEach(() => {
  state.row = {
    id: ID, status: 'paid', refund_state: 'requested', stripe_payment_id: 'pi_1',
    total_paid: 150, gift_card_id: null, gift_card_amount: null,
    refund_quoted_amount: 120, refund_quoted_admin_charge: 30,
    refund_quoted_cash: 120, refund_quoted_gift: 0, currency: 'usd',
  }
  state.events = []
  state.emailOpts = []
  state.bookingUpdates = []
  state.refundCreate = async () => ({ id: 're_1' })
  state.refundParams = []
  state.refundKeys = []
  state.refundList = async () => ({ data: [] })
  state.giftCredited = true
  state.byHand = 0
  state.calendar = async () => ({ ok: true })
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const decide = (action: 'approve' | 'decline') =>
  POST(new Request(`http://test.local/api/admin/refunds/${ID}`, { method: 'POST', body: JSON.stringify({ action }) }), { params: { id: ID } })

describe('every exit that leaves the booking refunded clears the calendar, after the emails', () => {
  test('a clean approval', async () => {
    const res = await decide('approve')
    expect(res.status).toBe(200)
    expect(state.events).toEqual(['emails', `calendar:${ID}`])
  })

  test('cash refunded but the gift credit failed: the booking stays refunded', async () => {
    Object.assign(state.row, { gift_card_id: 'gc_1', gift_card_amount: 30, refund_quoted_cash: 90, refund_quoted_gift: 30 })
    state.giftCredited = false

    const res = await decide('approve')
    expect((await res.json()).error).toBe('gift_credit_failed')
    expect(state.events).toEqual(['gift:gc_1:30', 'emails', `calendar:${ID}`])
    // Not marked as finished, so the job comes back for it (lib/unfinished).
    expect(state.bookingUpdates.some((u) => 'refund_settled_at' in u)).toBe(false)
    // The guest's receipt says the credit is being added, not that it landed.
    expect(state.emailOpts).toEqual([{ source: 'self-serve', giftCreditPending: true }])
  })

  test('a gift credit that landed is never described as pending', async () => {
    Object.assign(state.row, { gift_card_id: 'gc_1', gift_card_amount: 30, refund_quoted_cash: 90, refund_quoted_gift: 30 })
    const res = await decide('approve')
    expect(res.status).toBe(200)
    expect(state.emailOpts).toEqual([{ source: 'self-serve' }])
  })

  // It answered "refund_uncertain_but_landed" and stopped there: the emails promised the gift card's share, and nothing
  // ever put it back (Dec 21 2026). Proven to have landed, it is a refund like any other.
  test('Stripe threw but the refund landed: it is finished, the gift card share included', async () => {
    Object.assign(state.row, { gift_card_id: 'gc_1', gift_card_amount: 30, refund_quoted_cash: 90, refund_quoted_gift: 30 })
    state.refundCreate = async () => { throw new Error('socket hang up') }
    state.refundList = async () => ({ data: [{ id: 're_landed', status: 'succeeded', metadata: { booking_id: ID } }] })

    const res = await decide('approve')
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, refundId: 're_landed', cashRefundCents: 9000, giftRefundCents: 3000 })
    expect(state.events).toEqual(['gift:gc_1:30', 'emails', `calendar:${ID}`])
    expect(state.bookingUpdates.at(-1)).toMatchObject({ refund_settled_at: expect.any(String) })
  })

  test('refund state unprovable: the booking is left refunded, so the calendar follows it', async () => {
    state.refundCreate = async () => { throw new Error('socket hang up') }
    state.refundList = async () => { throw new Error('stripe down') }

    const res = await decide('approve')
    expect((await res.json()).error).toBe('refund_state_unknown')
    expect(state.events).toEqual([`calendar:${ID}`])
  })
})

// The office's second press was told "not awaiting a decision (state: approved)" about a booking whose money had never
// been sent, because the first press was cut off just after it was marked (Dec 21 2026).
describe('Approve pressed again carries on from where it stopped', () => {
  const CUT_OFF = { status: 'refunded', refund_state: 'approved', refund_decided_by: 'admin-0', refund_decided_at: '2026-12-21T17:00:00.000Z', refund_settled_at: null, refund_amount: 120 }

  test('nothing had gone: the refund is made now, under the first decision\'s own key and name', async () => {
    Object.assign(state.row, CUT_OFF)
    const res = await decide('approve')
    expect(res.status).toBe(200)
    expect(state.refundParams).toEqual([expect.objectContaining({ amount: 12000, metadata: expect.objectContaining({ approved_by: 'admin-0' }) })])
    expect(state.refundKeys).toEqual([`refund:${ID}:${Date.parse('2026-12-21T17:00:00.000Z')}`])
    expect(state.events).toEqual(['emails', `calendar:${ID}`])
  })

  test('the money had gone: it is not sent twice, and the rest is done', async () => {
    Object.assign(state.row, CUT_OFF)
    state.refundList = async () => ({ data: [{ id: 're_first', status: 'pending', metadata: { booking_id: ID } }] })
    expect(await (await decide('approve')).json()).toMatchObject({ ok: true, refundId: 're_first' })
    expect(state.refundParams).toEqual([])
    expect(state.events).toEqual(['emails', `calendar:${ID}`])
  })

  // The job may finish one while the page is open, and the office read "not awaiting a decision (state: approved)".
  test('one that is finished, one made by hand at Stripe, and a decline are still refused, in words the office can read', async () => {
    const said = async (action: 'approve' | 'decline') => { const res = await decide(action); return [res.status, (await res.json()).message] }
    const approved = [409, 'This refund was approved already, and the money is on its way back. Reload the page to see it.']
    for (const over of [{ refund_settled_at: '2026-12-21T17:00:09Z' }, { refund_decided_by: null }]) {
      Object.assign(state.row, CUT_OFF, over)
      expect(await said('approve')).toEqual(approved)
    }
    Object.assign(state.row, CUT_OFF)
    expect(await said('decline')).toEqual(approved)
    Object.assign(state.row, CUT_OFF, { status: 'paid', refund_state: 'declined' })
    expect(await said('approve')).toEqual([409, 'This request was declined already, and the trip is still on. Reload the page to see it.'])
    Object.assign(state.row, { refund_state: 'none' })
    expect(await said('approve')).toEqual([409, 'Nobody has asked for a refund on this booking.'])
    expect([state.refundParams, state.events]).toEqual([[], []])
  })
})

/**
 * The office refunds the guest by hand in the Stripe Dashboard and then presses Approve, which answered "Only 18.00 is
 * still refundable on this charge" at every press: the request could never be closed, the trip stayed on, and neither
 * the guest nor the partner was told (found by an independent review, Dec 21 2026).
 */
describe('Approve, for a refund made by hand already', () => {
  const claim = () => state.bookingUpdates.find((u) => u.refund_state === 'approved')

  test('all that was owed: nothing more is sent, and everything else it owes is done', async () => {
    state.byHand = 12000
    state.refundList = async () => ({ data: [{ id: 're_hand', amount: 12000, status: 'succeeded', metadata: {} }] })
    const res = await decide('approve')
    expect(await res.json()).toMatchObject({ ok: true, refundId: 're_hand', cashRefundCents: 12000 })
    expect(state.refundParams).toEqual([])
    expect(claim()).toMatchObject({ status: 'refunded', refund_amount: 120, admin_charge: 30, refund_decided_by: 'admin-1' })
    expect(state.events).toEqual(['emails', `calendar:${ID}`])
  })

  test('more than was owed: what went back is what is recorded, and the gift card\'s share still goes', async () => {
    Object.assign(state.row, { gift_card_id: 'gc_1', gift_card_amount: 30, refund_quoted_cash: 90, refund_quoted_gift: 30 })
    state.byHand = 10000
    state.refundList = async () => ({ data: [{ id: 're_hand', amount: 10000, status: 'succeeded', metadata: {} }] })
    expect((await decide('approve')).status).toBe(200)
    expect(claim()).toMatchObject({ refund_amount: 130, refund_quoted_cash: 100, admin_charge: 20 })
    expect([state.refundParams, state.events]).toEqual([[], ['gift:gc_1:30', 'emails', `calendar:${ID}`]])
  })

  test('less than was owed: nothing is touched, and it says exactly what to send and that Approve then finishes it', async () => {
    state.byHand = 5000
    const res = await decide('approve')
    expect(res.status).toBe(409)
    expect((await res.json()).message).toBe('Stripe has already sent $50.00 back on this payment, and this refund is $120.00. Refund the other $70.00 in the Stripe Dashboard, then press Approve again: it finishes the rest.')
    expect([state.bookingUpdates, state.events]).toEqual([[], []])
  })

  test('sent back by hand between the look and the refund: Stripe refuses ours, and the trip is not put back on', async () => {
    state.refundCreate = async () => { throw Object.assign(new Error('Refund amount is greater than unrefunded amount on charge'), { statusCode: 400 }) }
    state.refundList = async () => ({ data: [{ id: 're_hand', amount: 5000, status: 'succeeded', metadata: {} }] })
    const said = await (await decide('approve')).json()
    expect([said.error, said.message]).toEqual(['refund_state_unknown', expect.stringContaining('$50.00 has gone back on this payment already, by hand')])
    expect(state.bookingUpdates.some((u) => u.status === 'paid')).toBe(false)
  })
})

describe('the calendar never gates the refund', () => {
  test('an exit that puts the booking back to paid leaves the calendar alone', async () => {
    state.refundCreate = async () => { throw Object.assign(new Error('This charge has been disputed and cannot be refunded.'), { statusCode: 400 }) }
    state.refundList = async () => ({ data: [] })

    const res = await decide('approve')
    expect((await res.json()).error).toBe('refund_failed')
    expect(state.bookingUpdates.at(-1)).toMatchObject({ status: 'paid', refund_state: 'requested' })
    expect(state.events).toEqual([])
  })

  test('a decline leaves it alone too', async () => {
    const res = await decide('decline')
    expect(res.status).toBe(200)
    expect(state.events).toEqual([])
  })

  test('a failed removal is logged for a human, and the approval still succeeds', async () => {
    state.calendar = async () => ({ ok: false, reason: 'delete 500' })

    const res = await decide('approve')
    expect(res.status).toBe(200)
    expect((await res.json()).ok).toBe(true)
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('calendar event NOT removed'),
      expect.objectContaining({ booking: ID, reason: 'delete 500' }),
    )
  })

  test('a throwing calendar module cannot fail the approval', async () => {
    state.calendar = async () => { throw new Error('boom') }

    const res = await decide('approve')
    expect(res.status).toBe(200)
    expect((await res.json()).ok).toBe(true)
  })

  test('an unconfigured calendar is not an error', async () => {
    state.calendar = async () => ({ ok: false, reason: 'not configured' })

    const res = await decide('approve')
    expect(res.status).toBe(200)
    expect(console.error).not.toHaveBeenCalled()
  })

  test('a hung calendar cannot hold the response past its budget', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    state.calendar = () => new Promise(() => {})

    let settled = false
    const pending = decide('approve').then((r) => { settled = true; return r })
    // Step the clock so every awaited mock in front of the calendar settles.
    for (let ms = 0; ms < 2_900 && !settled; ms += 100) await vi.advanceTimersByTimeAsync(100)
    expect(settled).toBe(false)
    for (let ms = 0; ms < 500 && !settled; ms += 100) await vi.advanceTimersByTimeAsync(100)

    expect(settled).toBe(true)
    const res = await pending
    expect(res.status).toBe(200)
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining('calendar event NOT removed'),
      expect.objectContaining({ booking: ID }),
    )
  })
})

// A policy typed into the refund's Stripe metadata falls behind the rule when the
// charge changes, and then tells the Dashboard (and any dispute evidence drawn
// from it) a charge the guest was never asked to pay.
describe('the policy a refund names in Stripe is read from the rule', () => {
  test('the window and the charge are the ones lib/refund-pricing holds today', async () => {
    const { ADMIN_CHARGE_PERCENT, CANCELLATION_WINDOW_HOURS, REFUND_POLICY_TAG } = await import('../../lib/refund-pricing')
    const res = await decide('approve')
    expect(res.status).toBe(200)
    expect(state.refundParams).toHaveLength(1)
    const metadata = state.refundParams[0].metadata as Record<string, string>
    expect(metadata).toMatchObject({ booking_id: ID, approved_by: 'admin-1' })
    expect(metadata.policy).toBe(REFUND_POLICY_TAG)
    expect(metadata.policy).toBe(`flexible-${CANCELLATION_WINDOW_HOURS}h-of-booking-less-${ADMIN_CHARGE_PERCENT}`)
  })
})
