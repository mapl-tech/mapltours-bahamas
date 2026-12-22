import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { priceTourCart } from '@/lib/checkout-pricing'
import { areaPickups } from '@/lib/area-pickups'
import { PICKUP_PLACES } from '@/components/checkout/one-page/pickup-places'
import type { TourZone } from '@/lib/tour-zones'
import { PAUSED_TOURS } from '@/lib/tour-pause'
import { bookingProof } from '@/lib/confirm-proof-server'
import { PROOF_COOKIE } from '@/lib/confirm-proof'
import { PAYMENT_STATE_UNKNOWN } from '@/lib/already-paid'
import { CONTACT_EMAIL, SITE_HOST } from '@/lib/region'
// vi.mock calls are hoisted above this import by vitest, so the handler loads over the fakes.
import { POST } from '@/app/api/checkout/route'

/**
 * Drives the real tour checkout handler over a small STATEFUL fake of
 * PostgREST and Stripe (adapted from the batch review's reward-conflict
 * probe), so the branches that only matter across two requests actually run:
 * the waiver refusal and stamp, the reward reservation against an edited
 * cart, supersede of a pending / declined / already-canceled row, and the
 * verified attach losing its row while the intent was being minted.
 *
 * The fake keeps real row state: the pending (cart_hash, booking_type)
 * unique index answers 23505, conditional updates only touch matching rows,
 * and Stripe refuses to cancel an intent that is canceled, processing or
 * succeeded, exactly the cases the route has to route on.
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
  user: null as { id: string } | null,
  hasWaiver: true,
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
      update: async (id: string, p: { amount?: number; metadata?: Record<string, string> }) => {
        const pi = db.intents.get(id)
        if (!pi) throw missing(id)
        if (!PAYABLE.includes(pi.status)) throw new StripeError(`cannot update a PaymentIntent in status ${pi.status}`)
        if (p.amount != null) pi.amount = p.amount
        for (const [k, v] of Object.entries(p.metadata ?? {})) {
          if (v === '') delete pi.metadata[k]
          else pi.metadata[k] = v
        }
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
// Which tours are paused (lib/tour-pause) is set per test here: the price pins
// below run every tour through the real route, a paused one included, so
// they keep holding while it is paused and the day it comes back. The pause
// itself is tested against the route in its own block at the end.
const pause = vi.hoisted(() => ({ ids: new Set<number>() }))
vi.mock('@/lib/tour-pause', async (orig) => ({
  ...(await orig<typeof import('@/lib/tour-pause')>()),
  isTourPaused: (id: number | null | undefined) => typeof id === 'number' && pause.ids.has(id),
}))

// Pickup regions. There is one (lib/tour-zones): every tour runs from Nassau
// and Paradise Island, and every place the checkout knows (the fare card's
// hotels, Nassau airport, the cruise port) is in it. The route still prices a tour sold
// from several regions, refuses a guest in a region a tour is not sold from,
// and refuses a place it knows that is in no region, so two regions are made
// up here, west and east of the real one, each with a lodge the pickup list
// knows, and one made-up lodge is in no region. Every real tour, hotel and
// place keeps its real region.
const MADE_UP = vi.hoisted(() => ({
  zones: ['test_west', 'nassau', 'test_east'],
  labels: { test_west: 'Test West Coast', test_east: 'Test East Coast' } as Record<string, string>,
  towns: { test_west: 'Test West', test_east: 'Test East' } as Record<string, string>,
  places: [
    { kind: 'hotel' as const, name: 'Test West Lodge', address: 'Made up for this test', zone: 'test_west' },
    { kind: 'hotel' as const, name: 'Test East Lodge', address: 'Made up for this test', zone: 'test_east' },
    { kind: 'hotel' as const, name: 'Test Lodge Outside Every Region', address: 'Made up for this test' },
  ],
}))
vi.mock('@/lib/tour-zones', async (orig) => {
  const real = await orig<typeof import('@/lib/tour-zones')>()
  return {
    ...real,
    TOUR_ZONES: MADE_UP.zones,
    TOUR_ZONE_LABEL: { ...real.TOUR_ZONE_LABEL, ...MADE_UP.labels },
    isTourZone: (v: unknown) => typeof v === 'string' && MADE_UP.zones.includes(v),
  }
})
vi.mock('@/lib/experiences', async (orig) => {
  const real = await orig<typeof import('@/lib/experiences')>()
  // The made-up regions' towns, for the sentences that say where a tour is booked (lib/experiences soldFromPhrase).
  Object.assign(real.ZONE_TOWN, MADE_UP.towns)
  return { ...real }
})
vi.mock('@/components/checkout/one-page/pickup-places', async (orig) => {
  const real = await orig<typeof import('@/components/checkout/one-page/pickup-places')>()
  return { ...real, PICKUP_PLACES: [...real.PICKUP_PLACES, ...MADE_UP.places] }
})

// Test cards, ids 901 and up, appended to the real catalogue (tours 201 to
// 203). The partner prices every tour for the party, from its one region
// (lib/tour-rates kind 'area'), so the other shapes the route prices have no
// real tour; these keep each of them on the real route:
const TEST_CARDS = vi.hoisted(() => {
  const card = (id: number, title: string, duration: string, pricing: Record<string, unknown>) => ({
    id, title, duration, pricing,
    destination: 'Nassau', parish: 'New Providence', rating: 0, reviews: 0, category: 'Adventure', creator: 'mapltours', followers: '',
    gradient: 'linear-gradient(170deg, #003B5C 0%, #006994 52%, #00B4D8 100%)', emoji: '🧪', image: '', video: '',
    description: 'A test card.', tags: [], kind: 'single', comments: [],
  })
  return [
    // A group tour priced by area (kind 'area', the shape of every real tour),
    // sold from three neighbouring regions, not one: a flat rate for a party
    // of 1 to 4 from each, $40 for each guest past 4.
    card(901, 'Group Day by Area (test)', '2 hrs', { mode: 'group', baseRate: 150, tierMax: 4, extraPerPerson: 40, zoneRates: { test_west: 190, nassau: 260, test_east: 150 } }),
    // A group tour with one price everywhere (kind 'group').
    card(902, 'Group Day, One Price (test)', 'Full day', { mode: 'group', baseRate: 300, tierMax: 4, extraPerPerson: 80 }),
    // A per-person tour priced by area in three regions, not one: $120 a head
    // from Nassau, $85 from Test West, $70 from Test East.
    card(903, 'River Raft by Area (test)', '3 hrs', { mode: 'per_person', baseRate: 70, tierMax: 12, extraPerPerson: 70, zoneRates: { test_west: 85, nassau: 120, test_east: 70 } }),
    // A per-person tour with one price everywhere (kind 'per_person'): $80 a
    // head for 1 to 4, $70 a head from 5.
    card(904, 'Jet Ski, One Price (test)', '2 hrs', { mode: 'per_person', baseRate: 80, tierMax: 4, extraPerPerson: 70 }),
    // Three short tours from Nassau at sites a drive apart (the drive table below).
    card(905, 'Short Stop A (test)', '2.5 hrs', { mode: 'per_person', baseRate: 50, tierMax: 12, extraPerPerson: 50, zoneRates: { nassau: 50 } }),
    card(906, 'Short Stop B (test)', '2.5 hrs', { mode: 'per_person', baseRate: 50, tierMax: 12, extraPerPerson: 50, zoneRates: { nassau: 50 } }),
    card(907, 'Short Stop C (test)', '2.5 hrs', { mode: 'per_person', baseRate: 50, tierMax: 12, extraPerPerson: 50, zoneRates: { nassau: 50 } }),
    // Per-person tours sold from Nassau only (kind 'area_person'), a shape no
    // real tour has today: $65, $55 and $180 a head.
    card(908, 'Walking Day (test)', '4 hrs', { mode: 'per_person', baseRate: 65, tierMax: 12, extraPerPerson: 65, zoneRates: { nassau: 65 } }),
    card(909, 'Snorkel Morning (test)', '4 hrs', { mode: 'per_person', baseRate: 55, tierMax: 12, extraPerPerson: 55, zoneRates: { nassau: 55 } }),
    card(910, 'Boat Day (test)', '4 hrs', { mode: 'per_person', baseRate: 180, tierMax: 12, extraPerPerson: 180, zoneRates: { nassau: 180 } }),
  ]
})
vi.mock('@/lib/catalogue', async (orig) => ({
  CATALOG: [...(await orig<typeof import('@/lib/catalogue')>()).CATALOG, ...TEST_CARDS],
}))

// The drive table, for the three short test tours only. Every real tour is
// measured from its region's town (lib/drive-points), so two tours of one
// region are no drive apart, and a cart's tours are all in the guest's one
// region: no real cart has a drive between its tours. These put stop A 20
// minutes from B and 10 from C, and B 30 from C. Every real point keeps its
// real figure (lib/drive-times.json).
const drive = vi.hoisted(() => ({
  points: { 905: 'test:A', 906: 'test:B', 907: 'test:C' } as Record<number, string>,
  minutes: { 'test:A|test:B': 20, 'test:B|test:C': 30, 'test:A|test:C': 10 } as Record<string, number>,
}))
vi.mock('@/lib/drive-times', async (orig) => {
  const real = await orig<typeof import('@/lib/drive-times')>()
  return {
    ...real,
    tourPoint: (t: { id: number; destination: string }) => drive.points[t.id] ?? real.tourPoint(t),
    minutesBetween: (a: string | null, b: string | null) => {
      const pair = [String(a), String(b)].sort().join('|')
      return pair in drive.minutes ? drive.minutes[pair] : real.minutesBetween(a, b)
    },
  }
})
vi.mock('@/lib/checkout-schema', () => ({
  assertCheckoutSchema: async () => ({ hasAttribution: false, hasPickupTime: false, hasCoupon: true, hasWaiver: db.hasWaiver }),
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
    db.tables.booking_items = [...(db.tables.booking_items ?? []).filter((r) => r.booking_id !== bookingId), ...rows.map((r) => ({ ...r }))]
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

// ── a small stateful PostgREST fake ──
type Pred = (r: Row) => boolean
function atom(expr: string): Pred {
  const [col, op, ...rest] = expr.split('.')
  const raw = rest.join('.')
  const val = raw === 'null' ? null : raw
  if (op === 'eq') return (r) => String(r[col]) === String(val)
  if (op === 'is') return (r) => (r[col] ?? null) === val
  throw new Error(`fake PostgREST: unsupported op ${op}`)
}
function splitTop(s: string): string[] {
  const out: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of s) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) {
      out.push(cur)
      cur = ''
    } else cur += ch
  }
  if (cur) out.push(cur)
  return out
}
function orExpr(s: string): Pred {
  const parts = splitTop(s).map((p) => (p.startsWith('and(') ? andExpr(p.slice(4, -1)) : atom(p)))
  return (r) => parts.some((p) => p(r))
}
function andExpr(s: string): Pred {
  const parts = splitTop(s).map((p) => (p.startsWith('or(') ? orExpr(p.slice(3, -1)) : atom(p)))
  return (r) => parts.every((p) => p(r))
}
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
    const withEmbed = cols.includes('bookings!')
      ? hit.map((r) => ({ ...r, bookings: (db.tables.bookings ?? []).find((b) => b.id === r.used_on_booking_id) ?? null }))
      : cols.includes('booking_items(')
        ? hit.map((r) => ({ ...r, booking_items: (db.tables.booking_items ?? []).filter((i) => i.booking_id === r.id) }))
        : hit
    return { data: withEmbed, error: null }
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
    or: ch((s: string) => { preds.push(orExpr(s)) }),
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
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: db.user } }) },
    from: (t: string) => builder(t),
  }),
}))

// ── fixtures ──
const DATE = '2027-06-15'
// Test tour 908 (Walking Day, $65 a head) is sold per person from the Nassau &
// Paradise Island region only: a Cable Beach hotel prices it from the nassau
// zone, here and in the route. The page sends no pickupArea for a hotel it
// knows.
const TOUR = 908
const cart = (travelers: number) => [{ id: TOUR, title: 'x', destination: 'x', travelers, date: DATE, price: 0 }]
const total = (travelers: number, pct = 0) =>
  priceTourCart([{ id: TOUR, travelers, date: DATE }], {}, { rewardPercent: pct, zone: 'nassau' }).total
const cents = (usd: number) => Math.round(usd * 100)
/** The real region and the two made up above. To TypeScript only the real one is a TourZone. */
type Region = 'test_west' | 'nassau' | 'test_east'
const zone = (r: Region) => r as TourZone
// A place the checkout knows in each region (lib/area-pickups): a hotel on the
// fare card in the real one, a made-up lodge in each made-up one, and a
// made-up lodge in none. The route works the zone out from the name
// (lib/tour-zone-of).
const HOTEL: Record<Region, string> = {
  test_west: 'Test West Lodge',
  nassau: 'Grand Hyatt Baha Mar',
  test_east: 'Test East Lodge',
}
const OUTSIDE = 'Test Lodge Outside Every Region'
// A resort on another island (Great Exuma), where no tour picks up: no list
// knows it, so the guest types it, and the page's "Another island of The
// Bahamas" sends no area.
const OFF_THE_ISLAND = 'Sandals Emerald Bay, Great Exuma'
const customer = { email: 'guest@example.com', firstName: 'Guest', lastName: 'Example', phone: '+1 555 0100', pickup: HOTEL.nassau }

const bookingRow = (id: string) => (db.tables.bookings ?? []).find((b) => b.id === id)!
const intentOf = (bookingId: string) => db.intents.get(String(bookingRow(bookingId).stripe_payment_id))!
const reward = () => db.tables.user_rewards[0]
const redemption = (bookingId: string) => (db.tables.gift_card_redemptions ?? []).find((r) => r.booking_id === bookingId)

function post(body: Record<string, unknown>, cookie?: string) {
  return POST(new NextRequest('http://localhost/api/checkout', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  }))
}
/** The payment went through and the webhook landed. */
const settle = (bookingId: string) => { intentOf(bookingId).status = 'succeeded'; bookingRow(bookingId).status = 'paid' }
const payable = () => Array.from(db.intents.values()).filter((p) => p.status === 'requires_payment_method')

beforeEach(() => {
  db.tables = {
    user_rewards: [{ id: 'r1', user_id: 'u1', percent: 5, status: 'available', used_on_booking_id: null, created_at: '2026-09-01T00:00:00Z' }],
  }
  db.seq = 0
  db.intents.clear()
  db.idem.clear()
  db.canceled = []
  db.released = []
  db.user = null
  db.hasWaiver = true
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
})

describe('POST /api/checkout: the liability waiver', () => {
  it('refuses a request that carries the waiver unticked, before any row or intent exists', async () => {
    for (const waiverAccepted of [false, 'true', null]) {
      const res = await post({ amount: total(2), items: cart(2), customer, waiverAccepted })
      expect(res.status).toBe(400)
      expect((await res.json()).error).toMatch(/participation waiver/)
    }
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
  })

  it('stamps waiver_accepted_at on the booking when the guest ticked it', async () => {
    const before = Date.now()
    const res = await post({ amount: total(2), items: cart(2), customer, waiverAccepted: true })
    const data = await res.json()
    expect(res.status).toBe(200)
    const stamp = bookingRow(data.bookingId).waiver_accepted_at as string
    expect(typeof stamp).toBe('string')
    expect(Date.parse(stamp)).toBeGreaterThanOrEqual(before - 1000)
  })

  it('lets the quiet save through unstamped, then stamps the same row when Pay sends the tick', async () => {
    const save = await post({ amount: total(2), items: cart(2), customer })
    const saved = await save.json()
    expect(save.status).toBe(200)
    expect(bookingRow(saved.bookingId).waiver_accepted_at).toBeUndefined()

    const pay = await post({ amount: total(2), items: cart(2), customer, waiverAccepted: true })
    const paid = await pay.json()
    expect(pay.status).toBe(200)
    expect(paid.bookingId).toBe(saved.bookingId) // same cart, same pending row
    expect(paid.clientSecret).toBe(saved.clientSecret) // and the same intent
    expect(typeof bookingRow(saved.bookingId).waiver_accepted_at).toBe('string')
    expect(db.tables.bookings).toHaveLength(1)
    expect(db.intents.size).toBe(1)
  })

  it('skips the stamp, rather than failing, when the column is not deployed yet', async () => {
    db.hasWaiver = false
    const res = await post({ amount: total(2), items: cart(2), customer, waiverAccepted: true })
    expect(res.status).toBe(200)
    expect(bookingRow((await res.json()).bookingId).waiver_accepted_at).toBeUndefined()
  })
})

// Dec 12 2026: the Stripe account is shared with MAPL Tours Jamaica, so its
// Dashboard lists both sites' payments side by side (lib/payment-labels).
describe('POST /api/checkout: the intent says which site and booking it is for', () => {
  it('carries the site and a description naming the brand and the booking ref, and asks Stripe for no receipt', async () => {
    const res = await post({ amount: total(2), items: cart(2), customer, waiverAccepted: true })
    const data = await res.json()
    expect(res.status).toBe(200)
    const pi = intentOf(data.bookingId)
    expect(pi.metadata).toMatchObject({ site: SITE_HOST, booking_id: data.bookingId, booking_type: 'tour' })
    expect(pi.description).toBe(`MAPL Tours Bahamas MAPL-${String(data.bookingId).slice(0, 8).toUpperCase()}`)
    expect(pi.statement_descriptor_suffix).toBe('BAHAMAS')
    expect(pi.receipt_email).toBeUndefined()
  })
})

describe('POST /api/checkout: a signed-in guest edits the cart after the quiet save', () => {
  beforeEach(() => { db.user = { id: 'u1' } })

  it('without supersedeBookingId answers 409 rewardConflict and takes the reward from nobody', async () => {
    const a = await post({ amount: total(2, 5), items: cart(2), customer, applyReward: true })
    const aj = await a.json()
    expect(a.status).toBe(200)
    expect(reward()).toMatchObject({ status: 'reserved', used_on_booking_id: aj.bookingId })

    const b = await post({ amount: total(3, 5), items: cart(3), customer, applyReward: true, waiverAccepted: true })
    const bj = await b.json()
    expect(b.status).toBe(409)
    expect(bj.rewardConflict).toBe(true)
    expect(bj.bookingId).toBeTruthy()
    expect(bj.bookingId).not.toBe(aj.bookingId)
    // The quiet-save row keeps its reservation and its live intent; the new
    // row got no intent and no hold; nothing was handed back from anyone.
    expect(reward()).toMatchObject({ status: 'reserved', used_on_booking_id: aj.bookingId })
    expect(bookingRow(aj.bookingId).status).toBe('pending')
    expect(intentOf(aj.bookingId).status).toBe('requires_payment_method')
    expect(bookingRow(bj.bookingId).stripe_payment_id).toBeUndefined()
    expect(db.intents.size).toBe(1)
    expect(db.canceled).toEqual([])
    expect(db.released).toEqual([])
  })

  it('with supersedeBookingId moves the reward to the new booking and charges the discounted amount', async () => {
    const a = await post({ amount: total(2, 5), items: cart(2), customer, applyReward: true })
    const aj = await a.json()
    const b = await post({
      amount: total(3, 5), items: cart(3), customer, applyReward: true, waiverAccepted: true, supersedeBookingId: aj.bookingId,
    })
    const bj = await b.json()
    expect(b.status).toBe(200)
    expect(total(3, 5)).toBeLessThan(total(3))
    expect(bj.amountDue).toBeCloseTo(total(3, 5), 2)
    expect(intentOf(bj.bookingId).amount).toBe(cents(total(3, 5)))
    expect(intentOf(bj.bookingId).metadata.reward_id).toBe('r1')
    expect(reward()).toMatchObject({ status: 'reserved', used_on_booking_id: bj.bookingId })
    // The abandoned row and its intent are dead, and its gift claim was handed back.
    expect(bookingRow(aj.bookingId).status).toBe('canceled')
    expect(intentOf(aj.bookingId).status).toBe('canceled')
    expect(db.released).toContain(aj.bookingId)
  })

  it('treats a superseded intent that is ALREADY canceled as dead: the row dies and the reward moves', async () => {
    const a = await post({ amount: total(2, 5), items: cart(2), customer, applyReward: true })
    const aj = await a.json()
    // Canceled out of band (another tab, the stale sweep); its webhook has not landed.
    intentOf(aj.bookingId).status = 'canceled'

    const b = await post({
      amount: total(3, 5), items: cart(3), customer, applyReward: true, waiverAccepted: true, supersedeBookingId: aj.bookingId,
    })
    const bj = await b.json()
    expect(b.status).toBe(200)
    expect(bj.rewardConflict).toBeUndefined()
    expect(bj.amountDue).toBeCloseTo(total(3, 5), 2)
    expect(bookingRow(aj.bookingId).status).toBe('canceled')
    expect(db.released).toContain(aj.bookingId)
    expect(reward()).toMatchObject({ status: 'reserved', used_on_booking_id: bj.bookingId })
  })
})

describe('POST /api/checkout: supersedeBookingId', () => {
  it('cancels a superseded PENDING row and its intent, and hands its gift claim back', async () => {
    db.giftBalanceCents = 5000
    const a = await post({ amount: total(2), items: cart(2), customer, giftCode: 'MAPL-GIFT-0001' })
    const aj = await a.json()
    expect(a.status).toBe(200)
    expect(redemption(aj.bookingId)?.status).toBe('reserved')

    const b = await post({ amount: total(3), items: cart(3), customer, giftCode: 'MAPL-GIFT-0001', waiverAccepted: true, supersedeBookingId: aj.bookingId })
    const bj = await b.json()
    expect(b.status).toBe(200)
    expect(bookingRow(aj.bookingId).status).toBe('canceled')
    expect(intentOf(aj.bookingId).status).toBe('canceled')
    expect(redemption(aj.bookingId)?.status).toBe('released')
    // The same card is then drawn afresh for the edited cart.
    expect(redemption(bj.bookingId)?.status).toBe('reserved')
    expect(intentOf(bj.bookingId).amount).toBe(cents(total(3)) - 5000)
  })

  it('cancels a superseded FAILED (declined) row too: its intent was still payable', async () => {
    const a = await post({ amount: total(2), items: cart(2), customer })
    const aj = await a.json()
    bookingRow(aj.bookingId).status = 'failed' // the payment_failed webhook

    const b = await post({ amount: total(3), items: cart(3), customer, waiverAccepted: true, supersedeBookingId: aj.bookingId })
    expect(b.status).toBe(200)
    expect(bookingRow(aj.bookingId).status).toBe('canceled')
    expect(intentOf(aj.bookingId).status).toBe('canceled')
    expect(db.released).toContain(aj.bookingId)
  })

  it('treats an already-canceled intent as dead and returns the gift claim', async () => {
    db.giftBalanceCents = 5000
    const a = await post({ amount: total(2), items: cart(2), customer, giftCode: 'MAPL-GIFT-0001' })
    const aj = await a.json()
    intentOf(aj.bookingId).status = 'canceled'

    const b = await post({ amount: total(3), items: cart(3), customer, waiverAccepted: true, supersedeBookingId: aj.bookingId })
    expect(b.status).toBe(200)
    expect(bookingRow(aj.bookingId).status).toBe('canceled')
    expect(redemption(aj.bookingId)?.status).toBe('released')
  })

  it('refuses a second intent when the superseded one has already succeeded', async () => {
    const a = await post({ amount: total(2), items: cart(2), customer })
    const aj = await a.json()
    intentOf(aj.bookingId).status = 'succeeded' // paid, webhook not landed yet

    const b = await post({ amount: total(3), items: cart(3), customer, waiverAccepted: true, supersedeBookingId: aj.bookingId })
    const bj = await b.json()
    expect(b.status).toBe(200)
    expect(bj).toMatchObject({ alreadyPaid: true, bookingId: aj.bookingId })
    expect(db.intents.size).toBe(1) // no second intent
    expect(bookingRow(aj.bookingId).status).toBe('pending') // left for its own webhook
    const fresh = (db.tables.bookings ?? []).find((r) => r.id !== aj.bookingId)!
    expect(fresh.status).toBe('canceled')
    // Whatever the new row may hold goes back; the paid one keeps its own.
    expect(db.released).not.toContain(aj.bookingId)
  })

  it('never touches a row that belongs to a different guest', async () => {
    const a = await post({ amount: total(2), items: cart(2), customer })
    const aj = await a.json()
    const b = await post({
      amount: total(3), items: cart(3), customer: { ...customer, email: 'someone.else@example.com' }, waiverAccepted: true, supersedeBookingId: aj.bookingId,
    })
    expect(b.status).toBe(200)
    expect(bookingRow(aj.bookingId).status).toBe('pending')
    expect(intentOf(aj.bookingId).status).toBe('requires_payment_method')
    expect(db.released).not.toContain(aj.bookingId)
  })
})

const order = (travelers: number, extra: Record<string, unknown> = {}) => ({ amount: total(travelers), items: cart(travelers), customer, waiverAccepted: true, ...extra })

// Found by an independent review, Dec 21 2026: an order changed after its payment could be sold a second time. Each of
// these ends with one payable intent at most, and none at all when nobody can say whether the first was paid.
describe('POST /api/checkout: an earlier order nobody has heard the end of', () => {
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
describe('POST /api/checkout: a question the database does not answer', () => {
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

  describe('about a reward', () => {
    beforeEach(() => { db.user = { id: 'u1' } })
    const cartOf = (n: number) => ({ amount: total(n, 5), items: cart(n), customer, applyReward: true, waiverAccepted: true })
    /** The reward is held by a cart they left behind on another device, which this one may take it from. */
    const leftBehind = async () => {
      const a = String((await (await post(cartOf(2))).json()).bookingId)
      bookingRow(a).created_at = new Date(Date.now() - 45 * 60_000).toISOString()
      expect(reward()).toMatchObject({ status: 'reserved', used_on_booking_id: a })
    }
    /** The nth write to the rewards from here on, and every one after it, is not taken. */
    const writesFrom = (n: number) => { let seen = 0; db.failUpdate = (t) => t === 'user_rewards' && ++seen >= n }

    it.each([
      ['who holds it', () => { db.failSelect = (t, cols) => t === 'user_rewards' && cols.startsWith('used_on_booking_id') }],
      ['whether it could be taken over', () => writesFrom(3)],
      ['whether the cart left behind could be ended', () => { db.failUpdate = (t, patch) => t === 'bookings' && patch.status === 'canceled' }],
    ] as const)('%s: never "already in use on another checkout", which takes it off and asks for the full price', async (_label, silence) => {
      await leftBehind()
      silence()
      const res = await post(cartOf(3))
      const said = await res.json()
      expect([res.status, said.rewardConflict, said.error]).toEqual([503, undefined, 'Could not apply your reward just now. Please try again.'])
      db.failSelect = null
      db.failUpdate = null
      const again = await (await post(cartOf(3))).json()
      expect(again.amountDue).toBeCloseTo(total(3, 5), 2)
      expect(reward()).toMatchObject({ status: 'reserved', used_on_booking_id: again.bookingId })
    })

    it('whether they have one: a page that took it off the price is asked to try again, and one that did not goes on', async () => {
      db.failSelect = (t) => t === 'user_rewards'
      const res = await post(cartOf(2))
      expect([res.status, (await res.json()).error]).toEqual([503, 'Could not check your reward just now. Please try again in a moment.'])
      expect([db.tables.bookings?.length ?? 0, db.intents.size]).toEqual([0, 0])
      expect(await (await post(order(2))).json()).toMatchObject({ clientSecret: expect.any(String) })
    })

    it('whether a second tap is paying with the gift card: the reward it is priced with is kept for it', async () => {
      db.giftSays = 'again'
      db.failSelect = (t, cols) => t === 'gift_card_redemptions' && cols === 'id'
      expect((await post({ ...cartOf(2), giftCode: GIFT })).status).toBe(503)
      expect(reward().status).toBe('reserved')
    })
  })
})

describe('POST /api/checkout: a gift card and a database that does not answer', () => {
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

// Dec 17 2026: the twin of the ride route's block of the same name. A browser that lost Stripe's answer to a payment that
// went through asked again, naming the booking it held, and the route minted a second intent for a trip already paid.
/**
 * The page never heard about an order it sent, and names it by the name it gave it (lib/already-paid unheardBookings).
 * Found by an independent review, Dec 21 2026: past ten minutes, after a reload, or with the email corrected, the trip was
 * sold again; and one still unpaid sat on the guest's gift card for half an hour, "already been used up".
 */
describe('POST /api/checkout: an order the page never heard about, by the name it gave it', () => {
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
describe('POST /api/checkout: a request the page has moved on from wakes up late', () => {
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
  const REWARD = { user_rewards: [{ id: 'r1', user_id: 'u1', percent: 5, status: 'available', used_on_booking_id: null, created_at: '2026-09-01T00:00:00Z' }] }
  const old = { ...customer, pickup: 'British Colonial Nassau', phone: '+1 555 0999' }

  it.each([true, false])('the corrected hotel stays on the booking, wherever it was held (paid for by then: %s)', async (pays) => {
    let at = 1
    for (; ; at++) {
      fresh()
      let kept = ''
      const late = await heldAt(at, order(2, { customer: old, attempt: N1 }), async () => {
        const now = await (await post(order(2, { attempt: N2, unheard: [N1] }))).json()
        expect(now.clientSecret, `held at ${at}`).toBeTruthy()
        kept = String(now.bookingId)
        if (pays) settle(kept)
      })
      if (!late) break
      expect(bookingRow(kept), `held at ${at}`).toMatchObject({ status: pays ? 'paid' : 'pending', pickup: customer.pickup, phone: customer.phone, attempt_id: N2 })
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

  it('the guest keeps their reward on the order they paid for', async () => {
    db.user = { id: 'u1' }
    let at = 1
    for (; ; at++) {
      fresh(REWARD)
      let kept = ''
      const late = await heldAt(at, { ...order(2, { attempt: N1, applyReward: true }), amount: total(2, 5) }, async () => {
        const now = await (await post({ ...order(3, { attempt: N2, unheard: [N1], applyReward: true }), amount: total(3, 5) })).json()
        expect(now, `held at ${at}`).toMatchObject({ clientSecret: expect.any(String), amountDue: total(3, 5) })
        kept = String(now.bookingId)
      })
      if (!late) break
      expect(reward(), `held at ${at}`).toMatchObject({ status: 'reserved', used_on_booking_id: kept })
    }
    expect(at).toBeGreaterThan(9)
  })

  it('nor is a booking that was paid for in the moment between ever written over, by a page that gives no names', async () => {
    const a = await (await post(order(2))).json()
    db.before = ({ table, op }) => { if (table === 'bookings' && op === 'update') settle(a.bookingId) }
    const again = await (await post(order(2, { customer: old }))).json()
    expect(again).toMatchObject({ alreadyPaid: true, bookingId: a.bookingId })
    expect(bookingRow(a.bookingId)).toMatchObject({ status: 'paid', pickup: customer.pickup, phone: customer.phone })
  })
})

describe('POST /api/checkout: the page names a booking it has already paid for', () => {
  const trip = (travelers: number, extra: Record<string, unknown> = {}) => ({ amount: total(travelers), items: cart(travelers), customer, waiverAccepted: true, ...extra })
  const paidTrip = async () => {
    const aj = await (await post(trip(2))).json()
    settle(aj.bookingId)
    return String(aj.bookingId)
  }

  it('the same trip again: answered as paid, no second booking, no second intent', async () => {
    const a = await paidTrip()
    const res = await post(trip(2, { supersedeBookingId: a }))
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect(data.clientSecret).toBeUndefined()
    expect(db.intents.size).toBe(1)
    expect(db.tables.bookings).toHaveLength(1)
    expect(bookingRow(a).status).toBe('paid')
  })

  it('the quiet save arriving just after the payment leaves no unpaid twin to be emailed about', async () => {
    const a = await paidTrip()
    const { waiverAccepted: _tick, ...quiet } = trip(2, { supersedeBookingId: a })
    void _tick
    expect(await (await post(quiet)).json()).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect(db.tables.bookings).toHaveLength(1)
  })

  it('a trip changed after the lost answer: still paid once, and they are shown the one they paid for', async () => {
    const a = await paidTrip()
    expect(await (await post(trip(3, { supersedeBookingId: a }))).json()).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect(payable()).toEqual([])
  })

  it('asked before the codes are: a one-use code the first payment used up must not send them on at full price', async () => {
    const a = await paidTrip()
    expect((await (await post(trip(2, { couponCode: 'USEDUP5' }))).json()).couponCode).toBe(true)
    expect(await (await post(trip(2, { couponCode: 'USEDUP5', supersedeBookingId: a }))).json()).toMatchObject({ alreadyPaid: true, bookingId: a })
  })

  it('the webhook landing while the request is being answered: the row it made is dropped, nothing is payable', async () => {
    const aj = await (await post(trip(2))).json()
    intentOf(aj.bookingId).status = 'succeeded'
    const rows = db.tables.bookings
    const push = rows.push.bind(rows)
    rows.push = (...r: Row[]) => { bookingRow(aj.bookingId).status = 'paid'; return push(...r) }
    const data = await (await post(trip(3, { supersedeBookingId: aj.bookingId }))).json()
    expect(data).toMatchObject({ alreadyPaid: true, bookingId: aj.bookingId })
    expect(rows.filter((r) => r.id !== aj.bookingId).map((r) => r.status)).toEqual(['canceled'])
    expect(payable()).toEqual([])
  })

  it('an email corrected in between: the browser still holds the proof of the booking, so it is still theirs', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key' // what the proof is signed from
    const a = await paidTrip()
    const fixed = { ...customer, email: 'guest.fixed@example.com' }
    expect(await (await post(trip(2, { customer: fixed, supersedeBookingId: a }), `${PROOF_COOKIE}=${bookingProof(a)}`)).json()).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect(payable()).toEqual([])
  })

  it('another guest naming it, with neither the email nor the proof, books their own trip and learns nothing', async () => {
    const a = await paidTrip()
    const data = await (await post(trip(2, { customer: { ...customer, email: 'someone.else@example.com' }, supersedeBookingId: a }))).json()
    expect(data.alreadyPaid).toBeUndefined()
    expect(data.bookingId).not.toBe(a)
    expect(data.clientSecret).toBeTruthy()
  })

  it('a second trip booked on purpose, from a page of its own, names nothing and is sold as ever', async () => {
    const a = await paidTrip()
    const data = await (await post(trip(2))).json()
    expect(data.alreadyPaid).toBeUndefined()
    expect(data.bookingId).not.toBe(a)
    expect(payable()).toHaveLength(1)
  })

  it('when the named booking cannot be read, no money is taken on a guess', async () => {
    const a = await paidTrip()
    db.failSelect = (t) => t === 'bookings'
    const res = await post(trip(2, { supersedeBookingId: a }))
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe(PAYMENT_STATE_UNKNOWN)
    expect(db.intents.size).toBe(1)
    expect(db.tables.bookings).toHaveLength(1)
  })

  it('a refunded trip can be booked again from the same page', async () => {
    const a = await paidTrip()
    bookingRow(a).status = 'refunded'
    const data = await (await post(trip(2, { supersedeBookingId: a }))).json()
    expect(data.alreadyPaid).toBeUndefined()
    expect(data.clientSecret).toBeTruthy()
  })
})

// The same lost answer, with a gift card that covered the whole trip: it was settled inside the request whose answer
// never arrived, so the page has no booking to name, and the card it asks with again is now empty.
describe('POST /api/checkout: a trip a gift card has just settled, asked for again', () => {
  const covered = async () => {
    db.giftBalanceCents = 100_000
    const aj = await (await post({ amount: total(2), items: cart(2), customer, waiverAccepted: true, giftCode: 'MAPL-GIFT-0001' })).json()
    expect(aj.fullyCoveredByGift).toBe(true)
    db.giftBalanceCents = 0
    return String(aj.bookingId)
  }
  const again = (travelers: number) => post({ amount: total(travelers), items: cart(travelers), customer, waiverAccepted: true, giftCode: 'MAPL-GIFT-0001' })

  it('is answered with its confirmation, not with an empty card and the full price', async () => {
    const a = await covered()
    expect(await (await again(2)).json()).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect(db.intents.size).toBe(0)
    expect((db.tables.bookings ?? []).filter((r) => r.id !== a).map((r) => r.status)).toEqual(['canceled'])
  })

  it('a different trip, or the same one later, with the empty card: the card is what is wrong, as before', async () => {
    const a = await covered()
    expect(await (await again(3)).json()).toMatchObject({ giftCode: true })
    bookingRow(a).paid_at = new Date(Date.now() - 11 * 60_000).toISOString()
    expect(await (await again(2)).json()).toMatchObject({ giftCode: true })
  })
})

// Dec 21 2026. The block above empties the card by hand before asking again. A real card often has change left on it, and
// it is then not refused: it paid for the same trip a second time, with nothing on the screen to say so. Found by
// rehearsing the flow against a real database, and reproduced in a browser on both checkouts before the fix.
describe('POST /api/checkout: a gift card with change left on it, asked again for the trip it has just paid for', () => {
  const CODE = 'MAPL-ACDE-FHJK'
  const ask = (travelers: number, extra: Record<string, unknown> = {}) => post({ amount: total(travelers), items: cart(travelers), customer, waiverAccepted: true, giftCode: CODE, ...extra })
  const claims = () => (db.tables.gift_card_redemptions ?? []).length
  beforeEach(() => { db.giftBalanceCents = 100_000; db.tables.gift_cards = [{ id: 'gc_1', code: CODE }] })
  const covered = async (extra: Record<string, unknown> = {}) => {
    const aj = await (await ask(2, extra)).json()
    expect(aj.fullyCoveredByGift).toBe(true)
    return String(aj.bookingId)
  }

  it('is answered with its confirmation: one booking, one debit, nothing to pay', async () => {
    const a = await covered()
    const res = await ask(2)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect((db.tables.bookings ?? []).map((r) => [r.id, r.status])).toEqual([[a, 'paid']])
    expect(claims()).toBe(1)
    expect(db.intents.size).toBe(0)
  })

  it('typed another way, from a page with no code or email of the first: the card is the proof that it is theirs', async () => {
    const a = await covered()
    expect(await (await ask(2, { giftCode: ' mapl acde fhjk ', customer: { ...customer, email: 'guest.fixed@example.com' } })).json()).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect(claims()).toBe(1)
  })

  it('asked before the codes are: a one-use code the first booking used up must not send them on to pay again', async () => {
    const a = await covered()
    expect(await (await ask(2, { couponCode: 'USEDUP5' })).json()).toMatchObject({ alreadyPaid: true, bookingId: a })
  })

  it('settled while the second request was being answered: the row it made is dropped, and the card is not touched', async () => {
    // The first look finds nothing; the first request settles as the second one's row goes in.
    const a = await covered()
    bookingRow(a).status = 'pending'
    bookingRow(a).cart_hash = 'the first request, settling'
    const rows = db.tables.bookings
    const push = rows.push.bind(rows)
    rows.push = (...r: Row[]) => { bookingRow(a).status = 'paid'; return push(...r) }
    expect(await (await ask(2)).json()).toMatchObject({ alreadyPaid: true, bookingId: a })
    expect(rows.filter((r) => r.id !== a).map((r) => r.status)).toEqual(['canceled'])
    expect(claims()).toBe(1)
  })

  it('another trip on the same card is sold as ever: another party, another day, or the same one ten minutes on', async () => {
    const a = await covered()
    expect((await (await ask(3)).json()).fullyCoveredByGift).toBe(true)
    const day = [{ ...cart(2)[0], date: '2027-06-16' }]
    expect((await (await ask(2, { items: day })).json()).fullyCoveredByGift).toBe(true)
    bookingRow(a).paid_at = new Date(Date.now() - 11 * 60_000).toISOString()
    expect((await (await ask(2)).json()).fullyCoveredByGift).toBe(true)
    expect(claims()).toBe(4)
  })

  it('a refunded trip can be booked again with it', async () => {
    const a = await covered()
    bookingRow(a).status = 'refunded'
    expect((await (await ask(2)).json()).fullyCoveredByGift).toBe(true)
  })

  it('when what the card has paid for cannot be read, nothing is taken on a guess', async () => {
    await covered()
    db.failSelect = (t) => t === 'gift_cards'
    const res = await ask(2)
    expect(res.status).toBe(503)
    expect((await res.json()).error).toBe(PAYMENT_STATE_UNKNOWN)
    expect(claims()).toBe(1)
    expect(db.tables.bookings).toHaveLength(1)
  })
})

// Dec 21 2026. The attach fails, the intent is canceled and the guest is told to try again. Stripe answers the retry's key
// with its first answer, an intent that reads as payable and is dead.
describe('POST /api/checkout: trying again after the payment could not be attached', () => {
  const trip = () => post({ amount: total(2), items: cart(2), customer, waiverAccepted: true })
  it.each([1, 2, 3])('after %i failures in a row, the next tap is handed an intent that can be paid', async (times) => {
    let left = times
    db.failUpdate = (table, patch) => table === 'bookings' && 'stripe_payment_id' in patch && left-- > 0
    for (let i = 0; i < times; i++) expect((await trip()).status).toBe(503)
    const data = await (await trip()).json()
    expect(intentOf(data.bookingId).status).toBe('requires_payment_method')
    expect(data.clientSecret).toBe(intentOf(data.bookingId).client_secret)
    expect(payable()).toHaveLength(1)
    expect(db.tables.bookings).toHaveLength(1)
  })
})

describe('POST /api/checkout: declined twins of the same cart', () => {
  it('a fresh tab re-POSTing a declined cart cancels the old row and its still-payable intent', async () => {
    const a = await post({ amount: total(2), items: cart(2), customer, waiverAccepted: true })
    const aj = await a.json()
    bookingRow(aj.bookingId).status = 'failed' // declined; Stripe leaves the intent payable

    const b = await post({ amount: total(2), items: cart(2), customer, waiverAccepted: true })
    const bj = await b.json()
    expect(b.status).toBe(200)
    expect(bj.bookingId).not.toBe(aj.bookingId)
    expect(bookingRow(aj.bookingId).status).toBe('canceled')
    expect(intentOf(aj.bookingId).status).toBe('canceled')
    const payable = Array.from(db.intents.values()).filter((p) => p.status === 'requires_payment_method')
    expect(payable.map((p) => p.id)).toEqual([bookingRow(bj.bookingId).stripe_payment_id])
  })

  it('a twin whose intent has settled: answered as paid, no second payable intent (was a second charge)', async () => {
    const a = await post({ amount: total(2), items: cart(2), customer, waiverAccepted: true })
    const aj = await a.json()
    bookingRow(aj.bookingId).status = 'failed' // a late decline webhook, after the retry paid
    intentOf(aj.bookingId).status = 'succeeded'
    const intentsBefore = db.intents.size

    const b = await post({ amount: total(2), items: cart(2), customer, waiverAccepted: true })
    const bj = await b.json()
    expect(b.status).toBe(200)
    expect(bj).toMatchObject({ alreadyPaid: true, bookingId: aj.bookingId })
    expect(bj.clientSecret).toBeUndefined()
    expect(db.intents.size).toBe(intentsBefore)
    expect(bookingRow(aj.bookingId).status).toBe('failed') // the webhook's to settle
    const fresh = (db.tables.bookings ?? []).filter((r) => r.id !== aj.bookingId)
    expect(fresh.every((r) => r.status === 'canceled')).toBe(true)
  })

  it('a twin whose intent is still processing: 409 paymentProcessing, no second payable intent', async () => {
    const a = await post({ amount: total(2), items: cart(2), customer, waiverAccepted: true })
    const aj = await a.json()
    bookingRow(aj.bookingId).status = 'failed'
    intentOf(aj.bookingId).status = 'processing'
    const intentsBefore = db.intents.size

    const b = await post({ amount: total(2), items: cart(2), customer, waiverAccepted: true })
    const bj = await b.json()
    expect(b.status).toBe(409)
    expect(bj).toMatchObject({ paymentProcessing: true, bookingId: aj.bookingId })
    expect(db.intents.size).toBe(intentsBefore)
  })
})

describe('POST /api/checkout: the verified attach', () => {
  beforeEach(() => {
    db.user = { id: 'u1' }
    db.giftBalanceCents = 5000
  })
  const body = () => ({ amount: total(2, 5), items: cart(2), customer, applyReward: true, giftCode: 'MAPL-GIFT-0001', waiverAccepted: true })

  it('booking canceled while the intent was minted: 409, the intent dies, gift and reward go back', async () => {
    db.onCreate = (pi) => { bookingRow(pi.metadata.booking_id).status = 'canceled' }
    const res = await post(body())
    const data = await res.json()
    expect(res.status).toBe(409)
    expect(data.error).toBe('This booking can no longer be paid for. Please start a new one.')
    expect(data.bookingId).toBeTruthy()
    expect(Array.from(db.intents.values()).map((p) => p.status)).toEqual(['canceled'])
    expect(bookingRow(data.bookingId).stripe_payment_id).toBeUndefined()
    expect(redemption(data.bookingId)?.status).toBe('released')
    expect(reward()).toMatchObject({ status: 'available', used_on_booking_id: null })
  })

  it('booking paid while the intent was minted: alreadyPaid, the new intent dies, nothing is handed back', async () => {
    db.onCreate = (pi) => { bookingRow(pi.metadata.booking_id).status = 'paid' }
    const res = await post(body())
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.alreadyPaid).toBe(true)
    expect(data.clientSecret).toBeUndefined()
    expect(Array.from(db.intents.values()).map((p) => p.status)).toEqual(['canceled'])
    expect(db.released).toEqual([])
    expect(redemption(data.bookingId)?.status).toBe('reserved')
    expect(reward()).toMatchObject({ status: 'reserved', used_on_booking_id: data.bookingId })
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
    expect(reward()).toMatchObject({ status: 'reserved', used_on_booking_id: data.bookingId })
    db.failUpdate = null
    expect(await (await post(body())).json()).toMatchObject({ bookingId: data.bookingId, giftAmount: 50, clientSecret: expect.any(String) })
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

describe('POST /api/checkout: guest-facing refusals', () => {
  it('asks for a valid email without an em dash', async () => {
    const res = await post({ amount: total(2), items: cart(2), customer: { ...customer, email: 'not-an-email' }, waiverAccepted: true })
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toBe('A valid email address is required, your confirmation is sent there.')
    expect(db.tables.bookings ?? []).toHaveLength(0)
  })

  // A tour's hours run hotel to hotel, and every tour of one region is
  // measured from that region's town (lib/drive-points), so two Nassau tours
  // are no drive apart: the day is their hours alone.
  const dayOf = (ids: number[]) => ids.map((id) => ({ id, travelers: 2, date: DATE }))
  const sendDay = (ids: number[], zone: TourZone, pickup: string) => post({
    amount: priceTourCart(dayOf(ids), {}, { zone }).total,
    items: dayOf(ids).map((l) => ({ ...l, title: 'x', destination: 'x', price: 0 })),
    customer: { ...customer, pickup }, waiverAccepted: true,
  })

  it('refuses a day over the hour cap in two plain sentences', async () => {
    // 5 + 4 hours on one date, both from Nassau: the flamingos and the Fish Fry
    // (202), then a private driver for half a day (203).
    const res = await sendDay([202, 203], 'nassau', HOTEL.nassau)
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toBe('That day runs past 8 hours once the drives between the tours are counted. Please split the trip across separate days.')
    expect(data.error).not.toMatch(/—/)
    expect(db.tables.bookings ?? []).toHaveLength(0)
  })

  it('takes two tours from one region that fill exactly 8 hours: no drive between them', async () => {
    // 4 + 4 hours from Nassau: a private driver for half a day (203), then the walking day (908).
    const res = await sendDay([203, 908], 'nassau', HOTEL.nassau)
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.clientSecret).toBeTruthy()
    expect(db.tables.bookings ?? []).toHaveLength(1)
  })

  // The drives between the tours, in the order the cart sends them. Three
  // short test tours from Nassau (905 to 907): 7.5 hours at the tours.
  // Driven A, B, C the road adds 50 minutes (the mocked table above);
  // B, A, C adds 30, exactly 8 hours.
  const send = (ids: number[]) => sendDay(ids, 'nassau', HOTEL.nassau)

  it('refuses a day the drives between the tours take past 8 hours, and makes nothing', async () => {
    const res = await send([905, 906, 907])
    const data = await res.json()
    expect(res.status).toBe(400)
    expect(data.error).toBe('That day runs past 8 hours once the drives between the tours are counted. Please split the trip across separate days.')
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
  })

  it('takes the same tours in an order that fits in 8 hours', async () => {
    const res = await send([906, 905, 907])
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.clientSecret).toBeTruthy()
    expect(db.tables.bookings ?? []).toHaveLength(1)
  })

  // The ride to the dolphins starts at a hotel or villa (lib/area-pickups): Dolphin Encounters asks cruise guests to
  // book through their ship. A cart holding it is refused at the airport or the cruise port, however the place is
  // spelled, in the words the page and the agent tools give, before any row or intent is made.
  it.each([
    ['Nassau Cruise Port (Prince George Wharf)', 'Dolphin Encounters asks cruise guests to book through their ship'],
    ['our cruise ship', 'Dolphin Encounters asks cruise guests to book through their ship'],
    ['Lynden Pindling International Airport (NAS)', 'not at Lynden Pindling International Airport (NAS).'],
    ['LPIA', 'not at Lynden Pindling International Airport (NAS).'],
  ])('refuses the ride to the dolphins from %s, and makes nothing', async (pickup, words) => {
    for (const ids of [[204], [201, 204]]) {
      const res = await sendDay(ids, 'nassau', pickup)
      const data = await res.json()
      expect(res.status, `${ids}`).toBe(400)
      expect(data.error).toMatch(/^Ride to the Dolphins and Back starts at a hotel or villa only, not at /)
      expect(data.error).toContain(words)
    }
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
  })

  it('takes the ride to the dolphins from a hotel, and the sightseeing tour from the cruise port', async () => {
    expect((await sendDay([204], 'nassau', HOTEL.nassau)).status).toBe(200)
    expect((await sendDay([201], 'nassau', 'Nassau Cruise Port (Prince George Wharf)')).status).toBe(200)
    expect((await sendDay([202], 'nassau', 'Lynden Pindling International Airport (NAS)')).status).toBe(200)
    expect(db.tables.bookings ?? []).toHaveLength(3)
  })
})

/**
 * A booking the gift card settles has no PaymentIntent, so the Stripe
 * webhook, the only other place paid bookings reach the ops calendar, never
 * runs for it (recheck N3, Sept 2026). The route adds it itself, time-boxed
 * and never fatal.
 */
describe('POST /api/checkout: a booking the gift card settles reaches the ops calendar', () => {
  const settle = () => post({ amount: total(2), items: cart(2), customer, giftCode: 'MAPL-GIFT-0001', waiverAccepted: true })

  it('in full: paid, emailed and added to the calendar, with no intent', async () => {
    db.giftBalanceCents = cents(total(2))
    const res = await settle()
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(data.fullyCoveredByGift).toBe(true)
    expect(bookingRow(data.bookingId).status).toBe('paid')
    expect(db.intents.size).toBe(0)
    expect(db.calendar).toEqual([data.bookingId])
  })

  it('with a remainder under 50 cents absorbed: the same', async () => {
    db.giftBalanceCents = cents(total(2)) - 30
    const res = await settle()
    const data = await res.json()
    expect(data.fullyCoveredByGift).toBe(true)
    expect(db.intents.size).toBe(0)
    expect(db.calendar).toEqual([data.bookingId])
  })

  it('a card payment is left to the webhook, not synced here', async () => {
    const res = await post({ amount: total(2), items: cart(2), customer, waiverAccepted: true })
    expect((await res.json()).clientSecret).toBeTruthy()
    expect(db.calendar).toEqual([])
  })

  it('a calendar that fails or throws never fails the settle', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    for (const mode of ['fail', 'throw'] as const) {
      db.tables.bookings = []
      db.calendar = []
      db.calendarMode = mode
      db.giftBalanceCents = cents(total(2))
      const res = await settle()
      const data = await res.json()
      expect(res.status).toBe(200)
      expect(data.fullyCoveredByGift).toBe(true)
      expect(db.calendar).toEqual([data.bookingId])
    }
    expect(errors.mock.calls.some((c) => String(c[1]).includes('ops calendar event NOT added'))).toBe(true)
    errors.mockRestore()
  })

  it('a calendar that hangs is cut off at the time box, and the guest still gets the answer', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    db.calendarMode = 'hang'
    db.giftBalanceCents = cents(total(2))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const pending = settle()
      await vi.advanceTimersByTimeAsync(3_100)
      const res = await pending
      expect(res.status).toBe(200)
      expect((await res.json()).fullyCoveredByGift).toBe(true)
    } finally {
      vi.useRealTimers()
      errors.mockRestore()
    }
  })
})

describe('POST /api/checkout: tours priced by where the guest is staying', () => {
  // Test card 901 is a group tour priced by area: a different flat rate for the
  // party from each of three regions, the real one and the two made up above.
  // Every real tour is sold from its one region. The refusals are decided
  // before the amount is compared, so they claim any real price.
  const byArea = (travelers: number) => [{ id: 901, title: 'x', destination: 'x', travelers, date: DATE, price: 0 }]
  const priced = (region: Region, travelers = 2) =>
    priceTourCart([{ id: 901, travelers, date: DATE }], {}, { zone: zone(region) }).total
  const at = (pickup: string, extra: Record<string, unknown> = {}) => ({ ...customer, pickup, ...extra })

  it('prices a hotel it knows from its own zone and charges exactly that', async () => {
    const res = await post({ amount: priced('nassau'), items: byArea(2), customer: at(HOTEL.nassau), waiverAccepted: true })
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(priced('nassau')).toBeGreaterThan(priced('test_west'))
    expect(intentOf(data.bookingId).amount).toBe(cents(priced('nassau')))
    expect(bookingRow(data.bookingId).pickup).toBe(HOTEL.nassau)
  })

  it('never lets a named area undercut a place it knows: a Cable Beach hotel claimed as Test West is refused', async () => {
    const res = await post({ amount: priced('test_west'), items: byArea(2), customer: at(HOTEL.nassau, { pickupArea: 'test_west' }), waiverAccepted: true })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/mismatch/i)
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
  })

  it('prices a typed hotel or villa from the area the guest chose, and stores that area beside the name', async () => {
    const res = await post({ amount: priced('test_west'), items: byArea(2), customer: at('Seaview Villa', { pickupArea: 'test_west' }), waiverAccepted: true })
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(intentOf(data.bookingId).amount).toBe(cents(priced('test_west')))
    expect(bookingRow(data.bookingId).pickup).toBe('Seaview Villa (Test West Coast)')
    // A tour sold from its one region, the same way: the driver reads the region beside the villa.
    const real = await post({ amount: total(2), items: cart(2), customer: at('Seaview Villa', { pickupArea: 'nassau', email: 'villa@example.com' }), waiverAccepted: true })
    const realData = await real.json()
    expect(real.status).toBe(200)
    expect(intentOf(realData.bookingId).amount).toBe(cents(total(2)))
    expect(bookingRow(realData.bookingId).pickup).toBe('Seaview Villa (Nassau & Paradise Island)')
  })

  it('refuses a typed place with no area, in a sentence, before any row or intent exists', async () => {
    const res = await post({ amount: total(2), items: cart(2), customer: at('Seaview Villa'), waiverAccepted: true })
    expect(res.status).toBe(400)
    const { error } = await res.json()
    expect(error).toMatch(/priced by where you are staying/)
    expect(error).not.toMatch(/[–—]/)
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
  })

  it('refuses a pickup outside every zone and says how to get a price', async () => {
    const res = await post({ amount: total(2), items: cart(2), customer: at(OUTSIDE), waiverAccepted: true })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe(`Walking Day (test) is booked online only for pickups in Nassau and Paradise Island. For a pickup anywhere else, write to ${CONTACT_EMAIL} and we will send you a price, or remove it from your trip.`)
    // A guest staying on another island types their resort, which no list
    // knows: it names that island (Great Exuma), so it is in no region and no
    // area could change that (lib/tour-zone-of). Refused in
    // the same sentence as any pickup outside every region, never asked to
    // choose an area.
    const off = await post({ amount: total(2), items: cart(2), customer: at(OFF_THE_ISLAND), waiverAccepted: true })
    expect(off.status).toBe(400)
    expect((await off.json()).error).toBe(`Walking Day (test) is booked online only for pickups in Nassau and Paradise Island. For a pickup anywhere else, write to ${CONTACT_EMAIL} and we will send you a price, or remove it from your trip.`)
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
  })

  // With the area "Nassau & Paradise Island" chosen, a typed resort on another
  // island would be priced and sold a pickup no car can reach. The agent tools
  // refuse it, and so does checkout, before any row or intent exists.
  it.each([
    OFF_THE_ISLAND,
    'Grand Lucayan, Freeport',
    'Villa Serena, Harbour Island',
    'A cottage in Hope Town, Abaco',
    'Hilton at Resorts World Bimini',
  ])('refuses a typed place on another island whatever area is sent: %s', async (place) => {
    const res = await post({ amount: total(2), items: cart(2), customer: at(place, { pickupArea: 'nassau' }), waiverAccepted: true })
    expect(res.status).toBe(400)
    const { error } = await res.json()
    expect(error).toBe(`Walking Day (test) is booked online only for pickups in Nassau and Paradise Island. For a pickup anywhere else, write to ${CONTACT_EMAIL} and we will send you a price, or remove it from your trip.`)
    expect(error).not.toMatch(/[–—]/)
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
  })

  it('still sells a typed villa on the harbour: "harbour" is ours, Harbour Island is not', async () => {
    const villa = 'Villa Mar, East Bay Street, on the harbour'
    const res = await post({ amount: total(2), items: cart(2), customer: at(villa, { pickupArea: 'nassau' }), waiverAccepted: true })
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(intentOf(data.bookingId).amount).toBe(cents(total(2)))
    expect(bookingRow(data.bookingId).pickup).toBe(`${villa} (Nassau & Paradise Island)`)
  })

  it('leaves a tour with one price everywhere alone: sold to an Exuma resort as to any other', async () => {
    const items = [{ id: 902, title: 'x', destination: 'x', travelers: 2, date: DATE, price: 0 }]
    const amount = priceTourCart([{ id: 902, travelers: 2, date: DATE }], {}, {}).total
    const res = await post({ amount, items, customer: at(OFF_THE_ISLAND), waiverAccepted: true })
    expect(res.status).toBe(200)
    expect(bookingRow((await res.json()).bookingId).pickup).toBe(OFF_THE_ISLAND)
  })

  it('sells a tour from its own region only: refused from Test East before any row, sold from Cable Beach at its own price', async () => {
    const items = [{ id: TOUR, title: 'x', destination: 'x', travelers: 4, date: DATE, price: 0 }]
    const amount = priceTourCart([{ id: TOUR, travelers: 4, date: DATE }], {}, { zone: 'nassau' }).total
    // 4 x $65 = $260 for the operator: (260 x 1.15 + 0.30) / (1 - 0.037) = 310.80, rounded up.
    expect(amount).toBe(311)
    const elsewhere = await post({ amount, items, customer: at(HOTEL.test_east), waiverAccepted: true })
    expect(elsewhere.status).toBe(400)
    expect((await elsewhere.json()).error).toBe(`Walking Day (test) is booked online only for pickups in Nassau and Paradise Island. For a pickup in Test East, write to ${CONTACT_EMAIL} and we will send you a price, or remove it from your trip.`)
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
    const home = await post({ amount, items, customer: at(HOTEL.nassau), waiverAccepted: true })
    expect(home.status).toBe(200)
    expect(intentOf((await home.json()).bookingId).amount).toBe(cents(311))
  })

  // Checkout's pickup list (lib/stay-area, lib/area-pickups) is the tour
  // list's own places in the guest's region (Nassau airport and the cruise
  // port) and every hotel the fare card has there. Each must be priced by the
  // real route from that region, charged exactly that, and stored as the guest
  // chose it. One real tour for the real region: the sightseeing tour. The
  // made-up regions are left out: their lodges are this file's.
  const TOUR_OF: Record<string, number> = { nassau: 201 }
  it("prices every area's listed places and rate-card hotels from that area and stores the name as chosen", async () => {
    const realZones = (await vi.importActual<typeof import('@/lib/tour-zones')>('@/lib/tour-zones')).TOUR_ZONES
    const realPlaces = (await vi.importActual<typeof import('@/components/checkout/one-page/pickup-places')>('@/components/checkout/one-page/pickup-places')).PICKUP_PLACES
    expect(realZones).toEqual(['nassau'])
    expect(realPlaces.map((p) => [p.name, p.zone])).toEqual([
      ['Lynden Pindling International Airport (NAS)', 'nassau'],
      ['Nassau Cruise Port (Prince George Wharf)', 'nassau'],
    ])
    const listed = new Set(PICKUP_PLACES.map((p) => p.name))
    for (const region of realZones) {
      const all = areaPickups(region)
      const places = realPlaces.filter((p) => p.zone === region).map((p) => p.name)
      const only = all.filter((name) => !listed.has(name))
      expect(places.every((name) => all.includes(name)), `${region} lists its own places`).toBe(true)
      expect(only.length, `${region} has rate-card hotels beyond the tour list`).toBeGreaterThan(0)
      const picks = [...places, only[0], only[only.length - 1]]
      for (let i = 0; i < picks.length; i++) {
        const hotel = picks[i]
        const id = TOUR_OF[region]
        const amount = priceTourCart([{ id, travelers: 2, date: DATE }], {}, { zone: region }).total
        const items = [{ id, title: 'x', destination: 'x', travelers: 2, date: DATE, price: 0 }]
        const res = await post({ amount, items, customer: at(hotel, { email: `area-${region}-${i}@example.com` }), waiverAccepted: true })
        const data = await res.json()
        expect(res.status, `${hotel} (${region})`).toBe(200)
        expect(intentOf(data.bookingId).amount).toBe(cents(amount))
        expect(bookingRow(data.bookingId).pickup).toBe(hotel)
      }
    }
    expect(areaPickups('nassau')).toContain('Grand Hyatt Baha Mar')
    // The made-up lodges are in no real region's list.
    for (const lodge of [HOTEL.test_west, HOTEL.test_east, OUTSIDE]) expect(areaPickups('nassau')).not.toContain(lodge)
  })
})

describe('POST /api/checkout: a tour priced per person by where the guest is staying', () => {
  // Every guest pays the rate of the zone the party is picked up from (kind
  // 'area_person'). Test card 903 has three regions, at a different rate a
  // head from each: $120 from Nassau, $85 from Test West, $70 from Test East.
  const raft = (travelers: number) => [{ id: 903, title: 'x', destination: 'x', travelers, date: DATE, price: 0 }]
  const priced = (region: Region, travelers: number) =>
    priceTourCart([{ id: 903, travelers, date: DATE }], {}, { zone: zone(region) }).total
  const at = (pickup: string, extra: Record<string, unknown> = {}) => ({ ...customer, pickup, ...extra })

  it('charges every guest their own area’s rate: three from Nassau is $431, and the operator is owed $360', async () => {
    // 3 x $120 = $360: (360 x 1.15 + 0.30) / (1 - 0.037) = 430.22, rounded up.
    expect(priced('nassau', 3)).toBe(431)
    const res = await post({ amount: 431, items: raft(3), customer: at(HOTEL.nassau), waiverAccepted: true })
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(intentOf(data.bookingId).amount).toBe(43100)
    const row = bookingRow(data.bookingId)
    expect(Number(row.subtotal)).toBe(360)
    expect(Number(row.total_paid)).toBe(431)
    expect(Number(row.subtotal) + Number(row.booking_fee)).toBe(431)
  })

  it('a couple from Test West pays $204, from Test East $168', async () => {
    // 2 x $85 = $170: (170 x 1.15 + 0.30) / 0.963 = 203.32, so $204.
    // 2 x $70 = $140: (140 x 1.15 + 0.30) / 0.963 = 167.50, so $168.
    expect([priced('test_west', 2), priced('test_east', 2)]).toEqual([204, 168])
    const west = await post({ amount: 204, items: raft(2), customer: at(HOTEL.test_west), waiverAccepted: true })
    expect(west.status).toBe(200)
    expect(intentOf((await west.json()).bookingId).amount).toBe(20400)
    const east = await post({ amount: 168, items: raft(2), customer: at(HOTEL.test_east, { email: 'second@example.com' }), waiverAccepted: true })
    expect(east.status).toBe(200)
    expect(intentOf((await east.json()).bookingId).amount).toBe(16800)
  })

  it('refuses one guest’s price for the party: $144 for a party of three is a mismatch, and nothing is created', async () => {
    // One guest from Nassau: (120 x 1.15 + 0.30) / 0.963 = 143.61, so $144.
    expect(priced('nassau', 1)).toBe(144)
    const res = await post({ amount: 144, items: raft(3), customer: at(HOTEL.nassau), waiverAccepted: true })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/mismatch/i)
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
  })

  it('never lets a cheaper area be claimed for a hotel it knows: Test East’s price from a Cable Beach hotel is refused', async () => {
    const res = await post({ amount: priced('test_east', 2), items: raft(2), customer: at(HOTEL.nassau, { pickupArea: 'test_east' }), waiverAccepted: true })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/mismatch/i)
    expect(db.intents.size).toBe(0)
  })

  it('refuses a typed place with no area and a pickup outside every area, before any row or intent exists', async () => {
    const noArea = await post({ amount: priced('test_west', 2), items: raft(2), customer: at('Seaview Villa'), waiverAccepted: true })
    expect(noArea.status).toBe(400)
    expect((await noArea.json()).error).toMatch(/priced by where you are staying/)
    const outside = await post({ amount: priced('test_west', 2), items: raft(2), customer: at(OUTSIDE), waiverAccepted: true })
    expect(outside.status).toBe(400)
    expect((await outside.json()).error).toContain(`is booked online only for pickups from Test West to Test East. For a pickup anywhere else, write to ${CONTACT_EMAIL} and we will send you a price, or remove it from your trip.`)
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
  })
})

describe('POST /api/checkout: tours priced per person, every guest at the same rate', () => {
  // A tour priced per person (no real one is today): each guest pays the
  // operator's rate, 15% after card fees on top (lib/experiences tourPrice),
  // and the operator is owed exactly that rate for each guest. Each pickup is
  // a hotel in the tour's own region. Test card 904 keeps the kind with one
  // price everywhere: $80 a head for 1 to 4, $70 a head from 5.
  const one = (id: number, travelers: number) => [{ id, title: 'x', destination: 'x', travelers, date: DATE, price: 0 }]
  const at = (pickup: string, extra: Record<string, unknown> = {}) => ({ ...customer, pickup, ...extra })
  // Where each is sold from: test cards 908 ($65), 909 ($55) and 910 ($180)
  // from Nassau & Paradise Island. Test card 904 is sold anywhere, here to a
  // resort on another island.
  const REGION: Record<number, TourZone | null> = { 908: 'nassau', 909: 'nassau', 910: 'nassau', 904: null }
  const pickupFor = (id: number) => (REGION[id] ? HOTEL[REGION[id]!] : OFF_THE_ISLAND)

  it.each([
    // Guest price = (operator's rate x guests x 1.15 + 0.30) / (1 - 0.037), rounded up.
    [908, 1, 78, 65], // 75.05 / 0.963 = 77.93
    [908, 2, 156, 130], // 149.80 / 0.963 = 155.56
    [908, 4, 311, 260], // 299.30 / 0.963 = 310.80
    [908, 5, 389, 325], // 374.05 / 0.963 = 388.42
    [909, 2, 132, 110], // 126.80 / 0.963 = 131.67
    [909, 4, 264, 220], // 253.30 / 0.963 = 263.03
    [909, 5, 329, 275], // 316.55 / 0.963 = 328.71
    [910, 2, 431, 360], // 414.30 / 0.963 = 430.22
    [910, 4, 861, 720], // 828.30 / 0.963 = 860.12
    [910, 5, 1076, 900], // 1035.30 / 0.963 = 1075.08
    [904, 2, 192, 160], // 184.30 / 0.963 = 191.38
    [904, 4, 383, 320], // 368.30 / 0.963 = 382.45
    [904, 5, 419, 350], // 5 x $70: 402.80 / 0.963 = 418.28
  ])('tour %i for %i guests is charged $%i, of which the operator is owed $%i', async (id, travelers, total, owed) => {
    expect(priceTourCart([{ id, travelers, date: DATE }], {}, { zone: REGION[id] }).total).toBe(total)
    const res = await post({ amount: total, items: one(id, travelers), customer: at(pickupFor(id)), waiverAccepted: true })
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(intentOf(data.bookingId).amount).toBe(total * 100)
    const row = bookingRow(data.bookingId)
    expect(Number(row.subtotal)).toBe(owed)
    expect(Number(row.total_paid)).toBe(total)
    expect(Number(row.subtotal) + Number(row.booking_fee)).toBe(total)
  })

  it.each([
    // One guest's price claimed for a couple: a per-person tour is never sold at a party price.
    [908, 78],
    [909, 66], // (55 x 1.15 + 0.30) / 0.963 = 65.99
    [910, 216], // (180 x 1.15 + 0.30) / 0.963 = 215.26
  ])('tour %i: one guest’s price, $%i, claimed for a couple is a mismatch and nothing is created', async (id, single) => {
    const res = await post({ amount: single, items: one(id, 2), customer: at(pickupFor(id)), waiverAccepted: true })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/mismatch/i)
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
  })

  it('a tour with one price everywhere is the same price per guest wherever the pickup is', async () => {
    const cable = await post({ amount: 192, items: one(904, 2), customer: at(HOTEL.nassau), waiverAccepted: true })
    expect(cable.status).toBe(200)
    expect(intentOf((await cable.json()).bookingId).amount).toBe(19200)
    const off = await post({ amount: 192, items: one(904, 2), customer: at(OFF_THE_ISLAND, { email: 'second@example.com' }), waiverAccepted: true })
    expect(off.status).toBe(200)
    expect(intentOf((await off.json()).bookingId).amount).toBe(19200)
  })
})

describe('POST /api/checkout: tours priced for the party, from their one region', () => {
  // Every real tour is priced for the party (kind 'area'): the Nassau
  // Sightseeing Tour (201, $150 for 1 to 5, $30 for each guest past 5), the
  // Nassau Tour with Flamingos & Fish Fry (202, $250 for 1 to 7) and the
  // Private Driver for Half a Day (203, $200 for 1 to 7), $30 for each guest
  // past 7, all from Nassau & Paradise Island. The operator is owed the
  // party's rate; the guest pays it plus 15% after card fees.
  const one = (id: number, travelers: number) => [{ id, title: 'x', destination: 'x', travelers, date: DATE, price: 0 }]
  const at = (pickup: string, extra: Record<string, unknown> = {}) => ({ ...customer, pickup, ...extra })

  it.each([
    // Guest price = (the party's rate x 1.15 + 0.30) / (1 - 0.037), rounded up.
    [201, 1, 180, 150], // 172.80 / 0.963 = 179.44
    [201, 5, 180, 150], // the same price for five
    [201, 6, 216, 180], // 150 + 30 = 180: 207.30 / 0.963 = 215.26
    [201, 12, 431, 360], // 150 + 7 x 30 = 360: 414.30 / 0.963 = 430.22
    [202, 2, 299, 250], // 287.80 / 0.963 = 298.86
    [202, 7, 299, 250], // the same price for seven
    [202, 8, 335, 280], // 250 + 30 = 280: 322.30 / 0.963 = 334.68
    [203, 4, 240, 200], // 230.30 / 0.963 = 239.15
    [203, 8, 275, 230], // 200 + 30 = 230: 264.80 / 0.963 = 274.97
  ])('tour %i for %i guests is charged $%i, of which the operator is owed $%i', async (id, travelers, total, owed) => {
    expect(priceTourCart([{ id, travelers, date: DATE }], {}, { zone: 'nassau' }).total).toBe(total)
    const res = await post({ amount: total, items: one(id, travelers), customer: at(HOTEL.nassau), waiverAccepted: true })
    const data = await res.json()
    expect(res.status).toBe(200)
    expect(intentOf(data.bookingId).amount).toBe(total * 100)
    const row = bookingRow(data.bookingId)
    expect(Number(row.subtotal)).toBe(owed)
    expect(Number(row.total_paid)).toBe(total)
    expect(Number(row.subtotal) + Number(row.booking_fee)).toBe(total)
  })

  it('the price for five claimed for a party of six is a mismatch, and nothing is created', async () => {
    const res = await post({ amount: 180, items: one(201, 6), customer: at(HOTEL.nassau), waiverAccepted: true })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toMatch(/mismatch/i)
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
  })

  it('is refused outside its region like any tour priced by area, before any row or intent exists', async () => {
    const res = await post({ amount: 180, items: one(201, 2), customer: at(HOTEL.test_east), waiverAccepted: true })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe(`Nassau Sightseeing Tour is booked online only for pickups in Nassau and Paradise Island. For a pickup in Test East, write to ${CONTACT_EMAIL} and we will send you a price, or remove it from your trip.`)
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
  })
})

describe('POST /api/checkout: a paused tour (lib/tour-pause) is refused before anything is made', () => {
  // A tour is paused on the operator's word, for instance while a price is
  // confirmed. A cart still holding it (saved in a browser before the pause,
  // or a hand-made request) gets a sentence and nothing else: no pending
  // row, no PaymentIntent. The pause list is set per test here: the Nassau
  // Tour with Flamingos & Fish Fry (202, $299 for the party), beside the
  // Nassau Sightseeing Tour (201, $180 for the party).
  const one = (id: number, travelers: number) => [{ id, title: 'x', destination: 'x', travelers, date: DATE, price: 0 }]
  beforeEach(() => { pause.ids = new Set([202]) })
  afterEach(() => { pause.ids = new Set() })

  it('the shipped list pauses no tour', () => {
    expect(Object.keys(PAUSED_TOURS)).toEqual([])
  })

  it('alone, at its own price: 400, the reason, nothing created', async () => {
    const res = await post({ amount: 299, items: one(202, 2), customer, waiverAccepted: true })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe(`Nassau Tour with Flamingos & Fish Fry is not taking bookings right now. Remove it from your trip to book the rest, or write to ${CONTACT_EMAIL}.`)
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
  })

  it('beside a tour on sale: the whole cart is refused until it is removed, then the rest books', async () => {
    const mixed = [...one(201, 2), ...one(202, 2)]
    const refused = await post({ amount: 180 + 299, items: mixed, customer, waiverAccepted: true })
    expect(refused.status).toBe(400)
    expect((await refused.json()).error).toMatch(/^Nassau Tour with Flamingos & Fish Fry is not taking bookings right now\./)
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
    const rest = await post({ amount: 180, items: one(201, 2), customer, waiverAccepted: true })
    expect(rest.status).toBe(200)
    expect(intentOf((await rest.json()).bookingId).amount).toBe(18000)
  })

  it('the quiet save (no waiver field) is refused the same way', async () => {
    const res = await post({ amount: 299, items: one(202, 2), customer })
    expect(res.status).toBe(400)
    expect(db.tables.bookings ?? []).toHaveLength(0)
    expect(db.intents.size).toBe(0)
  })
})
