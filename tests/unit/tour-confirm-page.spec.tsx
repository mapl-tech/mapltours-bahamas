import { beforeEach, describe, test, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const db = vi.hoisted(() => ({ owner: true, booking: {} as Record<string, unknown>, unread: {} as Record<string, number> }))

// A gift-covered tour (`booking_id`, no PaymentIntent) renders from the
// booking row alone, so a fake client that answers both queries is enough.
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      const result =
        table === 'bookings'
          ? {
              data: {
                id: '5e5e5e5e-0000-0000-0000-000000000000', email: 'ada@example.com', user_id: null, first_name: 'Ada',
                subtotal: 200, booking_fee: 40, transport_cost: null, reward_discount: null, coupon_code: null,
                coupon_discount: null, total_paid: 240, currency: 'usd', paid_at: '2026-09-01T12:00:00Z', status: 'paid',
                booking_type: 'tour', gift_card_amount: 240, ...db.booking,
              } as Record<string, unknown> | null,
            }
          : { data: [{ title: 'Private Driver for Half a Day', destination: 'New Providence', date: '2026-12-02', travelers: 3, price_per_person: 80, line_total: 240 }] }
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = () => chain
      // The booking is found only in a status the page asks for.
      chain.in = (col: string, wanted: unknown[]) => {
        const row = result.data as Record<string, unknown> | null
        if (table === 'bookings' && col === 'status' && !wanted.includes(row?.status)) result.data = null as never
        return chain
      }
      // Asked and not answered, as many times as a test says.
      const answer = () => ((db.unread[table] ?? 0) > 0 ? (db.unread[table]--, { data: null, error: { message: 'statement timeout' } }) : { error: null, ...result })
      chain.maybeSingle = async () => answer()
      chain.then = (resolve: (v: unknown) => unknown) => resolve(answer())
      return chain
    },
  }),
}))
// Stripe is asked only for a booking whose own row is not paid yet.
const pay = vi.hoisted(() => ({ status: 'succeeded' as string | null, asked: [] as string[], type: undefined as string | undefined }))
vi.mock('stripe', () => ({
  default: class {
    paymentIntents = {
      retrieve: async (id: string) => {
        pay.asked.push(id)
        if (!pay.status) throw Object.assign(new Error('no answer'), { type: pay.type })
        return { id, status: pay.status, amount: 24000, currency: 'usd', client_secret: `${id}_secret`, metadata: {} }
      },
    }
  },
}))
vi.mock('../../app/checkout/confirm/ConfirmClient', () => ({ default: () => <span>REPORTS-THE-SALE</span> }))
vi.mock('@/components/ClaimAccountCard', () => ({ default: () => null }))
vi.mock('@/lib/confirm-proof-server', () => ({ canSeeConfirmation: async () => db.owner }))

import ConfirmPage from '../../app/checkout/confirm/page'
import { CONTACT_EMAIL } from '../../lib/region'

const render = async (owner: boolean, booking: Record<string, unknown> = {}) => {
  db.owner = owner
  db.booking = booking
  const html = renderToStaticMarkup(await ConfirmPage({ searchParams: { booking_id: '5e5e5e5e-0000-0000-0000-000000000000' } }))
  return { html, text: html.replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ') }
}

/**
 * Oct 31 2026: the tour confirmation, like the ride's, showed the guest's name,
 * tours, dates and party to anyone holding the link. Only the browser that
 * booked it, or the signed-in owner, now sees the trip.
 */
describe('the tour confirmation page', () => {
  test('a browser that did not book it learns nothing about the guest or the trip', async () => {
    const { text, html } = await render(false)
    for (const secret of ['Ada', 'Private Driver', 'New Providence', 'Dec', '240', 'REPORTS-THE-SALE']) expect(text, secret).not.toContain(secret)
    expect(text).toContain('Your trip is booked.')
    expect(text).toContain('MAPL-5E5E5E5E')
    expect(html).toContain('href="/login?redirect=%2Fprofile"')
    expect(text).toContain('Your account keeps every booking in one place.')
    expect(text).not.toContain('Browse more experiences')
  })

  test('the browser that booked it sees the trip and reports the sale', async () => {
    const { text } = await render(true)
    expect(text).toContain('Private Driver for Half a Day')
    expect(text).toContain('REPORTS-THE-SALE')
    expect(text).toContain('Browse more experiences')
    expect(text).not.toContain('Sign in to see my trip')
  })

  test('says when it was paid in Nassau time, summer and winter, as the email does', async () => {
    // Paid at 12:00 UTC: 8:00 AM there in September and 7:00 AM in January. It once read "12:00 PM", the server's
    // clock, with no word on whose.
    const { text } = await render(true)
    expect(text).toMatch(/Sep 1, 2026, 8:00\s?AM Nassau time/)
    expect(text).not.toMatch(/12:00\s?PM/)
    expect((await render(true, { paid_at: '2027-01-05T12:00:00Z' })).text).toMatch(/Jan 5, 2027, 7:00\s?AM Nassau time/)
  })

  test('says how the total was paid when a gift card paid some of it, as the email does (Dec 17 2026)', async () => {
    // All of it, and no card charged.
    expect((await render(true)).text).toMatch(/Paid with gift card\s+\$240\.00/)
    expect((await render(true)).text).not.toContain('Paid by card')
    // Some of it: the card's own part is what the guest will find on their statement.
    const part = (await render(true, { gift_card_amount: 100, stripe_payment_id: 'pi_1' })).text
    expect(part).toMatch(/Paid with gift card\s+\$100\.00/)
    expect(part).toMatch(/Paid by card\s+\$140\.00/)
    // None of it: no split to explain.
    const none = (await render(true, { gift_card_amount: null, stripe_payment_id: 'pi_1' })).text
    expect(none).not.toContain('Paid with gift card')
    expect(none).not.toContain('Paid by card')
  })

  test('a refunded trip is cancelled, to whoever opens the link: never "yours", and no sale is reported', async () => {
    for (const owner of [true, false]) {
      const { text } = await render(owner, { status: 'refunded' })
      expect(text).toContain('This trip is cancelled.')
      expect(text).toContain('MAPL-5E5E5E5E')
      for (const no of ['is yours', 'is booked', 'Booking confirmed', 'REPORTS-THE-SALE', 'Private Driver', 'Ada']) expect(text, no).not.toContain(no)
    }
    // Any other state is still not a booking this link can show.
    expect((await render(true, { status: 'pending' })).text).toContain('find that booking')
  })
})

const words = async (owner: boolean, booking: Record<string, unknown> = {}) => (await render(owner, booking)).text

/**
 * A guest whose phone lost Stripe's answer taps Pay again, is told the trip is already paid, and lands here before
 * Stripe's message to us has. The row still said "pending", so they read that their booking could not be found, and to
 * start a new trip (found by an independent review, Dec 21 2026).
 */
describe('a booking that is paid at Stripe and not yet here', () => {
  const PENDING = { status: 'pending', stripe_payment_id: 'pi_1', gift_card_amount: null, paid_at: null }
  beforeEach(() => { Object.assign(pay, { status: 'succeeded', asked: [] }) })

  test('is their confirmation, the trip and all', async () => {
    const text = await words(true, PENDING)
    expect(text).toContain('Private Driver for Half a Day')
    expect(text).not.toContain('find that booking')
    expect(pay.asked).toEqual(['pi_1'])
  })

  test('a declined one that went through at the second try is too, and one still going through says so', async () => {
    expect(await words(true, { ...PENDING, status: 'failed' })).toContain('Private Driver for Half a Day')
    pay.status = 'processing'
    const text = await words(true, PENDING)
    expect(text).not.toContain('find that booking')
    expect(text).toMatch(/process|confirm/i)
  })

  test('nobody else learns anything from the link', async () => {
    const text = await words(false, PENDING)
    for (const secret of ['Ada', 'Private Driver']) expect(text, secret).not.toContain(secret)
  })

  test('not paid is still no booking here, whatever its row holds', async () => {
    for (const status of ['requires_payment_method', 'canceled']) {
      pay.status = status
      expect(await words(true, PENDING)).toContain('find that booking')
    }
    expect(await words(true, { ...PENDING, stripe_payment_id: null })).toContain('find that booking')
  })

  test('Stripe out of reach: the guest who holds it hears it is being confirmed, and nobody is told there is no such booking', async () => {
    pay.status = null
    expect(await words(true, PENDING)).toContain('is still confirming')
    const stranger = await words(false, PENDING)
    expect(stranger).toContain('please do not pay again')
    for (const no of ['Ada', 'MAPL-', 'find that booking']) expect(stranger, no).not.toContain(no)
  })

  test('a paid row is never looked up at Stripe', async () => {
    await words(true)
    expect(pay.asked).toEqual([])
  })
})

/**
 * Nobody could be asked: our database, or Stripe, did not answer. That read as "we can't find that booking", with an
 * invitation to start a new trip, to a guest who had just paid; or as a confirmation of a trip with no trip on it
 * (Dec 21 2026).
 */
describe('a booking that cannot be looked at', () => {
  const link = async (searchParams: Record<string, string>) => {
    db.owner = true
    db.booking = {}
    return renderToStaticMarkup(await ConfirmPage({ searchParams }))
  }
  const read = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/\s+/g, ' ')
  const BY_BOOKING = { booking_id: '5e5e5e5e-0000-0000-0000-000000000000' }
  const BY_PAYMENT = { payment_intent: 'pi_1', redirect_status: 'succeeded' }
  beforeEach(() => { Object.assign(pay, { status: 'succeeded', asked: [], type: undefined }); db.unread = {} })

  test.each([['bookings', BY_BOOKING], ['booking_items', BY_BOOKING], ['bookings', BY_PAYMENT], ['booking_items', BY_PAYMENT]])('one blip of %s is asked again, and the guest never knows (%o)', async (table, params) => {
    db.unread = { [table]: 1 }
    expect(read(await link(params))).toContain('Private Driver for Half a Day')
  })

  test.each([['the booking', 'bookings'], ['what is on it', 'booking_items']])('%s, asked by its payment: Stripe has the money, so it is said to be paid for, and nobody is sent to pay again', async (_l, table) => {
    db.unread = { [table]: 9 }
    const html = await link(BY_PAYMENT)
    const text = read(html)
    expect(text).toContain('Your trip is paid for.')
    expect(text).toContain('Your confirmation email has them.')
    expect(text).not.toMatch(/find that booking|start a new|Browse more|0 (experiences|transfers)/i)
    // One thing to do: look again, at this same page.
    expect(html).toContain('payment_intent=pi_1&amp;redirect_status=succeeded" class="btn-primary"')
    expect(html.match(/btn-(primary|outline)/g)).toHaveLength(1)
  })

  test('the booking, asked by its own number: never "start a new trip", never a second payment', async () => {
    db.unread = { bookings: 9 }
    const text = read(await link(BY_BOOKING))
    expect(text).toContain('We could not open your booking.')
    expect(text).toContain('please do not pay again')
    expect(text).not.toMatch(/find that booking|start a new/)
  })

  test('Stripe out of reach says the same; a payment Stripe has never heard of is still no booking', async () => {
    pay.status = null
    expect(read(await link(BY_PAYMENT))).toContain('please do not pay again')
    pay.type = 'StripeInvalidRequestError'
    expect(read(await link(BY_PAYMENT))).toContain('find that booking')
  })
})

/**
 * Sent here instead of paying, because the trip was theirs already: a phone that lost the first answer, or a tab copied
 * from the one that paid. The order may have changed since, and they took the change for booked (a review, Dec 21 2026).
 */
describe('a guest who had already paid', () => {
  const NOTE = 'You had already paid for this trip, so you were not charged again. Anything you changed after that is not booked.'
  const open = async (already: string | undefined, owner: boolean, row: Record<string, unknown> = {}) => {
    db.owner = owner
    db.booking = row
    const html = renderToStaticMarkup(await ConfirmPage({ searchParams: { booking_id: '5e5e5e5e-0000-0000-0000-000000000000', ...(already ? { already } : {}) } }))
    return { html, text: html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ') }
  }

  test('is told so above the booking, whoever holds the link, with an address to write to', async () => {
    for (const owner of [true, false]) {
      const { html, text } = await open('1', owner)
      expect(text).toContain(NOTE)
      expect(html).toContain(`href="mailto:${CONTACT_EMAIL}"`)
      expect(html.indexOf('pc-already')).toBeLessThan(html.indexOf('<h1'))
    }
  })

  test('and nobody else is: a payment made just now, or a booking that is off', async () => {
    expect((await open(undefined, true)).text).not.toContain('already paid')
    expect((await open('2', true)).text).not.toContain('already paid')
    expect((await open('1', true, { status: 'refunded' })).text).not.toContain('already paid')
  })
})
