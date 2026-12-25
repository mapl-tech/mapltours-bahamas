import { airportLine, airportOf } from './airports'
import { endWord } from './airport-transfers'
import { BRAND, CONTACT_EMAIL } from './region'
import { sendEmail, opsBcc } from '@/lib/email/send'
import { REPEAT_IS_SAFE_MS, STILL_SENDING_MS } from '@/lib/email/claim'
import { CONFIRMATION_SEND } from '@/lib/email/confirmation-send'
import { sendToParty } from '@/lib/travel-party-server'
import { bookerName } from '@/lib/travel-party'
import TransferDayOf from '@/emails/TransferDayOf'
import { firstLeg, bookingRef, wallDate, wallTime, legInstantMs, dayOfNoDriverKey, type Bk } from '@/lib/dispatch'
import { isDue, localHour, localDateKey, sendsWithoutDriver, stampKey, withheldKey } from '@/lib/dayof-rules'
import { shiftDay } from '@/lib/local-time'
export { legInstantMs }

/**
 * Day-of-travel emails for transfers: when they are due, and sending one.
 *
 * Shared by the manual dispatch-console button and the hourly cron so both
 * paths send byte-identical mail and share one idempotency stamp. A guest can
 * therefore never get two copies, whichever path fires first.
 *
 * SAFETY: strictly additive. This reads bookings and writes only its own
 * `dispatch.dayof_*_sent` / `dispatch.dayof_*_withheld` /
 * `dispatch.dayof_*_no_driver` bookkeeping keys, always through merge_dispatch. It never touches money columns, booking
 * status, or the Stripe/webhook path.
 */

/** The airport a ride meets, as the day-of email's pickup or drop-off line prints it (lib/airports airportLine). */
export { airportLine } from './airports'
export const SUPPORT_EMAIL = CONTACT_EMAIL

export type Leg = 'arrival' | 'departure'

// The timing rules are pure, in lib/dayof-rules, so the driver portal's change
// rules (lib/dispatch-change) read the same ones this job sends by.
export { isDue, localHour, localDateKey, stampKey, withheldKey }

/**
 * Pause before the one retry of a claim release. The re-read that fails in a
 * database blip is milliseconds before the release, so an immediate second
 * call usually fails in the same blip.
 */
export const RELEASE_RETRY_MS = 500

/*
 * withheldKey (lib/dayof-rules) is where a withheld send is recorded: a claim
 * that was won, then not sent because the booking had stopped being paid.
 * Deliberately NOT the sent key.
 * Everything that reports "sent" reads only `dayof_*_sent`: the dispatch
 * console's "✓ Day-of email sent" button and lib/dispatch autoStepDone's
 * driver_reconfirmed / departure_reminded ticks ("day-of email BCCed to the
 * driver"). Neither may claim a send that never happened. Informational only:
 * nothing gates on this key, since the status checks already block every
 * later send to a booking that is not paid.
 */

/** Somebody is named to drive, with a number the guest can use. */
const hasDriver = (b: Bk) => !!(b.driver_name && b.driver_phone)

/**
 * Why this booking+leg cannot be mailed, or null if it can.
 *
 * The email waits for the driver's name and number, because telling a guest
 * who is meeting them is what it is for. It does not wait for ever: a ride can
 * carry nobody (paid before the default driver, lib/dispatch DEFAULT_DRIVER, or
 * cleared by dispatch), and a ride whose driver is never recorded would get no
 * email on the day at all. Close to the
 * ride (lib/dayof-rules sendsWithoutDriver) it goes as it is, with the time,
 * the place and how to reach a person, and says we are confirming who drives.
 */
export function blockedReason(b: Bk, leg: Leg, opts: { ignoreStamp?: boolean } = {}): string | null {
  if (b.status !== 'paid') return 'booking is not paid'
  if (!b.email) return 'booking has no email'
  const l = firstLeg(b)
  if (!l) return 'booking has no transfer leg'
  const at = leg === 'arrival' ? l.arrivalAt : l.departureAt
  if (!at) return `no ${leg} time on this booking`
  // ignoreStamp: the re-check sendDayOf makes once it holds the claim (the
  // stamp it just wrote would otherwise answer 'already sent').
  if (!opts.ignoreStamp && (b.dispatch ?? {})[stampKey(leg)]) return 'already sent'
  // Temporal gate, shared by the cron and the manual button. Without it an
  // operator on a booking weeks out could fire a day-of email that claims the
  // stamp, which would permanently suppress the correctly-timed automated
  // send. The label is also only 'Today' | 'Tomorrow', so a send outside that
  // window would put a false day in the subject line.
  const nowMs = Date.now()
  const atMs = legInstantMs(at)
  if (atMs <= nowMs) return 'pickup time has passed'
  const today = localDateKey(nowMs)
  const legDay = localDateKey(atMs)
  const tomorrow = shiftDay(today, 1)
  if (legDay !== today && legDay !== tomorrow) {
    return `not until ${legDay}; the hourly job sends it on the day`
  }
  if (!hasDriver(b) && !sendsWithoutDriver(at, nowMs)) return 'driver not assigned yet; it goes without one six hours before the ride'
  return null
}

/** What one ride's day-of email is called, by Resend and by the proof that it went (lib/email/send `dedupe`). */
export const dayOfEmailName = (bookingId: string, leg: Leg) => `dayof/${bookingId}/${leg}`

/**
 * The day-of emails marked as sent with nothing to show that they went, by name.
 *
 * The mark goes on before the send, so a run cut off between the two, or one whose mark was made and whose answer was
 * lost, left the guest never told who drives them while the desk said "✓ Day-of email sent" (Dec 21 2026). The rule and
 * the times are lib/email/claim's, for a mark kept in the dispatch notes. A list that cannot be read finds none: the next
 * run is an hour away.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function unprovenDayOf(svc: any, rows: Bk[], nowMs: number): Promise<Set<string>> {
  const doubtful = rows.flatMap((b) => (['arrival', 'departure'] as Leg[]).flatMap((leg) => {
    const stamp = (b.dispatch ?? {})[stampKey(leg)]
    const age = typeof stamp === 'string' ? nowMs - Date.parse(stamp) : NaN
    // The office's own resend goes by a name with its time on it (sendDayOf).
    return age > STILL_SENDING_MS && age < REPEAT_IS_SAFE_MS ? [{ name: dayOfEmailName(b.id, leg), either: [dayOfEmailName(b.id, leg), `${dayOfEmailName(b.id, leg)}/${stamp}`] }] : []
  }))
  const proven = new Set<string>()
  for (let i = 0; i < doubtful.length; i += 40) {
    const { data, error } = await svc.from('sent_emails').select('name').in('name', doubtful.slice(i, i + 40).flatMap((d) => d.either))
    if (error) {
      console.error('[dayof] the record of sent emails could not be read, so nothing is sent again', error.message)
      return new Set()
    }
    for (const row of (data ?? []) as { name: string }[]) proven.add(row.name)
  }
  return new Set(doubtful.filter((d) => !d.either.some((n) => proven.has(n))).map((d) => d.name))
}

export interface DayOfResult {
  ok: boolean
  bookingId: string
  leg: Leg
  sentTo?: string
  skipped?: string
  error?: string
}

/**
 * Send one leg's day-of email, exactly once.
 *
 * The stamp is claimed BEFORE the send, conditional on it still being unset,
 * so two overlapping runs cannot both mail the guest: the loser's update
 * matches zero rows and it backs out. If the send then fails, the claim is
 * released so the next run can retry. Between winning the claim and sending,
 * the booking's status is re-read and the send goes ahead only on a fresh
 * 'paid'; see the comment at that check for what each other answer does.
 * No exit that did not send leaves this attempt's claim behind as "sent"
 * without saying so: a release that fails twice returns `error` (the cron's
 * failed list, a 502 from the console route) and logs CRITICAL.
 *
 * `force` bypasses ONLY the already-sent stamp, for the operator resending to
 * a guest who lost the mail. It never bypasses the wait for a driver. That one
 * is a second delivery on purpose, so it goes by a name of its own: Resend
 * drops a repeat of the same email for a day.
 *
 * `unproven` bypasses the same stamp for the hourly job, when nothing shows
 * that the email it speaks of ever went (unprovenDayOf). It goes by the first
 * one's name, so if that one did go after all, this is dropped.
 *
 * An email that went before anybody was named records that beside its stamp
 * (dayOfNoDriverKey), so nothing later takes the guest as told who is coming:
 * the console asks for a driver update, and that update introduces the driver
 * rather than saying it replaces one (lib/driver-update toldBefore).
 */
export async function sendDayOf(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  svc: any,
  b: Bk,
  leg: Leg,
  opts: { force?: boolean; unproven?: boolean } = {},
): Promise<DayOfResult> {
  const base = { bookingId: b.id as string, leg }
  const reason = blockedReason(b, leg)
  const over = !!opts.force || !!opts.unproven
  if (reason && !(over && reason === 'already sent')) {
    return { ...base, ok: false, skipped: reason }
  }

  const l = firstLeg(b)
  if (!l) return { ...base, ok: false, skipped: 'booking has no transfer leg' }
  if (!b.email) return { ...base, ok: false, skipped: 'booking has no email' }
  const at = leg === 'arrival' ? l.arrivalAt : l.departureAt
  if (!at) return { ...base, ok: false, skipped: `no ${leg} time on this booking` }

  const isArrival = leg === 'arrival'
  const ref = bookingRef(b.id)
  const key = stampKey(leg)
  const claimedAt = new Date().toISOString()
  const noDriverKey = dayOfNoDriverKey(leg)
  // Read before claiming: a forced claim overwrites it.
  const prior = (b.dispatch ?? {})[key]
  const priorNoDriver = (b.dispatch ?? {})[noDriverKey]
  /** This attempt has recorded that nobody is named, so undoing it takes that back too. */
  let markedNoDriver = false

  // Claim first, and only if nobody else holds it. merge_dispatch is an
  // atomic jsonb merge in one statement, so this can never erase keys a
  // concurrent writer (console step ticks, payment records) is setting.
  const claim = () => svc.rpc('merge_dispatch', {
    p_booking_id: b.id,
    p_patch: { [key]: claimedAt },
    p_only_if_absent: over ? null : key,
  })
  let got = await claim()
  // No answer, and the mark may be made all the same. Asked once more it is
  // made now or found there, and one carrying this attempt's own time is this
  // attempt's. Read as somebody else's, nobody sent the email and everything
  // said it had gone.
  const lost = !!got.error
  if (lost) got = await claim()
  if (got.error) {
    return { ...base, ok: false, error: `could not be marked (${got.error.message ?? got.error}); the next run tries again` }
  }
  if (!over && !got.data?.length) {
    const held = lost ? await svc.from('bookings').select('dispatch').eq('id', b.id).maybeSingle() : null
    if (held?.data?.dispatch?.[key] !== claimedAt) return { ...base, ok: false, skipped: 'already sent' }
  }

  // Undo this attempt's claim on every exit that did not send, so the stamp
  // only ever records a real send. A forced resend overwrote the stamp of an
  // earlier REAL send; undoing it puts that stamp back rather than erasing
  // the record that the guest was mailed. Otherwise the key is removed, which
  // frees it for the next hourly run. `patch` lands in the same atomic
  // merge_dispatch statement (p_remove applies before p_patch).
  //
  // supabase-js RETURNS errors rather than throwing them, and the release
  // runs milliseconds after whatever just failed, so it is checked, retried
  // once after a pause, and a release that still fails is reported as an
  // error. A stamp left behind reads as "✓ Day-of email sent" on the
  // console and 'already sent' to every later run, so the one exit that
  // must never pass quietly is this one. Resolves true once released.
  const undoClaim = async (patch: Record<string, string>, ifStuck: string): Promise<boolean> => {
    const unmark = markedNoDriver && !priorNoDriver ? [noDriverKey] : []
    const args = opts.force && typeof prior === 'string' && prior
      ? { p_booking_id: b.id, ...(unmark.length ? { p_remove: unmark } : {}), p_patch: { ...patch, [key]: prior } }
      : { p_booking_id: b.id, p_remove: [key, ...unmark], p_patch: patch }
    let last = ''
    for (let attempt = 0; attempt < 2; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, RELEASE_RETRY_MS))
      try {
        const res = await svc.rpc('merge_dispatch', args)
        if (!res?.error) return true
        last = res.error.message ?? String(res.error)
      } catch (err) {
        last = err instanceof Error ? err.message : String(err)
      }
    }
    console.error(`[dayof] CRITICAL: day-of stamp NOT released for ${b.id}/${leg}. It reads as sent, but nothing was sent. ${ifStuck}`, {
      bookingId: b.id, leg, error: last,
    })
    return false
  }
  const RESEND = 'Resend from the dispatch console.'
  const NOT_RELEASED = 'claim NOT released, resend from the dispatch console'

  // The row in hand is the caller's opening snapshot, and the cron loop's
  // awaited sends leave it seconds-to-minutes stale, long enough for a
  // self-serve cancellation or an admin refund to commit AFTER blockedReason
  // approved it, which would put driver details in a refunded guest's inbox
  // minutes after ops was told to stand down. So re-read the status now that
  // the claim is won, and send only on a fresh 'paid'. This is the same
  // read-to-write race lib/email/claim.ts closes with requireStatus;
  // merge_dispatch itself has no status predicate. (Audit 2026-08-22.)
  //
  // The same read also brings the driver and the ride as they are NOW, and the
  // email is written from those (Nov 24 2026). A fleet manager can change who
  // drives or when from the driver portal (lib/dispatch-change); a change that
  // lands while this run is working through its list would otherwise reach the
  // guest as the details it replaced. Anything this read leaves out keeps the
  // snapshot's value.
  const { data: fresh, error: freshErr } = await svc
    .from('bookings')
    .select('status, email, first_name, driver_name, driver_phone, driver_vehicle, driver_plate, booking_items(*)')
    .eq('id', b.id)
    .maybeSingle()

  // Unreadable or missing: we cannot prove either way, so nobody sends now,
  // and the claim is RELEASED so the next hourly run tries again. Keeping it
  // turned one transient database error into a paid guest never getting
  // their driver's name and number, while the console showed "✓ Day-of
  // email sent" and auto-ticked the driver reminder. Releasing is safe for a
  // booking that has meanwhile stopped being paid: the cron only selects
  // paid rows, blockedReason refuses anything not paid, and the next attempt
  // re-reads the status here again before it sends.
  if (freshErr || !fresh) {
    const released = await undoClaim({}, RESEND)
    const why = freshErr ? `status re-check errored (${freshErr.message})` : 'booking is missing at send time'
    if (!released) return { ...base, ok: false, error: `${why}; ${NOT_RELEASED}` }
    const reason = freshErr ? `${why}; claim released, the next run retries` : `${why}; claim released`
    // The errored read is the loud one: mail a paid guest is owed is late.
    const log = freshErr ? console.error : console.warn
    log('[dayof] claim won but send withheld', { bookingId: b.id, leg, reason })
    return { ...base, ok: false, skipped: reason }
  }

  // Definitely not paid (refunded, canceled, failed): withhold, and record
  // that under its own key instead of leaving the claim looking like a send.
  // What stops a later run mailing this booking is its status, checked three
  // times over (the cron's paid-only query, blockedReason, this re-read), not
  // the stamp. So a booking that genuinely becomes paid again, such as a
  // failed payment later retried, still gets its email.
  if (fresh.status !== 'paid') {
    const reason = `booking is '${fresh.status}' at send time, not paid; email withheld`
    const released = await undoClaim({ [withheldKey(leg)]: claimedAt }, 'The booking is not paid, so do not resend.')
    if (!released) return { ...base, ok: false, error: `${reason}, but the claim was NOT released and reads as sent` }
    console.warn('[dayof] claim won but send withheld', { bookingId: b.id, leg, reason })
    return { ...base, ok: false, skipped: reason }
  }

  // The booking as it is now: the fresh read over the snapshot. Checked again
  // as the job would check it (the stamp aside: this attempt holds it), so a
  // ride moved to another day, or left with no driver, is released for the
  // run that should send it rather than mailed with the wrong words.
  const cur: Bk = { ...b }
  for (const [k, v] of Object.entries(fresh as Record<string, unknown>)) {
    if (v === undefined) continue
    if (k === 'booking_items' && !(Array.isArray(v) && v.length)) continue
    cur[k] = v
  }
  const nowBlocked = blockedReason(cur, leg, { ignoreStamp: true })
  if (nowBlocked) {
    const released = await undoClaim({}, RESEND)
    const reason = `${nowBlocked} (read again at send time)`
    if (!released) return { ...base, ok: false, error: `${reason}; ${NOT_RELEASED}` }
    console.warn('[dayof] claim won but the booking changed; released', { bookingId: b.id, leg, reason })
    return { ...base, ok: false, skipped: `${reason}; claim released` }
  }
  const cl = firstLeg(cur)!
  const cat = (isArrival ? cl.arrivalAt : cl.departureAt)!
  // A dawn pickup is mailed the evening before, so say which day it is rather
  // than asserting "today" and being wrong for exactly the guests who are up
  // earliest. Compared in local dates, the only calendar that matters here.
  const curDay: 'Today' | 'Tomorrow' =
    localDateKey(legInstantMs(cat)) === localDateKey(Date.now()) ? 'Today' : 'Tomorrow'

  // Nobody named to drive: recorded before the email goes, so no send of it is ever read as one that named somebody.
  // A record that does not save releases the claim, and the next hourly run tries again.
  const named = hasDriver(cur)
  if (!named) {
    const { error: markErr } = await svc.rpc('merge_dispatch', { p_booking_id: b.id, p_patch: { [noDriverKey]: claimedAt } })
    if (markErr) {
      const why = `could not record that no driver is named (${markErr.message ?? markErr})`
      const released = await undoClaim({}, RESEND)
      return { ...base, ok: false, error: released ? `${why}; claim released` : `${why}; ${NOT_RELEASED}` }
    }
    markedNoDriver = true
  }

  const subject = isArrival
    ? `${curDay}: your ${BRAND} ${named ? 'driver' : 'pickup'} at ${airportOf(cl.airport)?.short ?? 'the airport'} (${ref})`
    : `${curDay}: your ride to the airport (${ref})`
  const dayOfProps = {
    bookingRef: ref,
    firstName: cur.first_name,
    leg,
    // "Hotel pickup", or "Port pickup" for a guest coming off a ship.
    townEnd: endWord(cl.zone),
    whenLabel: `${wallDate(cat)}, ${wallTime(cat)}`,
    dayLabel: curDay,
    pickupLabel: isArrival ? airportLine(cl.airport) : cl.hotel,
    dropoffLabel: isArrival ? cl.hotel : airportLine(cl.airport),
    flight: (isArrival ? cl.arrivalFlight : cl.departureFlight) ?? null,
    passengers: cl.passengers,
    driverName: cur.driver_name ?? null,
    driverPhone: cur.driver_phone ?? null,
    driverVehicle: cur.driver_vehicle ?? null,
    driverPlate: cur.driver_plate ?? null,
    supportEmail: SUPPORT_EMAIL,
  }
  const res = await sendEmail({
    to: cur.email,
    // Operations and the driver hold exactly what the guest holds.
    bcc: opsBcc(cur.email),
    subject,
    react: TransferDayOf(dayOfProps),
    tags: [{ name: 'type', value: 'transfer_dayof' }],
    // Bounded, and known by name: one that was only slow is not sent twice.
    ...CONFIRMATION_SEND,
    dedupe: opts.force ? `${dayOfEmailName(b.id, leg)}/${claimedAt}` : dayOfEmailName(b.id, leg),
  })

  if (!res?.ok) {
    // Release the claim so the next run retries rather than silently
    // dropping. Only OUR key is touched, atomically.
    const sendError = res?.error ?? 'send failed'
    const released = await undoClaim({}, RESEND)
    return { ...base, ok: false, error: released ? sendError : `${sendError}; ${NOT_RELEASED}` }
  }

  // A resend that names the driver: the guest has now been told, so the earlier record that nobody was named goes.
  if (named && priorNoDriver) {
    const { error: clearErr } = await svc.rpc('merge_dispatch', { p_booking_id: b.id, p_remove: [noDriverKey], p_patch: {} })
    if (clearErr) console.error('[dayof] sent with a driver, but the no-driver record was not cleared', { bookingId: b.id, leg, error: clearErr.message })
  }

  // The travel party (lib/travel-party-server): each person their own copy,
  // only now that the guest's went, keyed to this claim so a resend sends
  // again and a retry does not. Best effort: never changes this result.
  await sendToParty(svc, b.id, 'dayof', (m) => ({
    subject,
    react: TransferDayOf({ ...dayOfProps, firstName: null, party: { addedBy: bookerName(cur.first_name), stopUrl: m.stopUrl } }),
    key: `travel-party/dayof/${b.id}/${leg}/${claimedAt}/${m.id}`,
  }))

  return { ...base, ok: true, sentTo: cur.email }
}
