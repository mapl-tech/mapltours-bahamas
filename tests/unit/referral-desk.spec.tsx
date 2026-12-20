import { describe, test, expect, vi, beforeAll, afterAll } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import ReferralDesk, { ReferrerCard } from '../../components/admin/ReferralDesk'
import { composeAdminView, type LedgerRows } from '../../lib/referrals/ledger'
import { TERMS_VERSION } from '../../lib/referrals/rules'

/**
 * The referral desk's partner list. Each partner is one closed row, a heading
 * holding one native button, that says who they are, how far set-up has got,
 * what they are owed and whether anything needs a look; the record is built
 * the first time the row opens. Made-up partners, on a fixed day.
 */

const NOW = Date.parse('2026-12-03T23:00:00Z') // Dec 3 2026, 6 PM in Nassau
beforeAll(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(NOW) })
afterAll(() => { vi.useRealTimers() })

const id = (n: number) => `${String(n).padStart(2, '0').repeat(4)}-3333-4333-8333-333333333333`
const base = {
  business: null as string | null, status: 'active', commission_percent: 3, user_id: 'u', invite_sends: 1, terms_version: TERMS_VERSION,
  wise_recipient_id: null as number | null, payout_holder: null as string | null, payout_last4: null as string | null, payout_legal_type: null as string | null,
  payout_added_at: null as string | null, payout_hold_until: null as string | null, note: null as string | null, removed_at: null as string | null,
}
const person = (o: Record<string, unknown>) => ({ ...base, created_at: '2026-11-10T12:00:00Z', updated_at: '2026-11-10T12:00:00Z', invited_at: '2026-11-10T12:00:00Z', invite_sent_at: '2026-11-10T12:00:00Z', terms_accepted_at: '2026-11-11T15:00:00Z', ...o })
const code = (n: string, ref: string, c: string, o: Record<string, unknown> = {}) => ({ id: n, referrer_id: ref, code: c, note: null, status: 'active', referral_hold: false, uses: 0, created_at: '2026-11-11T16:00:00Z', retired_at: null, ...o })
const ride = (n: number, trip: 'one_way' | 'round_trip', from: string, to: string | null, paid: number, created: string, o: Record<string, unknown> = {}) => ({
  id: id(n), status: 'paid', booking_type: 'transfer', total_paid: paid, subtotal: paid * 0.87, coupon_discount: paid * 0.05, refund_state: 'none', refunded_at: null, created_at: created,
  booking_items: [{ item_type: 'transfer', trip_type: trip, arrival_at: `${from}T14:00:00+00:00`, ...(to ? { departure_at: `${to}T10:00:00+00:00` } : {}) }], ...o,
})
const tour = (n: number, title: string, day: string, paid: number, created: string) => ({
  id: id(n), status: 'paid', booking_type: 'tour', total_paid: paid, subtotal: paid * 0.87, coupon_discount: paid * 0.05, refund_state: 'none', refunded_at: null, created_at: created,
  booking_items: [{ item_type: 'tour', title, date: day }],
})
const earn = (e: string, n: number, ref: string, coupon: string, c: string, created: string) => ({
  id: e, booking_id: id(n), referrer_id: ref, coupon_id: coupon, code: c, commission_percent: 3, recorded_late: false, voided_at: null, void_reason: null, voided_by: null, created_at: created,
})

const rows = (): LedgerRows => ({
  referrers: [
    person({ id: 'r1', email: 'ann@sunsetvillas.example', name: 'Ann Lee', business: 'Sunset Villas', wise_recipient_id: 2001, payout_holder: 'Ann Lee', payout_last4: '4567', payout_legal_type: 'PRIVATE', payout_added_at: '2026-11-12T10:00:00Z', payout_hold_until: '2026-11-15T10:00:00Z' }),
    person({ id: 'r2', email: 'marcus@bluehole.example', name: 'Marcus Rolle', business: 'Blue Hole Guesthouse', created_at: '2026-11-27T12:00:00Z', invited_at: '2026-11-27T12:00:00Z', invite_sent_at: '2026-11-27T12:00:00Z', terms_accepted_at: '2026-11-28T19:47:00Z' }),
    person({ id: 'r3', email: 'admin@coralgarden.example', name: 'Marcia Clarke', business: 'Coral Garden Resort', status: 'invited', created_at: '2026-12-03T20:00:00Z', invited_at: '2026-12-03T20:00:00Z', invite_sent_at: '2026-12-03T20:01:00Z', terms_accepted_at: null, terms_version: null, user_id: null }),
    person({ id: 'r4', email: 'leo@leocreates.example', name: 'Leo Knowles', business: 'Leo Creates', wise_recipient_id: 2004, payout_holder: 'Leo Knowles', payout_last4: '1188', payout_legal_type: 'PRIVATE', payout_added_at: '2026-11-12T10:00:00Z', payout_hold_until: '2026-11-15T10:00:00Z' }),
    person({ id: 'r5', email: 'paula@hillside.example', name: 'Paula Grant', business: 'Hillside Retreat', status: 'paused', wise_recipient_id: 2005, payout_holder: 'Paula Grant', payout_last4: '9020', payout_legal_type: 'BUSINESS', payout_added_at: '2026-11-13T10:00:00Z', payout_hold_until: '2026-11-16T10:00:00Z' }),
    person({ id: 'r6', email: 'old@formerinn.example', name: 'Owen Hart', business: 'Former Inn', status: 'removed', removed_at: '2026-11-20T10:00:00Z' }),
  ],
  codes: [
    code('c1', 'r1', 'SUNSET', { uses: 4 }), code('c2', 'r1', 'SUNSETWEB', { uses: 1 }), code('c3', 'r1', 'OLDSUN', { status: 'void', retired_at: '2026-11-20T10:00:00Z' }),
    code('c4', 'r2', 'BLUEHOLE'), code('c5', 'r4', 'LEOGOES', { uses: 2 }), code('c6', 'r5', 'HILLSIDE', { uses: 1 }),
    code('c7', 'r6', 'FORMER', { status: 'void', retired_at: '2026-11-20T10:00:00Z' }),
  ],
  earnings: [
    earn('e1', 1, 'r1', 'c1', 'SUNSET', '2026-11-05T15:00:00Z'), earn('e2', 2, 'r1', 'c2', 'SUNSETWEB', '2026-11-08T15:00:00Z'),
    earn('e3', 3, 'r1', 'c1', 'SUNSET', '2026-11-25T15:00:00Z'), earn('e4', 4, 'r1', 'c1', 'SUNSET', '2026-11-29T15:00:00Z'),
    earn('e5', 5, 'r1', 'c1', 'SUNSET', '2026-11-26T15:00:00Z'), earn('e6', 6, 'r4', 'c5', 'LEOGOES', '2026-10-20T15:00:00Z'),
    earn('e7', 7, 'r4', 'c5', 'LEOGOES', '2026-11-30T15:00:00Z'), earn('e8', 8, 'r5', 'c6', 'HILLSIDE', '2026-11-28T15:00:00Z'),
  ],
  bookings: [
    ride(1, 'round_trip', '2026-11-10', '2026-11-15', 194, '2026-11-05T15:00:00Z'),
    tour(2, 'Private Driver for Half a Day', '2026-11-20', 228, '2026-11-08T15:00:00Z'),
    ride(3, 'one_way', '2026-12-10', null, 108, '2026-11-25T15:00:00Z'),
    tour(4, 'Nassau Sightseeing Tour', '2026-12-22', 216, '2026-11-29T15:00:00Z'),
    ride(5, 'one_way', '2026-12-02', null, 108, '2026-11-26T15:00:00Z', { status: 'refunded', refunded_at: '2026-11-27T00:00:00Z' }),
    tour(6, 'Nassau Tour with Flamingos & Fish Fry', '2026-10-28', 240, '2026-10-20T15:00:00Z'),
    { ...tour(7, 'Nassau Sightseeing Tour', '', 180, '2026-11-30T15:00:00Z'), booking_items: [] },
    ride(8, 'round_trip', '2026-12-18', '2026-12-24', 194, '2026-11-28T15:00:00Z'),
  ],
  payouts: [
    { id: 'p1', referrer_id: 'r1', payee: 'Ann Lee', recipient_id: 2001, account_last4: '4567', amount_usd: 12.66, fee_usd: 0, status: 'sent', wise_transfer_id: 9001, pay_day: '2026-12-01', error: null, created_at: '2026-12-01T14:45:00Z', funded_at: '2026-12-01T14:45:05Z', sent_at: '2026-12-01T14:45:09Z', resolved_at: null },
    { id: 'p2', referrer_id: 'r4', payee: 'Leo Knowles', recipient_id: 2004, account_last4: '1188', amount_usd: 7.2, fee_usd: null, status: 'needs_review', wise_transfer_id: 9002, pay_day: '2026-11-01', error: 'Wise did not answer the funding call', created_at: '2026-11-01T14:45:00Z', funded_at: null, sent_at: null, resolved_at: null },
  ],
  items: [
    { id: 'i1', payout_id: 'p1', earning_id: 'e1', booking_id: id(1), amount_usd: 5.82, active: true },
    { id: 'i2', payout_id: 'p1', earning_id: 'e2', booking_id: id(2), amount_usd: 6.84, active: true },
    { id: 'i3', payout_id: 'p2', earning_id: 'e6', booking_id: id(6), amount_usd: 7.2, active: true },
  ],
  events: [],
}) as unknown as LedgerRows

const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&rsquo;|’/g, "'").replace(/&amp;/g, '&').replace(/&nbsp;| /g, ' ').replace(/\s+/g, ' ').trim()
const view = () => composeAdminView(rows(), NOW)
const desk = () => renderToStaticMarkup(<ReferralDesk initial={view()} payoutsOn />)
/** One partner's closed row, by the id its button carries. */
const rowOf = (html: string, rid: string) => {
  const start = html.indexOf(`id="referrer-${rid}-h"`)
  return html.slice(html.lastIndexOf('<li', start), html.indexOf('</li>', start) + 5)
}
const open = (rid: string) => {
  const r = view().referrers.find((x) => x.id === rid)!
  return renderToStaticMarkup(<ul><ReferrerCard r={r} busy={null} run={async () => ({ ok: true, status: 200, json: {} })} report={() => {}} expanded onToggle={() => {}} /></ul>)
}

describe('the list is read closed', () => {
  test('every partner is a heading holding one native button, shut, that names its record', () => {
    const html = desk()
    for (const rid of ['r1', 'r2', 'r3', 'r4', 'r5', 'r6']) {
      const li = rowOf(html, rid)
      expect(li).toMatch(new RegExp(`<h3 class="adm-ref-h"><button type="button" id="referrer-${rid}-h" class="adm-ref-head" aria-expanded="false" aria-controls="([^"]+)"`))
      const panel = li.match(/aria-controls="([^"]+)"/)![1]
      expect(li).toContain(`id="${panel}"`)
    }
  })

  test('no record is built before its row opens, so the list carries only its rows', () => {
    const html = desk()
    expect(html).not.toContain('adm-ref-body')
    expect(html).not.toContain('adm-ref-money')
    expect(html).not.toContain('mailto:')
  })

  test('each row says who, how far set-up has got and what is owed, in words', () => {
    const html = desk()
    const said = (rid: string) => plain(rowOf(html, rid))
    expect(said('r1')).toContain('Ann Lee , Active Sunset Villas · earns 3% · 4 bookings')
    expect(said('r1')).toContain('Set up · 2 live codes · Wise ending 4567')
    expect(said('r1')).toContain('US$9.72 owed Next payout Jan 1')
    expect(said('r2')).toContain('Set-up 3 of 4 · no Wise account yet')
    expect(said('r2')).toContain('No bookings yet')
    expect(said('r3')).toContain('Invited')
    expect(said('r3')).toContain('Set-up 1 of 4 · invitation sent Dec 3, not signed in yet')
    expect(said('r4')).toContain('2 need a look')
    expect(said('r4')).toContain('US$12.60 owed Nothing due Jan 1')
    expect(said('r5')).toContain('Paused')
    expect(said('r5')).toContain('US$5.82 owed Held while paused')
  })

  test('the meter is the four steps: full once set up, and hidden from assistive tech (the words say it)', () => {
    const html = desk()
    const on = (rid: string) => (rowOf(html, rid).match(/<i class="is-on">/g) ?? []).length
    expect([on('r1'), on('r2'), on('r3')]).toEqual([4, 3, 1])
    expect(rowOf(html, 'r1')).toContain('<span class="adm-ref-meter" aria-hidden="true">')
  })

  test('a screen reader hears the name and badges, then one sentence built from the same parts', () => {
    const li = rowOf(desk(), 'r1')
    const desc = li.match(/aria-describedby="([^"]+)"/)![1]
    const text = plain(li.match(new RegExp(`<span id="${desc}" class="visually-hidden">([^<]+)</span>`))![1])
    expect(text).toBe('Sunset Villas, earns 3%, 4 bookings. Set up, 2 live codes, Wise ending 4567. US$9.72 owed, Next payout Jan 1')
    expect(li).toMatch(/aria-labelledby="[^"]+-name [^"]+-badges"/)
  })

  test('a held payout reads as held, in the warning colour', () => {
    expect(rowOf(desk(), 'r5')).toContain('<span class="adm-ref-next is-held">Held while paused</span>')
  })

  test('the copy keeps the house rules', () => {
    const text = plain(desk())
    expect(text).not.toMatch(/[–—]/)
    expect(text).not.toMatch(/MAPL Tours(?! Bahamas)/)
    expect(text).not.toMatch(/US\$0\b/)
  })
})

describe('an open record shows only what is there', () => {
  test('set up with money: the contact facts, the strip without a second "owed", the four parts, then the actions', () => {
    const html = open('r1')
    const text = plain(html)
    expect(text).toContain('ann@sunsetvillas.example Agreed to the terms Nov 11 Wise account ending 4567, Ann Lee')
    expect(text).toContain('Next payout US$9.72 on Friday, January 1 Earned US$22.38 Paid US$12.66 Bookings 4 guests paid US$746')
    expect(html).not.toMatch(/<dt>Owed<\/dt>/)
    expect(html).not.toContain('adm-ref-steps')
    expect(text).toContain('Codes 2 live, 1 retired')
    expect(text).toContain('Bookings 5, 1 not counted')
    expect(text).toContain('Payouts 1')
    expect(text.indexOf('Rate, note and history')).toBeLessThan(text.indexOf('Pause'))
    expect(html).toMatch(/class="adm-btn adm-btn--sm adm-btn--danger adm-ref-danger"[^>]*>Remove</)
  })

  test('nothing booked: no strip, the empty parts named in one line, the steps while one is missing', () => {
    const html = open('r2')
    expect(html).not.toContain('adm-ref-money')
    expect(plain(html)).toContain('No bookings or payouts yet')
    expect(html).toContain('aria-label="Set-up: 3 of 4 steps done"')
    expect(plain(html)).toContain('Wise account , not yet Not added')
    expect(plain(html)).toContain('Codes 1 live')
  })

  test('an invited partner: the invitation to resend or cancel, and nothing to pause', () => {
    const text = plain(open('r3'))
    expect(text).toContain('No codes, bookings or payouts yet')
    expect(text).toContain('Send the invitation again')
    expect(text).toContain('Cancel the invitation')
    expect(text).not.toMatch(/\bPause\b/)
  })

  test('a paused partner can be resumed, not paused again', () => {
    const text = plain(open('r5'))
    expect(text).toContain('Resume')
    expect(text).not.toMatch(/\bPause\b/)
  })

  test('a removed partner keeps the record and the note, with no actions and no rate', () => {
    const html = open('r6')
    expect(html).toContain('Note (only admins see it)')
    expect(html).not.toContain('Rate (%)')
    expect(html).not.toContain('adm-ref-actions')
  })

  test('a code nobody has used says so, rather than a row of US$0', () => {
    const text = plain(open('r1'))
    expect(text).toContain('OLDSUN Retired No bookings with this code.')
    expect(plain(open('r2'))).toContain('BLUEHOLE Live No bookings with this code yet.')
    expect(text).toContain('3 bookings, guests saved US$25.90, earned US$15.54 (US$5.82 paid)')
    expect(text).not.toMatch(/US\$0\b/)
  })

  test('every disclosure on the card points and turns the same way', () => {
    const html = open('r1')
    expect((html.match(/class="lucide lucide-chevron-right[^"]*adm-ref-sec-chev"/g) ?? []).length).toBe(4)
  })
})
