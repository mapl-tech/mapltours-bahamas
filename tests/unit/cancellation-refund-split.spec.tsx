import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import type { ReactElement } from 'react'
import { render } from '@react-email/render'
import BookingCancelled from '../../emails/BookingCancelled'
import { sendCancellationEmails, cancellationSubject } from '../../lib/email/cancellation'
import { refundShares } from '../../lib/refund-finish'
import { refundSplit } from '../../lib/refund-split'

/**
 * Where a refund went, told truthfully in the traveler's cancellation email
 * (batch review, Sept 2026).
 *
 * A gift-covered booking with no PaymentIntent refunds entirely as gift-card
 * credit (lib/refund-pricing). Its cancellation used to arrive as "Cancelled,
 * your $X refund is on its way" and open with "$0.00 back to the card you
 * paid with", because the template called any gift share a split. Now:
 *   • the subject is chosen from the cash and gift parts;
 *   • a split needs both parts above zero;
 *   • gift-only credit is its own case and never mentions the card.
 */

const state = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  emails: [] as Array<{ to: unknown; subject: string; react: unknown; bcc?: unknown; cc?: unknown }>,
  /** Make the office's own stand-down alert fail. */
  failOps: false,
}))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: () => {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      Object.assign(chain, {
        select: self,
        update: self,
        eq: self,
        is: self,
        maybeSingle: async () => ({ data: state.row, error: null }),
        // Every claim wins in this store; the tests are about the copy.
        then: (resolve: (v: unknown) => unknown) =>
          Promise.resolve({ data: [{ id: state.row?.id }], error: null }).then(resolve),
      })
      return chain
    },
  }),
}))

// The real recipient rules (operatorAlertRecipients); only the send itself is faked.
vi.mock('@/lib/email/send', async (importOriginal) => {
  const mod = await importOriginal<typeof import('@/lib/email/send')>()
  return {
    ...mod,
    sendEmail: async (args: { to: unknown; subject: string; react: unknown; bcc?: unknown }) => {
      state.emails.push(args)
      if (state.failOps && args.subject.endsWith('· stand down')) return { ok: false, error: 'refused' }
      return { ok: true, id: 'em_1' }
    },
  }
})


const text = async (el: ReactElement) =>
  (await render(el)).replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ')

const base = {
  bookingRef: 'MAPL-ABC12345', firstName: 'Andre', currency: 'USD', items: [],
  totalPaid: 150, refundAmount: 120, adminCharge: 30,
}

describe('the subject says where the money went', () => {
  const ref = 'MAPL-ABC12345'

  test('card only: the refund is on its way', () => {
    expect(cancellationSubject({ bookingRef: ref, currency: 'USD', cashRefund: 120, giftRefund: 0 }))
      .toBe('Cancelled, your $120.00 refund is on its way (MAPL-ABC12345)')
  })

  test('gift credit only: back on the gift card, and nothing about a refund on its way', () => {
    const subject = cancellationSubject({ bookingRef: ref, currency: 'USD', cashRefund: 0, giftRefund: 120 })
    expect(subject).toBe('Cancelled, $120.00 is back on your gift card (MAPL-ABC12345)')
    expect(subject).not.toContain('on its way')
  })

  test('both: each half by name', () => {
    expect(cancellationSubject({ bookingRef: ref, currency: 'USD', cashRefund: 40, giftRefund: 80 }))
      .toBe('Cancelled, $40.00 back to your card and $80.00 to your gift card (MAPL-ABC12345)')
  })

  test('nothing refunded promises nothing', () => {
    const subject = cancellationSubject({ bookingRef: ref, currency: 'USD', cashRefund: 0, giftRefund: 0, isTransfer: true })
    expect(subject).toBe('Your transfer is cancelled (MAPL-ABC12345)')
  })

  test('gift credit that has not landed yet is "being added", never "back on your gift card"', () => {
    expect(cancellationSubject({ bookingRef: ref, currency: 'USD', cashRefund: 0, giftRefund: 120, giftCreditPending: true }))
      .toBe('Cancelled, $120.00 is being added to your gift card (MAPL-ABC12345)')
    expect(cancellationSubject({ bookingRef: ref, currency: 'USD', cashRefund: 40, giftRefund: 80, giftCreditPending: true }))
      .toBe('Cancelled, $40.00 back to your card and $80.00 being added to your gift card (MAPL-ABC12345)')
    // A card-only refund has no credit to be pending.
    expect(cancellationSubject({ bookingRef: ref, currency: 'USD', cashRefund: 120, giftRefund: 0, giftCreditPending: true }))
      .toBe('Cancelled, your $120.00 refund is on its way (MAPL-ABC12345)')
  })

  test('no em dash in any of them', () => {
    for (const [cashRefund, giftRefund] of [[1, 0], [0, 1], [1, 1], [0, 0]]) {
      for (const giftCreditPending of [false, true]) {
        expect(cancellationSubject({ bookingRef: ref, currency: 'USD', cashRefund, giftRefund, giftCreditPending })).not.toContain('—')
      }
    }
  })
})

describe('the receipt body', () => {
  test('gift credit only never mentions the card, and never prints a $0.00 card refund', async () => {
    const t = await text(BookingCancelled({ ...base, cashRefund: 0, giftRefund: 120 }))

    expect(t).toContain('$120.00 back onto your gift card')
    expect(t).toContain('Refunded to your gift card')
    expect(t).not.toContain('card you paid with')
    expect(t).not.toContain('Back to your card')
    expect(t).not.toContain('$0.00')
    expect(t).not.toContain('business days, depending')
    // The footnote too: gift credit does not travel through a bank.
    expect(t).not.toContain('business days')
    expect(t).toContain('the credit is not on your gift card')
    expect(t).toContain('available straight away')
  })

  test('gift credit still being added by hand says so, and never that it is available now', async () => {
    const t = await text(BookingCancelled({ ...base, cashRefund: 0, giftRefund: 120, giftCreditPending: true }))

    expect(t).toContain('are adding $120.00 back onto your gift card')
    expect(t).toContain('not there yet')
    expect(t).toContain('Being added to your gift card $120.00')
    expect(t).not.toContain('available straight away')
    expect(t).not.toContain('Refunded to your gift card')
    expect(t).not.toContain('business days')
    expect(t).not.toContain('—')
  })

  test('a split whose gift half is still being added says so, and keeps the card timing', async () => {
    const t = await text(BookingCancelled({ ...base, cashRefund: 40, giftRefund: 80, giftCreditPending: true }))

    expect(t).toContain('$40.00 back to the card you paid with')
    expect(t).toContain('adding $80.00 back onto your gift card')
    expect(t).toContain('Being added to your gift card $80.00')
    expect(t).toContain('business days, depending on your bank')
    expect(t).not.toContain('available straight away')
  })

  test('a real split names both halves', async () => {
    const t = await text(BookingCancelled({ ...base, cashRefund: 40, giftRefund: 80 }))

    expect(t).toContain('$40.00 back to the card you paid with and $80.00 back onto your gift card')
    expect(t).toContain('Back to your card $40.00')
    expect(t).toContain('Back to your gift card $80.00')
    expect(t).toContain('Total refunded')
  })

  test('card only, and every older row with no stored split, reads as a card refund', async () => {
    for (const split of [{ cashRefund: 120, giftRefund: 0 }, {}]) {
      const t = await text(BookingCancelled({ ...base, ...split }))
      expect(t).toContain('$120.00 back to the card you paid with')
      expect(t).toContain('Refunded to your card')
      expect(t).not.toContain('gift card')
    }
  })
})

describe('sent for a gift-covered booking refunded as credit', () => {
  beforeEach(() => { state.emails = [] })

  test('subject and body agree the money is on the gift card', async () => {
    // What the admin refund route stores for a gift-covered booking with no
    // PaymentIntent: all credit, no cash.
    state.row = {
      id: 'c0ffee00-1111-4222-8333-444444444444', email: 'andre@example.com', first_name: 'Andre',
      last_name: 'Brown', phone: null, currency: 'usd', booking_type: 'tour',
      total_paid: 150, refund_amount: 120, admin_charge: 30,
      refund_quoted_cash: 0, refund_quoted_gift: 120, gift_card_amount: 150,
      cancellation_email_sent_at: null, ops_cancellation_email_sent_at: null, booking_items: [],
    }
    const res = await sendCancellationEmails(state.row.id as string, { source: 'self-serve' })

    expect(res.customer).toBe('sent')
    const guest = state.emails.find((e) => e.to === 'andre@example.com')!
    expect(guest.subject).toBe('Cancelled, $120.00 is back on your gift card (MAPL-C0FFEE00)')
    const t = await text(guest.react as ReactElement)
    expect(t).toContain('back onto your gift card')
    expect(t).not.toContain('card you paid with')
  })

  test('when the credit failed to land, subject and body say it is being added', async () => {
    state.row = {
      id: 'c0ffee00-1111-4222-8333-444444444444', email: 'andre@example.com', first_name: 'Andre',
      last_name: 'Brown', phone: null, currency: 'usd', booking_type: 'tour',
      total_paid: 150, refund_amount: 120, admin_charge: 30,
      refund_quoted_cash: 0, refund_quoted_gift: 120, gift_card_amount: 150,
      cancellation_email_sent_at: null, ops_cancellation_email_sent_at: null, booking_items: [],
    }
    await sendCancellationEmails(state.row.id as string, { source: 'self-serve', giftCreditPending: true })

    const guest = state.emails.find((e) => e.to === 'andre@example.com')!
    expect(guest.subject).toBe('Cancelled, $120.00 is being added to your gift card (MAPL-C0FFEE00)')
    const t = await text(guest.react as ReactElement)
    expect(t).toContain('not there yet')
    expect(t).not.toContain('available straight away')
  })
})

/**
 * A refund made by hand in the Stripe Dashboard on a booking a gift card
 * part-funded. Stripe only returns the cash; the webhook
 * credits the gift card's share separately and stores refund_amount as the
 * cash alone, with no quote. The receipt used to print "Amount paid $100.00,
 * Administration charge (20%) −$0.00, Refunded to your card $60.00": the $40
 * that had gone back onto the gift card was never mentioned.
 */
describe('a Dashboard refund of a booking a gift card part-funded', () => {
  beforeEach(() => { state.emails = [] })
  const row = (over: Record<string, unknown>) => ({
    id: 'dadb0a4d-1111-4222-8333-444444444444', email: 'andre@example.com', first_name: 'Andre',
    last_name: 'Brown', phone: null, currency: 'usd', booking_type: 'tour',
    total_paid: 100, gift_card_amount: 40, refund_quoted_cash: null, refund_quoted_gift: null,
    cancellation_email_sent_at: null, ops_cancellation_email_sent_at: null, booking_items: [],
    ...over,
  })

  test('cash refunded in full: both halves are named and add up to what was paid, with no charge line', async () => {
    state.row = row({ refund_amount: 60, admin_charge: 0 })
    await sendCancellationEmails(state.row.id as string, { source: 'dashboard' })
    const t = await text(state.emails.find((e) => e.to === 'andre@example.com')!.react as ReactElement)
    expect(t).toContain('Back to your card')
    expect(t).toContain('$60.00')
    expect(t).toContain('Back to your gift card')
    expect(t).toContain('$40.00')
    expect(t).toMatch(/Total refunded\s+\$100\.00/)
    expect(t).not.toContain('Administration charge')
  })

  test('half the cash refunded: half the gift share goes back too, and the rest reads as the charge, without a percentage', async () => {
    state.row = row({ refund_amount: 30, admin_charge: 30 })
    await sendCancellationEmails(state.row.id as string, { source: 'dashboard' })
    const t = await text(state.emails.find((e) => e.to === 'andre@example.com')!.react as ReactElement)
    expect(t).toMatch(/Back to your card\s+\$30\.00/)
    expect(t).toMatch(/Back to your gift card\s+\$20\.00/)
    expect(t).toMatch(/Total refunded\s+\$50\.00/)
    expect(t).toMatch(/Administration charge\s+.{0,3}\$50\.00/)
    expect(t).not.toMatch(/Administration charge \(\d+%\)/)
  })

  test('no gift card on the booking: a Dashboard refund reads exactly as before', async () => {
    state.row = row({ gift_card_amount: null, refund_amount: 90, admin_charge: 10 })
    await sendCancellationEmails(state.row.id as string, { source: 'dashboard' })
    const t = await text(state.emails.find((e) => e.to === 'andre@example.com')!.react as ReactElement)
    expect(t).toContain('Administration charge (10%)')
    expect(t).toMatch(/Refunded to your card\s+\$90\.00/)
    expect(t).not.toContain('gift card')
  })

  // A refund that kept some other share (made by hand, or quoted before a
  // change of the charge) states the amount, never a percentage the policy
  // does not publish.
  test('a charge that is not the published one is named without a percentage', async () => {
    state.row = row({ gift_card_amount: null, refund_amount: 80, admin_charge: 20 })
    await sendCancellationEmails(state.row.id as string, { source: 'dashboard' })
    const t = await text(state.emails.find((e) => e.to === 'andre@example.com')!.react as ReactElement)
    expect(t).toMatch(/Administration charge\s+.{0,3}\$20\.00/)
    expect(t).not.toMatch(/Administration charge \(\d+%\)/)
    expect(t).toMatch(/Refunded to your card\s+\$80\.00/)
  })
})

/**
 * The guest had asked to cancel and been quoted, and the office refunded them in the Dashboard. The email went by the
 * quote: "$162.00 refund" in the subject, above a receipt for the $180.00 Stripe had really sent; and with a gift card
 * in it, the total left the gift card's part out and called it a charge (Dec 21 2026).
 */
describe('a Dashboard refund of a trip the guest had asked to cancel', () => {
  beforeEach(() => { state.emails = [] })
  const row = (over: Record<string, unknown>) => ({
    id: 'dadb0a4d-1111-4222-8333-444444444444', email: 'andre@example.com', first_name: 'Andre', last_name: 'Brown', phone: null, currency: 'usd', booking_type: 'tour', total_paid: 180,
    gift_card_amount: null, admin_charge: null, cancellation_email_sent_at: null, ops_cancellation_email_sent_at: null, booking_items: [], ...over,
  })
  const told = async (over: Record<string, unknown>) => {
    state.row = row(over)
    await sendCancellationEmails(state.row.id as string, { source: 'dashboard' })
    const guest = state.emails.find((e) => e.to === 'andre@example.com')!
    const office = state.emails.find((e) => e.subject.endsWith('stand down'))!
    return { subject: guest.subject, guest: await text(guest.react as ReactElement), office: await text(office.react as ReactElement) }
  }

  test('all of it sent back, past what was quoted: every figure is what Stripe sent', async () => {
    const said = await told({ refund_amount: 180, refund_quoted_cash: 162, refund_quoted_gift: 0 })
    expect(said.subject).toBe('Cancelled, your $180.00 refund is on its way (MAPL-DADB0A4D)')
    expect(said.guest).not.toContain('$162.00')
    expect(said.guest).not.toContain('Administration charge')
    expect(said.office).toContain('$180.00')
    expect(said.office).not.toContain('$162.00')
  })

  test('with a gift card in it: both parts, one total, and only the real charge', async () => {
    const said = await told({ gift_card_amount: 100, refund_amount: 80, refund_quoted_cash: 80, refund_quoted_gift: 82 })
    expect(said.subject).toBe('Cancelled, $80.00 back to your card and $82.00 to your gift card (MAPL-DADB0A4D)')
    expect(said.guest).toMatch(/Total refunded\s+\$162\.00/)
    expect(said.guest).toMatch(/Administration charge \(10%\)\s+.{0,3}\$18\.00/)
    expect(said.office).toContain('$162.00')
    expect(said.office).toContain('$18.00')
  })
})

describe('one rule for what is sent back and what is said about it', () => {
  test('for any price, gift card and refund: card, gift card and charge add up to what was paid, and nobody gets back more than they put in', () => {
    for (let i = 0; i < 4000; i++) {
      const paid = 1 + (i * 7919) % 90_000
      const held = i % 3 ? 0 : (i * 104_729) % (paid + 1)
      const captured = paid - held
      const byHand = i % 2 === 0 && captured > 0
      const total = Math.round(paid * 0.9)
      const quoted = i % 5 === 0 ? { refund_quoted_cash: null, refund_quoted_gift: null } : { refund_quoted_cash: Math.min(total, captured) / 100, refund_quoted_gift: Math.max(0, total - captured) / 100 }
      const b = { total_paid: paid / 100, gift_card_amount: held ? held / 100 : null, refund_amount: (byHand ? 1 + (i * 31) % captured : total) / 100, ...quoted }
      const s = refundSplit(b, byHand)
      expect([s.cash + s.gift, s.total + s.kept], JSON.stringify(b)).toEqual([s.total, paid])
      expect(s.cash <= captured && s.gift <= held && s.kept >= 0, JSON.stringify(b)).toBe(true)
      // What is sent is what is said: the bank card's part has gone already when it was made by hand.
      const shares = refundShares({ ...b, refund_decided_by: byHand ? null : 'admin-1' } as never)
      expect(shares).toEqual({ cash: byHand ? 0 : s.cash, gift: s.gift })
    }
  })
})

/**
 * The driver is told a trip is off, as they are told when it is booked (the owner's rule: in BCC, never CC, and
 * without the money). The office's alert is unchanged; a second copy of the stand-down, without the Money section,
 * goes to the office with the driver inbox in BCC.
 */
describe('the driver\'s blind copy of the stand-down', () => {
  const env = { ...process.env }
  const row = () => ({
    id: 'c0ffee00-1111-4222-8333-444444444444', email: 'andre@example.com', first_name: 'Andre',
    last_name: 'Brown', phone: '+1 242 555 0101', currency: 'usd', booking_type: 'transfer',
    total_paid: 150, refund_amount: 120, admin_charge: 30,
    refund_quoted_cash: 120, refund_quoted_gift: 0, gift_card_amount: 0,
    cancellation_email_sent_at: null, ops_cancellation_email_sent_at: null, booking_items: [],
  })
  beforeEach(() => {
    state.emails = []
    state.failOps = false
    process.env.OPERATIONS_EMAIL = 'ops@example.com'
    process.env.DRIVER_NOTIFY_EMAIL = 'driver@example.com'
    delete process.env.DRIVER_ALLOWED_EMAILS
  })
  afterEach(() => { process.env = { ...env } })

  const office = () => state.emails.find((e) => e.subject.endsWith('· stand down'))!
  const copy = () => state.emails.find((e) => e.subject.endsWith("· driver's copy"))

  test('the office gets its alert as before, money included and nobody copied', async () => {
    state.row = row()
    const res = await sendCancellationEmails(state.row.id as string, { source: 'self-serve' })
    expect(res.ops).toBe('sent')
    expect(office().to).toEqual(['ops@example.com'])
    expect(office().bcc).toBeUndefined()
    const t = await text(office().react as ReactElement)
    for (const money of ['Administration charge retained', 'Originally paid', 'Refunded to the guest', '$120.00']) expect(t).toContain(money)
  })

  test('the driver is in BCC only, never To or CC, on a copy without the money', async () => {
    state.row = row()
    const res = await sendCancellationEmails(state.row.id as string, { source: 'self-serve' })
    expect(res.driver).toBe('sent')
    const c = copy()!
    expect(c.subject).toBe("CANCELLED: MAPL-C0FFEE00 · Andre Brown · stand down · driver's copy")
    expect(c.to).toEqual(['ops@example.com'])
    expect(c.bcc).toEqual(['driver@example.com'])
    for (const e of state.emails) {
      expect(JSON.stringify(e.to)).not.toContain('driver@example.com')
      expect(e.cc).toBeUndefined()
    }
    const t = await text(c.react as ReactElement)
    expect(t).toContain('Stand down')
    expect(t).toContain('Reference MAPL-C0FFEE00')
    for (const money of ['Money', 'Administration charge', 'Originally paid', 'Refunded to the guest', '$120.00', '$150.00', '$30.00', 'not all margin']) {
      expect(t).not.toContain(money)
    }
  })

  test('no copy when there is no single driver inbox, or the driver is already on the office list', async () => {
    delete process.env.DRIVER_NOTIFY_EMAIL
    process.env.DRIVER_ALLOWED_EMAILS = 'a@example.com,b@example.com'
    state.row = row()
    expect((await sendCancellationEmails(state.row.id as string, {})).driver).toBe('skipped')
    expect(copy()).toBeUndefined()

    state.emails = []
    process.env.DRIVER_NOTIFY_EMAIL = 'driver@example.com'
    process.env.OPERATIONS_EMAIL = 'ops@example.com, Driver@example.com'
    state.row = row()
    expect((await sendCancellationEmails(state.row.id as string, {})).driver).toBe('skipped')
    expect(copy()).toBeUndefined()
  })

  test('nothing goes to the driver when the office alert itself failed (it is retried with it)', async () => {
    state.failOps = true
    state.row = row()
    const res = await sendCancellationEmails(state.row.id as string, {})
    expect(res.ops).toBe('failed')
    expect(res.driver).toBeUndefined()
    expect(copy()).toBeUndefined()
  })
})

describe('the stand-down date', () => {
  test('a trip day prints as that day in any server time zone (it printed the day before west of UTC)', async () => {
    const { default: OperatorCancellationAlert } = await import('../../emails/OperatorCancellationAlert')
    const tz = process.env.TZ
    try {
      for (const zone of ['UTC', 'America/Toronto', 'America/Nassau', 'Asia/Tokyo']) {
        process.env.TZ = zone
        const t = await text(OperatorCancellationAlert({
          bookingRef: 'MAPL-C0FFEE00', customerName: 'Andre Brown', customerEmail: null, customerPhone: null,
          totalPaid: 194, refundAmount: 194, adminCharge: 0, currency: 'USD', isTransfer: true, showMoney: false,
          items: [{ title: 'Nassau airport (NAS) to Grand Hyatt Baha Mar, round trip', destination: 'Cable Beach', date: '2026-12-15', travelers: 2 }],
        }) as ReactElement)
        expect(t, zone).toContain('Tue, Dec 15, 2026')
      }
    } finally {
      process.env.TZ = tz
    }
  })
})
