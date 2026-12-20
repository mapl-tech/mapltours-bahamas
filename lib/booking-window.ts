import { dayStartInstant, fromWallMs, localDateKey, shiftDay } from './local-time'
/**
 * Minimum lead time: nothing may be booked less than 12 hours before it runs.
 *
 * Pure functions, no I/O, so the boundaries are unit-testable and the client
 * date pickers and the checkout routes agree on one rule. The server is
 * authoritative, exactly as with pricing.
 *
 * The two products need different maths because they store different things:
 *
 *   • Transfers carry a real pickup timestamp (the flight arrival), so the
 *     12 hours is measured exactly.
 *
 *   • Experiences store a DATE ONLY, with no start time anywhere in the model
 *     (`duration` is prose like "Full day"). We therefore assume the earliest
 *     possible start, midnight in Nassau, and require 12 hours before THAT.
 *     Assuming a later start would let a 9am tour be booked with 10 hours'
 *     notice, which is the thing this is meant to prevent. The practical
 *     effect is that a tour can be booked until noon the day before.
 */

/**
 * Hours of notice required before an experience or a pickup. 12 since Oct 17
 * 2026 (owner, for tours and rides alike): a guest landing the next morning
 * asked the evening before, and the old 24 shut them out.
 */
export const MIN_LEAD_TIME_HOURS = 12

const MS_PER_HOUR = 3_600_000

/** The instant a YYYY-MM-DD day starts on Nassau's clock (lib/local-time). */
function startOfLocalDayMs(date: string): number | null {
  const day = (date ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null
  const start = dayStartInstant(day)
  return Number.isNaN(start) ? null : start
}

/**
 * The shortest gap we suggest between the hotel pickup and the flight home:
 * half an hour's drive plus AIRPORT_TIME_MIN at the airport. It is the whole
 * rule for the hotels nearest the airport. Farther ones get more
 * (pickupLeadForDrive), and their zone decides how much
 * (lib/airport-transfers zonePickupLeadMin).
 */
export const MIN_PICKUP_LEAD_MIN = 210

/**
 * Time at Nassau's airport before a flight home: 3 hours. Guests flying to the
 * United States, most of them, clear US immigration and customs here, before
 * they board, and the airport asks for three hours
 * (nassaulpia.com/airport-guide/airport-checklist, read Dec 20 2026).
 */
export const AIRPORT_TIME_MIN = 180

/**
 * Minutes before the flight home to suggest the hotel pickup for a drive of
 * `driveMin` to the airport: the drive at its slowest plus AIRPORT_TIME_MIN,
 * up to the next quarter hour, never less than MIN_PICKUP_LEAD_MIN. So a guest
 * on Paradise Island is collected 3 hours 45 minutes before the flight, and
 * one at Baha Mar 3½ hours before it.
 *
 * An unknown drive gets MIN_PICKUP_LEAD_MIN.
 */
export function pickupLeadForDrive(driveMin: number | null | undefined): number {
  if (typeof driveMin !== 'number' || !Number.isFinite(driveMin) || driveMin < 0) return MIN_PICKUP_LEAD_MIN
  return Math.max(MIN_PICKUP_LEAD_MIN, Math.ceil((Math.round(driveMin) + AIRPORT_TIME_MIN) / 15) * 15)
}

/** A pickup lead for a guest: "3½ hours", "4 hours", "4½ hours", or "3 hours 45 minutes". */
export function leadHoursText(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  if (m === 0) return `${h} ${h === 1 ? 'hour' : 'hours'}`
  if (m === 30) return `${h}½ hours`
  return `${h} ${h === 1 ? 'hour' : 'hours'} ${m} minutes`
}

/** A pickup lead in plain words for an AI agent: "3 hours 30 minutes", "4 hours". */
export function leadWords(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  return `${h} ${h === 1 ? 'hour' : 'hours'}${m ? ` ${m} minutes` : ''}`
}

/** The cutoff instant: nothing starting before this may be booked. */
export function leadTimeCutoff(now: Date = new Date()): Date {
  return new Date(now.getTime() + MIN_LEAD_TIME_HOURS * MS_PER_HOUR)
}

/**
 * Can an experience on this date still be booked?
 *
 * Unparseable dates return false: a date we cannot read is one we cannot
 * confirm is far enough out, and this should fail closed.
 */
export function isExperienceDateBookable(date: string, now: Date = new Date()): boolean {
  const startMs = startOfLocalDayMs(date)
  if (startMs == null) return false
  return startMs >= leadTimeCutoff(now).getTime()
}

/**
 * Earliest experience date a traveler may pick, as YYYY-MM-DD.
 *
 * Drives the `min` attribute on the date pickers so an unbookable date cannot
 * be chosen in the first place. Walks forward from today rather than doing
 * offset arithmetic, so it can never disagree with isExperienceDateBookable.
 */
export function earliestBookableExperienceDate(now: Date = new Date()): string {
  const today = localDateKey(now.getTime())
  for (let i = 0; i < 5; i++) {
    const day = shiftDay(today, i)
    if (isExperienceDateBookable(day, now)) return day
  }
  // Unreachable in practice; keeps the return type honest.
  return shiftDay(today, 2)
}

/**
 * A leg's landing or pickup as typed ("2027-01-06T14:30", Nassau's wall clock), with the Z the leg columns
 * carry, so no server or browser reads it in a zone of its own. A value that already names its zone is left as it is.
 */
export function wallClockZ(v: string): string {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/.test(v) ? `${v}Z` : v
}

/**
 * Can a transfer with this pickup timestamp still be booked?
 *
 * `pickup` is an ISO datetime (the flight arrival, or the departure pickup).
 * Exact, because transfers actually store the time.
 *
 * CONVENTION: leg timestamps are stored as the LOCAL WALL CLOCK with a Z
 * suffix (see lib/dispatch.ts). Date.parse alone therefore lands 4 or 5 hours
 * EARLY: 15:40 in Nassau parses as 15:40 UTC. lib/local-time gives the real
 * instant, winter or summer, exactly as legInstantMs does in lib/dispatch.
 */
export function isPickupBookable(pickup: string, now: Date = new Date()): boolean {
  const wallClockMs = Date.parse(wallClockZ(pickup))
  if (Number.isNaN(wallClockMs)) return false
  return fromWallMs(wallClockMs) >= leadTimeCutoff(now).getTime()
}

/**
 * Check every leg of a transfer booking. The earliest leg governs: a return
 * trip booked 30 hours before the OUTBOUND pickup is fine, one booked 3 hours
 * before it is not, regardless of when the return leg falls.
 */
export function areTransferLegsBookable(
  legs: { arrivalAt?: string | null; departureAt?: string | null },
  now: Date = new Date(),
): boolean {
  const stamps = [legs.arrivalAt, legs.departureAt].filter(
    (s): s is string => typeof s === 'string' && s.length > 0,
  )
  if (stamps.length === 0) return true // nothing scheduled to validate
  return stamps.every((s) => isPickupBookable(s, now))
}

/** Customer-facing message when something is inside the window. */
export const LEAD_TIME_MESSAGE =
  `Bookings close ${MIN_LEAD_TIME_HOURS} hours before. Please choose a later date or contact us to arrange it.`

/**
 * When the earliest part of a booking is due to start.
 *
 * Used by the refund rules to tell whether a booking has already been
 * delivered. Mixed shapes on purpose: tour items carry a date only (so the
 * same assumed-midnight convention as above applies), transfer legs carry
 * real timestamps.
 *
 * Returns null when nothing on the booking has a usable time, which callers
 * must treat as "unknown", not as "already started".
 */
export function earliestServiceStart(
  items: Array<{
    date?: string | null
    arrival_at?: string | null
    departure_at?: string | null
  }>,
): Date | null {
  const candidates: number[] = []
  for (const item of items ?? []) {
    // A leg time is the precise moment this item begins, so when one exists it
    // REPLACES the date rather than competing with it. Both used to be pushed
    // as candidates and the minimum won, which meant a transfer's service was
    // deemed to start at midnight on the travel day. A guest flying in
    // at 9 PM was therefore refused a refund from midnight that morning, 21
    // hours before a car was due, while the terms they agreed to say a booking
    // is delivered only "once an experience or pickup has begun".
    const legs: number[] = []
    for (const stamp of [item.arrival_at, item.departure_at]) {
      if (!stamp) continue
      const wallClockMs = Date.parse(stamp)
      if (Number.isNaN(wallClockMs)) continue
      // Leg times are the guest's local wall clock carrying a Z, the same
      // convention lib/dispatch.ts reads them back under. Parsed raw they land
      // hours early, and the gate would close that long before the pickup.
      legs.push(fromWallMs(wallClockMs))
    }

    if (legs.length > 0) {
      candidates.push(Math.min(...legs))
      continue
    }

    // Tours carry a date and nothing finer. Local midnight stays the
    // convention for them: bookings.pickup_time exists now, but feeding it in
    // here would move a refund boundary on the strength of a field the guest
    // filled in for dispatch, so it is deliberately not read.
    const start = startOfLocalDayMs(item.date ?? '')
    if (start != null) candidates.push(start)
  }
  if (candidates.length === 0) return null
  return new Date(Math.min(...candidates))
}
