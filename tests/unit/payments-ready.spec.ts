import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'

/**
 * A deployment that cannot confirm a payment or send its confirmation takes no money.
 *
 * A sister site was once live with no webhook signing secret and no Resend key: a guest could pay,
 * read "confirmed", and the trip never reached the driver, the driver portal or the guest's profile, and
 * nobody was emailed. lib/payments-ready holds production until both are set, and every route that
 * saves a booking or mints a PaymentIntent refuses first. These drive the three real routes over a
 * recording fake of the database and of Stripe, and check that the refusal comes before anything is
 * written or asked of Stripe. Nothing here reaches Stripe, Supabase or Resend.
 *
 * Also here, because the gift checkout is driven anyway: the gift card intent's metadata
 * (lib/gift-cards GIFT_PAYMENT_KIND, lib/payment-labels), which keeps this site's sales out of a
 * sister site's webhook should they ever share one Stripe account.
 */

const GIFT_ID = '5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1d'

const rec = vi.hoisted(() => ({
  /** Every table any route opened. */
  froms: [] as string[],
  inserts: [] as Array<{ table: string; row: Record<string, unknown> }>,
  /** Every Stripe call, with what it was given. */
  stripe: [] as Array<{ op: string; params?: Record<string, unknown>; opts?: Record<string, unknown> }>,
}))

vi.mock('stripe', () => {
  class StripeError extends Error {
    code?: string
  }
  class Stripe {
    static errors = { StripeError }
    paymentIntents = {
      create: async (params: Record<string, unknown>, opts?: Record<string, unknown>) => {
        rec.stripe.push({ op: 'paymentIntents.create', params, opts })
        return { id: 'pi_spec', client_secret: 'pi_spec_secret_x', status: 'requires_payment_method', amount: params.amount, metadata: params.metadata }
      },
      retrieve: async (id: string) => { rec.stripe.push({ op: 'paymentIntents.retrieve', params: { id } }); throw new StripeError('not in this spec') },
      update: async (id: string) => { rec.stripe.push({ op: 'paymentIntents.update', params: { id } }); throw new StripeError('not in this spec') },
      cancel: async (id: string) => { rec.stripe.push({ op: 'paymentIntents.cancel', params: { id } }); throw new StripeError('not in this spec') },
    }
  }
  return { default: Stripe }
})

vi.mock('@/lib/rate-limit', () => ({ rateLimit: () => false, getIp: () => '203.0.113.21' }))

// A recording stand-in for PostgREST: the gift checkout's own queries answer as a new card would
// (no code clash, the row inserted, the intent attached); nothing else is ever expected to run.
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: (table: string) => {
      rec.froms.push(table)
      let op: 'select' | 'insert' | 'update' | 'delete' = 'select'
      const chain: Record<string, unknown> = {}
      const self = () => chain
      Object.assign(chain, {
        select: self, eq: self, neq: self, in: self, is: self, or: self, not: self, order: self, limit: self,
        insert: (row: Record<string, unknown>) => { op = 'insert'; rec.inserts.push({ table, row }); return chain },
        update: () => { op = 'update'; return chain },
        delete: () => { op = 'delete'; return chain },
        maybeSingle: async () => ({ data: null, error: null }),
        single: async () => (op === 'insert' ? { data: { id: GIFT_ID }, error: null } : { data: null, error: { message: 'no row' } }),
        then: (ok: (v: unknown) => unknown, err?: (e: unknown) => unknown) =>
          Promise.resolve({ data: op === 'update' ? [{ id: GIFT_ID }] : [], error: null }).then(ok, err),
      })
      return chain
    },
    rpc: async () => ({ data: null, error: null }),
  }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    auth: { getUser: async () => ({ data: { user: null } }) },
    from: () => { throw new Error('the signed-in client is not expected in this spec') },
  }),
}))

import {
  GIFTS_NOT_READY_MESSAGE, PAYMENTS_NOT_READY, PAYMENTS_NOT_READY_MESSAGE,
  missingForPayments, paymentsNotReadyBody, paymentsReady,
} from '@/lib/payments-ready'
import { agentPaymentsEnabled } from '@/lib/agent/payments-flag'
import { CONTACT_EMAIL } from '@/lib/region'
import { POST as tourCheckout } from '@/app/api/checkout/route'
import { POST as rideCheckout } from '@/app/api/transfers/checkout/route'
import { POST as giftCheckout } from '@/app/api/gifts/checkout/route'

const json = (url: string, body: unknown) =>
  new NextRequest(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

// Plausible orders: the refusal must not depend on what is ordered.
const tourOrder = {
  amount: 180,
  items: [{ id: 201, title: 'Nassau Sightseeing Tour', destination: 'Nassau', travelers: 2, date: '2027-06-15', price: 0 }],
  customer: { email: 'guest@example.com', firstName: 'Guest', lastName: 'Example', phone: '+1 555 0100', pickup: 'British Colonial Nassau' },
  waiverAccepted: true,
}
const rideOrder = {
  amount: 61,
  items: [{ destinationId: 'atlantis-the-coral', tripType: 'one_way', passengers: 2, fromAirport: true, arrivalAt: '2027-06-15T14:30', arrivalFlight: 'AA1234' }],
  customer: { email: 'guest@example.com', firstName: 'Guest', lastName: 'Example', phone: '+1 555 0100' },
}
const giftOrder = { amount: 100, recipientName: 'Ana', recipientEmail: 'friend@example.com', senderName: 'Leo', purchaserEmail: 'buyer@example.com', message: 'Enjoy' }

const ROUTES = [
  ['the tour checkout', () => tourCheckout(json('http://localhost/api/checkout', tourOrder)), PAYMENTS_NOT_READY_MESSAGE],
  ['the ride checkout', () => rideCheckout(json('http://localhost/api/transfers/checkout', rideOrder)), PAYMENTS_NOT_READY_MESSAGE],
  ['the gift card checkout', () => giftCheckout(json('http://localhost/api/gifts/checkout', giftOrder)), GIFTS_NOT_READY_MESSAGE],
] as const

/** A production deployment with these two set (an empty string is not set). */
function production(webhookSecret: string, resendKey: string) {
  vi.stubEnv('NODE_ENV', 'production')
  vi.stubEnv('STRIPE_WEBHOOK_SECRET', webhookSecret)
  vi.stubEnv('RESEND_API_KEY', resendKey)
}

beforeEach(() => {
  rec.froms.length = 0
  rec.inserts.length = 0
  rec.stripe.length = 0
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('lib/payments-ready', () => {
  test('production needs the webhook signing secret and a Resend key', () => {
    expect(paymentsReady({ NODE_ENV: 'production', STRIPE_WEBHOOK_SECRET: 'whsec_x', RESEND_API_KEY: 're_x' })).toBe(true)
    expect(paymentsReady({ NODE_ENV: 'production', RESEND_API_KEY: 're_x' })).toBe(false)
    expect(paymentsReady({ NODE_ENV: 'production', STRIPE_WEBHOOK_SECRET: 'whsec_x' })).toBe(false)
    expect(paymentsReady({ NODE_ENV: 'production' })).toBe(false)
  })

  test('a value of only spaces is not set', () => {
    expect(paymentsReady({ NODE_ENV: 'production', STRIPE_WEBHOOK_SECRET: '  ', RESEND_API_KEY: 're_x' })).toBe(false)
  })

  test('names what is missing, never a value', () => {
    expect(missingForPayments({ NODE_ENV: 'production' })).toEqual(['STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY'])
    expect(missingForPayments({ NODE_ENV: 'production', STRIPE_WEBHOOK_SECRET: 'whsec_x' })).toEqual(['RESEND_API_KEY'])
    expect(missingForPayments({ NODE_ENV: 'production', STRIPE_WEBHOOK_SECRET: 'whsec_x', RESEND_API_KEY: 're_x' })).toEqual([])
  })

  test('the dev server and the tests are not held', () => {
    expect(paymentsReady({ NODE_ENV: 'development' })).toBe(true)
    expect(paymentsReady({ NODE_ENV: 'test' })).toBe(true)
    expect(missingForPayments({ NODE_ENV: 'development' })).toEqual([])
  })

  test('reads the running environment by default', () => {
    production('', '')
    expect(paymentsReady()).toBe(false)
    expect(missingForPayments()).toEqual(['STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY'])
    production('whsec_x', 're_x')
    expect(paymentsReady()).toBe(true)
  })

  test('the guest is told what to do, in plain words, at this site\'s own address', () => {
    for (const message of [PAYMENTS_NOT_READY_MESSAGE, GIFTS_NOT_READY_MESSAGE]) {
      expect(message).toContain(CONTACT_EMAIL)
      expect(CONTACT_EMAIL).toBe('contact@mapltoursbahamas.com')
      expect(message).not.toMatch(/[–—]/)
      expect(message).not.toMatch(/jamaica|dominican|mapltours\.com|mapltoursdr/i)
    }
    expect(paymentsNotReadyBody()).toEqual({ error: PAYMENTS_NOT_READY_MESSAGE, code: PAYMENTS_NOT_READY })
    expect(PAYMENTS_NOT_READY).toBe('payments_not_ready')
  })
})

describe('every route that takes money refuses first while production is not ready', () => {
  test.each(ROUTES)('%s answers 503 with the code and the sentence, and writes nothing, asks Stripe nothing', async (_name, call, message) => {
    production('', '')
    const res = await call()
    expect(res.status).toBe(503)
    const body = await res.json()
    expect(body).toMatchObject({ error: message, code: PAYMENTS_NOT_READY })
    expect(body.bookingId).toBeUndefined()
    expect(body.clientSecret).toBeUndefined()
    expect(rec.froms).toEqual([])
    expect(rec.inserts).toEqual([])
    expect(rec.stripe).toEqual([])
    // The log names what is missing (names only), for whoever reads the function logs.
    const logged = vi.mocked(console.error).mock.calls.map((args) => args.join(' '))
    expect(logged.some((line) => line.includes('STRIPE_WEBHOOK_SECRET, RESEND_API_KEY'))).toBe(true)
  })

  test.each(ROUTES)('%s refuses with only one of the two set', async (_name, call) => {
    production('whsec_x', '')
    expect((await call()).status).toBe(503)
    production('', 're_x')
    expect((await call()).status).toBe(503)
    expect(rec.stripe).toEqual([])
  })

  test('with both set, a production deployment sells again: the gift card checkout mints its intent', async () => {
    production('whsec_x', 're_x')
    const res = await giftCheckout(json('http://localhost/api/gifts/checkout', giftOrder))
    expect(res.status).toBe(200)
    expect((await res.json()).clientSecret).toBe('pi_spec_secret_x')
    expect(rec.stripe.map((c) => c.op)).toEqual(['paymentIntents.create'])
  })
})

describe('the AI assistants\' payment tool follows the same rule', () => {
  test('is not even listed while production is not ready, and is once it is', () => {
    vi.stubEnv('AGENT_PAYMENTS_ENABLED', '1')
    vi.stubEnv('STRIPE_SECRET_KEY', 'sk_test_spec_not_a_key')
    production('', '')
    expect(agentPaymentsEnabled()).toBe(false)
    production('whsec_x', 're_x')
    expect(agentPaymentsEnabled()).toBe(true)
    vi.stubEnv('AGENT_PAYMENTS_ENABLED', '')
    expect(agentPaymentsEnabled()).toBe(false)
  })
})

// A sister site's webhook takes any intent of its own kind for one of its own cards, and answered 500 to
// each sale of a card it never sold (Dec 12 2026), so this site's kind is nobody else's.
describe('the gift card intent', () => {
  test('has this site\'s own kind, names the site and the card (never its code), and carries no address', async () => {
    const res = await giftCheckout(json('http://localhost/api/gifts/checkout', giftOrder))
    expect(res.status).toBe(200)
    const create = rec.stripe.find((c) => c.op === 'paymentIntents.create')!
    expect(create.params).toMatchObject({ amount: 10000, currency: 'usd' })
    expect(create.params!.metadata).toEqual({ kind: 'bs_gift_card', site: 'mapltoursbahamas.com', gift_card_id: GIFT_ID })
    expect(create.params!.description).toBe(`MAPL Tours Bahamas GIFT-${GIFT_ID.slice(0, 8).toUpperCase()}`)
    // No Stripe receipt (it would come in the account's name), and no address in metadata that
    // Stripe sends to every webhook in the account.
    expect(create.params).not.toHaveProperty('receipt_email')
    expect(JSON.stringify(create.params)).not.toContain('@')
    // The card's code is a bearer instrument: it never reaches Stripe.
    const code = String(rec.inserts.find((i) => i.table === 'gift_cards')!.row.code)
    expect(JSON.stringify(create.params)).not.toContain(code)
    expect(create.opts).toEqual({ idempotencyKey: `gift:${GIFT_ID}` })
  })
})
