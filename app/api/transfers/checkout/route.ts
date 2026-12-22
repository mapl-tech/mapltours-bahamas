import { airportLabel } from '@/lib/airports'
import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import crypto from 'crypto'
import { createServiceClient } from '@/lib/supabase/service'
import {
  getDestination,
  getTransferPrice,
  driverCost,
  MAX_TRANSFER_PASSENGERS,
  type TransferTripType,
} from '@/lib/airport-transfers'
import { areTransferLegsBookable, LEAD_TIME_MESSAGE } from '@/lib/booking-window'
import { planTransferLegs } from '@/lib/transfer-legs'
import { discardOrder, openOrder, writeOrderLines } from '@/lib/open-order'
import { abortPendingBooking } from '@/lib/booking-abort'
import { assertCheckoutSchema, SchemaNotReadyError } from '@/lib/checkout-schema'
import { claimGiftCard, payWithGift, releaseGiftClaim, unmarkGiftCard } from '@/lib/gift-redemption'
import { dropCheckout, retireEarlier, standsInTheWay } from '@/lib/retire-booking'
import { normalizeGiftCode } from '@/lib/gift-cards'
import type { CouponRow } from '@/lib/coupons'
import { resolveCoupon } from '@/lib/coupon-lookup'
import { finishGiftPaid } from '@/lib/gift-paid'
import { readTwice } from '@/lib/read-twice'
import { rateLimit, getIp } from '@/lib/rate-limit'
import { sanitizeAttribution } from '@/lib/attribution'
import { hashTransferCart as hashCart } from '@/lib/transfer-cart-hash'
import { withConfirmProof } from '@/lib/confirm-proof-server'
import { departureFlightRecord, storedLegTime } from '@/lib/ride-times'
import { verifyPlaceForRide, type VerifiedPlace } from '@/lib/unlisted-place-server'
import { paymentsReady, missingForPayments, paymentsNotReadyBody } from '@/lib/payments-ready'
import { PAYMENT_STATE_UNKNOWN, giftSettledTrip, namedBooking, rideTripLine, settledByThisGift, unheardBookings, type NamedBooking } from '@/lib/already-paid'
import { isUuid } from '@/lib/uuid'
import { makePayable } from '@/lib/mint-intent'
import { PAYMENT_SITE, STATEMENT_SUFFIX, bookingPaymentDescription } from '@/lib/payment-labels'

/**
 * Transfers checkout, sibling of /api/checkout, with the same hardening:
 *   • Server-side pricing (rates and margin from lib/airport-transfers)
 *   • Atomic idempotency via the unique partial index on bookings
 *   • Verified PI attach
 *   • Schema guard
 *
 * Adversarial-review fixes:
 *   • body.amount is no longer trusted; we recompute the grand total
 *     from the rate table and use that for the PaymentIntent.
 *   • The select-then-insert race is replaced with a try-insert /
 *     catch-23505 / refresh path against the unique partial index.
 *   • PI attach is verified, if it can't be persisted, the request
 *     fails closed.
 */

const round2 = (n: number) => Math.round(n * 100) / 100

export const runtime = 'nodejs'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)

interface TransferItemIn {
  destinationId: string
  tripType: TransferTripType
  passengers: number
  /** True when the ride starts at the airport. Absent on old carts. */
  fromAirport?: boolean
  arrivalAt?: string
  arrivalFlight?: string
  departureAt?: string
  departureFlight?: string
  /**
   * When the flight home departs, as the guest gave it (lib/ride-times).
   * Informational and untrusted: never priced, hashed, sent to Stripe or used
   * to refuse anything; stored only when it fits the pickup this request books.
   */
  departureFlightAt?: unknown
  /**
   * A place not on the rate card, priced as the hotel `destinationId` names:
   * exactly `{ token }`, as /api/places/quote signed it. Never priced from:
   * the fare is the hotel's. Verified below (lib/unlisted-place-server), and
   * a ride carrying one that does not verify books nothing.
   */
  place?: unknown
}

interface CheckoutBody {
  amount: number
  items: TransferItemIn[]
  /** Gift card code applied at checkout, if any. */
  giftCode?: string
  /** Coupon code applied at checkout, if any. A price reduction, never tender. */
  couponCode?: string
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
    specialRequests?: string
  }
  breakdown?: {
    subtotal?: number
    fee?: number
  }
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
  // A gift claim THIS request debited: non-null from the claim until the
  // value is spent (gift-covered settle) or an intent is attached that the
  // webhook/sweep will own. Every failure exit in between hands the balance
  // back, including the catch-all, which used to strand it on a pending row
  // with no intent (nothing ever cancels that) until the 30-minute sweep.
  let releaseClaimedGift: (() => Promise<void>) | null = null
  let bookingIdOut: string | null = null
  try {
    reqId = crypto.randomBytes(6).toString('hex')

    // First, before any row or intent (Dec 12 2026): a deployment that cannot
    // confirm a payment or send the confirmation takes no money, and says how
    // to book instead (lib/payments-ready). The AI assistants' payment tool
    // books through this route, so it is held here too.
    if (!paymentsReady()) {
      console.error('[transfers/checkout]', reqId, 'taking no payment, missing:', missingForPayments().join(', '))
      return NextResponse.json({ ...paymentsNotReadyBody(), requestId: reqId }, { status: 503 })
    }

    if (rateLimit(getIp(request), { windowMs: 60_000, max: 10, bucket: 'transfers-checkout' })) {
      return NextResponse.json(
        { error: 'Too many checkout attempts, please wait a moment and try again.' },
        { status: 429 },
      )
    }

    const body = (await request.json()) as CheckoutBody
    if (!body.items?.length) {
      return NextResponse.json({ error: 'No transfers selected' }, { status: 400 })
    }
    // One transfer per booking. The client enforces this too, but a transfer
    // reserves a specific vehicle and driver against a specific flight, so a
    // multi-line cart reaching here would dispatch one booking for two rides.
    // Fail closed rather than half-fulfil it.
    if (body.items.length > 1) {
      return NextResponse.json(
        { error: 'We book one transfer at a time. Please book the second separately.' },
        { status: 400 },
      )
    }

    // 0. One ride is paid for once (lib/already-paid, Dec 17 2026), as on the
    //    tour route: a page that names a booking of its own that is already
    //    PAID never heard Stripe say so. It is shown that confirmation, and
    //    nothing is priced or minted. Before the codes, because the first
    //    payment has used up a one-use code.
    const named = { id: body.supersedeBookingId, kind: 'transfer' as const, email: body.customer?.email }
    // First the orders it sent and never heard about, whatever they were.
    const unheard = await unheardBookings(createServiceClient(), { names: body.unheard, kind: 'transfer' })
    let earlier: NamedBooking = unheard
    if (earlier.state === 'open') earlier = await namedBooking(createServiceClient(), request, named)
    if (earlier.state === 'paid') {
      console.warn('[transfers/checkout]', reqId, 'the page has already paid, showing its confirmation', { booking: earlier.bookingId })
      return NextResponse.json({ alreadyPaid: true, bookingId: earlier.bookingId, requestId: reqId })
    }
    if (earlier.state === 'unreadable') {
      return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, requestId: reqId }, { status: 503 })
    }

    // 1. Server-side pricing: validate every line and rebuild the total.
    let subtotal = 0
    let total = 0
    interface PricedRow {
      input: TransferItemIn
      destination: ReturnType<typeof getDestination>
      price: number
      /** The verified place the driver goes to, when it is not the hotel itself. */
      place: VerifiedPlace | null
    }
    const priced: PricedRow[] = []
    for (const item of body.items) {
      // Exactly one end of a transfer is the airport, and `destinationId` names
      // the OTHER end: a hotel, a villa or the cruise port. The UI derives one side from the
      // other so a resort-to-resort or airport-to-airport pair cannot be
      // built, and this is the model-level backstop for the same rule.
      // Checked before the generic lookup so the guest gets a sentence rather
      // than "Unknown destination: __nas__".
      if (item.destinationId.startsWith('__')) {
        return NextResponse.json(
          { error: 'A transfer runs between the airport and a hotel. Please pick one of each.', requestId: reqId },
          { status: 400 },
        )
      }
      const dest = getDestination(item.destinationId)
      // Pax parses BEFORE pricing: parties of 5+ price per person, so the
      // server-computed price (margin and fees included via
      // getTransferPrice) must see the real party size.
      const pax = Math.round(item.passengers)
      if (!Number.isFinite(pax) || pax < 1 || pax > MAX_TRANSFER_PASSENGERS) {
        return NextResponse.json(
          { error: `Passengers must be between 1 and ${MAX_TRANSFER_PASSENGERS}.` },
          { status: 400 },
        )
      }
      const price = getTransferPrice(item.destinationId, item.tripType, pax)
      if (!dest || price === null) {
        return NextResponse.json(
          { error: `Unknown destination: ${item.destinationId}` },
          { status: 400 },
        )
      }
      // A place not on the rate card rides as the hotel it is priced as. The
      // fare above is that hotel's, untouched; the place only says where the
      // driver goes. It must prove itself (our signature, unexpired, and the
      // nearest hotel to it IS this one), or nothing is booked: a ride stored
      // as the hotel when the guest is at their villa sends the driver to the
      // wrong door.
      let place: VerifiedPlace | null = null
      if (item.place !== undefined) {
        const checked = verifyPlaceForRide(item.place, item.destinationId, Date.now())
        if (!checked.ok) {
          return NextResponse.json(
            { error: checked.message, placeStale: true, requestId: reqId },
            { status: 400 },
          )
        }
        place = checked.place
      }
      // Flight numbers are REQUIRED for every leg the booking has: the
      // flight tracker, the day-of email's promises, and the driver's
      // timing all depend on them. Deliberately permissive shape check
      // (guests type "AA1234", "vs165", or just "521"): non-empty, at
      // least one digit, at most 10 chars.
      const flightOk = (v: string | undefined | null) => {
        const t = (v ?? '').trim()
        return t.length >= 2 && t.length <= 10 && /\d/.test(t)
      }
      // Which legs this booking actually has, derived from the STATED
      // direction (the full rationale, including the legacy-cart inference,
      // lives with the derivation in lib/transfer-legs.ts).
      const { hasArrivalLeg, hasDepartureLeg, strayLeg } = planTransferLegs(item)
      // A leg the stated direction says does not exist must not arrive on
      // the wire at all. itemRows below persists the leg columns verbatim,
      // and every downstream consumer (dispatch, the day-of email, the
      // driver board) treats "timestamp set" as "leg exists" — so a one_way
      // payload smuggling the other leg's timestamp and flight booked a
      // phantom second ride: two legs dispatched and day-of-emailed, one
      // priced, paid, and payout-split. Reject rather than silently strip,
      // the same posture as the '__' destination backstop above: the client
      // never produces this shape, so it is a stale or crafted payload and
      // must learn so (audit 2026-08-22).
      if (strayLeg === 'arrival') {
        return NextResponse.json(
          { error: 'This one-way transfer runs to the airport, so it has no arrival pickup. Remove the arrival details or book a round trip.', requestId: reqId },
          { status: 400 },
        )
      }
      if (strayLeg === 'departure') {
        return NextResponse.json(
          { error: 'This one-way transfer runs from the airport, so it has no ride back. Remove the departure details or book a round trip.', requestId: reqId },
          { status: 400 },
        )
      }
      // Every leg this booking HAS must say when it happens. The flight
      // number alone cannot stand in for the timestamp: dispatch, the
      // lead-time gate, the refund service-start rule and the day-of email
      // all read the timestamp column.
      if (hasArrivalLeg && !item.arrivalAt) {
        return NextResponse.json(
          { error: 'Please add your arrival date and time so we can meet your flight.', requestId: reqId },
          { status: 400 },
        )
      }
      if (hasDepartureLeg && !item.departureAt) {
        return NextResponse.json(
          { error: 'Please add your hotel pickup date and time for the ride to the airport.', requestId: reqId },
          { status: 400 },
        )
      }
      if (hasArrivalLeg && !flightOk(item.arrivalFlight)) {
        return NextResponse.json(
          { error: 'Please add your arrival flight number (e.g. AA1234). We use it to track your flight and time your pickup.', requestId: reqId },
          { status: 400 },
        )
      }
      if (hasDepartureLeg && !flightOk(item.departureFlight)) {
        return NextResponse.json(
          { error: 'Please add your departure flight number (e.g. AA4321). We use it to time your hotel pickup.', requestId: reqId },
          { status: 400 },
        )
      }

      // 12-hour lead time on every scheduled leg. Exact here, because
      // transfers store real pickup timestamps. Subsumes the old past-date
      // check: a pickup already gone is inside the window by definition.
      if (!areTransferLegsBookable({ arrivalAt: item.arrivalAt, departureAt: item.departureAt })) {
        return NextResponse.json(
          { error: LEAD_TIME_MESSAGE, requestId: reqId },
          { status: 400 },
        )
      }
      // Round-trip departure must be strictly after arrival.
      if (
        item.tripType === 'round_trip' &&
        item.arrivalAt &&
        item.departureAt &&
        new Date(item.departureAt).getTime() <= new Date(item.arrivalAt).getTime()
      ) {
        return NextResponse.json(
          { error: 'Departure must be after arrival.', requestId: reqId },
          { status: 400 },
        )
      }
      priced.push({ input: { ...item, passengers: pax }, destination: dest, price, place })
      // `price` is the ALL-IN price the customer pays; `subtotal` tracks what
      // the driver is owed, so the split stored on the booking stays
      // supplier-cost vs MAPL-margin.
      subtotal += driverCost(item.destinationId, item.tripType, pax) ?? 0
      total += price
    }

    // Customers see one all-in price; MAPL's margin is whatever is left after
    // the driver's cost (it covers the markup and card processing).
    const fee = round2(total - subtotal)
    let amountInCents = Math.round(total * 100)
    if (amountInCents < 50) {
      return NextResponse.json({ error: 'Amount must be at least $0.50' }, { status: 400 })
    }

    // The client derives its total from the same pure rate table, so any
    // disagreement means a stale cart or tampering. A $1 tolerance used to let
    // a retired fare through and charge a different amount than the page
    // displayed, so this now matches to the cent.
    const claimed = Number(body.amount)
    if (Number.isFinite(claimed) && Math.abs(claimed - total) > 0.01) {
      console.warn('[transfers/checkout]', reqId, 'amount mismatch', { claimed, total })
      return NextResponse.json(
        { error: 'Cart total mismatch, please reload and try again', requestId: reqId },
        { status: 400 },
      )
    }

    const supabase = createServiceClient()
    const schemaFeatures = await assertCheckoutSchema(supabase)

    // 1a. The same question for a ride a gift card has just paid for in full:
    //     it had no booking to name, so it is found by the card and the ride
    //     (lib/already-paid giftSettledTrip). Here, not at step 0, because the
    //     place it goes to is known once the line is checked; still before the
    //     codes, which the first booking may have used up.
    /** A ride's times as the booking stores them: the guest's wall clock, never read in the server's own time zone (lib/ride-times storedLegTime). */
    const storedTimes = (p: PricedRow) => ({
      arrivalAt: p.input.arrivalAt ? storedLegTime(p.input.arrivalAt) : null,
      departureAt: p.input.departureAt ? storedLegTime(p.input.departureAt) : null,
    })
    const giftTrip = {
      code: body.giftCode,
      kind: 'transfer' as const,
      trip: priced.map((p) => rideTripLine({
        place: p.place?.label ?? p.destination!.name,
        tripType: p.input.tripType,
        passengers: p.input.passengers,
        ...storedTimes(p),
      })),
    }
    const covered = await giftSettledTrip(supabase, giftTrip)
    if (covered.state === 'paid') {
      console.warn('[transfers/checkout]', reqId, 'this gift card has just paid for this ride, showing its confirmation', { booking: covered.bookingId })
      return NextResponse.json({ alreadyPaid: true, bookingId: covered.bookingId, requestId: reqId })
    }
    if (covered.state === 'unreadable') {
      return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, requestId: reqId }, { status: 503 })
    }

    // 1b. Coupon: looked up and checked server-side against the all-in
    //     fare, AFTER the amount assertion (the client keeps claiming the
    //     pre-coupon fare) and BEFORE the gift card (a gift is drawn against
    //     what is owed after the code). A price reduction, never tender:
    //     total_paid becomes net of it; `subtotal`, the driver's payout, is
    //     never touched, and the discount is capped at MAPL's margin so it
    //     cannot reach the driver's rate. Nothing is reserved here; the code
    //     is counted when the booking is paid.
    let coupon: CouponRow | null = null
    let couponDiscountCents = 0
    if (body.couponCode) {
      const r = await resolveCoupon(supabase, {
        code: body.couponCode,
        baseCents: amountInCents,
        email: body.customer?.email,
        bookingType: 'transfer',
        marginCents: Math.max(0, Math.round(fee * 100)),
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
      couponDiscountCents = r.check.discountCents
      amountInCents = r.check.chargeCents
      total = amountInCents / 100
    }
    const couponDiscount = couponDiscountCents / 100

    const c = body.customer ?? {}
    // The place a ride goes to is part of what is bought, so it is part of the
    // cart's identity: from the VERIFIED place only (a `placeId` the request
    // itself carries is overwritten), and absent on every other ride, whose
    // hash is exactly what it always was.
    const cartHash = hashCart(
      body.items.map((it, i) => ({ ...it, placeId: priced[i]?.place?.id })),
      amountInCents, c.email ?? '', normalizeGiftCode(body.giftCode ?? '') ?? '', coupon?.code ?? '',
    )

    const customerFields = {
      first_name: (c.firstName ?? '').slice(0, 80),
      last_name: (c.lastName ?? '').slice(0, 80),
      // Normalized once at the boundary. Stored raw, ' Alex@Gmail.com' and
      // 'alex@gmail.com' were different guests to the cart hash and to the
      // supersede check, though every mailbox treats them as one.
      email: (c.email ?? '').trim().toLowerCase().slice(0, 200),
      phone: c.phone ? c.phone.slice(0, 40) : null,
      country: c.country ? c.country.slice(0, 80) : null,
      special_requests: c.specialRequests ? c.specialRequests.slice(0, 2000) : null,
    } as const

    // Same boundary rule as the tour route: the confirmation, the day-of
    // email and the driver dispatch all ride on this address, so a blank or
    // junk email must never reach a payable booking.
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerFields.email)) {
      return NextResponse.json(
        { error: 'A valid email address is required, your confirmation is sent there.', requestId: reqId },
        { status: 400 },
      )
    }

    // ONE transfer per booking. The entire dispatch model is keyed to a single
    // leg pair: firstLeg() reads booking_items[0], the driver columns live on
    // the booking row, and the day-of stamps are 'dayof_arrival_sent' /
    // 'dayof_departure_sent' with no item dimension. A two-transfer booking
    // therefore took the money for both and dispatched only the first — the
    // second guest stands at the airport with no driver and no day-of email, while
    // the driver payout covers the whole subtotal.
    //
    // Refused at the boundary rather than reshaping dispatch, because taking
    // money for a ride nobody is scheduled to drive is the failure that
    // actually costs a guest their trip. Booking them one at a time works.
    if (priced.length > 1) {
      console.warn('[transfers/checkout]', reqId, 'refused multi-transfer cart', { count: priced.length })
      return NextResponse.json(
        {
          error: 'Please book one transfer at a time so we can assign a driver to each. Remove the extra transfer and book it separately.',
          requestId: reqId,
        },
        { status: 400 },
      )
    }

    // Surface the transfer route on the booking ROW itself (pickup/dropoff),
    // not only inside booking_items, so the ops/bookings table reads
    // airport↔hotel at a glance instead of showing blank pickup/dropoff.
    // Round-trip and arrival legs read airport→hotel; a departure-only
    // one-way reverses to hotel→airport. Each ride names its own airport.
    const cartAirports = Array.from(new Set(priced.map((p) => p.destination!.airport)))
    const AIRPORT_LABEL = cartAirports.length === 1 ? airportLabel(cartAirports[0]) : cartAirports.join(' + ')
    const transferRoute = (() => {
      if (priced.length !== 1) {
        return {
          pickup: AIRPORT_LABEL,
          dropoff: priced.map((p) => p.destination!.name).join(' + ').slice(0, 200),
        }
      }
      const p = priced[0]
      // Where the driver goes: the guest's own place when it is not on the
      // rate card (priced as the hotel), else the hotel.
      const hotel = p.place?.label ?? p.destination!.name
      // The guest now states the direction at quote time. Fall back to the
      // old inference (a one-way with no arrival details must be a departure)
      // only for carts persisted before the field existed.
      const stated = (p.input as { fromAirport?: boolean }).fromAirport
      const departureOnly =
        stated === undefined
          ? p.input.tripType === 'one_way' && !p.input.arrivalAt && !p.input.arrivalFlight
          : p.input.tripType === 'one_way' && stated === false
      return departureOnly
        ? { pickup: hotel, dropoff: AIRPORT_LABEL }
        : { pickup: AIRPORT_LABEL, dropoff: hotel }
    })()

    const monetaryFields = {
      // Net of the coupon. `subtotal` is what the driver is paid, untouched;
      // `booking_fee` stays the gross margin so the receipt's lines add up,
      // and the coupon is its own line taken from that margin.
      total_paid: total,
      subtotal,
      booking_fee: fee,
      ...(schemaFeatures.hasCoupon
        ? { coupon_code: coupon?.code ?? null, coupon_discount: coupon ? couponDiscount : 0 }
        : {}),
      currency: 'usd',
    } as const

    // 2. The booking this order stands on: a new row, or the one waiting for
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
      console.warn('[transfers/checkout]', reqId, 'the page has moved on from this request, nothing done', { attempt })
      return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, requestId: reqId }, { status: 503 })
    }

    const opened = await openOrder(supabase, {
      kind: 'transfer', cartHash, log: `[transfers/checkout] ${reqId}`,
      fields: { ...customerFields, ...transferRoute, ...monetaryFields, ...attributionField, ...(attempt ? { attempt_id: attempt } : {}) },
    })
    if (opened.state === 'given_up') return movedOn()
    if (opened.state === 'paid') return NextResponse.json({ alreadyPaid: true, bookingId: opened.id, requestId: reqId })
    if (opened.state === 'failed') return NextResponse.json({ error: 'Could not create your booking. Please try again.', requestId: reqId }, { status: 500 })
    const bookingId = opened.id

    // 3. Persist line items (server-priced). Before anything of the guest's is
    //    ended or held below: a request the page has moved on from stops here.
    const itemRows = priced.map((p) => ({
      booking_id: bookingId,
      item_type: 'transfer' as const,
      experience_id: null,
      // A place not on the rate card is named everywhere the ride is
      // (title, destination, hotel): every email, the dispatch console, the
      // driver portal and the calendar read these, and must send the driver
      // to the guest's door, not to the hotel it is priced as. The hotel is
      // kept in `priced_as` below (migration 047).
      title:
        p.input.tripType === 'round_trip'
          ? `Airport transfer, ${p.place?.label ?? p.destination!.name} (round-trip)`
          : `Airport transfer, ${p.place?.label ?? p.destination!.name} (one-way)`,
      destination: p.place?.label ?? p.destination!.name,
      travelers: 1,
      date:
        p.input.arrivalAt?.slice(0, 10) ??
        p.input.departureAt?.slice(0, 10) ??
        new Date().toISOString().slice(0, 10),
      price_per_person: p.price,
      airport: p.destination!.airport,
      hotel: p.place?.label ?? p.destination!.name,
      zone: p.destination!.zone,
      trip_type: p.input.tripType,
      arrival_flight: p.input.arrivalFlight ?? null,
      arrival_at: storedTimes(p).arrivalAt,
      departure_flight: p.input.departureFlight ?? null,
      departure_at: storedTimes(p).departureAt,
      passengers: p.input.passengers,
      // The flight home as the guest gave it and the pickup we worked out from
      // it (migration 046), for the record only: dropped when it does not fit
      // the pickup above, and written from THIS request alone, so a reused
      // pending row never keeps an earlier request's value. The booked pickup
      // and landing are the database's own copies of departure_at / arrival_at.
      ...departureFlightRecord(p.input),
      // A place not on the rate card (migration 047): Google's id for it (the
      // driver's map opens on it), the hotel the fare was priced as, and how
      // far that is. Only on such a ride, so every other row is as it was.
      ...(p.place
        ? { place_id: p.place.id, priced_as: p.destination!.id, place_distance_m: p.place.distanceM }
        : {}),
    }))

    // Atomic delete + insert (migration 025). On a fresh row the delete half
    // is a no-op; on a reused row it replaces the two auto-committed
    // statements whose interleavings doubled or zeroed the item rows under a
    // still-payable intent (audit 2026-08-22).
    const lines = await writeOrderLines(supabase, { id: bookingId, rows: itemRows, attempt, log: `[transfers/checkout] ${reqId}` })
    if (lines === 'given_up') return movedOn()
    if (lines === 'paid') return NextResponse.json({ alreadyPaid: true, bookingId, requestId: reqId })
    // Without its number: the page would take it for its newest, and forget the one it has yet to end.
    if (lines === 'ended') return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, requestId: reqId }, { status: 503 })
    if (lines === 'failed') {
      if (!opened.reused) {
        // Only while it is still nobody's: a second tap may have found this row,
        // written its lines and had it paid for. Deleted by its number alone,
        // the payment that followed had no booking to belong to.
        await discardOrder(supabase, bookingId, attempt)
      } else {
        // A reused row left 'pending' here kept its attached PaymentIntent
        // payable while (on the legacy two-statement fallback) its items were
        // already gone: the guest could still pay from a mounted panel and
        // capture money for a transfer with no legs, no pickup, no flight —
        // the exact worst case the leg derivation above exists to prevent.
        // Kill the intent, hand back any reserved gift value, and drop the
        // row like the fresh-path compensation does, so the re-POST builds a
        // coherent fresh one. 'kept' means the row could not safely be killed
        // (settling intent, or a concurrent request owns it): leave it to its
        // owner, but say so loudly (audit 2026-08-22).
        const outcome = await abortPendingBooking(supabase, stripe.paymentIntents, bookingId, opened.paymentId, undefined, attempt)
        if (outcome === 'kept') {
          console.error('[transfers/checkout]', reqId, 'CRITICAL: reused row kept after items failure, verify its items and intent', {
            booking: bookingId, pi: opened.paymentId,
          })
        }
      }
      return NextResponse.json(
        { error: 'Could not persist transfer items', requestId: reqId },
        { status: 500 },
      )
    }

    // 3a. End the checkout this order replaces, and any declined one of this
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
        except: bookingId, named: body.supersedeBookingId, unheard: unheard.rows, cartHash, kind: 'transfer', email: customerFields.email, attempt, log: `[transfers/checkout] ${reqId}`,
      }), reqId)
      if (blocked) {
        // Nothing is to be paid for the row this request made.
        await dropCheckout(supabase, bookingId, attempt)
        return blocked
      }
    }
    // Everything of the guest's that stood in the way is ended: from here this is the booking the page knows.
    bookingIdOut = bookingId

    // 3b. Gift card. Same rules as the tour checkout: the balance comes off
    //     here, BEFORE the PaymentIntent is sized, because a card that lowered
    //     a charge without being debited first is free money. A reused pending
    //     row keeps its existing claim rather than debiting twice.
    // Not knowing what this booking holds is not the same as its holding
    // nothing. Each answer below decides what is charged, so one that does not
    // come takes no money, and lets go of nothing: the next tap finds this same
    // booking, its gift value and its payment as they are.
    const unsure = (what: string, error: { message: string }) => {
      console.error('[transfers/checkout]', reqId, 'could not be read, so nothing is charged', { booking: bookingId, what, error: error.message })
      return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, bookingId, requestId: reqId }, { status: 503 })
    }
    const { data: bookingRow, error: bookingRowErr } = await readTwice(() => supabase
      .from('bookings')
      .select('stripe_payment_id, gift_card_id, status')
      .eq('id', bookingId)
      .maybeSingle())
    if (bookingRowErr) return unsure('the booking', bookingRowErr)

    let giftAmountCents = 0
    let giftCardId: string | null = (bookingRow?.gift_card_id as string | null) ?? null

    if (giftCardId) {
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
          return NextResponse.json(
            { error: 'Could not refresh your gift card. Please try again.', bookingId, requestId: reqId },
            { status: 500 },
          )
        }
      }
    }
    if (!giftCardId && body.giftCode) {
      // Asked again before the card is touched (1a), as on the tour route.
      const settled = await giftSettledTrip(supabase, giftTrip)
      if (settled.state === 'unreadable') {
        return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, bookingId, requestId: reqId }, { status: 503 })
      }
      if (settled.state === 'paid') {
        if (settled.bookingId !== bookingId) {
          await dropCheckout(supabase, bookingId, attempt)
        }
        console.warn('[transfers/checkout]', reqId, 'this gift card has just paid for this ride, showing its confirmation', { booking: settled.bookingId })
        return NextResponse.json({ alreadyPaid: true, bookingId: settled.bookingId, requestId: reqId })
      }
      const claimed = await claimGiftCard(supabase, body.giftCode, amountInCents, bookingId)
      if (!claimed.ok && claimed.again) {
        // The database did not answer. The card is fine, so nothing is said
        // against it: `giftCode` would make the page drop the code and ask for
        // the full price. What may be held already answers the next tap.
        return NextResponse.json({ error: claimed.message, bookingId, requestId: reqId }, { status: 503 })
      }
      if (!claimed.ok) {
        // Look at the bookings before blaming the card, as the tour route
        // does: a twin of this request may have settled this very booking with
        // it, or this very order a moment ago, in a request whose answer the
        // guest's phone lost (lib/already-paid settledByThisGift).
        const { data: bkNow, error: bkErr } = await readTwice(() => supabase
          .from('bookings').select('status').eq('id', bookingId).maybeSingle())
        if (bkErr) return unsure('whether this booking is paid', bkErr)
        if (bkNow?.status === 'paid') {
          return NextResponse.json({ alreadyPaid: true, bookingId, requestId: reqId })
        }
        const settledBy = await settledByThisGift(supabase, { cartHash, kind: 'transfer' })
        if (settledBy.state === 'unreadable') return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, bookingId, requestId: reqId }, { status: 503 })
        if (settledBy.state === 'paid' && settledBy.bookingId !== bookingId) {
          await dropCheckout(supabase, bookingId, attempt)
          return NextResponse.json({ alreadyPaid: true, bookingId: settledBy.bookingId, requestId: reqId })
        }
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
      console.warn('[transfers/checkout]', reqId, 'absorbing sub-minimum gift remainder', { chargeCents })
      chargeCents = 0
    }

    // 3c. Fully covered: no card payment, so no PaymentIntent and no webhook
    //     will fire. Settle here using the same confirmation senders.
    if (giftAmountCents > 0 && chargeCents === 0) {
      // Paid, the card's value spent and the code counted in one step
      // (gift_pay, migration 049): no webhook will ever finish what this leaves.
      const settled = await payWithGift(supabase, bookingId, {
        coupon: coupon && couponDiscountCents > 0 ? { id: coupon.id, email: customerFields.email, amount: couponDiscount } : null,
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
        console.warn('[transfers/checkout]', reqId, 'gift-covered settle lost to a concurrent settle of the same booking', { booking: bookingId })
        return NextResponse.json({ fullyCoveredByGift: true, alreadyPaid: true, bookingId, requestId: reqId })
      }
      if (settled.state === 'closed') {
        // Ended by a concurrent request between our insert and this. Spending
        // the gift here would be money gone for a trip nobody will run.
        await releaseGiftClaim(supabase, bookingId)
        return NextResponse.json(
          { error: 'This booking can no longer be paid for. Please start a new one.', bookingId, requestId: reqId },
          { status: 409 },
        )
      }
      releaseClaimedGift = null
      if (settled.coupon === 'over' || settled.coupon === 'no_coupon') {
        console.error('[transfers/checkout]', reqId, 'CRITICAL: gift-covered booking used a code past its limit, or one that is gone', { booking: bookingId, coupon: coupon?.code, said: settled.coupon })
      }

      // Its emails, its driver and its place on the office's calendar, which
      // the webhook does for a card payment (lib/gift-paid).
      await finishGiftPaid(supabase, bookingId, startedAt, `[transfers/checkout] ${reqId}`)

      return NextResponse.json({
        fullyCoveredByGift: true,
        bookingId,
        giftAmount: giftAmountCents / 100,
        couponDiscount,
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
    // Re-read the status NOW rather than trusting the bookingRow snapshot
    // taken before the gift work: a concurrent request for this same booking
    // can settle it fully by gift in that window, and a stale 'pending' here
    // would mint a payable intent against a booking that is already paid.
    const { data: statusNow, error: statusErr } = await readTwice(() => supabase
      .from('bookings').select('status').eq('id', bookingId).maybeSingle())
    if (statusErr) return unsure('whether this booking is paid', statusErr)
    const currentStatus = statusNow?.status ?? bookingRow?.status
    if (currentStatus && currentStatus !== 'pending') {
      const settled = currentStatus === 'paid'
      console.warn('[transfers/checkout]', reqId, 'checkout re-entered on a non-pending booking', {
        booking: bookingId, status: currentStatus,
      })
      // A dead booking has no intent, so no canceled webhook will ever hand
      // back the gift value this request just debited. Do it here.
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

    // 4. Reuse an in-flight PI if possible.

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
          // Compare against what we intend to CHARGE (gross minus gift), not
          // the gross. Comparing to amountInCents let a gift card applied on
          // a retry silently reuse the full-price PI: the guest paid the
          // whole total while the card balance was already debited.
          let reusable = true
          if (existingPi.amount !== chargeCents) {
            try {
              await stripe.paymentIntents.update(existingPi.id, { amount: chargeCents })
            } catch (err) {
              // A failed resize must NOT hand back the old secret (the guest
              // would pay an amount the summary no longer shows) — but
              // minting on faith is worse. Stripe rejects amount updates
              // exactly when the intent has moved on (guest mid-3DS or
              // confirming in another tab), and the post-mint best-effort
              // cancel cannot kill a settling intent: one trip, two payable
              // intents. Prove the old intent dead FIRST; mint only on proof.
              console.warn('[transfers/checkout]', reqId, 'PI update failed, proving the old intent dead before minting', err)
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
                  // gift claim stays with this pending row.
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
              couponDiscount,
              amountDue: chargeCents / 100,
              requestId: reqId,
            })
          }
        }
      } catch (err) {
        // Fall through to minting ONLY when Stripe definitively reports the
        // intent gone (same hardening the tour route gained in the
        // 2026-08-22 audit). Any other retrieve failure is a network/API
        // fault: the succeeded/processing guards above never ran, so the
        // attached intent may be settling, and the best-effort cancel below
        // cannot kill a settling intent — minting here handed the guest a
        // second payable clientSecret for one trip.
        const gone = err instanceof Stripe.errors.StripeError && err.code === 'resource_missing'
        if (!gone) {
          console.error('[transfers/checkout]', reqId, 'stale PI retrieve failed, refusing to mint a replacement', err)
          // Retryable, not terminal, so the gift claim stays with this
          // pending row: its attached intent is exactly what the webhook and
          // the stale sweep own, and the retry re-enters here.
          return NextResponse.json(
            { error: 'Could not confirm your payment state just now. Please try again in a moment.', bookingId, requestId: reqId },
            { status: 503 },
          )
        }
        console.warn('[transfers/checkout]', reqId, 'attached PI no longer exists at Stripe, minting a replacement', bookingRow.stripe_payment_id)
        replacedPiProvenDead = true
      }
    }

    // 5. Create the PaymentIntent, one for the pending row (lib/mint-intent).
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
        booking_type: 'transfer',
        item_count: String(priced.length),
        ...(giftAmountCents > 0 ? { gift_card_amount: String(giftAmountCents / 100) } : {}),
        // The webhook counts the coupon on payment success, keyed on this.
        ...(coupon && couponDiscountCents > 0
          ? { coupon_id: coupon.id, coupon_code: coupon.code, coupon_discount: String(couponDiscount) }
          : {}),
        summary: priced
          // A guest's own place stays out of Stripe: the ride is named by the
          // hotel it is priced as.
          .map((p) => `${p.place ? `Near ${p.destination!.name}` : p.destination!.name}|${p.input.tripType}|${p.input.passengers}pax`)
          .join(', ')
          .slice(0, 490),
      },
      // Intentionally no `receipt_email`, TransferConfirmed (sent from
      // the webhook) is the only customer-facing receipt; Stripe's would
      // duplicate it.
    }
    // One live intent per booking row, written onto it only while it still
    // waits to be paid and carries what was read above (lib/mint-intent): a
    // double tap gets the same one, a dead one is never handed out, and a
    // payment nobody can write down is ended, never shown to the guest.
    const made = await makePayable(supabase, stripe, piParams, { bookingId: bookingId, replaces: bookingRow?.stripe_payment_id, log: `[transfers/checkout] ${reqId}` })

    // 6. Not ready to be paid. What this order holds (its gift value)
    //    stays with it for the next tap, and is let go only when it has ended.
    if (made.state === 'paid') return NextResponse.json({ alreadyPaid: true, bookingId, requestId: reqId })
    if (made.state === 'again') return NextResponse.json({ error: PAYMENT_STATE_UNKNOWN, bookingId, requestId: reqId }, { status: 503 })
    if (made.state === 'ended') {
      if (releaseClaimedGift) await releaseClaimedGift()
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
    const replacedPi = bookingRow?.stripe_payment_id
    if (replacedPi && replacedPi !== paymentIntent.id && !replacedPiProvenDead) {
      try {
        await stripe.paymentIntents.cancel(replacedPi, { cancellation_reason: 'duplicate' })
      } catch (cancelErr) {
        // Terminal or gone is fine — but a PROCESSING intent cannot be
        // canceled and will settle alongside the fresh one. The resize-
        // failure branch above proves the old intent dead before minting, so
        // reaching here with a live intent should be impossible; log loudly
        // rather than swallow, so ops sees it if that invariant ever breaks.
        console.error('[transfers/checkout]', reqId, 'replaced PI cancel failed — verify it is not settling', { pi: replacedPi, err: cancelErr })
      }
    }

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      bookingId,
      giftAmount: giftAmountCents / 100,
      couponDiscount,
      amountDue: chargeCents / 100,
      requestId: reqId,
    })
  } catch (err) {
    if (err instanceof SchemaNotReadyError) {
      console.error('[transfers/checkout]', reqId, 'schema not ready', err.missing)
      return NextResponse.json(
        { error: 'Booking system not yet configured. Try again in a moment.', requestId: reqId },
        { status: 503 },
      )
    }
    // Don't leak the raw internal error to the client, log + generic message.
    const message = err instanceof Error ? err.message : 'Internal server error'
    console.error('[transfers/checkout]', reqId, 'create failed', message)
    if (releaseClaimedGift) await releaseClaimedGift().catch(() => {})
    return NextResponse.json(
      { error: 'Something went wrong creating your transfer. Please try again.', bookingId: bookingIdOut ?? undefined, requestId: reqId },
      { status: 500 },
    )
  }
}
