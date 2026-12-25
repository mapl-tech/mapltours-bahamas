import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest'
import Stripe from 'stripe'
// vi.mock calls are hoisted above this import by vitest, so the handler loads over the fakes.
import { POST } from '@/app/api/webhooks/stripe/route'
import { PAYMENT_SITE } from '@/lib/payment-labels'

/**
 * Drives the real Stripe webhook handler with events signed exactly the way
 * Stripe signs them (stripe.webhooks.generateTestHeaderString with a fake
 * secret, verified by the route's own constructEvent), over a STATEFUL fake of
 * PostgREST. Email, calendar, analytics and gift-ledger calls are fakes that
 * record what they were asked to do. The route never calls the Stripe API, so
 * nothing here can reach Stripe, Resend, Google or Meta.
 *
 * What it pins, because each one moves money or tells a guest something:
 *   - the paid flip happens exactly once when Stripe delivers twice at once;
 *   - the GA4 and Meta reporters run side by side, not one after the other;
 *   - a replaced intent's decline or cancellation never touches the booking;
 *   - a second charge on one booking pages ops, and a failed page is harmless;
 *   - a refund on the booking's own intent cancels it, a stale one does not;
 *   - a Dashboard refund whose cancellation emails fail pages ops.
 */

type Row = Record<string, unknown>
type Pred = (r: Row) => boolean
type SentEmail = { to: string | string[]; subject: string; react: { template: string; props: Record<string, unknown> }; tags?: { name: string; value: string }[] }

const SECRET = 'whsec_webhook_spec'

const env = vi.hoisted(() => {
  const keys = ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'OPERATIONS_EMAIL', 'RESEND_API_KEY'] as const
  const saved = Object.fromEntries(keys.map((k) => [k, process.env[k]]))
  // Read at module load by the route. A fake key: the handler only verifies
  // signatures, which is local crypto, never an API call.
  process.env.STRIPE_SECRET_KEY = 'sk_test_webhook_spec_not_a_key'
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_webhook_spec'
  process.env.OPERATIONS_EMAIL = 'ops@example.com'
  delete process.env.RESEND_API_KEY
  return { keys, saved }
})

const state = vi.hoisted(() => ({
  emails: [] as SentEmail[],
  /** What the fake Resend answers. Tests swap it to fail, throw or hang. */
  sendEmail: (() => Promise.resolve({ ok: true, id: 'em_test' })) as (input: SentEmail) => Promise<{ ok: boolean; id?: string; error?: string }>,
  timeline: [] as string[],
  reporterDelayMs: 15,
  settled: [] as string[],
  /** The gift card's money had gone to another trip by the time this one settled. */
  overspent: false,
  released: [] as string[],
  /** Steps of a payment the database will not take, once each: 'gift card', 'code'. */
  refuses: [] as string[],
  /** Gift value handed back by a refund: the booking and the dollars. */
  credited: [] as [string, number][],
  cancellations: [] as { id: string; source?: string }[],
  cancellationResult: { customer: 'sent', ops: 'sent' } as { customer: string; ops: string; driver?: string },
  calendarSynced: [] as string[],
  calendarRemoved: [] as string[],
  /** Gift card ids the handler asked to activate, and whether the fake says the card was delivered. */
  giftActivated: [] as string[],
  giftDelivered: true,
}))

const db = vi.hoisted(() => ({
  tables: {} as Record<string, Record<string, unknown>[]>,
  /** Every update, with the ids it actually matched. */
  writes: [] as { table: string; patch: Record<string, unknown>; matched: string[] }[],
  rpcs: [] as { fn: string; args: Record<string, unknown> }[],
  /** Awaited before an update runs, so a test can line two deliveries up on the same write. */
  beforeUpdate: null as null | ((table: string, patch: Record<string, unknown>) => Promise<void>),
  /** Every table the handler opened, in order. */
  froms: [] as string[],
  /** A table whose reads answer a database error, as an outage would. */
  failRead: null as string | null,
  /** The same for its updates. */
  failUpdate: null as string | null,
}))

// This site's default driver is Jermaine, our partner and fleet manager (lib/dispatch DEFAULT_DRIVER, since
// Dec 24 2026), so a paid ride is stamped with him. The stamping rules are also held below with a made-up driver.
const dd = vi.hoisted(() => ({
  synthetic: { driver_name: 'Andre Rolle', driver_phone: '+1 242 555 0123', driver_vehicle: 'Toyota HiAce, silver', driver_plate: 'TX 0123' },
  useSynthetic: false,
}))
vi.mock('@/lib/dispatch', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/dispatch')>()
  return { ...real, get DEFAULT_DRIVER() { return dd.useSynthetic ? dd.synthetic : real.DEFAULT_DRIVER } }
})

vi.mock('@/lib/ga4-server', () => ({
  reportServerPurchase: async () => {
    state.timeline.push('ga4:start')
    await new Promise((r) => setTimeout(r, state.reporterDelayMs))
    state.timeline.push('ga4:end')
    return 'sent'
  },
}))
vi.mock('@/lib/meta-capi', () => ({
  reportMetaPurchase: async () => {
    state.timeline.push('meta:start')
    await new Promise((r) => setTimeout(r, state.reporterDelayMs))
    state.timeline.push('meta:end')
    return 'sent'
  },
}))
vi.mock('@/lib/google-calendar', () => ({
  syncBookingToCalendar: async (b: { id: string }) => { state.calendarSynced.push(b.id); return { ok: true } },
  removeBookingFromCalendar: async (id: string) => { state.calendarRemoved.push(id); return { ok: true } },
}))
const refused = vi.hoisted(() => (what: string) => { const i = state.refuses.indexOf(what); if (i >= 0) state.refuses.splice(i, 1); return i >= 0 })
vi.mock('@/lib/gift-activation', () => ({
  activateGiftCard: async (id: string) => { state.giftActivated.push(id); return { delivered: state.giftDelivered } },
}))
vi.mock('@/lib/gift-redemption', () => ({
  settleGiftClaim: async (_s: unknown, id: string, _c: unknown, tellOverspent: () => Promise<void>) => { if (refused('gift card')) return false; state.settled.push(id); if (state.overspent) await tellOverspent(); return true },
  releaseGiftClaim: async (_s: unknown, id: string) => { if (refused('gift card')) return false; state.released.push(id); return true },
  refundToGiftCard: async (_s: unknown, _card: string, id: string, amount: number) => { if (refused('gift card')) return false; state.credited.push([id, amount]); return true },
}))
vi.mock('@/lib/coupon-redemption', () => ({ consumeCoupon: async () => (refused('code') ? { ok: false, message: 'connection failure' } : { ok: true, overRedeemed: false }) }))
vi.mock('@/lib/email/send', () => ({
  sendEmail: async (input: SentEmail) => { state.emails.push(input); return state.sendEmail(input) },
  operatorAlertRecipients: (ops: string[]) => ops,
  confirmationBcc: () => [],
}))
vi.mock('@/lib/email/cancellation', () => ({
  sendCancellationEmails: async (id: string, opts: { source?: string } = {}) => {
    state.cancellations.push({ id, source: opts.source })
    return state.cancellationResult
  },
}))
// Templates are replaced by markers so the tests read WHICH email went out
// and with what props; rendering them is covered by their own specs.
vi.mock('@/emails/BookingConfirmed', () => ({ default: (props: Record<string, unknown>) => ({ template: 'BookingConfirmed', props }) }))
vi.mock('@/emails/OperatorBookingAlert', () => ({ default: (props: Record<string, unknown>) => ({ template: 'OperatorBookingAlert', props }) }))
vi.mock('@/emails/TransferConfirmed', () => ({ default: (props: Record<string, unknown>) => ({ template: 'TransferConfirmed', props }) }))
vi.mock('@/emails/TransferOperatorAlert', () => ({ default: (props: Record<string, unknown>) => ({ template: 'TransferOperatorAlert', props }) }))
vi.mock('@/emails/OpsAlert', () => ({ default: (props: Record<string, unknown>) => ({ template: 'OpsAlert', props }) }))

// ── A small stateful PostgREST fake. lib/email/claim.ts runs for real over it,
//    so the per-channel email claims are exercised, not assumed. ──
function atom(expr: string): Pred {
  const [col, op, ...rest] = expr.split('.')
  const raw = rest.join('.')
  const val = raw === 'null' ? null : raw
  if (op === 'eq') return (r) => String(r[col]) === String(val)
  if (op === 'is') return (r) => (r[col] ?? null) === val
  throw new Error(`fake PostgREST: unsupported or() operator ${op}`)
}
// These columns are uuid in the real database, and Postgres refuses to compare
// one with text that is not a UUID (22P02). The fake does the same (Dec 12
// 2026), so a handler that looks up whatever an event's metadata names fails
// here as it would in production.
const UUID_COLUMNS: Record<string, string[]> = { bookings: ['id'], gift_cards: ['id'] }
const UUID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function builder(table: string) {
  const rows = (db.tables[table] ??= [])
  const preds: Pred[] = []
  let op: 'select' | 'update' | 'delete' = 'select'
  let patch: Row = {}
  let notUuid: string | null = null
  const run = async (): Promise<{ data: Row[]; error: { code?: string; message: string } | null }> => {
    if (notUuid !== null) return { data: [], error: { code: '22P02', message: `invalid input syntax for type uuid: "${notUuid}"` } }
    if (op === 'select' && db.failRead === table) return { data: [], error: { code: '08006', message: 'connection failure' } }
    if (op === 'update' && db.failUpdate === table) return { data: [], error: { code: '08006', message: 'connection failure' } }
    if (op === 'update' && db.beforeUpdate) await db.beforeUpdate(table, patch)
    // Matched at run time, not build time: a concurrent write that landed
    // while this query was queued is visible, exactly as in Postgres.
    const hit = rows.filter((r) => preds.every((p) => p(r)))
    if (op === 'update') {
      hit.forEach((r) => Object.assign(r, patch))
      db.writes.push({ table, patch, matched: hit.map((r) => String(r.id)) })
    }
    if (op === 'delete') hit.forEach((r) => rows.splice(rows.indexOf(r), 1))
    return { data: hit.map((r) => ({ ...r })), error: null }
  }
  const b: Record<string, unknown> = {}
  const ch = (fn: (...a: never[]) => void) => (...a: never[]) => { fn(...a); return b }
  Object.assign(b, {
    select: ch(() => {}),
    update: ch((p: never) => { op = 'update'; patch = { ...(p as Row) } }),
    delete: ch(() => { op = 'delete' }),
    eq: ch((c: never, v: never) => {
      if ((UUID_COLUMNS[table] ?? []).includes(String(c)) && !UUID_SHAPE.test(String(v))) notUuid = String(v)
      preds.push((r) => String(r[c]) === String(v))
    }),
    neq: ch((c: never, v: never) => preds.push((r) => String(r[c]) !== String(v))),
    in: ch((c: never, v: never) => preds.push((r) => (v as unknown[]).map(String).includes(String(r[c])))),
    is: ch((c: never, v: never) => preds.push((r) => (r[c] ?? null) === v)),
    not: ch((c: never, o: never, v: never) => {
      if (String(o) === 'is') { preds.push((r) => (r[c] ?? null) !== v); return }
      if (o !== 'in') throw new Error(`fake PostgREST: unsupported not() operator ${o}`)
      const list = String(v).replace(/^\(|\)$/g, '').split(',').map((s) => s.replace(/"/g, ''))
      preds.push((r) => !list.includes(String(r[c])))
    }),
    or: ch((s: never) => {
      const parts = String(s).split(',').map(atom)
      preds.push((r) => parts.some((p) => p(r)))
    }),
    order: ch(() => {}),
    limit: ch(() => {}),
    maybeSingle: async () => { const r = await run(); return { data: r.error ? null : r.data[0] ?? null, error: r.error } },
    single: async () => { const r = await run(); return { data: r.data[0] ?? null, error: r.error ?? (r.data[0] ? null : { message: 'no row' }) } },
    then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) => run().then(ok, err),
  })
  return b
}
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: (t: string) => { db.froms.push(t); return builder(t) },
    rpc: async (fn: string, args: Record<string, unknown>) => { db.rpcs.push({ fn, args }); return { data: null, error: null } },
  }),
}))

// ── Fixtures ──
const BOOKING_ID = '8c1f2d3e-4a5b-4c6d-8e7f-901234567890'
const REF = 'MAPL-8C1F2D3E'

function seedBooking(over: Row = {}) {
  const booking: Row = {
    id: BOOKING_ID, status: 'pending', booking_type: 'tour',
    driver_name: null, driver_phone: null,
    first_name: 'Test', last_name: 'Guest', email: 'guest@example.com', phone: null, country: null,
    pickup: 'Hotel', dropoff: null, pickup_time: null, special_requests: null,
    total_paid: 255, subtotal: 200, booking_fee: 55, transport_cost: null, reward_discount: null,
    currency: 'usd', stripe_payment_id: 'pi_current',
    gift_card_amount: null, gift_card_id: null, refund_quoted_gift: null,
    confirmation_email_sent_at: null, operator_email_sent_at: null, dispatch: {},
    ...over,
  }
  db.tables.bookings = [booking]
  db.tables.booking_items = [
    booking.booking_type === 'transfer'
      ? {
          booking_id: BOOKING_ID, item_type: 'transfer', experience_id: null, title: 'Airport transfer', destination: 'Grand Hyatt Baha Mar',
          travelers: 2, passengers: 2, date: '2026-10-08', price_per_person: 199, line_total: 199,
          airport: 'NAS', hotel: 'Grand Hyatt Baha Mar', zone: 'NAS:cable-beach', trip_type: 'round_trip',
          arrival_flight: 'AA1234', arrival_at: '2026-10-08T14:30:00+00:00', departure_flight: 'AA4321', departure_at: '2026-10-15T16:00:00+00:00',
        }
      : {
          booking_id: BOOKING_ID, item_type: 'experience', experience_id: 201, title: 'Nassau Sightseeing Tour', destination: 'Downtown Nassau',
          travelers: 1, passengers: null, date: '2026-10-08', price_per_person: 200, line_total: 200,
          airport: null, hotel: null, zone: null, trip_type: null,
          arrival_flight: null, arrival_at: null, departure_flight: null, departure_at: null,
        },
  ]
  return booking
}
const booking = () => db.tables.bookings[0]

function intent(id: string, over: Row = {}): Row {
  return {
    id, object: 'payment_intent', amount: 25500, amount_received: 25500, currency: 'usd', status: 'succeeded',
    metadata: { booking_id: BOOKING_ID, booking_type: 'tour' }, last_payment_error: null, cancellation_reason: null,
    ...over,
  }
}

const signer = new Stripe('sk_test_webhook_spec_not_a_key')
type HeaderOpts = Parameters<typeof signer.webhooks.generateTestHeaderString>[0]
/** Stripe's own signing. Its typings list every option as required; the runtime defaults all but these two. */
const sign = (payload: string, secret: string) => signer.webhooks.generateTestHeaderString({ payload, secret } as HeaderOpts)

let evtSeq = 0
const eventPayload = (type: string, object: Row) =>
  JSON.stringify({ id: `evt_spec_${++evtSeq}`, object: 'event', api_version: '2024-06-20', created: Math.floor(Date.now() / 1000), type, data: { object } })
const request = (payload: string, secret: string) =>
  new Request('http://localhost/api/webhooks/stripe', {
    method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': sign(payload, secret) }, body: payload,
  })
function delivery(type: string, object: Row, secret = SECRET) {
  return request(eventPayload(type, object), secret)
}
/** The same event, delivered as many times as asked (Stripe is at-least-once). */
function deliveries(n: number, type: string, object: Row) {
  const payload = eventPayload(type, object)
  return Array.from({ length: n }, () => request(payload, SECRET))
}

/** Resolves every caller once `n` of them have arrived. */
function barrier(n: number) {
  let arrived = 0
  let open!: () => void
  const all = new Promise<void>((r) => { open = r })
  return async () => { if (++arrived >= n) open(); await all }
}

const paidFlips = () => db.writes.filter((w) => w.table === 'bookings' && w.patch.status === 'paid' && w.matched.length > 0)
const sentWith = (template: string) => state.emails.filter((e) => e.react?.template === template)
const opsAlerts = () => sentWith('OpsAlert')
const guestConfirmations = () => [...sentWith('BookingConfirmed'), ...sentWith('TransferConfirmed')]
const operatorAlerts = () => [...sentWith('OperatorBookingAlert'), ...sentWith('TransferOperatorAlert')]

beforeEach(() => {
  db.tables = {}
  db.writes.length = 0
  db.rpcs.length = 0
  db.beforeUpdate = null
  db.froms.length = 0
  dd.useSynthetic = false
  state.emails.length = 0
  state.sendEmail = () => Promise.resolve({ ok: true, id: 'em_test' })
  state.timeline.length = 0
  state.settled.length = 0
  state.released.length = 0
  state.refuses.length = 0
  state.credited.length = 0
  db.failRead = null
  db.failUpdate = null
  state.cancellations.length = 0
  state.cancellationResult = { customer: 'sent', ops: 'sent' }
  state.calendarSynced.length = 0
  state.calendarRemoved.length = 0
  state.giftActivated.length = 0
  state.giftDelivered = true
  db.failRead = null
})
afterEach(() => { vi.useRealTimers() })
afterAll(() => {
  for (const k of env.keys) {
    if (env.saved[k] === undefined) delete process.env[k]
    else process.env[k] = env.saved[k] as string
  }
})

describe('stripe webhook: signature', () => {
  it('refuses an event signed with another secret and touches nothing', async () => {
    seedBooking()
    const res = await POST(delivery('payment_intent.succeeded', intent('pi_current'), 'whsec_someone_else'))
    expect(res.status).toBe(400)
    expect(booking().status).toBe('pending')
    expect(db.writes).toHaveLength(0)
    expect(state.emails).toHaveLength(0)
  })
})

describe('stripe webhook: payment_intent.succeeded', () => {
  it('flips a booking to paid exactly once when Stripe delivers the same event twice at the same moment', async () => {
    seedBooking({ booking_type: 'transfer', total_paid: 199, subtotal: 162, booking_fee: 37 })
    // Hold every paid-flip until BOTH deliveries have read the row as pending,
    // the exact interleaving the conditional update exists for.
    const bothRead = barrier(2)
    db.beforeUpdate = async (table, patch) => { if (table === 'bookings' && patch.status === 'paid') await bothRead() }

    const [a, b] = deliveries(2, 'payment_intent.succeeded', intent('pi_current', { amount: 19900, amount_received: 19900 }))
    const [ra, rb] = await Promise.all([POST(a), POST(b)])

    expect(ra.status).toBe(200)
    expect(rb.status).toBe(200)
    expect(booking()).toMatchObject({ status: 'paid', stripe_payment_id: 'pi_current' })
    // Two writes attempted, one matched: the loser's neq('status','paid') saw the winner's commit.
    expect(db.writes.filter((w) => w.table === 'bookings' && w.patch.status === 'paid')).toHaveLength(2)
    expect(paidFlips()).toHaveLength(1)
    // Everything that must happen once, happened once.
    expect(state.timeline.filter((t) => t.endsWith(':start'))).toEqual(expect.arrayContaining(['ga4:start', 'meta:start']))
    expect(state.timeline.filter((t) => t.endsWith(':start'))).toHaveLength(2)
    // The default driver (lib/dispatch, Jermaine) is stamped once, by the delivery that flipped it to paid.
    expect(db.writes.filter((w) => w.table === 'bookings' && 'driver_name' in w.patch)).toHaveLength(1)
    expect(booking().driver_name).toBe('Jermaine')
    expect(guestConfirmations()).toHaveLength(1)
    expect(operatorAlerts()).toHaveLength(1)
    expect(opsAlerts()).toHaveLength(0)
  })

  it('runs the GA4 and Meta purchase reporters side by side, not one after the other', async () => {
    seedBooking()
    const res = await POST(delivery('payment_intent.succeeded', intent('pi_current')))
    expect(res.status).toBe(200)
    expect(booking().status).toBe('paid')
    const t = state.timeline
    expect(t).toHaveLength(4)
    // Both started before either finished. Awaited in sequence, Meta would
    // not start until GA4 ended, putting up to 8 s of analytics in front of
    // the driver assignment and the emails.
    expect(t.indexOf('meta:start')).toBeLessThan(t.indexOf('ga4:end'))
    expect(t.indexOf('ga4:start')).toBeLessThan(t.indexOf('meta:end'))
    expect(guestConfirmations()).toHaveLength(1)
  })

  it('when two different intents on one booking both succeed at once, one wins and ops is paged about the other', async () => {
    // The row carries the later mint; the earlier intent was still payable in another tab.
    seedBooking({ stripe_payment_id: 'pi_second' })
    const bothRead = barrier(2)
    db.beforeUpdate = async (table, patch) => { if (table === 'bookings' && patch.status === 'paid') await bothRead() }

    const [ra, rb] = await Promise.all([
      POST(delivery('payment_intent.succeeded', intent('pi_first'))),
      POST(delivery('payment_intent.succeeded', intent('pi_second'))),
    ])

    expect(ra.status).toBe(200)
    expect(rb.status).toBe(200)
    expect(paidFlips()).toHaveLength(1)
    const kept = String(booking().stripe_payment_id)
    const duplicate = kept === 'pi_first' ? 'pi_second' : 'pi_first'
    expect(booking().status).toBe('paid')
    // The winner fulfils; the loser settles nothing and sends the guest nothing.
    expect(state.settled).toEqual([BOOKING_ID])
    expect(guestConfirmations()).toHaveLength(1)
    const alerts = opsAlerts()
    expect(alerts).toHaveLength(1)
    expect(alerts[0].to).toEqual(['ops@example.com'])
    expect(alerts[0].subject).toContain(REF)
    const lines = (alerts[0].react.props.lines as string[]).join('\n')
    expect(lines).toContain(`Kept payment: ${kept}`)
    expect(lines).toContain(`Duplicate payment: ${duplicate}, 255.00 USD`)
    expect(alerts[0].tags).toEqual(expect.arrayContaining([{ name: 'booking_id', value: BOOKING_ID }]))
  })

  it('pages ops when a second intent succeeds on a booking that is already paid, and changes nothing else', async () => {
    const stamped = '2026-09-20T12:00:00.000Z'
    seedBooking({ status: 'paid', stripe_payment_id: 'pi_first', confirmation_email_sent_at: stamped, operator_email_sent_at: stamped })
    const res = await POST(delivery('payment_intent.succeeded', intent('pi_second', { amount: 12000, amount_received: 12000 })))

    expect(res.status).toBe(200)
    expect(booking()).toMatchObject({ status: 'paid', stripe_payment_id: 'pi_first' })
    expect(db.writes).toHaveLength(0)
    expect(state.timeline).toHaveLength(0)
    expect(state.settled).toHaveLength(0)
    expect(guestConfirmations()).toHaveLength(0)
    const alerts = opsAlerts()
    expect(alerts).toHaveLength(1)
    expect(alerts[0].subject).toBe(`ACTION NEEDED: ${REF} was paid twice, refund the duplicate charge`)
    const lines = (alerts[0].react.props.lines as string[]).join('\n')
    expect(lines).toContain('Kept payment: pi_first')
    expect(lines).toContain('Duplicate payment: pi_second, 120.00 USD')
    // Ops-facing copy follows the same no-em-dash rule as guest copy.
    expect(JSON.stringify(alerts[0].react.props)).not.toContain('—')
  })

  // It answered 200 here whatever became of the alert, so a guest charged twice on a day the mail server was down was
  // known to nobody. Asked for again, the message finds nothing else to do, and the alert has one name (Dec 21 2026).
  it.each([
    ['answers ok:false', () => Promise.resolve({ ok: false, error: 'resend down' })],
    ['throws', () => Promise.reject(new Error('resend exploded'))],
  ])('asks Stripe for the message again when the double-charge alert send %s, and tells ops on the repeat', async (_label, failure) => {
    seedBooking({ status: 'paid', stripe_payment_id: 'pi_first' })
    const [first, repeat] = deliveries(2, 'payment_intent.succeeded', intent('pi_second'))
    state.sendEmail = failure as typeof state.sendEmail
    expect((await POST(first)).status).toBe(500)
    expect(booking()).toMatchObject({ status: 'paid', stripe_payment_id: 'pi_first' })
    state.sendEmail = () => Promise.resolve({ ok: true, id: 'em_test' })
    expect((await POST(repeat)).status).toBe(200)
    expect(new Set(opsAlerts().map((m) => (m as { dedupe?: string }).dedupe))).toEqual(new Set(['paid-twice/pi_second']))
    expect(db.writes).toHaveLength(0)
  })

  it('does not let a hung alert send hold the webhook past its time box', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    seedBooking({ status: 'paid', stripe_payment_id: 'pi_first' })
    state.sendEmail = () => new Promise(() => {}) // Resend never answers
    let settled = false
    const pending = POST(delivery('payment_intent.succeeded', intent('pi_second'))).then((r) => { settled = true; return r })
    await vi.advanceTimersByTimeAsync(3_900)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(200)
    expect((await pending).status).toBe(500)
  })

  it('a payment this site made ready for a booking that is gone is told to ops; a stranger\'s is only acknowledged', async () => {
    const gone = intent('pi_orphan', { metadata: { site: PAYMENT_SITE, booking_id: BOOKING_ID, summary: 'Nassau Sightseeing Tour|2x$90' } })
    expect((await POST(delivery('payment_intent.succeeded', gone))).status).toBe(200)
    const [alert] = opsAlerts()
    expect(alert.subject).toBe('ACTION NEEDED: a payment with no booking, pi_orphan')
    expect((alert.react.props.lines as string[]).join('\n')).toMatch(/255\.00 USD[\s\S]*Nassau Sightseeing Tour/)
    expect((await POST(delivery('payment_intent.succeeded', intent('pi_sister', { metadata: { site: 'elsewhere', booking_id: BOOKING_ID } })))).status).toBe(200)
    expect(opsAlerts()).toHaveLength(1)
  })
})

// Every step after a booking is paid is done once however often the message comes, so one the database would not take is
// no longer only logged: the rest still happen, Stripe is told "not yet", and its repeat does what was left (Dec 21 2026).
describe('stripe webhook: a paid booking with a step left undone', () => {
  const withCode = () => intent('pi_current', { metadata: { booking_id: BOOKING_ID, booking_type: 'tour', coupon_id: 'c1', coupon_discount: '9' } })

  it.each([['the gift card mark', 'gift card'], ['the discount code', 'code']])('%s: the emails still go, Stripe is asked again, and nothing is sent twice', async (_label, step) => {
    seedBooking()
    state.refuses = [step]
    const [first, repeat] = deliveries(2, 'payment_intent.succeeded', withCode())
    expect((await POST(first)).status).toBe(500)
    expect(booking().status).toBe('paid')
    expect([guestConfirmations().length, operatorAlerts().length, state.calendarSynced.length]).toEqual([1, 1, 1])
    expect((await POST(repeat)).status).toBe(200)
    expect(state.settled).toContain(BOOKING_ID)
    expect([guestConfirmations().length, operatorAlerts().length]).toEqual([1, 1])
    expect(paidFlips()).toHaveLength(1)
  })

  it('a gift card that has paid for two trips is told to the office, and to nobody else', async () => {
    seedBooking({ gift_card_id: 'g1', gift_card_amount: 100 })
    state.overspent = true
    const [only] = deliveries(1, 'payment_intent.succeeded', intent('pi_current'))
    expect((await POST(only)).status).toBe(200)
    state.overspent = false
    const alert = state.emails.find((e) => /two trips/.test(e.subject))!
    expect(alert).toMatchObject({ to: ['ops@example.com'], subject: `ACTION NEEDED: one gift card paid for two trips, ${REF}` })
    expect(JSON.stringify(alert.react.props)).toContain('Taken off for the gift card: $100.00')
  })

  it('the reward it was priced with', async () => {
    seedBooking()
    db.tables.user_rewards = [{ id: 'r1', status: 'reserved', used_on_booking_id: BOOKING_ID }]
    const [first, repeat] = deliveries(2, 'payment_intent.succeeded', intent('pi_current', { metadata: { booking_id: BOOKING_ID, reward_id: 'r1' } }))
    db.failUpdate = 'user_rewards'
    expect((await POST(first)).status).toBe(500)
    db.failUpdate = null
    expect((await POST(repeat)).status).toBe(200)
    expect(db.tables.user_rewards[0]).toMatchObject({ status: 'used', used_on_booking_id: BOOKING_ID })
  })

  /** Fails the reward writes from the nth on, as a database that goes away part-way through. */
  const fromTheNth = (n: number) => { let seen = 0; db.beforeUpdate = async (t) => { if (t === 'user_rewards' && ++seen === n - 1) db.failUpdate = 'user_rewards' } }
  const answeringAgain = () => { db.beforeUpdate = null; db.failUpdate = null }
  const named = () => deliveries(2, 'payment_intent.succeeded', intent('pi_current', { metadata: { booking_id: BOOKING_ID, reward_id: 'r1' } }))

  it('a reward let go before the payment landed, and a database that does not answer: owed, not filed as used elsewhere', async () => {
    seedBooking()
    db.tables.user_rewards = [{ id: 'r1', status: 'available', used_on_booking_id: null }]
    const [first, repeat] = named()
    fromTheNth(3)
    expect((await POST(first)).status).toBe(500)
    expect(db.tables.user_rewards[0].status).toBe('available')
    answeringAgain()
    expect((await POST(repeat)).status).toBe(200)
    expect(db.tables.user_rewards[0]).toMatchObject({ status: 'used', used_on_booking_id: BOOKING_ID })
  })

  it('a second reward tied to the booking goes back to the guest, at the second asking too, and is never used up with the first', async () => {
    seedBooking()
    const both = () => db.tables.user_rewards.map((r) => [r.id, r.status, r.used_on_booking_id])
    db.tables.user_rewards = [{ id: 'r1', status: 'reserved', used_on_booking_id: BOOKING_ID }, { id: 'r2', status: 'reserved', used_on_booking_id: BOOKING_ID }]
    const [first, repeat] = named()
    fromTheNth(2)
    expect((await POST(first)).status).toBe(500)
    answeringAgain()
    // Asked again it found r1 no longer held, took "whatever this booking holds" for the one, and used r2 up as well.
    expect((await POST(repeat)).status).toBe(200)
    expect(both()).toEqual([['r1', 'used', BOOKING_ID], ['r2', 'available', null]])
  })

  it('a charge at the full price uses up nothing: a reward left tied to the booking goes back', async () => {
    seedBooking()
    db.tables.user_rewards = [{ id: 'r1', status: 'reserved', used_on_booking_id: BOOKING_ID }]
    const [only] = deliveries(1, 'payment_intent.succeeded', intent('pi_current'))
    expect((await POST(only)).status).toBe(200)
    expect(db.tables.user_rewards[0]).toMatchObject({ status: 'available', used_on_booking_id: null })
  })

  it('a booking with no lines is not written about: Stripe is asked again, and nothing is marked as sent', async () => {
    seedBooking()
    const lines = db.tables.booking_items
    db.tables.booking_items = []
    const [first, repeat] = deliveries(2, 'payment_intent.succeeded', intent('pi_current'))
    expect((await POST(first)).status).toBe(500)
    expect([guestConfirmations().length, operatorAlerts().length, booking().confirmation_email_sent_at]).toEqual([0, 0, null])
    db.tables.booking_items = lines
    expect((await POST(repeat)).status).toBe(200)
    expect([guestConfirmations().length, operatorAlerts().length]).toEqual([1, 1])
  })

  it('a confirmation sent again is the same message to the letter, so Resend knows the repeat for one', async () => {
    // The first was written from the row as it was read, before it was paid: no paid date, and so a different email.
    seedBooking()
    const [first, repeat] = deliveries(2, 'payment_intent.succeeded', intent('pi_current'))
    state.sendEmail = () => Promise.resolve({ ok: false, error: 'timeout' }) // Resend had it, and the answer was slow
    expect((await POST(first)).status).toBe(500)
    state.sendEmail = () => Promise.resolve({ ok: true, id: 'em_test' })
    expect((await POST(repeat)).status).toBe(200)
    const [a, b] = guestConfirmations()
    expect(a.react.props.paidAt).toBe(booking().paid_at)
    expect({ ...b.react.props, subject: b.subject, name: (b as { dedupe?: string }).dedupe }).toEqual({ ...a.react.props, subject: a.subject, name: `booking-confirmed/${BOOKING_ID}` })
  })
})

describe('stripe webhook: a replaced intent never speaks for the booking', () => {
  it('ignores payment_failed on an intent the booking no longer holds', async () => {
    seedBooking({ stripe_payment_id: 'pi_new' })
    const res = await POST(delivery('payment_intent.payment_failed', intent('pi_old', { status: 'requires_payment_method', last_payment_error: { message: 'Your card was declined.' } })))
    expect(res.status).toBe(200)
    expect(booking().status).toBe('pending')
    expect(booking().failed_at).toBeUndefined()
    expect(db.writes).toHaveLength(0)
  })

  it('marks the booking failed when its CURRENT intent is declined', async () => {
    seedBooking({ stripe_payment_id: 'pi_new' })
    const res = await POST(delivery('payment_intent.payment_failed', intent('pi_new', { status: 'requires_payment_method' })))
    expect(res.status).toBe(200)
    expect(booking().status).toBe('failed')
    // A decline is not terminal: the gift value stays with the still-payable intent.
    expect(state.released).toHaveLength(0)
  })

  // Found by the live drill: checkout supersedes a row by canceling its
  // intent first and only then flipping it 'canceled', so the dead row still
  // names that intent and the superseded-intent guard cannot catch a late
  // decline for it. Reviving it to 'failed' showed a superseded checkout as a
  // declined one and put it back in reach of the supersede and twin sweeps.
  it('leaves a canceled booking canceled when a late decline for its own dead intent arrives', async () => {
    seedBooking({ status: 'canceled', stripe_payment_id: 'pi_superseded' })
    const res = await POST(delivery('payment_intent.payment_failed', intent('pi_superseded', { status: 'canceled', cancellation_reason: 'duplicate', last_payment_error: { message: 'Your card was declined.' } })))
    expect(res.status).toBe(200)
    expect(booking().status).toBe('canceled')
    expect(booking().failed_at).toBeUndefined()
    expect(db.writes).toHaveLength(0)
    expect(state.released).toHaveLength(0)
  })

  it('does not revive a row that checkout cancels between the decline read and its write', async () => {
    seedBooking({ stripe_payment_id: 'pi_current' })
    // The supersede's checked flip lands after the handler read 'pending'.
    db.beforeUpdate = async (table, patch) => {
      if (table === 'bookings' && patch.status === 'failed') booking().status = 'canceled'
    }
    const res = await POST(delivery('payment_intent.payment_failed', intent('pi_current', { status: 'requires_payment_method' })))
    expect(res.status).toBe(200)
    expect(booking().status).toBe('canceled')
    expect(booking().failed_at).toBeUndefined()
    const failedWrite = db.writes.find((w) => w.patch.status === 'failed')
    expect(failedWrite?.matched).toEqual([])
  })

  it('ignores payment_intent.canceled on an intent the booking no longer holds', async () => {
    seedBooking({ stripe_payment_id: 'pi_new', gift_card_id: 'g1', gift_card_amount: 50 })
    db.tables.user_rewards = [{ id: 'r1', status: 'reserved', used_on_booking_id: BOOKING_ID }]
    const res = await POST(delivery('payment_intent.canceled', intent('pi_old', { status: 'canceled', cancellation_reason: 'duplicate' })))
    expect(res.status).toBe(200)
    expect(booking().status).toBe('pending')
    expect(state.released).toHaveLength(0)
    expect(db.tables.user_rewards[0]).toMatchObject({ status: 'reserved', used_on_booking_id: BOOKING_ID })
    expect(db.writes).toHaveLength(0)
  })

  // 'duplicate' is included on purpose. The checkout also cancels the
  // booking's CURRENT intent with that reason (a failed resize, a supersede)
  // before a replacement is attached, and it does not always attach one: a
  // mint or attach failure leaves the row pending on the dead intent. This
  // event then frees the reward and the gift value without waiting for the
  // guest's next checkout to end that one.
  it.each(['abandoned', 'duplicate'])(
    'cancels the booking and hands back its gift value and reward when its CURRENT intent is canceled (%s)',
    async (reason) => {
      seedBooking({ stripe_payment_id: 'pi_current', gift_card_id: 'g1', gift_card_amount: 50 })
      db.tables.user_rewards = [{ id: 'r1', status: 'reserved', used_on_booking_id: BOOKING_ID }]
      const res = await POST(delivery('payment_intent.canceled', intent('pi_current', { status: 'canceled', cancellation_reason: reason })))
      expect(res.status).toBe(200)
      expect(booking().status).toBe('canceled')
      expect(state.released).toEqual([BOOKING_ID])
      expect(db.tables.user_rewards[0]).toMatchObject({ status: 'available', used_on_booking_id: null })
    },
  )
})

/**
 * A payment the checkout made ready and could not write onto the booking is canceled there and then, and the guest is
 * asked to tap again. Stripe's message about it used to end the booking between the two taps: the second was told the
 * gift card could not be applied, the page took it off, and asked for the full price (Dec 21 2026).
 */
describe('stripe webhook: the cancellation of a payment no booking carries', () => {
  const canceled = (id: string) => delivery('payment_intent.canceled', intent(id, { status: 'canceled', cancellation_reason: 'abandoned', metadata: { booking_id: BOOKING_ID } }))

  it('leaves a booking that carries none yet as it was, with its gift value and its reward', async () => {
    seedBooking({ stripe_payment_id: null, gift_card_id: 'g1', gift_card_amount: 50 })
    db.tables.user_rewards = [{ id: 'r1', status: 'reserved', used_on_booking_id: BOOKING_ID }]
    expect((await POST(canceled('pi_never_attached'))).status).toBe(200)
    // Nor is the dead payment written onto it, where the next tap would look for a live one.
    expect(booking()).toMatchObject({ status: 'pending', stripe_payment_id: null })
    expect([state.released, db.tables.user_rewards[0].status]).toEqual([[], 'reserved'])
  })

  it('and one given another payment in the moment between reading and writing', async () => {
    seedBooking({ stripe_payment_id: 'pi_old', gift_card_id: 'g1', gift_card_amount: 50 })
    db.beforeUpdate = async (table, patch) => { if (table === 'bookings' && patch.status === 'canceled') booking().stripe_payment_id = 'pi_new' }
    expect((await POST(canceled('pi_old'))).status).toBe(200)
    expect(booking()).toMatchObject({ status: 'pending', stripe_payment_id: 'pi_new' })
    expect(state.released).toEqual([])
  })

  it('a payment that went through is written onto a booking that carries none, and never over another', async () => {
    seedBooking({ stripe_payment_id: null })
    expect((await POST(delivery('payment_intent.succeeded', intent('pi_orphan', { metadata: { booking_id: BOOKING_ID } })))).status).toBe(200)
    expect(booking()).toMatchObject({ status: 'paid', stripe_payment_id: 'pi_orphan' })

    // A decline for a payment this booking never carried, while the guest's next tap gives it another.
    seedBooking({ stripe_payment_id: null })
    db.beforeUpdate = async (table, patch) => { if (table === 'bookings' && patch.stripe_payment_id === 'pi_orphan') booking().stripe_payment_id = 'pi_new' }
    expect((await POST(delivery('payment_intent.payment_failed', intent('pi_orphan', { status: 'requires_payment_method', metadata: { booking_id: BOOKING_ID } })))).status).toBe(200)
    expect(booking()).toMatchObject({ status: 'pending', stripe_payment_id: 'pi_new' })
  })
})

describe('stripe webhook: charge.refunded', () => {
  const charge = (pi: string, over: Row = {}): Row => ({
    id: `ch_${pi}`, object: 'charge', refunded: true, amount: 25500, amount_refunded: 25500,
    payment_intent: pi, metadata: { booking_id: BOOKING_ID }, ...over,
  })

  it('a full refund on the booking\'s own intent cancels it, tells the guest, stands ops down and clears the calendar', async () => {
    seedBooking({ status: 'paid', stripe_payment_id: 'pi_current' })
    const res = await POST(delivery('charge.refunded', charge('pi_current')))
    expect(res.status).toBe(200)
    expect(booking()).toMatchObject({ status: 'refunded', refund_amount: 255, admin_charge: 0 })
    expect(db.rpcs).toEqual([{ fn: 'merge_dispatch', args: { p_booking_id: BOOKING_ID, p_patch: { refunded_at: expect.any(String) }, p_only_if_absent: 'refunded_at' } }])
    expect(booking().refund_settled_at).toEqual(expect.any(String))
    expect(state.cancellations).toEqual([{ id: BOOKING_ID, source: 'dashboard' }])
    expect(state.calendarRemoved).toEqual([BOOKING_ID])
    expect(opsAlerts()).toHaveLength(0)
  })

  // The office was asked to approve a cancellation and refunded it in the Dashboard instead: 90%, so "not a full refund".
  // The guest had their money, the trip stayed on, and nobody was told.
  it('part of the payment, and it covers what a guest who asked to cancel is owed: that is the approval, made at Stripe', async () => {
    const asked = { status: 'paid', stripe_payment_id: 'pi_current', refund_state: 'requested', refund_quoted_cash: 229.5, refund_quoted_gift: 0 }
    seedBooking(asked)
    expect((await POST(delivery('charge.refunded', charge('pi_current', { refunded: false, amount_refunded: 22950 })))).status).toBe(200)
    expect(booking()).toMatchObject({ status: 'refunded', refund_state: 'approved', refund_amount: 229.5 })
    expect(state.cancellations).toEqual([{ id: BOOKING_ID, source: 'dashboard' }])
    expect(state.calendarRemoved).toEqual([BOOKING_ID])
  })

  const AHEAD = [{ date: '2099-01-10', arrival_at: null, departure_at: null }]
  const OVER = [{ date: '2025-01-10', arrival_at: null, departure_at: null }]

  // The refunds page has no way back from a no, so the office sent the $229.50 by hand: read as a kindness, the guest had
  // their money, the trip stayed on, and neither they nor the partner heard a word (a review, Dec 21 2026).
  it('the office had said no, and then sends what was asked for: the trip is off, and it is told as what Stripe sent', async () => {
    seedBooking({ status: 'paid', refund_state: 'declined', refund_decided_by: 'admin-1', refund_quoted_cash: 229.5, refund_quoted_gift: 0, booking_items: AHEAD })
    expect((await POST(delivery('charge.refunded', charge('pi_current', { refunded: false, amount_refunded: 22950 })))).status).toBe(200)
    expect(booking()).toMatchObject({ status: 'refunded', refund_state: 'approved', refund_decided_by: null, refund_amount: 229.5, admin_charge: 25.5, refund_settled_at: expect.any(String) })
    expect([state.cancellations, state.calendarRemoved, opsAlerts()]).toEqual([[{ id: BOOKING_ID, source: 'dashboard' }], [BOOKING_ID], []])
  })

  // With the name of whoever had said no left on it, the guest read "$229.50, less a 10% charge" over a refund of $255.
  it('or all of it: the guest is told all of it', async () => {
    seedBooking({ status: 'paid', refund_state: 'declined', refund_decided_by: 'admin-1', refund_quoted_cash: 229.5, refund_quoted_gift: 0 })
    expect((await POST(delivery('charge.refunded', charge('pi_current')))).status).toBe(200)
    expect(booking()).toMatchObject({ status: 'refunded', refund_decided_by: null, refund_amount: 255, admin_charge: 0 })
  })

  it.each([
    ['a kindness while the request waits', { refund_state: 'requested', refund_quoted_cash: 229.5 }, 5000, /Refund the other \$179\.50/],
    ['a kindness nobody asked for', { refund_state: 'none', refund_quoted_cash: null }, 22950, /taken as a kindness, so the trip goes ahead/],
    ['a kindness after a no', { refund_state: 'declined', refund_quoted_cash: 229.5 }, 5000, /taken as a kindness, so the trip goes ahead/],
  ])('part of the payment, for %s: the trip stays on, and the office is told that it does', async (_label, over, cents, words) => {
    seedBooking({ status: 'paid', stripe_payment_id: 'pi_current', booking_items: AHEAD, ...over })
    const [first, repeat] = deliveries(2, 'charge.refunded', charge('pi_current', { refunded: false, amount_refunded: cents }))
    expect((await POST(first)).status).toBe(200)
    expect(booking()).toMatchObject({ status: 'paid', ...over })
    expect([state.cancellations, state.calendarRemoved]).toEqual([[], []])
    expect(opsAlerts().map((m) => m.subject)).toEqual([`${REF}: part of a payment was refunded, and the trip is still on`])
    expect(opsAlerts()[0].react.props.body).toMatch(words)
    expect((opsAlerts()[0].react.props.lines as string[]).join('\n')).toContain(`Refunded so far: $${(cents / 100).toFixed(2)} of $255.00`)
    // Said again under the same name, which the mail service drops; more sent back is another.
    await POST(repeat)
    await POST(delivery('charge.refunded', charge('pi_current', { refunded: false, amount_refunded: cents + 100 })))
    const names = opsAlerts().map((m) => (m as unknown as { dedupe: string }).dedupe)
    expect(names).toEqual([`part-refunded/pi_current/${cents}`, `part-refunded/pi_current/${cents}`, `part-refunded/pi_current/${cents + 100}`])
  })

  it.each([
    ['nobody asked', { refund_state: 'none' }],
    ['the office had said no', { refund_state: 'declined', refund_quoted_cash: 229.5 }],
  ])('part of the payment, after the trip (%s): a kindness, and nothing to tell anybody', async (_label, over) => {
    seedBooking({ status: 'paid', booking_items: OVER, ...over })
    expect((await POST(delivery('charge.refunded', charge('pi_current', { refunded: false, amount_refunded: 22950 })))).status).toBe(200)
    expect([booking().status, state.cancellations, opsAlerts()]).toEqual(['paid', [], []])
  })

  it('the office could not be told that the trip is still on: Stripe is asked to say it again', async () => {
    seedBooking({ status: 'paid', booking_items: AHEAD, refund_state: 'none' })
    state.sendEmail = () => Promise.resolve({ ok: false, error: 'resend down' })
    expect((await POST(delivery('charge.refunded', charge('pi_current', { refunded: false, amount_refunded: 5000 })))).status).toBe(500)
  })

  it('whether anybody asked cannot be read: Stripe is asked to say it again', async () => {
    seedBooking({ status: 'paid', stripe_payment_id: 'pi_current', refund_state: 'requested', refund_quoted_cash: 229.5 })
    db.failRead = 'bookings'
    expect((await POST(delivery('charge.refunded', charge('pi_current', { refunded: false, amount_refunded: 22950 })))).status).toBe(500)
  })

  it('a refund of a stale intent leaves the paid booking alone', async () => {
    // The duplicate-charge cleanup the ops alert asks for: refund the OTHER intent.
    seedBooking({ status: 'paid', stripe_payment_id: 'pi_current' })
    const res = await POST(delivery('charge.refunded', charge('pi_stale')))
    expect(res.status).toBe(200)
    expect(booking()).toMatchObject({ status: 'paid', stripe_payment_id: 'pi_current' })
    expect(booking().refund_amount).toBeUndefined()
    expect(db.rpcs).toHaveLength(0)
    expect(state.cancellations).toHaveLength(0)
    expect(state.calendarRemoved).toHaveLength(0)
  })

  // Ops used to be paged, "Nothing will retry it", because the booking was already marked and a repeat found nothing to
  // do. The repeat now does what was left, and the job that finishes things tells ops if it never can (lib/unfinished).
  it.each([{ customer: 'failed', ops: 'sent' }, { customer: 'sent', ops: 'failed' }, { customer: 'sent', ops: 'sent', driver: 'failed' }, { customer: 'pending', ops: 'sent' }])(
    'an email of a Dashboard refund that failed (%o): Stripe is asked again, and the repeat finishes it',
    async (result) => {
      seedBooking({ status: 'paid', stripe_payment_id: 'pi_current' })
      state.cancellationResult = result
      const [first, repeat, third] = deliveries(3, 'charge.refunded', charge('pi_current'))
      expect((await POST(first)).status).toBe(500)
      expect(booking()).toMatchObject({ status: 'refunded' })
      expect(booking().refund_settled_at ?? null).toBeNull()
      // The calendar is cleared whatever became of the emails.
      expect(state.calendarRemoved).toEqual([BOOKING_ID])
      state.cancellationResult = { customer: 'sent', ops: 'sent' }
      expect((await POST(repeat)).status).toBe(200)
      expect(booking().refund_settled_at).toEqual(expect.any(String))
      const asked = state.cancellations.length
      expect((await POST(third)).status).toBe(200)
      expect(state.cancellations).toHaveLength(asked)
    },
  )

  it('a redelivered refund does nothing twice', async () => {
    seedBooking({ status: 'paid', stripe_payment_id: 'pi_current' })
    const evt = deliveries(2, 'charge.refunded', charge('pi_current'))
    expect((await POST(evt[0])).status).toBe(200)
    expect((await POST(evt[1])).status).toBe(200)
    expect(state.cancellations).toHaveLength(1)
    expect(opsAlerts()).toHaveLength(0)
    expect(state.calendarRemoved).toEqual([BOOKING_ID])
  })

  it('one cut off just after the booking was marked is picked up by the repeat: the gift card share, the emails, the calendar', async () => {
    seedBooking({ status: 'refunded', refund_state: 'approved', refund_decided_by: null, refund_settled_at: null, refund_amount: 155, gift_card_id: 'g1', gift_card_amount: 100 })
    const res = await POST(delivery('charge.refunded', charge('pi_current', { amount: 15500, amount_refunded: 15500 })))
    expect(res.status).toBe(200)
    expect(state.credited).toEqual([[BOOKING_ID, 100]])
    expect(state.cancellations).toEqual([{ id: BOOKING_ID, source: 'dashboard' }])
    expect(booking()).toMatchObject({ admin_charge: 0, refund_settled_at: expect.any(String) })
  })

  it('a gift card share that would not land is owed, and Stripe is asked again', async () => {
    seedBooking({ status: 'paid', gift_card_id: 'g1', gift_card_amount: 100 })
    state.refuses = ['gift card']
    const [first, repeat] = deliveries(2, 'charge.refunded', charge('pi_current', { amount: 15500, amount_refunded: 15500 }))
    expect((await POST(first)).status).toBe(500)
    expect(state.credited).toEqual([])
    expect((await POST(repeat)).status).toBe(200)
    expect(state.credited).toEqual([[BOOKING_ID, 100]])
  })

  // The office lets the 10% go too, days later. The account page went on saying "$229.50 refunded", and $25.50 was kept.
  it.each([
    ['approved here', { refund_decided_by: 'admin-1', refund_amount: 229.5 }, { refund_amount: 255, refund_quoted_cash: 255, admin_charge: 0 }],
    ['made at Stripe', { refund_decided_by: null, refund_amount: 229.5 }, { refund_amount: 255, admin_charge: 0 }],
    ['approved here, with a gift card in it', { refund_decided_by: 'admin-1', gift_card_id: 'g1', gift_card_amount: 100, refund_amount: 229.5, refund_quoted_cash: 129.5, refund_quoted_gift: 100 }, { refund_amount: 255, refund_quoted_cash: 155, admin_charge: 0 }],
  ])('the rest of a finished refund sent back later, by hand (%s): our record follows, and nobody is written to again', async (_label, over, want) => {
    const done = { status: 'refunded', refund_state: 'approved', refund_settled_at: '2026-12-01T00:00:00Z', refund_quoted_cash: 229.5, refund_quoted_gift: 0, admin_charge: 25.5 }
    seedBooking({ ...done, ...over })
    const [first, repeat] = deliveries(2, 'charge.refunded', charge('pi_current', { amount_refunded: 'gift_card_id' in over ? 15500 : 25500 }))
    for (const d of [first, repeat]) expect((await POST(d)).status).toBe(200)
    expect(booking()).toMatchObject({ status: 'refunded', ...want })
    expect([state.cancellations, state.credited, opsAlerts()]).toEqual([[], [], []])
    // In part, too.
    seedBooking({ ...done, refund_decided_by: 'admin-1', refund_amount: 229.5 })
    expect((await POST(delivery('charge.refunded', charge('pi_current', { refunded: false, amount_refunded: 24000 })))).status).toBe(200)
    expect(booking()).toMatchObject({ refund_amount: 240, admin_charge: 15 })
    // Stripe's message about the refund itself says nothing new.
    seedBooking({ ...done, refund_decided_by: 'admin-1', refund_amount: 229.5 })
    expect((await POST(delivery('charge.refunded', charge('pi_current', { refunded: false, amount_refunded: 22950 })))).status).toBe(200)
    expect(booking()).toMatchObject({ refund_amount: 229.5, admin_charge: 25.5 })
  })

  it('the office\'s own refund is left to the office: Stripe\'s message about it changes nothing', async () => {
    seedBooking({ status: 'refunded', refund_state: 'approved', refund_decided_by: 'admin-1', refund_settled_at: null, refund_amount: 229.5, refund_quoted_cash: 229.5, refund_quoted_gift: 0 })
    expect((await POST(delivery('charge.refunded', charge('pi_current', { refunded: false, amount_refunded: 22950 })))).status).toBe(200)
    expect([state.cancellations, state.credited, state.calendarRemoved]).toEqual([[], [], []])
  })

  // The office approved $229.50 and sent the other $25.50 by hand while Approve was still telling everybody. Written
  // there and then, the guest read either sum; so Stripe is asked again, and by then it is finished (a review, Dec 21 2026).
  it('more sent by hand while the office\'s own is being finished: asked again, and written down once it is', async () => {
    const approved = { status: 'refunded', refund_state: 'approved', refund_decided_by: 'admin-1', refund_amount: 229.5, refund_quoted_cash: 229.5, refund_quoted_gift: 0 }
    seedBooking({ ...approved, refund_settled_at: null })
    const [first, repeat] = deliveries(2, 'charge.refunded', charge('pi_current'))
    expect((await POST(first)).status).toBe(500)
    expect(booking()).toMatchObject({ refund_amount: 229.5 })
    booking().refund_settled_at = '2026-12-21T17:00:09Z'
    booking().admin_charge = 25.5
    expect((await POST(repeat)).status).toBe(200)
    expect(booking()).toMatchObject({ refund_amount: 255, refund_quoted_cash: 255, admin_charge: 0 })
    expect([state.cancellations, opsAlerts()]).toEqual([[], []])
  })

  // $229.50 by hand for a guest who asked, with the mail server down; then the other $25.50 by hand. Once the mail server
  // was back the guest read $229.50 of a refund of $255 (a review, Dec 21 2026).
  it('made at Stripe and more sent before it is finished: the guest is told all of it, and that is what is kept', async () => {
    seedBooking({ status: 'paid', refund_state: 'requested', refund_quoted_cash: 229.5, refund_quoted_gift: 0 })
    state.cancellationResult = { customer: 'failed', ops: 'failed' }
    expect((await POST(delivery('charge.refunded', charge('pi_current', { refunded: false, amount_refunded: 22950 })))).status).toBe(500)
    expect(booking()).toMatchObject({ status: 'refunded', refund_amount: 229.5 })
    expect(booking().refund_settled_at ?? null).toBeNull()
    state.cancellationResult = { customer: 'sent', ops: 'sent' }
    expect((await POST(delivery('charge.refunded', charge('pi_current')))).status).toBe(200)
    expect(booking()).toMatchObject({ refund_amount: 255, admin_charge: 0, refund_settled_at: expect.any(String) })
  })
})

describe('stripe webhook: a gift card whose purchase is refunded', () => {
  const CARD = '3b9a7c1e-5d2f-4a6b-8c0d-1e2f3a4b5c6d'
  const refund = () => ({ id: 'ch_gift', object: 'charge', refunded: true, amount: 10000, amount_refunded: 10000, payment_intent: 'pi_gift', metadata: {} })
  const card = () => db.tables.gift_cards[0]
  beforeEach(() => { db.tables.gift_cards = [{ id: CARD, code: 'MAPL-ACDE-FHJK', status: 'active', initial_amount: 100, balance: 100, stripe_payment_id: 'pi_gift' }] })

  it('is worth nothing from then on', async () => {
    expect((await POST(delivery('charge.refunded', refund()))).status).toBe(200)
    expect(card()).toMatchObject({ status: 'void', balance: 0 })
    expect(opsAlerts()).toHaveLength(0)
  })

  // The errors were dropped: Stripe was told all was well, the buyer had their money back, and the card stayed good.
  it.each([['could not be looked up', 'failRead'], ['could not be voided', 'failUpdate']] as const)('one that %s is asked about again, never left good', async (_label, how) => {
    const [first, repeat] = deliveries(2, 'charge.refunded', refund())
    db[how] = 'gift_cards'
    expect((await POST(first)).status).toBe(500)
    expect(card().status).toBe('active')
    db[how] = null
    expect((await POST(repeat)).status).toBe(200)
    expect(card()).toMatchObject({ status: 'void', balance: 0 })
  })

  it('in part: it is still good for all of it, and the office is told', async () => {
    expect((await POST(delivery('charge.refunded', { ...refund(), refunded: false, amount_refunded: 4000 }))).status).toBe(200)
    expect(card()).toMatchObject({ status: 'active', balance: 100 })
    expect(opsAlerts().map((m) => m.subject)).toEqual(['Part of a gift card was refunded, and the card is still good'])
    expect(opsAlerts()[0].react.props.body).toContain('it can still be spent for $100.00')
    // A payment that is nobody's here is a sister site's: acknowledged.
    db.tables.gift_cards = []
    expect((await POST(delivery('charge.refunded', { ...refund(), refunded: false, amount_refunded: 4100 }))).status).toBe(200)
    expect(opsAlerts()).toHaveLength(1)
  })

  it('when it had already paid for a trip, ops hear how much, on the repeat too if the alert did not go', async () => {
    card().balance = 40
    db.tables.gift_card_redemptions = [{ id: 'gr1', gift_card_id: CARD, amount: 60, status: 'spent' }, { id: 'gr0', gift_card_id: CARD, amount: 25, status: 'released' }]
    const [first, repeat] = deliveries(2, 'charge.refunded', refund())
    state.sendEmail = () => Promise.resolve({ ok: false, error: 'resend down' })
    expect((await POST(first)).status).toBe(500)
    state.sendEmail = () => Promise.resolve({ ok: true, id: 'em_test' })
    expect((await POST(repeat)).status).toBe(200)
    // From the ledger: the balance is emptied by then.
    for (const alert of opsAlerts()) expect((alert.react.props.lines as string[]).join('\n')).toMatch(/Already spent: \$60\.00/)
    expect(opsAlerts()).toHaveLength(2)
  })
})

// The default driver a new paid ride is given is the saved driver as saved now
// (lib/default-driver, Nov 25 2026): a fleet manager can change their van or
// number in the driver portal, and the constant would carry the old one.
// These run on a site with a default driver (the made-up one above); the last
// test is this site, which has none.
describe('stripe webhook: the default driver', () => {
  beforeEach(() => { dd.useSynthetic = true })

  it('stamps the saved default driver with the details saved now', async () => {
    seedBooking({ booking_type: 'transfer' })
    db.tables.drivers = [
      { id: 'd1', name: 'Andre Rolle', whatsapp: '+1 242 555 0177', vehicle: 'Toyota Voxy', colour: 'white', plate: 'PX 0001', active: true },
      { id: 'd2', name: 'Andre Rolle', whatsapp: '+1 242 555 0178', vehicle: 'Toyota Hiace', colour: 'grey', plate: 'PX 0002', active: false },
    ]
    const res = await POST(delivery('payment_intent.succeeded', intent('pi_current')))
    expect(res.status).toBe(200)
    expect(booking()).toMatchObject({ status: 'paid', driver_name: 'Andre Rolle', driver_phone: '+1 242 555 0177', driver_vehicle: 'Toyota Voxy, white', driver_plate: 'PX 0001' })
  })

  it('stamps the constant when no single working driver of that name can be read', async () => {
    const { DEFAULT_DRIVER } = await import('@/lib/dispatch')
    expect(DEFAULT_DRIVER).toEqual(dd.synthetic)
    seedBooking({ booking_type: 'transfer' })
    db.tables.drivers = []
    const res = await POST(delivery('payment_intent.succeeded', intent('pi_current')))
    expect(res.status).toBe(200)
    expect(booking()).toMatchObject({ status: 'paid', ...DEFAULT_DRIVER })
  })

  it('never stamps a tour, and never overwrites a driver already on the booking', async () => {
    seedBooking({ booking_type: 'transfer', driver_name: 'Ann Lee', driver_phone: '+1 242 555 0101' })
    db.tables.drivers = [{ id: 'd1', name: 'Andre Rolle', whatsapp: '+1 242 555 0177', vehicle: 'Toyota Voxy', colour: 'white', plate: 'PX 0001', active: true }]
    await POST(delivery('payment_intent.succeeded', intent('pi_current')))
    expect(booking()).toMatchObject({ status: 'paid', driver_name: 'Ann Lee', driver_phone: '+1 242 555 0101' })
    seedBooking()
    await POST(delivery('payment_intent.succeeded', intent('pi_current')))
    expect(booking()).toMatchObject({ status: 'paid', driver_name: null, driver_phone: null })
  })

  it('stamps it exactly once when Stripe delivers the same payment twice at the same moment', async () => {
    seedBooking({ booking_type: 'transfer', total_paid: 199, subtotal: 162, booking_fee: 37 })
    db.tables.drivers = []
    const bothRead = barrier(2)
    db.beforeUpdate = async (table, patch) => { if (table === 'bookings' && patch.status === 'paid') await bothRead() }
    const [a, b] = deliveries(2, 'payment_intent.succeeded', intent('pi_current', { amount: 19900, amount_received: 19900 }))
    const [ra, rb] = await Promise.all([POST(a), POST(b)])
    expect(ra.status).toBe(200)
    expect(rb.status).toBe(200)
    expect(paidFlips()).toHaveLength(1)
    expect(db.writes.filter((w) => w.table === 'bookings' && 'driver_name' in w.patch && w.matched.length > 0)).toHaveLength(1)
    expect(booking()).toMatchObject({ status: 'paid', ...dd.synthetic })
  })

  it('this site stamps Jermaine on a paid ride, as saved in the roster once he is, and still sends both emails', async () => {
    dd.useSynthetic = false
    const real = await vi.importActual<typeof import('@/lib/dispatch')>('@/lib/dispatch')
    expect(real.DEFAULT_DRIVER?.driver_name).toBe('Jermaine')
    // Not yet saved in the roster (another driver is): the constant, his published number, vehicle and plate to be confirmed.
    seedBooking({ booking_type: 'transfer' })
    db.tables.drivers = [{ id: 'd1', name: 'Andre Rolle', whatsapp: '+1 242 555 0177', vehicle: 'Toyota Voxy', colour: 'white', plate: 'PX 0001', active: true }]
    const res = await POST(delivery('payment_intent.succeeded', intent('pi_current')))
    expect(res.status).toBe(200)
    expect(booking()).toMatchObject({ status: 'paid', ...real.DEFAULT_DRIVER })
    expect(db.froms).toContain('drivers')
    expect(guestConfirmations()).toHaveLength(1)
    expect(operatorAlerts()).toHaveLength(1)
  })

  it('once Jermaine is saved in the roster, a paid ride carries his saved van and plate', async () => {
    dd.useSynthetic = false
    seedBooking({ booking_type: 'transfer' })
    db.tables.drivers = [{ id: 'd1', name: 'Jermaine', whatsapp: '+1 242 555 0177', vehicle: 'Toyota Voxy', colour: 'white', plate: 'PX 0001', active: true }]
    const res = await POST(delivery('payment_intent.succeeded', intent('pi_current')))
    expect(res.status).toBe(200)
    expect(booking()).toMatchObject({ status: 'paid', driver_name: 'Jermaine', driver_phone: '+1 242 555 0177', driver_vehicle: 'Toyota Voxy, white', driver_plate: 'PX 0001' })
    expect(guestConfirmations()).toHaveLength(1)
    expect(operatorAlerts()).toHaveLength(1)
  })
})

// The family's other two sites share one Stripe account (Dec 12 2026), and Stripe
// sends every event in an account to every webhook in it, so this site may hear
// theirs one day. An event this site never caused is acknowledged and left
// alone: a 500 makes Stripe retry it for three days and email the owner that the
// endpoint is failing.
describe('stripe webhook: a sister site\'s payments, should the sites share one Stripe account', () => {
  const GIFT_ID = '3b9a7c1e-5d2f-4a6b-8c0d-1e2f3a4b5c6d'
  const OTHER_SITES_GIFT = '7e6d5c4b-3a29-4180-9f7e-6d5c4b3a2918'
  const giftIntent = (kind: string, giftId: string) =>
    intent('pi_gift', { metadata: { kind, gift_card_id: giftId }, amount: 10000, amount_received: 10000 })

  it.each(['bs_gift_card', 'gift_card', 'do_gift_card'])('a %s sale of a card this site never sold is acknowledged, and nothing is activated or sent', async (kind) => {
    db.tables.gift_cards = [{ id: GIFT_ID, status: 'pending' }]
    const res = await POST(delivery('payment_intent.succeeded', giftIntent(kind, OTHER_SITES_GIFT)))
    expect(res.status).toBe(200)
    expect(state.giftActivated).toEqual([])
    expect(db.writes).toHaveLength(0)
    expect(state.emails).toHaveLength(0)
  })

  it('a card id that is not a UUID is acknowledged without being looked up', async () => {
    const res = await POST(delivery('payment_intent.succeeded', giftIntent('bs_gift_card', 'gc_from_elsewhere')))
    expect(res.status).toBe(200)
    expect(db.froms).not.toContain('gift_cards')
    expect(state.giftActivated).toEqual([])
  })

  it('this site\'s own card is activated and delivered', async () => {
    db.tables.gift_cards = [{ id: GIFT_ID, status: 'pending' }]
    const res = await POST(delivery('payment_intent.succeeded', giftIntent('bs_gift_card', GIFT_ID)))
    expect(res.status).toBe(200)
    expect(state.giftActivated).toEqual([GIFT_ID])
  })

  it.each(['gift_card', 'do_gift_card'])('a sister site\'s kind (%s) never activates a card here, whatever id it names', async (kind) => {
    db.tables.gift_cards = [{ id: GIFT_ID, status: 'pending' }]
    const res = await POST(delivery('payment_intent.succeeded', giftIntent(kind, GIFT_ID)))
    expect(res.status).toBe(200)
    expect(db.froms).not.toContain('gift_cards')
    expect(state.giftActivated).toEqual([])
    expect(db.writes).toHaveLength(0)
    expect(state.emails).toHaveLength(0)
  })

  it('this site\'s own card whose delivery failed still asks Stripe to retry', async () => {
    db.tables.gift_cards = [{ id: GIFT_ID, status: 'pending' }]
    state.giftDelivered = false
    const res = await POST(delivery('payment_intent.succeeded', giftIntent('bs_gift_card', GIFT_ID)))
    expect(res.status).toBe(500)
    expect(state.giftActivated).toEqual([GIFT_ID])
  })

  it('a card lookup that errors is never read as "not ours": Stripe retries', async () => {
    db.tables.gift_cards = [{ id: GIFT_ID, status: 'pending' }]
    db.failRead = 'gift_cards'
    const res = await POST(delivery('payment_intent.succeeded', giftIntent('bs_gift_card', GIFT_ID)))
    expect(res.status).toBe(500)
    expect(state.giftActivated).toEqual([])
  })

  it.each(['payment_intent.succeeded', 'payment_intent.payment_failed', 'payment_intent.canceled'])(
    '%s naming a booking id that is not a UUID is acknowledged, and no booking is touched',
    async (type) => {
      seedBooking({ status: 'pending', stripe_payment_id: 'pi_current' })
      const res = await POST(delivery(type, intent('pi_elsewhere', { metadata: { booking_id: 'MAPL-1234', booking_type: 'tour' } })))
      expect(res.status).toBe(200)
      expect(booking()).toMatchObject({ status: 'pending', stripe_payment_id: 'pi_current' })
      expect(db.writes).toHaveLength(0)
      expect(state.emails).toHaveLength(0)
    },
  )

  it('a refund whose charge names a booking id that is not a UUID is acknowledged, and no booking is touched', async () => {
    seedBooking({ status: 'paid', stripe_payment_id: 'pi_current' })
    const res = await POST(delivery('charge.refunded', {
      id: 'ch_elsewhere', object: 'charge', refunded: true, amount: 5000, amount_refunded: 5000,
      payment_intent: 'pi_elsewhere', metadata: { booking_id: 'R-9' },
    }))
    expect(res.status).toBe(200)
    expect(booking()).toMatchObject({ status: 'paid', stripe_payment_id: 'pi_current' })
    // The refund's own intent is looked for (and matches nothing); no write lands.
    expect(db.writes.filter((w) => w.matched.length > 0)).toHaveLength(0)
    expect(state.cancellations).toHaveLength(0)
  })
})

// A deployment without OPERATIONS_EMAIL mails a guest's name, phone and hotel to
// the fallback list, so nobody but this site's own inbox may ever be on it.
describe('stripe webhook: the operator alert with no OPERATIONS_EMAIL set', () => {
  it('goes to this site\'s own contact inbox alone', async () => {
    const saved = process.env.OPERATIONS_EMAIL
    delete process.env.OPERATIONS_EMAIL
    try {
      seedBooking()
      const res = await POST(delivery('payment_intent.succeeded', intent('pi_current')))
      expect(res.status).toBe(200)
      const alerts = operatorAlerts()
      expect(alerts).toHaveLength(1)
      expect(alerts[0].to).toEqual(['contact@mapltoursbahamas.com'])
    } finally {
      process.env.OPERATIONS_EMAIL = saved
    }
  })
})
