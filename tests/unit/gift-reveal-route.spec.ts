import { describe, test, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

/**
 * The gift code reveal (/api/gifts/reveal) hands back a spendable code and the
 * recipient's email. Until Oct 31 2026 a PaymentIntent id was enough, and those
 * ids travel in addresses, history and analytics. Now only the browser holding
 * the intent's client secret in its proof cookie (lib/confirm-proof) sees it.
 */

const SECRET = 'pi_gift123_secret_abcDEF456'
// A card id as the database makes them: a UUID. Since Dec 12 2026 nothing else is looked up (lib/uuid).
const CARD_ID = '6f1c2b3a-4d5e-4f60-8a7b-9c0d1e2f3a4b'
const state = vi.hoisted(() => ({ created: 0, status: 'succeeded' as string, kind: 'bs_gift_card', cardId: '', fail: null as null | { type: string }, unread: 0 }))

vi.mock('stripe', () => ({
  default: class {
    paymentIntents = {
      retrieve: async (id: string) => {
        if (state.fail) throw Object.assign(new Error('stripe'), state.fail)
        return {
          id, status: state.status, created: state.created, client_secret: SECRET,
          metadata: { kind: state.kind, gift_card_id: state.cardId },
        }
      },
    }
  },
}))
vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => false, getIp: () => '203.0.113.7' }))
vi.mock('@/lib/gift-activation', () => ({ activateGiftCard: async () => undefined }))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: () => {
      const chain: Record<string, unknown> = {}
      chain.select = () => chain
      chain.eq = () => chain
      chain.maybeSingle = async () => state.unread-- > 0 ? { data: null, error: { message: 'statement timeout' } } : ({
        error: null,
        data: { code: 'MAPL-ACDE-FHJK', initial_amount: 100, balance: 100, currency: 'usd', status: 'active', recipient_email: 'friend@example.com', expires_at: null, delivered_at: null },
      })
      return chain
    },
  }),
}))

import { POST } from '@/app/api/gifts/reveal/route'
import { PROOF_COOKIE, addProof } from '@/lib/confirm-proof'

const reveal = (cookie?: string) =>
  POST(new NextRequest('https://mapltoursbahamas.com/api/gifts/reveal', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie: `${PROOF_COOKIE}=${encodeURIComponent(cookie)}` } : {}) },
    body: JSON.stringify({ paymentIntentId: 'pi_gift123' }),
  }))

beforeEach(() => {
  state.created = Math.floor(Date.now() / 1000) - 60
  state.status = 'succeeded'
  state.kind = 'bs_gift_card'
  state.cardId = CARD_ID
  state.fail = null
  state.unread = 0
})

test('paid for, and our own copy cannot be read: asked once more, and then never "we could not find that gift card"', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  state.unread = 1
  expect((await reveal(addProof('', SECRET))).status).toBe(200)
  state.unread = 2
  const res = await reveal(addProof('', SECRET))
  expect(res.status).toBe(503)
  const { error } = await res.json()
  expect(error).toMatch(/^Your payment went through, and the gift card is on its way by email\./)
  expect(error).not.toMatch(/find that gift card/)
})

describe('the gift code reveal', () => {
  test('the browser that paid sees its code', async () => {
    const res = await reveal(addProof('', SECRET))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ ready: true, code: 'MAPL-ACDE-FHJK' })
  })

  // This site's gift intents carry a kind of their own (lib/gift-cards GIFT_PAYMENT_KIND), so in a shared
  // Stripe account no site shows, or activates, a card another one sold.
  test.each(['tour', 'transfer', 'gift_card', 'do_gift_card'])('any other payment (%s), even with proof, is not a gift card', async (kind) => {
    state.kind = kind
    const res = await reveal(addProof('', SECRET))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('That payment is not a gift card.')
  })

  test('a card id that is not a UUID is no card of ours: nothing is looked up or shown', async () => {
    state.cardId = 'g1'
    const res = await reveal(addProof('', SECRET))
    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.code).toBeUndefined()
    expect(body.error).toBe('That payment is not linked to a gift card.')
  })

  test('a payment id alone reveals nothing: no code, no recipient', async () => {
    const res = await reveal()
    expect(res.status).toBe(403)
    const body = await res.json()
    expect(body.code).toBeUndefined()
    expect(JSON.stringify(body)).not.toContain('friend@example.com')
    expect(body.error).toMatch(/browser that paid/)
  })

  test('another payment’s secret reveals nothing', async () => {
    const res = await reveal(addProof('', 'pi_other999_secret_zzz111'))
    expect(res.status).toBe(403)
  })

  test('even the paying browser is refused after the 30-minute window', async () => {
    state.created = Math.floor(Date.now() / 1000) - 31 * 60
    const res = await reveal(addProof('', SECRET))
    expect(res.status).toBe(410)
  })

  // A leaked id used to get 404 for "no such payment" and 400 for "not a gift
  // card" before the proof was asked for, which confirmed what it was.
  test('without proof, a gift, a tour payment and an id Stripe never issued all get the same answer', async () => {
    const answer = async () => { const r = await reveal(); return { status: r.status, body: await r.json() } }
    const gift = await answer()
    state.kind = 'tour'
    const tour = await answer()
    state.kind = 'bs_gift_card'
    state.fail = { type: 'StripeInvalidRequestError' }
    const missing = await answer()
    expect(gift.status).toBe(403)
    expect(tour).toEqual(gift)
    expect(missing).toEqual(gift)
  })

  test('Stripe out of reach is a try-again, not a refusal', async () => {
    state.fail = { type: 'StripeConnectionError' }
    expect((await reveal(addProof('', SECRET))).status).toBe(503)
  })

  test('without proof, not even the payment status is reported', async () => {
    state.status = 'processing'
    const body = await (await reveal()).json()
    expect(body.status).toBeUndefined()
    expect(body.ready).toBeUndefined()
  })
})
