import { orderKey, supersedeBookingIdFor, type CheckoutIntentResult } from '@/lib/checkout-form'
import type { Unheard, UnheardStore } from '@/lib/unsettled-payment'

/**
 * What a one-page checkout remembers between its POSTs to the checkout
 * route, and what each new POST therefore has to carry.
 *
 * Framework-free so the sequencing is unit-tested
 * (tests/unit/one-page-supersede.spec.ts); the pages keep one session per
 * mount and pass their own `post`, which does the fetch and maps the answer.
 *
 * The rules, each one a money bug when missing:
 *  · The same order is sent once. Its intent is reused, and a request already
 *    on the wire for it is shared, so the quiet save and a Pay tap a moment
 *    later never race each other on the server.
 *  · One POST at a time. A Pay tap for an edited order waits for the quiet
 *    save still in flight, so it can name that save's booking to supersede
 *    instead of leaving it pending with a live intent (and, for a reward
 *    holder, holding the reward the Pay then needs).
 *  · A POST for a different order names the page's newest booking as
 *    `supersedeBookingId` (supersedeBookingIdFor) and drops the cached intent
 *    first: the server may cancel that booking and its intent, and a guest
 *    who then went back to the earlier order must not be handed a canceled
 *    intent on every Pay tap.
 *  · Another tab can cancel the intent cached here (it superseded the same
 *    booking, or, on transfers, swept this tab's declined twin). The Pay tap
 *    checks the intent with Stripe first (payableIntent) and, when it can no
 *    longer be confirmed, sends the order once more with `fresh`, which
 *    drops this order's cached intent instead of handing it back.
 *  · An intent is reused for ten minutes, then the server is asked again
 *    (REUSE_MS), so a page left open cannot pay past the server's rules.
 *  · An answer can be lost, and the page then knows no booking to name. The
 *    order may be paid for (a gift card settles one outright), or be holding
 *    the gift card and the reward the next one needs. So every request has a
 *    name of its own (`attempt`), made before it goes, and those that had no
 *    good answer are named on the next one (`unheard`): the server shows the
 *    confirmation of one that is paid, and ends the others first. They are
 *    kept for the tab's next page load too, and let go once an answer is a
 *    payment to confirm or a page to go to.
 */

/**
 * How long an order's intent is handed back without asking the server. The
 * server is where the rules are: 12 hours' notice, today's price, a tour
 * still on sale. A ride's Pay sends the very order the quiet save sent, so it
 * was answered from here however long the page had stood open, and a checkout
 * left open overnight could pay for a ride that had already gone (reproduced
 * Dec 21 2026). Asked again for the same order, the server answers with the
 * same booking and the same intent, so nobody else notices.
 */
export const REUSE_MS = 10 * 60_000

export interface PostOutcome<R> {
  result: R
  /** The booking id the response issued (issuedBookingId), or null. */
  bookingId: string | null
  /** True when `result` is an intent the same order may reuse without another POST. */
  reusable: boolean
  /** True when no answer came: the server may have done all that was asked. */
  lost?: boolean
  /** True when the answer is a page to go to: paid for already, or by its gift card. */
  settled?: boolean
}

export type IntentPost<R> = (body: Record<string, unknown>) => Promise<PostOutcome<R>>

export interface SendOptions {
  /** Drop this order's cached intent and ask the server again. */
  fresh?: boolean
}

export interface IntentSession<R> {
  /** Resolves with the cached, shared or freshly POSTed result for this order. */
  send(payload: Record<string, unknown>, post: IntentPost<R>, opts?: SendOptions): Promise<R>
}

export interface SessionParts {
  now?: () => number
  /** Where the names of unanswered requests outlive the page (lib/unsettled-payment). */
  unheard?: UnheardStore
  /** A random UUID. */
  name?: () => string
}

/**
 * `awaited` is the booking this tab tried to pay for before the page was loaded again and never heard back about
 * (lib/unsettled-payment): named on the first POST, so a payment that went through is answered with its confirmation.
 */
export function createIntentSession<R>(awaited: string | null = null, parts: SessionParts = {}): IntentSession<R> {
  const { now = () => Date.now(), unheard: store, name = randomName } = parts
  let cached: { key: string; result: R; at: number } | null = null
  let inflight: { key: string; promise: Promise<R> } | null = null
  let lastBookingId: string | null = awaited
  let unheard: Unheard[] = store?.read() ?? []
  const remember = (list: Unheard[]) => { unheard = list; store?.write(list) }
  let queue: Promise<unknown> = Promise.resolve()

  return {
    send(payload, post, opts = {}) {
      // The key is the order alone, never the supersede id added below, so
      // the same order always finds its own cache entry and request.
      const key = orderKey(payload)
      // The cached intent for this order is dead at Stripe. A request already
      // on the wire for it is still shared: that one is a new answer.
      if (opts.fresh && cached?.key === key) cached = null
      if (cached && Math.abs(now() - cached.at) > REUSE_MS) cached = null
      if (cached && cached.key === key) return Promise.resolve(cached.result)
      if (inflight && inflight.key === key) return inflight.promise
      const promise = queue.then(async () => {
        if (cached && cached.key === key) return cached.result
        const supersedeBookingId = supersedeBookingIdFor(key, { cachedKey: cached?.key ?? null, lastBookingId })
        cached = null
        // Remembered before it goes: a page closed or loaded again while it
        // is on the wire never hears the answer either.
        const mine: Unheard = { id: name(), at: now() }
        const before = unheard
        remember([...before, mine])
        const out = await post({ ...payload, attempt: mine.id, ...(before.length ? { unheard: before.map((u) => u.id) } : {}), ...(supersedeBookingId ? { supersedeBookingId } : {}) })
        if (out.bookingId) lastBookingId = out.bookingId
        // Only a payment to confirm, or a page to go to, says that everything
        // before it is dealt with. A refusal keeps its name with the lost ones:
        // "we could not confirm it" may be a trip paid for.
        if (out.reusable || out.settled) remember([])
        if (out.reusable) cached = { key, result: out.result, at: now() }
        return out.result
      })
      inflight = { key, promise }
      const settle = () => { if (inflight?.promise === promise) inflight = null }
      queue = promise.then(settle, settle)
      return promise
    },
  }
}

/** crypto.randomUUID needs a secure page, and older phones have only getRandomValues. */
function randomName(): string {
  const c = globalThis.crypto
  if (typeof c?.randomUUID === 'function') return c.randomUUID()
  const b = c.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

/** What the Pay tap needs to know about an intent before confirming it. */
export interface IntentRead {
  status: string
  /** In cents. */
  amount: number
}

/**
 * The statuses Stripe still confirms, and the only ones either checkout
 * route reuses an intent in (PI_REUSABLE_STATUSES in both routes).
 */
const CONFIRMABLE = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action'])

export const STALE_INTENT_MESSAGE = 'This payment could not be set up. Please refresh the page and try again.'

/**
 * The intent a Pay tap may confirm, checked with Stripe first.
 *
 * The session hands back the intent it cached for this order, and another
 * tab can have canceled it since. Confirming a canceled intent is refused,
 * and before this every later tap was refused the same way until the guest
 * edited the order or reloaded. So when Stripe reports a status it will not
 * confirm (canceled, or already processing or paid elsewhere), the order is
 * asked for once more with `fresh`. The server re-reads the row and mints a
 * new intent, reuses a live one, or answers alreadyPaid or processing. At
 * most one retry; a second dead intent is a refusal, never a loop.
 *
 * `read` resolving null means Stripe could not be asked; the intent is then
 * confirmed as before and Stripe itself refuses it if it is dead.
 */
export async function payableIntent(
  create: (opts?: SendOptions) => Promise<CheckoutIntentResult>,
  read: (clientSecret: string) => Promise<IntentRead | null>,
): Promise<{ res: CheckoutIntentResult; intent: IntentRead | null }> {
  let res = await create()
  for (let attempt = 0; ; attempt++) {
    if (!('clientSecret' in res)) return { res, intent: null }
    const intent = await read(res.clientSecret)
    if (!intent || CONFIRMABLE.has(intent.status)) return { res, intent }
    if (attempt > 0) return { res: { error: STALE_INTENT_MESSAGE }, intent: null }
    res = await create({ fresh: true })
  }
}
