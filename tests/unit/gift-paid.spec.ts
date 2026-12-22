import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { render } from '@react-email/render'
import { finishGiftPaid } from '@/lib/gift-paid'
import { sendEmail } from '@/lib/email/send'
import { finishWhatWasBegun } from '@/lib/unfinished'
import { moneyDb, type Row } from '../stubs/money-db'

/**
 * What a booking is owed once a gift card has paid for all of it (lib/gift-paid).
 *
 * Both checkouts read the booking's lines for the emails without looking at whether the database had answered. With that
 * one read failed, the guest's confirmation said "ITINERARY · 0 EXPERIENCES" and the partner's alert named no trip, and
 * both were marked as sent (Dec 21 2026). A rehearsal that counted the emails called that right; it was found by reading
 * them. So what is held here is what the emails SAY, through the real senders and the real templates.
 */

const ctx = vi.hoisted(() => ({ client: null as unknown, calendar: [] as string[] }))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ctx.client }))
vi.mock('@/lib/google-calendar', () => ({
  removeBookingFromCalendar: async () => ({ ok: true }),
  syncBookingToCalendar: async (b: { id: string }, items: unknown[]) => { ctx.calendar.push(`${b.id} ${items.length}`); return { ok: true } },
}))
vi.mock('@/lib/travel-party-server', () => ({ travelPartyUrl: () => null, sendPartyCancellation: async () => {} }))
vi.mock('@/lib/email/send', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/email/send')>()), sendEmail: vi.fn() }))
const mail = vi.mocked(sendEmail)

const NOW = Date.parse('2027-01-12T18:00:00Z')
const MIN = 60_000
const ID = '5e5e5e5e-0000-4000-8000-000000000000'
const TOUR = {
  experience_id: 201, title: 'Nassau Sightseeing Tour', destination: 'Nassau', travelers: 2, date: '2027-02-01', price_per_person: 90, line_total: 180, item_type: 'experience', airport: null,
  hotel: null, zone: null, trip_type: null, arrival_flight: null, arrival_at: null, departure_flight: null, departure_at: null, passengers: null,
}
const RIDE = {
  experience_id: null, title: 'The Cove Atlantis', destination: 'Paradise Island', travelers: 2, date: '2027-02-01', price_per_person: 61, line_total: 61, item_type: 'transfer', airport: 'NAS',
  hotel: 'The Cove Atlantis', zone: 'NAS:paradise-island', trip_type: 'one_way', arrival_flight: 'AA123', arrival_at: '2027-02-01T14:00:00+00:00', departure_flight: null, departure_at: null, passengers: 2,
}

let d: ReturnType<typeof moneyDb>
const row = () => d.tables.bookings[0]
const paidByGift = (over: Row = {}) => {
  d.tables.bookings.push({
    id: ID, status: 'paid', booking_type: 'tour', first_name: 'Ana', last_name: 'Lee', email: 'ana@example.com', phone: '+1 415 555 0100', country: 'US', pickup: 'Grand Hyatt Baha Mar', dropoff: null,
    special_requests: null, total_paid: 180, subtotal: 150, booking_fee: 30, transport_cost: null, reward_discount: null, currency: 'usd', stripe_payment_id: null, gift_card_id: 'gc_1', gift_card_amount: 180,
    pickup_time: null, paid_at: new Date(NOW - 1_000).toISOString(), confirmation_email_sent_at: null, operator_email_sent_at: null, refund_state: 'none', refund_requested_at: null, refund_decided_at: null,
    refund_settled_at: null, refunded_at: null, driver_name: null, driver_phone: null, booking_items: [TOUR], ...over,
  })
}
const go = () => finishGiftPaid(d.client, ID, Date.now(), '[test]')
const words = async () => Promise.all(mail.mock.calls.map(async ([m]) => `${m.subject} ${await render(m.react, { plainText: true })}`.replace(/\s+/g, ' ')))

beforeEach(() => {
  ctx.calendar = []
  d = moneyDb({ bookings: [], sent_emails: [], gift_cards: [] })
  ctx.client = d.client
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  mail.mockReset().mockImplementation(async (m) => { if (m.dedupe) d.tables.sent_emails.push({ name: m.dedupe }); return { ok: true, id: 'em_1' } })
  process.env.OPERATIONS_EMAIL = 'office@example.com'
  process.env.TOUR_OPERATOR_EMAIL = 'partner@example.com'
  for (const m of ['error', 'warn', 'log'] as const) vi.spyOn(console, m).mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('a trip a gift card has paid for in full', () => {
  test.each([['a tour', { booking_items: [TOUR] }, 'Nassau Sightseeing Tour', '1 experience'], ['a ride', { booking_type: 'transfer', booking_items: [RIDE], total_paid: 61 }, 'The Cove Atlantis', '1 ride']] as const)(
    '%s: both emails name it, and it goes on the office\'s calendar', async (_l, over, name, counted) => {
      paidByGift(over as unknown as Row)
      await go()
      const said = await words()
      expect(said).toHaveLength(2)
      for (const s of said) expect(s).toContain(name)
      expect(said.find((s) => /New (booking|transfer)/.test(s))).toContain(counted)
      expect(said.join(' ')).not.toMatch(/\b0 (experiences|rides|transfers)\b/i)
      expect(ctx.calendar).toEqual([`${ID} 1`])
    })

  test('one read the database does not answer is asked again: the emails are whole, not empty', async () => {
    paidByGift()
    d.failing.once.push('bookings')
    await go()
    for (const s of await words()) expect(s).toContain('Nassau Sightseeing Tour')
    expect(mail).toHaveBeenCalledTimes(2)
  })

  test('a database that stays down: nothing is written about a trip nobody could read, nothing is marked, and the job sends both', async () => {
    paidByGift()
    d.failing.select.add('bookings')
    await expect(go()).resolves.toBeUndefined()
    expect(mail).not.toHaveBeenCalled()
    expect([row().confirmation_email_sent_at, row().operator_email_sent_at, ctx.calendar]).toEqual([null, null, []])
    d.failing.select.clear()
    vi.setSystemTime(NOW + 10 * MIN)
    const run = await finishWhatWasBegun(d.client, { refunds: {} } as never, Date.now())
    expect(run).toMatchObject({ found: 1, stillOwed: [] })
    const said = await words()
    expect(said).toHaveLength(2)
    for (const s of said) expect(s).toContain('Nassau Sightseeing Tour')
    expect(ctx.calendar).toEqual([`${ID} 1`])
  })

  test('a booking that is there with no lines on it is never written about', async () => {
    paidByGift({ booking_items: [] })
    await go()
    expect(mail).not.toHaveBeenCalled()
    expect([row().confirmation_email_sent_at, row().operator_email_sent_at]).toEqual([null, null])
  })

  test('it never throws: the trip is paid, whatever becomes of this', async () => {
    await expect(finishGiftPaid({ from: () => { throw new Error('no such client') } } as never, ID, Date.now(), '[test]')).resolves.toBeUndefined()
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('CRITICAL')
  })
})
