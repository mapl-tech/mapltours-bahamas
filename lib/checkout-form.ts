/**
 * Pure validation and derivation for the one-page checkouts.
 *
 * Everything here is deterministic and testable without React or Stripe:
 * which fields are missing, the message for each, the hotel pickup derived
 * from a flight time, and a stable key for "has the order changed since the
 * server last priced it". The components only wire these to state.
 */
import { MIN_LEAD_TIME_HOURS, MIN_PICKUP_LEAD_MIN, earliestBookableExperienceDate } from './booking-window'
import { SUPPORT_EMAIL } from './contact'
import { CONTACT_EMAIL } from '@/lib/region'

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
export const LEG_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/

export interface ContactFields {
  firstName?: string
  lastName?: string
  email?: string
  phone?: string
}

/** Field key → message shown under the field. Empty object means valid. */
export type FieldErrors = Record<string, string>

export function validateContact(f: ContactFields): FieldErrors {
  const e: FieldErrors = {}
  if (!f.firstName?.trim()) e.firstName = 'Add your first name'
  if (!f.lastName?.trim()) e.lastName = 'Add your last name'
  const email = (f.email ?? '').trim()
  if (!email) e.email = 'Add your email so we can send your confirmation'
  else if (!EMAIL_RE.test(email)) e.email = 'That email does not look right'
  const digits = (f.phone ?? '').replace(/\D/g, '')
  if (!digits) e.phone = 'Add a phone number your driver can reach'
  else if (digits.length < 7) e.phone = 'That phone number looks too short'
  return e
}

export interface TourFormInput {
  contact: ContactFields
  pickup: string
  tripDate: string
  waiverAccepted: boolean
  now?: Date
}

/** Everything the tour checkout needs before it will take a card. */
export function validateTourForm(input: TourFormInput): FieldErrors {
  const e = validateContact(input.contact)
  if (!input.pickup?.trim()) e.pickup = 'Choose where we pick you up'
  const earliest = earliestBookableExperienceDate(input.now ?? new Date())
  if (!input.tripDate || !/^\d{4}-\d{2}-\d{2}$/.test(input.tripDate)) e.tripDate = 'Pick a date'
  else if (input.tripDate < earliest) e.tripDate = `Tours need a day\u2019s notice; the earliest date is ${formatDate(earliest)}`
  if (!input.waiverAccepted) e.waiver = 'Please accept the activity waiver to continue'
  return e
}

/**
 * What the pickup rules need to know about a cart holding a tour priced by
 * where the guest is staying (lib/tour-zones): whether the pickup is a place
 * no list knows (so its area must be chosen), the area chosen, and the first
 * tour that cannot be sold from the pickup's zone.
 */
export type ZoneRule = { needsArea: boolean; area: string; unsoldTitle: string | null; /** The sentence to show, naming where it is booked (lib/experiences notSoldOnlineLine). */ unsoldLine?: string | null }

/**
 * The pickup errors such a cart adds: choose the area of a hotel or villa we
 * do not know, or, when the pickup is outside the tour's areas, a sentence on
 * where to get a price. Nothing for an empty pickup (the pickup rule above
 * asks for one) or a cart with no tour priced by area.
 */
export function zonePickupErrors(pickup: string | undefined, zone: ZoneRule | undefined): FieldErrors {
  const e: FieldErrors = {}
  if (!zone || !pickup?.trim()) return e
  if (zone.needsArea && !zone.area) e.pickupArea = 'Choose the area your hotel or villa is in'
  else if (zone.unsoldTitle) e[zone.needsArea ? 'pickupArea' : 'pickup'] = zone.unsoldLine ?? `${zone.unsoldTitle} is not sold online from there. Choose a pickup in one of our areas, or write to ${CONTACT_EMAIL} for a price.`
  return e
}

/**
 * The one value a native date or date-and-time field accepts when it is set
 * by anything other than its picker: a browsing agent, autofill, a paste.
 * A person on a phone never needs it (the picker shows "Sat, Dec 5, 2:30 PM"),
 * but the field refuses every other spelling. Chrome throws on "Dec 5, 12:54
 * PM", typing a sentence into it leaves it silently empty, and the format was
 * stated only in a console warning, so an agent had to guess the year order
 * and the 24-hour clock. Each checkout date field carries one of these as its
 * accessible description, with an example in exactly the accepted form.
 */
export const DATE_VALUE_FORMAT = 'Value format: 2026-12-05 (year-month-day).'
export const DATETIME_VALUE_FORMAT = 'Value format: 2026-12-05T14:30 (year-month-day, the letter T, then the time on a 24-hour clock).'

/**
 * The message for a date field the browser holds as unreadable (some parts
 * filled, some not: `validity.badInput`, while its value reads as empty).
 * Names the field and says what is missing, in words a person can act on.
 */
export function incompleteDateMessage(label: string, kind: 'date' | 'datetime'): string {
  return kind === 'date'
    ? `${label} is missing part of the date. Fill in the day, month and year.`
    : `${label} is missing part of the date or time. Fill in the day, month, year and time.`
}

/**
 * The line announced when Pay finds problems, naming each field in page
 * order, so a screen reader or an agent reading the page learns which fields
 * to fix, not only how many. `labels` maps a field key to its visible label.
 */
export function attentionLine(errors: FieldErrors, labels: Record<string, string>, order: string[]): string {
  const keys = [...order.filter((k) => errors[k]), ...Object.keys(errors).filter((k) => !order.includes(k))]
  if (!keys.length) return ''
  const names = keys.map((k) => labels[k] ?? k)
  const n = keys.length
  return `${n} ${n === 1 ? 'thing needs' : 'things need'} attention before you can pay: ${names.join(', ')}.`
}

/**
 * The message for a field the guest has just LEFT: the rule it breaks, if it
 * holds a value. An empty field is not flagged on the way past, because the
 * guest may simply be moving through the form; Pay still names every missing
 * one. Without this, a mistyped email or a flight home before the arrival
 * stayed silent until the Pay tap, which then listed every problem at once at
 * the bottom of a long page.
 */
export function messageOnLeave(live: FieldErrors, key: string, value: string | undefined | null): string | undefined {
  return (value ?? '').trim() ? live[key] : undefined
}

/**
 * Drops every shown message the live rules no longer report, so fixing a
 * field, or the field a rule compares it with (moving the arrival earlier
 * fixes "the flight home must be after you arrive"), clears it at once. A
 * message the rules still report keeps its wording: a half-filled date says
 * so more precisely than the rule's "Pick a date". Returns the same object
 * when nothing changes, so it can run in an effect without looping.
 */
export function reconcileShown(shown: FieldErrors, live: FieldErrors): FieldErrors {
  const kept = Object.keys(shown).filter((k) => live[k])
  if (kept.length === Object.keys(shown).length) return shown
  return Object.fromEntries(kept.map((k) => [k, shown[k]]))
}

/** Flight numbers: non-empty, at least one digit, at most 10 chars (matches the server). */
export function flightOk(v: string | undefined | null): boolean {
  const t = (v ?? '').trim()
  return t.length >= 2 && t.length <= 10 && /\d/.test(t)
}

/**
 * A flight number with no airline, digits only ("1462"). The server takes it
 * (flightOk), but nobody can follow a bare number for delays: 7 of the 36
 * flight numbers on paid rides up to Dec 1 2026 were digits only. The ride
 * checkout asks for the airline's code under the field once the guest moves
 * on (AIRLINE_HINT), and never refuses the booking over it.
 */
export function flightLacksAirline(v: string | undefined | null): boolean {
  return /^\d{1,5}$/.test((v ?? '').trim())
}

/** Two codes, so nobody copies one that is not their airline's. */
export const AIRLINE_HINT = "Add the airline's code too, like AA or B6."

export interface TransferLegsInput {
  tripType: 'round_trip' | 'one_way'
  fromAirport: boolean
  arrivalAt?: string
  arrivalFlight?: string
  departureAt?: string
  departureFlight?: string
}

export interface TransferFormInput {
  contact: ContactFields
  legs: TransferLegsInput
  /** Earliest bookable pickup as "YYYY-MM-DDTHH:MM" Nassau wall clock. */
  minDateTime: string
}

/** Which legs a ride has, from the stated direction alone. */
export function legsFor(tripType: 'round_trip' | 'one_way', fromAirport: boolean) {
  return {
    hasArrivalLeg: tripType === 'round_trip' || fromAirport,
    hasDepartureLeg: tripType === 'round_trip' || !fromAirport,
  }
}

/**
 * A flight cannot be moved to suit our notice, so "choose a later time" was a
 * dead end for a guest landing tonight; the Terms say anything inside the
 * window is arranged with us directly, so the message says how.
 */
const TOO_SOON_TAIL = `too soon to book online. Email ${SUPPORT_EMAIL} and we will see if we can arrange it.`

/** Says "add" when the box is empty and "check" when what is there is not a flight number. */
function flightMessage(value: string | undefined, which: 'arrival' | 'departure', example: string): string {
  return (value ?? '').trim()
    ? `Check the ${which} flight number: letters and digits, like ${example}`
    : `Add your ${which} flight number, e.g. ${example}`
}

export function validateTransferForm(input: TransferFormInput): FieldErrors {
  const e = validateContact(input.contact)
  const { legs, minDateTime } = input
  const { hasArrivalLeg, hasDepartureLeg } = legsFor(legs.tripType, legs.fromAirport)
  if (hasArrivalLeg) {
    if (!legs.arrivalAt) e.arrivalAt = 'Add when your flight lands'
    else if (minDateTime && legs.arrivalAt < minDateTime) e.arrivalAt = `Your flight lands within ${MIN_LEAD_TIME_HOURS} hours, ${TOO_SOON_TAIL}`
    if (!flightOk(legs.arrivalFlight)) e.arrivalFlight = flightMessage(legs.arrivalFlight, 'arrival', 'AA1234')
  }
  if (hasDepartureLeg) {
    if (!legs.departureAt) e.departureAt = 'Add when your flight home departs'
    // departureAt is the hotel PICKUP (worked out from the flight), so the
    // notice is judged on the pickup and the message says so.
    else if (minDateTime && legs.departureAt < minDateTime) e.departureAt = `Your hotel pickup would be within ${MIN_LEAD_TIME_HOURS} hours, ${TOO_SOON_TAIL}`
    else if (legs.tripType === 'round_trip' && legs.arrivalAt && legs.departureAt <= legs.arrivalAt) e.departureAt = 'The flight home must be after you arrive'
    if (!flightOk(legs.departureFlight)) e.departureFlight = flightMessage(legs.departureFlight, 'departure', 'AA4321')
  }
  return e
}

/** Shift a "YYYY-MM-DDTHH:MM" wall-clock value by minutes, staying zone-free. */
export function shiftWallClock(value: string, minutes: number): string {
  if (!LEG_TIME_RE.test(value)) return ''
  const ms = Date.parse(`${value}:00Z`)
  if (Number.isNaN(ms)) return ''
  return new Date(ms + minutes * 60_000).toISOString().slice(0, 16)
}

/**
 * Hotel pickup for the flight home: the flight time minus the hotel's lead
 * (lib/airport-transfers pickupLeadMinFor; 3½ hours when none is given).
 */
export function pickupFromFlight(flightAt: string, leadMin: number = MIN_PICKUP_LEAD_MIN): string {
  return shiftWallClock(flightAt, -leadMin)
}

/** The inverse, to seed a flight time from a pickup already in the cart. */
export function flightFromPickup(pickupAt: string, leadMin: number = MIN_PICKUP_LEAD_MIN): string {
  return shiftWallClock(pickupAt, leadMin)
}

/**
 * The pickup a cart should hold for its flight home, or null to leave it as it
 * is. A pickup still at the old 3½-hour suggestion moves to this hotel's own
 * lead. This happens to a cart filled before Nov 30 2026, or from a booking
 * link made then. A pickup the guest chose (`pickupChosen`) is never moved.
 */
export function rederivedPickup(
  item: { departureAt?: string; departureFlightAt?: string; pickupChosen?: boolean },
  leadMin: number,
): string | null {
  if (item.pickupChosen || leadMin === MIN_PICKUP_LEAD_MIN) return null
  const flight = item.departureFlightAt
  if (!flight || !LEG_TIME_RE.test(flight) || !item.departureAt) return null
  if (item.departureAt !== pickupFromFlight(flight, MIN_PICKUP_LEAD_MIN)) return null
  const next = pickupFromFlight(flight, leadMin)
  return next && next !== item.departureAt ? next : null
}

/** "Fri, Oct 17" from "2026-10-17" (zone-free). */
export function formatDate(day: string): string {
  const m = day.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return day
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12))
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

/** "Fri, Oct 17 · 10:00 AM" from "2026-10-17T10:00" (zone-free). */
export function formatWallClock(value: string): string {
  if (!LEG_TIME_RE.test(value)) return value
  const [day, time] = value.split('T')
  const [hh, mm] = time.split(':').map(Number)
  const suffix = hh >= 12 ? 'PM' : 'AM'
  const h12 = hh % 12 === 0 ? 12 : hh % 12
  return `${formatDate(day)} · ${h12}:${String(mm).padStart(2, '0')} ${suffix}`
}

/**
 * The ride order as it is POSTed: the order itself, with the flight home's
 * departure time beside the ride (owner, Nov 28 2026: "save what the guest
 * entered"; lib/ride-times).
 *
 * The flight time is informational and must never decide anything about money:
 * not the price, the cart hash, the PaymentIntent, which intent the page
 * reuses, or what a POST supersedes. So it is not in the order the page keys
 * on (orderKey, pricingKeyOf, the intent session); the page adds it here, to
 * the body of whichever POST the session sends, bound to the order that POST
 * carries. A value that is not "YYYY-MM-DDTHH:MM" is left off; the server
 * checks it again and drops anything that does not fit the pickup.
 */
export function withDepartureFlight<T extends Record<string, unknown>>(payload: T, flightAt: string | null | undefined): T {
  if (!flightAt || !LEG_TIME_RE.test(flightAt)) return payload
  const items = payload.items
  if (!Array.isArray(items) || items.length !== 1 || !items[0] || typeof items[0] !== 'object') return payload
  return { ...payload, items: [{ ...(items[0] as Record<string, unknown>), departureFlightAt: flightAt }] }
}

/** Stable key for an order payload: the same order always yields the same key. */
export function orderKey(payload: unknown): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sort)
      : v && typeof v === 'object'
        ? Object.fromEntries(Object.keys(v as Record<string, unknown>).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])]))
        : v
  return JSON.stringify(sort(payload))
}

/** A booking id as both checkout routes issue it, and accept it back. */
const BOOKING_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The booking id a checkout response issued, or null.
 *
 * Both routes return the row's id on success and on the refusals made after
 * the row exists (a reward conflict, a Stripe outage, a settling intent).
 * Whichever it is, that row is this page's newest checkout, and the next
 * POST for a different order has to name it. A refusal made before any row
 * exists (a coupon or lead-time error, a network failure) carries no id, and
 * the id the page already holds stays the one to name.
 */
export function issuedBookingId(response: unknown): string | null {
  const id = response && typeof response === 'object' ? (response as { bookingId?: unknown }).bookingId : undefined
  return typeof id === 'string' && BOOKING_ID_RE.test(id) ? id : null
}

/**
 * The booking a checkout POST asks the server to supersede, or undefined.
 *
 * Every distinct order (party, date, email, a coupon or gift code) hashes to
 * its own pending row on the server. Without this, an order changed after the
 * quiet save left the earlier row pending with a live PaymentIntent: payable,
 * emailed by the abandoned-cart cron, and, for a signed-in guest, holding the
 * video reward, so the edited order was refused with rewardConflict and the
 * only way through was full price. The server cancels the named row only if
 * it is still pending or declined, of the same type, and the requester's own
 * (same email, or it holds the requester's reward), so naming it is safe.
 *
 * `cachedKey` is the order the page holds an intent for, `lastBookingId` the
 * newest id any response issued (issuedBookingId). Named whenever this POST
 * is for a different order. The same order reuses its intent and never
 * POSTs; an order that hashes to the same row (the tour Pay adds only the
 * waiver, which the server does not hash) names it, and the server skips a
 * supersede of the row it is answering with.
 */
export function supersedeBookingIdFor(
  key: string,
  state: { cachedKey: string | null; lastBookingId: string | null },
): string | undefined {
  if (!state.lastBookingId || !BOOKING_ID_RE.test(state.lastBookingId)) return undefined
  if (state.cachedKey === key) return undefined
  return state.lastBookingId
}

/**
 * What a one-page checkout's pay step resolves to: an intent to confirm, a
 * page to go to (already paid, or settled by gift card), or a refusal.
 *
 * `shownOnPage` on a refusal: the page already says what happened (through
 * the panel's externalError, with figures that follow its own state), so the
 * panel shows nothing of its own and only hands the button back.
 */
export type CheckoutIntentResult =
  | { clientSecret: string; bookingId: string; amountDue: number }
  | { navigate: string }
  | { error: string; shownOnPage?: boolean }

export const PAYMENT_SERVICE_UNREACHABLE = 'Could not reach the payment service. Please check your connection and try again.'
export const PAYMENT_NOT_SET_UP = 'Could not set up payment. Please try again.'

/** A checkout route's answer, turned into what the page has to do about it. */
export interface CheckoutAnswer {
  result: CheckoutIntentResult
  /** The booking id the answer issued (issuedBookingId), success or refusal. */
  bookingId: string | null
  /** True only for an intent the same order may reuse without another POST. */
  reusable: boolean
  /** True when it is a page to go to: paid for already, or by its gift card. */
  settled: boolean
  /** The gift card code was refused: take it off the page. */
  dropGift: boolean
  /** The coupon code was refused: take it off the page. */
  dropCoupon: boolean
  /** Shown under the code field when a code was refused. */
  codeError: string | null
  /**
   * Tour page only: another live checkout holds the video reward (409
   * rewardConflict), so the server priced nothing with it. The page must
   * untick the reward, which re-prices it, and show its own notice with the
   * new total. Left ticked, every Pay tap re-sends applyReward: true and
   * gets the same 409.
   */
  untickReward: boolean
  /** Server-priced figures, each null when the answer did not carry one. */
  giftAmount: number | null
  couponDiscount: number | null
  amountDue: number | null
  /** The page showed nothing to charge (gift card), and the server now wants a card for the rest. */
  giftShortfall: boolean
}

/**
 * Map a checkout route's JSON answer to the page's next step.
 *
 * Pure, so both one-page checkouts share one tested reading of the server
 * contract (tests/unit/checkout-form.spec.ts). `confirmPath` is the page's
 * confirmation route; `shownCents` / `shownTotal` are what the page showed
 * before the answer; `rewardOnPage` is true on the tour page, which has a
 * reward box to untick. The transfers route has no reward; were it ever to
 * answer rewardConflict, the refusal is shown as plain text rather than
 * swallowed by a notice that page does not render.
 */
export function readCheckoutAnswer(
  data: unknown,
  opts: { confirmPath: string; shownCents: number; shownTotal: number; rewardOnPage: boolean },
): CheckoutAnswer {
  const d = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  const answer: Omit<CheckoutAnswer, 'result'> = {
    bookingId: issuedBookingId(d),
    reusable: false,
    settled: false,
    dropGift: false,
    dropCoupon: false,
    codeError: null,
    untickReward: false,
    giftAmount: null,
    couponDiscount: null,
    amountDue: null,
    giftShortfall: false,
  }

  if (typeof d.error === 'string') {
    const dropGift = !!d.giftCode
    const dropCoupon = !!d.couponCode
    const refused = { ...answer, dropGift, dropCoupon, codeError: dropGift || dropCoupon ? d.error : null }
    if (d.rewardConflict && opts.rewardOnPage) {
      return { ...refused, untickReward: true, result: { error: d.error, shownOnPage: true } }
    }
    return { ...refused, result: { error: d.error } }
  }

  const confirm = `${opts.confirmPath}?booking_id=${encodeURIComponent(String(d.bookingId ?? ''))}`
  // Paid for by an earlier request, whatever the order says now: the page says so (components/checkout/AlreadyPaidNote).
  if (d.alreadyPaid) return { ...answer, settled: true, result: { navigate: `${confirm}&already=1` } }
  if (d.fullyCoveredByGift) return { ...answer, settled: true, giftAmount: num(d.giftAmount), result: { navigate: confirm } }
  if (typeof d.clientSecret !== 'string') return { ...answer, result: { error: PAYMENT_NOT_SET_UP } }

  const amountDue = num(d.amountDue)
  return {
    ...answer,
    reusable: true,
    giftAmount: num(d.giftAmount),
    couponDiscount: num(d.couponDiscount),
    amountDue,
    giftShortfall: amountDue != null && amountDue > 0 && opts.shownCents < 50,
    result: {
      clientSecret: d.clientSecret,
      bookingId: String(d.bookingId ?? ''),
      // An answer without amountDue falls back to the page's figure; the
      // panel re-reads the intent's own amount before it confirms anyway.
      amountDue: amountDue ?? opts.shownTotal,
    },
  }
}
