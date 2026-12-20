import { describe, test, expect } from 'vitest'
import {
  dayEndInstant, dayStartInstant, endOfDayIso, fromWallMs, localDateKey, localHour, shiftDay, toWallMs, utcOffsetMs, wallInstantMs, wallIso,
} from '../../lib/local-time'
import { isPickupBookable, isExperienceDateBookable, earliestBookableExperienceDate, MIN_LEAD_TIME_HOURS } from '../../lib/booking-window'
import { TIME_ZONE } from '../../lib/region'

/**
 * Nassau changes its clocks, and the two sites this code comes from never do. Everything that turns a local time
 * into an instant goes through lib/local-time, so this holds that file to the time-zone database, every hour for
 * three days either side of every change to 2032, and to the two hours a year a clock cannot answer plainly.
 */

const HOUR = 3_600_000
const DAY = 24 * HOUR

/** The offset as Intl prints it ("GMT-05:00"): another road to the answer than the one lib/local-time takes. */
const printed = new Intl.DateTimeFormat('en-US', { timeZone: TIME_ZONE, timeZoneName: 'longOffset' })
function offsetOf(ms: number): number {
  const name = printed.formatToParts(ms).find((p) => p.type === 'timeZoneName')!.value
  const m = /^GMT([+-])(\d\d):(\d\d)$/.exec(name)!
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60_000
}

/** Every instant the offset changes between two dates, found by looking, never typed. */
function changes(from: number, to: number): number[] {
  const out: number[] = []
  for (let t = from; t < to; t += DAY) {
    if (offsetOf(t) === offsetOf(t + DAY)) continue
    let lo = t, hi = t + DAY
    while (hi - lo > 60_000) { const mid = Math.floor((lo + hi) / 2 / 60_000) * 60_000; if (offsetOf(mid) === offsetOf(lo)) lo = mid; else hi = mid }
    out.push(hi)
  }
  return out
}
const CHANGES = changes(Date.UTC(2026, 0, 1), Date.UTC(2032, 11, 31))

describe('the clock is the time-zone database\'s', () => {
  test('Nassau changes its clocks twice a year, so a fixed offset would be wrong for most of it', () => {
    expect(CHANGES).toHaveLength(14)
    const hours = new Set(CHANGES.flatMap((t) => [offsetOf(t - HOUR), offsetOf(t)]).map((o) => o / HOUR))
    expect(hours).toEqual(new Set([-5, -4]))
  })

  test('every hour for three days either side of every change, and noon of every day to 2032', () => {
    for (const c of CHANGES) for (let t = c - 3 * DAY; t <= c + 3 * DAY; t += HOUR / 4) expect(utcOffsetMs(t), new Date(t).toISOString()).toBe(offsetOf(t))
    for (let t = Date.UTC(2026, 0, 1, 12); t < Date.UTC(2032, 11, 31); t += DAY) expect(utcOffsetMs(t), new Date(t).toISOString()).toBe(offsetOf(t))
  })

  test('a real instant goes to the wall clock and back, but for the hour that happens twice', () => {
    for (const c of CHANGES) {
      for (let t = c - 2 * DAY; t <= c + 2 * DAY; t += HOUR / 4) {
        const back = fromWallMs(toWallMs(t))
        if (back !== t) {
          // Only the second running of the repeated hour reads as the first one.
          expect(back).toBe(t - HOUR)
          expect(toWallMs(back)).toBe(toWallMs(t))
        }
      }
    }
  })
})

describe('what it means for a trip', () => {
  test('2:30 PM is 2:30 PM in both seasons, and not the same distance from UTC', () => {
    expect(new Date(wallInstantMs('2027-01-06T14:30:00.000Z')).toISOString()).toBe('2027-01-06T19:30:00.000Z')
    expect(new Date(wallInstantMs('2027-07-04T14:30:00.000Z')).toISOString()).toBe('2027-07-04T18:30:00.000Z')
    expect(wallIso(Date.parse('2027-07-04T18:30:00Z'))).toBe('2027-07-04T14:30:00.000Z')
    expect(wallIso(Date.parse('2027-01-06T19:30:00Z'))).toBe('2027-01-06T14:30:00.000Z')
  })

  test('the hour that happens twice (Nov 7 2027) is read as its first running: an hour early at worst, never late', () => {
    expect(new Date(wallInstantMs('2027-11-07T01:30:00.000Z')).toISOString()).toBe('2027-11-07T05:30:00.000Z')
    expect(new Date(wallInstantMs('2027-11-07T02:30:00.000Z')).toISOString()).toBe('2027-11-07T07:30:00.000Z')
  })

  test('the hour that does not happen (Mar 14 2027) is read on the clock that was running', () => {
    const t = wallInstantMs('2027-03-14T02:30:00.000Z')
    expect(new Date(t).toISOString()).toBe('2027-03-14T07:30:00.000Z')
    expect(wallIso(t)).toBe('2027-03-14T03:30:00.000Z')
  })

  test('days are whole on the calendar though the clock makes them 23 or 25 hours long', () => {
    expect(dayEndInstant('2027-03-14') - dayStartInstant('2027-03-14')).toBe(23 * HOUR)
    expect(dayEndInstant('2027-11-07') - dayStartInstant('2027-11-07')).toBe(25 * HOUR)
    expect(dayEndInstant('2027-11-07')).toBe(dayStartInstant('2027-11-08'))
    expect(shiftDay('2027-11-06', 1)).toBe('2027-11-07')
    expect(shiftDay('2027-03-01', -1)).toBe('2027-02-28')
    // Late on the long day, "in 24 hours" is still the same day; tomorrow is not.
    const lateNight = wallInstantMs('2027-11-07T00:30:00.000Z')
    expect(localDateKey(lateNight + DAY)).toBe('2027-11-07')
    expect(shiftDay(localDateKey(lateNight), 1)).toBe('2027-11-08')
  })

  test('a code\'s last day ends at 11:59:59 PM in Nassau, summer and winter', () => {
    expect(endOfDayIso('2027-07-04')).toBe('2027-07-05T03:59:59.000Z')
    expect(endOfDayIso('2027-12-31')).toBe('2028-01-01T04:59:59.000Z')
    for (const day of ['2027-07-04', '2027-12-31', '2027-03-14', '2027-11-07']) expect(localDateKey(Date.parse(endOfDayIso(day)))).toBe(day)
  })

  test('the 12-hour rule holds to the minute in both seasons', () => {
    for (const pickup of ['2027-01-20T15:00', '2027-07-20T15:00', '2027-03-14T15:00', '2027-11-07T15:00']) {
      const at = wallInstantMs(`${pickup}:00.000Z`)
      expect(isPickupBookable(pickup, new Date(at - MIN_LEAD_TIME_HOURS * HOUR)), pickup).toBe(true)
      expect(isPickupBookable(pickup, new Date(at - MIN_LEAD_TIME_HOURS * HOUR + 60_000)), pickup).toBe(false)
    }
  })

  test('a tour is sold until noon in Nassau the day before, summer and winter', () => {
    for (const day of ['2027-01-20', '2027-07-20']) {
      const noonBefore = wallInstantMs(`${shiftDay(day, -1)}T12:00:00.000Z`)
      expect(isExperienceDateBookable(day, new Date(noonBefore)), day).toBe(true)
      expect(isExperienceDateBookable(day, new Date(noonBefore + 60_000)), day).toBe(false)
      expect(earliestBookableExperienceDate(new Date(noonBefore)), day).toBe(day)
    }
  })

  test('the hour on the clock is Nassau\'s', () => {
    expect(localHour(Date.parse('2027-01-06T14:30:00Z'))).toBe(9)
    expect(localHour(Date.parse('2027-07-06T13:30:00Z'))).toBe(9)
  })

  test('an unreadable time is NaN, never a date', () => {
    expect(wallInstantMs('soon')).toBeNaN()
    expect(dayStartInstant('2027-13-40')).toBeNaN()
    expect(utcOffsetMs(NaN)).toBeNaN()
  })
})
