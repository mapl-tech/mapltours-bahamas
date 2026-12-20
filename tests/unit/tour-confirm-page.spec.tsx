import { describe, test, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'

const db = vi.hoisted(() => ({ owner: true, booking: {} as Record<string, unknown> }))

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
      chain.maybeSingle = async () => result
      chain.then = (resolve: (v: unknown) => unknown) => resolve(result)
      return chain
    },
  }),
}))
vi.mock('../../app/checkout/confirm/ConfirmClient', () => ({ default: () => <span>REPORTS-THE-SALE</span> }))
vi.mock('@/components/ClaimAccountCard', () => ({ default: () => null }))
vi.mock('@/lib/confirm-proof-server', () => ({ canSeeConfirmation: async () => db.owner }))

import ConfirmPage from '../../app/checkout/confirm/page'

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
