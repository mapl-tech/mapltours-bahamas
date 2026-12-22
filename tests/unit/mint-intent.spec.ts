import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { makePayable, mintIntent } from '@/lib/mint-intent'

/**
 * One live payment for a booking, whatever Stripe answered the first time (lib/mint-intent).
 *
 * Stripe keeps its first answer to an idempotency key for a day and gives it to every repeat: an intent that has been
 * canceled since, and a failure of its own as well; and it refuses the key for any other details. Each left a guest who
 * could tap Pay all day and never pay. Writing the payment onto the booking had its own: a write that was made, or made
 * by the guest's other tap, was taken for one that was not, and the live payment was ended (Dec 21 2026).
 */
interface Pi { id: string; status: string; lastResponse?: { headers: Record<string, string> } }
type Booking = { status: string; stripe_payment_id: string | null } | null

/** Stripe's keys and intents. `broken` is how many of the next new keys are answered with a 500, which is kept too. */
function fakeStripe(broken = 0) {
  const kept = new Map<string, { asked: string; pi?: Pi; error?: Error }>()
  const intents = new Map<string, Pi>()
  const keys: string[] = []
  const says = (message: string, statusCode: number, type?: string) => Object.assign(new Error(message), { statusCode, type })
  return {
    keys, intents,
    client: {
      paymentIntents: {
        create: async (p: unknown, o: { idempotencyKey: string }) => {
          keys.push(o.idempotencyKey)
          const asked = JSON.stringify(p)
          const before = kept.get(o.idempotencyKey)
          if (before && before.asked !== asked) throw says('Keys for idempotent requests can only be used with the same parameters they were first used with.', 400, 'StripeIdempotencyError')
          if (before?.error) throw before.error
          if (before?.pi) return { ...before.pi, lastResponse: { headers: { 'idempotent-replayed': 'true' } } }
          if (broken-- > 0) { const error = says('An error occurred internally with Stripe.', 500); kept.set(o.idempotencyKey, { asked, error }); throw error }
          const pi = { id: `pi_${intents.size + 1}`, status: 'requires_payment_method' }
          intents.set(pi.id, pi)
          kept.set(o.idempotencyKey, { asked, pi: { ...pi } })
          return pi
        },
        retrieve: async (id: string) => intents.get(id)!,
        cancel: async (id: string) => { intents.get(id)!.status = 'canceled'; return intents.get(id)! },
      },
    } as never,
  }
}

/** The one booking, and what its next questions meet: 'refused' is not done, 'lost' is done and the answer never comes. */
function fakeDb(booking: Booking) {
  const db = { booking, write: null as null | 'refused' | 'lost', reads: 0, beforeWrite: null as null | (() => void) }
  const DOWN = { data: null, error: { message: 'statement timeout' } }
  const client = {
    from: () => {
      const keep: ((b: NonNullable<Booking>) => boolean)[] = []
      let patch: { stripe_payment_id: string } | null = null
      const run = async () => {
        if (!patch) return db.reads-- > 0 ? DOWN : { data: db.booking && { ...db.booking }, error: null }
        db.beforeWrite?.()
        if (db.write === 'refused') return DOWN
        const hit = db.booking && keep.every((f) => f(db.booking!))
        if (hit) Object.assign(db.booking!, patch)
        return db.write === 'lost' ? DOWN : { data: hit ? [{ id: 'b1' }] : [], error: null }
      }
      const q: Record<string, unknown> = {}
      Object.assign(q, {
        select: () => q, update: (p: never) => { patch = p; return q },
        eq: (c: string, v: unknown) => { if (c !== 'id') keep.push((b) => b[c as 'status'] === v); return q },
        is: (c: string, v: unknown) => { keep.push((b) => (b[c as 'status'] ?? null) === v); return q },
        maybeSingle: run, then: (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) => run().then(ok, no),
      })
      return q
    },
  } as never
  return Object.assign(db, { client })
}

const waiting = (stripe_payment_id: string | null = null): Booking => ({ status: 'pending', stripe_payment_id })
const row = { bookingId: 'b1', replaces: null as string | null, log: '[test]' }
const ORDER = { amount: 18_000, currency: 'usd' }
type S = ReturnType<typeof fakeStripe>
type D = ReturnType<typeof fakeDb>
const mint = async (s: S, params = ORDER, d: D = fakeDb(waiting())) => (await mintIntent(d.client, s.client, params, row))!
const ready = (s: S, d: D, params = ORDER, replaces: string | null = null) => makePayable(d.client, s.client, params, { ...row, replaces })
const statuses = (s: S) => Array.from(s.intents.values()).map((p) => p.status)

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

describe('making the payment', () => {
  test('two taps, one payment', async () => {
    const s = fakeStripe()
    const [a, b] = [await mint(s), await mint(s)]
    expect([a.id, b.id, s.intents.size]).toEqual(['pi_1', 'pi_1', 1])
  })

  test('one canceled since is replaced, and every retry lands on the same replacement', async () => {
    const s = fakeStripe()
    s.intents.get((await mint(s)).id)!.status = 'canceled'
    expect([(await mint(s)).id, (await mint(s)).id, s.intents.size]).toEqual(['pi_2', 'pi_2', 2])
  })

  test('a failure Stripe keeps answering with is stepped over, to the same payment on every tap', async () => {
    const s = fakeStripe(1)
    expect([(await mint(s)).id, (await mint(s)).id, s.intents.size]).toEqual(['pi_1', 'pi_1', 1])
    expect(s.keys).toEqual(['pi:b1:v1', 'pi:b1:v1:x', 'pi:b1:v1', 'pi:b1:v1:x'])
  })

  test('Stripe down for good is an error after three keys; a refusal of what was asked is one at once', async () => {
    const s = fakeStripe(99)
    await expect(mint(s)).rejects.toThrow('internally')
    expect(s.keys).toHaveLength(3)
    const refusing = { paymentIntents: { create: vi.fn(async () => { throw Object.assign(new Error('Amount must be at least $0.50 usd'), { statusCode: 400, type: 'StripeInvalidRequestError' }) }) } }
    await expect(mintIntent(fakeDb(waiting()).client, refusing as never, { amount: 1, currency: 'usd' }, row)).rejects.toThrow('at least')
    expect(refusing.paymentIntents.create).toHaveBeenCalledTimes(1)
  })

  // The first tap's answer was lost, and the gift card had another balance at the second: the same key with another
  // amount, which Stripe refuses until the next day. So did every tap after it, and a reload.
  test('the order\'s details changed under the same key: they get one of their own, the same on every tap, however often they change', async () => {
    const s = fakeStripe()
    await mint(s)
    const seen: string[] = []
    for (const amount of [8_000, 8_000, 12_000, 9_000, 7_000, 6_000, 12_000]) seen.push((await mint(s, { ...ORDER, amount })).id)
    expect(seen).toEqual(['pi_2', 'pi_2', 'pi_3', 'pi_4', 'pi_5', 'pi_6', 'pi_3'])
  })

  test('but not when the first is on the booking by now, in another tap\'s hands, or nobody can say', async () => {
    const s = fakeStripe()
    await mint(s)
    for (const d of [fakeDb(waiting('pi_1')), fakeDb({ status: 'paid', stripe_payment_id: null }), Object.assign(fakeDb(waiting()), { reads: 9 })]) {
      expect(await mintIntent(d.client, s.client, { ...ORDER, amount: 8_000 }, row)).toBeNull()
    }
    expect(s.intents.size).toBe(1)
  })

  test('that key being used this very moment is not other details', async () => {
    const busy = { paymentIntents: { create: async () => { throw Object.assign(new Error('There is currently another in-progress request using this Stripe Idempotency Key'), { statusCode: 409, type: 'StripeIdempotencyError' }) } } }
    await expect(mintIntent(fakeDb(waiting()).client, busy as never, ORDER, row)).rejects.toThrow('in-progress')
  })
})

describe('writing it onto the booking', () => {
  test('a booking that carries none, and one whose dead payment it replaces', async () => {
    const [s, d] = [fakeStripe(), fakeDb(waiting())]
    expect(await ready(s, d)).toMatchObject({ state: 'ready', intent: { id: 'pi_1' } })
    expect(d.booking).toEqual(waiting('pi_1'))
    s.intents.get('pi_1')!.status = 'canceled'
    expect(await ready(s, d, ORDER, 'pi_1')).toMatchObject({ state: 'ready', intent: { id: 'pi_2' } })
    expect(d.booking).toEqual(waiting('pi_2'))
  })

  test('two taps at once are given the same payment, and neither ends it', async () => {
    const [s, d] = [fakeStripe(), fakeDb(waiting())]
    const both = await Promise.all([ready(s, d), ready(s, d)])
    expect(both).toMatchObject([{ state: 'ready', intent: { id: 'pi_1' } }, { state: 'ready', intent: { id: 'pi_1' } }])
    expect(statuses(s)).toEqual(['requires_payment_method'])
  })

  test('written, and the answer lost: it is there, so it is ready', async () => {
    const [s, d] = [fakeStripe(), Object.assign(fakeDb(waiting()), { write: 'lost' as const })]
    expect((await ready(s, d)).state).toBe('ready')
    expect(statuses(s)).toEqual(['requires_payment_method'])
  })

  test('not written: ended at Stripe, nothing is asked of the guest, and the next tap goes through', async () => {
    const [s, d] = [fakeStripe(), Object.assign(fakeDb(waiting()), { write: 'refused' as null | 'refused' })]
    expect(await ready(s, d)).toEqual({ state: 'again' })
    expect(statuses(s)).toEqual(['canceled'])
    d.write = null
    expect(await ready(s, d)).toMatchObject({ state: 'ready', intent: { id: 'pi_2' } })
  })

  test('nobody can say whether it was written: no money is asked for on a guess', async () => {
    const [s, d] = [fakeStripe(), Object.assign(fakeDb(waiting()), { write: 'refused' as const, reads: 9 })]
    expect(await ready(s, d)).toEqual({ state: 'again' })
    expect(statuses(s)).toEqual(['canceled'])
  })

  test('another tap gave the booking another payment meanwhile: that one stays, and ours is ended', async () => {
    const [s, d] = [fakeStripe(), fakeDb(waiting())]
    d.beforeWrite = () => { d.booking!.stripe_payment_id = 'pi_theirs' }
    expect(await ready(s, d)).toEqual({ state: 'again' })
    expect([d.booking, statuses(s)]).toEqual([waiting('pi_theirs'), ['canceled']])
  })

  test.each([['paid', 'paid'], ['canceled', 'ended'], ['refunded', 'ended'], ['failed', 'again']] as const)('the booking was %s meanwhile: %s, and nothing payable is left behind', async (status, state) => {
    const [s, d] = [fakeStripe(), fakeDb(waiting())]
    d.beforeWrite = () => { d.booking!.status = status }
    expect(await ready(s, d)).toEqual({ state })
    expect(statuses(s)).toEqual(['canceled'])
  })

  test('paid with this very payment, by the guest\'s other tap: it is theirs, and is left alone', async () => {
    const [s, d] = [fakeStripe(), fakeDb(waiting())]
    d.beforeWrite = () => { Object.assign(d.booking!, { status: 'paid', stripe_payment_id: 'pi_1' }) }
    expect(await ready(s, d)).toEqual({ state: 'paid' })
    expect(statuses(s)).toEqual(['requires_payment_method'])
  })
})
