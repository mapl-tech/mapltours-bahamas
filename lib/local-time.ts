import { TIME_ZONE } from './region'

/**
 * Nassau's clock, which moves: Eastern Standard Time in winter (UTC-5) and Eastern Daylight Time in summer
 * (UTC-4), changing on the same two Sundays as the eastern United States.
 *
 * The two MAPL Tours sites this code comes from, Jamaica's and the Dominican Republic's, stand in countries that
 * never change their clocks, so they add and take away one fixed number of hours. Here that number is different in
 * March than in February, and a typed one would put every summer pickup, day-of email and refund boundary an hour
 * out. So nothing on this site knows an offset: everything that turns a local time into an instant, or back, asks
 * this file, and this file asks the time-zone database (Intl) what the offset is at that very moment.
 *
 * How times are stored (unchanged from the other sites): a ride's landing or pickup is the local wall clock as the
 * guest typed it, carrying a Z ("2027-07-04T14:30:00.000Z" is 2:30 PM in Nassau, whatever the season). `wallMs` below
 * is that stored value as a number. An INSTANT is a real moment (Date.now(), a payment's time).
 *
 * Pure, with no I/O: safe in the browser, on the server and in the emails. tests/unit/local-time.spec.ts holds it to
 * the time-zone database every hour round each clock change to 2032.
 */

const MINUTE = 60_000
const HOUR = 3_600_000
const DAY = 24 * HOUR

const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: TIME_ZONE, hourCycle: 'h23',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
})

/** Offsets by quarter hour: no zone here changes its clock at any other minute, and a calendar asks for hundreds. */
const known = new Map<number, number>()

/** How far Nassau's clock stands from UTC at a real instant, in milliseconds: -18,000,000 in winter, -14,400,000 in summer. */
export function utcOffsetMs(instantMs: number): number {
  if (!Number.isFinite(instantMs)) return NaN
  const slot = Math.floor(instantMs / (15 * MINUTE))
  const hit = known.get(slot)
  if (hit !== undefined) return hit
  const at = slot * 15 * MINUTE
  const part: Record<string, number> = {}
  for (const p of clock.formatToParts(at)) if (p.type !== 'literal') part[p.type] = Number(p.value)
  const offset = Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute, part.second) - at
  if (known.size > 20_000) known.clear()
  known.set(slot, offset)
  return offset
}

/** A real instant as the local wall clock, in the stored form's milliseconds. */
export function toWallMs(instantMs: number): number {
  return instantMs + utcOffsetMs(instantMs)
}

/** A real instant as the local wall clock in the stored form: "2027-07-04T14:30:00.000Z" for 2:30 PM in Nassau. */
export function wallIso(instantMs: number): string {
  return new Date(toWallMs(instantMs)).toISOString()
}

/**
 * The real instant of a local wall-clock time (in the stored form's milliseconds). NaN for a time that cannot be read.
 *
 * Two hours a year are not plain. When the clocks go back, 1:00 to 2:00 AM happens twice: the first one is meant, so
 * a driver is an hour early at worst, never an hour late. When they go forward, 2:00 to 3:00 AM does not happen: a
 * time typed inside it is read on the clock that was running, and lands an hour later on the new one.
 */
export function fromWallMs(wallMs: number): number {
  if (!Number.isFinite(wallMs)) return NaN
  const before = utcOffsetMs(wallMs - DAY)
  const after = utcOffsetMs(wallMs + DAY)
  if (before === after) return wallMs - before
  const real = [wallMs - before, wallMs - after].filter((t) => t + utcOffsetMs(t) === wallMs)
  return real.length ? Math.min(...real) : wallMs - before
}

/** The real instant of a stored leg time ("2027-07-04T14:30:00.000Z"). NaN when it cannot be read. */
export function wallInstantMs(storedIso: string): number {
  return fromWallMs(Date.parse(storedIso))
}

/** The local calendar day of a real instant, YYYY-MM-DD. */
export function localDateKey(instantMs: number): string {
  return wallIso(instantMs).slice(0, 10)
}

/** The hour on the local clock at a real instant, 0 to 23. */
export function localHour(instantMs: number): number {
  return new Date(toWallMs(instantMs)).getUTCHours()
}

/** A calendar day moved by whole days: pure calendar arithmetic, so a 23 or 25 hour day never skips or repeats one. */
export function shiftDay(ymd: string, days: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)
}

/** The instant a local calendar day begins, 00:00 on the local clock. NaN when it is not a date. */
export function dayStartInstant(ymd: string): number {
  return fromWallMs(Date.parse(`${ymd}T00:00:00Z`))
}

/** The instant a local calendar day ends: midnight, the next one's beginning. NaN when it is not a date. */
export function dayEndInstant(ymd: string): number {
  return fromWallMs(Date.parse(`${ymd}T00:00:00Z`) + DAY)
}

/** The last second of a local calendar day as a real instant's ISO time: how a discount code's last day is saved. */
export function endOfDayIso(ymd: string): string {
  return new Date(dayEndInstant(ymd) - 1000).toISOString()
}
