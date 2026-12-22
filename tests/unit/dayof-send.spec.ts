import { describe, test, expect, vi, beforeEach } from 'vitest'
import { sendDayOf, stampKey, withheldKey, blockedReason, RELEASE_RETRY_MS } from '../../lib/dayof'
import { autoStepDone } from '../../lib/dispatch'
import { sendEmail } from '../../lib/email/send'
import { wallIso } from '../../lib/local-time'

/**
 * Sending the day-of email exactly once, only to a booking that is STILL
 * paid at the moment of the send, and never recording a send that did not
 * happen.
 *
 * The cron run reads its bookings once and then works through the sends one
 * awaited Resend call at a time, so the row a send acts on can be minutes
 * stale. A guest cancelling in that window has already put 'refunded' on the
 * row and 'stand down' in the ops inbox; mailing them the driver's name and
 * number afterwards is the bug (audit 2026-08-22). The rule under test: after
 * winning the claim, re-read the status and send only on a fresh 'paid'.
 *
 * What happens to the claim when the answer is not 'paid' (batch review,
 * Sept 2026):
 *   • unreadable or missing: RELEASE it, so the next hourly run retries. A
 *     kept claim turned one database blip into a paid guest never getting
 *     their driver details, while the console said "✓ Day-of email sent".
 *   • definitely not paid: remove the sent stamp too, and record the
 *     withheld attempt under its own key, which nothing reads as "sent".
 */

vi.mock('../../lib/email/send', () => ({
  sendEmail: vi.fn(async () => ({ ok: true, id: 'em_1' })),
  opsBcc: () => [],
}))
const sendEmailMock = vi.mocked(sendEmail)

const HOUR = 3_600_000

/** A leg h hours from now, as Nassau's wall clock carrying a Z (how bookings
 *  store it, in winter and in summer: lib/local-time). Six hours ahead is
 *  inside the 13-hour due window and never 'passed'. */
const legIso = (hoursAhead: number) => wallIso(Date.now() + hoursAhead * HOUR)

interface Row { [k: string]: unknown }

function booking(over: Row = {}): Row {
  return {
    id: 'b1',
    status: 'paid',
    email: 'guest@example.com',
    first_name: 'Andre',
    driver_name: 'Dwayne Moss',
    driver_phone: '+1 242 555 0142',
    driver_vehicle: 'Honda Odyssey, white',
    driver_plate: 'TN 142',
    dispatch: {},
    booking_items: [{
      item_type: 'transfer',
      hotel: 'Grand Hyatt Baha Mar',
      airport: 'NAS',
      zone: 'NAS:cable-beach',
      trip_type: 'one_way',
      passengers: 2,
      arrival_at: legIso(6),
      arrival_flight: 'AA123',
    }],
    ...over,
  }
}

/**
 * Minimal stand-in for the service client, supporting exactly what sendDayOf
 * uses: the merge_dispatch RPC (mutating `row.dispatch` in place with the
 * SQL function's semantics: the whole merge applies only when
 * p_only_if_absent is unset or absent, and p_remove applies before p_patch)
 * and the pre-send status re-read. The re-read answers from `db.status`, NOT
 * from the row handed to sendDayOf; that split is the stale-snapshot race.
 */
function fakeSvc(
  db: { status: string | null; readError?: string; failRelease?: number; throwRelease?: boolean; rpcCalls?: number; fresh?: Row },
  row: Row,
) {
  const dispatch = (row.dispatch ?? {}) as Record<string, unknown>
  row.dispatch = dispatch
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rpc: async (fn: string, args: any) => {
      if (fn !== 'merge_dispatch') throw new Error(`unexpected rpc ${fn}`)
      db.rpcCalls = (db.rpcCalls ?? 0) + 1
      // Every call after the claim is a release. `failRelease` of them fail
      // the way supabase-js fails: an { error } answer, not a throw.
      const isRelease = !args.p_only_if_absent && db.rpcCalls > 1
      if (isRelease && db.failRelease && db.failRelease > 0) {
        db.failRelease--
        if (db.throwRelease) throw new Error('fetch failed')
        return { data: null, error: { message: 'connection reset' } }
      }
      if (args.p_only_if_absent && dispatch[args.p_only_if_absent] !== undefined) {
        return { data: [], error: null }
      }
      for (const k of (args.p_remove ?? []) as string[]) delete dispatch[k]
      Object.assign(dispatch, args.p_patch ?? {})
      return { data: [{ id: row.id }], error: null }
    },
    from: (table: string) => {
      if (table !== 'bookings') throw new Error(`unexpected table ${table}`)
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () =>
              db.readError
                ? { data: null, error: { message: db.readError } }
                : { data: db.status === null ? null : { ...(db.fresh ?? {}), status: db.status }, error: null },
          }),
        }),
      }
    },
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const send = (svc: unknown, row: Row, opts?: { force?: boolean }) => sendDayOf(svc as any, row as any, 'arrival', opts)
const stamps = (row: Row) => row.dispatch as Row

beforeEach(() => {
  sendEmailMock.mockClear()
  vi.spyOn(console, 'warn').mockImplementation(() => {}).mockClear()
  vi.spyOn(console, 'error').mockImplementation(() => {}).mockClear()
})

describe('a booking that is still paid', () => {
  test('is mailed, and the stamp holds the claim', async () => {
    const row = booking()
    const res = await send(fakeSvc({ status: 'paid' }, row), row)

    expect(res.ok).toBe(true)
    expect(res.sentTo).toBe('guest@example.com')
    expect(sendEmailMock).toHaveBeenCalledTimes(1)
    expect(stamps(row)[stampKey('arrival')]).toBeTruthy()
    expect(stamps(row)[withheldKey('arrival')]).toBeUndefined()
  })

  test('a failed send still releases the claim so the next run retries', async () => {
    sendEmailMock.mockResolvedValueOnce({ ok: false, error: 'resend 500' })
    const row = booking()
    const res = await send(fakeSvc({ status: 'paid' }, row), row)

    expect(res.ok).toBe(false)
    expect(res.error).toBe('resend 500')
    expect(stamps(row)[stampKey('arrival')]).toBeUndefined()
  })

  test('a failed forced resend puts the earlier real send back instead of erasing it', async () => {
    sendEmailMock.mockResolvedValueOnce({ ok: false, error: 'resend 500' })
    const earlier = '2026-08-21T12:00:00.000Z'
    const row = booking({ dispatch: { [stampKey('arrival')]: earlier } })
    const res = await send(fakeSvc({ status: 'paid' }, row), row, { force: true })

    expect(res.ok).toBe(false)
    expect(stamps(row)[stampKey('arrival')]).toBe(earlier)
  })
})

describe('a refund racing the cron run', () => {
  test.each(['refunded', 'canceled', 'failed'])(
    'a booking now %s is withheld the email, and the claim does not stay behind as "sent"',
    async (status) => {
      // The row sendDayOf holds still says 'paid': the run's opening
      // snapshot, gone stale while earlier sends were awaited.
      const row = booking()
      const res = await send(fakeSvc({ status }, row), row)

      expect(res.ok).toBe(false)
      expect(res.skipped).toContain(status)
      expect(sendEmailMock).not.toHaveBeenCalled()
      // Nothing was sent, so nothing may say it was.
      expect(stamps(row)[stampKey('arrival')]).toBeUndefined()
      // The attempt is recorded under its own key instead.
      expect(stamps(row)[withheldKey('arrival')]).toBeTruthy()
    },
  )

  test('withheld never reads as sent: not on the console button, not in the auto-ticked steps', async () => {
    const row = booking()
    await send(fakeSvc({ status: 'refunded' }, row), row)

    // DispatchConsole's DayOfBtn starts in "✓ Day-of email sent" exactly
    // when dispatch.dayof_arrival_sent is set.
    expect(stamps(row).dayof_arrival_sent).toBeUndefined()
    // autoStepDone ticks these off the sent keys alone.
    expect(autoStepDone(row, 'driver_reconfirmed', Date.now())).toBeNull()
    expect(autoStepDone(row, 'arrival_followup', Date.now() + 24 * HOUR)).toBeNull()
  })

  test('the next run reads the refunded status and refuses before claiming anything', async () => {
    const row = booking()
    await send(fakeSvc({ status: 'refunded' }, row), row)

    // Next hourly run: a fresh read of the row. (The real cron query only
    // selects paid rows, so it would not even reach this call.)
    const fresh = { ...row, status: 'refunded' }
    const again = await send(fakeSvc({ status: 'refunded' }, fresh), fresh)
    expect(again.skipped).toBe('booking is not paid')
    expect(sendEmailMock).not.toHaveBeenCalled()
  })

  test('even a later run on the same stale snapshot re-reads and never mails the guest', async () => {
    const row = booking()
    const svc = fakeSvc({ status: 'refunded' }, row)
    await send(svc, row)
    const again = await send(svc, row)

    expect(again.ok).toBe(false)
    expect(again.skipped).toContain('refunded')
    expect(sendEmailMock).not.toHaveBeenCalled()
    expect(stamps(row)[stampKey('arrival')]).toBeUndefined()
  })

  test('a booking that becomes paid again (a failed payment retried) still gets its email', async () => {
    const row = booking()
    const db = { status: 'failed' as string | null }
    const svc = fakeSvc(db, row)
    await send(svc, row)
    expect(sendEmailMock).not.toHaveBeenCalled()

    db.status = 'paid'
    const later = await send(svc, row)
    expect(later.ok).toBe(true)
    expect(sendEmailMock).toHaveBeenCalledTimes(1)
    expect(stamps(row)[stampKey('arrival')]).toBeTruthy()
  })

  test('an operator force resend re-checks too: a stale console row cannot mail a refunded guest', async () => {
    const earlier = '2026-08-21T12:00:00.000Z'
    const row = booking({ dispatch: { [stampKey('arrival')]: earlier } })
    const res = await send(fakeSvc({ status: 'refunded' }, row), row, { force: true })

    expect(res.ok).toBe(false)
    expect(sendEmailMock).not.toHaveBeenCalled()
    // The earlier send really happened, so its stamp is put back as it was;
    // this attempt is recorded as withheld.
    expect(stamps(row)[stampKey('arrival')]).toBe(earlier)
    expect(stamps(row)[withheldKey('arrival')]).toBeTruthy()
  })
})

describe('an unreadable status releases the claim for the next run', () => {
  test('an errored read withholds the send AND frees the stamp, so the next run retries', async () => {
    const row = booking()
    const db: { status: string | null; readError?: string } = { status: 'paid', readError: 'statement timeout' }
    const svc = fakeSvc(db, row)
    const res = await send(svc, row)

    expect(res.ok).toBe(false)
    expect(res.skipped).toContain('errored')
    expect(sendEmailMock).not.toHaveBeenCalled()
    expect(stamps(row)[stampKey('arrival')]).toBeUndefined()
    expect(stamps(row)[withheldKey('arrival')]).toBeUndefined()
    expect(console.error).toHaveBeenCalled()

    // Nothing now blocks the paid guest: the next hourly run sends.
    expect(blockedReason(row, 'arrival')).toBeNull()
    delete db.readError
    const retry = await send(svc, row)
    expect(retry.ok).toBe(true)
    expect(sendEmailMock).toHaveBeenCalledTimes(1)
  })

  test('a vanished row reads as not paid, never as paid, and leaves no stamp', async () => {
    const row = booking()
    const res = await send(fakeSvc({ status: null }, row), row)

    expect(res.ok).toBe(false)
    expect(res.skipped).toContain('missing')
    expect(sendEmailMock).not.toHaveBeenCalled()
    expect(stamps(row)[stampKey('arrival')]).toBeUndefined()
  })

  test('an errored read during a forced resend keeps the earlier real send on record', async () => {
    const earlier = '2026-08-21T12:00:00.000Z'
    const row = booking({ dispatch: { [stampKey('arrival')]: earlier } })
    const res = await send(fakeSvc({ status: 'paid', readError: 'statement timeout' }, row), row, { force: true })

    expect(res.ok).toBe(false)
    expect(sendEmailMock).not.toHaveBeenCalled()
    expect(stamps(row)[stampKey('arrival')]).toBe(earlier)
  })
})

/**
 * The release itself failing (recheck, Sept 2026). supabase-js RETURNS its
 * errors, and the release fires milliseconds after the re-read that failed,
 * so a blip usually takes both. The stamp then stays, the next run says
 * 'already sent', and a paid guest never gets their driver's details while
 * the console shows "✓ Day-of email sent". The release is retried once, and
 * a release that still fails is an error, never a quiet 'claim released'.
 */
describe('a release that fails', () => {
  async function run(svc: unknown, row: Row, opts?: { force?: boolean }) {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    try {
      const pending = send(svc, row, opts)
      await vi.advanceTimersByTimeAsync(RELEASE_RETRY_MS + 10)
      return await pending
    } finally {
      vi.useRealTimers()
    }
  }
  const critical = () =>
    vi.mocked(console.error).mock.calls.some((c) => String(c[0]).includes('CRITICAL: day-of stamp NOT released for b1/arrival'))

  test('an errored re-read whose release also fails is an error, not "claim released"', async () => {
    const row = booking()
    const db = { status: 'paid', readError: 'connection reset', failRelease: 2 }
    const res = await run(fakeSvc(db, row), row)

    expect(res.ok).toBe(false)
    expect(res.skipped).toBeUndefined()
    expect(res.error).toMatch(/status re-check errored \(connection reset\); claim NOT released, resend from the dispatch console/)
    expect(res.error).not.toMatch(/claim released/)
    // Truthfully reported: the stamp is still there and blocks the next run.
    expect(stamps(row)[stampKey('arrival')]).toBeTruthy()
    expect(blockedReason(row, 'arrival')).toBe('already sent')
    expect(critical()).toBe(true)
    expect(sendEmailMock).not.toHaveBeenCalled()
  })

  test('one failed release is retried after the pause, and then the next run can send', async () => {
    const row = booking()
    const db: { status: string; readError?: string; failRelease: number; rpcCalls?: number } = { status: 'paid', readError: 'connection reset', failRelease: 1 }
    const svc = fakeSvc(db, row)
    const res = await run(svc, row)

    expect(res.skipped).toMatch(/claim released, the next run retries/)
    expect(res.error).toBeUndefined()
    expect(db.rpcCalls).toBe(3) // claim, failed release, released
    expect(stamps(row)[stampKey('arrival')]).toBeUndefined()
    expect(critical()).toBe(false)

    delete db.readError
    const retry = await send(svc, row)
    expect(retry.ok).toBe(true)
  })

  test('a release that throws is retried and reported the same way', async () => {
    const row = booking()
    const res = await run(fakeSvc({ status: 'paid', readError: 'connection reset', failRelease: 2, throwRelease: true }, row), row)
    expect(res.error).toMatch(/claim NOT released/)
    expect(critical()).toBe(true)
  })

  test('a failed send whose release also fails says so', async () => {
    sendEmailMock.mockResolvedValueOnce({ ok: false, error: 'resend 500' })
    const row = booking()
    const res = await run(fakeSvc({ status: 'paid', failRelease: 2 }, row), row)

    expect(res.ok).toBe(false)
    expect(res.error).toBe('resend 500; claim NOT released, resend from the dispatch console')
    expect(stamps(row)[stampKey('arrival')]).toBeTruthy()
    expect(critical()).toBe(true)
  })

  test('a withheld send whose release fails is an error too, since the stamp reads as sent', async () => {
    const row = booking()
    const res = await run(fakeSvc({ status: 'refunded', failRelease: 2 }, row), row)

    expect(res.ok).toBe(false)
    expect(res.skipped).toBeUndefined()
    expect(res.error).toMatch(/'refunded' at send time.*claim was NOT released/)
    expect(sendEmailMock).not.toHaveBeenCalled()
    expect(critical()).toBe(true)
  })

  test('a forced resend whose release fails is reported, not passed off as "released"', async () => {
    sendEmailMock.mockResolvedValueOnce({ ok: false, error: 'resend 500' })
    const earlier = '2026-08-21T12:00:00.000Z'
    const row = booking({ dispatch: { [stampKey('arrival')]: earlier } })
    const res = await run(fakeSvc({ status: 'paid', failRelease: 2 }, row), row, { force: true })
    expect(res.error).toMatch(/NOT released/)
  })
})

/**
 * The email is written from the booking as it is at send time.
 * A fleet manager can change the driver or the time from the driver portal
 * while an hourly run is working through its list; the run's snapshot would
 * otherwise reach the guest as the details that change replaced.
 */
describe('a change saved while the run was working', () => {
  /** The email as the guest reads it (the plain-text alternative). */
  const text = async () => {
    const { render } = await import('@react-email/render')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return render((sendEmailMock.mock.calls[0][0] as any).react, { plainText: true })
  }

  test('a new driver: the email names the driver on the booking now, not the snapshot', async () => {
    const row = booking()
    const fresh = { driver_name: 'Marcus Rolle', driver_phone: '+1 242 555 0100', driver_vehicle: 'Toyota HiAce, silver', driver_plate: 'TN 123' }
    const res = await send(fakeSvc({ status: 'paid', fresh }, row), row)
    expect(res.ok).toBe(true)
    const t = await text()
    for (const fact of ['Marcus Rolle', '+1 242 555 0100', 'Toyota HiAce, silver', 'TN 123']) expect(t).toContain(fact)
    for (const old of ['Dwayne Moss', '+1 242 555 0142', 'Honda Odyssey', 'TN 142']) expect(t).not.toContain(old)
  })

  test('a new time the same day: the email gives the new time', async () => {
    const row = booking()
    const moved = legIso(8)
    const items = [{ ...(row.booking_items as Row[])[0], arrival_at: moved }]
    const res = await send(fakeSvc({ status: 'paid', fresh: { booking_items: items } }, row), row)
    expect(res.ok).toBe(true)
    const t = await text()
    const { wallTime } = await import('../../lib/dispatch')
    expect(wallTime(moved)).not.toBe(wallTime(legIso(6)))
    expect(t).toContain(wallTime(moved))
    expect(t).not.toContain(wallTime(legIso(6)))
  })

  test('a ride moved to next week: nothing is sent, and the claim is released for the run that should send it', async () => {
    const row = booking()
    const items = [{ ...(row.booking_items as Row[])[0], arrival_at: legIso(24 * 7) }]
    const res = await send(fakeSvc({ status: 'paid', fresh: { booking_items: items } }, row), row)
    expect(res.ok).toBe(false)
    expect(res.skipped).toMatch(/not until .*read again at send time.*claim released/)
    expect(sendEmailMock).not.toHaveBeenCalled()
    expect(stamps(row)[stampKey('arrival')]).toBeUndefined()
  })

  test('the driver taken off a ride more than six hours away: nothing is sent, the claim is released', async () => {
    // Closer than that it goes without one (tests/unit/dayof-no-driver.spec.ts). Fourteen hours, not ten: from 8 PM a ride
    // up to 13 hours away the next morning goes without one too (lib/dayof-rules sendsWithoutDriver), so ten failed every
    // evening. Fourteen is always today or tomorrow, and never inside either rule.
    const row = booking({ booking_items: [{ ...(booking().booking_items as Row[])[0], arrival_at: legIso(14) }] })
    const res = await send(fakeSvc({ status: 'paid', fresh: { driver_name: null, driver_phone: null } }, row), row)
    expect(res.ok).toBe(false)
    expect(res.skipped).toMatch(/driver not assigned yet/)
    expect(sendEmailMock).not.toHaveBeenCalled()
    expect(stamps(row)[stampKey('arrival')]).toBeUndefined()
  })

  test('a ride whose time has just passed: nothing is sent, the claim is released', async () => {
    const row = booking()
    const items = [{ ...(row.booking_items as Row[])[0], arrival_at: legIso(-1) }]
    const res = await send(fakeSvc({ status: 'paid', fresh: { booking_items: items } }, row), row)
    expect(res.ok).toBe(false)
    expect(res.skipped).toMatch(/pickup time has passed/)
    expect(stamps(row)[stampKey('arrival')]).toBeUndefined()
  })

  test('a forced resend that finds the ride moved away keeps the earlier real send on record', async () => {
    const earlier = '2026-08-21T12:00:00.000Z'
    const row = booking({ dispatch: { [stampKey('arrival')]: earlier } })
    const items = [{ ...(row.booking_items as Row[])[0], arrival_at: legIso(24 * 7) }]
    const res = await send(fakeSvc({ status: 'paid', fresh: { booking_items: items } }, row), row, { force: true })
    expect(res.ok).toBe(false)
    expect(sendEmailMock).not.toHaveBeenCalled()
    expect(stamps(row)[stampKey('arrival')]).toBe(earlier)
  })

  test('a read that brings no ride items keeps the snapshot ride (never an empty email)', async () => {
    const row = booking()
    const res = await send(fakeSvc({ status: 'paid', fresh: { booking_items: [] } }, row), row)
    expect(res.ok).toBe(true)
    expect(await text()).toContain('Grand Hyatt Baha Mar')
  })

  test('a new email address on the booking: the email goes there', async () => {
    const row = booking()
    const res = await send(fakeSvc({ status: 'paid', fresh: { email: 'new@example.com' } }, row), row)
    expect(res.ok).toBe(true)
    expect(res.sentTo).toBe('new@example.com')
    expect((sendEmailMock.mock.calls[0][0] as { to: string }).to).toBe('new@example.com')
  })
})

/**
 * What the guest reads on the day: who waits, where, and with what; the time in Nassau; and for a ride to the airport the
 * hours it asks for. A ride whose town end is the cruise port never speaks of a hotel.
 */
describe('the words of the day-of email, each way, for a hotel and for the port', () => {
  const PORT = 'Nassau Cruise Port (Prince George Wharf)'
  const mail = () => sendEmailMock.mock.calls[0][0] as unknown as { subject: string; react: never }
  const words = async () => {
    const { render } = await import('@react-email/render')
    return (await render(mail().react, { plainText: true })).replace(/\s+/g, ' ')
  }
  const item = (over: Row) => ({ ...(booking().booking_items as Row[])[0], ...over })
  const sendLeg = async (row: Row, leg: 'arrival' | 'departure') => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const res = await sendDayOf(fakeSvc({ status: 'paid' }, row) as any, row as any, leg)
    expect(res.ok).toBe(true)
    return words()
  }
  const home = (over: Row = {}) => booking({ booking_items: [item({ arrival_at: null, arrival_flight: null, departure_at: legIso(6), departure_flight: 'AA124', ...over })] })

  test('an arrival: through immigration, bags and customs, then the arrivals doors and the name', async () => {
    const t = await sendLeg(booking(), 'arrival')
    expect(mail().subject).toMatch(/^(Today|Tomorrow): your MAPL Tours Bahamas driver at Nassau airport \(MAPL-/)
    expect(t).toContain('Dwayne Moss, your driver, will be waiting at arrivals with your name. Take your time through immigration, bags and customs: we watch your flight')
    expect(t).toContain('Clear immigration, collect your bags and go through customs. No rush, we are tracking the flight.')
    expect(t).toContain('Walk out through the arrivals doors.')
    expect(t).toContain('Your driver is waiting there with your name.')
    expect(t).toContain('Lynden Pindling International Airport (NAS), Nassau')
    expect(t).toContain('Nassau time')
    expect(t).not.toContain('clear US customs')
  })

  test('a ride to the airport: the lobby, then the hours the airport asks for', async () => {
    const t = await sendLeg(home(), 'departure')
    expect(mail().subject).toMatch(/^(Today|Tomorrow): your ride to the airport \(MAPL-/)
    expect(t).toContain('will be waiting outside your hotel')
    expect(t).toMatch(/Hotel pickup/i)
    expect(t).toContain('Be in the lobby a few minutes before the pickup time above.')
    expect(t).toContain('Flights to the United States clear US customs in Nassau, before you board, so the airport asks for 3 hours.')
  })

  test('from the port, and to it: the port, never a hotel or a lobby', async () => {
    const away = await sendLeg(home({ hotel: PORT, zone: 'NAS:cruise-port' }), 'departure')
    expect(away).toContain('will be waiting outside the cruise port')
    expect(away).toMatch(/Port pickup/i)
    expect(away).toContain('Be ready a few minutes before the pickup time above.')
    expect(away).toContain('3 hours')
    sendEmailMock.mockClear()
    const there = await sendLeg(booking({ booking_items: [item({ hotel: PORT, zone: 'NAS:cruise-port' })] }), 'arrival')
    expect(there).toContain(PORT)
    for (const t of [away, there]) expect(t).not.toMatch(/\bhotel\b|\blobby\b/i)
  })

  test('nothing nobody has confirmed, and nothing of a sister site', async () => {
    for (const [row, leg] of [[booking(), 'arrival'], [home(), 'departure']] as const) {
      sendEmailMock.mockClear()
      const t = await sendLeg(row, leg)
      expect(t).not.toMatch(/holding|on a sign|a sign with|air.?condition|\bwi-?fi\b|\bguide\b|[–—]/i)
      expect(t).not.toMatch(/Dominican|Jamaica|Puerto Plata|mapltoursdr/i)
      expect(t.replace(/MAPL Tours Bahamas/g, '')).not.toMatch(/MAPL Tours/)
    }
  })
})
