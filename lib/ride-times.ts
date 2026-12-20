import { TIME_ZONE } from './region'
import { MIN_PICKUP_LEAD_MIN, wallClockZ } from './booking-window'
import { pickupLeadMinFor } from './airport-transfers'
import { planTransferLegs, type TransferLegFields } from './transfer-legs'

/**
 * A ride's times as the guest gave them, as we booked them, and as they are
 * now. The owner: "We should save what the guest entered, what our system
 * calculated and what [the fleet manager] entered."
 *
 * The columns (migration 046, booking_items), all Nassau wall clock stored
 * with a Z like the leg columns (lib/dispatch legInstantMs):
 *
 *   departure_flight_at             (a) the flight home's departure, as the
 *                                   guest typed it at checkout
 *   departure_pickup_calculated_at  (b) the hotel pickup checkout worked out
 *                                   from (a), the hotel's lead earlier: 3½
 *                                   hours, or more from far zones
 *                                   (pickupLeadMinFor; before Nov 30 2026
 *                                   always 3½ hours)
 *   departure_pickup_booked_at      (c) the hotel pickup as booked: (b) unless
 *                                   the guest moved it
 *   departure_at                    (d) the pickup now: what a fleet manager
 *                                   entered when he moved it
 *   arrival_booked_at / arrival_at  the landing time as booked, and now
 *
 * (a) is informational. It never reaches the price, the cart hash, the
 * PaymentIntent, the order key the checkout page reuses an intent by, or any
 * supersede: the page adds it to the POST after the key is taken
 * (lib/checkout-form withDepartureFlight), and the route stores it only when
 * it fits the pickup it came with (departureFlightRecord), dropping it
 * otherwise. Nothing here can refuse or fail a checkout.
 *
 * Pure: no I/O and no clock. Tested in tests/unit/ride-times.spec.ts.
 */

const WALL = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/
const MINUTE = 60_000

/** A "YYYY-MM-DDTHH:MM" value that is a real time on the calendar, in zone-free minutes; else null. */
function wallMinutes(v: unknown): number | null {
  if (typeof v !== 'string' || !WALL.test(v)) return null
  const ms = Date.parse(`${v}:00Z`)
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 16) !== v) return null
  return ms / MINUTE
}

/**
 * How long after its hotel pickup a flight home may leave and still be read as
 * the same trip. Checkout sets the pickup 3½ to 4½ hours before the flight
 * (the hotel's lead, lib/airport-transfers pickupLeadMinFor). A guest moving
 * it, even to the evening before an early flight, stays well inside this.
 */
export const FLIGHT_AFTER_PICKUP_MAX_MIN = 12 * 60

/**
 * Does a flight time belong with the hotel pickup it came with: both real
 * Nassau wall-clock times, the flight after the pickup, and no more than
 * FLIGHT_AFTER_PICKUP_MAX_MIN later. Anything else is a typo or a stale value,
 * and is not stored.
 */
export function flightFitsPickup(pickupAt: unknown, flightAt: unknown): boolean {
  const p = wallMinutes(pickupAt)
  const f = wallMinutes(flightAt)
  return p !== null && f !== null && f > p && f - p <= FLIGHT_AFTER_PICKUP_MAX_MIN
}

/**
 * The hotel pickup checkout sets for a flight home: `leadMin` before it, the
 * hotel's lead (lib/airport-transfers pickupLeadMinFor), 3½ hours when none
 * is given.
 */
export function calculatedPickup(flightAt: string, leadMin: number = MIN_PICKUP_LEAD_MIN): string | null {
  const f = wallMinutes(flightAt)
  return f === null ? null : new Date((f - leadMin) * MINUTE).toISOString().slice(0, 16)
}

/** A wall-clock time as the leg columns store it: the wall clock with a Z. */
const stored = (wall: string): string => `${wall}:00.000Z`

/**
 * A leg's landing or pickup as the guest typed it ("2027-01-06T14:30", Nassau wall clock), as the leg
 * columns store it: that same wall clock with a Z, whatever zone the server runs in.
 *
 * The checkout wrote `new Date(v).toISOString()`, which reads the wall clock in the SERVER's zone. Netlify runs in UTC,
 * where the two are the same to the millisecond, so every live booking was stored right; on a server in New York a
 * 2:30 PM landing was stored, emailed and dispatched as 7:30 PM (found Dec 17 2026, booking through a local build).
 * A value that names its own zone is read as it says, as before.
 */
export function storedLegTime(v: string): string {
  return new Date(wallClockZ(v)).toISOString()
}

export interface DepartureFlightRecord {
  departure_flight_at: string
  departure_pickup_calculated_at: string
}

/**
 * What the transfers checkout stores beside the ride for the flight home, or
 * null: only for a ride with a ride to the airport, only for a flight time
 * that fits the pickup this same request books, and (b) worked out here from
 * (a) with the hotel's lead, never taken from the client. The lead is the one
 * checkout suggested (pickupLeadMinFor). Never throws: an informational field
 * must never refuse or fail a checkout.
 */
export function departureFlightRecord(item: TransferLegFields & { departureFlightAt?: unknown; destinationId?: unknown }): DepartureFlightRecord | null {
  try {
    if (!planTransferLegs(item).hasDepartureLeg) return null
    const flight = item.departureFlightAt
    if (typeof flight !== 'string' || !flightFitsPickup(item.departureAt, flight)) return null
    const pickup = calculatedPickup(flight, pickupLeadMinFor(item.destinationId))
    if (!pickup) return null
    return { departure_flight_at: stored(flight), departure_pickup_calculated_at: stored(pickup) }
  } catch {
    return null
  }
}

/* ── The record, in words, for the fleet manager and the office ───────── */

/** One change of a leg's time, from the change log (dispatch_changes). */
export interface LegEdit {
  /** Who saved it, as the log names them (actor_label): a driver's name, or MAPL Tours Bahamas. */
  by: string
  /** When it was saved: a real instant (dispatch_changes.created_at). */
  savedAt: string
  /** The time it set (after.at), a stored leg time. */
  to: string | null
}

export interface LegEdits {
  arrival?: LegEdit | null
  departure?: LegEdit | null
}

export interface RideTimeLine {
  text: string
  /** 'changed': the time now differs from the one booked. */
  tone: 'plain' | 'changed'
}

export interface RideTimes {
  arrival: RideTimeLine[]
  departure: RideTimeLine[]
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any

/** A stored leg time as an instant, or null. */
function instant(v: unknown): number | null {
  if (typeof v !== 'string' || !v) return null
  const ms = Date.parse(v)
  return Number.isNaN(ms) ? null : ms
}
const sameTime = (a: unknown, b: unknown): boolean => {
  const x = instant(a)
  const y = instant(b)
  return x !== null && y !== null && x === y
}
const sameDay = (a: string, b: string | null | undefined): boolean => !!b && new Date(a).toISOString().slice(0, 10) === new Date(b).toISOString().slice(0, 10)

/** "2:30 PM", "12:00 noon", read verbatim from a stored wall-clock time (never the viewer's zone). */
function clock(v: string): string {
  const t = new Date(v).toLocaleTimeString('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' }).replace(/ /g, ' ')
  if (t === '12:00 PM') return '12:00 noon'
  if (t === '12:00 AM') return '12:00 midnight'
  return t
}
/** The time, with its day ("Sat, Nov 28 · 1:30 AM") when that differs from the day it is read beside. */
function when(v: string, beside: string | null | undefined): string {
  if (sameDay(v, beside)) return clock(v)
  const day = new Date(v).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' })
  return `${day} · ${clock(v)}`
}
/** "Nov 27": the day a change was saved on in Nassau (a real instant, so told in its zone). */
function savedDay(iso: string): string {
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? '' : new Date(ms).toLocaleDateString('en-US', { timeZone: TIME_ZONE, month: 'short', day: 'numeric' })
}
/** Who moved it, when the log's newest edit set exactly the time it holds now; else only that it moved. */
function changedBy(edit: LegEdit | null | undefined, now: string): string {
  const by = (edit?.by ?? '').trim()
  const day = edit ? savedDay(edit.savedAt) : ''
  if (!by || !day || !sameTime(edit?.to, now)) return 'changed after booking'
  return `changed by ${by}, ${day}`
}

/**
 * The lines a fleet manager (and the office's dispatch page) read for a ride:
 * the flight home as the guest gave it, the pickup we set from it, the pickup
 * the guest chose when they moved it, and the time now when it was changed
 * after booking, with who changed it. A landing time only when it was changed.
 * Empty lists when there is nothing beyond the time already on the card (a
 * ride booked before 046, or one never changed and booked with no flight time).
 */
export function rideTimes(item: Row, edits: LegEdits = {}): RideTimes {
  const out: RideTimes = { arrival: [], departure: [] }
  if (!item || typeof item !== 'object') return out
  const str = (v: unknown): string | null => (typeof v === 'string' && instant(v) !== null ? v : null)

  const dNow = str(item.departure_at)
  if (dNow) {
    const flight = str(item.departure_flight_at)
    const calc = str(item.departure_pickup_calculated_at)
    const booked = str(item.departure_pickup_booked_at)
    const anchor = booked ?? dNow
    if (flight) out.departure.push({ text: `Flight departs ${when(flight, anchor)} (from the guest)`, tone: 'plain' })
    if (calc) out.departure.push({ text: `Pickup we set: ${when(calc, anchor)}`, tone: 'plain' })
    if (booked && calc && !sameTime(booked, calc)) out.departure.push({ text: `Pickup the guest chose: ${when(booked, calc)}`, tone: 'plain' })
    if (booked && !sameTime(dNow, booked)) {
      if (!calc) out.departure.push({ text: `Pickup booked: ${when(booked, dNow)}`, tone: 'plain' })
      out.departure.push({ text: `Pickup now ${when(dNow, booked)}, ${changedBy(edits.departure, dNow)}`, tone: 'changed' })
    }
  }

  const aNow = str(item.arrival_at)
  const aBooked = str(item.arrival_booked_at)
  if (aNow && aBooked && !sameTime(aNow, aBooked)) {
    out.arrival.push({ text: `Landing booked: ${when(aBooked, aNow)} (from the guest)`, tone: 'plain' })
    out.arrival.push({ text: `Landing now ${when(aNow, aBooked)}, ${changedBy(edits.arrival, aNow)}`, tone: 'changed' })
  }
  return out
}
