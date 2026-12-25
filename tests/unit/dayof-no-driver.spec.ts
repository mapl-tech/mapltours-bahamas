import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { render } from '@react-email/render'
import { blockedReason, sendDayOf, stampKey } from '../../lib/dayof'
import { NO_DRIVER_EVENING_HOUR, NO_DRIVER_WAIT_HOURS, isDue, sendsWithoutDriver } from '../../lib/dayof-rules'
import { autoStepDone, dayOfNoDriverKey } from '../../lib/dispatch'
import { toldBefore } from '../../lib/driver-update'
import { sendEmail } from '../../lib/email/send'
import { wallIso } from '../../lib/local-time'

/**
 * A ride nobody has been named to drive: one paid before the default driver (lib/dispatch DEFAULT_DRIVER, Jermaine
 * since Dec 24 2026), or cleared by dispatch. The day-of email used to wait for one for ever: a guest whose driver was never recorded got nothing on
 * the day. It now waits until the ride is six hours away (or 8 PM the evening before an early one), then goes as it is,
 * says we are confirming who drives, and records that it named nobody, so the dispatch desk is asked for a driver update
 * and that update introduces the driver instead of saying it replaces one.
 */
vi.mock('../../lib/email/send', () => ({
  sendEmail: vi.fn(async () => ({ ok: true, id: 'em_1' })),
  opsBcc: () => [],
}))
const sendEmailMock = vi.mocked(sendEmail)

interface Row { [k: string]: unknown }
const HOUR = 3_600_000
/** An instant on Nassau's clock: winter there is five hours behind UTC. */
const nassau = (date: string, hour: number, minute = 0) => Date.parse(`${date}T00:00:00Z`) + (hour + 5) * HOUR + minute * 60_000
const DAY = '2027-01-12'
const EVE = '2027-01-11'

/** A ride whose arrival or pickup is at `atMs`, with nobody named to drive. */
function ride(leg: 'arrival' | 'departure', atMs: number, over: Row = {}): Row {
  const arrival = leg === 'arrival'
  return {
    id: 'b1c2d3e4-0000-4000-8000-000000000000',
    status: 'paid',
    booking_type: 'transfer',
    email: 'guest@example.com',
    first_name: 'Andre',
    driver_name: null, driver_phone: null, driver_vehicle: null, driver_plate: null,
    dispatch: {},
    booking_items: [{
      item_type: 'transfer', hotel: 'Grand Hyatt Baha Mar', airport: 'NAS', zone: 'NAS:cable-beach', trip_type: 'one_way', passengers: 2,
      arrival_at: arrival ? wallIso(atMs) : null, arrival_flight: arrival ? 'AA123' : null,
      departure_at: arrival ? null : wallIso(atMs), departure_flight: arrival ? null : 'AA124',
    }],
    ...over,
  }
}
const NAMED = { driver_name: 'Marcus Rolle', driver_phone: '+1 242 555 0100', driver_vehicle: 'Toyota HiAce, silver', driver_plate: 'TX 123' }

/** merge_dispatch as the database runs it, on the row's own dispatch map; `failPatch` makes a patch holding that key fail. */
function svcFor(row: Row, opts: { failPatch?: string; fresh?: Row } = {}) {
  const dispatch = row.dispatch as Record<string, unknown>
  const calls: Row[] = []
  const svc = {
    calls,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rpc: async (_fn: string, args: any) => {
      calls.push(args)
      if (opts.failPatch && opts.failPatch in (args.p_patch ?? {}) && !args.p_only_if_absent) return { data: null, error: { message: 'connection reset' } }
      if (args.p_only_if_absent && dispatch[args.p_only_if_absent] !== undefined) return { data: [], error: null }
      for (const k of (args.p_remove ?? []) as string[]) delete dispatch[k]
      Object.assign(dispatch, args.p_patch ?? {})
      return { data: [{ id: row.id }], error: null }
    },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { status: row.status, ...(opts.fresh ?? {}) }, error: null }) }) }) }),
  }
  return svc
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const send = (svc: unknown, row: Row, leg: 'arrival' | 'departure', opts?: { force?: boolean }) => sendDayOf(svc as any, row as any, leg, opts)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mail = () => sendEmailMock.mock.calls[0][0] as any
const words = async () => (await render(mail().react, { plainText: true })).replace(/\s+/g, ' ')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  sendEmailMock.mockClear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('when it stops waiting for a driver', () => {
  test('six hours before the ride, and not before', () => {
    expect(NO_DRIVER_WAIT_HOURS).toBe(6)
    const at = nassau(DAY, 15)
    const iso = wallIso(at)
    expect(sendsWithoutDriver(iso, at - 6 * HOUR - 60_000)).toBe(false)
    expect(sendsWithoutDriver(iso, at - 6 * HOUR)).toBe(true)
    expect(sendsWithoutDriver(iso, at - 60_000)).toBe(true)
    expect(sendsWithoutDriver(iso, at)).toBe(false)
  })

  test('an early ride: 8 PM the evening before, never in the middle of the night', () => {
    expect(NO_DRIVER_EVENING_HOUR).toBe(20)
    const iso = wallIso(nassau(DAY, 7, 30))
    expect(sendsWithoutDriver(iso, nassau(EVE, 19))).toBe(false)
    expect(sendsWithoutDriver(iso, nassau(EVE, 20))).toBe(true)
    // Only a ride the hourly job would send for by then: ten in the morning is fourteen hours off, so it waits for six.
    const later = wallIso(nassau(DAY, 10))
    expect(isDue(later, nassau(EVE, 20))).toBe(false)
    expect(sendsWithoutDriver(later, nassau(EVE, 20))).toBe(false)
    // The same day, the six hours hold, whatever the hour.
    expect(sendsWithoutDriver(wallIso(nassau(DAY, 23, 30)), nassau(DAY, 17))).toBe(false)
  })

  test('every ride gets it in time: each hour of the day, some hourly run before the ride may send', () => {
    for (let hour = 0; hour < 24; hour++) {
      const at = nassau(DAY, hour, 15)
      const iso = wallIso(at)
      const runs = Array.from({ length: 26 }, (_, i) => Math.floor(at / HOUR) * HOUR - i * HOUR).filter((t) => t < at && isDue(iso, t) && sendsWithoutDriver(iso, t))
      const first = Math.min(...runs)
      expect(runs.length, `${hour}:15`).toBeGreaterThan(0)
      // Five hours or more before the ride, so an airport pickup or a flight home is never news at the door.
      expect((at - first) / HOUR, `${hour}:15`).toBeGreaterThanOrEqual(5)
    }
  })

  test('the reason says it is waiting, then nothing holds it; a named driver never waits', () => {
    const at = nassau(DAY, 15)
    vi.setSystemTime(at - 9 * HOUR)
    expect(blockedReason(ride('arrival', at), 'arrival')).toBe('driver not assigned yet; it goes without one six hours before the ride')
    expect(blockedReason(ride('arrival', at, NAMED), 'arrival')).toBeNull()
    vi.setSystemTime(at - 5 * HOUR)
    expect(blockedReason(ride('arrival', at), 'arrival')).toBeNull()
    // Never for a ride that is over, unpaid or days away.
    expect(blockedReason(ride('arrival', at - 6 * HOUR), 'arrival')).toBe('pickup time has passed')
    expect(blockedReason(ride('arrival', at, { status: 'refunded' }), 'arrival')).toBe('booking is not paid')
    expect(blockedReason(ride('arrival', at + 72 * HOUR), 'arrival')).toMatch(/^not until 2027-01-15/)
  })
})

describe('what it says, and what it records', () => {
  test('an arrival: the pickup, the sign and the way to reach a person; no name, no number, nothing to look for that is not there', async () => {
    const at = nassau(DAY, 15)
    vi.setSystemTime(at - 5 * HOUR)
    const row = ride('arrival', at)
    const res = await send(svcFor(row), row, 'arrival')
    expect(res).toMatchObject({ ok: true, sentTo: 'guest@example.com' })
    expect(mail().subject).toMatch(/^Today: your MAPL Tours Bahamas pickup at Nassau airport \(MAPL-/)
    const t = await words()
    expect(t).toContain('Your driver will be waiting at arrivals with your name.')
    expect(t).toContain('We are confirming who is driving you, and will email you their name, number, vehicle and plate. Your ride is booked, and there is nothing you need to do.')
    expect(t).toContain('If you do not see each other within a few minutes, reply to this email and we will call the driver for you.')
    expect(t).toContain('3:00 PM')
    expect(t).not.toMatch(/WhatsApp|Being confirmed|listed above|null|undefined/)
  })

  test('a ride to the airport: the pickup time and the hours the airport asks for, with no vehicle to look for', async () => {
    const at = nassau(DAY, 15)
    vi.setSystemTime(at - 5 * HOUR)
    const row = ride('departure', at)
    await send(svcFor(row), row, 'departure')
    const t = await words()
    expect(mail().subject).toMatch(/^Today: your ride to the airport \(MAPL-/)
    expect(t).toContain('Your driver will be waiting outside.')
    expect(t).toContain('the airport asks for 3 hours')
    expect(t).not.toMatch(/WhatsApp|Being confirmed|listed above/)
  })

  test('it is recorded as an email that named nobody, beside its stamp: the desk is asked for an update, and the update introduces the driver', async () => {
    const at = nassau(DAY, 15)
    vi.setSystemTime(at - 5 * HOUR)
    const row = ride('arrival', at)
    await send(svcFor(row), row, 'arrival')
    const d = row.dispatch as Record<string, string>
    expect(d[stampKey('arrival')]).toBeTruthy()
    expect(d[dayOfNoDriverKey('arrival')]).toBe(d[stampKey('arrival')])
    expect(toldBefore(row, 'arrival')).toBe(false)
    expect(autoStepDone(row, 'driver_reconfirmed', Date.now())).toBeNull()
    // Sent once: the next hourly run leaves it alone.
    expect(blockedReason(row, 'arrival')).toBe('already sent')
    // An update since then, or a day-of email that named somebody, has told them.
    expect(toldBefore({ ...row, dispatch: { ...d, driver_update_arrival_sent: 'x' } }, 'arrival')).toBe(true)
    expect(toldBefore({ ...row, dispatch: { [stampKey('arrival')]: 'x' } }, 'arrival')).toBe(true)
    // And an arrival that named nobody says nothing about who drives the ride back.
    expect(toldBefore(row, 'departure')).toBe(false)
    expect(toldBefore({ ...row, dispatch: { [stampKey('arrival')]: 'x' } }, 'departure')).toBe(true)
  })

  test('a driver named as the job runs is the one the guest reads, and nothing says otherwise', async () => {
    const at = nassau(DAY, 15)
    vi.setSystemTime(at - 5 * HOUR)
    const row = ride('arrival', at)
    await send(svcFor(row, { fresh: NAMED }), row, 'arrival')
    expect(await words()).toContain('Marcus Rolle, your driver, will be waiting')
    expect((row.dispatch as Row)[dayOfNoDriverKey('arrival')]).toBeUndefined()
  })
})

describe('nothing is left saying what did not happen', () => {
  const at = nassau(DAY, 15)

  test('a send that fails takes both records back, so the next run tries again', async () => {
    vi.setSystemTime(at - 5 * HOUR)
    sendEmailMock.mockResolvedValueOnce({ ok: false, error: 'resend 500' } as never)
    const row = ride('arrival', at)
    const res = await send(svcFor(row), row, 'arrival')
    expect(res).toMatchObject({ ok: false, error: 'resend 500' })
    expect(row.dispatch).toEqual({})
    expect(blockedReason(row, 'arrival')).toBeNull()
  })

  test('a record that does not save sends nothing and frees the claim', async () => {
    vi.setSystemTime(at - 5 * HOUR)
    const row = ride('arrival', at)
    const res = await send(svcFor(row, { failPatch: dayOfNoDriverKey('arrival') }), row, 'arrival')
    expect(res.ok).toBe(false)
    expect(res.error).toMatch(/could not record that no driver is named \(connection reset\); claim released/)
    expect(sendEmailMock).not.toHaveBeenCalled()
    expect(row.dispatch).toEqual({})
  })

  test('a resend once somebody is named clears the record that nobody was', async () => {
    vi.setSystemTime(at - 3 * HOUR)
    const sent = '2027-01-12T15:00:00.000Z'
    const row = ride('arrival', at, { ...NAMED, dispatch: { [stampKey('arrival')]: sent, [dayOfNoDriverKey('arrival')]: sent } })
    const res = await send(svcFor(row), row, 'arrival', { force: true })
    expect(res.ok).toBe(true)
    expect((row.dispatch as Row)[dayOfNoDriverKey('arrival')]).toBeUndefined()
    expect(toldBefore(row, 'arrival')).toBe(true)
  })

  test('a failed resend puts the first email\'s records back as they were', async () => {
    vi.setSystemTime(at - 3 * HOUR)
    sendEmailMock.mockResolvedValueOnce({ ok: false, error: 'resend 500' } as never)
    const sent = '2027-01-12T15:00:00.000Z'
    const before = { [stampKey('arrival')]: sent, [dayOfNoDriverKey('arrival')]: sent }
    const row = ride('arrival', at, { dispatch: { ...before } })
    await send(svcFor(row), row, 'arrival', { force: true })
    const d = row.dispatch as Record<string, string>
    expect(d[stampKey('arrival')]).toBe(sent)
    expect(d[dayOfNoDriverKey('arrival')]).toBeTruthy()
  })
})
