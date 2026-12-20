import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { driverCost, getDestination, getTransferPrice } from '@/lib/airport-transfers'
import { hashTransferCart } from '@/lib/transfer-cart-hash'
import transferPoints from '@/lib/transfer-points.json'
import { PLACE_STALE_MESSAGE } from '@/lib/unlisted-place'
import { placeVerdict, signPlaceClaim, type PlaceClaim } from '@/lib/unlisted-place-server'
import { bookingProof } from '@/lib/confirm-proof-server'
import { PROOF_COOKIE } from '@/lib/confirm-proof'
import { PAYMENT_STATE_UNKNOWN } from '@/lib/already-paid'
import { SITE_HOST } from '@/lib/region'
// vi.mock calls are hoisted above this import by vitest, so the handler loads over the fakes.
import { POST } from '@/app/api/transfers/checkout/route'

/**
 * Drives the real transfers checkout handler over a small STATEFUL fake of
 * PostgREST and Stripe, sibling of checkout-paths.spec.ts for the tour
 * route. Covers the branches that only matter across two requests: supersede
 * of a pending / declined / already-canceled row, the declined-twin sweep a
 * fresh tab relies on, and the verified attach losing its row while the
 * intent was being minted. Transfers carry no waiver and no video reward, so
 * those paths are the tour spec's alone.
 */

type Row = Record<string, unknown>

const db = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  seq: 0,
  intents: new Map<string, { id: string; client_secret: string; status: string; amount: number; metadata: Record<string, string>; description?: string; receipt_email?: string }>(),
  idem: new Map<string, string>(),
  /** Every intent the route asked Stripe to cancel (and Stripe accepted). */
  canceled: [] as string[],
  /** Booking ids releaseGiftClaim was called for. */
  released: [] as string[],
  giftBalanceCents: 0,
  /** Booking ids the ops calendar sync was asked to add. */
  calendar: [] as string[],
  /** How the calendar answers: fine, a failure, a throw, or never. */
  calendarMode: 'ok' as 'ok' | 'fail' | 'throw' | 'hang',
  /** Runs right after Stripe mints an intent: the window the verified attach guards. */
  onCreate: null as ((pi: { metadata: Record<string, string> }) => void) | null,
  /** Makes a matching UPDATE fail with a database error. */
  failUpdate: null as ((table: string, patch: Record<string, unknown>) => boolean) | null,
  /** Makes a matching read fail with a database error. */
  failSelect: null as ((table: string) => boolean) | null,
  /** The item rows each booking was last given (replace_booking_items replaces them wholesale). */
  items: new Map<string, Record<string, unknown>[]>(),
}))

vi.mock('stripe', () => {
  class StripeError extends Error {
    code?: string
  }
  const missing = (id: string) => {
    const e = new StripeError(`No such payment_intent: '${id}'`)
    e.code = 'resource_missing'
    return e
  }
  const PAYABLE = ['requires_payment_method', 'requires_confirmation', 'requires_action']
  class Stripe {
    static errors = { StripeError }
    paymentIntents = {
      create: async (params: Record<string, unknown>, opts?: { idempotencyKey?: string }) => {
        const key = opts?.idempotencyKey
        if (key && db.idem.has(key)) return db.intents.get(db.idem.get(key)!)!
        const id = `pi_${++db.seq}`
        const pi = {
          id,
          client_secret: `${id}_secret`,
          status: 'requires_payment_method',
          amount: Number(params.amount),
          metadata: { ...(params.metadata as Record<string, string>) },
          description: params.description as string | undefined,
          receipt_email: params.receipt_email as string | undefined,
        }
        db.intents.set(id, pi)
        if (key) db.idem.set(key, id)
        db.onCreate?.(pi)
        return pi
      },
      retrieve: async (id: string) => {
        const pi = db.intents.get(id)
        if (!pi) throw missing(id)
        return pi
      },
      update: async (id: string, p: { amount?: number }) => {
        const pi = db.intents.get(id)
        if (!pi) throw missing(id)
        if (!PAYABLE.includes(pi.status)) throw new StripeError(`cannot update a PaymentIntent in status ${pi.status}`)
        if (p.amount != null) pi.amount = p.amount
        return pi
      },
      cancel: async (id: string) => {
        const pi = db.intents.get(id)
        if (!pi) throw missing(id)
        if (['succeeded', 'processing', 'canceled'].includes(pi.status)) {
          throw new StripeError(`You cannot cancel this PaymentIntent because it has a status of ${pi.status}.`)
        }
        pi.status = 'canceled'
        db.canceled.push(id)
        return pi
      },
    }
  }
  return { default: Stripe }
})

vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => false, getIp: () => '203.0.113.9' }))
vi.mock('@/lib/checkout-schema', () => ({
  assertCheckoutSchema: async () => ({ hasAttribution: false, hasPickupTime: false, hasCoupon: true, hasWaiver: true }),
  SchemaNotReadyError: class extends Error {},
}))
vi.mock('@/lib/gift-redemption', () => ({
  claimGiftCard: async (_s: unknown, _code: string, capCents: number, bookingId: string) => {
    if (!db.giftBalanceCents) return { ok: false, message: 'That gift card has no balance left.' }
    const amountCents = Math.min(db.giftBalanceCents, capCents)
    ;(db.tables.gift_card_redemptions ??= []).push({
      id: `gr_${++db.seq}`, booking_id: bookingId, gift_card_id: 'gc_1', status: 'reserved', amount: amountCents / 100,
    })
    return { ok: true, claim: { amountCents, amount: amountCents / 100, giftCardId: 'gc_1' } }
  },
  releaseGiftClaim: async (_s: unknown, bookingId: string) => {
    db.released.push(bookingId)
    for (const r of db.tables.gift_card_redemptions ?? []) {
      if (r.booking_id === bookingId && r.status === 'reserved') r.status = 'released'
    }
  },
  settleGiftClaim: async () => {},
}))
vi.mock('@/lib/email/booking', () => ({
  maybeSendTravelerConfirmation: async () => ({ ok: true }),
  maybeSendOperatorAlert: async () => ({ ok: true }),
  resolveOpsRecipients: () => [],
}))
vi.mock('@/lib/booking-items', () => ({
  replaceBookingItems: async (_s: unknown, bookingId: string, rows: Record<string, unknown>[]) => {
    db.items.set(bookingId, rows.map((r) => ({ ...r })))
    return { error: null }
  },
}))
vi.mock('@/lib/email/send', () => ({ sendEmail: async () => ({ ok: true }), operatorAlertRecipients: () => [] }))
vi.mock('@/lib/coupon-redemption', () => ({ consumeCoupon: async () => ({ ok: true }) }))
vi.mock('@/lib/google-calendar', () => ({
  syncBookingToCalendar: (b: { id: string; status?: string }) => {
    db.calendar.push(b.id)
    if (db.calendarMode === 'throw') throw new Error('google exploded')
    if (db.calendarMode === 'hang') return new Promise(() => {})
    return Promise.resolve(db.calendarMode === 'fail' ? { ok: false, reason: 'insert 500' } : { ok: true })
  },
}))

// ── a small stateful PostgREST fake (same shape as checkout-paths.spec.ts) ──
type Pred = (r: Row) => boolean
function builder(table: string) {
  const rows = (db.tables[table] ??= [])
  const preds: Pred[] = []
  let op: 'select' | 'insert' | 'update' | 'delete' = 'select'
  let payload: Row = {}
  let lim = Infinity
  const run = (): { data: Row[] | null; error: { code?: string; message: string } | null } => {
    if (op === 'insert') {
      const r: Row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...payload }
      if (
        table === 'bookings' && r.status === 'pending' &&
        rows.some((x) => x.status === 'pending' && x.cart_hash === r.cart_hash && x.booking_type === r.booking_type)
      ) {
        return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
      }
      rows.push(r)
      return { data: [r], error: null }
    }
    if (op === 'update' && db.failUpdate?.(table, payload)) {
      return { data: null, error: { code: '08006', message: 'connection failure' } }
    }
    if (op === 'select' && db.failSelect?.(table)) return { data: null, error: { code: '08006', message: 'connection failure' } }
    const hit = rows.filter((r) => preds.every((p) => p(r))).slice(0, lim)
    if (op === 'update') {
      hit.forEach((r) => Object.assign(r, payload))
      return { data: hit, error: null }
    }
    if (op === 'delete') {
      hit.forEach((r) => rows.splice(rows.indexOf(r), 1))
      return { data: hit, error: null }
    }
    return { data: hit, error: null }
  }
  const b: Record<string, unknown> = {}
  const ch = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => {
    fn(...a)
    return b
  }
  Object.assign(b, {
    select: ch(() => {}),
    insert: ch((r: Row) => { op = 'insert'; payload = r }),
    update: ch((r: Row) => { op = 'update'; payload = r }),
    delete: ch(() => { op = 'delete' }),
    eq: ch((c: string, v: unknown) => { preds.push((r) => String(r[c]) === String(v)) }),
    neq: ch((c: string, v: unknown) => { preds.push((r) => String(r[c]) !== String(v)) }),
    in: ch((c: string, v: unknown[]) => { preds.push((r) => v.map(String).includes(String(r[c]))) }),
    is: ch((c: string, v: unknown) => { preds.push((r) => (r[c] ?? null) === v) }),
    not: ch(() => {}),
    order: ch(() => {}),
    limit: ch((n: number) => { lim = n }),
    maybeSingle: async () => {
      const r = run()
      return { data: r.data?.[0] ?? null, error: r.error }
    },
    single: async () => {
      const r = run()
      const d = r.data?.[0] ?? null
      return { data: d, error: r.error ?? (d ? null : { message: 'no row' }) }
    },
    then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => Promise.resolve(run()).then(ok, err),
  })
  return b
}
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ from: (t: string) => builder(t) }) }))

// ── fixtures: a one-way ride from Nassau airport to the Grand Hyatt Baha Mar (3½ hours before a flight home), next year ──
const DEST = 'grand-hyatt-baha-mar'
const ride = (passengers: number) => ({
  destinationId: DEST, tripType: 'one_way' as const, passengers, fromAirport: true, arrivalAt: '2027-06-15T14:30', arrivalFlight: 'AA1234',
})
const fare = (passengers: number) => getTransferPrice(DEST, 'one_way', passengers)!
const customer = { email: 'guest@example.com', firstName: 'Guest', lastName: 'Example', phone: '+1 555 0100' }
const order = (passengers: number, extra: Record<string, unknown> = {}) => ({ amount: fare(passengers), items: [ride(passengers)], customer, ...extra })

const bookingRow = (id: string) => (db.tables.bookings ?? []).find((b) => b.id === id)!
const intentOf = (bookingId: string) => db.intents.get(String(bookingRow(bookingId).stripe_payment_id))!
const redemption = (bookingId: string) => (db.tables.gift_card_redemptions ?? []).find((r) => r.booking_id === bookingId)

function post(body: Record<string, unknown>, cookie?: string) {
  return POST(new NextRequest('http://localhost/api/transfers/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  }))
}
/** The payment went through and the webhook landed. */
const settle = (bookingId: string) => { intentOf(bookingId).status = 'succeeded'; bookingRow(bookingId).status = 'paid' }
const payable = () => Array.from(db.intents.values()).filter((p) => p.status === 'requires_payment_method')

beforeEach(() => {
  db.tables = {}
  db.seq = 0
  db.intents.clear()
  db.idem.clear()
  db.canceled = []
  db.released = []
  db.giftBalanceCents = 0
  db.calendar = []
  db.calendarMode = 'ok'
  db.onCreate = null
  db.failUpdate = null
  db.failSelect = null
  db.items.clear()
})

// A Stripe account the family's sites share lists their payments side by side
// (lib/payment-labels), so each says whose it is.
describe('POST /api/transfers/checkout: the intent says which site and booking it is for', () => {
  it('carries the site and a description naming the brand and the booking ref, and asks Stripe for no receipt', async () => {
    const res = await post(order(2))
    const data = await res.json()
    expect(res.status).toBe(200)
    const pi = intentOf(data.bookingId)
    expect(pi.metadata).toMatchObject({ site: SITE_HOST, booking_id: data.bookingId, booking_type: 'transfer' })
    expect(pi.description).toBe(`MAPL Tours Bahamas MAPL-${String(data.bookingId).slice(0, 8).toUpperCase()}`)
    expect(pi.receipt_email).toBeUndefined()
  })
})

describe('POST /api/transfers/checkout: supersedeBookingId', () => {
  it('cancels a superseded PENDING row and its intent, and hands its gift claim back', async () => {
    db.giftBalanceCents = 1000
    const a = await post(order(2, { giftCode: 'MAPL-GIFT-0001' }))
    const aj = await a.json()
    expect(a.status).toBe(200)
    expect(redemption(aj.bookingId)?.status).toBe('reserved')

    const b = await post(order(3, { giftCode: 'MAPL-GIFT-0001', supersedeBookingId: aj.bookingId }))
    const bj = await b.json()
    expect(b.status).toBe(200)
    expect(bookingRow(aj.bookingId).status).toBe('canceled')
    expect(intentOf(aj.bookingId).status).toBe('canceled')
    expect(redemption(aj.bookingId)?.status).toBe('released')
    expect(redemption(bj.bookingId)?.status).toBe('reserved')
    expect(intentOf(bj.bookingId).amount).toBe(Math.round(fare(3) * 100) - 1000)
  })

  it('cancels a superseded FAILED (declined) row too: its intent was still payable', async () => {
    const a = await post(order(2))
    const aj = await a.json()
    bookingRow(aj.bookingId).status = 'failed' // the payment_failed webhook

    const b = await post(order(3, { supersedeBookingId: aj.bookingId }))
    expect(b.status).toBe(200)
    expect(bookingRow(aj.bookingId).status).toBe('canceled')
    expect(intentOf(aj.bookingId).status).toBe('canceled')
    expect(db.released).toContain(aj.bookingId)
  })

  it('treats an already-canceled intent as dead and returns the gift claim', async () => {
    db.giftBalanceCents = 1000
    const a = await post(order(2, { giftCode: 'MAPL-GIFT-0001' }))
    const aj = await a.json()
    intentOf(aj.bookingId).status = 'canceled' // canceled out of band; its webhook has not landed

    const b = await post(order(3, { supersedeBookingId: aj.bookingId }))
    expect(b.status).toBe(200)
    expect(bookingRow(aj.bookingId).status).toBe('canceled')
    expect(redemption(aj.bookingId)?.status).toBe('released')
  })

  it('refuses a second intent when the superseded one has already succeeded', async () => {
    const a = await post(order(2))
    const aj = await a.json()
    intentOf(aj.bookingId).status = 'succeeded'

    const b = await post(order(3, { supersedeBookingId: aj.bookingId }))
    const bj = await b.json()
    expect(b.status).toBe(200)
    expect(bj).toMatchObject({ alreadyPaid: true, bookingId: aj.bookingId })
    expect(db.intents.size).toBe(1)
    expect(bookingRow(aj.bookingId).status).toBe('pending')
    const fresh = (db.tables.bookings ?? []).find((r) => r.id !== aj.bookingId)!
    expect(fresh.status).toBe('canceled')
  })

  it('never touches a row that belongs to a different guest', async () => {
    const a = await post(order(2))
    const aj = await a.json()
    const b = await post(order(3, { customer: { ...customer, email: 'someone.else@example.com' }, supersedeBookingId: aj.bookingId }))
    expect(b.status).toBe(200)
    expect(bookingRow(aj.bookingId).status).toBe('pending')
    expect(intentOf(aj.bookingId).status).toBe('requires_payment_method')
  })
})

// Dec 17 2026. The card was charged and the webhook marked the booking paid, but the browser lost Stripe's answer (a
// phone on roaming data) and the guest tapped Pay again. The page asks past its settled intent and names the booking it
// holds; the route only ever looked for that booking among pending and declined rows, so it minted a second intent and
// the card was charged twice. Reproduced in a browser against this code before the fix.
describe('POST /api/transfers/checkout: the page names a booking it has already paid for', () => {
  const paidRide = async () => {
    const aj = await (await post(order(2))).json()
    settle(aj.bookingId)
    return String(aj.bookingId)
  }

  it('the same ride again: answered as paid, no second booking, no second intent', async () => {
    const a = await paidRide()
    const res = await post(order(2, { supersedeBookingId: a }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect(data.clientSecret).toBeUndefined()
    expect(db.intents.size).toBe(1)
    expect(db.tables.bookings).toHaveLength(1)
    expect(bookingRow(a).status).toBe('paid')
  })

  it('a ride changed after the lost answer: still paid once, and they are shown the one they paid for', async () => {
    const a = await paidRide()
    const data = await (await post(order(3, { supersedeBookingId: a }))).json()
    expect(data).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect(payable()).toEqual([])
  })

  it('asked before the codes are: a one-use code the first payment used up must not send them on at full price', async () => {
    const a = await paidRide()
    // Any code the server refuses answers 400 "couponCode", on which the page drops the code and asks for the full fare.
    expect((await (await post(order(2, { couponCode: 'USEDUP5' }))).json()).couponCode).toBe(true)
    const data = await (await post(order(2, { couponCode: 'USEDUP5', supersedeBookingId: a }))).json()
    expect(data).toMatchObject({ alreadyPaid: true, bookingId: a })
  })

  it('the webhook landing while the request is being answered: the row it made is dropped, nothing is payable', async () => {
    const aj = await (await post(order(2))).json()
    intentOf(aj.bookingId).status = 'succeeded'
    // The booking is still pending when the route first looks, and paid by the time the new row is in.
    const rows = db.tables.bookings
    const push = rows.push.bind(rows)
    rows.push = (...r: Row[]) => { bookingRow(aj.bookingId).status = 'paid'; return push(...r) }
    const data = await (await post(order(3, { supersedeBookingId: aj.bookingId }))).json()
    expect(data).toMatchObject({ alreadyPaid: true, bookingId: aj.bookingId })
    expect(rows.filter((r) => r.id !== aj.bookingId).map((r) => r.status)).toEqual(['canceled'])
    expect(payable()).toEqual([])
  })

  it('an email corrected in between: the browser still holds the proof of the booking, so it is still theirs', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key' // what the proof is signed from
    const a = await paidRide()
    const fixed = { ...customer, email: 'guest.fixed@example.com' }
    const data = await (await post(order(2, { customer: fixed, supersedeBookingId: a }), `${PROOF_COOKIE}=${bookingProof(a)}`)).json()
    expect(data).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect(payable()).toEqual([])
  })

  it('another guest naming it, with neither the email nor the proof, books their own ride and learns nothing', async () => {
    const a = await paidRide()
    const data = await (await post(order(2, { customer: { ...customer, email: 'someone.else@example.com' }, supersedeBookingId: a }))).json()
    expect(data.alreadyPaid).toBeUndefined()
    expect(data.bookingId).not.toBe(a)
    expect(data.clientSecret).toBeTruthy()
  })

  it('a second ride booked on purpose, from a page of its own, names nothing and is sold as ever', async () => {
    const a = await paidRide()
    const data = await (await post(order(2))).json()
    expect(data.alreadyPaid).toBeUndefined()
    expect(data.bookingId).not.toBe(a)
    expect(payable()).toHaveLength(1)
  })

  it('when the named booking cannot be read, no money is taken on a guess', async () => {
    const a = await paidRide()
    db.failSelect = (t) => t === 'bookings'
    const res = await post(order(2, { supersedeBookingId: a }))
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe(PAYMENT_STATE_UNKNOWN)
    expect(db.intents.size).toBe(1)
    expect(db.tables.bookings).toHaveLength(1)
  })

  it('a refunded ride can be booked again from the same page', async () => {
    const a = await paidRide()
    bookingRow(a).status = 'refunded'
    const data = await (await post(order(2, { supersedeBookingId: a }))).json()
    expect(data.alreadyPaid).toBeUndefined()
    expect(data.clientSecret).toBeTruthy()
  })
})

// The same lost answer, with a gift card that covered the whole fare: the ride was settled inside the request whose
// answer never arrived, so the page has no booking to name, and the card it asks with again is now empty.
describe('POST /api/transfers/checkout: a ride a gift card has just settled, asked for again', () => {
  const covered = async () => {
    db.giftBalanceCents = 100_000
    const aj = await (await post(order(2, { giftCode: 'MAPL-GIFT-0001' }))).json()
    expect(aj.fullyCoveredByGift).toBe(true)
    db.giftBalanceCents = 0
    return String(aj.bookingId)
  }

  it('is answered with its confirmation, not with an empty card and the full fare', async () => {
    const a = await covered()
    const data = await (await post(order(2, { giftCode: 'MAPL-GIFT-0001' }))).json()
    expect(data).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect(db.intents.size).toBe(0)
    expect((db.tables.bookings ?? []).filter((r) => r.id !== a).map((r) => r.status)).toEqual(['canceled'])
  })

  it('a different ride, or the same one later, with the empty card: the card is what is wrong, as before', async () => {
    const a = await covered()
    expect(await (await post(order(3, { giftCode: 'MAPL-GIFT-0001' }))).json()).toMatchObject({ giftCode: true })
    bookingRow(a).paid_at = new Date(Date.now() - 11 * 60_000).toISOString()
    expect(await (await post(order(2, { giftCode: 'MAPL-GIFT-0001' }))).json()).toMatchObject({ giftCode: true })
  })
})

describe('POST /api/transfers/checkout: declined twins of the same ride', () => {
  it('a fresh tab re-POSTing a declined ride cancels the old row and its still-payable intent', async () => {
    db.giftBalanceCents = 1000
    const a = await post(order(2, { giftCode: 'MAPL-GIFT-0001' }))
    const aj = await a.json()
    bookingRow(aj.bookingId).status = 'failed' // declined; Stripe leaves the intent payable

    // Same ride, no supersedeBookingId (a fresh tab never has one).
    const b = await post(order(2, { giftCode: 'MAPL-GIFT-0001' }))
    const bj = await b.json()
    expect(b.status).toBe(200)
    expect(bj.bookingId).not.toBe(aj.bookingId)
    expect(bookingRow(aj.bookingId).status).toBe('canceled')
    expect(intentOf(aj.bookingId).status).toBe('canceled')
    expect(redemption(aj.bookingId)?.status).toBe('released')
    // Exactly one payable intent is left for the ride.
    const payable = Array.from(db.intents.values()).filter((p) => p.status === 'requires_payment_method')
    expect(payable.map((p) => p.id)).toEqual([bookingRow(bj.bookingId).stripe_payment_id])
  })

  it('treats a twin whose intent is already canceled as dead', async () => {
    const a = await post(order(2))
    const aj = await a.json()
    bookingRow(aj.bookingId).status = 'failed'
    intentOf(aj.bookingId).status = 'canceled'

    const b = await post(order(2))
    expect(b.status).toBe(200)
    expect(bookingRow(aj.bookingId).status).toBe('canceled')
    expect(db.released).toContain(aj.bookingId)
  })

  it('a twin whose intent has settled: answered as paid, no second payable intent (was a second charge)', async () => {
    const a = await post(order(2))
    const aj = await a.json()
    // A retry on the old form went through, but a late decline webhook from
    // the attempt before it flipped the row to 'failed' first.
    bookingRow(aj.bookingId).status = 'failed'
    intentOf(aj.bookingId).status = 'succeeded'
    const intentsBefore = db.intents.size

    const b = await post(order(2))
    const bj = await b.json()
    expect(b.status).toBe(200)
    expect(bj).toMatchObject({ alreadyPaid: true, bookingId: aj.bookingId })
    expect(bj.clientSecret).toBeUndefined()
    // Nothing new to pay: no intent minted, the twin left to its webhook.
    expect(db.intents.size).toBe(intentsBefore)
    expect(bookingRow(aj.bookingId).status).toBe('failed')
    expect(db.released).not.toContain(aj.bookingId)
    // The row this request made is dropped, not left pending for the recovery email.
    const fresh = db.tables.bookings.filter((r) => r.id !== aj.bookingId)
    expect(fresh.every((r) => r.status === 'canceled')).toBe(true)
  })

  it('a twin whose intent is still processing: 409 paymentProcessing, no second payable intent', async () => {
    const a = await post(order(2))
    const aj = await a.json()
    bookingRow(aj.bookingId).status = 'failed'
    intentOf(aj.bookingId).status = 'processing'
    const intentsBefore = db.intents.size

    const b = await post(order(2))
    const bj = await b.json()
    expect(b.status).toBe(409)
    expect(bj).toMatchObject({ paymentProcessing: true, bookingId: aj.bookingId })
    expect(db.intents.size).toBe(intentsBefore)
  })

  it('leaves a twin for a different ride alone', async () => {
    const a = await post(order(2))
    const aj = await a.json()
    bookingRow(aj.bookingId).status = 'failed'

    const b = await post(order(3))
    expect(b.status).toBe(200)
    expect(bookingRow(aj.bookingId).status).toBe('failed')
    expect(intentOf(aj.bookingId).status).toBe('requires_payment_method')
  })
})

describe('POST /api/transfers/checkout: the verified attach', () => {
  beforeEach(() => { db.giftBalanceCents = 1000 })
  const body = () => order(2, { giftCode: 'MAPL-GIFT-0001' })

  it('booking canceled while the intent was minted: 409, the intent dies, the gift goes back', async () => {
    db.onCreate = (pi) => { bookingRow(pi.metadata.booking_id).status = 'canceled' }
    const res = await post(body())
    const data = await res.json()
    expect(res.status).toBe(409)
    expect(data.error).toBe('This booking can no longer be paid for. Please start a new one.')
    expect(data.bookingId).toBeTruthy()
    expect(Array.from(db.intents.values()).map((p) => p.status)).toEqual(['canceled'])
    expect(redemption(data.bookingId)?.status).toBe('released')
  })

  it('booking paid while the intent was minted: alreadyPaid, the new intent dies, the gift stays spent', async () => {
    db.onCreate = (pi) => { bookingRow(pi.metadata.booking_id).status = 'paid' }
    const res = await post(body())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.alreadyPaid).toBe(true)
    expect(Array.from(db.intents.values()).map((p) => p.status)).toEqual(['canceled'])
    expect(db.released).toEqual([])
    expect(redemption(data.bookingId)?.status).toBe('reserved')
  })

  it('attach write errors: 500, the intent dies, the gift goes back', async () => {
    db.failUpdate = (table, patch) => table === 'bookings' && 'stripe_payment_id' in patch
    const res = await post(body())
    const data = await res.json()
    expect(res.status).toBe(500)
    expect(data.error).toBe('Could not attach payment intent')
    expect(data.bookingId).toBeTruthy()
    expect(Array.from(db.intents.values()).map((p) => p.status)).toEqual(['canceled'])
    expect(redemption(data.bookingId)?.status).toBe('released')
  })
})

describe('POST /api/transfers/checkout: guest-facing refusals', () => {
  it('asks for a valid email without an em dash', async () => {
    const res = await post(order(2, { customer: { ...customer, email: 'not-an-email' } }))
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toBe('A valid email address is required, your confirmation is sent there.')
    expect(db.tables.bookings ?? []).toHaveLength(0)
  })
})

/**
 * A ride the gift card settles has no PaymentIntent, so the Stripe webhook
 * never syncs it to the ops calendar (recheck N3, Sept 2026). The route does.
 */
describe('POST /api/transfers/checkout: a ride the gift card settles reaches the ops calendar', () => {
  it('in full, and with a remainder under 50 cents absorbed', async () => {
    for (const shortBy of [0, 30]) {
      db.tables.bookings = []
      db.calendar = []
      db.giftBalanceCents = Math.round(fare(2) * 100) - shortBy
      const res = await post(order(2, { giftCode: 'MAPL-GIFT-0001' }))
      const data = await res.json()
      expect(data.fullyCoveredByGift).toBe(true)
      expect(bookingRow(data.bookingId).status).toBe('paid')
      expect(db.calendar).toEqual([data.bookingId])
    }
    expect(db.intents.size).toBe(0)
  })

  it('a card payment is left to the webhook', async () => {
    const res = await post(order(2))
    expect((await res.json()).clientSecret).toBeTruthy()
    expect(db.calendar).toEqual([])
  })

  it('a calendar that throws never fails the settle', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    db.calendarMode = 'throw'
    db.giftBalanceCents = Math.round(fare(2) * 100)
    const res = await post(order(2, { giftCode: 'MAPL-GIFT-0001' }))
    expect(res.status).toBe(200)
    expect((await res.json()).fullyCoveredByGift).toBe(true)
    errors.mockRestore()
  })
})

/**
 * The flight home's time as the guest typed it (owner, Nov 28 2026; migration
 * 046, lib/ride-times). Informational: it reaches the booking's item row and
 * nothing else. Not the price, the cart hash, the PaymentIntent or its
 * metadata, and never a reason to refuse or fail the checkout.
 */
describe('POST /api/transfers/checkout: the flight home as the guest gave it', () => {
  const home = (passengers: number, extra: Record<string, unknown> = {}) => ({
    destinationId: DEST, tripType: 'one_way' as const, passengers, fromAirport: false,
    departureAt: '2027-06-20T11:00', departureFlight: 'AA1235', ...extra,
  })
  const homeOrder = (passengers: number, extra: Record<string, unknown> = {}, body: Record<string, unknown> = {}) =>
    ({ amount: fare(passengers), items: [home(passengers, extra)], customer, ...body })
  const FLIGHT_KEYS = ['departure_flight_at', 'departure_pickup_calculated_at']
  const rowOf = (bookingId: string) => db.items.get(bookingId)![0]

  it('valid: stored with the pickup we worked out from it, and the money is exactly what it is without it', async () => {
    const res = await post(homeOrder(2, { departureFlightAt: '2027-06-20T14:30' }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.clientSecret).toBeTruthy()
    const row = rowOf(data.bookingId)
    expect(row.departure_flight_at).toBe('2027-06-20T14:30:00.000Z')
    expect(row.departure_pickup_calculated_at).toBe('2027-06-20T11:00:00.000Z')
    // The pickup itself is the one the guest booked; the booked copy is the database's own (046).
    expect(row.departure_at).toBe('2027-06-20T11:00:00.000Z')
    expect(row).not.toHaveProperty('departure_pickup_booked_at')

    // The same ride without a flight time, in a fresh world: identical money, identical identity.
    const withFlight = { amount: intentOf(data.bookingId).amount, metadata: intentOf(data.bookingId).metadata, hash: bookingRow(data.bookingId).cart_hash, total: bookingRow(data.bookingId).total_paid }
    db.tables = {}
    db.intents.clear()
    db.idem.clear()
    const plain = await (await post(homeOrder(2))).json()
    const without = { amount: intentOf(plain.bookingId).amount, metadata: { ...intentOf(plain.bookingId).metadata, booking_id: data.bookingId }, hash: bookingRow(plain.bookingId).cart_hash, total: bookingRow(plain.bookingId).total_paid }
    expect(withFlight).toEqual(without)
    expect(withFlight.amount).toBe(Math.round(fare(2) * 100))
    expect(withFlight.hash).toBe(hashTransferCart([home(2)], Math.round(fare(2) * 100), customer.email))
    for (const k of FLIGHT_KEYS) expect(rowOf(plain.bookingId)).not.toHaveProperty(k)
  })

  it('absent: the item row is exactly as it always was', async () => {
    const data = await (await post(homeOrder(2))).json()
    expect(Object.keys(rowOf(data.bookingId)).sort()).toEqual([
      'airport', 'arrival_at', 'arrival_flight', 'booking_id', 'date', 'departure_at', 'departure_flight', 'destination',
      'experience_id', 'hotel', 'item_type', 'passengers', 'price_per_person', 'title', 'travelers', 'trip_type', 'zone',
    ])
  })

  it('invalid or not fitting the pickup: dropped, and the checkout still succeeds with the same charge', async () => {
    const bad: unknown[] = [
      'tomorrow at 2', '2027-06-20T14:30Z', '2027-06-20T14:30:00-04:00', '2027-02-30T14:30', '2027-06-20',
      '2027-06-20T11:00', '2027-06-20T10:59', '2027-06-21T00:00', '', 1782000000000, true, { at: '2027-06-20T14:30' }, ['2027-06-20T14:30'], null,
    ]
    for (const v of bad) {
      db.tables = {}
      db.intents.clear()
      db.idem.clear()
      db.items.clear()
      const res = await post(homeOrder(2, { departureFlightAt: v }))
      const data = await res.json()
      expect(res.status, JSON.stringify(v)).toBe(200)
      expect(data.clientSecret, JSON.stringify(v)).toBeTruthy()
      expect(intentOf(data.bookingId).amount).toBe(Math.round(fare(2) * 100))
      for (const k of FLIGHT_KEYS) expect(rowOf(data.bookingId), JSON.stringify(v)).not.toHaveProperty(k)
    }
  })

  it('on a ride with no ride home it is dropped, never refused as a stray leg', async () => {
    const res = await post(order(2, { items: [{ ...ride(2), departureFlightAt: '2027-06-15T18:00' }] }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.clientSecret).toBeTruthy()
    for (const k of FLIGHT_KEYS) expect(rowOf(data.bookingId)).not.toHaveProperty(k)
  })

  it('a flight changed with the pickup unchanged: the same row and the same intent, and the row holds only the newest request\'s value', async () => {
    const a = await (await post(homeOrder(2, { departureFlightAt: '2027-06-20T14:30' }))).json()
    const piA = bookingRow(a.bookingId).stripe_payment_id
    // The page sends this when the order changed for another reason (its own key never holds the flight).
    const b = await (await post(homeOrder(2, { departureFlightAt: '2027-06-20T15:00' }, { supersedeBookingId: a.bookingId }))).json()
    expect(b.bookingId).toBe(a.bookingId)
    expect(b.clientSecret).toBe(a.clientSecret)
    expect(bookingRow(a.bookingId).stripe_payment_id).toBe(piA)
    expect(db.canceled).toEqual([])
    expect(db.intents.size).toBe(1)
    expect(bookingRow(a.bookingId).status).toBe('pending')
    expect(rowOf(a.bookingId).departure_flight_at).toBe('2027-06-20T15:00:00.000Z')
    expect(rowOf(a.bookingId).departure_pickup_calculated_at).toBe('2027-06-20T11:30:00.000Z')
    // Then a request without one (an agent's, a reloaded page's): the earlier value is not kept.
    const c = await (await post(homeOrder(2))).json()
    expect(c.bookingId).toBe(a.bookingId)
    expect(c.clientSecret).toBe(a.clientSecret)
    for (const k of FLIGHT_KEYS) expect(rowOf(a.bookingId)).not.toHaveProperty(k)
    expect(db.intents.size).toBe(1)
  })

  it('on a round trip, beside both legs', async () => {
    const body = {
      amount: getTransferPrice(DEST, 'round_trip', 2)!,
      items: [{ destinationId: DEST, tripType: 'round_trip', passengers: 2, fromAirport: true, arrivalAt: '2027-06-15T14:30', arrivalFlight: 'AA1234', departureAt: '2027-06-20T10:00', departureFlight: 'AA1235', departureFlightAt: '2027-06-20T14:30' }],
      customer,
    }
    const data = await (await post(body)).json()
    const row = rowOf(data.bookingId)
    expect(row.departure_flight_at).toBe('2027-06-20T14:30:00.000Z')
    // The guest moved the pickup to 10:00; we had set 11:00.
    expect(row.departure_pickup_calculated_at).toBe('2027-06-20T11:00:00.000Z')
    expect(row.departure_at).toBe('2027-06-20T10:00:00.000Z')
    expect(intentOf(data.bookingId).amount).toBe(Math.round(getTransferPrice(DEST, 'round_trip', 2)! * 100))
  })

  it('a farther hotel: the pickup we worked out allows for the drive (The Coral at Atlantis, up to 45 minutes away: 3 hours 45 minutes)', async () => {
    const FAR = 'atlantis-the-coral'
    const body = {
      amount: getTransferPrice(FAR, 'one_way', 2)!,
      items: [{ destinationId: FAR, tripType: 'one_way', passengers: 2, fromAirport: false, departureAt: '2027-06-20T12:45', departureFlight: 'B6922', departureFlightAt: '2027-06-20T16:30' }],
      customer,
    }
    const data = await (await post(body)).json()
    const row = rowOf(data.bookingId)
    expect(row.zone).toBe('NAS:paradise-island')
    expect(row.airport).toBe('NAS')
    expect(row.departure_flight_at).toBe('2027-06-20T16:30:00.000Z')
    expect(row.departure_pickup_calculated_at).toBe('2027-06-20T12:45:00.000Z')
    expect(row.departure_at).toBe('2027-06-20T12:45:00.000Z')
    // The money is the ride's, whatever the pickup.
    expect(intentOf(data.bookingId).amount).toBe(Math.round(getTransferPrice(FAR, 'one_way', 2)! * 100))
  })
})

describe('POST /api/transfers/checkout: a place not on the rate card (owner, Nov 28 2026: "Nearest hotel via Google")', () => {
  // A villa about 330 m south of Breezes, on Cable Beach, found by a guest flying into Nassau.
  const SECRET = 'test-place-secret-0123456789'
  const POINTS = transferPoints.points as Record<string, number[]>
  const lat = Math.round((POINTS['breezes-bahamas'][0] - 0.003) * 1e5) / 1e5
  const lng = Math.round(POINTS['breezes-bahamas'][1] * 1e5) / 1e5
  // Priced from the airport the guest chose, as /api/places/quote does.
  const verdict = placeVerdict(lat, lng, 'NAS')
  if (verdict.kind !== 'priced') throw new Error('fixture must be priced')
  const HOTEL = verdict.hotelId
  const claim = (over: Partial<PlaceClaim> = {}): PlaceClaim => ({
    v: 1, p: 'ChIJvillaPlaceId001', la: lat, lo: lng, n: 'Villa Serenity', a: 'West Bay Street, Nassau', x: Math.floor(Date.now() / 1000) + 3600, ...over,
  })
  const token = (over: Partial<PlaceClaim> = {}) => signPlaceClaim(claim(over), SECRET)
  const LABEL = 'Villa Serenity, West Bay Street, Nassau'
  const placeRide = (passengers: number, place: unknown = { token: token() }, destinationId = HOTEL) => ({
    destinationId, tripType: 'one_way' as const, passengers, fromAirport: true, arrivalAt: '2027-06-15T14:30', arrivalFlight: 'AA1234', place,
  })
  /** The same ride to the hotel itself, with no place at all. */
  const hotelRide = (passengers: number) => ({
    destinationId: HOTEL, tripType: 'one_way' as const, passengers, fromAirport: true, arrivalAt: '2027-06-15T14:30', arrivalFlight: 'AA1234',
  })
  const placeFare = (passengers: number, destinationId = HOTEL) => getTransferPrice(destinationId, 'one_way', passengers)!
  const placeOrder = (passengers: number, place?: unknown, destinationId = HOTEL, extra: Record<string, unknown> = {}) =>
    ({ amount: placeFare(passengers, destinationId), items: [placeRide(passengers, place, destinationId)], customer, ...extra })
  const rowOf = (bookingId: string) => db.items.get(bookingId)![0]

  beforeEach(() => { vi.stubEnv('CART_REMINDER_SECRET', SECRET) })
  afterEach(() => { vi.unstubAllEnvs() })

  it('is priced, charged and paid out exactly as the hotel, and names the place everywhere the ride is', async () => {
    const res = await post(placeOrder(2))
    const data = await res.json()
    expect(res.status).toBe(200)
    const b = bookingRow(data.bookingId)
    expect(b.total_paid).toBe(placeFare(2))
    expect(b.subtotal).toBe(driverCost(HOTEL, 'one_way', 2))
    expect(b.booking_fee).toBe(Math.round((placeFare(2) - driverCost(HOTEL, 'one_way', 2)!) * 100) / 100)
    expect(b.pickup).toBe('Lynden Pindling International Airport (NAS)')
    expect(b.dropoff).toBe(LABEL)
    expect(intentOf(data.bookingId).amount).toBe(Math.round(placeFare(2) * 100))
    expect(intentOf(data.bookingId).metadata.summary).toBe(`Near ${getDestination(HOTEL)!.name}|one_way|2pax`)
    const row = rowOf(data.bookingId)
    expect(row).toMatchObject({
      hotel: LABEL, destination: LABEL, title: `Airport transfer, ${LABEL} (one-way)`, zone: getDestination(HOTEL)!.zone, airport: 'NAS',
      price_per_person: placeFare(2), place_id: 'ChIJvillaPlaceId001', priced_as: HOTEL, place_distance_m: verdict.distanceM,
    })
    // The place is part of the ride's identity; the request's own `placeId`, if any, is not.
    expect(b.cart_hash).toBe(hashTransferCart([{ ...placeRide(2), placeId: 'ChIJvillaPlaceId001' }], Math.round(placeFare(2) * 100), customer.email))
    expect(b.cart_hash).not.toBe(hashTransferCart([placeRide(2)], Math.round(placeFare(2) * 100), customer.email))
  })

  it('a guesthouse on East Bay Street, nearer the hotels across the harbour, is priced as its own side: never with the bridge', async () => {
    // Beside the bridge: Comfort Suites, across the water on Paradise Island, is nearer than any hotel we price on this side.
    const here = { la: 25.0757, lo: -77.3287 }
    const v = placeVerdict(here.la, here.lo, 'NAS')
    if (v.kind !== 'priced') throw new Error('fixture must be priced')
    const across = POINTS['atlantis-harborside-resort']
    const metres = (p: number[]) => Math.hypot((p[0] - here.la) * 111_195, (p[1] - here.lo) * 100_700)
    expect(metres(across)).toBeLessThan(v.distanceM)
    expect(getDestination(v.hotelId)!.zone).not.toBe('NAS:paradise-island')
    const body = placeOrder(2, { token: token({ ...here, n: 'Harbour Guesthouse', a: 'East Bay Street, Nassau' }) }, v.hotelId)
    const data = await (await post(body)).json()
    expect(bookingRow(data.bookingId).total_paid).toBe(placeFare(2, v.hotelId))
    expect(rowOf(data.bookingId)).toMatchObject({ hotel: 'Harbour Guesthouse, East Bay Street, Nassau', priced_as: v.hotelId })
    // The same place claimed as a Paradise Island hotel is refused: the checkout works the side out again.
    const asIsland = await post(placeOrder(2, { token: token({ ...here }) }, 'atlantis-harborside-resort'))
    expect(asIsland.status).toBe(400)
    expect(await asIsland.json()).toMatchObject({ placeStale: true })
  })

  it('the same ride to the hotel itself is stored exactly as it always was', async () => {
    const data = await (await post({ amount: placeFare(2), items: [hotelRide(2)], customer })).json()
    const row = rowOf(data.bookingId)
    expect(row.hotel).toBe(getDestination(HOTEL)!.name)
    for (const k of ['place_id', 'priced_as', 'place_distance_m']) expect(row).not.toHaveProperty(k)
    expect(bookingRow(data.bookingId).cart_hash).toBe(hashTransferCart([hotelRide(2)], Math.round(placeFare(2) * 100), customer.email))
    expect(intentOf(data.bookingId).metadata.summary).toBe(`${getDestination(HOTEL)!.name}|one_way|2pax`)
  })

  it('a placeId the request carries itself never reaches the cart hash', async () => {
    const forged = { ...placeOrder(2), items: [{ ...placeRide(2), placeId: 'ChIJsomeoneElse0001' }] }
    const data = await (await post(forged)).json()
    expect(bookingRow(data.bookingId).cart_hash).toBe(hashTransferCart([{ ...placeRide(2), placeId: 'ChIJvillaPlaceId001' }], Math.round(placeFare(2) * 100), customer.email))
    const plainHotel = await (await post({ amount: placeFare(3), items: [{ ...hotelRide(3), placeId: 'ChIJsomeoneElse0001' }], customer })).json()
    expect(bookingRow(plainHotel.bookingId).cart_hash).toBe(hashTransferCart([hotelRide(3)], Math.round(placeFare(3) * 100), customer.email))
  })

  it('two villas priced as one hotel are two rides; the same villa again is the same pending row', async () => {
    const a = await (await post(placeOrder(2))).json()
    const again = await (await post(placeOrder(2, { token: token() }))).json()
    expect(again.bookingId).toBe(a.bookingId)
    const other = await (await post(placeOrder(2, { token: token({ p: 'ChIJanotherVilla002', n: 'Villa Two' }) }))).json()
    expect(other.bookingId).not.toBe(a.bookingId)
    expect(rowOf(other.bookingId).hotel).toBe('Villa Two, West Bay Street, Nassau')
  })

  it('refuses, booking nothing, a place it cannot confirm: tampered, expired, priced as another hotel, an area row, extra keys, no key', async () => {
    const [payload, mac] = token().split('.')
    // Adelaide, on the south coast: far from every hotel we price.
    const moved = Buffer.from(JSON.stringify({ ...claim(), la: 24.9995, lo: -77.4885 })).toString('base64url')
    const other = HOTEL === 'sandyport-beach-resort' ? 'grand-hyatt-baha-mar' : 'sandyport-beach-resort'
    const cases: Array<{ body: Record<string, unknown>; env?: string }> = [
      { body: placeOrder(2, { token: `${moved}.${mac}` }) },
      { body: placeOrder(2, { token: `${payload}.${mac.slice(0, -2)}AA` }) },
      { body: placeOrder(2, { token: token({ x: Math.floor(Date.now() / 1000) - 1 }) }) },
      { body: placeOrder(2, { token: token() }, other) },
      { body: placeOrder(2, { token: token() }, 'cable-beach-other') },
      { body: placeOrder(2, { token: token(), hotelId: HOTEL }) },
      { body: placeOrder(2, token()) },
      { body: placeOrder(2, null) },
      { body: placeOrder(2, { token: token({ la: 24.9995, lo: -77.4885 }) }) },
      // Blue Lagoon Island: within 3 km of a hotel, and no road goes there.
      { body: placeOrder(2, { token: token({ la: 25.1007, lo: -77.2755 }) }, 'the-ocean-club-four-seasons') },
      { body: placeOrder(2), env: '' },
    ]
    for (const c of cases) {
      if (c.env !== undefined) vi.stubEnv('CART_REMINDER_SECRET', c.env)
      const res = await post(c.body)
      expect(res.status, JSON.stringify(c.body.items)).toBe(400)
      expect(await res.json()).toMatchObject({ error: PLACE_STALE_MESSAGE, placeStale: true })
      vi.stubEnv('CART_REMINDER_SECRET', SECRET)
    }
    expect(db.tables.bookings ?? []).toEqual([])
    expect(db.intents.size).toBe(0)
    expect(db.items.size).toBe(0)
  })

  it('the fare is checked to the cent as for any ride: a place never changes what may be claimed', async () => {
    const res = await post({ ...placeOrder(2), amount: placeFare(2) - 1 })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/Cart total mismatch/)
    expect(db.intents.size).toBe(0)
  })
})
