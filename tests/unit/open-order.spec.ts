import { beforeEach, describe, expect, test, vi } from 'vitest'
import { openOrder, writeOrderLines } from '@/lib/open-order'

/**
 * The booking row a checkout request stands on (lib/open-order), over a pretend `bookings` with the one-waiting-row index
 * and migration 049's refusal of a closed name. The race itself was run on Postgres 17: written the old way, a late
 * request put the old hotel back, or left a second booking waiting, in 1,445 rounds of 3,000; now in none of 6,000
 * (Dec 21 2026). Both checkouts are driven through it, held at each call in turn, in their own specs.
 */
type Row = Record<string, unknown>
const [N1, N2] = ['1a1a1a1a-0000-4000-8000-000000000001', '2b2b2b2b-0000-4000-8000-000000000002']
const HASH = 'the-same-order'

let rows: Row[] = []
let closed: string[] = []
let lines: { p_booking: string; p_attempt: string | null; p_items: unknown }[] = []
/** Runs before a call of that kind: what another request does in between. */
let before: Partial<Record<'insert' | 'update' | 'select', () => void>> = {}
/** Calls of these kinds that get no answer, each used up once. */
let silent: string[] = []
let released: unknown[] = []

function from() {
  const keep: ((r: Row) => boolean)[] = []
  let op: 'select' | 'insert' | 'update' = 'select'
  let given: Row = {}
  const run = () => {
    const hook = before[op]
    delete before[op]
    hook?.()
    const i = silent.indexOf(op)
    if (i >= 0) { silent.splice(i, 1); return { data: null, error: { message: 'canceling statement due to statement timeout' } } }
    if (op !== 'select' && closed.includes(String(given.attempt_id))) return { data: null, error: { code: 'P0001', message: 'closed_attempt' } }
    if (op === 'insert') {
      if (rows.some((r) => r.status === 'pending' && r.cart_hash === given.cart_hash && r.booking_type === given.booking_type)) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint' } }
      const r = { id: `b${rows.length + 1}`, stripe_payment_id: null, ...given }
      rows.push(r)
      return { data: [r], error: null }
    }
    const hit = rows.filter((r) => keep.every((f) => f(r)))
    if (op === 'update') for (const r of hit) Object.assign(r, given)
    return { data: hit.map((r) => ({ ...r })), error: null }
  }
  const one = async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error } }
  const q = {
    select: () => q, order: () => q, limit: () => q,
    insert: (r: Row) => { op = 'insert'; given = r; return q },
    update: (r: Row) => { op = 'update'; given = r; return q },
    eq: (c: string, v: unknown) => { keep.push((r) => r[c] === v); return q },
    is: (c: string, v: unknown) => { keep.push((r) => (r[c] ?? null) === v); return q },
    single: one, maybeSingle: one,
    then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, no),
  }
  return q
}
const supabase = {
  from,
  rpc: async (fn: string, args: never) => {
    if (fn === 'gift_release') { released.push(args); return { data: 0, error: null } }
    const a = args as (typeof lines)[number]
    if (closed.includes(String(a.p_attempt))) return { data: 'closed', error: null }
    if (rows.find((r) => r.id === a.p_booking)?.status !== 'pending') return { data: 'not_pending', error: null }
    lines.push(a)
    return { data: 'written', error: null }
  },
} as never

const open = (hotel: string, attempt = N2) => openOrder(supabase, { kind: 'tour', cartHash: HASH, fields: { pickup: hotel, attempt_id: attempt }, log: '[test]' })
const waiting = (over: Row = {}) => { const r: Row = { id: `b${rows.length + 1}`, booking_type: 'tour', cart_hash: HASH, status: 'pending', pickup: 'Old Hotel', attempt_id: N1, stripe_payment_id: null, ...over }; rows.push(r); return r }

beforeEach(() => {
  rows = []; closed = []; lines = []; before = {}; silent = []; released = []
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})

describe('the booking an order stands on', () => {
  test('a new row, or the one waiting for this very order with its details brought up to date', async () => {
    expect(await open('Old Hotel', N1)).toEqual({ state: 'open', id: 'b1', reused: false, paymentId: null })
    rows[0].stripe_payment_id = 'pi_1'
    expect(await open('New Hotel')).toEqual({ state: 'open', id: 'b1', reused: true, paymentId: 'pi_1' })
    expect(rows).toEqual([expect.objectContaining({ pickup: 'New Hotel', attempt_id: N2, status: 'pending', stripe_payment_id: 'pi_1' })])
  })

  test('a request the page has moved on from makes no row, and writes on none', async () => {
    closed = [N1]
    expect(await open('Old Hotel', N1)).toEqual({ state: 'given_up' })
    expect(rows).toEqual([])
    waiting({ pickup: 'New Hotel', attempt_id: N2 })
    // Its row was made before the name was closed, and the index turns it to the other one.
    before.insert = () => { closed = [] }
    before.update = () => { closed = [N1] }
    expect(await open('Old Hotel', N1)).toEqual({ state: 'given_up' })
    expect(rows).toEqual([expect.objectContaining({ pickup: 'New Hotel', attempt_id: N2 })])
  })

  test('paid for between the look and the write: it is the guest\'s trip, and nothing on it is changed', async () => {
    const row = waiting()
    before.update = () => { row.status = 'paid' }
    expect(await open('New Hotel')).toEqual({ state: 'paid', id: 'b1' })
    expect(rows).toEqual([expect.objectContaining({ pickup: 'Old Hotel', attempt_id: N1 })])
  })

  test('ended between the two: the order starts afresh', async () => {
    const row = waiting()
    before.update = () => { row.status = 'canceled' }
    expect(await open('New Hotel')).toEqual({ state: 'open', id: 'b2', reused: false, paymentId: null })
    expect(rows.map((r) => [r.status, r.pickup])).toEqual([['canceled', 'Old Hotel'], ['pending', 'New Hotel']])
  })

  test('no answer is not an answer: nothing is taken for made, or for found', async () => {
    silent = ['insert']
    expect(await open('New Hotel')).toEqual({ state: 'failed' })
    waiting()
    silent = ['select', 'select']
    expect(await open('New Hotel')).toEqual({ state: 'failed' })
    silent = ['update']
    expect(await open('New Hotel')).toEqual({ state: 'failed' })
    // One blip is asked about again.
    silent = ['select']
    expect(await open('New Hotel')).toMatchObject({ state: 'open', reused: true })
  })
})

describe('its lines', () => {
  const write = (attempt: string | null) => writeOrderLines(supabase, { id: 'b1', rows: [{ title: 'a' }], attempt, log: '[test]' })

  test('written under the request\'s own name', async () => {
    waiting()
    expect(await write(N1)).toBe('written')
    expect(lines).toEqual([{ p_booking: 'b1', p_attempt: N1, p_items: [{ title: 'a' }] }])
  })

  test('the page has moved on: its own row is ended, and one that a newer request has taken is not', async () => {
    const own = waiting()
    closed = [N1]
    expect(await write(N1)).toBe('given_up')
    expect([own.status, released]).toEqual(['canceled', [{ p_booking: 'b1' }]])
    // The newer one has the row and has yet to make its payment: ended here, the guest's order went from under them.
    Object.assign(own, { status: 'pending', attempt_id: N2 })
    expect(await write(N1)).toBe('given_up')
    expect([own.status, lines]).toEqual(['pending', []])
  })

  test('the booking no longer waits: paid for, or ended', async () => {
    const row = waiting({ status: 'paid' })
    expect(await write(N1)).toBe('paid')
    row.status = 'canceled'
    expect(await write(N1)).toBe('ended')
    row.status = 'paid'
    silent = ['select', 'select']
    expect(await write(N1)).toBe('ended')
    expect(lines).toEqual([])
  })
})
