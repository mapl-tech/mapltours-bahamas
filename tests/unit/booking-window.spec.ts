import { afterAll, describe, test, expect } from 'vitest'
import {
  isExperienceDateBookable,
  earliestBookableExperienceDate,
  isPickupBookable,
  areTransferLegsBookable,
  leadTimeCutoff,
  MIN_LEAD_TIME_HOURS,
  earliestServiceStart,
  wallClockZ,
} from '../../lib/booking-window'

// Nassau is UTC-4 from March to November, so a summer day D begins at D 04:00Z, and UTC-5 in winter, when it begins at
// D 05:00Z (lib/local-time; local-time.spec.ts holds the clock itself). Instants are typed here, never worked out.
const at = (iso: string) => new Date(iso)

describe('experiences, date-only with an assumed midnight start', () => {
  test('a date whose local midnight is beyond the cutoff is bookable', () => {
    // now 03:00Z → cutoff 15:00Z the same day; Aug 16 starts 04:00Z, which is later.
    expect(isExperienceDateBookable('2026-08-16', at('2026-08-15T03:00:00Z'))).toBe(true)
  })

  test('the next day is bookable until noon local time, then refused', () => {
    // now 15:59Z (11:59 local) → cutoff Aug 16 03:59Z; Aug 16 starts 04:00Z, which is later.
    expect(isExperienceDateBookable('2026-08-16', at('2026-08-15T15:59:00Z'))).toBe(true)
    // now 17:00Z (13:00 local) → cutoff Aug 16 05:00Z; Aug 16 starts 04:00Z, which is sooner.
    expect(isExperienceDateBookable('2026-08-16', at('2026-08-15T17:00:00Z'))).toBe(false)
  })

  test('the day after is bookable in both cases', () => {
    expect(isExperienceDateBookable('2026-08-17', at('2026-08-15T10:00:00Z'))).toBe(true)
    expect(isExperienceDateBookable('2026-08-17', at('2026-08-15T23:00:00Z'))).toBe(true)
  })

  test('same-day is never bookable', () => {
    expect(isExperienceDateBookable('2026-08-15', at('2026-08-15T00:01:00Z'))).toBe(false)
    expect(isExperienceDateBookable('2026-08-15', at('2026-08-15T12:00:00Z'))).toBe(false)
  })

  test('past dates are refused, which the old check also did', () => {
    expect(isExperienceDateBookable('2026-08-14', at('2026-08-15T12:00:00Z'))).toBe(false)
    expect(isExperienceDateBookable('2020-01-01', at('2026-08-15T12:00:00Z'))).toBe(false)
  })

  test('exact boundary: local midnight landing precisely on the cutoff is allowed', () => {
    // cutoff === Aug 17 04:00Z exactly (noon local time the day before).
    expect(isExperienceDateBookable('2026-08-17', at('2026-08-16T16:00:00Z'))).toBe(true)
    // one second later, Aug 17 is inside the window.
    expect(isExperienceDateBookable('2026-08-17', at('2026-08-16T16:00:01Z'))).toBe(false)
  })

  test('in winter the day begins an hour later in UTC, and noon the day before is still the last moment', () => {
    // cutoff === Jan 16 05:00Z exactly, the midnight Jan 16 begins at (noon local time on the 15th is 17:00Z).
    expect(isExperienceDateBookable('2027-01-16', at('2027-01-15T17:00:00Z'))).toBe(true)
    expect(isExperienceDateBookable('2027-01-16', at('2027-01-15T17:00:01Z'))).toBe(false)
    expect(earliestBookableExperienceDate(at('2027-01-15T17:00:00Z'))).toBe('2027-01-16')
    expect(earliestBookableExperienceDate(at('2027-01-15T17:00:01Z'))).toBe('2027-01-17')
  })

  test('accepts a full ISO timestamp by reading its date part', () => {
    expect(isExperienceDateBookable('2026-08-20T00:00:00.000Z', at('2026-08-15T10:00:00Z'))).toBe(true)
  })

  test('unparseable dates fail closed', () => {
    for (const bad of ['', 'tomorrow', '15-08-2026', '2026-13-45', 'null']) {
      expect(isExperienceDateBookable(bad, at('2026-08-15T10:00:00Z'))).toBe(false)
    }
  })
})

describe('earliestBookableExperienceDate', () => {
  test('always returns a date that passes the check', () => {
    for (const iso of [
      '2026-08-15T00:00:00Z', '2026-08-15T03:59:00Z', '2026-08-15T04:00:00Z',
      '2026-08-15T12:00:00Z', '2026-08-15T23:59:00Z', '2026-12-31T22:00:00Z',
    ]) {
      const now = at(iso)
      const earliest = earliestBookableExperienceDate(now)
      expect(isExperienceDateBookable(earliest, now)).toBe(true)
    }
  })

  test('the day before the answer is NOT bookable, so it really is the earliest', () => {
    const now = at('2026-08-15T12:00:00Z')
    const earliest = earliestBookableExperienceDate(now)
    const dayBefore = new Date(Date.parse(earliest + 'T00:00:00Z') - 86_400_000)
      .toISOString().slice(0, 10)
    expect(isExperienceDateBookable(dayBefore, now)).toBe(false)
  })
})

describe('transfers, exact because pickups carry a real time', () => {
  // Leg timestamps are local WALL-CLOCK with a Z suffix (lib/dispatch
  // convention): '…T12:00:00Z' means noon local time, whose real instant is
  // 16:00 UTC. `now` below is a true instant — 12:00 UTC = 08:00 local.
  const now = at('2026-08-15T12:00:00Z')

  test('exactly 12 hours ahead is allowed', () => {
    // 20:00 local today = 00:00 UTC tomorrow = now + exactly 12h.
    expect(isPickupBookable('2026-08-15T20:00:00Z', now)).toBe(true)
  })

  test('one minute inside the window is refused', () => {
    expect(isPickupBookable('2026-08-15T19:59:00Z', now)).toBe(false)
  })

  test('the 12h window is measured in real hours, not a 16h phantom', () => {
    // Regression: raw Date.parse read the wall-clock as UTC, landing 4 hours
    // early. 21:00 local today = 01:00 UTC tomorrow = 13 real hours from
    // `now`. Must book.
    expect(isPickupBookable('2026-08-15T21:00:00Z', now)).toBe(true)
    // And 11 real hours out must still be refused: 19:00 local today.
    expect(isPickupBookable('2026-08-15T19:00:00Z', now)).toBe(false)
  })

  test('an 11:45 landing tomorrow books until 23:45 tonight, local time', () => {
    // Asked at 18:22 local (22:22Z) about Sunday 11:45 (15:45Z): the cutoff is 03:45Z.
    expect(isPickupBookable('2026-10-18T11:45:00Z', at('2026-10-17T22:22:00Z'))).toBe(true)
    expect(isPickupBookable('2026-10-18T11:45:00Z', at('2026-10-18T03:45:00Z'))).toBe(true)
    expect(isPickupBookable('2026-10-18T11:45:00Z', at('2026-10-18T03:46:00Z'))).toBe(false)
  })

  test('a winter pickup is 12 real hours away too, on a clock five hours from UTC', () => {
    // Asked at 08:00 local (13:00Z) on Jan 15: 20:00 local that night is 01:00Z, exactly 12 hours on.
    expect(isPickupBookable('2027-01-15T20:00:00Z', at('2027-01-15T13:00:00Z'))).toBe(true)
    expect(isPickupBookable('2027-01-15T19:59:00Z', at('2027-01-15T13:00:00Z'))).toBe(false)
  })

  test('comfortably ahead is allowed, past is refused', () => {
    expect(isPickupBookable('2026-09-01T08:00:00Z', now)).toBe(true)
    expect(isPickupBookable('2026-08-14T08:00:00Z', now)).toBe(false)
  })

  test('unparseable timestamps fail closed', () => {
    expect(isPickupBookable('not-a-date', now)).toBe(false)
    expect(isPickupBookable('', now)).toBe(false)
  })
})

describe('transfer legs', () => {
  const now = at('2026-08-15T12:00:00Z')

  test('both legs clear the window', () => {
    expect(areTransferLegsBookable(
      { arrivalAt: '2026-08-20T09:00:00Z', departureAt: '2026-08-27T15:00:00Z' }, now,
    )).toBe(true)
  })

  test('a too-soon arrival blocks it even when the return is far out', () => {
    expect(areTransferLegsBookable(
      { arrivalAt: '2026-08-15T15:00:00Z', departureAt: '2026-09-27T15:00:00Z' }, now,
    )).toBe(false)
  })

  test('a departure-only one-way is still checked', () => {
    expect(areTransferLegsBookable({ departureAt: '2026-08-15T18:00:00Z' }, now)).toBe(false)
    expect(areTransferLegsBookable({ departureAt: '2026-08-30T18:00:00Z' }, now)).toBe(true)
  })

  test('nothing scheduled is not rejected here, other validation owns that', () => {
    expect(areTransferLegsBookable({}, now)).toBe(true)
    expect(areTransferLegsBookable({ arrivalAt: null, departureAt: null }, now)).toBe(true)
  })
})

test('the window is 12 hours', () => {
  expect(MIN_LEAD_TIME_HOURS).toBe(12)
  const now = at('2026-08-15T12:00:00Z')
  expect(leadTimeCutoff(now).toISOString()).toBe('2026-08-16T00:00:00.000Z')
})

describe('earliestServiceStart', () => {
  test('takes the earliest tour date, as local midnight', () => {
    const start = earliestServiceStart([
      { date: '2026-09-20' }, { date: '2026-09-14' }, { date: '2026-09-30' },
    ])
    expect(start?.toISOString()).toBe('2026-09-14T04:00:00.000Z')
  })

  // A leg timestamp is not a real instant. The transfers checkout stores what
  // the guest typed, and a datetime-local value carries no zone, so what lands
  // in the column is
  // the guest's typed local wall-clock wearing a Z. lib/dispatch.ts reads it
  // back that way (legInstantMs) and so does isPickupBookable in this very file;
  // read raw here, the refund gate would close four or five hours early on every
  // transfer.
  test('reads a transfer leg as local wall-clock, not as the instant it is written as', () => {
    const start = earliestServiceStart([
      { arrival_at: '2026-09-14T18:30:00.000Z', departure_at: '2026-09-21T09:00:00.000Z' },
    ])
    // 6:30 PM in Nassau is 10:30 PM UTC in September, and 11:30 PM in January.
    expect(start?.toISOString()).toBe('2026-09-14T22:30:00.000Z')
    expect(earliestServiceStart([{ arrival_at: '2027-01-14T18:30:00.000Z' }])?.toISOString()).toBe('2027-01-14T23:30:00.000Z')
  })

  test('a leg time replaces the item date rather than competing with it', () => {
    // Both fields are set on every transfer row, the date being a
    // denormalized copy of the arrival day. Taking the minimum let midnight
    // win, so a 9 PM pickup counted as delivered from midnight that morning.
    const start = earliestServiceStart([
      { date: '2026-09-14', arrival_at: '2026-09-14T21:00:00.000Z' },
    ])
    expect(start?.toISOString()).toBe('2026-09-15T01:00:00.000Z')
  })

  test('takes the earliest across mixed shapes', () => {
    const start = earliestServiceStart([
      { date: '2026-09-20' },
      { arrival_at: '2026-09-15T02:00:00.000Z' },
    ])
    // The transfer leg, 2 AM local on the 15th, is 6 AM UTC.
    expect(start?.toISOString()).toBe('2026-09-15T06:00:00.000Z')
  })

  test('null when nothing has a usable time', () => {
    expect(earliestServiceStart([])).toBeNull()
    expect(earliestServiceStart([{ date: null, arrival_at: null }])).toBeNull()
    expect(earliestServiceStart([{ date: 'garbage' }])).toBeNull()
  })

  test('ignores unusable entries but keeps good ones', () => {
    const start = earliestServiceStart([{ date: 'garbage' }, { date: '2026-09-14' }])
    expect(start?.toISOString()).toBe('2026-09-14T04:00:00.000Z')
  })
})

describe('the 12 hours are the same 12 hours whatever zone the server runs in', () => {
  // The checkout route hands this rule the guest's typed time, with no zone on it. Read in the server's own zone, a
  // server in New York let a ride be booked 8 hours ahead and one in Tokyo refused a ride 20 hours ahead. Netlify's
  // runs in UTC, where the old reading was right.
  const original = process.env.TZ
  afterAll(() => { process.env.TZ = original })
  // Noon in Nassau, summer and winter: rides may be booked from midnight.
  const now = at('2026-08-15T16:00:00Z')
  const NOONS = [{ noon: now, day: '2026-08-15', next: '2026-08-16' }, { noon: at('2027-01-15T17:00:00Z'), day: '2027-01-15', next: '2027-01-16' }]
  test.each(['UTC', 'America/New_York', 'America/Nassau', 'Asia/Tokyo'])('%s', (tz) => {
    process.env.TZ = tz
    for (const { noon, day, next } of NOONS) {
      expect(isPickupBookable(`${next}T00:00`, noon)).toBe(true)
      expect(isPickupBookable(`${day}T23:59`, noon)).toBe(false)
      expect(areTransferLegsBookable({ arrivalAt: `${next}T00:00`, departureAt: `${next}T09:00` }, noon)).toBe(true)
      expect(areTransferLegsBookable({ arrivalAt: `${day}T23:59`, departureAt: `${next}T09:00` }, noon)).toBe(false)
      // As stored, with the Z already on it: the same answer.
      expect(isPickupBookable(`${next}T00:00:00.000Z`, noon)).toBe(true)
      expect(isPickupBookable(`${day}T23:59:00.000Z`, noon)).toBe(false)
    }
  })
  test('only a bare wall clock gains the Z; anything else is left as it is, and nonsense still fails', () => {
    expect(wallClockZ('2026-08-16T00:00')).toBe('2026-08-16T00:00Z')
    expect(wallClockZ('2026-08-16T00:00:30')).toBe('2026-08-16T00:00:30Z')
    for (const v of ['2026-08-16T00:00Z', '2026-08-16T00:00:00-04:00', '2026-08-16', 'soon', '']) expect(wallClockZ(v), v).toBe(v)
    for (const v of ['soon', '', '2026-13-45T00:00']) expect(isPickupBookable(v, now), v).toBe(false)
  })
})
