import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { createElement } from 'react'
import { render } from '@react-email/render'
import { NextRequest } from 'next/server'
import {
  planDigests, classify, previousMonth, monthLabel, weekdayOf, FIRST_NEWS_DAYS, type NewsPlan, type StatementPlan,
} from '@/lib/referrals/digest'
import type { LedgerRows, LedgerBooking, EarningRow, EventRow, ReferralPayoutRow } from '@/lib/referrals/ledger'
import type { ReferrerRow } from '@/lib/referrals/access'
import { TERMS_VERSION, type EarningStatus } from '@/lib/referrals/rules'
import { fromWallMs } from '@/lib/local-time'
import ReferralNews from '@/emails/ReferralNews'
import ReferralStatement from '@/emails/ReferralStatement'

/**
 * The referral partners' weekly news and monthly statement (lib/referrals/digest, digest-run, the route and the
 * cron), from made-up rows. The owner's rule: "Weekly only when there is news and monthly".
 */

/* ── Rows ────────────────────────────────────────────────────────────── */

/** A Nassau wall-clock time as an instant, winter and summer (lib/local-time). */
const at = (s: string) => fromWallMs(Date.parse(`${s}:00Z`))
const B = (n: number) => `${n}${n}${n}${n}${n}${n}${n}${n}-1111-4111-8111-111111111111`

const referrer = (o: Partial<ReferrerRow> = {}): ReferrerRow => ({
  id: 'r1', email: 'ann@example.com', name: 'Ann Lee', business: 'Sunny Shores Rentals', status: 'active', commission_percent: 3, user_id: 'u1',
  invited_at: '2026-11-01T00:00:00Z', invite_sent_at: '2026-11-01T00:00:00Z', invite_sends: 1, terms_version: TERMS_VERSION, terms_accepted_at: '2026-11-01T01:00:00Z',
  wise_recipient_id: 2001, payout_holder: 'Ann Lee', payout_last4: '4567', payout_legal_type: 'PRIVATE', payout_added_at: '2026-11-01T02:00:00Z', payout_hold_until: '2026-11-04T02:00:00Z',
  created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', ...o,
})
/** The Coral at Atlantis and back for two, Nov 25 to 29, booked Nov 20: $120 less 5%, US$114 paid (commission US$3.42). */
const booking = (id: string, o: Partial<LedgerBooking> = {}): LedgerBooking => ({
  id, status: 'paid', booking_type: 'transfer', total_paid: 114, subtotal: 100, coupon_discount: 6, refund_state: 'none', refunded_at: null,
  created_at: '2026-11-20T12:00:00Z', booking_items: [{ item_type: 'transfer', trip_type: 'round_trip', arrival_at: '2026-11-25T14:00:00+00:00', departure_at: '2026-11-29T10:00:00+00:00' }], ...o,
})
/** The same ride one way on `day`: $61 less 5%, US$57.95 paid (commission US$1.74). */
const oneWay = (id: string, day: string, createdAt: string, o: Partial<LedgerBooking> = {}) =>
  booking(id, { total_paid: 57.95, subtotal: 50, coupon_discount: 3.05, created_at: createdAt, booking_items: [{ item_type: 'transfer', trip_type: 'one_way', arrival_at: `${day}T14:00:00+00:00` }], ...o })
const earning = (id: string, bookingId: string, o: Partial<EarningRow> = {}): EarningRow => ({
  id, booking_id: bookingId, referrer_id: 'r1', coupon_id: 'c1', code: 'SUNNY5', commission_percent: 3, recorded_late: false,
  voided_at: null, void_reason: null, voided_by: null, created_at: '2026-11-20T12:00:00Z', ...o,
})
const payout = (o: Partial<ReferralPayoutRow> = {}): ReferralPayoutRow => ({
  id: 'p1', referrer_id: 'r1', payee: 'Ann Lee', recipient_id: 2001, account_last4: '4567', amount_usd: 3.42, fee_usd: 0, status: 'sent', wise_transfer_id: 777,
  pay_day: '2026-12-01', error: null, created_at: '2026-12-01T14:45:00Z', funded_at: '2026-12-01T14:45:05Z', sent_at: '2026-12-01T14:45:09Z', resolved_at: null, ...o,
})

function rows(o: Partial<LedgerRows> = {}): LedgerRows {
  return {
    referrers: [referrer()],
    codes: [{ id: 'c1', referrer_id: 'r1', code: 'SUNNY5', note: null, status: 'active', referral_hold: false, uses: 3, created_at: '2026-11-01T03:00:00Z', retired_at: null }],
    earnings: [
      earning('e1', B(1)),
      earning('e2', B(2)),
      earning('e3', B(3)),
      earning('e4', B(4), { voided_at: '2026-11-22T00:00:00Z', void_reason: 'Your own booking' }),
    ],
    bookings: [
      booking(B(1)), // paid in the Dec 1 payout below
      oneWay(B(2), '2026-12-20', '2026-12-09T15:00:00Z'), // booked Dec 9, trip Dec 20: in the payout on Jan 1
      booking(B(3), { status: 'refunded', refunded_at: '2026-11-21T00:00:00Z' }),
      booking(B(4)),
    ],
    payouts: [payout()],
    items: [{ id: 'i1', payout_id: 'p1', earning_id: 'e1', booking_id: B(1), amount_usd: 3.42, active: true }],
    ...o,
  }
}
const told = (statuses: Record<string, EarningStatus>, createdAt = '2026-11-30T17:00:00Z', referrerId = 'r1'): EventRow =>
  ({ id: `ev-${createdAt}`, referrer_id: referrerId, kind: 'news_sent', detail: { statuses, lines: 1 }, actor: 'referral-digests', created_at: createdAt })
const statementSent = (month: string, referrerId = 'r1'): EventRow =>
  ({ id: `st-${month}`, referrer_id: referrerId, kind: 'statement_sent', detail: { month, bookings: 1 }, actor: 'referral-digests', created_at: `${month}-28T17:00:00Z` })

/** A Monday outside the statements' catch-up window (the 1st to the 7th). */
const MON_DEC_14 = at('2026-12-14T11:00')
const THU_DEC_10 = at('2026-12-10T11:00')

/* ── Days ────────────────────────────────────────────────────────────── */

describe('days', () => {
  test('Mondays, the month before, and how a month is named', () => {
    expect(weekdayOf('2026-12-07')).toBe(1)
    expect(weekdayOf('2027-02-01')).toBe(1)
    expect(weekdayOf('2026-12-03')).toBe(4)
    expect(previousMonth('2026-12-03')).toBe('2026-11')
    expect(previousMonth('2027-01-02')).toBe('2026-12')
    expect(monthLabel('2026-11', '2026-12-01')).toBe('November')
    expect(monthLabel('2026-12', '2027-01-01')).toBe('December 2026')
  })
})

/* ── What is news ────────────────────────────────────────────────────── */

describe('what counts as news', () => {
  test.each([
    [undefined, 'upcoming', 'booked'], [undefined, 'ready', 'booked'], [undefined, 'held', 'booked'], [undefined, 'check', 'booked'],
    [undefined, 'cancelled', 'not_counted'], [undefined, 'void', 'not_counted'], [undefined, 'paid', null], [undefined, 'sending', null],
    ['upcoming', 'upcoming', null], ['upcoming', 'ready', 'earned'], ['check', 'ready', 'earned'],
    ['upcoming', 'held', 'on_hold'], ['ready', 'held', 'on_hold'], ['held', 'upcoming', 'counts_again'], ['held', 'ready', 'counts_again'],
    ['upcoming', 'cancelled', 'not_counted'], ['ready', 'void', 'not_counted'], ['held', 'cancelled', 'not_counted'],
    // Money moving is the payout email's to tell; a booking being checked is MAPL's to sort out.
    ['ready', 'sending', null], ['ready', 'paid', null], ['sending', 'paid', null], ['upcoming', 'check', null],
    // Paid and then refunded or not counted: the partner was paid; not news here.
    ['paid', 'void', null], ['paid', 'cancelled', null], ['cancelled', 'void', null],
  ] as Array<[EarningStatus | undefined, EarningStatus, string | null]>)('%s to %s: %s', (prev, cur, want) => {
    expect(classify(prev, cur)).toBe(want)
  })
})

/* ── The weekly news ─────────────────────────────────────────────────── */

describe('the weekly news', () => {
  test('only on a Monday local time', () => {
    expect(planDigests(rows(), [], THU_DEC_10).news).toEqual([])
    expect(planDigests(rows(), [], MON_DEC_14).weekly).toBe(true)
    // 23:30 on Sunday Dec 13 local time is already Monday in UTC: still Sunday here.
    expect(planDigests(rows(), [], at('2026-12-13T23:30')).weekly).toBe(false)
  })

  test(`a first email tells the bookings of the last ${FIRST_NEWS_DAYS} days, and treats older ones as told`, () => {
    const p = planDigests(rows(), [], MON_DEC_14)
    expect(p.news).toHaveLength(1)
    const n = p.news[0]
    expect(n.lines.map((l) => [l.kind, l.what])).toEqual([['booked', 'Airport ride, one way']])
    expect(n.lines[0]).toMatchObject({
      days: 'Dec 20', code: 'SUNNY5', guestPaid: 'US$57.95', commission: 'US$1.74', struck: false,
      sentence: 'You earn US$1.74 once the trip has happened, in the payout on January 1, 2027.',
    })
    expect(n.subject).toBe('A guest booked with your code')
    expect(n.key).toBe('referral-news/r1/2026-12-14')
    // Every booking's status is recorded, told or not, for the next comparison.
    expect(n.statuses).toEqual({ e1: 'paid', e2: 'upcoming', e3: 'cancelled', e4: 'void' })
  })

  test('nothing changed since the last news email: no email', () => {
    const sent = [told({ e1: 'paid', e2: 'upcoming', e3: 'cancelled', e4: 'void' })]
    expect(planDigests(rows(), sent, MON_DEC_14).news).toEqual([])
  })

  test('a trip that has happened is earned, said once, with its payout day', () => {
    const sent = [told({ e1: 'paid', e2: 'upcoming', e3: 'cancelled', e4: 'void' }, '2026-12-14T16:00:00Z')]
    const p = planDigests(rows(), sent, at('2026-12-21T11:00'))
    expect(p.news[0].lines).toEqual([expect.objectContaining({ kind: 'earned', sentence: 'The trip has happened, so US$1.74 is yours, in the payout on January 1, 2027.' })])
    expect(p.news[0].subject).toBe('You earned US$1.74')
    // The next Monday, with that recorded: nothing new.
    const after = [...sent, told({ ...p.news[0].statuses }, '2026-12-21T16:00:00Z')]
    expect(planDigests(rows(), after, at('2026-12-28T11:00')).news).toEqual([])
  })

  test('a refund asked for, kept, and a cancellation', () => {
    const base = told({ e1: 'paid', e2: 'upcoming', e3: 'cancelled', e4: 'void' })
    const held = rows({ bookings: rows().bookings.map((b) => (b.id === B(2) ? { ...b, refund_state: 'requested' } : b)) })
    expect(planDigests(held, [base], MON_DEC_14).news[0].lines[0]).toMatchObject({
      kind: 'on_hold', sentence: 'The guest has asked for a refund, so this commission waits. If they keep the trip, it counts again.',
    })
    const kept = planDigests(rows(), [told({ e1: 'paid', e2: 'held', e3: 'cancelled', e4: 'void' })], MON_DEC_14).news[0]
    expect(kept.lines[0]).toMatchObject({
      kind: 'counts_again', sentence: 'The guest kept the trip, so it counts again: you earn US$1.74 once the trip has happened, in the payout on January 1, 2027.',
    })
    const gone = rows({ bookings: rows().bookings.map((b) => (b.id === B(2) ? { ...b, status: 'refunded', refunded_at: '2026-12-12T00:00:00Z' } : b)) })
    const n = planDigests(gone, [base], MON_DEC_14).news[0]
    expect(n.lines[0]).toMatchObject({ kind: 'not_counted', struck: true, sentence: 'The booking was cancelled or refunded, so it does not earn a commission.' })
    expect(n.subject).toBe('An update on bookings made with your codes')
  })

  test('a booking MAPL did not count gives the reason', () => {
    const base = told({ e1: 'paid', e2: 'upcoming', e3: 'cancelled', e4: 'void' })
    const voided = rows({ earnings: rows().earnings.map((e) => (e.id === 'e2' ? { ...e, voided_at: '2026-12-12T00:00:00Z', void_reason: 'Booked for your own trip' } : e)) })
    expect(planDigests(voided, [base], MON_DEC_14).news[0].lines[0].sentence).toBe('We did not count this booking: Booked for your own trip.')
  })

  test('money paid or on its way is left to the payout email', () => {
    const base = told({ e1: 'ready', e2: 'upcoming', e3: 'cancelled', e4: 'void' })
    expect(planDigests(rows(), [base], MON_DEC_14).news).toEqual([])
  })

  test('several new bookings: counted in the subject, newest first, kinds in order', () => {
    const r = rows({
      earnings: [...rows().earnings, earning('e5', B(5)), earning('e6', B(6))],
      bookings: [...rows().bookings, oneWay(B(5), '2026-12-23', '2026-12-12T15:00:00Z'), oneWay(B(6), '2026-12-28', '2026-12-11T15:00:00Z', { status: 'refunded', refunded_at: '2026-12-13T00:00:00Z' })],
    })
    const n = planDigests(r, [], MON_DEC_14).news[0]
    expect(n.lines.map((l) => [l.kind, l.days])).toEqual([['booked', 'Dec 23'], ['booked', 'Dec 20'], ['not_counted', 'Dec 28']])
    expect(n.subject).toBe('2 guests booked with your codes')
  })

  test('only active partners hear', () => {
    for (const status of ['invited', 'paused', 'removed'] as const) {
      expect(planDigests(rows({ referrers: [referrer({ status })] }), [], MON_DEC_14).news).toEqual([])
    }
  })

  test('each partner is compared with their own last email', () => {
    const r = rows({
      referrers: [referrer(), referrer({ id: 'r2', email: 'marcus@example.com', name: 'Marcus Rolle' })],
      codes: [...rows().codes, { id: 'c2', referrer_id: 'r2', code: 'MARCUS', note: null, status: 'active', referral_hold: false, uses: 1, created_at: '2026-11-01T03:00:00Z', retired_at: null }],
      earnings: [...rows().earnings, earning('e7', B(7), { referrer_id: 'r2', coupon_id: 'c2', code: 'MARCUS' })],
      bookings: [...rows().bookings, oneWay(B(7), '2026-12-22', '2026-12-13T15:00:00Z')],
    })
    const sent = [told({ e1: 'paid', e2: 'upcoming', e3: 'cancelled', e4: 'void' })]
    const p = planDigests(r, sent, MON_DEC_14)
    expect(p.news.map((n) => [n.referrer.id, n.lines.map((l) => l.code)])).toEqual([['r2', ['MARCUS']]])
  })
})

/* ── Coming to you ───────────────────────────────────────────────────── */

describe('coming to you', () => {
  const sentence = (r: LedgerRows, now = MON_DEC_14) => planDigests(r, [], now).news[0]?.coming

  test('all of it in the next payout, or part of it, or none due yet', () => {
    expect(sentence(rows())).toEqual({ totalCents: 174, total: 'US$1.74', sentence: 'All of it is in the payout on January 1, 2027.', needsAccount: false })
    const two = rows({ earnings: [...rows().earnings, earning('e5', B(5))], bookings: [...rows().bookings, oneWay(B(5), '2027-01-20', '2026-12-10T15:00:00Z')] })
    expect(sentence(two)?.sentence).toBe('US$1.74 of it is in the payout on January 1, 2027. The rest follows in the first monthly payout after each trip.')
    const later = rows({ bookings: rows().bookings.map((b) => (b.id === B(2) ? oneWay(B(2), '2027-01-20', '2026-12-09T15:00:00Z') : b)) })
    expect(sentence(later)?.sentence).toBe('Each commission is paid in the first monthly payout after its trip has happened.')
  })

  test('no Wise account: the step to take, and the button says so', () => {
    const r = rows({ referrers: [referrer({ wise_recipient_id: null, payout_holder: null, payout_last4: null, payout_legal_type: null, payout_added_at: null, payout_hold_until: null })] })
    expect(sentence(r)).toEqual({ totalCents: 174, total: 'US$1.74', sentence: 'Add your Wise US-dollar account on your referral page so we can pay you.', needsAccount: true })
  })

  test('nothing waiting: no panel', () => {
    const r = rows({ bookings: rows().bookings.map((b) => (b.id === B(2) ? { ...b, status: 'refunded', refunded_at: '2026-12-12T00:00:00Z' } : b)) })
    expect(sentence(r)).toBeNull()
  })
})

/* ── The monthly statement ───────────────────────────────────────────── */

describe('the monthly statement', () => {
  const DEC_1 = at('2026-12-01T11:00')
  /** As on Dec 1: the one-way ride was booked on Nov 28, for Dec 10. */
  const november = () => rows({ bookings: rows().bookings.map((b) => (b.id === B(2) ? oneWay(B(2), '2026-12-10', '2026-11-28T15:00:00Z') : b)) })

  test('on the 1st: the month just ended, what was paid, what is coming', () => {
    const p = planDigests(november(), [], DEC_1)
    expect(p.month).toBe('2026-11')
    expect(p.statements).toHaveLength(1)
    const st = p.statements[0]
    expect(st).toMatchObject({
      month: '2026-11', monthLabel: 'November', bookings: 4, commissionCents: 342 + 174, paidInMonthCents: 0, sentTodayCents: 342,
      subject: 'Your November referral statement', key: 'referral-statement/r1/2026-11',
      preheader: '4 bookings with your codes in November. Coming to you: US$1.74.',
    })
    expect(st.lines.map((l) => [l.days, l.sentence, l.struck])).toEqual([
      ['Dec 10', 'In the payout on January 1, 2027, once the trip has happened.', false],
      ['Nov 25 to Nov 29', 'Paid on December 1.', false],
      ['Nov 25 to Nov 29', 'Cancelled or refunded, so not earned.', true],
      ['Nov 25 to Nov 29', 'Not counted: Your own booking.', true],
    ])
    expect(st.coming?.sentence).toBe('All of it is in the payout on January 1, 2027.')
  })

  test('a booking is in the month of its local day', () => {
    // 04:30 UTC on Dec 1 is 23:30 on Nov 30 in Nassau, five hours behind in winter: a November booking. Half an hour later it is December's.
    const bookedAt = (created_at: string) => rows({ bookings: rows().bookings.map((b) => (b.id === B(2) ? { ...b, created_at } : b)) })
    expect(planDigests(bookedAt('2026-12-01T04:30:00Z'), [], DEC_1).statements[0].bookings).toBe(4)
    expect(planDigests(bookedAt('2026-12-01T05:00:00Z'), [], DEC_1).statements[0].bookings).toBe(3)
  })

  test('once per month, caught up to the 7th, never after', () => {
    expect(planDigests(rows(), [statementSent('2026-11')], DEC_1).statements).toEqual([])
    expect(planDigests(rows(), [], at('2026-12-07T11:00')).statements).toHaveLength(1)
    expect(planDigests(rows(), [], at('2026-12-08T11:00')).statements).toEqual([])
  })

  test('nothing to report: no statement', () => {
    const quiet = rows({ earnings: [], bookings: [], payouts: [], items: [] })
    expect(planDigests(quiet, [], DEC_1).statements).toEqual([])
  })

  test('paid in the month counts sent payouts only', () => {
    const r = rows({
      payouts: [payout(), payout({ id: 'p0', pay_day: '2026-11-01', amount_usd: 12 }), payout({ id: 'pf', pay_day: '2026-11-01', amount_usd: 99, status: 'failed' })],
    })
    expect(planDigests(r, [], DEC_1).statements[0].paidInMonthCents).toBe(1200)
  })

  test('a Monday the 1st: a statement, and that partner\'s news waits a week', () => {
    // Feb 1 2027 is a Monday. A booking on Jan 28 is news, but the statement (January) carries it.
    const r = rows({ earnings: [...rows().earnings, earning('e5', B(5))], bookings: [...rows().bookings, oneWay(B(5), '2027-02-10', '2027-01-28T15:00:00Z')] })
    const p = planDigests(r, [told({ e1: 'paid', e2: 'ready', e3: 'cancelled', e4: 'void' }, '2027-01-25T16:00:00Z')], at('2027-02-01T11:00'))
    expect(p.weekly).toBe(true)
    expect(p.statements.map((s) => s.month)).toEqual(['2027-01'])
    expect(p.news).toEqual([])
  })
})

/* ── Privacy and words ───────────────────────────────────────────────── */

describe('privacy and words', () => {
  const all = (): Array<NewsPlan | StatementPlan> => [...planDigests(rows(), [], MON_DEC_14).news, ...planDigests(rows(), [], at('2026-12-01T11:00')).statements]

  test('a line carries the trip, its days, the code, the amounts and a sentence; never a booking reference', () => {
    for (const p of all()) {
      for (const l of p.lines) {
        expect(Object.keys(l).sort()).toEqual(expect.arrayContaining(['code', 'commission', 'days', 'guestPaid', 'sentence', 'struck', 'what']))
        expect(Object.keys(l).filter((k) => !['code', 'commission', 'days', 'guestPaid', 'sentence', 'struck', 'what', 'kind'].includes(k))).toEqual([])
      }
      expect(JSON.stringify(p.lines)).not.toMatch(/MAPL-|@|\+1/)
    }
  })

  test('no em dash anywhere a partner reads', () => {
    for (const p of all()) {
      for (const t of [p.subject, p.preheader, p.coming?.sentence ?? '', ...p.lines.map((l) => l.sentence)]) expect(t).not.toContain('—')
    }
  })
})

/* ── The emails ──────────────────────────────────────────────────────── */

describe('the emails', () => {
  const common = { pageUrl: 'https://mapltoursbahamas.com/referrals', supportEmail: 'contact@mapltoursbahamas.com' }
  const news = planDigests(rows(), [], MON_DEC_14).news[0]

  test('the weekly news, in the letterhead', async () => {
    const props = { ...common, firstName: 'Ann', headline: news.subject, lines: news.lines, coming: news.coming, preheader: news.preheader }
    // React marks where text pieces join with empty comments; a reader never sees them.
    const html = (await render(createElement(ReferralNews, props))).replace(/<!-- -->/g, '')
    // Plain text capitalises headings; the sentences keep their case.
    const text = await render(createElement(ReferralNews, props), { plainText: true })
    expect(html).toContain('A guest booked with your code.')
    expect(html).toContain('New booking')
    expect(html).toContain('Discover The Bahamas beyond the resort')
    expect(text).toContain('Hi Ann, here is what is new with the bookings made with your codes.')
    expect(text).toContain('You earn US$1.74 once the trip has happened, in the payout on January 1, 2027.')
    expect(text).toContain('Coming to you')
    expect(text).toContain('See my referral page')
    expect(text).toContain('We write on a Monday only when there is news about bookings made with your codes.')
    const noAccount = await render(createElement(ReferralNews, { ...props, coming: { total: 'US$1.74', sentence: 'x', needsAccount: true } }), { plainText: true })
    expect(noAccount).toContain('Add my Wise account')
  })

  test('the monthly statement, in the letterhead', async () => {
    const st = planDigests(rows(), [], at('2026-12-01T11:00')).statements[0]
    const props = {
      ...common, firstName: 'Ann', monthLabel: st.monthLabel, bookings: st.bookings, commission: 'US$3.42', paidInMonth: 'US$0', sentToday: 'US$3.42',
      lines: st.lines, coming: st.coming, preheader: st.preheader,
    }
    const html = (await render(createElement(ReferralStatement, props))).replace(/<!-- -->/g, '')
    const text = await render(createElement(ReferralStatement, props), { plainText: true })
    for (const s of ['Your November statement.', 'November at a glance', 'The 3 bookings in November']) expect(html).toContain(s)
    for (const s of ['Bookings with your codes', 'Your commission on them', 'Paid to you in November', 'Sent to you today', 'Not counted: Your own booking.', 'We send this statement on the 1st of each month when there is something to report.']) {
      expect(text).toContain(s)
    }
  })
})

/* ── The run, the route and the cron, over an in-memory database ───── */

type Row = Record<string, unknown>
const db: { tables: Record<string, Row[]>; mail: Row[] } = { tables: {}, mail: [] }

function query(table: string) {
  const filters: Array<(r: Row) => boolean> = []
  let op: 'select' | 'insert' = 'select'
  let inserted: Row[] = []
  const rowsOf = () => (db.tables[table] ??= [])
  const api: Record<string, unknown> = {
    select: () => api,
    eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return api },
    in: (c: string, v: unknown[]) => { filters.push((r) => v.includes(r[c])); return api },
    not: (c: string, _o: string, v: unknown) => { filters.push((r) => (r[c] ?? null) !== v); return api },
    order: () => api, limit: () => api,
    insert: (r: Row | Row[]) => { op = 'insert'; inserted = (Array.isArray(r) ? r : [r]).map((x) => ({ id: `${table}-${rowsOf().length + 1}`, created_at: new Date().toISOString(), ...x })); return api },
    then: (resolve: (v: unknown) => unknown) => {
      if (op === 'insert') { rowsOf().push(...inserted); return resolve({ data: inserted, error: null }) }
      return resolve({ data: rowsOf().filter((r) => filters.every((f) => f(r))), error: null })
    },
  }
  return api
}

vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => ({ from: (t: string) => query(t) }) }))
vi.mock('@/lib/email/send', () => ({ sendEmail: vi.fn(async (m: Row) => { db.mail.push(m); return { ok: true, id: 'em' } }) }))
vi.mock('@/lib/payouts/notify', () => ({ opsRecipients: () => ['ops@example.com'], sendOpsMessage: async () => true }))

import { GET, POST } from '@/app/api/referrals/digests/route'

describe('the run and the route', () => {
  const SITE = 'https://mapltoursbahamas.com'
  const call = (q = '', auth = 'Bearer s3cret') => GET(new NextRequest(`${SITE}/api/referrals/digests${q}`, { headers: auth ? { authorization: auth } : {} }))
  const json = async (r: Response) => ({ status: r.status, body: await r.json() })

  beforeEach(() => {
    const r = rows()
    db.tables = {
      referrers: r.referrers as unknown as Row[], coupons: r.codes as unknown as Row[], referral_earnings: r.earnings as unknown as Row[],
      bookings: r.bookings as unknown as Row[], referral_payouts: r.payouts as unknown as Row[], referral_payout_items: r.items as unknown as Row[],
      referral_events: [],
    }
    db.mail = []
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(MON_DEC_14)
    process.env.CRON_SECRET = 's3cret'
    delete process.env.REFERRAL_DIGESTS_ENABLED
  })
  afterEach(() => {
    vi.useRealTimers()
    delete process.env.REFERRAL_DIGESTS_ENABLED
  })

  test('the cron secret, in constant time', async () => {
    expect((await call('', '')).status).toBe(401)
    expect((await call('', 'Bearer nope')).status).toBe(401)
    delete process.env.CRON_SECRET
    expect((await call()).status).toBe(500)
  })

  test('off until REFERRAL_DIGESTS_ENABLED is exactly 1: plans, never sends or writes', async () => {
    for (const v of [undefined, 'true', '0', ' 1']) {
      if (v === undefined) delete process.env.REFERRAL_DIGESTS_ENABLED
      else process.env.REFERRAL_DIGESTS_ENABLED = v
      const { status, body } = await json(await call())
      expect(status).toBe(200)
      expect(body).toMatchObject({ mode: 'dry', enabled: false, news: { planned: 1, sent: 0 } })
      expect(body.plan).toBeUndefined()
    }
    expect(db.mail).toEqual([])
    expect(db.tables.referral_events).toEqual([])
  })

  test('a dry run answers the plan without addresses, and can plan a kind on any day', async () => {
    const { body } = await json(await call('?dry=1&kind=monthly'))
    expect(body.month).toBe('2026-11')
    expect(body.plan.statements).toEqual([{ partner: 'r1', subject: 'Your November referral statement', bookings: 3 }])
    expect(JSON.stringify(body)).not.toMatch(/ann@example\.com|Ann Lee/)
    const weekly = (await json(await call('?dry=1'))).body
    expect(weekly.plan.news).toEqual([{ partner: 'r1', subject: 'A guest booked with your code', lines: ['booked'] }])
    expect(JSON.stringify(weekly)).not.toMatch(/ann@example\.com|Ann Lee/)
    expect(db.mail).toEqual([])
    expect(db.tables.referral_events).toEqual([])
  })

  test('switched on: sends the news once, to the partner, the office on BCC, and records what it told', async () => {
    process.env.REFERRAL_DIGESTS_ENABLED = '1'
    const { body } = await json(await POST(new NextRequest(`${SITE}/api/referrals/digests`, { method: 'POST', headers: { authorization: 'Bearer s3cret' } })))
    expect(body).toMatchObject({ mode: 'live', news: { planned: 1, sent: 1, failed: 0, unrecorded: 0 }, statements: { planned: 0 } })
    expect(db.mail).toHaveLength(1)
    expect(db.mail[0]).toMatchObject({ to: 'ann@example.com', bcc: ['ops@example.com'], subject: 'A guest booked with your code', idempotencyKey: 'referral-news/r1/2026-12-14' })
    expect(db.tables.referral_events).toEqual([expect.objectContaining({ referrer_id: 'r1', kind: 'news_sent', detail: { statuses: { e1: 'paid', e2: 'upcoming', e3: 'cancelled', e4: 'void' }, lines: 1 } })])
    // The same day again: nothing new to tell.
    const again = await json(await call())
    expect(again.body.news).toMatchObject({ planned: 0, sent: 0 })
    expect(db.mail).toHaveLength(1)
  })

  test('switched on, a kind asked for is ignored: only a dry run may plan another day', async () => {
    process.env.REFERRAL_DIGESTS_ENABLED = '1'
    const { body } = await json(await call('?kind=monthly'))
    expect(body.month).toBeNull()
    expect(db.mail.map((m) => m.subject)).toEqual(['A guest booked with your code'])
  })

  test('the cron does nothing until switched on', async () => {
    const cron = (await import('../../netlify/functions/referral-digests-cron.mjs')) as { default: () => Promise<Response>; config: { schedule: string } }
    const res = await cron.default()
    expect(await res.json()).toEqual({ skipped: 'not enabled' })
    // Both UTC hours that can be eleven in Nassau (netlify/lib/nassau-clock); the clock above is eleven there.
    expect(cron.config.schedule).toBe('0 15,16 * * *')
  })
})
