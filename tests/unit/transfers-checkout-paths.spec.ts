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
  intents: new Map<string, { id: string; client_secret: string; status: string; amount: number; metadata: Record<string, string>; description?: string; statement_descriptor_suffix?: string; receipt_email?: string }>(),
  /** The first answer to each idempotency key, as it was given. */
  idem: new Map<string, string>(),
  /** Every intent the route asked Stripe to cancel (and Stripe accepted). */
  canceled: [] as string[],
  /** Booking ids releaseGiftClaim was called for. */
  released: [] as string[],
  giftBalanceCents: 0,
  /** What each settle by gift card alone was asked for. */
  giftPaid: [] as Record<string, unknown>[],
  /** What the database says of the gift card instead of doing it: no answer, or a booking that has ended. */
  giftSays: null as null | 'again' | 'ended' | 'unknown' | 'closed' | 'already',
  /** Runs instead of writing a booking's lines, which then fails. */
  itemsFail: null as null | ((bookingId: string) => void),
  /** Stripe cannot be asked about an intent. */
  stripeDown: false,
  /** Booking ids the ops calendar sync was asked to add. */
  calendar: [] as string[],
  /** How the calendar answers: fine, a failure, a throw, or never. */
  calendarMode: 'ok' as 'ok' | 'fail' | 'throw' | 'hang',
  /** Runs right after Stripe mints an intent: the window the verified attach guards. */
  onCreate: null as ((pi: { metadata: Record<string, string> }) => void) | null,
  /** Makes a matching UPDATE fail with a database error. */
  failUpdate: null as ((table: string, patch: Record<string, unknown>) => boolean) | null,
  /** Makes a matching read fail with a database error. */
  failSelect: null as ((table: string, cols: string) => boolean) | null,
  /** Awaited before any call to the database: a test holds one there, as a stalled connection would. */
  before: null as ((call: { table: string; op: string; payload: Record<string, unknown> }) => Promise<void> | void) | null,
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
        // As Stripe does (docs.stripe.com/api/idempotent_requests): the FIRST answer again, not the intent as it is now.
        const kept = key ? (JSON.parse(db.idem.get(key) ?? 'null') as { asked: string; pi: object } | null) : null
        if (kept && kept.asked !== JSON.stringify(params)) throw Object.assign(new StripeError('Keys for idempotent requests can only be used with the same parameters they were first used with.'), { type: 'StripeIdempotencyError', statusCode: 400 })
        if (kept) return { ...kept.pi, lastResponse: { headers: { 'idempotent-replayed': 'true' } } }
        const id = `pi_${++db.seq}`
        const pi = {
          id,
          client_secret: `${id}_secret`,
          status: 'requires_payment_method',
          amount: Number(params.amount),
          metadata: { ...(params.metadata as Record<string, string>) },
          description: params.description as string | undefined,
          statement_descriptor_suffix: params.statement_descriptor_suffix as string | undefined,
          receipt_email: params.receipt_email as string | undefined,
        }
        db.intents.set(id, pi)
        if (key) db.idem.set(key, JSON.stringify({ asked: JSON.stringify(params), pi }))
        db.onCreate?.(pi)
        return pi
      },
      retrieve: async (id: string) => {
        if (db.stripeDown) throw new StripeError('An error occurred with our connection to Stripe.')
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
        if (db.stripeDown) throw new StripeError('An error occurred with our connection to Stripe.')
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
    if (db.giftSays === 'again') return { ok: false, again: true, message: 'Could not apply that gift card. Please try again.' }
    if (db.giftSays === 'ended') return { ok: false, ended: true, message: 'Could not apply that gift card. Please try again.' }
    if (!db.giftBalanceCents) return { ok: false, message: 'That gift card has no balance left.' }
    const amountCents = Math.min(db.giftBalanceCents, capCents)
    ;(db.tables.gift_card_redemptions ??= []).push({
      id: `gr_${++db.seq}`, booking_id: bookingId, gift_card_id: 'gc_1', status: 'reserved', amount: amountCents / 100,
    })
    // gift_hold writes the booking's own record with it.
    const b = (db.tables.bookings ?? []).find((r) => r.id === bookingId)
    if (b) Object.assign(b, { gift_card_id: 'gc_1', gift_card_amount: amountCents / 100 })
    return { ok: true, claim: { amountCents, amount: amountCents / 100, giftCardId: 'gc_1' } }
  },
  unmarkGiftCard: async (_s: unknown, bookingId: string) => {
    if ((db.tables.gift_card_redemptions ?? []).some((r) => r.booking_id === bookingId && ['reserved', 'spent'].includes(String(r.status)))) return true
    for (const b of db.tables.bookings ?? []) if (b.id === bookingId) Object.assign(b, { gift_card_id: null, gift_card_amount: null })
    return true
  },
  releaseGiftClaim: async (_s: unknown, bookingId: string) => {
    db.released.push(bookingId)
    for (const r of db.tables.gift_card_redemptions ?? []) {
      if (r.booking_id === bookingId && r.status === 'reserved') r.status = 'released'
    }
    return true
  },
  // gift_pay: paid, spent, the reward used and the code counted, in one step.
  payWithGift: async (_s: unknown, bookingId: string, extras: Record<string, unknown> = {}) => {
    db.giftPaid.push({ bookingId, ...extras })
    if (db.giftSays) return { state: db.giftSays }
    const b = (db.tables.bookings ?? []).find((r) => r.id === bookingId)
    if (b?.status !== 'pending') return { state: b?.status === 'paid' ? 'already' : 'closed' }
    Object.assign(b, { status: 'paid', paid_at: new Date().toISOString() })
    for (const r of db.tables.gift_card_redemptions ?? []) if (r.booking_id === bookingId && r.status === 'reserved') r.status = 'spent'
    return { state: 'paid', rewardUsed: extras.rewardId ? true : null, coupon: extras.coupon ? 'counted' : null }
  },
}))
vi.mock('@/lib/email/booking', () => ({
  maybeSendTravelerConfirmation: async () => ({ ok: true }),
  maybeSendOperatorAlert: async () => ({ ok: true }),
  resolveOpsRecipients: () => [],
}))
vi.mock('@/lib/booking-items', () => ({
  replaceBookingItems: async (_s: unknown, bookingId: string, rows: Record<string, unknown>[], attempt: string | null) => {
    await db.before?.({ table: 'booking_items', op: 'lines', payload: { attempt } })
    // order_lines (migration 049): not under a closed name, and only while the booking waits to be paid.
    if ((db.tables.closed_attempts ?? []).some((a) => a.id === attempt)) return { error: null, refused: 'closed' }
    if ((db.tables.bookings ?? []).find((b) => b.id === bookingId)?.status !== 'pending') return { error: null, refused: 'not_pending' }
    if (db.itemsFail) { db.itemsFail(bookingId); return { error: { message: 'connection failure' } } }
    db.items.set(bookingId, rows.map((r) => ({ ...r })))
    return { error: null }
  },
}))
vi.mock('@/lib/email/send', () => ({ sendEmail: async () => ({ ok: true }), operatorAlertRecipients: () => [] }))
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
  let cols = ''
  let lim = Infinity
  const run = (): { data: Row[] | null; error: { code?: string; message: string } | null } => {
    if (many) {
      if (db.failUpdate?.(table, many[0] ?? {})) return { data: null, error: { code: '08006', message: 'connection failure' } }
      for (const r of many) if (!rows.some((x) => x.id === r.id)) rows.push({ ...r })
      return { data: null, error: null }
    }
    // Migration 049's triggers: nothing is written, or held, under a name the page has closed.
    const closed = (name: unknown) => !!name && (db.tables.closed_attempts ?? []).some((a) => a.id === name)
    const underClosedName = (op === 'insert' || op === 'update') && (
      (table === 'bookings' && closed(payload.attempt_id)) ||
      (table === 'user_rewards' && payload.status === 'reserved' && closed((db.tables.bookings ?? []).find((b) => b.id === payload.used_on_booking_id)?.attempt_id)))
    if (underClosedName) return { data: null, error: { code: 'P0001', message: 'closed_attempt' } }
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
    if (op === 'select' && db.failSelect?.(table, cols)) return { data: null, error: { code: '08006', message: 'connection failure' } }
    const hit = rows.filter((r) => preds.every((p) => p(r))).slice(0, lim)
    if (op === 'update') {
      hit.forEach((r) => Object.assign(r, payload))
      return { data: hit, error: null }
    }
    if (op === 'delete') {
      hit.forEach((r) => rows.splice(rows.indexOf(r), 1))
      return { data: hit, error: null }
    }
    return { data: cols.includes('booking_items(') ? hit.map((r) => ({ ...r, booking_items: db.items.get(String(r.id)) ?? [] })) : hit, error: null }
  }
  let many: Row[] | null = null
  const held = async () => { await db.before?.({ table, op: many ? 'upsert' : op, payload }); return run() }
  const b: Record<string, unknown> = {}
  const ch = <A extends unknown[]>(fn: (...a: A) => void) => (...a: A) => {
    fn(...a)
    return b
  }
  Object.assign(b, {
    select: ch((c?: string) => { if (op === 'select') cols = String(c ?? '') }),
    insert: ch((r: Row) => { op = 'insert'; payload = r }),
    update: ch((r: Row) => { op = 'update'; payload = r }),
    upsert: ch((r: Row[]) => { many = r }),
    delete: ch(() => { op = 'delete' }),
    eq: ch((c: string, v: unknown) => { preds.push((r) => String(r[c]) === String(v)) }),
    neq: ch((c: string, v: unknown) => { preds.push((r) => String(r[c]) !== String(v)) }),
    in: ch((c: string, v: unknown[]) => { preds.push((r) => v.map(String).includes(String(r[c]))) }),
    is: ch((c: string, v: unknown) => { preds.push((r) => (r[c] ?? null) === v) }),
    gte: ch((c: string, v: unknown) => { preds.push((r) => String(r[c] ?? '') >= String(v)) }),
    not: ch(() => {}),
    order: ch(() => {}),
    limit: ch((n: number) => { lim = n }),
    maybeSingle: async () => {
      const r = await held()
      return { data: r.data?.[0] ?? null, error: r.error }
    },
    single: async () => {
      const r = await held()
      const d = r.data?.[0] ?? null
      return { data: d, error: r.error ?? (d ? null : { message: 'no row' }) }
    },
    then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => held().then(ok, err),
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
  db.giftPaid = []
  db.giftSays = null
  db.itemsFail = null
  db.stripeDown = false
  db.calendar = []
  db.calendarMode = 'ok'
  db.onCreate = null
  db.failUpdate = null
  db.before = null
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
    expect(pi.statement_descriptor_suffix).toBe('BAHAMAS')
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
/**
 * The page never heard about an order it sent, and names it by the name it gave it (lib/already-paid unheardBookings).
 * Found by an independent review, Dec 21 2026: past ten minutes, after a reload, or with the email corrected, the trip was
 * sold again; and one still unpaid sat on the guest's gift card for half an hour, "already been used up".
 */
describe('POST /api/transfers/checkout: an order the page never heard about, by the name it gave it', () => {
  const GIFT = 'MAPL-ACDE-FHJK'
  const [N1, N2, N3] = ['1a1a1a1a-0000-4000-8000-000000000001', '2b2b2b2b-0000-4000-8000-000000000002', '3c3c3c3c-0000-4000-8000-000000000003']
  /** The order goes through, and the answer never reaches the page. */
  const unheardOf = async (n: number, extra: Record<string, unknown> = {}) => String((await (await post(order(n, { attempt: N1, ...extra }))).json()).bookingId)
  const long = 3 * 3_600_000

  it('paid for by its gift card, hours ago, and everything changed since: it is their trip, and nothing else is bought', async () => {
    db.giftBalanceCents = 100_000
    const a = await unheardOf(2, { giftCode: GIFT })
    bookingRow(a).paid_at = new Date(Date.now() - long).toISOString()
    const changed = order(3, { giftCode: GIFT, customer: { ...customer, email: 'corrected@example.com' }, attempt: N2, unheard: [N1] })
    expect(await (await post(changed)).json()).toMatchObject({ alreadyPaid: true, bookingId: a })
    // The very same order, asked for again from the same page: the same.
    expect(await (await post(order(2, { giftCode: GIFT, attempt: N3, unheard: [N1, N2] }))).json()).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect([db.tables.bookings.length, db.intents.size]).toEqual([1, 0])
  })

  it('never paid for: it is ended first, and what it held is there for this one', async () => {
    db.giftBalanceCents = 1000
    const a = await unheardOf(2, { giftCode: GIFT })
    expect(redemption(a)?.status).toBe('reserved')
    const b = await (await post(order(3, { giftCode: GIFT, customer: { ...customer, email: 'corrected@example.com' }, attempt: N2, unheard: [N1] }))).json()
    expect(b).toMatchObject({ giftAmount: 10, clientSecret: expect.any(String) })
    expect([bookingRow(a).status, redemption(a)?.status, payable().length]).toEqual(['canceled', 'released', 1])
  })

  it('the same order again is the same booking: it is not ended, and it takes the newest name', async () => {
    const a = await unheardOf(2)
    const again = await (await post(order(2, { attempt: N2, unheard: [N1] }))).json()
    expect([again.bookingId, bookingRow(a).status, bookingRow(a).attempt_id]).toEqual([a, 'pending', N2])
    // Unheard again, and found by either.
    expect((await (await post(order(3, { attempt: N3, unheard: [N1, N2] }))).json()).clientSecret).toBeTruthy()
    expect([bookingRow(a).status, payable().length]).toEqual(['canceled', 1])
  })

  it('it cannot be read: no money is taken on a guess, and nothing is made', async () => {
    const a = await unheardOf(2)
    db.failSelect = (t, cols) => t === 'bookings' && cols === 'id, email, status, stripe_payment_id'
    const res = await post(order(3, { attempt: N2, unheard: [N1] }))
    expect([res.status, (await res.json()).error]).toEqual([503, PAYMENT_STATE_UNKNOWN])
    expect([bookingRow(a).status, db.tables.bookings.length]).toEqual(['pending', 1])
  })

  it('the names are closed before they are looked for, or nothing is looked for: a request still at work can pay for nothing more', async () => {
    const a = await unheardOf(2)
    db.failUpdate = (t) => t === 'closed_attempts'
    expect((await post(order(3, { attempt: N2, unheard: [N1] }))).status).toBe(503)
    expect([bookingRow(a).status, db.tables.bookings.length]).toEqual(['pending', 1])
    db.failUpdate = null
    expect((await (await post(order(3, { attempt: N2, unheard: [N1] }))).json()).clientSecret).toBeTruthy()
    expect(db.tables.closed_attempts.map((r) => r.id)).toEqual([N1])
    // An order with nothing unheard before it closes nothing.
    await post(order(3, { attempt: N3 }))
    expect(db.tables.closed_attempts).toHaveLength(1)
  })

  it('its payment is going through: this one waits for it', async () => {
    const a = await unheardOf(2)
    intentOf(a).status = 'processing'
    expect((await post(order(3, { attempt: N2, unheard: [N1] }))).status).toBe(409)
    expect(payable()).toEqual([])
  })

  it('a name nobody gave, or one that is not a name, finds nothing and stands in nobody\'s way', async () => {
    const a = await unheardOf(2)
    for (const unheard of [[N3], ['x', 7, null, {}], 'x', {}, null]) {
      db.tables.bookings = db.tables.bookings.filter((b) => b.id === a)
      expect((await (await post(order(3, { attempt: 'not-a-name', unheard }))).json()).clientSecret, JSON.stringify(unheard)).toBeTruthy()
    }
    expect(bookingRow(a).status).toBe('pending')
    expect(db.tables.bookings.at(-1)?.attempt_id).toBeUndefined()
  })
})

/**
 * A request hangs, the page moves on from it, and then it wakes (found by an independent review, Dec 21 2026).
 *
 * The guest corrected their hotel, tapped again and paid; the first request woke, found the same waiting booking, and put
 * the old details back: in the confirmation, and in the partner's alert. Or it ended the payment the guest had gone back
 * to, or took their reward. So it is held here at each of its calls to the database in turn, and wakes once the guest is done.
 */
describe('POST /api/transfers/checkout: a request the page has moved on from wakes up late', () => {
  const [N0, N1, N2] = ['0f0f0f0f-0000-4000-8000-000000000000', '1a1a1a1a-0000-4000-8000-000000000001', '2b2b2b2b-0000-4000-8000-000000000002']
  /** `late` is sent and held at its `at`-th call; then the guest does `meanwhile`; then it wakes and ends. Null once it makes no such call. */
  async function heldAt(at: number, late: Record<string, unknown>, meanwhile: () => Promise<unknown>) {
    let [n, mine] = [0, true]
    let wake!: () => void
    let stalled!: () => void
    const [asleep, there] = [new Promise<void>((r) => { wake = r }), new Promise<void>((r) => { stalled = r })]
    db.before = async () => { if (mine && ++n === at) { mine = false; stalled(); await asleep } }
    const answer = post(late)
    const reached = await Promise.race([there.then(() => true), answer.then(() => false)])
    mine = false
    if (!reached) return null
    await meanwhile()
    wake()
    return (await answer).json() as Promise<Record<string, unknown>>
  }
  const fresh = (tables: Record<string, Row[]> = {}) => { db.tables = structuredClone(tables); db.intents.clear(); db.idem.clear(); db.canceled = []; db.before = null }
  const flight = (id: string) => db.items.get(id)?.[0]?.arrival_flight
  const oldRide = { customer: { ...customer, phone: '+1 555 0999' }, items: [{ ...ride(2), arrivalFlight: 'OLD1' }] }

  it.each([true, false])('the corrected phone and flight stay on the booking, wherever it was held (paid for by then: %s)', async (pays) => {
    let at = 1
    for (; ; at++) {
      fresh()
      db.items.clear()
      let kept = ''
      const late = await heldAt(at, order(2, { ...oldRide, attempt: N1 }), async () => {
        const now = await (await post(order(2, { attempt: N2, unheard: [N1] }))).json()
        expect(now.clientSecret, `held at ${at}`).toBeTruthy()
        kept = String(now.bookingId)
        if (pays) settle(kept)
      })
      if (!late) break
      expect(bookingRow(kept), `held at ${at}`).toMatchObject({ status: pays ? 'paid' : 'pending', phone: customer.phone, attempt_id: N2 })
      expect(flight(kept), `held at ${at}`).toBe('AA1234')
      expect(intentOf(kept).status, `held at ${at}`).toBe(pays ? 'succeeded' : 'requires_payment_method')
      expect(db.tables.bookings.filter((b) => b.id !== kept && ['pending', 'paid'].includes(String(b.status))), `held at ${at}`).toEqual([])
      expect(late.clientSecret, `held at ${at}`).toSatisfy((s: unknown) => s === undefined || s === intentOf(kept).client_secret)
    }
    expect(at).toBeGreaterThan(6)
  })

  it('the order the guest has gone back to can still be paid for', async () => {
    let at = 1
    for (; ; at++) {
      fresh()
      const a = await (await post(order(2, { attempt: N0 }))).json()
      const late = await heldAt(at, order(3, { attempt: N1, supersedeBookingId: a.bookingId }), async () => {
        // Held past that point it has ended the order already, and going back starts it afresh.
        const back = await (await post(order(2, { attempt: N2, unheard: [N1], supersedeBookingId: a.bookingId }))).json()
        expect(back.clientSecret, `held at ${at}`).toBeTruthy()
        a.bookingId = back.bookingId
      })
      if (!late) break
      expect([bookingRow(a.bookingId).status, intentOf(a.bookingId).status, payable().length], `held at ${at}`).toEqual(['pending', 'requires_payment_method', 1])
    }
    expect(at).toBeGreaterThan(10)
  })

  it('nor is a booking that was paid for in the moment between ever written over, by a page that gives no names', async () => {
    const a = await (await post(order(2))).json()
    db.before = ({ table, op }) => { if (table === 'bookings' && op === 'update') settle(a.bookingId) }
    const again = await (await post(order(2, oldRide))).json()
    expect(again).toMatchObject({ alreadyPaid: true, bookingId: a.bookingId })
    expect([bookingRow(a.bookingId).status, bookingRow(a.bookingId).phone, flight(a.bookingId)]).toEqual(['paid', customer.phone, 'AA1234'])
  })
})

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

// Dec 21 2026: the twin of the tour route's block of the same name (a card with change left on it is not refused).
describe('POST /api/transfers/checkout: a gift card with change left on it, asked again for the ride it has just paid for', () => {
  const CODE = 'MAPL-ACDE-FHJK'
  const claims = () => (db.tables.gift_card_redemptions ?? []).length
  beforeEach(() => { db.giftBalanceCents = 100_000; db.tables.gift_cards = [{ id: 'gc_1', code: CODE }] })
  const covered = async () => {
    const aj = await (await post(order(2, { giftCode: CODE }))).json()
    expect(aj.fullyCoveredByGift).toBe(true)
    return String(aj.bookingId)
  }
  const ask = async (passengers: number, extra: Record<string, unknown> = {}) => (await post(order(passengers, { giftCode: CODE, ...extra }))).json()

  it('is answered with its confirmation: one booking, one debit, nothing to pay', async () => {
    const a = await covered()
    expect(await ask(2)).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect(await ask(2, { couponCode: 'USEDUP5' })).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect(await ask(2, { customer: { ...customer, email: 'guest.fixed@example.com' } })).toMatchObject({ alreadyPaid: true, bookingId: a })
    // Only the flight number put right: the same ride, already paid.
    expect(await ask(2, { items: [{ ...ride(2), arrivalFlight: 'AA4321' }] })).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect((db.tables.bookings ?? []).map((r) => [r.id, r.status])).toEqual([[a, 'paid']])
    expect(claims()).toBe(1)
    expect(db.intents.size).toBe(0)
  })

  it('settled while the second request was being answered: the row it made is dropped, and the card is not touched', async () => {
    const a = await covered()
    bookingRow(a).status = 'pending'
    bookingRow(a).cart_hash = 'the first request, settling'
    const rows = db.tables.bookings
    const push = rows.push.bind(rows)
    rows.push = (...r: Row[]) => { bookingRow(a).status = 'paid'; return push(...r) }
    expect(await ask(2)).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect(rows.filter((r) => r.id !== a).map((r) => r.status)).toEqual(['canceled'])
    expect(claims()).toBe(1)
  })

  it('another ride on the same card is sold as ever: another party, another landing, the ride home, or ten minutes on', async () => {
    const a = await covered()
    expect((await ask(3)).fullyCoveredByGift).toBe(true)
    expect((await ask(2, { items: [{ ...ride(2), arrivalAt: '2027-06-15T17:05' }] })).fullyCoveredByGift).toBe(true)
    const home = { destinationId: DEST, tripType: 'one_way' as const, passengers: 2, fromAirport: false, departureAt: '2027-06-20T09:00', departureFlight: 'AA4321' }
    expect((await ask(2, { items: [home] })).fullyCoveredByGift).toBe(true)
    bookingRow(a).paid_at = new Date(Date.now() - 11 * 60_000).toISOString()
    expect((await ask(2)).fullyCoveredByGift).toBe(true)
    expect(claims()).toBe(5)
  })

  it('when what the card has paid for cannot be read, nothing is taken on a guess', async () => {
    await covered()
    db.failSelect = (t) => t === 'gift_cards'
    const res = await post(order(2, { giftCode: CODE }))
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe(PAYMENT_STATE_UNKNOWN)
    expect(claims()).toBe(1)
    expect(db.tables.bookings).toHaveLength(1)
  })
})

// Dec 21 2026: Stripe answers the retry's key with its first answer, an intent that reads as payable and is dead.
describe('POST /api/transfers/checkout: trying again after the payment could not be attached', () => {
  it.each([1, 2, 3])('after %i failures in a row, the next tap is handed an intent that can be paid', async (times) => {
    let left = times
    db.failUpdate = (table, patch) => table === 'bookings' && 'stripe_payment_id' in patch && left-- > 0
    for (let i = 0; i < times; i++) expect((await post(order(2))).status).toBe(503)
    const data = await (await post(order(2))).json()
    expect(intentOf(data.bookingId).status).toBe('requires_payment_method')
    expect(data.clientSecret).toBe(intentOf(data.bookingId).client_secret)
    expect(payable()).toHaveLength(1)
    expect(db.tables.bookings).toHaveLength(1)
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

  // It used to let go of everything and answer 500. Stripe's word that the payment was canceled then ended the booking
  // between two taps, and the second was told the gift card could not be applied (Dec 21 2026).
  it('attach write errors: nothing is asked of the guest, the intent dies, and what the order holds waits for the next tap', async () => {
    db.failUpdate = (table, patch) => table === 'bookings' && 'stripe_payment_id' in patch
    const res = await post(body())
    const data = await res.json()
    expect([res.status, data.error, data.clientSecret]).toEqual([503, PAYMENT_STATE_UNKNOWN, undefined])
    expect(Array.from(db.intents.values()).map((p) => p.status)).toEqual(['canceled'])
    expect([redemption(data.bookingId)?.status, db.released]).toEqual(['reserved', []])
    db.failUpdate = null
    expect(await (await post(body())).json()).toMatchObject({ bookingId: data.bookingId, giftAmount: Number(redemption(data.bookingId)?.amount), clientSecret: expect.any(String) })
    expect(payable()).toHaveLength(1)
  })

  it('Stripe made it and the answer was lost, and the gift card has another balance at the next tap: not refused for a day', async () => {
    db.onCreate = () => { db.onCreate = null; throw new Error('socket hang up') }
    expect((await post(body())).status).toBe(500)
    db.giftBalanceCents = 2000
    const data = await (await post(body())).json()
    expect(data).toMatchObject({ giftAmount: 20, clientSecret: expect.any(String) })
    expect(intentOf(data.bookingId).amount).toBe(Math.round(data.amountDue * 100))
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

// Found by an independent review, Dec 21 2026: an order changed after its payment could be sold a second time. Each of
// these ends with one payable intent at most, and none at all when nobody can say whether the first was paid.
describe('POST /api/transfers/checkout: an earlier order nobody has heard the end of', () => {
  const first = async () => String((await (await post(order(2))).json()).bookingId)
  const rest = (a: string) => (db.tables.bookings ?? []).filter((r) => r.id !== a).map((r) => r.status)

  it('paid at Stripe, the webhook not in yet, and the email corrected since: the proof says it is theirs, and Stripe that it is paid', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key'
    const a = await first()
    intentOf(a).status = 'succeeded'
    const changed = order(3, { customer: { ...customer, email: 'guest.fixed@example.com' }, supersedeBookingId: a })
    const data = await (await post(changed, `${PROOF_COOKIE}=${bookingProof(a)}`)).json()
    expect(data).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect([payable().length, rest(a)]).toEqual([0, ['canceled']])
  })

  it('Stripe cannot be asked: no second payment on a guess, and the next tap goes through', async () => {
    const a = await first()
    db.stripeDown = true
    const res = await post(order(3, { supersedeBookingId: a }))
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe(PAYMENT_STATE_UNKNOWN)
    // The first is left as it was, and nothing was made ready beside it.
    expect([bookingRow(a).status, payable().length, rest(a)]).toEqual(['pending', 1, ['canceled']])
    db.stripeDown = false
    const again = await (await post(order(3, { supersedeBookingId: a }))).json()
    expect(again.clientSecret).toBeTruthy()
    expect([bookingRow(a).status, intentOf(a).status, payable().length]).toEqual(['canceled', 'canceled', 1])
  })

  it('it cannot be read: the same', async () => {
    const a = await first()
    db.failSelect = (t) => t === 'bookings' && (db.tables.bookings ?? []).length > 1
    expect((await post(order(3, { supersedeBookingId: a }))).status).toBe(503)
    expect(payable()).toHaveLength(1)
  })

  it('paid in the moment between: another request settles it as this one ends it', async () => {
    const a = await first()
    bookingRow(a).stripe_payment_id = null
    db.failUpdate = (t, patch) => { if (t === 'bookings' && patch.status === 'canceled' && bookingRow(a).status === 'pending') bookingRow(a).status = 'paid'; return false }
    expect(await (await post(order(3, { supersedeBookingId: a }))).json()).toMatchObject({ alreadyPaid: true, bookingId: a })
  })

  it('a declined checkout of this very order that Stripe cannot vouch for stands in the way as well', async () => {
    const a = await first()
    bookingRow(a).status = 'failed'
    db.stripeDown = true
    expect((await post(order(2))).status).toBe(503)
    db.stripeDown = false
    // It had gone through after all: a late decline landed first.
    intentOf(a).status = 'succeeded'
    expect(await (await post(order(2))).json()).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect(payable()).toEqual([])
  })

  it('its lines could not be written, but a second tap has had it paid for since: the booking stays', async () => {
    let id = ''
    db.itemsFail = (bookingId) => { id = bookingId; Object.assign(bookingRow(bookingId), { status: 'paid', stripe_payment_id: 'pi_other_tap' }) }
    expect((await post(order(2))).status).toBe(500)
    // It was deleted by its number alone: money taken, and no booking for it.
    expect(bookingRow(id)?.status).toBe('paid')
    db.itemsFail = (bookingId) => { id = bookingId }
    db.tables.bookings.length = 0
    expect((await post(order(2))).status).toBe(500)
    expect(bookingRow(id)).toBeUndefined()
  })
})

/**
 * Every answer these routes act on comes from a database that can fail to give one. Taken for "there is nothing there",
 * it forgot the gift card a booking was holding, asked for the whole price of a trip already paid for, and told a guest
 * their reward was in use somewhere else (Dec 21 2026).
 */
describe('POST /api/transfers/checkout: a question the database does not answer', () => {
  const GIFT = 'MAPL-GIFT-0001'
  type Silent = (table: string, cols: string) => boolean
  const holds: Silent = (t, cols) => t === 'bookings' && cols.includes('gift_card_id')
  const ledger: Silent = (t, cols) => t === 'gift_card_redemptions' && cols === 'amount'
  const status: Silent = (t, cols) => t === 'bookings' && cols === 'status'
  const twin: Silent = (t, cols) => t === 'bookings' && cols === 'id, paid_at'

  it.each([['what this booking holds', holds], ['what its gift card holds', ledger], ['whether it is paid, just before its payment is made ready', status]] as const)(
    '%s: nothing is charged and nothing let go, and the next tap finds it all as it was', async (_label, silent) => {
      db.giftBalanceCents = 1000
      const first = await (await post(order(2, { giftCode: GIFT }))).json()
      expect(first).toMatchObject({ clientSecret: expect.any(String), giftAmount: 10 })
      db.failSelect = silent
      const res = await post(order(2, { giftCode: GIFT }))
      const said = await res.json()
      expect([res.status, said.error, said.giftCode, said.clientSecret]).toEqual([503, PAYMENT_STATE_UNKNOWN, undefined, undefined])
      expect(bookingRow(first.bookingId)).toMatchObject({ status: 'pending', gift_card_id: 'gc_1', gift_card_amount: 10 })
      expect([db.released, payable().length, redemption(first.bookingId)?.status]).toEqual([[], 1, 'reserved'])
      db.failSelect = null
      const { clientSecret, bookingId, amountDue } = first
      expect(await (await post(order(2, { giftCode: GIFT }))).json()).toMatchObject({ clientSecret, bookingId, amountDue })
    })

  it('one blip is asked about once more, and the guest never knows', async () => {
    db.giftBalanceCents = 1000
    const first = await (await post(order(2, { giftCode: GIFT }))).json()
    for (const silent of [holds, ledger, status]) {
      let left = 1
      db.failSelect = (t, cols) => silent(t, cols) && left-- > 0
      expect(await (await post(order(2, { giftCode: GIFT }))).json()).toMatchObject({ clientSecret: first.clientSecret, amountDue: first.amountDue })
      expect(left).toBeLessThan(1)
    }
  })

  it('the gift card is refused and nobody can say whether this trip is paid: the card is not blamed for it', async () => {
    // `giftCode` makes the page drop the code and ask for the whole price, of a trip that may be paid for already.
    for (const silent of [status, twin]) {
      db.failSelect = silent
      const res = await post(order(2, { giftCode: GIFT }))
      const said = await res.json()
      expect([res.status, said.error, said.giftCode]).toEqual([503, PAYMENT_STATE_UNKNOWN, undefined])
      expect(db.intents.size).toBe(0)
      // Answered, the card is what is wrong, and says so.
      db.failSelect = null
      expect(await (await post(order(2, { giftCode: GIFT }))).json()).toMatchObject({ giftCode: true })
    }
  })

  it('the order was ended while the gift card was asked about: the card is not blamed, and the page keeps the code', async () => {
    db.giftSays = 'ended'
    const res = await post(order(2, { giftCode: GIFT }))
    const said = await res.json()
    expect([res.status, said.giftCode, said.error]).toEqual([503, undefined, 'Could not apply that gift card. Please try again.'])
    db.giftSays = null
    db.giftBalanceCents = 1000
    expect(await (await post(order(2, { giftCode: GIFT }))).json()).toMatchObject({ giftAmount: 10, clientSecret: expect.any(String) })
  })

  it('it stopped waiting while its payment was made ready, and nobody can say why: never "please start a new one"', async () => {
    db.giftBalanceCents = 1000
    db.onCreate = (pi) => { bookingRow(pi.metadata.booking_id).status = 'paid'; db.failSelect = (t, cols) => t === 'bookings' && cols === 'status, stripe_payment_id' }
    const res = await post(order(2, { giftCode: GIFT }))
    expect([res.status, (await res.json()).error]).toEqual([503, PAYMENT_STATE_UNKNOWN])
    // It is paid for: its gift value stays spent, and the payment made ready beside it is dead.
    expect([db.released, payable().length]).toEqual([[], 0])
  })
})

describe('POST /api/transfers/checkout: a gift card and a database that does not answer', () => {
  const GIFT = 'MAPL-ACDE-FHJK'

  it('while it is being held: nothing is said against the card, so the page keeps the code', async () => {
    db.giftBalanceCents = 100_000
    db.giftSays = 'again'
    const res = await post(order(2, { giftCode: GIFT }))
    const data = await res.json()
    expect(res.status).toBe(503)
    // `giftCode` makes the page drop the code, and the next tap then pays the full price.
    expect(data.giftCode).toBeUndefined()
    expect(data.error).toContain('Please try again')
    expect(db.intents.size).toBe(0)
  })

  it('while it is paying for the whole trip: it may be paid, so nothing is handed back and nothing else is charged', async () => {
    db.giftBalanceCents = 100_000
    db.giftSays = 'unknown'
    const res = await post(order(2, { giftCode: GIFT }))
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe(PAYMENT_STATE_UNKNOWN)
    // The value was let go here, on a booking that had been paid: a trip for nothing.
    expect(db.released).toEqual([])
    expect(db.intents.size).toBe(0)
    db.giftSays = null
    expect(await (await post(order(2, { giftCode: GIFT }))).json()).toMatchObject({ fullyCoveredByGift: true })
  })

  it('settled by another tap meanwhile, it is that booking; ended by one, the value goes back', async () => {
    db.giftBalanceCents = 100_000
    db.giftSays = 'already'
    expect(await (await post(order(2, { giftCode: GIFT }))).json()).toMatchObject({ fullyCoveredByGift: true, alreadyPaid: true })
    expect(db.released).toEqual([])
    db.giftSays = 'closed'
    expect((await post(order(3, { giftCode: GIFT }))).status).toBe(409)
    expect(db.released).toHaveLength(1)
  })
})
