import { describe, test, expect, beforeAll, beforeEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ReactElement } from 'react'
import { render } from '@react-email/render'
import { getTransferPrice } from '@/lib/airport-transfers'
import { WELCOME_CODE } from '@/lib/region'

/**
 * The abandoned-cart sweep's Stripe verification gate (audit 2026-08-22).
 *
 * The gate's promise is "never nudge someone who actually completed payment".
 * Deferred settlement methods (ACH debit, Cash App Pay) make that harder than
 * succeeded-or-not: the guest has paid, the intent sits in 'processing' for
 * hours-to-days, and the booking row stays 'pending' until the webhook lands.
 * A nudge in that window tells a paying guest their trip was never booked and
 * invites a second booking — two charges for one trip, on two different rows,
 * where the per-booking double-charge alarm never fires.
 *
 * So the sweep must treat 'processing' and 'requires_capture' as in-flight:
 * skip the row, and — because the money is not provably captured either —
 * leave recovery_email_sent_at NULL so a later sweep re-evaluates once Stripe
 * resolves the intent. These tests drive the real route handler over
 * synthetic rows, with Stripe scripted per intent and every bookings UPDATE
 * recorded, so both halves (no email, no claim) are asserted.
 */

const state = vi.hoisted(() => ({
  /** Rows the candidate query returns. */
  rows: [] as Record<string, unknown>[],
  /** Scripted Stripe: intent id → status. Missing id = retrieve throws. */
  piStatuses: {} as Record<string, string>,
  /** Every bookings UPDATE the route issued, with its filters. */
  updates: [] as Array<{ patch: Record<string, unknown>; filters: Array<[string, string, unknown]> }>,
  /** Every email handed to sendEmail. */
  emails: [] as Array<{ to: string; subject: string }>,
  /** The rendered template of every email, in the same order. */
  reacts: [] as unknown[],
  /** Rows carrying the paid-but-pending flag, for the flagged query. */
  flagged: [] as Record<string, unknown>[],
  /** Every RPC the route issued. */
  rpcs: [] as Array<{ fn: string; args: Record<string, unknown> }>,
  /** Inboxes in cart_reminder_stops, and whether reading it fails. */
  stops: [] as string[],
  stopsError: false,
  /** The coupons row the code lookup finds (null: no such code). */
  coupon: null as Record<string, unknown> | null,
  /** Paid redemptions of the code per lowercased email. */
  redemptions: {} as Record<string, number>,
  /** Every sendEmail call with all its arguments. */
  sends: [] as Array<Record<string, unknown>>,
  /** What sendEmail answers. */
  sendOk: true,
}))

vi.mock('stripe', () => ({
  default: class StripeStub {
    paymentIntents = {
      retrieve: async (id: string) => {
        const status = state.piStatuses[id]
        if (!status) throw new Error(`no such intent: ${id}`)
        return { id, status }
      },
    }
  },
}))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcs.push({ fn, args })
      return { data: [{ id: args.p_booking_id }], error: null }
    },
    from: (table: string) => {
      if (table === 'cart_reminder_stops') {
        return {
          select: () => ({
            in: (_col: string, keys: string[]) =>
              Promise.resolve(state.stopsError
                ? { data: null, error: { message: 'relation does not exist' } }
                : { data: state.stops.filter((k) => keys.includes(k)).map((inbox) => ({ inbox })), error: null }),
          }),
        }
      }
      if (table === 'coupons') {
        const c: Record<string, unknown> = {}
        Object.assign(c, { select: () => c, eq: () => c, maybeSingle: () => Promise.resolve({ data: state.coupon, error: null }) })
        return c
      }
      if (table === 'coupon_redemptions') {
        let email = ''
        const c: Record<string, unknown> = {}
        Object.assign(c, {
          select: () => c,
          eq: (col: string, val: unknown) => { if (col === 'email') email = String(val); return c },
          then: (resolve: (v: unknown) => unknown) => Promise.resolve({ count: state.redemptions[email] ?? 0, error: null }).then(resolve),
        })
        return c
      }
      if (table !== 'bookings') throw new Error(`unexpected table ${table}`)
      let record: { patch: Record<string, unknown>; filters: Array<[string, string, unknown]> } | null = null
      // A read's filters, applied to the synthetic rows like PostgREST would.
      const where: Array<[string, string, unknown]> = []
      let flaggedQuery = false
      const chain: Record<string, unknown> = {}
      const self = () => chain
      const filter = (op: string) => (col: string, val: unknown) => {
        ;(record ? record.filters : where).push([op, col, val])
        return chain
      }
      Object.assign(chain, {
        select: self,
        order: self,
        limit: self,
        eq: filter('eq'),
        is: filter('is'),
        gte: filter('gte'),
        lte: filter('lte'),
        not: (col: string, op: string, val: unknown) => {
          if (col.startsWith('dispatch->') && op === 'is' && val === null) flaggedQuery = true
          return chain
        },
        update: (patch: Record<string, unknown>) => {
          record = { patch, filters: [] }
          state.updates.push(record)
          return chain
        },
        // The claim's NULL → now() transition always "wins" in this synthetic
        // store; the tests assert whether a claim was ATTEMPTED at all.
        maybeSingle: () => {
          const id = record?.filters.find(([, col]) => col === 'id')?.[2]
          return Promise.resolve({ data: id ? { id } : null, error: null })
        },
        then: (resolve: (v: unknown) => unknown) => {
          if (record) return Promise.resolve({ data: null, error: null }).then(resolve)
          const source = flaggedQuery ? state.flagged : state.rows
          const hits = source.filter((r) =>
            where.every(([op, col, val]) =>
              op === 'is' ? r[col] == null
                : op === 'gte' ? r[col] != null && String(r[col]) >= String(val)
                  : op === 'lte' ? r[col] != null && String(r[col]) <= String(val)
                    : r[col] === val))
          return Promise.resolve({ data: hits, error: null }).then(resolve)
        },
      })
      return chain
    },
  }),
}))

vi.mock('@/lib/email/send', () => ({
  sendEmail: async (args: { to: string; subject: string; react?: unknown }) => {
    state.emails.push({ to: args.to, subject: args.subject })
    state.reacts.push(args.react)
    state.sends.push(args as Record<string, unknown>)
    return state.sendOk ? { ok: true } : { ok: false, error: 'refused' }
  },
  // Pass-through: the route feeds it resolveOpsRecipients(), and the spec
  // only cares that a non-empty list reaches sendEmail.
  operatorAlertRecipients: (ops: string[]) => ops,
}))

const SECRET = 'test-cron-secret'
const HOUR = 60 * 60 * 1000

// The route types its param as NextRequest; the spec builds plain Requests,
// so hold the handler loosely and cast once at the import boundary.
let GET: (req: unknown) => Promise<Response>

beforeAll(async () => {
  process.env.CRON_SECRET = SECRET
  const route = await import('../../app/api/abandoned-cart/route')
  GET = route.GET as unknown as (req: unknown) => Promise<Response>
})

beforeEach(() => {
  state.rows = []
  state.piStatuses = {}
  state.updates = []
  state.emails = []
  state.flagged = []
  state.rpcs = []
  state.reacts = []
  state.stops = []
  state.stopsError = false
  state.coupon = null
  state.redemptions = {}
  state.sends = []
  state.sendOk = true
})

const request = () =>
  ({ url: `http://test.local/api/abandoned-cart?secret=${SECRET}`, headers: new Headers() })

function row(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'aaaaaaaa-1111-2222-3333-444444444444',
    status: 'pending',
    email: 'guest@example.com',
    first_name: 'Ann',
    booking_type: 'tour',
    currency: 'usd',
    total_paid: 180,
    stripe_payment_id: 'pi_1',
    // 1 hour old: past the 30-minute grace, well inside the 7-day max age.
    created_at: new Date(Date.now() - HOUR).toISOString(),
    recovery_email_sent_at: null,
    recovery_email_count: 0,
    booking_items: [
      {
        // The Nassau Sightseeing Tour for two: $180 for the group (150 x 1.15 = 172.50; + 0.30 = 172.80; / 0.963 = 179.44, rounded up), $90 each.
        item_type: 'experience',
        title: 'Nassau Sightseeing Tour',
        destination: 'Nassau',
        date: '2026-09-10',
        travelers: 2,
        price_per_person: 90,
      },
    ],
    ...over,
  }
}

async function sweep(): Promise<{ ok: boolean; emailed: number; skipped: string[]; paidButPending: string[] }> {
  const res = await GET(request())
  return res.json()
}

/** Did any bookings UPDATE target this row id? */
const touched = (id: unknown) =>
  state.updates.filter((u) => u.filters.some(([op, col, val]) => op === 'eq' && col === 'id' && val === id))

describe('a payment in flight is neither abandoned nor paid', () => {
  test("'processing' (Cash App Pay / ACH settling) is skipped without email or claim", async () => {
    state.rows = [row()]
    state.piStatuses = { pi_1: 'processing' }

    const body = await sweep()
    expect(body.emailed).toBe(0)
    expect(body.skipped).toContain('MAPL-AAAAAAAA:payment_in_flight')
    expect(state.emails).toHaveLength(0)
    // The half that matters as much as the missing email: recovery_email_sent_at
    // was never stamped, so the next sweep re-evaluates this row.
    expect(state.updates).toHaveLength(0)
  })

  test("'requires_capture' (authorized, awaiting capture) is treated the same", async () => {
    state.rows = [row()]
    state.piStatuses = { pi_1: 'requires_capture' }

    const body = await sweep()
    expect(body.emailed).toBe(0)
    expect(body.skipped).toContain('MAPL-AAAAAAAA:payment_in_flight')
    expect(state.emails).toHaveLength(0)
    expect(state.updates).toHaveLength(0)
  })

  test('once Stripe resolves the intent as failed, the same row IS nudged', async () => {
    state.rows = [row()]

    // First sweep: mid-flight, untouched.
    state.piStatuses = { pi_1: 'processing' }
    await sweep()
    expect(state.updates).toHaveLength(0)

    // The payment fails; Stripe hands the intent back for a new method.
    // Because the earlier skip left the claim column NULL, this run may act.
    state.piStatuses = { pi_1: 'requires_payment_method' }
    const body = await sweep()
    expect(body.emailed).toBe(1)
    expect(state.emails).toHaveLength(1)
  })
})

describe('the existing gates still hold', () => {
  test('a genuinely abandoned intent is claimed atomically and emailed', async () => {
    state.rows = [row()]
    state.piStatuses = { pi_1: 'requires_payment_method' }

    const body = await sweep()
    expect(body.emailed).toBe(1)
    expect(state.emails).toEqual([
      { to: 'guest@example.com', subject: 'Your Bahamas trip is still saved (MAPL-AAAAAAAA)' },
    ])

    // The claim is the NULL → now() transition, filtered on both id and the
    // still-unclaimed column, exactly as before the audit fix.
    const claims = touched(state.rows[0].id)
    expect(claims).toHaveLength(1)
    expect(claims[0].patch.recovery_email_sent_at).toBeTruthy()
    expect(claims[0].filters).toContainEqual(['is', 'recovery_email_sent_at', null])
  })

  test("'succeeded' is still skipped as already paid", async () => {
    state.rows = [row()]
    state.piStatuses = { pi_1: 'succeeded' }

    const body = await sweep()
    expect(body.emailed).toBe(0)
    expect(body.skipped).toContain('MAPL-AAAAAAAA:already_paid')
    expect(state.updates).toHaveLength(0)
    // Paid-but-pending is a missed webhook: the sweep must page ops (one
    // digest, not a recovery email) and report the ref in its summary.
    expect(body.paidButPending).toContain('MAPL-AAAAAAAA')
    expect(state.emails.some((e) => e.subject.includes('stuck in pending'))).toBe(true)
  })

  test("'canceled' is still skipped", async () => {
    state.rows = [row()]
    state.piStatuses = { pi_1: 'canceled' }

    const body = await sweep()
    expect(body.emailed).toBe(0)
    expect(body.skipped).toContain('MAPL-AAAAAAAA:canceled')
    expect(state.updates).toHaveLength(0)
  })

  test('an in-flight row does not shield the abandoned row beside it', async () => {
    const inFlight = row({ id: 'bbbbbbbb-1111-2222-3333-444444444444', stripe_payment_id: 'pi_flight' })
    const abandoned = row({ id: 'cccccccc-1111-2222-3333-444444444444', stripe_payment_id: 'pi_dead' })
    state.rows = [inFlight, abandoned]
    state.piStatuses = { pi_flight: 'processing', pi_dead: 'requires_payment_method' }

    const body = await sweep()
    expect(body.emailed).toBe(1)
    expect(body.skipped).toContain('MAPL-BBBBBBBB:payment_in_flight')
    expect(touched(inFlight.id)).toHaveLength(0)
    expect(touched(abandoned.id)).toHaveLength(1)
  })
})

/**
 * The paid-but-pending digest says it "repeats hourly until the rows are
 * healed" (batch review, Sept 2026). It used to stop after 7 days (the age
 * skip ran before the Stripe check) or as soon as 12 newer pending rows
 * pushed the row out of the candidate window. A caught row is now flagged,
 * and flagged rows are re-read by their own query, with no age limit, every
 * run until their status leaves pending.
 */
describe('a paid-but-pending row keeps alerting until it is healed', () => {
  const DAY = 24 * HOUR
  const STUCK_ID = 'eeeeeeee-1111-2222-3333-444444444444'

  const digestIndex = () => state.emails.findIndex((e) => e.subject.includes('stuck in pending'))
  const digestText = async () => {
    const i = digestIndex()
    if (i < 0) return ''
    return (await render(state.reacts[i] as ReactElement)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')
  }

  test('the sweep that catches it flags the row, atomically and only once', async () => {
    state.rows = [row()]
    state.piStatuses = { pi_1: 'succeeded' }
    await sweep()

    expect(state.rpcs).toEqual([{
      fn: 'merge_dispatch',
      args: {
        p_booking_id: state.rows[0].id,
        p_patch: { paid_but_pending_at: expect.any(String) },
        p_only_if_absent: 'paid_but_pending_at',
      },
    }])
  })

  test('a flagged row long out of the candidate window still pages ops, run after run', async () => {
    // A month old, and not among the candidates at all.
    state.flagged = [row({
      id: STUCK_ID, stripe_payment_id: 'pi_stuck',
      created_at: new Date(Date.now() - 30 * DAY).toISOString(),
      dispatch: { paid_but_pending_at: new Date(Date.now() - 29 * DAY).toISOString() },
    })]

    for (let run = 0; run < 2; run++) {
      state.emails = []
      state.reacts = []
      const body = await sweep()
      expect(body.paidButPending).toEqual(['MAPL-EEEEEEEE'])
      expect(digestIndex()).toBeGreaterThanOrEqual(0)
      const t = await digestText()
      expect(t).toContain(STUCK_ID)
      expect(t).toContain('pi_stuck')
    }
  })

  test('once the row is healed it drops out of the digest', async () => {
    const stuck = row({ id: STUCK_ID, stripe_payment_id: 'pi_stuck', dispatch: { paid_but_pending_at: 'x' } })
    state.flagged = [stuck]
    await sweep()
    expect(digestIndex()).toBeGreaterThanOrEqual(0)

    // The webhook event is re-sent from Stripe and flips the row.
    stuck.status = 'paid'
    state.emails = []
    const body = await sweep()
    expect(body.paidButPending).toEqual([])
    expect(digestIndex()).toBe(-1)
  })

  test('a row older than 7 days in the window is still checked with Stripe, and caught', async () => {
    state.rows = [row({ created_at: new Date(Date.now() - 10 * DAY).toISOString() })]
    state.piStatuses = { pi_1: 'succeeded' }

    const body = await sweep()
    expect(body.paidButPending).toEqual(['MAPL-AAAAAAAA'])
    expect(body.skipped).not.toContain('MAPL-AAAAAAAA:too_old')
  })

  test('an old abandoned cart is still never nudged', async () => {
    state.rows = [row({ created_at: new Date(Date.now() - 10 * DAY).toISOString() })]
    state.piStatuses = { pi_1: 'requires_payment_method' }

    const body = await sweep()
    expect(body.emailed).toBe(0)
    expect(body.skipped).toContain('MAPL-AAAAAAAA:too_old')
    expect(state.updates).toHaveLength(0)
    expect(state.emails).toHaveLength(0)
  })

  test('a row caught in the window AND already flagged is listed once', async () => {
    const r = row({ dispatch: { paid_but_pending_at: 'x' } })
    state.rows = [r]
    state.flagged = [r]
    state.piStatuses = { pi_1: 'succeeded' }

    const body = await sweep()
    expect(body.paidButPending).toEqual(['MAPL-AAAAAAAA'])
    expect(state.emails.filter((e) => e.subject.includes('stuck in pending'))).toHaveLength(1)
    expect(state.emails[digestIndex()].subject).toContain('1 paid booking stuck')
  })
})

// Anyone can start a checkout with any address and any first name, so the
// nudge was aimed by whoever typed them: every cart a new email, greeting and all.
describe('the nudge cannot be aimed at a stranger', () => {
  const id = (n: number) => `${String(n).repeat(8)}-1111-2222-3333-444444444444`

  test('one inbox gets one nudge a week, counting Gmail dot and +tag variants as one', async () => {
    state.rows = [
      row({ id: id(1), email: 'jane.doe@gmail.com', stripe_payment_id: 'pi_a' }),
      row({ id: id(2), email: 'janedoe+x@gmail.com', stripe_payment_id: 'pi_b' }),
      row({ id: id(3), email: 'j.a.n.e.doe@googlemail.com', stripe_payment_id: 'pi_c' }),
      row({ id: id(4), email: 'other@example.com', stripe_payment_id: 'pi_d' }),
    ]
    state.piStatuses = { pi_a: 'requires_payment_method', pi_b: 'requires_payment_method', pi_c: 'requires_payment_method', pi_d: 'requires_payment_method' }
    const body = await sweep()
    expect(state.emails.map((e) => e.to)).toEqual(['jane.doe@gmail.com', 'other@example.com'])
    expect(body.skipped).toEqual(['MAPL-22222222:inbox_nudged_this_week', 'MAPL-33333333:inbox_nudged_this_week'])
    // Skipped rows are not claimed, so they are not counted as recovered.
    expect(touched(id(2))).toHaveLength(0)
    expect(touched(id(3))).toHaveLength(0)
  })

  test('an inbox nudged earlier this week is not nudged again; one nudged eight days ago is', async () => {
    const DAY = 24 * HOUR
    state.rows = [
      row({ id: id(5), email: 'ann@example.com', recovery_email_sent_at: new Date(Date.now() - 2 * DAY).toISOString() }),
      row({ id: id(6), email: 'bob@example.com', recovery_email_sent_at: new Date(Date.now() - 8 * DAY).toISOString() }),
      row({ id: id(1), email: 'Ann@Example.com', stripe_payment_id: 'pi_a' }),
      row({ id: id(2), email: 'bob@example.com', stripe_payment_id: 'pi_b' }),
    ]
    state.piStatuses = { pi_a: 'requires_payment_method', pi_b: 'requires_payment_method' }
    const body = await sweep()
    expect(state.emails.map((e) => e.to)).toEqual(['bob@example.com'])
    expect(body.skipped).toContain('MAPL-11111111:inbox_nudged_this_week')
  })

  test('a paid row from a nudged inbox is still caught as paid-but-pending', async () => {
    state.rows = [
      row({ id: id(5), email: 'ann@example.com', recovery_email_sent_at: new Date(Date.now() - HOUR).toISOString() }),
      row({ id: id(1), email: 'ann@example.com', stripe_payment_id: 'pi_a' }),
    ]
    state.piStatuses = { pi_a: 'succeeded' }
    const body = await sweep()
    expect(body.paidButPending).toEqual(['MAPL-11111111'])
  })

  test('the greeting uses the first name only when it is a name', async () => {
    const greeting = async (first_name: unknown) => {
      state.emails = []
      state.reacts = []
      state.updates = []
      state.rows = [row({ first_name })]
      state.piStatuses = { pi_1: 'requires_payment_method' }
      await sweep()
      return render(state.reacts[0] as ReactElement, { plainText: true })
    }
    expect(await greeting('Zoë')).toMatch(/Still thinking it over, Zoë\?/i)
    for (const bad of ['bit.ly/win', '2425550100', 'help@example.com', 'www.example.org', 'Win! Visit example.org']) {
      const text = await greeting(bad)
      expect(text).not.toMatch(/bit\.ly|2425550100|help@example|example\.org/)
      expect(text).toMatch(/Still thinking it over, there\?/i)
    }
    // Only the first word is ever used, and only when it is a name.
    expect(await greeting('Call 2425550100')).not.toMatch(/2425550100/)
  })
})

/**
 * Nov 13 2026. A guest who reloads checkout and changes the order gets a NEW
 * booking row; nothing supersedes the first (the page that knew it is gone),
 * so it stays pending with a live intent of its own. The sweep only ever
 * asked Stripe about that intent, and wrote "Still thinking it over?" to a
 * guest who had paid an hour earlier under the second row.
 */
describe('a guest who has since paid is not nudged', () => {
  const PAID = 'cccccccc-1111-2222-3333-444444444444'
  const paid = (over: Record<string, unknown> = {}) =>
    row({ id: PAID, status: 'paid', stripe_payment_id: 'pi_paid', paid_at: new Date(Date.now() - 10 * 60 * 1000).toISOString(), ...over })

  test('paid for a tour after this tour cart was started: no email, and no claim', async () => {
    state.rows = [row(), paid()]
    state.piStatuses = { pi_1: 'requires_payment_method' }
    const body = await sweep()
    expect(body.emailed).toBe(0)
    expect(body.skipped).toContain('MAPL-AAAAAAAA:booked_since')
    expect(state.emails).toHaveLength(0)
    expect(state.updates).toHaveLength(0)
  })

  test('the same inbox written differently still counts', async () => {
    state.rows = [row({ email: 'Guest@Example.com ' }), paid({ email: 'guest@example.com' })]
    state.piStatuses = { pi_1: 'requires_payment_method' }
    expect((await sweep()).skipped).toContain('MAPL-AAAAAAAA:booked_since')
  })

  test('the very order that was paid, in a row made just after the payment: never "still saved"', async () => {
    // A quiet save that landed a moment after the payment, or a second tab's: dated after it, so not "booked since".
    const order = { cart_hash: 'the-same-order' }
    state.rows = [row(order), paid({ ...order, paid_at: new Date(Date.now() - 5 * HOUR).toISOString() })]
    state.piStatuses = { pi_1: 'requires_payment_method' }
    const body = await sweep()
    expect(body.emailed).toBe(0)
    expect(body.skipped).toContain('MAPL-AAAAAAAA:already_booked')
    expect(state.updates).toHaveLength(0)
    // Another order of theirs is still theirs to finish; so is a row with no hash on it.
    for (const over of [{ cart_hash: 'another-order' }, {}]) {
      state.rows = [row(over), paid({ ...order, paid_at: new Date(Date.now() - 5 * HOUR).toISOString() })]
      expect((await sweep()).emailed, JSON.stringify(over)).toBe(1)
    }
  })

  test('paid BEFORE the cart was started (an earlier trip): the cart is still theirs to finish', async () => {
    state.rows = [row(), paid({ paid_at: new Date(Date.now() - 5 * HOUR).toISOString() })]
    state.piStatuses = { pi_1: 'requires_payment_method' }
    const body = await sweep()
    expect(body.emailed).toBe(1)
  })

  test('paid for a RIDE since, and the cart is a tour: still nudged about the tour', async () => {
    state.rows = [row(), paid({ booking_type: 'transfer' })]
    state.piStatuses = { pi_1: 'requires_payment_method' }
    expect((await sweep()).emailed).toBe(1)
  })

  test('somebody else paying changes nothing', async () => {
    state.rows = [row(), paid({ email: 'other@example.com' })]
    state.piStatuses = { pi_1: 'requires_payment_method' }
    expect((await sweep()).emailed).toBe(1)
  })

  test('the claim only wins on a row that is still pending', async () => {
    state.rows = [row()]
    state.piStatuses = { pi_1: 'requires_payment_method' }
    await sweep()
    const claim = touched('aaaaaaaa-1111-2222-3333-444444444444')[0]
    expect(claim.filters).toContainEqual(['eq', 'status', 'pending'])
    expect(claim.filters).toContainEqual(['is', 'recovery_email_sent_at', null])
  })
})

describe('what the recovery email says', () => {
  const send = async (over: Record<string, unknown>) => {
    state.rows = [row(over)]
    state.piStatuses = { pi_1: 'requires_payment_method' }
    await sweep()
    return {
      text: (await render(state.reacts[0] as ReactElement, { plainText: true })).replace(/\s+/g, ' '),
      html: await render(state.reacts[0] as ReactElement),
    }
  }

  test('a tour line is the amount checkout recorded, not a rounded per-head price multiplied back', async () => {
    // The Nassau Tour with Flamingos & Fish Fry for seven: $299 for the group (250 x 1.15 = 287.50; + 0.30 = 287.80;
    // / 0.963 = 298.86, rounded up). Its per-head 42.71 multiplied back is 298.97.
    const { text } = await send({ total_paid: 299, booking_items: [{ item_type: 'experience', title: 'Nassau Tour with Flamingos & Fish Fry', destination: 'Nassau', date: '2027-02-18', travelers: 7, price_per_person: 42.71, line_total: 299 }] })
    expect(text).toContain('$299.00')
    expect(text).not.toContain('$298.97')
  })

  test('a ride home says which way it goes, and the reasons are about a ride', async () => {
    const { text } = await send({ booking_type: 'transfer', total_paid: 27, booking_items: [{ item_type: 'transfer', hotel: 'Grand Hyatt Baha Mar', airport: 'NAS', zone: 'NAS:cable-beach', trip_type: 'one_way', passengers: 2, price_per_person: 27, line_total: 27, arrival_at: null, departure_at: '2027-02-20T09:00:00+00:00' }] })
    expect(text).toContain('Grand Hyatt Baha Mar to NAS')
    expect(text).toContain('Cable Beach & Baha Mar, to Nassau airport · One-way · 2 passengers')
    expect(text).not.toContain('Airport transfer to Grand Hyatt Baha Mar')
    expect(text).toContain('Why book with MAPL Tours Bahamas')
    expect(text).toContain('A private car or van for your party alone, at one fixed fare.')
    expect(text).toContain("Before pickup you get your driver's name, vehicle, plate and WhatsApp number.")
    expect(text).not.toMatch(/shows you around|full itinerary|per vehicle|air.?condition/i)
  })

  test('a tour cart keeps the tour reasons', async () => {
    const { text } = await send({})
    // True of every tour in the cart (Dec 20 2026): a driver for the group, and the cruise port only while each tour
    // in it starts there.
    expect(text).toContain('Your own licensed local driver, for your group alone.')
    expect(text).toMatch(/Pickup at your hotel, your villa or the cruise port, and the ride back, are in the price\.|Pickup at your hotel or villa, and the ride back, are in the price\./)
    // Nobody separate guides, nothing is shared, and nothing about a flight.
    expect(text).not.toMatch(/\bguides?\b|shared|your flight|fixed fare/i)
  })

  test('it promises nothing that is not so: no "spot is held", and the button opens the checkout over https', async () => {
    const tour = await send({})
    expect(tour.text).not.toMatch(/spot is still held|locked in/i)
    expect(tour.html).toContain('https://mapltoursbahamas.com/checkout')
    expect(tour.html).not.toMatch(/href="http:\/\/mapltours/)
    state.emails = []; state.reacts = []; state.updates = []
    const ride = await send({ booking_type: 'transfer', booking_items: [{ item_type: 'transfer', hotel: 'Grand Hyatt Baha Mar', airport: 'NAS', zone: 'NAS:cable-beach', trip_type: 'round_trip', passengers: 2, price_per_person: 53, arrival_at: '2027-02-13T16:06:00+00:00', departure_at: '2027-02-20T09:00:00+00:00' }] })
    expect(ride.html).toContain('https://mapltoursbahamas.com/transfers/checkout')
  })

  test('no em dash anywhere in it', async () => {
    const { text } = await send({})
    expect(text).not.toMatch(/—/)
  })
})

/* ── The follow-ups ──────────────────────────────────────────────────────
 * Step 2 three days after the first reminder, without a code; step 3 seven
 * days after it, with the welcome code (WELCOME_CODE, BAHAMAS5 here; and not at all without a usable code). Each
 * moves recovery_email_count by one and leaves the first reminder's time in
 * place. A guest who has paid for anything since starting the cart gets no
 * further step; an inbox that stopped gets nothing; never a fourth.
 */
describe('the follow-ups: day 3 without the code, day 7 with it', () => {
  const DAY = 24 * HOUR
  const STOP_KEY = 'test-cart-stop-key-0123456789'
  const ID = 'bbbbbbbb-1111-2222-3333-444444444444'
  const future = new Date(Date.now() + 60 * DAY).toISOString().slice(0, 10)
  const WELCOME = {
    id: 'c-welcome', code: WELCOME_CODE, kind: 'percent', value: 5, applies_to: 'both', email: null,
    max_uses: null, uses: 1, uses_per_email: 1, min_total: null, starts_at: null, expires_at: null, status: 'active',
  }
  // The Nassau Tour with Flamingos & Fish Fry for two: $299 for the group, of which our partner is owed $250.
  const tourItem = { item_type: 'experience', experience_id: 202, title: 'Nassau Tour with Flamingos & Fish Fry', destination: 'Nassau', date: future, travelers: 2, line_total: 299, price_per_person: 149.5 }
  const ago = (h: number) => new Date(Date.now() - h * HOUR).toISOString()
  /** A cart whose first reminder went `h` hours ago, at `count` reminders so far. */
  const dueRow = (h: number, count: number, over: Record<string, unknown> = {}) => row({
    id: ID,
    email: 'vanessa@example.com',
    first_name: 'Vanessa Grant',
    total_paid: 299,
    booking_fee: 49,
    reward_discount: 0,
    created_at: ago(h + 1),
    recovery_email_sent_at: ago(h),
    recovery_email_count: count,
    stripe_payment_id: 'pi_due',
    booking_items: [tourItem],
    ...over,
  })
  const day3 = (over: Record<string, unknown> = {}) => dueRow(73, 1, over)
  const day7 = (over: Record<string, unknown> = {}) => dueRow(169, 2, over)
  const followSends = () => state.sends.filter((e) => (e.tags as Array<{ value: string }>)?.some((t) => t.value === 'abandoned_cart_follow_up'))
  const stepOf = (e: Record<string, unknown>) => (e.tags as Array<{ name: string; value: string }>).find((t) => t.name === 'step')?.value
  const html = async (i = 0) => render(followSends()[i].react as ReactElement)
  const text = async (i = 0) => render(followSends()[i].react as ReactElement, { plainText: true })
  const bookHref = (page: string) => page.match(/href="(https:\/\/mapltoursbahamas\.com\/book\?[^"]+)"/)?.[1]?.replace(/&amp;/g, '&')

  beforeEach(() => {
    process.env.CART_REMINDER_SECRET = STOP_KEY
    state.coupon = { ...WELCOME }
    state.piStatuses = { pi_due: 'requires_payment_method' }
  })

  test('day 3: sent once, no code anywhere, 1 → 2 atomically, the first reminder\'s time left alone', async () => {
    state.rows = [day3()]
    const body = await sweep() as unknown as { followUpEmailed: number }
    expect(body.followUpEmailed).toBe(1)
    const [e] = followSends()
    expect(stepOf(e)).toBe('2')
    expect(e.to).toBe('vanessa@example.com')
    expect(e.subject).toBe('Nassau Tour with Flamingos & Fish Fry is still saved')
    expect(e.dedupe).toBe(`cart-reminder-2/${ID}`)
    const page = await html()
    expect(page).not.toMatch(new RegExp(`${WELCOME_CODE}|code box|with the code`, 'i'))
    // One item, no code: the amount is said once, as the total.
    expect(page.match(/\$299\.00/g)).toHaveLength(1)
    expect((await text()).toLowerCase()).toContain('ready when you are, vanessa.')
    const [claim] = touched(ID)
    expect(claim.patch).toEqual({ recovery_email_count: 2 })
    expect(claim.filters).toContainEqual(['eq', 'recovery_email_count', 1])
    expect(claim.filters).toContainEqual(['eq', 'status', 'pending'])
  })

  test('day 7: sent once with the code, 2 → 3, the percentage (never the dollars) and the new total checkout would charge', async () => {
    state.rows = [day7()]
    await sweep()
    const [e] = followSends()
    expect(stepOf(e)).toBe('3')
    expect(e.subject).toBe('5% off Nassau Tour with Flamingos & Fish Fry')
    expect(e.dedupe).toBe(`cart-reminder-3/${ID}`)
    const page = await html()
    expect(page).toContain(WELCOME_CODE)
    expect(page).toContain('5% off')
    // The owner's rule: "Do not show the discount amount, show the percentage".
    // 5% of $299 is $14.95; the total with the code is $284.05.
    expect(page).not.toContain('14.95')
    expect(await text()).not.toContain('14.95')
    expect(page).toContain('$284.05')
    // The price before the code stays on the page beside the total with it.
    expect(page).toContain('$299.00')
    expect((await text()).toLowerCase()).toContain("here's 5% off your tour, vanessa.")
    expect(await text()).toContain('This is our last note about this trip.')
    const [claim] = touched(ID)
    expect(claim.patch).toEqual({ recovery_email_count: 3 })
    expect(claim.filters).toContainEqual(['eq', 'recovery_email_count', 2])
  })

  test('each step only in its own window, and never a fourth', async () => {
    state.rows = [
      dueRow(71, 1, { id: 'cccccccc-1111-2222-3333-444444444441' }), // too soon for day 3
      dueRow(121, 1, { id: 'cccccccc-1111-2222-3333-444444444442' }), // day 3 missed
      dueRow(100, 2, { id: 'cccccccc-1111-2222-3333-444444444443' }), // too soon for day 7
      dueRow(217, 2, { id: 'cccccccc-1111-2222-3333-444444444444' }), // day 7 missed
      dueRow(169, 1, { id: 'cccccccc-1111-2222-3333-444444444445' }), // day 3 never went: no day 7
      dueRow(200, 3, { id: 'cccccccc-1111-2222-3333-444444444446' }), // all three sent
    ]
    await sweep()
    expect(followSends()).toHaveLength(0)
    expect(state.updates).toHaveLength(0)
  })

  test('day 7 without a usable code does not go: used before, a code or gift card on the cart, the code paused, no margin', async () => {
    for (const setup of [
      () => { state.redemptions = { 'vanessa@example.com': 1 } },
      () => { state.rows = [day7({ coupon_code: 'MAPL-ABCD-EFGH' })] },
      () => { state.rows = [day7({ gift_card_amount: 50 })] },
      () => { state.coupon = { ...WELCOME, status: 'paused' } },
      () => { state.rows = [day7({ booking_fee: 0 })] },
    ]) {
      state.rows = [day7()]
      state.sends = []; state.updates = []; state.redemptions = {}; state.coupon = { ...WELCOME }
      setup()
      const body = await sweep()
      expect(followSends()).toHaveLength(0)
      expect(body.skipped).toContain('MAPL-BBBBBBBB:follow_up_3_no_code')
      expect(state.updates).toHaveLength(0)
    }
  })

  test('"5% off" only where the code takes the whole 5%: a cart whose margin caps it gets no day-7 email', async () => {
    // 5% of $299 is $14.95; with $4 of margin checkout would take only $4,
    // so "5% off" would promise more than the guest gets.
    state.rows = [day7({ booking_fee: 4 })]
    const body = await sweep()
    expect(followSends()).toHaveLength(0)
    expect(body.skipped).toContain('MAPL-BBBBBBBB:follow_up_3_code_capped')
    expect(state.updates).toHaveLength(0)
    // At exactly the 5% the margin allows, it goes.
    state.rows = [day7({ booking_fee: 14.95 })]
    await sweep()
    expect(followSends()[0].subject).toBe('5% off Nassau Tour with Flamingos & Fish Fry')
    expect(await html()).toContain('$284.05')
  })

  test('nor does it go out for an order already paid, whenever it was paid', async () => {
    const bought = { id: 'dddddddd-1111-2222-3333-444444444444', email: 'vanessa@example.com', status: 'paid', cart_hash: 'the-same-order', stripe_payment_id: 'pi_paid', paid_at: ago(8 * 24), created_at: ago(8 * 24) }
    for (const due of [day3, day7]) {
      state.rows = [due({ cart_hash: 'the-same-order' }), { ...row(), ...bought }]
      state.sends = []; state.updates = []
      const body = await sweep()
      expect(followSends()).toHaveLength(0)
      expect(body.skipped.some((x) => /^MAPL-BBBBBBBB:follow_up_[23]_already_booked$/.test(x)), String(body.skipped)).toBe(true)
    }
  })

  test('the flow stops when they book anything: this trip, another tour, or a ride', async () => {
    for (const kind of ['tour', 'transfer']) {
      for (const due of [day3, day7]) {
        state.rows = [due(), { ...row(), id: 'dddddddd-1111-2222-3333-444444444444', email: 'Vanessa@Example.com', booking_type: kind, status: 'paid', paid_at: ago(10), stripe_payment_id: 'pi_paid' }]
        state.sends = []; state.updates = []
        const body = await sweep()
        expect(followSends()).toHaveLength(0)
        expect(body.skipped.some((x) => /^MAPL-BBBBBBBB:follow_up_[23]_booked_since$/.test(x))).toBe(true)
        expect(touched(ID)).toHaveLength(0)
      }
    }
    // The cart itself paid: it is no longer pending, so it is never selected.
    state.rows = [day7({ status: 'paid', paid_at: ago(5) })]
    state.sends = []; state.updates = []
    await sweep()
    expect(followSends()).toHaveLength(0)
  })

  test('a booking made BEFORE this cart was started does not stop it', async () => {
    state.rows = [day3(), { ...row(), id: 'dddddddd-1111-2222-3333-444444444444', email: 'vanessa@example.com', status: 'paid', paid_at: ago(30 * 24), created_at: ago(31 * 24) }]
    await sweep()
    expect(followSends()).toHaveLength(1)
  })

  test('not when they started a newer cart, and not when the trip can no longer be booked', async () => {
    state.rows = [day3(), row({ id: 'eeeeeeee-1111-2222-3333-444444444444', email: 'vanessa@example.com', created_at: ago(2), stripe_payment_id: 'pi_new' })]
    state.piStatuses.pi_new = 'requires_payment_method'
    let body = await sweep()
    expect(body.skipped).toContain('MAPL-BBBBBBBB:follow_up_2_newer_cart')
    expect(followSends()).toHaveLength(0)

    const soon = new Date(Date.now() + 6 * HOUR).toISOString().slice(0, 10)
    state.rows = [day7({ booking_items: [{ ...tourItem, date: soon }] })]
    state.sends = []; state.updates = []
    body = await sweep()
    expect(body.skipped).toContain('MAPL-BBBBBBBB:follow_up_3_not_bookable')
    expect(state.sends).toHaveLength(0)
    expect(state.updates).toHaveLength(0)
  })

  test('an inbox that stopped gets nothing; an unreadable stop list sends nothing at all', async () => {
    state.rows = [day3({ email: 'Vanessa+trip@Example.com' }), row({ email: 'van.essa@gmail.com' })]
    state.piStatuses.pi_1 = 'requires_payment_method'
    state.stops = ['vanessa@example.com', 'vanessa@gmail.com']
    let body = await sweep()
    expect(state.sends).toHaveLength(0)
    expect(body.skipped).toEqual(expect.arrayContaining(['MAPL-BBBBBBBB:follow_up_2_stopped', 'MAPL-AAAAAAAA:stopped']))
    state.stops = []
    state.stopsError = true
    body = await sweep()
    expect(state.sends).toHaveLength(0)
    expect(body.skipped).toEqual(expect.arrayContaining(['MAPL-BBBBBBBB:follow_up_2_stops_unreadable', 'MAPL-AAAAAAAA:stops_unreadable']))
    expect(state.updates).toHaveLength(0)
  })

  test('a cart Stripe shows as paid is flagged for ops, never emailed', async () => {
    state.rows = [day7()]
    state.piStatuses = { pi_due: 'succeeded' }
    const body = await sweep()
    expect(body.paidButPending).toContain('MAPL-BBBBBBBB')
    expect(followSends()).toHaveLength(0)
    expect(state.rpcs.some((r) => r.fn === 'merge_dispatch')).toBe(true)
  })

  test('a refused send puts the count back, so a later run retries', async () => {
    state.rows = [day7()]
    state.sendOk = false
    const body = await sweep()
    expect(body.skipped).toContain('MAPL-BBBBBBBB:follow_up_3_send_failed')
    const [claim, release] = touched(ID)
    expect(claim.patch).toEqual({ recovery_email_count: 3 })
    expect(release.patch).toEqual({ recovery_email_count: 2 })
    expect(release.filters).toContainEqual(['eq', 'recovery_email_count', 3])
  })

  test('the button rebuilds the trip on any device, tagged by step, with nothing personal in it', async () => {
    state.rows = [day3()]
    await sweep()
    const link = new URL(bookHref(await html())!)
    expect([link.searchParams.get('tour'), link.searchParams.get('guests'), link.searchParams.get('date')]).toEqual(['nassau-tour-with-flamingos-and-fish-fry', '2', future])
    expect([link.searchParams.get('utm_source'), link.searchParams.get('utm_campaign'), link.searchParams.get('utm_content')]).toEqual(['email', 'cart_reminder', 'reminder_2'])
    expect(link.toString()).not.toMatch(/vanessa|grant|example\.com/i)
  })

  test('a ride: the link carries the hotel, legs and flights; a ride home reads as one', async () => {
    const land = new Date(Date.now() + 30 * DAY).toISOString().slice(0, 10) + 'T14:30'
    const out = new Date(Date.now() + 37 * DAY).toISOString().slice(0, 10) + 'T09:00'
    // As the ride checkout stores it: the hotel, its airport and its zone.
    const ride = {
      item_type: 'transfer', hotel: 'The Coral at Atlantis', destination: 'The Coral at Atlantis', airport: 'NAS', zone: 'NAS:paradise-island',
      trip_type: 'round_trip', passengers: 1, arrival_at: `${land}:00+00:00`, arrival_flight: 'AA 1234',
      departure_at: `${out}:00+00:00`, departure_flight: 'AA 4321', line_total: 130, price_per_person: 130,
    }
    // Saved at $130, above today's fare (fares move with our partner's rates): the email quotes today's
    // fare, and the code comes off today's fare (what the link's checkout charges). Today's round trip:
    // twice the zone's $50 = $100; x 1.15 = 115; + 0.30 = 115.30; / 0.963 = 119.73, rounded up to $120.
    const fare = getTransferPrice('atlantis-the-coral', 'round_trip', 1)!
    expect(fare).toBe(120)
    expect(fare).toBeLessThan(130)
    state.rows = [day7({ booking_type: 'transfer', total_paid: 130, booking_fee: 30, booking_items: [ride] })]
    await sweep()
    expect(followSends()[0].subject).toBe('5% off your airport ride')
    const page = await html()
    expect((await text()).toLowerCase()).toContain("here's 5% off your ride, vanessa.")
    expect(await text()).not.toContain((fare * 0.05).toFixed(2))
    expect(await text()).toContain(`$${(fare * 0.95).toFixed(2)}`)
    expect(await text()).toContain(`$${fare.toFixed(2)}`)
    expect(await text()).not.toContain('$130.00')
    expect(await text()).not.toContain('$123.50')
    // The name once: the headline carries it, so the first line does not repeat it.
    expect((await text()).toLowerCase().match(/vanessa/g)).toHaveLength(1)
    expect(await text()).toContain('Your private airport ride is saved.')
    const p = new URL(bookHref(page)!).searchParams
    expect([p.get('ride'), p.get('trip'), p.get('pax'), p.get('land'), p.get('in'), p.get('pickup'), p.get('out')])
      .toEqual(['atlantis-the-coral', 'round_trip', '1', land, 'AA 1234', out, 'AA 4321'])

    state.rows = [day3({ booking_type: 'transfer', total_paid: 66, booking_fee: 16, booking_items: [{ ...ride, trip_type: 'one_way', arrival_at: null, arrival_flight: null, line_total: 66 }] })]
    state.sends = []; state.updates = []
    await sweep()
    const home = await text()
    expect(followSends()[0].subject).toBe('Your airport ride is still saved')
    expect(home.toLowerCase()).toContain('your ride to the airport is still saved.')
    expect(home).toContain('Pickup timed to your flight.')
    expect(home).not.toContain('spot your name')
  })

  test('a ride saved before a fare change is quoted at today\'s fare; a cart with a code keeps the total it was saved with', async () => {
    const out = new Date(Date.now() + 20 * DAY).toISOString().slice(0, 10) + 'T09:00'
    const home = {
      item_type: 'transfer', hotel: 'The Coral at Atlantis', destination: 'The Coral at Atlantis', airport: 'NAS', zone: 'NAS:paradise-island',
      trip_type: 'one_way', passengers: 2, arrival_at: null, arrival_flight: null,
      departure_at: `${out}:00+00:00`, departure_flight: 'AA 4321', line_total: 66, price_per_person: 66,
    }
    // Today's one-way for two: the zone's $50; x 1.15 = 57.50; + 0.30 = 57.80; / 0.963 = 60.02,
    // rounded up to $61. The cart was saved at $66.
    const fare = getTransferPrice('atlantis-the-coral', 'one_way', 2)!
    expect(fare).toBe(61)
    state.rows = [day3({ booking_type: 'transfer', total_paid: 66, booking_fee: 16, booking_items: [home] })]
    await sweep()
    expect(followSends()).toHaveLength(1)
    expect(await text()).toContain('$61.00')
    expect(await text()).not.toContain('$66.00')

    // With a code on the cart the saved total is net of it, so it is quoted as saved.
    state.rows = [day3({ booking_type: 'transfer', total_paid: 62.7, booking_fee: 16, coupon_code: WELCOME_CODE, coupon_discount: 3.3, booking_items: [{ ...home, line_total: 62.7 }] })]
    state.sends = []; state.updates = []
    await sweep()
    expect(followSends()).toHaveLength(1)
    expect(await text()).toContain('$62.70')
    expect(await text()).not.toContain('$61.00')
  })

  test('several tours: the button opens checkout on the device they used, and says so', async () => {
    state.rows = [day7({ booking_items: [tourItem, { ...tourItem, experience_id: 203, title: 'Private Driver for Half a Day' }] })]
    await sweep()
    const page = await html()
    expect(page).toContain('href="https://mapltoursbahamas.com/checkout"')
    expect(await text()).toContain('On the phone or computer you started on')
    expect(followSends()[0].subject).toBe('5% off your Bahamas trip')
  })

  test('both are honest and on brand: no em dash, no urgency, nothing charged until they pay, a stop link', async () => {
    for (const due of [day3, day7]) {
      state.rows = [due()]
      state.sends = []; state.updates = []
      await sweep()
      const [page, plain] = [await html(), await text()]
      for (const t of [page, plain]) {
        expect(t).not.toContain('—')
        expect(t).not.toMatch(/hurry|only \d+ left|expires|last chance|held for you|spots? (?:is|are) held/i)
      }
      expect(plain).toContain('Nothing is charged until you pay.')
      expect(plain).toContain('Nassau Tour with Flamingos & Fish Fry is saved with your date and party.')
      expect(plain).toMatch(/Stop these reminders/)
      expect(plain).toContain('MAPL Tours Bahamas')
      const headers = followSends()[0].headers as Record<string, string>
      expect(headers['List-Unsubscribe']).toMatch(new RegExp(`^<https://mapltoursbahamas\\.com/api/cart-reminders/stop\\?b=${ID}&t=[\\w-]+>$`))
      expect(headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    }
  })

  test('one email per inbox per run, even with two carts due', async () => {
    state.rows = [day3(), day7({ id: 'ffffffff-1111-2222-3333-444444444444', created_at: ago(171), booking_type: 'transfer', booking_items: [{ item_type: 'transfer', hotel: 'The Coral at Atlantis', airport: 'NAS', zone: 'NAS:paradise-island', trip_type: 'one_way', passengers: 1, departure_at: `${future}T09:00:00+00:00`, departure_flight: 'AA 1', line_total: 61 }], total_paid: 61, booking_fee: 11 })]
    await sweep()
    expect(followSends()).toHaveLength(1)
  })

  test('the first reminder now carries the stop link and List-Unsubscribe too', async () => {
    state.rows = [row()]
    state.piStatuses = { pi_1: 'requires_payment_method' }
    await sweep()
    const [e] = state.sends
    expect((e.headers as Record<string, string>)['List-Unsubscribe']).toContain('/api/cart-reminders/stop?b=aaaaaaaa-1111-2222-3333-444444444444&t=')
    expect(await render(e.react as ReactElement, { plainText: true })).toMatch(/Stop these reminders/)
  })
})

/**
 * Whom a run must NOT write to is read from the bookings: inboxes reminded this week, orders and inboxes that have paid,
 * carts started since. Supabase answers with 1,000 rows at most, whatever is asked for, and in no order of its own: past
 * 1,000 payments in the window the guest who had just paid could be the row left out, and was told their trip was "still
 * saved" (Dec 21 2026, found in a rehearsal with 1,075 paid bookings). Newest first, what is left out is the oldest.
 */
describe('the lists of who is not to be reminded', () => {
  const src = readFileSync(join(process.cwd(), 'app/api/abandoned-cart/route.ts'), 'utf8').replace(/^\s*\/\/.*$/gm, '')

  test.each(['recovery_email_sent_at', 'paid_at', 'created_at'])('read newest first by %s, for no more than Supabase gives', (column) => {
    const read = src.slice(src.indexOf(`.gte('${column}', since)`))
    expect(read.replace(/\s+/g, '').startsWith(`.gte('${column}',since).order('${column}',{ascending:false}).limit(1000)`)).toBe(true)
  })

  test('nothing here asks for more than that', () => {
    const limits = Array.from(src.matchAll(/\.limit\((\d+)\)/g), (m) => Number(m[1]))
    expect(limits.length).toBeGreaterThan(2)
    expect(Math.max(...limits)).toBeLessThanOrEqual(1000)
  })
})
