import { dayEndInstant, localDateKey, toWallMs, wallInstantMs } from './local-time'
import { tourNoun } from './tour-facts'
/**
 * When a guest should be asked to review, and what to ask them about.
 *
 * Pure functions, no I/O, so every boundary is unit-testable and the cron and
 * any manual resend agree on one rule. Mirrors the shape of lib/booking-window.
 *
 * The two products finish at different times and must be asked about
 * differently. A guest who booked an airport transfer has no opinion about a
 * tour they never took, and asking them for one reads as a mail merge that
 * did not know who they were.
 */

const MS_PER_HOUR = 3_600_000

/**
 * A guest is asked the day AFTER the last day anything on their booking
 * happened, on Nassau's calendar (the owner's rule: "a day after").
 *
 * Counted in days, never as "24 hours after the trip ended": the job runs once
 * a day at 9:00, a tour's day ends at midnight and a ride rarely ends before
 * 9:00, so 24 hours later has always passed the next morning's run by a few
 * hours, and the ask would go out on the SECOND morning, in an email that says
 * "the day after your ride". Counting days, the next morning's run sends it.
 */

/** Stop asking after this. A month-old trip is not worth chasing. */
export const REVIEW_WINDOW_DAYS = 30

/** The dispatch key that records the ask, so it can only ever happen once. */
export const REVIEW_STAMP_KEY = 'review_request_sent'

/**
 * PostgREST path for excluding stamped rows from the cron scan server-side:
 * `dispatch->review_request_sent IS NULL` is true exactly when the key is
 * absent. Derived from REVIEW_STAMP_KEY so the SQL filter and the JS
 * already_asked rule can never name two different keys; a typo'd path is NULL
 * on every row and would silently exclude nothing, reopening the scan-window
 * starvation this filter closes (audit 2026-08-22).
 */
export const REVIEW_STAMP_FILTER = `dispatch->${REVIEW_STAMP_KEY}`

export interface ReviewableItem {
  item_type?: 'experience' | 'transfer' | null
  title?: string | null
  hotel?: string | null
  destination?: string | null
  trip_type?: 'one_way' | 'round_trip' | null
  /** The local wall clock, per the lib/dispatch convention. */
  arrival_at?: string | null
  departure_at?: string | null
  /** Tours carry a date only, no time exists anywhere in the model. */
  date?: string | null
}

export interface ReviewableBooking {
  id: string
  status: string
  email?: string | null
  booking_type?: 'tour' | 'transfer' | null
  dispatch?: Record<string, unknown> | null
  booking_items?: ReviewableItem[] | null
}

/**
 * A leg timestamp is stored as the local wall clock with a Z suffix, so it is
 * turned into a real instant by lib/local-time. Same rule as legInstantMs in
 * lib/dispatch; repeated here rather than imported so this module stays free
 * of the server-only boundary and can be tested directly.
 */
function legInstantMs(iso: string): number {
  return wallInstantMs(iso)
}

/** Midnight ENDING a YYYY-MM-DD day, on Nassau's clock. */
function endOfLocalDayMs(date: string): number | null {
  const day = (date ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const end = dayEndInstant(day)
  return Number.isNaN(end) ? null : end
}

/**
 * When the LAST thing on this booking finished.
 *
 * Deliberately the last, not the first: a round-trip transfer is not over
 * until the ride back to the airport, and asking for a review while the guest
 * still needs you to collect them is both premature and a service risk.
 *
 * Returns null when nothing on the booking carries a usable time, which
 * callers must treat as "unknown", never as "finished".
 */
/** Today on Nassau's calendar, YYYY-MM-DD. */
function localDay(nowMs: number): string {
  return localDateKey(nowMs)
}

/**
 * The last local calendar day anything on this booking happens on: a leg's
 * own day (its stored wall-clock date), a tour's date. Null when nothing on
 * it names a readable day.
 */
export function lastServiceDay(booking: ReviewableBooking): string | null {
  const days: string[] = []
  for (const i of booking.booking_items ?? []) {
    for (const stamp of [i.arrival_at, i.departure_at, i.date]) {
      if (typeof stamp !== 'string') continue
      const day = stamp.slice(0, 10)
      if (/^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(`${day}T00:00:00Z`))) days.push(day)
    }
  }
  return days.length ? days.sort().at(-1)! : null
}

export function lastServiceEndMs(booking: ReviewableBooking): number | null {
  const items = booking.booking_items ?? []
  const stamps: number[] = []

  for (const i of items) {
    for (const iso of [i.arrival_at, i.departure_at]) {
      if (typeof iso === 'string' && iso.length > 0) {
        const ms = legInstantMs(iso)
        if (!Number.isNaN(ms)) stamps.push(ms)
      }
    }
    if (typeof i.date === 'string' && i.date.length > 0) {
      const ms = endOfLocalDayMs(i.date)
      if (ms != null) stamps.push(ms)
    }
  }

  return stamps.length ? Math.max(...stamps) : null
}

export type ReviewSkipReason =
  | 'not_paid'
  | 'no_email'
  | 'already_asked'
  | 'no_service_time'
  | 'trip_not_finished'
  | 'too_long_ago'
  /** REVIEW_URL is not set (lib/email/review-request REVIEW_PAGE_URL): by design on this machine, by mistake on Netlify. */
  | 'no_review_page'

/**
 * Why this booking cannot be asked for a review, or null if it can.
 *
 * Fails closed everywhere: an unreadable date, a missing email or an unknown
 * status all block the send rather than risking a message to someone who is
 * still travelling, or who cancelled.
 */
export function reviewRequestBlockedReason(
  booking: ReviewableBooking,
  nowMs: number = Date.now(),
): ReviewSkipReason | null {
  // 'paid' only. A refunded or cancelled trip did not happen, and asking its
  // guest to review it is the worst message we could send them.
  if (booking.status !== 'paid') return 'not_paid'
  if (!booking.email) return 'no_email'
  if ((booking.dispatch ?? {})[REVIEW_STAMP_KEY]) return 'already_asked'

  const endMs = lastServiceEndMs(booking)
  if (endMs == null) return 'no_service_time'

  // The day after the last service day, in Nassau (see the note at the top).
  const lastDay = lastServiceDay(booking)
  if (lastDay == null || localDay(nowMs) <= lastDay) return 'trip_not_finished'
  if (nowMs > endMs + REVIEW_WINDOW_DAYS * 24 * MS_PER_HOUR) return 'too_long_ago'

  return null
}

/** Which way a transfer ran, from the legs it has (a leg exists when its
 *  timestamp is set): flew in only, flew out only, or both. */
export type TransferLegs = 'arrival' | 'departure' | 'both'

/** The review sites the review request can name (emails/ReviewRequest), by the listing REVIEW_URL is on. */
export type ReviewSite = 'Tripadvisor' | 'Google'

/**
 * The site a review link is on, by its host: Tripadvisor (any of its country domains), Google (its g.page short
 * links, Maps and search), or null for any other, which the email names no site for. REVIEW_URL is set once the brand
 * has a listing of its own (lib/region TRIPADVISOR_LISTING, GOOGLE_BUSINESS_PROFILE).
 */
export function reviewSiteOf(url: string): ReviewSite | null {
  let host: string
  try { host = new URL(url).hostname.toLowerCase() } catch { return null }
  if (/(^|\.)tripadvisor\.[a-z.]+$/.test(host)) return 'Tripadvisor'
  if (host === 'g.page' || /(^|\.)google\.[a-z.]+$/.test(host)) return 'Google'
  return null
}

export interface ReviewSubject {
  isTransfer: boolean
  /** Transfers only. The email tells a one-way as the ride it was, not as a
   *  round trip: "to and from", "got home" and "walked out of arrivals" all
   *  assume the guest rode both ways. */
  legs?: TransferLegs
  /** What to name in the email, e.g. "Grand Hyatt Baha Mar". */
  tripLabel: string
  /** Tours only: the same as a sentence names it, e.g. "the Nassau Sightseeing Tour". */
  tourWords?: string
  /** Human date span, e.g. "August 15 to August 25" or "September 20". */
  tripDates: string
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]

/** An instant as a day on Nassau's calendar, "August 15": month first, as every other email here writes a date. */
function dayLabel(ms: number): string {
  const d = new Date(toWallMs(ms))
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`
}

/**
 * What this guest actually booked, so the email asks about the right thing.
 *
 * A transfer guest is asked about the driver and the airport run. A tour guest
 * is asked about the tour, by name. Getting this wrong is worse than not
 * sending: it tells the guest we do not know who they are.
 */
export function describeForReview(booking: ReviewableBooking): ReviewSubject {
  const items = booking.booking_items ?? []
  const isTransfer =
    booking.booking_type === 'transfer' ||
    items.some((i) => i.item_type === 'transfer')

  if (isTransfer) {
    const leg = items.find((i) => i.hotel || i.destination) ?? items[0]
    const tripLabel = (leg?.hotel || leg?.destination || 'your hotel').trim()

    const stamps: number[] = []
    for (const i of items) {
      for (const iso of [i.arrival_at, i.departure_at]) {
        if (typeof iso === 'string' && iso.length > 0) {
          const ms = legInstantMs(iso)
          if (!Number.isNaN(ms)) stamps.push(ms)
        }
      }
    }
    stamps.sort((a, b) => a - b)
    const first = stamps[0]
    const last = stamps[stamps.length - 1]
    const tripDates =
      stamps.length === 0
        ? ''
        : first === last || dayLabel(first) === dayLabel(last)
          ? dayLabel(first)
          : `${dayLabel(first)} to ${dayLabel(last)}`

    const hasArrival = items.some((i) => !!i.arrival_at)
    const hasDeparture = items.some((i) => !!i.departure_at)
    // A round trip is told as both ways whatever its timestamps say: checkout
    // requires both legs for one, so a missing time is a data gap, not a
    // one-way, and it keeps the wording it always had.
    const roundTrip = items.some((i) => i.trip_type === 'round_trip')
    const legs: TransferLegs = roundTrip
      ? 'both'
      : hasArrival && !hasDeparture
        ? 'arrival'
        : hasDeparture && !hasArrival
          ? 'departure'
          : 'both'

    return { isTransfer: true, legs, tripLabel, tripDates }
  }

  // Tours: name what they actually did. One tour by name; several summarised,
  // because a subject line listing four tours reads as spam.
  const titles = items.map((i) => (i.title ?? '').trim()).filter(Boolean)
  const tripLabel =
    titles.length === 0
      ? 'your trip'
      : titles.length === 1
        ? titles[0]
        : `${titles[0]} and ${titles.length - 1} more`
  // In a sentence a tour takes an article: "How was the Nassau Sightseeing Tour?" (lib/tour-facts tourNoun).
  const tourWords =
    titles.length === 0
      ? 'your trip'
      : `${tourNoun({ title: titles[0] })}${titles.length > 1 ? ` and ${titles.length - 1} more` : ''}`

  const dayStamps = items
    .map((i) => (typeof i.date === 'string' ? endOfLocalDayMs(i.date) : null))
    .filter((n): n is number => n != null)
    .sort((a, b) => a - b)
  // endOfDay is midnight AFTER the day, so step back into the day itself.
  const toDay = (ms: number) => dayLabel(ms - 1)
  const tripDates =
    dayStamps.length === 0
      ? ''
      : toDay(dayStamps[0]) === toDay(dayStamps[dayStamps.length - 1])
        ? toDay(dayStamps[0])
        : `${toDay(dayStamps[0])} to ${toDay(dayStamps[dayStamps.length - 1])}`

  return { isTransfer: false, tripLabel, tourWords, tripDates }
}

/**
 * Budget for one cron run's sends.
 *
 * A synchronous Netlify function is cut off at 10 seconds, measured and first
 * fixed the same way in app/api/abandoned-cart/route.ts (BATCH + DEADLINE).
 * Each send costs a merge_dispatch claim plus a render and a Resend call
 * (roughly 350-550 ms), and the claim commits BEFORE the send: a platform
 * kill between the two leaves the stamp set with no email behind it, which
 * every later run reads as already_asked, dropping that guest permanently
 * and invisibly. So a run stops itself while it can still return cleanly;
 * rows it never reaches stay unstamped and the next daily run picks them up
 * (audit 2026-08-22).
 *
 * The batch is sized so a full batch of worst-case sends still fits inside
 * the deadline, and the deadline leaves ~3 s for a send already in flight
 * plus 2.5 s for its travel party's copies, which go right after a guest's
 * (lib/email/review-request.ts; PARTY_SEND_TIMEOUT_MS): 4.5 + 3 + 2.5 = 10.
 */
export const REVIEW_SEND_BATCH = 12
export const REVIEW_DEADLINE_MS = 4_500

/** True when this run must stop sending and leave the rest for tomorrow. */
export function reviewRunOverBudget(sendsAttempted: number, elapsedMs: number): boolean {
  return sendsAttempted >= REVIEW_SEND_BATCH || elapsedMs > REVIEW_DEADLINE_MS
}
