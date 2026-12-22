import { COUNTRY } from '@/lib/region'
import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import crypto from 'crypto'
import { createServiceClient } from '@/lib/supabase/service'
import { createClient as createServerSupabase } from '@/lib/supabase/server'
import { priceTourCart, assertAmountMatches, withCouponDiscount, PricingError } from '@/lib/checkout-pricing'
import { DAILY_HOUR_LIMIT, DAY_LIMIT_MIN } from '@/lib/day-hours'
import { dayTime, type TourLike } from '@/lib/day-route'
import { isExperienceDateBookable, LEAD_TIME_MESSAGE } from '@/lib/booking-window'
import { assertCheckoutSchema, SchemaNotReadyError } from '@/lib/checkout-schema'
import { rateLimit, getIp } from '@/lib/rate-limit'
import { sanitizeAttribution } from '@/lib/attribution'
import { claimGiftCard, payWithGift, releaseGiftClaim, unmarkGiftCard } from '@/lib/gift-redemption'
import { dropCheckout, retire, retireEarlier, standsInTheWay } from '@/lib/retire-booking'
import { discardOrder, openOrder, writeOrderLines } from '@/lib/open-order'
import { normalizeGiftCode } from '@/lib/gift-cards'
import { normalizeCouponCode, type CouponRow } from '@/lib/coupons'
import { resolveCoupon } from '@/lib/coupon-lookup'
import { finishGiftPaid } from '@/lib/gift-paid'
import { readTwice } from '@/lib/read-twice'
import { withConfirmProof } from '@/lib/confirm-proof-server'
import { zoneOfPickup, pickupNeedsArea } from '@/lib/tour-zone-of'
import { TOUR_ZONE_LABEL, type TourZone } from '@/lib/tour-zones'
import { paymentsReady, missingForPayments, paymentsNotReadyBody } from '@/lib/payments-ready'
import { PAYMENT_STATE_UNKNOWN, giftSettledTrip, namedBooking, settledByThisGift, tourTripLine, unheardBookings, type NamedBooking } from '@/lib/already-paid'
import { isUuid } from '@/lib/uuid'
import { makePayable } from '@/lib/mint-intent'
import { PAYMENT_SITE, STATEMENT_SUFFIX, bookingPaymentDescription } from '@/lib/payment-labels'

/**
 * Tour checkout, creates (or atomically reuses) a pending booking row
 * and a matching Stripe PaymentIntent.
 *
 * Hardening against the adversarial review:
 *  • Server-side pricing, we never trust the client's amount. The
 *    canonical price comes from lib/experiences.ts via priceTourCart().
 *  • Atomic idempotency, we rely on the unique partial index added in
 *    migration 007. Concurrent retries with the same cart_hash collide
 *    on the index; the loser falls into the conflict branch and reuses
 *    the winner's row instead of creating an orphan.
 *  • Verified PI attach, if the PaymentIntent id can't be persisted to
 *    the booking row, we fail the request so the webhook never sees a
 *    succeeded charge it can't correlate.
 *  • Schema guard, assertCheckoutSchema() short-circuits with a clear
 *    error if migrations 005/006/007 haven't been applied yet, instead
 *    of a generic Postgres failure.
 */

export const runtime = 'nodejs'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)


interface CartItemIn {
  id: number
  title: string
  destination: string
  travelers: number
  date: string
  price: number // ignored, server uses canonical experience.price
}

interface CheckoutBody {
  amount: number
  items: CartItemIn[]
  /**
   * The guest ticked the liability-waiver box. The server refuses a tour
   * checkout only when this field is PRESENT and not true, and stamps
   * waiver_accepted_at only when it is true. A request without the field is
   * priced and saved unstamped: the one-page quiet save leaves it out on
   * purpose, and the Pay request that follows sends true and stamps the
   * same row. See CLAUDE.md, "One-page checkout".
   */
  waiverAccepted?: boolean
  /** Gift card code the traveler typed at checkout, if any. */
  giftCode?: string
  /** Coupon code the traveler typed at checkout, if any. Tours only. */
  couponCode?: string
  /**
   * Whether the traveler kept their video-upload reward. The PERCENT is never
   * taken from the client, only this yes/no. Omitted (older clients) means
   * "apply if available", preserving the previous behaviour.
   */
  applyReward?: boolean
  /**
   * The pending booking this client previously abandoned (it edited the cart
   * after being issued this id), to be canceled in its favour. Explicit and
   * unguessable on purpose: an earlier email-scoped sweep let anyone who knew
   * a guest's address cancel their live checkout.
   */
  supersedeBookingId?: string
  /** The name the page gives this request, and those of its requests that had no good answer (lib/already-paid unheardBookings). */
  attempt?: string
  unheard?: string[]
  attribution?: unknown
  customer?: {
    email?: string
    firstName?: string
    lastName?: string
    phone?: string
    country?: string
    pickup?: string
    /**
     * The pickup zone the guest chose for a hotel or villa no list knows
     * (lib/tour-zones). Read only for such a pickup: a listed place or a known
     * transfer hotel always prices from its own zone (zoneOfPickup).
     */
    pickupArea?: string
    dropoff?: string
    /** 'HH:MM' Nassau time the day starts. Dispatch only. */
    pickupTime?: string
    specialRequests?: string
  }
  breakdown?: {
    subtotal?: number
    fee?: number
    transport?: number
    rewardDiscount?: number
  }
}

/**
 * The pickup as the booking stores it. For a hotel or villa no list knows,
 * priced from the area the guest chose, that area goes next to the name
 * ("Seaview Villa (Cable Beach)") so the driver sees what the price
 * assumed. Everything else is stored as sent.
 */
function storedPickup(raw: string | undefined, zone: TourZone | null, zonePricedCart: boolean): string | null {
  if (!raw) return null
  const named = zonePricedCart && zone && pickupNeedsArea(raw) ? `${raw.trim()} (${TOUR_ZONE_LABEL[zone]})` : raw
  return named.slice(0, 200)
}

// Hash from the SERVER-priced total (not the client's body.amount) so the
// idempotency/dedup key is deterministic and can't drift within the $1
// client-tolerance, otherwise two near-identical retries would miss the
// unique pending index and leave orphan pending bookings + extra PIs.
function hashCart(body: CheckoutBody, serverTotalCents: number): string {
  const payload = JSON.stringify({
    items: body.items
      .map((i) => `${i.id}:${i.travelers}:${i.date}`)
      .sort(),
    cents: serverTotalCents,
    email: (body.customer?.email ?? '').toLowerCase().trim(),
    // A cart paid partly by gift card is a different charge from the same
    // cart paid in full, and must not collide with it on the pending-booking
    // index or reuse its PaymentIntent.
    gift: normalizeGiftCode(body.giftCode ?? '') ?? '',
    // Same for a coupon: the discounted cart is a different charge.
    coupon: normalizeCouponCode(body.couponCode ?? '') ?? '',
  })
  return crypto.createHash('sha256').update(payload).digest('hex').slice(0, 32)
}

/**
 * Hand back a reward reservation held by a booking whose checkout failed.
 *
 * The reserve step below flips the row to 'reserved' BEFORE the gift card is
 * debited and before Stripe is called, which means every error exit after it
 * used to strand the row: reserved, held by a pending booking that will never
 * pay, invisible to the guest (the client shows reserved rewards as theirs)
 * and unclaimable by any other checkout until the dead-holder takeover
 * happened to run. Guarded on reserved-by-THIS-booking so it can never yank
 * a reservation another booking took over, and never touches a consumed
 * ('used') row.
 */
async function releaseRewardReservation(
  supabase: ReturnType<typeof createServiceClient>,
  rewardId: string,
  bookingId: string,
  reqId: string,
): Promise<void> {
  const { error } = await supabase
    .from('user_rewards')
    .update({ status: 'available', used_on_booking_id: null })
    .eq('id', rewardId)
    .eq('status', 'reserved')
    .eq('used_on_booking_id', bookingId)
  if (error) console.error('[checkout]', reqId, 'reward reservation release failed', error)
}

const PI_REUSABLE_STATUSES: Stripe.PaymentIntent.Status[] = [
  'requires_payment_method',
  'requires_confirmation',
  'requires_action',
]

// The browser that asked also gets proof it may see this booking's
// confirmation page (lib/confirm-proof-server). The answer itself is untouched.
export async function POST(request: NextRequest) {
  return withConfirmProof(request, await checkout(request))
}

async function checkout(request: NextRequest) {
  /** When this request began: what is left of the ten seconds it may have (lib/email/announce). */
  const startedAt = Date.now()
  let reqId = ''
  // Non-null from the moment this request's booking HOLDS the reward
  // reservation until an exit where someone else owns the row's fate (the
  // webhook or the gift-covered settle consumes it). Every failure exit in
  // between, including the catch-all, must call it or the reward bricks.
  let releaseHeldReward: (() => Promise<void>) | null = null
  // Same idea for a gift claim THIS request debited: non-null from the
  // claim until the value is spent (gift-covered settle) or an intent is
  // attached that the webhook/sweep will own. Every failure exit in between
  // hands the balance back, including the catch-all.
  let releaseClaimedGift: (() => Promise<void>) | null = null
  let bookingIdOut: string | null = null
  try {
    reqId = crypto.randomBytes(6).toString('hex')

    // First, before any row or intent (Dec 12 2026): a deployment that cannot
    // confirm a payment (no webhook signing secret) or send the confirmation
    // (no Resend key) takes no money at all, and says how to book instead
    // (lib/payments-ready). The quiet save hears it too, so the guest reads it
    // before reaching for a card.
    if (!paymentsReady()) {
      console.error('[checkout]', reqId, 'taking no payment, missing:', missingForPayments().join(', '))
      return NextResponse.json({ ...paymentsNotReadyBody(), requestId: reqId }, { status: 503 })
    }

    // Light per-IP throttle so scripted checkout-attempts can't spam Stripe
    // PaymentIntent creation. Real users complete checkout once or twice.
    if (rateLimit(getIp(request), { windowMs: 60_000, max: 10, bucket: 'checkout' })) {
      return NextResponse.json(
        { error: 'Too many checkout attempts, please wait a moment and try again.' },
        { status: 429 },
      )
    }

    const body = (await request.json()) as CheckoutBody
    if (!body.items?.length) {
      return NextResponse.json({ error: 'Cart is empty' }, { status: 400 })
    }

    // The waiver tick must reach the server to be worth anything: activities
    // like cliff jumping need durable evidence of acceptance, not a checkbox
    // that lived and died in the browser. The evidence is the
    // waiver_accepted_at stamp, written only for a request carrying true.
    // This gate refuses only a field that is PRESENT and not true. An absent
    // field is allowed and left unstamped, and that is permanent, not a
    // transition: the one-page quiet save omits it on purpose so the pending
    // row exists before the guest has ticked anything, and the Pay request
    // then sends true and stamps that same row (same cart hash).
    // Do NOT hard-require the field. It would 400 every tour quiet save, so
    // abandoned checkouts would vanish from the admin and the recovery
    // email, and Pay would lose the saved row and intent it reuses.
    if ('waiverAccepted' in body && body.waiverAccepted !== true) {
      return NextResponse.json(
        { error: 'Please accept the participation waiver to continue.', requestId: reqId },
        { status: 400 },
      )
    }

    // 0-bis. One trip is paid for once (lib/already-paid, Dec 17 2026). A page
    //     that names a booking of its own that is already PAID never heard
    //     Stripe say so: it is shown that confirmation, and nothing is priced
    //     or minted. Before the codes, because the first payment has used up a
    //     one-use code, and its refusal would send the guest on at full price.
    //     A gift card that covered it all had no booking to name, so that one
    //     is found by the card and the trip (giftSettledTrip).
    const named = { id: body.supersedeBookingId, kind: 'tour' as const, email: body.customer?.email }
    const giftTrip = { code: body.giftCode, kind: 'tour' as const, trip: body.items.map(tourTripLine) }
    // First the orders it sent and never heard about, whatever they were.
    const unheard = await unheardBookings(createServiceClient(), { names: body.unheard, kind: 'tour' })
    let earlier: NamedBooking = unheard
    if (earlier.state === 'open') earlier = await namedBooking(createServiceClient(), request, named)
    if (earlier.state === 'open') earlier = await giftSettledTrip(createServiceClient(), giftTrip)
    if (earlier.state === 'paid') {
      console.warn('[checkout]', reqId, 'the page has already paid, showing its confirmation', { booking: earlier.bookingId })
      return NextResponse.json({ alreadyPaid: true, bookingId: earlier.bookingId, requestId: reqId })
    }
    if (earlier.state === 'unreadable') {
      return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, requestId: reqId }, { status: 503 })
    }

    // 0. Resolve the authenticated user (checkout requires login) and look
    //    up their REAL reward server-side. The client-supplied discount is
    //    never trusted, an anonymous or reward-less request gets 0%.
    let rewardPercent = 0
    let rewardId: string | null = null
    let rewardUnread = false
    try {
      const authClient = createServerSupabase()
      const { data: { user } } = await authClient.auth.getUser()
      if (user) {
        const { data: reward, error: rewardErr } = await readTwice(() => authClient
          .from('user_rewards')
          .select('id, percent, status')
          .eq('user_id', user.id)
          // 'reserved' is included ON PURPOSE. A re-POST for a booking that
          // already holds the reservation (cart edited, gift code applied)
          // must keep pricing with the discount, or the server would quote
          // full price against a client total that includes it and 400 on its
          // own amount check forever. Pricing is optimistic; the reservation
          // step below is the arbiter, and a reward genuinely held by another
          // live checkout fails there with an explicit rewardConflict.
          .in('status', ['available', 'reserved'])
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle())
        if (rewardErr) {
          rewardUnread = true
          console.warn('[checkout]', reqId, 'reward could not be read', rewardErr.message)
        }
        if (reward && Number.isFinite(Number(reward.percent))) {
          rewardPercent = Number(reward.percent)
          rewardId = reward.id
        }
      }
      // Honour a DECLINED reward. The discount is the traveler's to refuse,
      // and force-applying it made the server price a cart the client had
      // quoted at full price: assertAmountMatches then rejected every attempt
      // and checkout 400'd with no way out but rediscovering the tickbox. The
      // percent stays server-verified; only the yes/no comes from the request.
      if (body.applyReward === false) {
        rewardPercent = 0
        rewardId = null
      }
    } catch (err) {
      // Reward lookup is best-effort, never block a paid checkout over it.
      rewardUnread = true
      console.warn('[checkout]', reqId, 'reward lookup failed', err)
    }

    // 1. Server-side pricing, single source of truth. Reward comes from the
    //    server-verified percent above, NOT from the request body. The pickup
    //    zone, for tours priced by where the guest is staying, is worked out
    //    here from the pickup the booking will store, the same way the page
    //    worked it out (lib/tour-zone-of): a place we know prices from its own
    //    zone whatever area the request names.
    const pickupZone = zoneOfPickup(body.customer?.pickup, body.customer?.pickupArea)
    const pickupKnown = !!body.customer?.pickup?.trim() && !pickupNeedsArea(body.customer?.pickup)
    let pricing = priceTourCart(
      body.items.map((i) => ({ id: i.id, travelers: i.travelers, date: i.date })),
      body.breakdown ?? {},
      { rewardPercent, zone: pickupZone, pickupKnown, pickup: body.customer?.pickup },
    )
    // The client claims the total BEFORE any coupon; a code that dies between
    // apply and pay is then a clean refusal below, never a cart mismatch.
    try {
      assertAmountMatches(body.amount, pricing)
    } catch (err) {
      // The page took the reward off and we could not read it: the cart is
      // right and it is this answer that is missing. Another tap settles it,
      // where "please reload" would lose what the guest has typed.
      if (rewardUnread && err instanceof PricingError && err.code === 'amount_mismatch') {
        return NextResponse.json({ error: 'Could not check your reward just now. Please try again in a moment.', requestId: reqId }, { status: 503 })
      }
      throw err
    }

    const supabase = createServiceClient()

    // 1b. Coupon: looked up and checked server-side against that same total
    //     (after the reward). A price reduction, never tender: total_paid
    //     becomes net of it. Any rule that fails refuses the checkout with a
    //     message the page shows, and the page drops the code, rather than
    //     silently charging full price. Nothing is reserved here; the code is
    //     counted when the booking is paid.
    let coupon: CouponRow | null = null
    if (body.couponCode) {
      const r = await resolveCoupon(supabase, {
        code: body.couponCode,
        baseCents: Math.round(pricing.totalBeforeCoupon * 100),
        email: body.customer?.email,
        bookingType: 'tour',
        // Out of MAPL's margin only: the fee after the reward already taken
        // from it. The operator's price is never touched.
        marginCents: Math.max(0, Math.round((pricing.fee - pricing.rewardDiscount) * 100)),
      })
      if (r.kind === 'backend') {
        // `couponCode` makes the page drop the code: only when no other tap
        // could find it either.
        return NextResponse.json({ error: r.message, ...(r.drop ? { couponCode: true } : {}), requestId: reqId }, { status: r.status })
      }
      if (r.kind === 'refused') {
        return NextResponse.json({ error: r.message, couponCode: true, requestId: reqId }, { status: 400 })
      }
      coupon = r.row
      pricing = withCouponDiscount(pricing, r.check.discountCents)
    }
    const amountInCents = Math.round(pricing.total * 100)
    if (amountInCents < 50) {
      return NextResponse.json({ error: 'Amount must be at least $0.50' }, { status: 400 })
    }

    // Enforce the 12-hour lead time (the date pickers also set `min`, but
    // never trust the client). This subsumes the old past-date check: a date
    // already gone is by definition inside the window.
    const tooSoon = pricing.lines.some(
      (l) => l.date && !isExperienceDateBookable(l.date),
    )
    if (tooSoon) {
      return NextResponse.json(
        { error: LEAD_TIME_MESSAGE, requestId: reqId },
        { status: 400 },
      )
    }

    // Enforce the day's length at the boundary too (lib/day-route dayTime):
    // the time at each tour plus the drives between them, in the order the
    // cart sent them, within DAILY_HOUR_LIMIT hours. The cart UI blocks a
    // longer day, but a direct POST could stack unlimited tours on one date,
    // a day no guide can physically run. Food stops exist only client-side,
    // so this counts the tours and the drives between them alone, which is
    // never more than the UI's own total for the same cart (a stop only adds
    // time), so it can never refuse a cart the UI allowed.
    const toursByDate = new Map<string, TourLike[]>()
    for (const l of pricing.lines) {
      const key = l.date || 'unset'
      toursByDate.set(key, [...(toursByDate.get(key) ?? []), l.experience])
    }
    if (Array.from(toursByDate.values()).some((day) => dayTime(day).total > DAY_LIMIT_MIN)) {
      return NextResponse.json(
        {
          error: `That day runs past ${DAILY_HOUR_LIMIT} hours once the drives between the tours are counted. Please split the trip across separate days.`,
          requestId: reqId,
        },
        { status: 400 },
      )
    }

    // 2. Schema guard, fail fast if migrations are missing.
    const schemaFeatures = await assertCheckoutSchema(supabase)

    const cartHash = hashCart(body, amountInCents)
    const c = body.customer ?? {}
    const customerFields = {
      first_name: (c.firstName ?? '').slice(0, 80),
      last_name: (c.lastName ?? '').slice(0, 80),
      // Normalized once at the boundary. Stored raw, ' Alex@Gmail.com' and
      // 'alex@gmail.com' were different guests to the cart hash and to the
      // supersede check, though every mailbox treats them as one.
      email: (c.email ?? '').trim().toLowerCase().slice(0, 200),
      phone: c.phone ? c.phone.slice(0, 40) : null,
      country: c.country ? c.country.slice(0, 80) : null,
      pickup: storedPickup(c.pickup, pickupZone, pricing.lines.some((l) => l.zone !== null)),
      dropoff: c.dropoff ? c.dropoff.slice(0, 200) : null,
      // Validated shape, not trusted length. Deliberately NOT fed into
      // earliestServiceStart(): the refund window stays on the midnight
      // assumption so capturing a start time cannot shorten anyone's right
      // to cancel.
      ...(schemaFeatures.hasPickupTime && /^\d{2}:\d{2}$/.test(c.pickupTime ?? '')
        ? { pickup_time: c.pickupTime }
        : {}),
      // Stamp WHEN the guest accepted — only for requests that actually
      // carried the tick (a quiet save, which leaves the field out, must not
      // be stamped as accepted). Optional-write contract like pickup_time:
      // a deploy that lands before migration 028 skips the stamp instead of
      // 500ing.
      ...(schemaFeatures.hasWaiver && body.waiverAccepted === true
        ? { waiver_accepted_at: new Date().toISOString() }
        : {}),
      special_requests: c.specialRequests ? c.specialRequests.slice(0, 2000) : null,
    } as const

    // The confirmation and the operator dispatch both ride on this address; a
    // direct POST with a blank or junk email used to produce a PAID booking
    // whose confirmation could never be sent. The client form validates too —
    // this is the boundary that actually holds.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerFields.email)) {
      return NextResponse.json(
        { error: 'A valid email address is required, your confirmation is sent there.', requestId: reqId },
        { status: 400 },
      )
    }

    const monetaryFields = {
      total_paid: pricing.total,
      subtotal: pricing.subtotal,
      booking_fee: pricing.fee,
      transport_cost: pricing.transport,
      reward_discount: pricing.rewardDiscount,
      // Gated on migration 031 having run, like attribution and pickup_time.
      ...(schemaFeatures.hasCoupon
        ? { coupon_code: coupon?.code ?? null, coupon_discount: coupon ? pricing.couponDiscount : 0 }
        : {}),
      currency: 'usd',
    } as const

    // 3. The booking this order stands on: a new row, or the one waiting for
    //    this very order already (lib/open-order).
    //
    // Attribution is best-effort garnish: sanitized, size-capped, and GATED on
    // the live schema actually having the column (adversarial-review fix), so
    // a code-before-migration deploy skips it instead of 500ing the checkout.
    const attr = schemaFeatures.hasAttribution ? sanitizeAttribution(body.attribution) : null
    const attributionField = attr ? { attribution: attr } : {}
    // The page's own name for this request, so it can be found if this answer
    // is lost. The newest one: that is the one it will ask about.
    const attempt = isUuid(body.attempt) ? body.attempt : null
    // The page has moved on from this request: its order is not written, ends
    // nothing and holds nothing. Nobody is waiting for the answer.
    const movedOn = () => {
      console.warn('[checkout]', reqId, 'the page has moved on from this request, nothing done', { attempt })
      return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, requestId: reqId }, { status: 503 })
    }

    const opened = await openOrder(supabase, {
      kind: 'tour', cartHash, log: `[checkout] ${reqId}`,
      fields: { ...customerFields, ...monetaryFields, ...attributionField, ...(attempt ? { attempt_id: attempt } : {}) },
    })
    if (opened.state === 'given_up') return movedOn()
    if (opened.state === 'paid') return NextResponse.json({ alreadyPaid: true, bookingId: opened.id, requestId: reqId })
    if (opened.state === 'failed') return NextResponse.json({ error: 'Could not create your booking. Please try again.', requestId: reqId }, { status: 500 })
    const bookingId = opened.id

    // 4. Persist line items (server-priced). Before anything of the guest's is
    //    ended or held below: a request the page has moved on from stops here.
    const itemRows = pricing.lines.map((l) => ({
      booking_id: bookingId,
      item_type: 'experience' as const,
      experience_id: l.experience.id,
      title: l.experience.title.slice(0, 200),
      destination: (l.experience.destination || COUNTRY).slice(0, 120),
      travelers: l.travelers,
      date: l.date,
      price_per_person: l.pricePerPerson,
      // Authoritative. price_per_person is a rounded per-head derivation and
      // an indivisible party price does not multiply back to what was
      // charged; receipts read this instead.
      line_total: l.lineTotal,
    }))
    // One transaction (migration 025's RPC), not DELETE then INSERT: the
    // pending index funnels concurrent same-cart POSTs onto ONE reused row,
    // and the two-statement form let a loser's delete land between the
    // winner's row insert and its items insert, leaving every line doubled
    // on the booking the confirmation and dispatch render (audit 2026-08-22).
    // For a fresh row the delete inside matches nothing and this is a plain
    // insert.
    const lines = await writeOrderLines(supabase, { id: bookingId, rows: itemRows, attempt, log: `[checkout] ${reqId}` })
    if (lines === 'given_up') return movedOn()
    if (lines === 'paid') return NextResponse.json({ alreadyPaid: true, bookingId, requestId: reqId })
    // Without its number: the page would take it for its newest, and forget the one it has yet to end.
    if (lines === 'ended') return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, requestId: reqId }, { status: 503 })
    if (lines === 'failed') {
      // For a fresh row, roll back so the user can retry cleanly.
      if (!opened.reused) {
        // Only while it is still nobody's: a second tap may have found this row,
        // written its lines and had it paid for. Deleted by its number alone,
        // the payment that followed had no booking to belong to.
        await discardOrder(supabase, bookingId, attempt)
      }
      return NextResponse.json(
        { error: 'Could not persist cart items', requestId: reqId },
        { status: 500 },
      )
    }

    // 4a. End the checkout this order replaces, and any declined one of this
    //     very order, so that neither can be paid beside it (lib/retire-booking).
    //
    //     Editing the cart after a payment was made ready makes a new row, and
    //     the one before it stays payable. The page therefore passes back the
    //     booking it was last given, and that explicit, unguessable id is the
    //     whole authority to end it. An earlier draft ended every pending row
    //     with the request's EMAIL, and adversarial review broke it twice: any
    //     stranger who knew a guest's address could cancel their live checkout,
    //     and two genuine checkouts from one guest annihilated each other.
    //     An order whose answer was lost is named by the page's own name for it.
    {
      const blocked = standsInTheWay(await retireEarlier(supabase, request, stripe.paymentIntents, {
        except: bookingId, named: body.supersedeBookingId, unheard: unheard.rows, cartHash, kind: 'tour', email: customerFields.email, rewardId, attempt, log: `[checkout] ${reqId}`,
      }), reqId)
      if (blocked) {
        // Nothing is to be paid for the row this request made.
        await dropCheckout(supabase, bookingId, attempt)
        return blocked
      }
    }
    // Everything of the guest's that stood in the way is ended: from here this is the booking the page knows.
    bookingIdOut = bookingId

    // 4b. Gift card. The balance comes off HERE, before the PaymentIntent is
    //     sized, because the charge is the total minus the gift — a card that
    //     lowered a charge without being debited first is free money.
    //
    //     A reused pending row may already hold a claim from an earlier
    //     attempt at the same cart; that claim is reused rather than taken
    //     again, so a double-submit debits the card once.
    // 4b. RESERVE the reward this cart was priced with, BEFORE the gift card
    //     can be debited and BEFORE any intent is sized against that price.
    //
    //     Position matters twice over. The rewardConflict 409 below must fire
    //     while nothing else has been taken from the guest, or an abandoned
    //     row strands real debited gift value. And the fully-gift-covered
    //     settle further down consumes this reward with the reserved-by-us
    //     guard, which only works if the reservation ran first; when it sat
    //     after that settle, a fully-covered cart skipped arbitration
    //     entirely and could ride on a reward another booking held.
    //
    //     The percent was verified server-side, but nothing held the row: two
    //     tabs could each read the same 'available' reward, price both carts
    //     with it, and pay both, and only one consume would find a row to
    //     flip. The conditional UPDATE is the claim; the OR arm makes a
    //     re-POST for this same booking (cart edited, gift code applied)
    //     re-reserve what it already holds instead of failing its own claim.
    if (rewardId && pricing.rewardDiscount > 0) {
      // Three claimable states: free, already ours, or an orphaned
      // reservation whose holder column is NULL (nothing can release or
      // steal a null holder through the paths below, so it must be
      // claimable directly or the reward is dead forever).
      // FRESH arms take the row; the OWN arm merely re-matches a hold this
      // booking already has. The two are kept apart because only the
      // request that TOOK the row may give it back on failure: two requests
      // sharing one reused booking row both re-match the own arm, and when
      // the loser's gift claim failed it released the reservation the
      // winner was about to pay against.
      const FRESH = `status.eq.available,and(status.eq.reserved,used_on_booking_id.is.null)`
      const OWN = `and(status.eq.reserved,used_on_booking_id.eq.${bookingId})`
      let tookIt = false
      let { data: held, error: holdErr } = await supabase
        .from('user_rewards')
        .update({ status: 'reserved', used_on_booking_id: bookingId })
        .eq('id', rewardId)
        .or(FRESH)
        .select('id')
      if (!holdErr && held?.length) tookIt = true
      if (!holdErr && !held?.length) {
        ;({ data: held, error: holdErr } = await supabase
          .from('user_rewards')
          .update({ status: 'reserved', used_on_booking_id: bookingId })
          .eq('id', rewardId)
          .or(OWN)
          .select('id'))
      }
      if (holdErr) {
        console.error('[checkout]', reqId, 'reward reserve errored', holdErr)
        return NextResponse.json(
          { error: 'Could not apply your reward just now. Please try again.', bookingId, requestId: reqId },
          { status: 503 },
        )
      }
      if (!held?.length) {
        // Someone holds it. If that someone is a checkout that died, the
        // reservation is stale and this cart may take it over; if the holder
        // is live (pending or paid), this cart must not carry the discount.
        // Whatever the database would not say, and there is no "in use
        // elsewhere" on the strength of that (below).
        const unsaid: string[] = []
        const { data: holder, error: holderErr } = await readTwice(() => supabase
          .from('user_rewards')
          .select('used_on_booking_id, status, bookings!user_rewards_used_on_booking_id_fkey(status, stripe_payment_id, email, created_at)')
          .eq('id', rewardId)
          .maybeSingle())
        if (holderErr) unsaid.push(holderErr.message)
        const hb = holder?.bookings as
          | { status?: string; stripe_payment_id?: string | null; email?: string | null; created_at?: string }
          | null
        const holderStatus = hb?.status
        const otherBooking =
          holder?.status === 'reserved' && !!holder.used_on_booking_id && holder.used_on_booking_id !== bookingId
        // 'failed' is NOT instantly dead: a declined intent sits at
        // requires_payment_method and the guest's form can still retry it,
        // so it goes through the cancel-first branch below like 'pending'.
        let holderDead =
          otherBooking && holderStatus != null && !['pending', 'paid', 'failed'].includes(holderStatus)
        // A 'pending' holder older than the abandoned-cart grace window is a
        // checkout this same guest walked away from: the tab is gone, so the
        // client can never send its id to supersede, its intent sits at
        // requires_payment_method forever (no canceled webhook ever fires),
        // and nothing else moves a pending row. Left alone it held the reward
        // for the rest of the guest's life, and every later checkout quietly
        // priced at full price. Stripe is the arbiter, as in the stale gift
        // sweep: cancel its intent first, and only if that succeeds (money is
        // not moving) is the row dead and the reward ours to take. A holder
        // YOUNGER than the window is a live second tab and keeps its claim.
        // No email gate: the reward was looked up by the authenticated
        // user's id, so whichever booking holds it is this user's own. A
        // 'failed' holder needs no age gate either, its card was declined.
        if (
          !holderDead &&
          otherBooking &&
          hb != null &&
          (holderStatus === 'failed' ||
            (holderStatus === 'pending' && hb?.created_at && Date.now() - Date.parse(hb.created_at) > 30 * 60_000))
        ) {
          // The one way any earlier checkout is ended (lib/retire-booking): its
          // payment first, and Stripe's refusal is the answer. A copy of it
          // here took a payment canceled a moment ago for one going through,
          // so a tap repeated after a blip was told "already in use".
          const ended = await retire(
            supabase, stripe.paymentIntents,
            { id: holder!.used_on_booking_id!, email: hb.email ?? null, status: String(holderStatus), stripe_payment_id: hb.stripe_payment_id ?? null },
            `[checkout] ${reqId}`,
            attempt,
          )
          holderDead = ended.state === 'gone'
          if (ended.state === 'unknown') unsaid.push('the checkout that holds it could not be ended')
          if (holderDead) console.warn('[checkout]', reqId, 'took over a reward from an abandoned checkout', { abandoned: holder!.used_on_booking_id, booking: bookingId })
        }
        const stealable = holderDead
        let stolen = false
        if (stealable) {
          const { data: takeover, error: takeoverErr } = await supabase
            .from('user_rewards')
            .update({ status: 'reserved', used_on_booking_id: bookingId })
            .eq('id', rewardId)
            .eq('status', 'reserved')
            .eq('used_on_booking_id', holder!.used_on_booking_id!)
            .select('id')
          if (takeoverErr) unsaid.push(takeoverErr.message)
          stolen = (takeover?.length ?? 0) > 0
          if (stolen) tookIt = true
        }
        if (!stolen) {
          // One plain retry before giving up: the holder's canceled-intent
          // webhook can land between our failed claim and here, releasing
          // the row to 'available' a moment after we read it. Without this,
          // that razor-thin race 409s a reward that is free again.
          const { data: retry, error: retryErr } = await supabase
            .from('user_rewards')
            .update({ status: 'reserved', used_on_booking_id: bookingId })
            .eq('id', rewardId)
            .or(FRESH)
            .select('id')
          if (retryErr) unsaid.push(retryErr.message)
          stolen = (retry?.length ?? 0) > 0
          if (stolen) tookIt = true
          if (!stolen) {
            // A concurrent request for this same booking may have taken it
            // in the meantime; that is our booking's hold, so proceed, but
            // it is that request's to release, not ours.
            const { data: own, error: ownErr } = await supabase
              .from('user_rewards')
              .update({ status: 'reserved', used_on_booking_id: bookingId })
              .eq('id', rewardId)
              .or(OWN)
              .select('id')
            if (ownErr) unsaid.push(ownErr.message)
            stolen = (own?.length ?? 0) > 0
          }
        }
        if (!stolen) {
          // A row this booking already CONSUMED means the webhook settled
          // it while this re-POST was in flight (tab 2 re-entering checkout
          // as tab 1 paid). Answering rewardConflict here made the client
          // untick the reward and re-price, which hashed to a NEW pending
          // booking with a payable full-price intent for a trip that was
          // already paid. Look at the booking before blaming the reward.
          const { data: bkNow, error: bkErr } = await readTwice(() => supabase
            .from('bookings').select('status').eq('id', bookingId).maybeSingle())
          if (bkErr) unsaid.push(bkErr.message)
          if (bkNow?.status === 'paid') {
            return NextResponse.json({ alreadyPaid: true, bookingId, requestId: reqId })
          }
          if (bkNow?.status && bkNow.status !== 'pending') {
            return NextResponse.json(
              { error: 'This booking can no longer be paid for. Please start a new one.', bookingId, requestId: reqId },
              { status: 409 },
            )
          }
          // Nobody has said it is held elsewhere: the database did not
          // answer. Told that, the page takes the reward off and asks for the
          // full price, of a trip that may be paid for already.
          if (unsaid.length) {
            console.error('[checkout]', reqId, 'who holds this reward could not be read', { booking: bookingId, reward: rewardId, said: unsaid })
            return NextResponse.json(
              { error: 'Could not apply your reward just now. Please try again.', bookingId, requestId: reqId },
              { status: 503 },
            )
          }
          // The cart was priced WITH a discount this checkout cannot honour.
          // Sending the guest into Stripe at the discounted amount would
          // apply a reward someone else holds; silently repricing would trip
          // the client's own amount check and 400 forever, the exact loop the
          // applyReward fix closed. Say what happened and let the client
          // retry without the reward.
          return NextResponse.json(
            {
              error: 'Your reward is already in use on another checkout, so this booking is priced without it.',
              rewardConflict: true,
              bookingId,
              requestId: reqId,
            },
            { status: 409 },
          )
        }
      }
      // Reaching here means the reservation is HELD by this booking. Only
      // the request that TOOK it (fresh, takeover or retry) arms the release;
      // a request that re-matched an existing hold leaves it to its owner.
      if (tookIt) {
        const heldReward = rewardId
        const heldBy = bookingId
        releaseHeldReward = () => releaseRewardReservation(supabase, heldReward, heldBy, reqId)
      }
    }
    // This booking may hold at most the ONE reward it is priced with. A
    // reused pending row can carry a reservation from an earlier POST: a
    // newer reward was granted in between (every milestone is 5%, so the
    // cart hash is identical and the same row is reused), or the guest has
    // since unticked the reward and is paying full price. Either way the
    // older reservation would otherwise sit 'reserved' on a booking that
    // then pays, and nothing ever frees a reward held by a paid booking.
    {
      let orphanQ = supabase
        .from('user_rewards')
        .update({ status: 'available', used_on_booking_id: null })
        .eq('status', 'reserved')
        .eq('used_on_booking_id', bookingId)
      if (rewardId && pricing.rewardDiscount > 0) orphanQ = orphanQ.neq('id', rewardId)
      const { data: freed, error: freedErr } = await orphanQ.select('id')
      if (freedErr) console.error('[checkout]', reqId, 'orphan reward release failed', freedErr)
      else if (freed?.length) console.warn('[checkout]', reqId, 'released reward(s) this booking no longer prices with', { booking: bookingId, rewards: freed.map((r) => r.id) })
    }

    // Not knowing what this booking holds is not the same as its holding
    // nothing. Each answer below decides what is charged, so one that does not
    // come takes no money, and lets go of nothing: the next tap finds this same
    // booking, its gift value and its payment as they are.
    const unsure = (what: string, error: { message: string }) => {
      console.error('[checkout]', reqId, 'could not be read, so nothing is charged', { booking: bookingId, what, error: error.message })
      return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, bookingId, requestId: reqId }, { status: 503 })
    }
    const { data: giftState, error: giftStateErr } = await readTwice(() => supabase
      .from('bookings')
      .select('gift_card_id, gift_card_amount, stripe_payment_id, status')
      .eq('id', bookingId)
      .maybeSingle())
    if (giftStateErr) return unsure('the booking', giftStateErr)

    let giftAmountCents = 0
    let giftCardId: string | null = (giftState?.gift_card_id as string | null) ?? null
    const releaseHeldRewardUnlessSibling = async () => {
      if (!releaseHeldReward) return
      const { data: sibling, error: siblingErr } = await readTwice(() => supabase
        .from('gift_card_redemptions')
        .select('id')
        .eq('booking_id', bookingId)
        .in('status', ['reserved', 'spent'])
        .limit(1))
      // Unread, it may be so: a reward kept too long comes free by itself.
      if (siblingErr || sibling?.length) {
        console.warn('[checkout]', reqId, 'gift claim lost to a concurrent request on this booking, keeping the reward reservation for it', { booking: bookingId })
        return
      }
      await releaseHeldReward()
    }

    if (giftCardId) {
      // Existing claim on this cart. Trust the ledger, not the request.
      const { data: live, error: liveErr } = await readTwice(() => supabase
        .from('gift_card_redemptions')
        .select('amount')
        .eq('booking_id', bookingId)
        .in('status', ['reserved', 'spent'])
        .maybeSingle())
      if (liveErr) return unsure('what its gift card holds', liveErr)
      giftAmountCents = live ? Math.round(Number(live.amount) * 100) : 0
      if (!giftAmountCents) {
        // The claim was released (stale sweep, failed attempt) but the stamp
        // survived. Left in place, the guest is charged FULL price while the
        // row still testifies a gift paid part of it — and a later refund
        // would then re-credit gift value that was already handed back.
        // Clear the stamp so row and ledger agree, then let a giftCode on
        // this request claim afresh below.
        giftCardId = null
        if (!(await unmarkGiftCard(supabase, bookingId))) {
          if (releaseHeldReward) await releaseHeldReward()
          return NextResponse.json(
            { error: 'Could not refresh your gift card. Please try again.', bookingId, requestId: reqId },
            { status: 500 },
          )
        }
      }
    }
    if (!giftCardId && body.giftCode) {
      // Asked again before the card is touched (0-bis): the request whose
      // answer was lost can have settled this very trip since, and a card with
      // change left on it would pay for it twice.
      const settled = await giftSettledTrip(supabase, giftTrip)
      if (settled.state === 'unreadable') {
        await releaseHeldRewardUnlessSibling()
        return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, bookingId, requestId: reqId }, { status: 503 })
      }
      if (settled.state === 'paid') {
        if (settled.bookingId !== bookingId) {
          await dropCheckout(supabase, bookingId, attempt)
        }
        await releaseHeldRewardUnlessSibling()
        console.warn('[checkout]', reqId, 'this gift card has just paid for this trip, showing its confirmation', { booking: settled.bookingId })
        return NextResponse.json({ alreadyPaid: true, bookingId: settled.bookingId, requestId: reqId })
      }
      const claimed = await claimGiftCard(supabase, body.giftCode, amountInCents, bookingId)
      if (!claimed.ok && claimed.again) {
        // The database did not answer. The card is fine, so nothing is said
        // against it: `giftCode` would make the page drop the code and ask for
        // the full price. What may be held already answers the next tap.
        await releaseHeldRewardUnlessSibling()
        return NextResponse.json({ error: claimed.message, bookingId, requestId: reqId }, { status: 503 })
      }
      if (!claimed.ok) {
        // Not a server error — the traveler mistyped or the card is spent.
        // Fail the checkout rather than silently charging them full price.
        // The reward reservation goes back too, so the guest's next POST
        // (gift removed or corrected) re-reserves it through the fresh arms.
        // UNLESS a sibling request on this same booking holds the gift
        // debit: then this request lost the balance race to a twin that is
        // about to mint a discounted intent naming this reward, and handing
        // the reward back would let a third cart take it while that intent
        // stays payable. The sibling's outcome owns the reservation.
        //
        // Look at the BOOKING before blaming the card (audit 2026-08-22),
        // the same re-check the reward conflict exit above does: a twin of
        // this request can settle this very booking fully by gift, depleting
        // the card before this claim ran. Answering giftCode then made the
        // client drop the code and re-POST at full price, which hashed to a
        // NEW pending booking with a payable full-price intent for a trip
        // that was already paid.
        const { data: bkNow, error: bkErr } = await readTwice(() => supabase
          .from('bookings').select('status').eq('id', bookingId).maybeSingle())
        if (bkErr) return unsure('whether this booking is paid', bkErr)
        if (bkNow?.status === 'paid') {
          return NextResponse.json({ alreadyPaid: true, bookingId, requestId: reqId })
        }
        // Or it emptied on this very order a moment ago, in a request whose
        // answer the guest's phone lost (lib/already-paid settledByThisGift).
        const settledBy = await settledByThisGift(supabase, { cartHash, kind: 'tour' })
        if (settledBy.state === 'unreadable') return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, bookingId, requestId: reqId }, { status: 503 })
        if (settledBy.state === 'paid' && settledBy.bookingId !== bookingId) {
          await dropCheckout(supabase, bookingId, attempt)
          await releaseHeldRewardUnlessSibling()
          return NextResponse.json({ alreadyPaid: true, bookingId: settledBy.bookingId, requestId: reqId })
        }
        await releaseHeldRewardUnlessSibling()
        // Another request ended this order while the card was asked about.
        // Nothing is wrong with the card, so the page keeps the code
        // (`giftCode` drops it), and the next tap starts the order afresh.
        if (claimed.ended) return NextResponse.json({ error: claimed.message, bookingId, requestId: reqId }, { status: 503 })
        return NextResponse.json({ error: claimed.message, giftCode: true, bookingId, requestId: reqId }, { status: 400 })
      }
      giftAmountCents = claimed.claim.amountCents
      giftCardId = claimed.claim.giftCardId
      // The booking's own record of it was written with the claim (gift_hold).
      releaseClaimedGift = async () => { await releaseGiftClaim(supabase, bookingId) }
    }

    let chargeCents = Math.max(0, amountInCents - giftAmountCents)

    // Stripe's minimum charge is $0.50. A card whose balance covers all but
    // a few cents would otherwise hand Stripe an unchargeable amount and
    // dead-end the checkout with the balance still reserved. MAPL absorbs
    // the remainder (at most 49 cents) and the booking completes as fully
    // covered.
    if (giftAmountCents > 0 && chargeCents > 0 && chargeCents < 50) {
      console.warn('[checkout]', reqId, 'absorbing sub-minimum gift remainder', { chargeCents })
      chargeCents = 0
    }

    // 4c. Fully covered by the gift card: there is no card payment to take,
    //     so no PaymentIntent exists and no Stripe webhook will ever fire for
    //     this booking. Settle it here instead, using the same confirmation
    //     senders the webhook uses.
    if (giftAmountCents > 0 && chargeCents === 0) {
      // Paid, the card's value spent, the reward used and the code counted in one step
      // (gift_pay, migration 049): no webhook will ever finish what this leaves.
      const settled = await payWithGift(supabase, bookingId, {
        rewardId: pricing.rewardDiscount > 0 ? rewardId : null,
        coupon: coupon && pricing.couponDiscount > 0 ? { id: coupon.id, email: customerFields.email, amount: pricing.couponDiscount } : null,
      })
      if (settled.state === 'unknown') {
        // It may be paid. Handing the value back on that guess gave a guest
        // the trip and the money (Dec 21 2026); the next tap finds out.
        return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, bookingId, requestId: reqId }, { status: 503 })
      }
      if (settled.state === 'already') {
        // Losing the race does NOT mean the booking died. A guest who taps
        // twice on a fully covered cart sends two of THIS request, and the
        // other one has just settled it and sent the emails.
        console.warn('[checkout]', reqId, 'gift-covered settle lost to a concurrent settle of the same booking', { booking: bookingId })
        return NextResponse.json({ fullyCoveredByGift: true, alreadyPaid: true, bookingId, requestId: reqId })
      }
      if (settled.state === 'closed') {
        // Ended by a concurrent request between our insert and this. Spending
        // the gift here would be money gone for a trip nobody will run.
        await releaseGiftClaim(supabase, bookingId)
        if (releaseHeldReward) await releaseHeldReward()
        return NextResponse.json(
          { error: 'This booking can no longer be paid for. Please start a new one.', bookingId, requestId: reqId },
          { status: 409 },
        )
      }
      releaseClaimedGift = null
      if (settled.rewardUsed === false) {
        console.error('[checkout]', reqId, 'CRITICAL: gift-covered booking carried a reward another booking consumed', { booking: bookingId, reward: rewardId })
      }
      if (settled.coupon === 'over' || settled.coupon === 'no_coupon') {
        console.error('[checkout]', reqId, 'CRITICAL: gift-covered booking used a code past its limit, or one that is gone', { booking: bookingId, coupon: coupon?.code, said: settled.coupon })
      }

      // Its emails, its driver and its place on the office's calendar, which
      // the webhook does for a card payment (lib/gift-paid).
      await finishGiftPaid(supabase, bookingId, startedAt, `[checkout] ${reqId}`)

      return NextResponse.json({
        fullyCoveredByGift: true,
        bookingId,
        giftAmount: giftAmountCents / 100,
        requestId: reqId,
      })
    }

    // Never issue a second PaymentIntent for a booking that is already paid.
    // The row is selected as 'pending', but the webhook can flip it to 'paid'
    // in the window between that select and this point — a guest who pays and
    // then refreshes the checkout step is the ordinary way in. Without this
    // the route would mint a fresh intent against a settled booking and a
    // second confirmation would charge them twice for one trip. Send them to
    // the confirmation they have already earned instead.
    // Re-read the status NOW rather than trusting the giftState snapshot
    // taken before the gift work: a concurrent request for this same booking
    // can settle it fully by gift in that window, and a stale 'pending' here
    // would mint a payable intent against a booking that is already paid.
    const { data: statusNow, error: statusErr } = await readTwice(() => supabase
      .from('bookings').select('status').eq('id', bookingId).maybeSingle())
    if (statusErr) return unsure('whether this booking is paid', statusErr)
    const currentStatus = statusNow?.status ?? giftState?.status
    if (currentStatus && currentStatus !== 'pending') {
      const settled = currentStatus === 'paid'
      console.warn('[checkout]', reqId, 'checkout re-entered on a non-pending booking', {
        booking: bookingId, status: currentStatus,
      })
      // A dead booking (canceled, refunded) can never consume the reward it
      // reserved; hand the reservation back now instead of waiting for a
      // takeover. A PAID booking's reward belongs to the webhook's consume.
      // Release the hold whenever THIS request took it, settled or not. A
      // hold taken FRESH after the booking was already paid cannot be the
      // reward backing that charge (the webhook consumed that one, and a
      // pre-existing hold would have matched the OWN arm, leaving nothing
      // armed); left alone it sat 'reserved' on a paid booking with no
      // release path at all. releaseRewardReservation only touches a row
      // still 'reserved' by this booking, so a consumed reward is untouched.
      if (releaseHeldReward) await releaseHeldReward()
      // The gift value THIS request just debited goes back as well: a dead
      // booking has no intent, so no canceled webhook will ever do it.
      if (!settled && releaseClaimedGift) await releaseClaimedGift()
      return NextResponse.json(
        settled
          ? { alreadyPaid: true, bookingId, requestId: reqId }
          : {
              error: 'This booking can no longer be paid for. Please start a new one.',
              bookingId,
              requestId: reqId,
            },
        { status: settled ? 200 : 409 },
      )
    }

    // 5. Reuse an in-flight PaymentIntent if there is one and it's reusable.
    const bookingRow = giftState

    // True once the attached intent is PROVEN dead (canceled or gone at
    // Stripe), so the post-attach tripwire below knows a re-mint over it is
    // routine rather than an invariant break worth an error log.
    let replacedPiProvenDead = false

    if (bookingRow?.stripe_payment_id) {
      try {
        const existingPi = await stripe.paymentIntents.retrieve(bookingRow.stripe_payment_id)

        // Stripe is the arbiter here, not the booking row.
        //
        // The alreadyPaid guard above reads bookings.status, which only the
        // webhook flips. Between the guest confirming payment and that webhook
        // landing, the row still says 'pending' while the intent is already
        // `processing` or `succeeded`. A refresh in that window fell straight
        // past the reuse test (those statuses are deliberately not reusable)
        // and minted a SECOND intent against the same booking, which the guest
        // could then pay: one trip, charged twice.
        if (existingPi.status === 'succeeded' || existingPi.status === 'requires_capture') {
          console.warn('[checkout]', reqId, 'existing PI is already settled, refusing a second intent', {
            booking: bookingId, pi: existingPi.id, status: existingPi.status,
          })
          return NextResponse.json({ alreadyPaid: true, bookingId, requestId: reqId })
        }
        if (existingPi.status === 'processing') {
          return NextResponse.json(
            {
              paymentProcessing: true,
              bookingId,
              error: 'Your payment is still being confirmed. Give it a moment, we will email your confirmation as soon as it clears.',
              requestId: reqId,
            },
            { status: 409 },
          )
        }
        if (existingPi.status === 'canceled') replacedPiProvenDead = true

        if (PI_REUSABLE_STATUSES.includes(existingPi.status)) {
          // Resize in place when the cart changed, and re-point the intent's
          // reward_id at the reward THIS request reserved. The webhook
          // consumes whatever reward the intent names, so a reused intent
          // still naming an earlier reward would consume that one (leaving
          // the reserved one stranded), or consume a reward the guest has
          // since declined while paying full price. '' deletes the key.
          const wantReward = rewardId && pricing.rewardDiscount > 0 ? rewardId : null
          const hadReward =
            typeof existingPi.metadata?.reward_id === 'string' && existingPi.metadata.reward_id
              ? existingPi.metadata.reward_id
              : null
          let reusable = true
          if (existingPi.amount !== chargeCents || hadReward !== wantReward) {
            try {
              await stripe.paymentIntents.update(existingPi.id, {
                amount: chargeCents,
                metadata: { reward_id: wantReward ?? '' },
              })
            } catch (err) {
              // A failed resize must not hand back the old secret (the guest
              // would pay an amount the summary no longer shows) — but
              // minting on faith is worse. Stripe rejects amount updates
              // exactly when the intent has moved on (guest mid-3DS or
              // confirming in another tab), and the post-mint best-effort
              // cancel cannot kill a settling intent: one trip, two payable
              // intents. Prove the old intent dead FIRST; mint only on proof.
              console.warn('[checkout]', reqId, 'PI update failed, proving the old intent dead before minting', err)
              try {
                await stripe.paymentIntents.cancel(existingPi.id, { cancellation_reason: 'duplicate' })
                reusable = false // provably dead, safe to mint the replacement
                replacedPiProvenDead = true
              } catch {
                // Cancel is rejected precisely when the intent is settling or
                // settled. Re-read it once and route on the truth.
                let live: Stripe.PaymentIntent | null = null
                try {
                  live = await stripe.paymentIntents.retrieve(existingPi.id)
                } catch {
                  /* unreadable → fall through to the 503 below */
                }
                if (live?.status === 'canceled') {
                  reusable = false
                  replacedPiProvenDead = true
                } else if (live?.status === 'succeeded' || live?.status === 'requires_capture') {
                  return NextResponse.json({ alreadyPaid: true, bookingId, requestId: reqId })
                } else if (live?.status === 'processing') {
                  return NextResponse.json(
                    {
                      paymentProcessing: true,
                      bookingId,
                      error: 'Your payment is still being confirmed. Give it a moment, we will email your confirmation as soon as it clears.',
                      requestId: reqId,
                    },
                    { status: 409 },
                  )
                } else {
                  // Same retryable exit as the retrieve-failure branch: the
                  // reward hold and gift claim stay with this pending row.
                  return NextResponse.json(
                    { error: 'Could not confirm your payment state just now. Please try again in a moment.', bookingId, requestId: reqId },
                    { status: 503 },
                  )
                }
              }
            }
          }
          if (reusable) {
            return NextResponse.json({
              clientSecret: existingPi.client_secret,
              bookingId,
              giftAmount: giftAmountCents / 100,
              couponDiscount: pricing.couponDiscount,
              amountDue: chargeCents / 100,
              requestId: reqId,
            })
          }
        }
      } catch (err) {
        // Fall through to minting ONLY when Stripe definitively reports the
        // intent gone (audit 2026-08-22). Any other retrieve failure is a
        // network/API fault: the succeeded/processing guards above never ran,
        // so the attached intent may be settling, and the best-effort cancel
        // below cannot kill a settling intent — minting here handed the guest
        // a second payable clientSecret for one trip. Same principle as
        // cancelPaymentIntent in lib/gift-redemption.ts: could not prove the
        // payment is dead, so treat it as still live and let the guest retry.
        const gone = err instanceof Stripe.errors.StripeError && err.code === 'resource_missing'
        if (!gone) {
          console.error('[checkout]', reqId, 'stale PI retrieve failed, refusing to mint a replacement', err)
          // Retryable, not terminal, so the reward hold and gift claim stay
          // with this pending row: its attached intent is exactly what the
          // webhook and the stale sweep own, and the retry re-enters here.
          return NextResponse.json(
            { error: 'Could not confirm your payment state just now. Please try again in a moment.', bookingId, requestId: reqId },
            { status: 503 },
          )
        }
        console.warn('[checkout]', reqId, 'attached PI no longer exists at Stripe, minting a replacement', bookingRow.stripe_payment_id)
        replacedPiProvenDead = true
      }
    }

    // 6. Create the PaymentIntent. A double-clicked identical request lands on
    //    the same pending row and so receives the same one (lib/mint-intent).
    const piParams: Stripe.PaymentIntentCreateParams = {
      amount: chargeCents,
      currency: 'usd',
      automatic_payment_methods: { enabled: true },
      // The family's sites may share one Stripe account, so
      // every intent says which site and which booking it is for, in the
      // Dashboard and in a refund made there by hand (lib/payment-labels).
      description: bookingPaymentDescription(bookingId),
      // "MAPL TOURS* BAHAMAS" on the guest's card statement (lib/payment-labels).
      statement_descriptor_suffix: STATEMENT_SUFFIX,
      metadata: {
        site: PAYMENT_SITE,
        booking_id: bookingId,
        booking_type: 'tour',
        item_count: String(pricing.lines.length),
        ...(giftAmountCents > 0 ? { gift_card_amount: String(giftAmountCents / 100) } : {}),
        // The webhook flips this reward to 'used' on payment success
        // (idempotent), so a 3DS/redirect flow that never runs the
        // client-side consume still can't double-spend the reward.
        ...(rewardId && pricing.rewardDiscount > 0 ? { reward_id: rewardId } : {}),
        // The webhook counts the coupon on payment success, keyed on this.
        ...(coupon && pricing.couponDiscount > 0
          ? { coupon_id: coupon.id, coupon_code: coupon.code, coupon_discount: String(pricing.couponDiscount) }
          : {}),
        summary: pricing.lines
          .map((l) => `${l.experience.title.slice(0, 30)}|${l.travelers}x$${l.pricePerPerson}`)
          .join(', ')
          .slice(0, 490),
      },
      // Intentionally no `receipt_email`, Stripe would otherwise send
      // its own receipt and customers would receive two emails. Our
      // BookingConfirmed template (sent from the webhook) is the only
      // confirmation we want them to get.
    }
    // One live intent per booking row, written onto it only while it still
    // waits to be paid and carries what was read above (lib/mint-intent): a
    // double tap gets the same one, a dead one is never handed out, and a
    // payment nobody can write down is ended, never shown to the guest.
    const made = await makePayable(supabase, stripe, piParams, { bookingId: bookingId, replaces: giftState?.stripe_payment_id, log: `[checkout] ${reqId}` })

    // 7. Not ready to be paid. What this order holds (its gift value, its reward)
    //    stays with it for the next tap, and is let go only when it has ended.
    if (made.state === 'paid') return NextResponse.json({ alreadyPaid: true, bookingId, requestId: reqId })
    if (made.state === 'again') return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, bookingId, requestId: reqId }, { status: 503 })
    if (made.state === 'ended') {
      if (releaseClaimedGift) await releaseClaimedGift()
      if (releaseHeldReward) await releaseHeldReward()
      return NextResponse.json(
        { error: 'This booking can no longer be paid for. Please start a new one.', bookingId, requestId: reqId },
        { status: 409 },
      )
    }
    const paymentIntent = made.intent

    // A replaced PaymentIntent must not stay payable: two live intents for
    // one booking means two tabs can each complete a different charge for the
    // same trip. Skipped when the reuse step already PROVED the old intent
    // dead — cancelling a canceled/gone intent always throws, and logging
    // that on every routine re-mint would bury the one log line that matters.
    const replacedPi = giftState?.stripe_payment_id
    if (replacedPi && replacedPi !== paymentIntent.id && !replacedPiProvenDead) {
      try {
        await stripe.paymentIntents.cancel(replacedPi, { cancellation_reason: 'duplicate' })
      } catch (cancelErr) {
        // Terminal or gone is fine — but a PROCESSING intent cannot be
        // canceled and will settle alongside the fresh one. The resize-
        // failure branch above proves the old intent dead before minting, so
        // reaching here with a live intent should be impossible; log loudly
        // rather than swallow, so ops sees it if that invariant ever breaks.
        console.error('[checkout]', reqId, 'replaced PI cancel failed — verify it is not settling', { pi: replacedPi, err: cancelErr })
      }
    }

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      bookingId,
      giftAmount: giftAmountCents / 100,
      couponDiscount: pricing.couponDiscount,
      amountDue: chargeCents / 100,
      requestId: reqId,
    })
  } catch (err) {
    if (err instanceof PricingError) {
      console.warn('[checkout]', reqId, err.code, err.detail)
      return NextResponse.json(
        { error: err.code === 'amount_mismatch' ? 'Cart total mismatch, please reload and try again' : err.detail, requestId: reqId },
        { status: 400 },
      )
    }
    if (err instanceof SchemaNotReadyError) {
      console.error('[checkout]', reqId, 'schema not ready', err.missing)
      return NextResponse.json(
        { error: 'Booking system not yet configured. Try again in a moment.', requestId: reqId },
        { status: 503 },
      )
    }
    // Never leak the raw internal error (Postgres/Stripe column/constraint
    // names) to the browser, log it, return a generic message + the
    // requestId the user can quote to support.
    const message = err instanceof Error ? err.message : 'Internal server error'
    console.error('[checkout]', reqId, 'create failed', message)
    if (releaseHeldReward) await releaseHeldReward().catch(() => {})
    if (releaseClaimedGift) await releaseClaimedGift().catch(() => {})
    return NextResponse.json(
      { error: 'Something went wrong creating your booking. Please try again.', bookingId: bookingIdOut ?? undefined, requestId: reqId },
      { status: 500 },
    )
  }
}
