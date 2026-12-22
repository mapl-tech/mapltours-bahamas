import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { wallIso } from '@/lib/local-time'

/**
 * The email that says who is driving, sent once and never only said to be (Dec 21 2026).
 *
 * It is marked in the booking's dispatch notes before it goes. A run cut off between the mark and the send, or one whose
 * mark was made and whose answer was lost, was read ever after as "already sent": the guest never heard who was meeting
 * them, and the desk showed "✓ Day-of email sent". Found by failing each call of the hourly job in turn. The real job and
 * the real sender run here, over a pretend database and a Resend that drops a repeat as the real one does.
 */

const mail = vi.hoisted(() => ({ stub: null as null | ReturnType<typeof import('../stubs/resend-stub')['resendStub']> }))
vi.mock('resend', async () => { const { resendStub } = await import('../stubs/resend-stub'); mail.stub = resendStub(); return { Resend: mail.stub.Resend } })
const ctx = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ctx.client }))
vi.mock('@/lib/travel-party-server', () => ({ sendToParty: async () => {} }))

process.env.RESEND_API_KEY = 'test'
process.env.CRON_SECRET = 'job'

type Row = Record<string, unknown>
const HOUR = 3_600_000
const NOW = Date.parse('2027-01-12T17:00:00Z')
let tables: { bookings: Row[]; sent_emails: Row[] }
/** What the next questions of a kind meet: 'refused' is not done, 'lost' is done and the answer never comes. */
let trouble: { what: string; how: 'refused' | 'lost' }[]
const DOWN = { data: null, error: { message: 'connection reset' } }
const meets = (what: string) => { const i = trouble.findIndex((t) => t.what === what); return i < 0 ? null : trouble.splice(i, 1)[0].how }

function client() {
  const lines = () => tables.bookings.flatMap((b) => (b.booking_items as Row[]).map((l) => ({ ...l, booking_id: b.id })))
  return {
    rpc: async (_fn: string, a: { p_booking_id: string; p_patch?: Row; p_remove?: string[]; p_only_if_absent?: string | null }) => {
      const how = meets(a.p_only_if_absent !== undefined ? 'mark' : 'note')
      if (how === 'refused') return DOWN
      const b = tables.bookings.find((x) => x.id === a.p_booking_id)!
      const d = b.dispatch as Row
      if (a.p_only_if_absent && d[a.p_only_if_absent] !== undefined) return how === 'lost' ? DOWN : { data: [], error: null }
      for (const k of a.p_remove ?? []) delete d[k]
      Object.assign(d, a.p_patch ?? {})
      return how === 'lost' ? DOWN : { data: [d], error: null }
    },
    from: (table: string) => {
      const keep: ((r: Row) => boolean)[] = []
      let put: Row | null = null
      const run = () => {
        if (put) { if (!tables.sent_emails.some((r) => r.name === put!.name)) tables.sent_emails.push(put); return { data: null, error: null } }
        if (meets(`read ${table}`)) return DOWN
        const all = table === 'booking_items' ? lines() : tables[table as 'bookings' | 'sent_emails']
        return { data: structuredClone(all.filter((r) => keep.every((f) => f(r)))), error: null }
      }
      const q: Record<string, unknown> = {}
      const on = (f: (r: Row) => boolean) => { keep.push(f); return q }
      Object.assign(q, {
        select: () => q, order: () => q, limit: () => q,
        upsert: (r: Row) => { put = r; return q },
        eq: (c: string, v: unknown) => on((r) => r[c] === v), in: (c: string, v: unknown[]) => on((r) => v.includes(r[c])),
        gte: (c: string, v: string) => on((r) => r[c] != null && String(r[c]) >= v), lte: (c: string, v: string) => on((r) => r[c] != null && String(r[c]) <= v),
        maybeSingle: async () => { const r = run(); return { data: r.data?.[0] ?? null, error: r.error } },
        then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => Promise.resolve().then(run).then(ok, no),
      })
      return q
    },
  }
}

const STAMP = 'dayof_arrival_sent'
const dispatch = () => tables.bookings[0].dispatch as Row
const hourly = async () => { const { GET } = await import('@/app/api/dayof/route'); const r = await GET(new NextRequest('https://site.test/api/dayof', { headers: { authorization: 'Bearer job' } })); return { status: r.status, ...(await r.json()) } }
const desk = async (force: boolean) => { const { sendDayOf } = await import('@/lib/dayof'); return sendDayOf(client(), structuredClone(tables.bookings[0]) as never, 'arrival', { force }) }
const got = () => mail.stub!.delivered

beforeEach(async () => {
  await import('@/lib/email/send')
  mail.stub!.reset()
  trouble = []
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  tables = {
    sent_emails: [],
    bookings: [{
      id: 'b1', status: 'paid', booking_type: 'transfer', email: 'guest@example.com', first_name: 'Ada', driver_name: 'Dee Rolle', driver_phone: '+1 242 555 0142', driver_vehicle: 'White Toyota Alphard',
      driver_plate: 'TX 142', created_at: '2027-01-01T00:00:00Z', dispatch: {},
      booking_items: [{ item_type: 'transfer', hotel: 'Grand Hyatt Baha Mar', airport: 'NAS', zone: 'NAS:cable-beach', trip_type: 'one_way', passengers: 2, arrival_at: wallIso(NOW + 8 * HOUR), arrival_flight: 'AA123', departure_at: null }],
    }],
  }
  ctx.client = client()
  for (const m of ['error', 'warn', 'log'] as const) vi.spyOn(console, m).mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('the hourly job', () => {
  test('sends it once, names the driver, and keeps the proof', async () => {
    expect(await hourly()).toMatchObject({ status: 200, sent: 1 })
    expect(got()).toHaveLength(1)
    expect(got()[0].text).toContain('Dee Rolle')
    expect(tables.sent_emails.map((r) => r.name)).toEqual(['dayof/b1/arrival'])
    for (let h = 1; h <= 3; h++) { vi.setSystemTime(NOW + h * HOUR); expect(await hourly()).toMatchObject({ sent: 0 }) }
    expect(got()).toHaveLength(1)
  })

  test('the mark was made and its answer lost: it is known for this run\'s own, and the email goes', async () => {
    trouble = [{ what: 'mark', how: 'lost' }]
    expect(await hourly()).toMatchObject({ sent: 1 })
    expect(got()).toHaveLength(1)
  })

  test('the database would not mark it at all: said to have failed, and the next run sends it', async () => {
    trouble = [{ what: 'mark', how: 'refused' }, { what: 'mark', how: 'refused' }]
    expect(await hourly()).toMatchObject({ sent: 0, results: [{ ok: false, error: expect.stringContaining('could not be marked') }] })
    expect(dispatch()[STAMP]).toBeUndefined()
    vi.setSystemTime(NOW + HOUR)
    expect(await hourly()).toMatchObject({ sent: 1 })
  })

  test('cut off between the mark and the send: the next run finds a mark with nothing to show for it, and sends it', async () => {
    dispatch()[STAMP] = new Date(NOW - 60 * 60_000).toISOString()
    expect(await hourly()).toMatchObject({ sent: 1 })
    expect(got()).toHaveLength(1)
    expect(dispatch()[STAMP]).toBe(new Date(NOW).toISOString())
    vi.setSystemTime(NOW + HOUR)
    expect(await hourly()).toMatchObject({ sent: 0 })
  })

  test('it had gone after all, and only the proof was not written: asked for again it is the same email, and Resend drops it', async () => {
    expect(await hourly()).toMatchObject({ sent: 1 })
    tables.sent_emails = []
    vi.setSystemTime(NOW + HOUR)
    expect(await hourly()).toMatchObject({ sent: 1 })
    expect(got()).toHaveLength(1)
  })

  test('a mark only minutes old may still be going out, one a day old is taken at its word, and with no record to read nothing is asked for again', async () => {
    for (const age of [2 * 60_000, 21 * HOUR]) {
      dispatch()[STAMP] = new Date(NOW - age).toISOString()
      expect(await hourly()).toMatchObject({ sent: 0 })
    }
    dispatch()[STAMP] = new Date(NOW - HOUR).toISOString()
    trouble = [{ what: 'read sent_emails', how: 'refused' }]
    expect(await hourly()).toMatchObject({ sent: 0 })
    expect(got()).toHaveLength(0)
  })

  test('a run that could not read its rides says so: it has not found that there are none', async () => {
    trouble = [{ what: 'read booking_items', how: 'refused' }]
    expect((await hourly()).status).toBe(500)
    expect(await hourly()).toMatchObject({ status: 200, sent: 1 })
  })

  test('more rides than one run has time for: the rest are left for the next, unmarked, and it says how many', async () => {
    const one = tables.bookings[0]
    tables.bookings = Array.from({ length: 6 }, (_, i) => ({ ...structuredClone(one), id: `b${i}` }))
    // Each email takes a second and a half.
    const real = mail.stub!.Resend.prototype
    void real
    const tick = vi.spyOn(console, 'log')
    void tick
    const rpc = (ctx.client as { rpc: (...a: unknown[]) => Promise<unknown> })
    const mark = rpc.rpc
    rpc.rpc = async (...a: unknown[]) => { vi.setSystemTime(Date.now() + 1_500); return mark(...a) }
    const first = await hourly()
    expect(first.sent + first.deferred).toBe(6)
    expect(first.deferred).toBeGreaterThan(0)
    expect(tables.bookings.filter((b) => !(b.dispatch as Row)[STAMP])).toHaveLength(first.deferred)
    vi.setSystemTime(NOW + HOUR)
    expect(await hourly()).toMatchObject({ sent: first.deferred, deferred: 0 })
    expect(got()).toHaveLength(6)
  })
})

describe('the office sending it again to a guest who lost it', () => {
  test('is a second delivery, not a repeat for Resend to drop, and the next run does not take it for one that never went', async () => {
    expect(await hourly()).toMatchObject({ sent: 1 })
    vi.setSystemTime(NOW + 10 * 60_000)
    expect(await desk(true)).toMatchObject({ ok: true })
    expect(got()).toHaveLength(2)
    vi.setSystemTime(NOW + 2 * HOUR)
    expect(await hourly()).toMatchObject({ sent: 0 })
    expect(got()).toHaveLength(2)
  })

  test('without asking for that, the desk is told it has gone', async () => {
    expect(await hourly()).toMatchObject({ sent: 1 })
    expect(await desk(false)).toMatchObject({ ok: false, skipped: 'already sent' })
  })
})
