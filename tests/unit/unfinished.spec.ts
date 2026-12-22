import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { render } from '@react-email/render'
import { announceNow, LAST_ROUND_STARTS_MS } from '@/lib/email/announce'
import { CONFIRMATION_SEND } from '@/lib/email/confirmation-send'
import { sendEmail } from '@/lib/email/send'
import { finishWhatWasBegun } from '@/lib/unfinished'
import { SITE_HOST } from '@/lib/region'
import { moneyDb, type Row } from '../stubs/money-db'

/**
 * What a request began and never finished (lib/unfinished).
 *
 * Every outside call of every purchase and refund was failed in turn against a real Postgres (Dec 21 2026), and an hour
 * later, with every scheduled job run, a guest was still owed a refund, a gift card its share, and the partner a word
 * about a ride, with nobody told. The job that now looks for these calls the code that should have finished them, so it
 * is driven here through the real senders, the real refund and the real claims, over a pretend database.
 */

const ctx = vi.hoisted(() => ({ client: null as unknown, calendar: [] as string[], added: [] as string[], back: [] as string[] }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ctx.client }))
vi.mock('@/lib/google-calendar', () => ({
  removeBookingFromCalendar: async (id: string) => { ctx.calendar.push(id); return { ok: true } },
  syncBookingToCalendar: async (b: { id: string }) => { ctx.added.push(b.id); return { ok: true } },
  updateBookingInCalendar: async (b: { id: string }, items: unknown[]) => { ctx.back.push(`${b.id} ${items.length}`); return { ok: true } },
}))
vi.mock('@/lib/travel-party-server', () => ({ travelPartyUrl: () => null, sendPartyCancellation: async () => {} }))
vi.mock('@/lib/email/send', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/email/send')>()),
  sendEmail: vi.fn(),
}))
// The job's own door makes a Stripe client of its own: never the real one.
vi.mock('stripe', () => ({ default: class { refunds = { list: (p: never) => refunds.list(p) } } }))
const mail = vi.mocked(sendEmail)
type Mail = Parameters<typeof sendEmail>[0]

const NOW = Date.parse('2027-01-12T18:00:00Z')
const MIN = 60_000
const HOUR = 60 * MIN
const ago = (ms: number) => new Date(NOW - ms).toISOString()

let d: ReturnType<typeof moneyDb>
/** Emails the mail server will not take, by the start of their name; and the ones it took, by name. */
let down: string[] = []
const went = () => mail.mock.calls.map(([m]) => m).filter((m) => !down.some((x) => m.dedupe?.startsWith(x))).map((m) => m.dedupe)
const asked = () => mail.mock.calls.map(([m]) => m)

let n = 0
function booking(over: Row = {}): Row {
  n += 1
  const row: Row = {
    id: `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`, status: 'paid', booking_type: 'transfer', first_name: 'Ana', last_name: 'Lee', email: 'ana@example.com', phone: '+1 415 555 0100',
    country: 'US', pickup: null, dropoff: null, special_requests: null, total_paid: 180, subtotal: 150, booking_fee: 30, transport_cost: null, reward_discount: null, currency: 'usd',
    stripe_payment_id: null, gift_card_id: null, gift_card_amount: null, pickup_time: null, paid_at: ago(HOUR), confirmation_email_sent_at: null, operator_email_sent_at: null,
    refund_state: 'none', refund_requested_at: null, refund_decided_at: null, refund_decided_by: null, refund_settled_at: null, refunded_at: null, refund_amount: null, admin_charge: null,
    refund_quoted_amount: null, refund_quoted_cash: null, refund_quoted_gift: null, refund_decline_reason: null, cancellation_email_sent_at: null, ops_cancellation_email_sent_at: null,
    booking_items: [{
      experience_id: null, title: 'Atlantis', destination: 'Paradise Island', travelers: 2, date: '2027-02-01', price_per_person: 180, line_total: 180, item_type: 'transfer', airport: 'NAS',
      hotel: 'The Cove Atlantis', zone: 'NAS:paradise-island', trip_type: 'one_way', arrival_flight: 'AA123', arrival_at: '2027-02-01T14:00:00+00:00', departure_flight: null, departure_at: null, passengers: 2,
    }],
    ...over,
  }
  d.tables.bookings.push(row)
  return row
}
const TOLD = { confirmation_email_sent_at: ago(59 * MIN), operator_email_sent_at: ago(59 * MIN) }
/** A booking whose emails went, with the proof they left. */
function toldBooking(over: Row = {}): Row {
  const b = booking({ ...TOLD, ...over })
  for (const name of [`booking-confirmed/${b.id}`, `operator-alert/${b.id}`]) d.tables.sent_emails.push({ name })
  return b
}
const refOf = (r: Row) => `MAPL-${String(r.id).slice(0, 8).toUpperCase()}`
const words = async (m: Mail) => (await render(m.react as never, { plainText: true })).replace(/\s+/g, ' ')

/** Stripe's refunds, as far as this code sees them. */
type Made = { id: string; amount: number; key?: string; metadata: Record<string, string>; status: string }
const stripe = {
  made: [] as Made[],
  /** 'slow' takes it and lets nobody know: it is on the list only once it `lands`. 'broken' fails by itself, and answers that key so for a day. */
  says: 'yes' as 'yes' | 'no' | 'nothing' | 'slow' | 'broken',
  onItsWay: [] as Made[],
  brokenKeys: new Set<string>(),
  /** What the bank card paid, in cents: more than that cannot go back. */
  paid: 8000,
  /** Every refund of the account, newest first, as the job asks for them all; and what it asked. */
  account: [] as Row[],
  looked: [] as Row[],
}
const stripeSays = (message: string, statusCode?: number) => Object.assign(new Error(message), { statusCode })
const lands = () => { stripe.made.push(...stripe.onItsWay.splice(0)); stripe.says = 'yes' }
const refunds = {
  list: async (p: { payment_intent?: string; starting_after?: string; limit?: number }) => {
    if (stripe.says === 'nothing') throw stripeSays('no answer')
    if (p.payment_intent) return { data: stripe.made, has_more: false }
    stripe.looked.push(p)
    const at = p.starting_after ? stripe.account.findIndex((r) => r.id === p.starting_after) + 1 : 0
    const data = stripe.account.slice(at, at + (p.limit ?? 10))
    return { data, has_more: at + data.length < stripe.account.length }
  },
  create: async (p: { amount: number; metadata: Record<string, string> }, o?: { idempotencyKey?: string }) => {
    const key = o?.idempotencyKey ?? ''
    if (stripe.says === 'no') throw stripeSays('This account cannot currently make refunds.', 400)
    if (stripe.says === 'nothing') throw stripeSays('no answer')
    if (stripe.brokenKeys.has(key)) throw stripeSays('An unknown error occurred', 500)
    if (stripe.says === 'broken') { stripe.brokenKeys.add(key); stripe.says = 'yes'; throw stripeSays('An unknown error occurred', 500) }
    if (stripe.made.reduce((sum, r) => sum + r.amount, 0) + p.amount > stripe.paid) throw stripeSays('Refund amount is greater than unrefunded amount on charge', 400)
    const r = { id: `re_${stripe.made.length + 1}`, amount: p.amount, key, metadata: p.metadata, status: 'succeeded' }
    if (stripe.says === 'slow') { stripe.onItsWay.push(r); throw stripeSays('Request timed out after 3000ms') }
    stripe.made.push(r)
    return r
  },
}
const run = (at = NOW, dry = false) => finishWhatWasBegun(d.client, { refunds } as never, at, dry)

beforeEach(() => {
  n = 0
  down = []
  ctx.calendar = []
  ctx.added = []
  ctx.back = []
  Object.assign(stripe, { made: [], says: 'yes', onItsWay: [], paid: 8000, account: [], looked: [] })
  stripe.brokenKeys.clear()
  d = moneyDb({ bookings: [], gift_cards: [], gift_card_redemptions: [], sent_emails: [] })
  ctx.client = d.client
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  // As sendEmail does: the mail service has it, and that is written down under its name.
  mail.mockReset().mockImplementation(async (m) => {
    if (down.some((x) => m.dedupe?.startsWith(x))) return { ok: false, error: 'internal server error' }
    if (m.dedupe && !d.tables.sent_emails.some((r) => r.name === m.dedupe)) d.tables.sent_emails.push({ name: m.dedupe })
    return { ok: true, id: 'em_1' }
  })
  process.env.OPERATIONS_EMAIL = 'office@example.com'
  process.env.DRIVER_NOTIFY_EMAIL = 'partner@example.com'
  process.env.TOUR_OPERATOR_EMAIL = 'partner@example.com'
  for (const m of ['error', 'warn', 'log'] as const) vi.spyOn(console, m).mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('a paid booking somebody was not told about', () => {
  test('paid by gift card while the mail server was down: the guest and the partner are both told, once', async () => {
    const b = booking()
    expect(await run()).toMatchObject({ found: 1, finished: [`${refOf(b)}, booking emails`], stillOwed: [], deferred: 0, unread: [] })
    expect(asked().map((m) => m.to)).toEqual(expect.arrayContaining(['ana@example.com', ['office@example.com', 'partner@example.com']]))
    expect((await run(NOW + 15 * MIN)).found).toBe(0)
    expect((await run(NOW + 30 * MIN)).found).toBe(0)
    expect(mail).toHaveBeenCalledTimes(2)
    // What cut the emails off cut the office's calendar off with them.
    expect(ctx.added).toEqual([b.id])
  })

  test('one whose lines cannot be found is never written about: the office is told instead', async () => {
    // "ITINERARY · 0 EXPERIENCES" is what the guest was sent, and the partner was told to drive nobody anywhere.
    const b = booking({ booking_items: [] })
    expect(await run()).toMatchObject({ found: 1, finished: [], stillOwed: [`${refOf(b)}, booking emails`] })
    expect(asked().map((m) => m.subject)).toEqual([`ACTION NEEDED: Booking emails not delivered, ${refOf(b)}`])
    expect([b.confirmation_email_sent_at, b.operator_email_sent_at]).toEqual([null, null])
  })

  test('marked as sent with nothing to show for it: the request stopped between the mark and the send', async () => {
    const b = booking(TOLD)
    d.tables.sent_emails.push({ name: `booking-confirmed/${b.id}` })
    expect(await run()).toMatchObject({ found: 1, stillOwed: [] })
    // The guest's has its proof. The partner's had none, and the desk said "Sent".
    expect(went()).toEqual([`operator-alert/${b.id}`])
    expect((await run(NOW + 15 * MIN)).found).toBe(0)
  })

  test('a mark only minutes old may still be going out, and one a day old is taken at its word', async () => {
    booking({ paid_at: ago(6 * MIN), confirmation_email_sent_at: ago(2 * MIN), operator_email_sent_at: ago(2 * MIN) })
    booking({ paid_at: ago(26 * HOUR), confirmation_email_sent_at: ago(26 * HOUR), operator_email_sent_at: ago(26 * HOUR) })
    expect((await run()).found).toBe(0)
    expect(mail).not.toHaveBeenCalled()
  })

  test('nobody is told about a booking that is not paid, is only just paid, or is long past', async () => {
    booking({ status: 'pending', paid_at: null })
    booking({ status: 'canceled' })
    booking({ paid_at: ago(4 * MIN) })
    booking({ paid_at: ago(73 * HOUR) })
    toldBooking()
    expect((await run()).found).toBe(0)
    expect(mail).not.toHaveBeenCalled()
  })

  test('two runs at once still send each email once', async () => {
    booking()
    booking({ booking_type: 'tour' })
    await Promise.all([run(), run(), run()])
    expect(mail).toHaveBeenCalledTimes(4)
  })

  test('refunded between the list and the send: nothing goes', async () => {
    const b = booking()
    const real = d.client as unknown as { from: (t: string) => unknown; rpc: unknown }
    let lists = 0
    ctx.client = { ...real, from: (t: string) => { if (t === 'bookings' && ++lists > 4) b.status = 'refunded'; return real.from(t) } }
    await finishWhatWasBegun(ctx.client as never, { refunds } as never, NOW)
    expect(mail).not.toHaveBeenCalled()
    expect(b.confirmation_email_sent_at).toBeNull()
  })

  test('still down: it stays owed, and the next run sends it', async () => {
    const b = booking()
    down = ['booking-confirmed', 'operator-alert', 'unfinished']
    expect(await run()).toMatchObject({ finished: [], stillOwed: [`${refOf(b)}, booking emails`] })
    expect([b.confirmation_email_sent_at, b.operator_email_sent_at]).toEqual([null, null])
    down = []
    expect(await run(NOW + 15 * MIN)).toMatchObject({ finished: [`${refOf(b)}, booking emails`], stillOwed: [] })
  })

  test('an address nobody can be written to: the office is told who and how to reach them, in the same words each time', async () => {
    const b = booking({ booking_type: 'tour' })
    down = ['booking-confirmed']
    await run()
    await run(NOW + 15 * MIN)
    const alerts = asked().filter((m) => m.dedupe?.startsWith('unfinished/'))
    expect(alerts).toHaveLength(2)
    // To the office alone: a mistyped address is not the partner's to mend.
    expect(alerts[0].to).toEqual(['office@example.com'])
    expect(alerts[0].subject).toBe(`ACTION NEEDED: Booking emails not delivered, ${refOf(b)}`)
      const first = await words(alerts[0])
    for (const said of ['ana@example.com', '+1 415 555 0100', 'Ana Lee', "The guest's confirmation: NOT SENT", 'The booking alert to the office and the partner: sent']) expect(first).toContain(said)
    // Resend delivers a repeat of the same words under the same name once a day, so these must not drift.
    expect([await words(alerts[1]), alerts[1].dedupe]).toEqual([first, `unfinished/${b.id}`])
  })
})

describe('a refund that was approved and cut off', () => {
  /** Approved for $162 of $180: $80 to the bank card and $82 to the gift card that paid the first $100. */
  const approved = (over: Row = {}) => {
    const b = toldBooking({
      booking_type: 'tour', status: 'refunded', refund_state: 'approved', refund_decided_by: 'admin-1', refund_decided_at: ago(HOUR), refunded_at: ago(HOUR), refund_amount: 162, admin_charge: 18,
      stripe_payment_id: 'pi_1', gift_card_id: 'gc_1', gift_card_amount: 100, refund_quoted_amount: 162, refund_quoted_cash: 80, refund_quoted_gift: 82, ...over,
    })
    d.tables.gift_cards.push({ id: 'gc_1', code: 'MAPL-ACDE-FHJK', status: 'depleted', balance: 0 })
    d.tables.gift_card_redemptions.push({ id: 'r1', gift_card_id: 'gc_1', booking_id: b.id, amount: 100, status: 'spent', refunded: null, created_at: ago(2 * HOUR) })
    return b
  }

  test('nothing had gone: the bank card, the gift card, the guest, the office, the partner and the calendar, each once', async () => {
    const b = approved()
    expect(await run()).toMatchObject({ found: 1, finished: [`${refOf(b)}, refund`], stillOwed: [] })
    expect(stripe.made).toMatchObject([{ amount: 8000, metadata: { booking_id: b.id, approved_by: 'admin-1' } }])
    expect([d.tables.gift_cards[0].balance, d.tables.gift_card_redemptions[0].amount]).toEqual([82, 18])
    expect(went().sort()).toEqual([`booking-cancelled/${b.id}`, `cancel-driver-copy/${b.id}`, `stand-down/${b.id}`])
    expect([b.refund_settled_at, ctx.calendar]).toEqual([expect.any(String), [b.id]])
    expect((await run(NOW + 15 * MIN)).found).toBe(0)
    expect(stripe.made).toHaveLength(1)
  })

  test('cut off after Stripe had sent it: not a second time, and the gift card gets its share', async () => {
    const b = approved()
    stripe.made.push({ id: 're_0', amount: 8000, metadata: { booking_id: String(b.id) }, status: 'succeeded' })
    await run()
    expect(stripe.made).toHaveLength(1)
    expect(d.tables.gift_cards[0].balance).toBe(82)
  })

  test('made by hand in the Dashboard while it was stuck: not asked for again, and the trip is not put back on', async () => {
    const b = approved()
    stripe.made.push({ id: 're_hand', amount: 8000, metadata: {}, status: 'succeeded' })
    expect((await run()).finished).toEqual([`${refOf(b)}, refund`])
    expect([stripe.made.length, b.status, d.tables.gift_cards[0].balance]).toEqual([1, 'refunded', 82])
    // A kindness of $20 is not the refund.
    const other = moneyDb({ bookings: [], gift_cards: [], gift_card_redemptions: [], sent_emails: [] })
    d = other
    ctx.client = d.client
    stripe.made = [{ id: 're_kind', amount: 2000, metadata: {}, status: 'succeeded' }]
    stripe.paid = 10_000
    approved()
    await run()
    expect(stripe.made.map((r) => r.amount)).toEqual([2000, 8000])
  })

  test('cut off between the office\'s stand-down and the partner\'s: the partner still hears the trip is off', async () => {
    const b = approved({ cancellation_email_sent_at: ago(HOUR), ops_cancellation_email_sent_at: ago(HOUR) })
    stripe.made.push({ id: 're_0', amount: 8000, metadata: { booking_id: String(b.id) }, status: 'succeeded' })
    d.tables.sent_emails.push({ name: `booking-cancelled/${b.id}` }, { name: `stand-down/${b.id}` })
    await run()
    expect(went()).toEqual([`cancel-driver-copy/${b.id}`])
    expect(asked()[0]).toMatchObject({ to: ['office@example.com'], bcc: ['partner@example.com'] })
    expect(b.refund_settled_at).toEqual(expect.any(String))
  })

  // Found by failing each call in turn: Approve pressed again a second after it was cut off read "marked as sent", took
  // it for sent, and filed the refund as finished. The guest was never told.
  test('cut off between a mark and its email, and pressed again at once: not finished until somebody knows it went', async () => {
    const b = approved({ cancellation_email_sent_at: ago(0), refunded_at: ago(0) })
    const { finishRefund } = await import('@/lib/refund-finish')
    const again = await finishRefund(d.client, { refunds } as never, b as never, { again: true })
    expect(again).toMatchObject({ state: 'done', told: false, emails: { customer: 'pending', ops: 'sent' } })
    expect(b.refund_settled_at).toBeNull()
    // The job, once no request can still be sending it.
    vi.setSystemTime(NOW + 6 * MIN)
    expect((await run(NOW + 6 * MIN)).finished).toEqual([`${refOf(b)}, refund`])
    expect(went()).toContain(`booking-cancelled/${b.id}`)
    expect([stripe.made.length, d.tables.gift_cards[0].balance, typeof b.refund_settled_at]).toEqual([1, 82, 'string'])
  })

  // $50 had gone back by hand and the office was asked to send the other $112. They did, on the fourth day, and nothing
  // looked any more: the guest was never told, and their gift card never had its share.
  test('however old it is, it is finished once it can be', async () => {
    const old = approved({ refund_decided_at: ago(11 * 24 * HOUR), refunded_at: ago(11 * 24 * HOUR), paid_at: ago(12 * 24 * HOUR) })
    stripe.made.push({ id: 're_hand', amount: 5000, metadata: {}, status: 'succeeded' })
    expect((await run()).stillOwed).toEqual([`${refOf(old)}, refund`])
    expect(asked().map((m) => m.subject)).toEqual([`ACTION NEEDED: A refund that is short, ${refOf(old)}`])
    expect(await words(asked()[0])).toContain('Refund the other $30.00')
    stripe.made.push({ id: 're_rest', amount: 3000, metadata: {}, status: 'succeeded' })
    expect((await run(NOW + 24 * HOUR)).finished).toEqual([`${refOf(old)}, refund`])
    expect([d.tables.gift_cards[0].balance, went().includes(`booking-cancelled/${old.id}`), typeof old.refund_settled_at]).toEqual([82, true, 'string'])
  })

  // Approved for $162, cut off, and then all $180 sent by hand: "$162.00 refund, less a 10% charge", over a receipt for $180.
  test.each([['while this was stuck', false], ['in the same moment', true]])('all of it was sent by hand %s: that is what is written down, and what the guest reads', async (_label, race) => {
    stripe.paid = 18_000
    const b = toldBooking({
      status: 'refunded', refund_state: 'approved', refund_decided_by: 'admin-1', refund_decided_at: ago(HOUR), refunded_at: ago(HOUR), refund_amount: 162, admin_charge: 18,
      stripe_payment_id: 'pi_1', refund_quoted_amount: 162, refund_quoted_cash: 162, refund_quoted_gift: 0,
    })
    const hand = () => { stripe.made.push({ id: 're_hand', amount: 18_000, metadata: {}, status: 'succeeded' }) }
    if (race) {
      // Stripe takes the one made by hand first, and refuses ours.
      const { finishRefund } = await import('@/lib/refund-finish')
      const create = async (...a: Parameters<typeof refunds.create>) => { hand(); return refunds.create(...a) }
      expect(await finishRefund(d.client, { refunds: { ...refunds, create } } as never, b as never)).toMatchObject({ state: 'done', told: true, refundId: 're_hand', cashCents: 18_000 })
    } else {
      hand()
      expect((await run()).finished).toEqual([`${refOf(b)}, refund`])
    }
    expect(b).toMatchObject({ refund_amount: 180, refund_quoted_cash: 180, admin_charge: 0 })
    const guest = asked().find((m) => m.dedupe === `booking-cancelled/${b.id}`)!
    expect(guest.subject).toContain('$180.00')
    expect(await words(guest)).not.toMatch(/162|18\.00(?!0)|administration/)
  })

  // Approved for $162, cut off, and the office then sent the other $18 by hand as well: the guest is told $180.
  test('ours, and the rest sent by hand after it: all of it is what is written down and told', async () => {
    stripe.paid = 18_000
    const b = toldBooking({
      status: 'refunded', refund_state: 'approved', refund_decided_by: 'admin-1', refund_decided_at: ago(HOUR), refunded_at: ago(HOUR), refund_amount: 162, admin_charge: 18,
      stripe_payment_id: 'pi_1', refund_quoted_amount: 162, refund_quoted_cash: 162, refund_quoted_gift: 0,
    })
    stripe.made.push({ id: 're_kind', amount: 1000, metadata: {}, status: 'succeeded', created: 100 } as never)
    stripe.made.push({ id: 're_0', amount: 16_200, metadata: { booking_id: String(b.id) }, status: 'succeeded', created: 200 } as never)
    stripe.made.push({ id: 're_rest', amount: 800, metadata: {}, status: 'succeeded', created: 300 } as never)
    expect((await run()).finished).toEqual([`${refOf(b)}, refund`])
    // The $10 before it was a kindness of its own.
    expect(b).toMatchObject({ refund_amount: 170, refund_quoted_cash: 170, admin_charge: 10 })
    expect(asked().find((m) => m.dedupe === `booking-cancelled/${b.id}`)!.subject).toContain('$170.00')
  })

  // An address the mail server refuses: the office was alarmed every day, for ever.
  test('an email that will not go: three days of trying, one last word to the office, and it is finished', async () => {
    const b = approved({ refund_decided_at: ago(4 * 24 * HOUR), refunded_at: ago(4 * 24 * HOUR) })
    stripe.made.push({ id: 're_0', amount: 8000, metadata: { booking_id: String(b.id) }, status: 'succeeded' })
    down = ['booking-cancelled/']
    expect((await run()).finished).toEqual([`${refOf(b)}, refund`])
    expect(asked().filter((m) => /ACTION NEEDED/.test(m.subject)).map((m) => m.subject)).toEqual([`ACTION NEEDED: Cancellation emails never delivered, ${refOf(b)}`])
    expect(await words(asked().find((m) => /never delivered/.test(m.subject))!)).toContain('It is not tried again')
    expect(typeof b.refund_settled_at).toBe('string')
    expect((await run(NOW + 24 * HOUR)).found).toBe(0)
  })

  test('inside the three days it is still tried, and nothing is given up on', async () => {
    const b = approved()
    stripe.made.push({ id: 're_0', amount: 8000, metadata: { booking_id: String(b.id) }, status: 'succeeded' })
    down = ['booking-cancelled/']
    expect((await run()).stillOwed).toEqual([`${refOf(b)}, refund`])
    expect(b.refund_settled_at).toBeNull()
  })

  // $80 back to the card and $82 to the gift card, by hand: we kept $18, and it read $0.
  test('made at Stripe with a gift card in it: what we kept is what we kept', async () => {
    const b = approved({ refund_decided_by: null, refund_amount: 80 })
    stripe.made.push({ id: 're_hand', amount: 8000, metadata: {}, status: 'succeeded' })
    await run()
    expect(b).toMatchObject({ admin_charge: 18, refund_settled_at: expect.any(String) })
    expect(d.tables.gift_cards[0].balance).toBe(82)
  })

  // The guest's bank sent ours back, and the office is paying them some other way: made again here, they are paid twice.
  test('ours came back from the guest\'s bank before this was finished: it is not made again, and the rest is done', async () => {
    const b = approved()
    stripe.made.push({ id: 're_0', amount: 8000, metadata: { booking_id: String(b.id) }, status: 'failed' })
    expect((await run()).finished).toEqual([`${refOf(b)}, refund`])
    expect(stripe.made).toHaveLength(1)
    // One made by hand that failed is no refund: this one is still owed.
    d = moneyDb({ bookings: [], gift_cards: [], gift_card_redemptions: [], sent_emails: [] })
    ctx.client = d.client
    stripe.made = [{ id: 're_hand', amount: 8000, metadata: {}, status: 'failed' }]
    stripe.paid = 16_000
    approved()
    await run()
    expect(stripe.made.map((r) => r.status)).toEqual(['failed', 'succeeded'])
  })

  test('Stripe will not make it: the trip is on again, the request is back in the queue, and the office is told', async () => {
    const b = approved()
    stripe.says = 'no'
    expect((await run()).stillOwed).toEqual([`${refOf(b)}, refund`])
    expect([b.status, b.refund_state, b.refund_decided_by, d.tables.gift_cards[0].balance]).toEqual(['paid', 'requested', null, 0])
    expect(asked().map((m) => m.subject)).toEqual([`ACTION NEEDED: Stripe refused a refund, ${refOf(b)}`])
  })


  // Found by an independent review: called refused because it was not on Stripe's list yet, the booking went back to paid,
  // the refund landed a moment later, and the guest had their money and the trip.
  test('a Stripe too slow to answer has not refused: the trip stays cancelled, and when the refund lands it is finished, once', async () => {
    const b = approved()
    stripe.says = 'slow'
    expect((await run()).stillOwed).toEqual([`${refOf(b)}, refund`])
    expect([b.status, b.refund_state, b.refund_settled_at]).toEqual(['refunded', 'approved', null])
    const [alert] = asked()
    expect(alert.subject).toBe(`ACTION NEEDED: A refund that cannot be confirmed, ${refOf(b)}`)
    // How much, to the cent: refunded by hand for another figure, it could never be finished.
    expect(await words(alert)).toContain('if $80.00 has not gone back on it, refund exactly that by hand')
    lands()
    expect((await run(NOW + 15 * MIN)).finished).toEqual([`${refOf(b)}, refund`])
    expect([stripe.made.length, d.tables.gift_cards[0].balance, typeof b.refund_settled_at]).toEqual([1, 82, 'string'])
  })

  test('a failure of Stripe\'s own is what that key answers for a day: with nothing on the payment, the next key is asked', async () => {
    const b = approved()
    stripe.says = 'broken'
    expect((await run()).finished).toEqual([`${refOf(b)}, refund`])
    expect(stripe.made.map((r) => [r.amount, r.key?.endsWith(':x')])).toEqual([[8000, true]])
    expect(asked().filter((m) => /ACTION NEEDED/.test(m.subject))).toEqual([])
  })

  test('part of it sent back by hand: the trip is not put back on, and the office is told how much more to send', async () => {
    const b = approved()
    stripe.made.push({ id: 're_hand', amount: 5000, metadata: {}, status: 'succeeded' })
    expect((await run()).stillOwed).toEqual([`${refOf(b)}, refund`])
    expect([b.status, b.refund_state]).toEqual(['refunded', 'approved'])
    expect(asked().map((m) => m.subject)).toEqual([`ACTION NEEDED: A refund that is short, ${refOf(b)}`])
    expect(await words(asked()[0])).toContain('Refund the other $30.00 in the Stripe Dashboard')
    stripe.made.push({ id: 're_rest', amount: 3000, metadata: {}, status: 'succeeded' })
    expect((await run(NOW + 15 * MIN)).finished).toEqual([`${refOf(b)}, refund`])
    expect(stripe.made).toHaveLength(2)
  })

  // Back in the queue it is off this job's list: with the mail server down for that minute, nobody ever heard.
  test('refused while the mail server is down: it stays on the list until the office has been told', async () => {
    const b = approved()
    stripe.says = 'no'
    down = ['refund-refused']
    for (const at of [NOW, NOW + 15 * MIN]) {
      expect((await run(at)).stillOwed).toEqual([`${refOf(b)}, refund`])
      expect([b.status, b.refund_state]).toEqual(['refunded', 'approved'])
    }
    down = []
    await run(NOW + 30 * MIN)
    expect([b.status, b.refund_state]).toEqual(['paid', 'requested'])
    expect(asked().map((m) => m.dedupe)).toEqual(Array(3).fill(`refund-refused/${b.id}/${NOW - HOUR}`))
    expect(await words(asked().at(-1)!)).toMatch(/Owed back to the bank card: \$80\.00 .*Owed back to the gift card: \$82\.00 .*Stripe said: This account cannot currently make refunds\./)
  })

  test('nobody could say, and then Stripe says no: the trip is on, so it goes back on the office\'s calendar', async () => {
    const b = approved()
    stripe.says = 'nothing'
    await run()
    expect([ctx.calendar, ctx.back]).toEqual([[b.id], []])
    stripe.says = 'no'
    await run(NOW + 15 * MIN)
    expect([b.status, ctx.back]).toEqual(['paid', [`${b.id} 1`]])
  })

  test('its emails being sent this moment by the office\'s own press: no alarm about them', async () => {
    const b = approved({ cancellation_email_sent_at: ago(0), ops_cancellation_email_sent_at: ago(0) })
    expect((await run()).stillOwed).toEqual([`${refOf(b)}, refund`])
    expect(asked()).toEqual([])
  })

  test('refused, but approved again since: the later decision and its refund are left alone', async () => {
    const b = approved()
    const first = structuredClone(b)
    stripe.says = 'no'
    // While this one is being asked about, the office puts it through again.
    Object.assign(b, { refund_decided_at: ago(0) })
    const { finishRefund } = await import('@/lib/refund-finish')
    expect((await finishRefund(d.client, { refunds } as never, first as never, { again: true })).state).toBe('refused')
    expect([b.status, b.refund_state, b.refund_decided_by]).toEqual(['refunded', 'approved', 'admin-1'])
    // And the first, finishing late, does not file the second as finished.
    stripe.says = 'yes'
    await finishRefund(d.client, { refunds } as never, first as never, { again: true })
    expect(b.refund_settled_at).toBeNull()
  })

  test('nobody can say: the trip stays cancelled, the guest is promised nothing, and the office is told', async () => {
    const b = approved()
    stripe.says = 'nothing'
    expect((await run()).stillOwed).toEqual([`${refOf(b)}, refund`])
    expect([b.status, b.refund_settled_at]).toEqual(['refunded', null])
    expect(asked().map((m) => m.subject)).toEqual([`ACTION NEEDED: A refund that cannot be confirmed, ${refOf(b)}`])
    stripe.says = 'yes'
    expect((await run(NOW + 15 * MIN)).finished).toEqual([`${refOf(b)}, refund`])
    expect(stripe.made).toHaveLength(1)
  })

  test('the gift card would not take it: the guest is told it is on its way, the office what is owed, and the next run pays it', async () => {
    const b = approved()
    d.trouble.push({ fn: 'gift_refund', how: 'refused' }, { fn: 'gift_refund', how: 'refused' })
    expect((await run()).stillOwed).toEqual([`${refOf(b)}, refund`])
    expect(asked().find((m) => m.dedupe === `booking-cancelled/${b.id}`)?.subject).toContain('$82.00 being added to your gift card')
    expect(asked().at(-1)?.subject).toBe(`ACTION NEEDED: Gift card money still to go back, ${refOf(b)}`)
    expect((await run(NOW + 15 * MIN)).finished).toEqual([`${refOf(b)}, refund`])
    expect([d.tables.gift_cards[0].balance, stripe.made.length]).toEqual([82, 1])
  })

  test('one made by hand at Stripe: the bank card is left alone, and the whole gift card share goes back', async () => {
    approved({ refund_decided_by: null, refund_amount: 80, refund_quoted_cash: null, refund_quoted_gift: null, admin_charge: null })
    await run()
    expect(stripe.made).toEqual([])
    expect(d.tables.gift_cards[0].balance).toBe(100)
  })
})

describe('a request to cancel, and its answer', () => {
  test('asked for, and the office never heard: only the email that did not go is sent', async () => {
    const b = toldBooking({ refund_state: 'requested', refund_requested_at: ago(HOUR), refund_quoted_amount: 162, refund_quoted_admin_charge: 18 })
    d.tables.sent_emails.push({ name: `refund-requested/${b.id}` })
    expect(await run()).toMatchObject({ found: 1, stillOwed: [] })
    expect(went()).toEqual([`refund-approval/${b.id}`])
    expect(asked()[0].subject).toBe(`APPROVAL NEEDED: ${refOf(b)} · Ana Lee · refund requested`)
    expect((await run(NOW + 15 * MIN)).found).toBe(0)
  })

  test('turned down, and the guest never heard: they are told, with the reason given', async () => {
    const b = toldBooking({ refund_state: 'declined', refund_decided_at: ago(HOUR), refund_decline_reason: 'Too late to stop the driver' })
    await run()
    expect(went()).toEqual([`refund-declined/${b.id}`])
    expect(await render(asked()[0].react as never, { plainText: true })).toContain('Too late to stop the driver')
  })
})

describe('a gift card that was paid for', () => {
  const card = (over: Row = {}) => {
    const c = { id: `9999999${++n}-0000-4000-8000-000000000000`, code: 'MAPL-ACDE-FHJK', status: 'active', initial_amount: 100, currency: 'USD', recipient_name: 'Sam', recipient_email: 'sam@example.com', purchaser_name: 'Alex', purchaser_email: 'alex@example.com', message: null, expires_at: null, paid_at: ago(HOUR), delivered_at: null, receipt_sent_at: null, ...over }
    d.tables.gift_cards.push(c)
    return c
  }

  test('its email to the one it is for, and the buyer\'s receipt, each once', async () => {
    const c = card()
    expect((await run()).finished).toHaveLength(1)
    expect(went().sort()).toEqual([`gift-delivered/${c.id}`, `gift-receipt/${c.id}`])
    expect((await run(NOW + 15 * MIN)).found).toBe(0)
  })

  test('marked as delivered and never sent, found by the proof that is not there', async () => {
    const c = card({ delivered_at: ago(HOUR), receipt_sent_at: ago(HOUR) })
    d.tables.sent_emails.push({ name: `gift-receipt/${c.id}` })
    await run()
    expect(went()).toEqual([`gift-delivered/${c.id}`])
  })

  test('nothing for one that is not paid for, was given back, or has no buyer to write to', async () => {
    card({ status: 'pending', paid_at: null })
    card({ status: 'void' })
    const c = card({ purchaser_email: null, delivered_at: ago(HOUR) })
    d.tables.sent_emails.push({ name: `gift-delivered/${c.id}` })
    expect((await run()).found).toBe(0)
  })
})

/**
 * A refund that looked done and was not (lib/refund-watch). Stripe says a card refund "can appear to succeed and later
 * fail", up to 30 days on, and holds one that our balance cannot cover for 45. It says so with one webhook message and no
 * email, and this site did not listen for it: the guest was told their money was on its way, and nobody ever knew.
 */
describe('a refund that never reached the guest', () => {
  const at = (b: Row | null, over: Row = {}, metadata: Row = {}): Row => ({
    id: 're_1', status: 'failed', failure_reason: 'expired_or_canceled_card', amount: 16_200, created: NOW / 1000 - 86_400,
    payment_intent: { id: 'pi_1', metadata: { site: SITE_HOST, ...(b ? { booking_id: b.id } : {}), ...metadata } }, ...over,
  })
  const settled = () => toldBooking({ status: 'refunded', refund_state: 'approved', refund_decided_by: 'admin-1', refunded_at: ago(20 * 24 * HOUR), refund_settled_at: ago(20 * 24 * HOUR), refund_amount: 162 })
  /** What the mail service has, so that the next run finds the proof. */
  const proven = () => { for (const name of went()) if (name) d.tables.sent_emails.push({ name }) }

  test('sent back by the guest\'s bank: the office hears of it once, with who to write to and why', async () => {
    const b = settled()
    stripe.account = [at(b)]
    expect(await run()).toMatchObject({ found: 1, finished: [`${refOf(b)}, refund that came back`], stillOwed: [], unread: [] })
    expect(asked()).toHaveLength(1)
    expect(asked()[0]).toMatchObject({ to: ['office@example.com'], subject: `ACTION NEEDED: A refund came back, ${refOf(b)}`, dedupe: 'refund-came-back/re_1' })
    const said = await words(asked()[0])
    for (const x of ['the guest does not have it', 'agree another way to pay them', 'Guest: Ana Lee', 'ana@example.com', '+1 415 555 0100', '$162.00, re_1', 'pi_1', 'the card has expired or been canceled']) expect(said).toContain(x)
    proven()
    expect(await run(NOW + 40 * 24 * HOUR)).toMatchObject({ found: 0 })
    expect(asked()).toHaveLength(1)
    // As far back as one can still fail, whose payment each is, and nothing it was not asked for.
    expect(stripe.looked[0]).toEqual({ created: { gte: NOW / 1000 - 80 * 86_400 }, limit: 100, expand: ['data.payment_intent'] })
  })

  test('held because our balance is too low: told now, and again should it fail', async () => {
    const b = settled()
    stripe.account = [at(b, { status: 'pending', pending_reason: 'insufficient_funds', failure_reason: undefined })]
    await run()
    expect(asked().map((m) => m.subject)).toEqual([`ACTION NEEDED: A refund is waiting for our Stripe balance, ${refOf(b)}`])
    expect(await words(asked()[0])).toContain('Add money to the balance in the Stripe Dashboard')
    proven()
    stripe.account = [at(b, { failure_reason: 'insufficient_funds' })]
    await run(NOW + 45 * 24 * HOUR)
    expect(asked()[1].subject).toBe(`ACTION NEEDED: A refund came back, ${refOf(b)}`)
    expect(await words(asked()[1])).toContain('our Stripe balance stayed too low to pay it for 45 days')
  })

  // Stripe: accept or answer the dispute instead of refunding, "to avoid duplicate reimbursements to the customer".
  test('the guest disputed the payment meanwhile: the office is told NOT to pay them another way', async () => {
    stripe.account = [at(settled(), { failure_reason: 'charge_for_pending_refund_disputed' })]
    await run()
    const said = await words(asked()[0])
    expect(said).toContain('Do not pay them another way, or they are paid twice')
    expect(said).not.toContain('agree another way')
  })

  test('a gift card\'s purchase, and a payment that says nothing of itself: told all the same', async () => {
    d.tables.gift_cards.push({ id: '3b9a7c1e-5d2f-4a6b-8c0d-1e2f3a4b5c6d', status: 'void', purchaser_email: 'buyer@example.com', paid_at: ago(9 * 24 * HOUR) })
    stripe.account = [at(null, {}, { gift_card_id: '3b9a7c1e-5d2f-4a6b-8c0d-1e2f3a4b5c6d' }), at(null, { id: 're_2', failure_reason: null })]
    expect((await run()).finished).toEqual(['GIFT-3B9A7C1E, refund that came back', 'pi_1, refund that came back'])
    expect(await words(asked()[0])).toMatch(/Gift card: GIFT-3B9A7C1E.*Bought by: buyer@example\.com/)
    expect(await words(asked()[1])).toContain('Stripe does not say')
  })

  test('one that went, one still on its way, and a sister site\'s are left alone', async () => {
    const b = settled()
    stripe.account = [
      at(b, { status: 'succeeded' }), at(b, { status: 'pending', pending_reason: 'processing' }), at(b, { status: 'canceled' }),
      at(b, { payment_intent: { id: 'pi_2', metadata: { site: 'example.com', booking_id: b.id } } }), at(b, { payment_intent: 'pi_3' }), at(b, { payment_intent: null }),
    ]
    expect(await run()).toMatchObject({ found: 0, unread: [] })
    expect(mail).not.toHaveBeenCalled()
  })

  test('past the first hundred it goes on looking', async () => {
    const b = settled()
    stripe.account = [...Array.from({ length: 230 }, (_, i) => at(b, { id: `re_ok${i}`, status: 'succeeded' })), at(b)]
    expect((await run()).finished).toEqual([`${refOf(b)}, refund that came back`])
    expect(stripe.looked.map((p) => p.starting_after)).toEqual([undefined, 're_ok99', 're_ok199'])
  })

  test('the office could not be written to, or nobody can say whether they were: it stays owed, and is told at the next run', async () => {
    const b = settled()
    stripe.account = [at(b)]
    down = ['refund-came-back/']
    expect((await run()).stillOwed).toEqual([`${refOf(b)}, refund that came back`])
    d.failing.select.add('sent_emails')
    down = []
    const before = asked().length
    expect((await run()).unread).toContain('sent emails')
    expect(asked()).toHaveLength(before)
    d.failing.select.clear()
    expect((await run()).finished).toEqual([`${refOf(b)}, refund that came back`])
  })

  test('Stripe does not answer: the run says so, and everything else is done all the same', async () => {
    const b = booking()
    const { finishWhatWasBegun: go } = await import('@/lib/unfinished')
    const out = await go(d.client, { refunds: { ...refunds, list: async () => { throw stripeSays('Request timed out after 3000ms') } } } as never, NOW)
    expect(out).toMatchObject({ unread: ['refunds at Stripe'], finished: [`${refOf(b)}, booking emails`] })
  })
})

describe('what it does when it cannot see, or has no time', () => {
  test('with the record of sent emails out of reach, nothing that may have gone is asked for again, and the run says it failed', async () => {
    booking(TOLD)
    const owed = booking()
    toldBooking({ refund_state: 'requested', refund_requested_at: ago(HOUR) })
    d.failing.select.add('sent_emails')
    const out = await run()
    expect(out.unread).toEqual(['sent emails'])
    // One that was never marked at all is certain.
    expect(out.finished).toEqual([`${refOf(owed)}, booking emails`])
  })

  test('a list that cannot be read is a failed run, not an empty one, and the others are still done', async () => {
    d.failing.select.add('gift_cards')
    const b = booking()
    expect(await run()).toMatchObject({ unread: ['gift cards'], finished: [`${refOf(b)}, booking emails`] })
  })

  test('a dry run says what is owed, and does nothing', async () => {
    const b = booking()
    expect(await run(NOW, true)).toMatchObject({ found: 1, finished: [], stillOwed: [`${refOf(b)}, booking emails`], deferred: 0 })
    expect(mail).not.toHaveBeenCalled()
    expect(b.confirmation_email_sent_at).toBeNull()
  })

  test('nothing is begun that this run might not live to finish, and the newest go first', async () => {
    vi.useFakeTimers({ now: NOW })
    booking({ paid_at: ago(120 * MIN) })
    const fresh = booking({ paid_at: ago(20 * MIN) })
    booking({ paid_at: ago(60 * MIN) })
    // Every send takes as long as one may, and fails.
    mail.mockImplementation(async () => { await new Promise((r) => setTimeout(r, CONFIRMATION_SEND.timeoutMs)); return { ok: false, error: 'timeout' } })
    const running = run()
    await vi.runAllTimersAsync()
    const out = await running
    expect(Date.now() - NOW).toBeLessThan(10_000)
    expect(out.stillOwed).toEqual([`${refOf(fresh)}, booking emails`])
    expect(out.deferred).toBe(2)
  })
})

describe('from inside the checkout', () => {
  const go = (b: Row, startedAt = Date.now()) => announceNow(d.client, b as never, b.booking_items as never, startedAt)

  test('both go side by side, in one round', async () => {
    let open = 0, most = 0
    mail.mockImplementation(async () => { open += 1; most = Math.max(most, open); await new Promise((r) => setTimeout(r, 5)); open -= 1; return { ok: true, id: 'em_4' } })
    expect(await go(booking())).toEqual({ traveler: { ok: true }, operator: { ok: true } })
    expect([most, mail.mock.calls.length]).toEqual([2, 2])
  })

  test('a blip is tried again, and only the one that failed', async () => {
    vi.useFakeTimers({ now: NOW })
    const b = booking()
    let blips = 1
    mail.mockImplementation(async (m) => (m.to === 'ana@example.com' && blips-- > 0 ? { ok: false, error: 'too many requests' } : { ok: true, id: 'em_5' }))
    const running = go(b)
    await vi.runAllTimersAsync()
    expect(await running).toEqual({ traveler: { ok: true }, operator: { ok: true } })
    expect(asked().map((m) => m.dedupe).sort()).toEqual([`booking-confirmed/${b.id}`, `booking-confirmed/${b.id}`, `operator-alert/${b.id}`])
  })

  test('down for good, or never answering: both are left for the job, unmarked, and the guest is answered in time', async () => {
    for (const [how, takes] of [['refused', 0], ['stalled', CONFIRMATION_SEND.timeoutMs]] as const) {
      for (const already of [500, 1_500, 3_000, 5_000]) {
        vi.useFakeTimers({ now: NOW })
        const b = booking()
        mail.mockReset().mockImplementation(async () => { if (takes) await new Promise((r) => setTimeout(r, takes)); return { ok: false, error: how } })
        const started = Date.now() - already
        const running = go(b, started)
        await vi.runAllTimersAsync()
        const out = await running
        expect(out.traveler.ok || out.operator.ok, how).toBe(false)
        expect(mail.mock.calls.length, how).toBeLessThanOrEqual(6)
        expect(Date.now() - started, `${how}, ${already} ms in`).toBeLessThan(10_000)
        expect([b.confirmation_email_sent_at, b.operator_email_sent_at]).toEqual([null, null])
        vi.useRealTimers()
      }
    }
    expect(LAST_ROUND_STARTS_MS + CONFIRMATION_SEND.timeoutMs).toBeLessThan(10_000)
  })

  test('a booking with no address is not tried again', async () => {
    expect((await go(booking({ email: null }))).traveler).toMatchObject({ ok: false, retryable: false })
    expect(mail).toHaveBeenCalledTimes(1)
  })
})

describe('where it is called from', () => {
  const src = (p: string) => readFileSync(join(process.cwd(), p), 'utf8')

  test.each(['app/api/checkout/route.ts', 'app/api/transfers/checkout/route.ts'])('%s announces through it, from the moment the request began', (p) => {
    const s = src(p)
    expect(s).toMatch(/async function checkout\(request: NextRequest\) \{\n[^\n]*\n {2}const startedAt = Date\.now\(\)/)
    expect(s).toMatch(/await finishGiftPaid\(supabase, bookingId, startedAt, /)
    expect(s).not.toMatch(/maybeSend(TravelerConfirmation|OperatorAlert)|announceNow/)
  })

  test('the office calendar goes in beside the emails: after them, its three seconds could run out the request', () => {
    expect(src('lib/gift-paid.ts')).toMatch(/await Promise\.all\(\[\n\s+announceNow\([^\n]+, startedAt\),\n\s+addSettledBookingToOpsCalendar\(/)
    expect(src('lib/unfinished.ts')).toMatch(/Promise\.all\(\[announceOnce\([^\n]+\), addSettledBookingToOpsCalendar\(/)
  })

  test('the job runs every fifteen minutes and carries the key in a header', () => {
    const s = src('netlify/functions/unfinished-cron.mjs')
    expect(s).toContain("schedule: '*/15 * * * *'")
    expect(s).toContain('/api/unfinished`, { headers: { authorization: `Bearer ${secret}` } }')
  })
})

describe('the door to it', () => {
  const knock = async (auth?: string, q = '') => {
    process.env.STRIPE_SECRET_KEY ??= 'sk_test_not_a_key'
    const { NextRequest } = await import('next/server')
    const { GET } = await import('@/app/api/unfinished/route')
    return GET(new NextRequest(`https://site.test/api/unfinished${q}`, { headers: auth ? { authorization: auth } : {} }))
  }
  const was = process.env.CRON_SECRET
  afterEach(() => { if (was === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = was })

  test('shut without the key, and shut to all while no key is set', async () => {
    booking()
    delete process.env.CRON_SECRET
    expect((await knock('Bearer ')).status).toBe(500)
    process.env.CRON_SECRET = 'the-key'
    for (const auth of [undefined, 'Bearer', 'Bearer wrong', 'Bearer the-kez', 'the-key-and-more']) expect((await knock(auth)).status, String(auth)).toBe(401)
    expect((await knock(undefined, '?secret=the-key')).status).toBe(401)
    expect(mail).not.toHaveBeenCalled()
  })

  test('with the key it finishes what is owed and says so; asked for a dry run it only says; and a run that could not see answers as failed', async () => {
    const b = booking()
    process.env.CRON_SECRET = 'the-key'
    expect(await (await knock('Bearer the-key', '?dry=1')).json()).toMatchObject({ ok: true, found: 1, stillOwed: [`${refOf(b)}, booking emails`] })
    expect(mail).not.toHaveBeenCalled()
    const res = await knock('Bearer the-key')
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ok: true, finished: [`${refOf(b)}, booking emails`] })
    d.failing.select.add('bookings')
    expect((await knock('Bearer the-key')).status).toBe(500)
  })
})
