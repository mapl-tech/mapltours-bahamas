import { wallIso } from './local-time'
import { firstLeg, bookingRef, supplierPayout, round2, legInstantMs, type Bk } from '@/lib/dispatch'
import { endWord, zonePickupLeadMin } from '@/lib/airport-transfers'
import type { RideTimes } from '@/lib/ride-times'

/**
 * Driver-portal data model. The single job of this module is the PRIVACY
 * BOUNDARY: it converts a full booking row into the strict subset a driver may
 * see. A driver sees the guest, the ride and the flight; a fleet manager also
 * sees what MAPL pays for the ride (a regular driver does not: driverTrip
 * withPay false). Never the customer's total, the transfer fee, the Stripe
 * fee, or MAPL's margin.
 * Server components build DriverTrip on the server and pass it down, so the
 * withheld fields never reach the driver's browser at all.
 */

/**
 * Emails on DRIVER_ALLOWED_EMAILS (comma-separated env, lowercase). Who may
 * open the portal, and as what, is lib/driver-access: this list is its
 * fallback for an address with no saved driver.
 */
export function driverAllowlist(): string[] {
  return (process.env.DRIVER_ALLOWED_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
}

/**
 * The driver's working window over transfer legs: backDays ago (default one,
 * a late-running pickup) with NO upper bound unless the caller passes
 * forwardDays, on the local wall clock the leg columns are stored in
 * (lib/local-time wallIso, and lib/dispatch legInstantMs for the way back).
 *
 * No upper bound by default, because checkout has no booking horizon: a guest
 * can book in September for a March arrival, and every paid upcoming leg is
 * work the driver has to plan for, however far out.
 *
 * A window over the legs rather than the newest bookings, because a completed
 * trip never leaves status 'paid': under a cap on the newest, history would
 * fill the list from the top, and the upcoming pickup that was BOOKED earliest
 * would fall off it with nothing to say so.
 *
 * Callers apply this with an inner-join filter on booking_items rather than a
 * two-step id list: a first draft collected ids across every booking status
 * and fed them to .in(), which both dragged canceled history along and, past
 * a few hundred ids, overflowed the request URL and silently blanked the
 * portal. One filtered join has neither failure mode. Both legs of a transfer
 * live on a single booking_items row, so a row matches when EITHER leg is in
 * the window and no leg is ever dropped from a matched booking.
 */
export function transferLegWindow(
  nowMs: number = Date.now(),
  // How far back the window reaches. The flight tracker keeps the tight
  // 1-day default (it only cares about legs it can still act on), but the
  // PORTALS look back 45 days: a leg is also a PAYOUT line, and a 24-hour
  // bound erased any trip the operator had not marked paid within a day of
  // the ride, silently zeroing money still owed to the driver.
  opts: { backDays?: number; forwardDays?: number } = {},
): { from: string; to: string | null; orFilter: string } {
  const { backDays = 1, forwardDays } = opts
  const wall = wallIso
  const from = wall(nowMs - backDays * 24 * 3_600_000)
  if (forwardDays === undefined) {
    return { from, to: null, orFilter: `arrival_at.gte.${from},departure_at.gte.${from}` }
  }
  const to = wall(nowMs + forwardDays * 24 * 3_600_000)
  return {
    from,
    to,
    orFilter: `and(arrival_at.gte.${from},arrival_at.lte.${to}),and(departure_at.gte.${from},departure_at.lte.${to})`,
  }
}

export interface DriverPayoutLeg {
  /** 'arrival' | 'departure' */
  leg: 'arrival' | 'departure'
  amount: number
  paid: boolean
  /** ISO timestamp of when the operator marked it paid. */
  paidAt: string | null
}

export interface DriverTrip {
  id: string
  ref: string
  guestName: string
  guestPhone: string | null
  passengers: number
  tripType: 'one_way' | 'round_trip'
  hotel: string
  /** What the town end is, for its words: a hotel (or villa), or the cruise port (lib/airport-transfers endWord). Absent reads as a hotel. */
  end?: 'hotel' | 'port'
  airport: string
  specialRequests: string | null
  arrivalFlight: string | null
  arrivalAt: string | null
  departureFlight: string | null
  departureAt: string | null
  /** total the driver earns on this booking: the full fare. Zero, with no legs, where pay is not shown. */
  payoutTotal: number
  payoutLegs: DriverPayoutLeg[]
  /** true once every payout leg is paid. */
  fullyPaid: boolean
  /** Who drives it, as the booking names them. */
  driver: AssignedDriver | null
  /** Google's id for a guest's own place (not on the rate card): "Map to hotel" opens on it. */
  placeId?: string
  /**
   * Minutes before the flight home the pickup should be, by the ride's zone
   * (lib/airport-transfers zonePickupLeadMin): the time the airport asks for,
   * plus the drive. The live flight check warns below it, and Change pickup
   * time suggests it.
   */
  pickupLeadMin?: number
  /**
   * Fleet managers only (lib/driver-portal-data): the ride's times as the guest
   * gave them and as booked, and who changed them since (lib/ride-times).
   * Never built for a regular driver, so it never reaches their browser.
   */
  times?: RideTimes
}

/** The driver a booking names: what a fleet manager sees on a card. Never the driver's number. */
export interface AssignedDriver {
  name: string
  /** "silver Toyota HiAce", or the stored vehicle when it cannot be split. */
  vehicle: string | null
  plate: string | null
}

/** "silver Toyota HiAce" from a booking's "Toyota HiAce, silver"; else as stored. */
function vehicleWords(stored: string | null | undefined): string | null {
  const v = (stored ?? '').trim()
  if (!v) return null
  const m = v.match(/^(.+),\s*([a-z][a-z /-]*)$/)
  return m ? `${m[2]} ${m[1]}` : v
}

export function assignedDriver(b: Bk): AssignedDriver | null {
  const name = (b.driver_name ?? '').trim()
  if (!name) return null
  return { name, vehicle: vehicleWords(b.driver_vehicle), plate: (b.driver_plate ?? '').trim() || null }
}

/**
 * Build the driver-safe view of one paid transfer booking. `withPay: false`
 * (a regular driver) leaves out what MAPL pays for the ride:
 * that is the fleet manager's money, not the driver's, and it never reaches
 * that driver's browser.
 */
export function driverTrip(b: Bk, opts: { withPay?: boolean } = {}): DriverTrip | null {
  const leg = firstLeg(b)
  if (!leg) return null
  const withPay = opts.withPay !== false
  const dispatch = (b.dispatch ?? {}) as Record<string, string>
  const total = supplierPayout(Number(b.subtotal ?? 0))
  const isRT = leg.tripType === 'round_trip'
  const perLeg = isRT ? round2(total / 2) : total
  const payoutLegs: DriverPayoutLeg[] = [
    { leg: 'arrival', amount: perLeg, paid: !!dispatch.paid_first, paidAt: dispatch.paid_first ?? null },
  ]
  if (isRT) {
    payoutLegs.push({ leg: 'departure', amount: round2(total - perLeg), paid: !!dispatch.paid_second, paidAt: dispatch.paid_second ?? null })
  }
  return {
    id: b.id,
    ref: bookingRef(b.id),
    guestName: `${b.first_name ?? ''} ${b.last_name ?? ''}`.trim() || 'Guest',
    guestPhone: b.phone ?? null,
    passengers: leg.passengers,
    tripType: leg.tripType,
    hotel: leg.hotel,
    end: endWord(leg.zone),
    airport: leg.airport,
    specialRequests: b.special_requests ?? null,
    arrivalFlight: leg.arrivalFlight,
    arrivalAt: leg.arrivalAt,
    departureFlight: leg.departureFlight,
    departureAt: leg.departureAt,
    payoutTotal: withPay ? total : 0,
    payoutLegs: withPay ? payoutLegs : [],
    fullyPaid: withPay ? payoutLegs.every((p) => p.paid) : true,
    driver: assignedDriver(b),
    ...(leg.placeId ? { placeId: leg.placeId } : {}),
    pickupLeadMin: zonePickupLeadMin(leg.zone),
  }
}

/* ── Tours (driver-safe): itinerary only, NO money of any kind ── */

export interface DriverTourItem {
  title: string
  destination: string | null
  date: string | null // YYYY-MM-DD
  travelers: number
}

export interface DriverTour {
  id: string
  ref: string
  guestName: string
  guestPhone: string | null
  specialRequests: string | null
  items: DriverTourItem[]
  /** earliest tour date, for sorting */
  firstDate: string | null
  /** Where the guest is picked up, as booked (bookings.pickup). */
  pickup?: string | null
  /** 'HH:MM' on the local clock, set by the operator (bookings.pickup_time). */
  pickupTime?: string | null
  driver?: AssignedDriver | null
}

/** Build the driver-safe view of one paid tour booking. Tours have no driver
 *  payout model, so this deliberately carries ZERO price fields. */
export function driverTour(b: Bk): DriverTour | null {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const items: DriverTourItem[] = ((b.booking_items ?? []) as any[]).map((i) => ({
    title: i.title ?? 'Experience',
    destination: i.destination ?? null,
    date: i.date ?? null,
    travelers: i.travelers ?? 1,
  }))
  if (!items.length) return null
  const dates = items.map((i) => i.date).filter(Boolean).sort() as string[]
  return {
    id: b.id,
    ref: bookingRef(b.id),
    guestName: `${b.first_name ?? ''} ${b.last_name ?? ''}`.trim() || 'Guest',
    guestPhone: b.phone ?? null,
    specialRequests: b.special_requests ?? null,
    items,
    firstDate: dates[0] ?? null,
    pickup: (b.pickup ?? '').trim() || null,
    pickupTime: /^\d{2}:\d{2}$/.test(b.pickup_time ?? '') ? b.pickup_time : null,
    driver: assignedDriver(b),
  }
}

/** Sort key: the next thing the driver has to do (soonest upcoming leg first).
 *
 * Leg stamps are the local wall clock, so they must go through legInstantMs to
 * become real instants before any comparison with Date.now(). Comparing raw
 * puts every leg hours early: a trip drops out of the driver's upcoming list,
 * and off the top of the sort, hours before it is actually due. */
export function nextActionAt(t: DriverTrip): number {
  const now = Date.now()
  const times = [t.arrivalAt, t.departureAt]
    .filter(Boolean)
    .map((iso) => legInstantMs(iso as string))
  const upcoming = times.filter((ms) => ms >= now - 12 * 3600_000) // still active within 12h
  if (upcoming.length) return Math.min(...upcoming)
  // everything in the past: sort those after upcoming trips, most recent first
  return times.length ? Math.max(...times) + 1e15 : Number.MAX_SAFE_INTEGER
}
