import { localDateKey, localHour, wallInstantMs } from './local-time'
/**
 * When the day-of email for a ride is due, as pure functions (no email or
 * database imports), so the driver portal's change rules (lib/dispatch-change)
 * can say when a guest will hear about a change using the very rule the
 * hourly job sends by. lib/dayof.ts re-exports all of it; nothing here may
 * differ from what that job does.
 */

export type DayOfLeg = 'arrival' | 'departure'

/** The hour (0 to 23) and the calendar day on Nassau's clock, for a real instant (lib/local-time). */
export { localDateKey, localHour }

/**
 * The real instant of a stored leg time: the same rule as lib/dispatch
 * legInstantMs (lib/local-time).
 */
const instantOf = wallInstantMs

/**
 * Is this leg's day-of email due right now?
 *
 * Two ways to qualify, so a dawn pickup is not emailed while the guest sleeps:
 *   • within 13 hours of the pickup, which reaches a 7 AM airport run at 6 PM
 *     the evening before, while they can still act on it; or
 *   • the same local calendar day, once it is 5 AM there.
 *
 * Never after the fact: once the pickup time passes, the email is only noise,
 * and the guest is already in the car.
 */
export function isDue(legIso: string, nowMs: number): boolean {
  const at = instantOf(legIso)
  const hoursAway = (at - nowMs) / 3_600_000
  if (hoursAway <= 0) return false
  if (hoursAway <= 13) return true
  return localDateKey(at) === localDateKey(nowMs) && localHour(nowMs) >= 5
}

/**
 * How long the day-of email waits for somebody to be named to drive. A new ride is stamped with the default driver
 * (lib/dispatch DEFAULT_DRIVER, Jermaine since Dec 24 2026), but dispatch can clear it, a ride paid before then carried
 * nobody, and the site ran without one; a ride whose driver is never recorded would otherwise get no day-of email at
 * all, and the guest's last word from us would be a confirmation weeks old.
 */
export const NO_DRIVER_WAIT_HOURS = 6
/** From this hour in Nassau an early ride tomorrow is not kept waiting either: six hours before 7 AM is 1 AM. */
export const NO_DRIVER_EVENING_HOUR = 20

/**
 * May this leg's email go before anybody has been named to drive it? Once the ride is six hours away, or from 8 PM the
 * evening before one that is due by then (isDue: within 13 hours). The email then says we are confirming who drives.
 */
export function sendsWithoutDriver(legIso: string, nowMs: number): boolean {
  const at = instantOf(legIso)
  const hoursAway = (at - nowMs) / 3_600_000
  if (hoursAway <= 0) return false
  if (hoursAway <= NO_DRIVER_WAIT_HOURS) return true
  return hoursAway <= 13 && localDateKey(at) !== localDateKey(nowMs) && localHour(nowMs) >= NO_DRIVER_EVENING_HOUR
}

export const stampKey = (leg: DayOfLeg) => (leg === 'arrival' ? 'dayof_arrival_sent' : 'dayof_departure_sent')

/**
 * Where a withheld send is recorded: a claim that was won, then not sent
 * because the booking had stopped being paid. Deliberately NOT the sent key;
 * see lib/dayof.ts.
 */
export const withheldKey = (leg: DayOfLeg) => (leg === 'arrival' ? 'dayof_arrival_withheld' : 'dayof_departure_withheld')
