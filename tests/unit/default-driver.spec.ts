import { describe, test, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'

/**
 * The driver a new paid ride is given (lib/default-driver), in both states.
 *
 *  - Somebody named, as on this site since Dec 24 2026: Jermaine, our partner
 *    and fleet manager (lib/dispatch DEFAULT_DRIVER). The saved, working
 *    driver of that name with the details saved now, or the constant whenever
 *    that cannot be read cleanly. The paid path never waits long or fails
 *    because of it. Held with the real constant, and with a made-up driver.
 *  - Nobody named, as before then, and should the default ever be taken out:
 *    nothing is read and nothing is stamped, and no path after a payment
 *    throws or skips a notification because of it. Held with null in place of
 *    the constant.
 */
const dd = vi.hoisted(() => ({
  named: { driver_name: 'Marcus Rolle', driver_phone: '+1 242 555 0123', driver_vehicle: 'Toyota HiAce, silver', driver_plate: 'TN 123' },
  mode: 'named' as 'named' | 'none' | 'real',
}))
vi.mock('@/lib/dispatch', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/dispatch')>()
  return {
    ...real,
    get DEFAULT_DRIVER() {
      return dd.mode === 'named' ? dd.named : dd.mode === 'none' ? null : real.DEFAULT_DRIVER
    },
  }
})

import { defaultDriverColumns, DEFAULT_DRIVER_WAIT_MS } from '@/lib/default-driver'
import { autoStepDone, dayOfNoDriverKey, msgCustomerConfirmation, msgDriverRequest, moneyBlock, nextStep } from '@/lib/dispatch'
import { assignedDriver } from '@/lib/driver'
import { driverLine, shownDriverOf } from '@/lib/dispatch-change-words'

const row = (over: Record<string, unknown> = {}) => ({ name: dd.named.driver_name, whatsapp: '+1 242 555 0177', vehicle: 'Honda Odyssey', colour: 'white', plate: 'TN 177', active: true, ...over })
function svc(answer: unknown, opts: { throwOnFrom?: boolean; delayMs?: number } = {}) {
  const seen: Array<[string, unknown]> = []
  return {
    seen,
    from: (table: string) => {
      seen.push(['from', table])
      if (opts.throwOnFrom) throw new Error('no table')
      const q: Record<string, unknown> = {}
      q.select = (cols: string) => { seen.push(['select', cols]); return q }
      q.eq = (k: string, v: unknown) => { seen.push([`eq:${k}`, v]); return q }
      q.then = (ok: (v: unknown) => unknown) => new Promise((r) => setTimeout(() => r(answer), opts.delayMs ?? 0)).then(ok)
      return q
    },
  }
}

beforeEach(() => { dd.mode = 'named' })

describe('this site: Jermaine, our partner and fleet manager, is every ride\'s default driver', () => {
  beforeEach(() => { dd.mode = 'real' })

  test('his first name and the number his own page publishes, and no vehicle or plate until they are known', async () => {
    const real = await vi.importActual<typeof import('@/lib/dispatch')>('@/lib/dispatch')
    const page = JSON.parse(readFileSync('docs/partners/jermaine-site.json', 'utf8'))
    expect(real.DEFAULT_DRIVER).toEqual({ driver_name: 'Jermaine', driver_phone: page.business.phone, driver_vehicle: '', driver_plate: '' })
  })

  test('his details as saved in the roster under that name win; until then the constant is stamped', async () => {
    const saved = svc({ data: [row({ name: 'Jermaine' })], error: null })
    expect(await defaultDriverColumns(saved)).toEqual({ driver_name: 'Jermaine', driver_phone: '+1 242 555 0177', driver_vehicle: 'Honda Odyssey, white', driver_plate: 'TN 177' })
    expect(saved.seen).toContainEqual(['eq:name', 'Jermaine'])
    const real = await vi.importActual<typeof import('@/lib/dispatch')>('@/lib/dispatch')
    expect(await defaultDriverColumns(svc({ data: [], error: null }))).toEqual({ ...real.DEFAULT_DRIVER })
  })

  test('a guest reads what is not known yet as to be confirmed, never as a blank', async () => {
    const real = await vi.importActual<typeof import('@/lib/dispatch')>('@/lib/dispatch')
    const stamped = {
      id: 'abcd1234-6c73-444e-83c6-1f79f15a59d1', status: 'paid', booking_type: 'transfer', first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com', phone: '+1 555 0100',
      subtotal: 100, booking_fee: 20, total_paid: 120, dispatch: {} as Record<string, string>, ...real.DEFAULT_DRIVER,
      booking_items: [{ item_type: 'transfer', airport: 'NAS', zone: 'NAS:paradise-island', hotel: 'The Coral at Atlantis', trip_type: 'round_trip', passengers: 2, arrival_at: '2099-12-03T16:06:00+00:00', arrival_flight: 'AA1234', departure_at: '2099-12-07T13:00:00+00:00' }],
    }
    const toGuest = msgCustomerConfirmation(stamped)
    for (const line of ['Driver: Jermaine', 'Vehicle: (to be confirmed)', 'Plate: (to be confirmed)', `Driver WhatsApp: ${real.DEFAULT_DRIVER?.driver_phone}`]) expect(toGuest).toContain(line)
    expect(toGuest).not.toMatch(/^(Vehicle|Plate): *$/m)
    // The ride-day email reads an empty vehicle or plate the same way (emails/TransferDayOf).
    const dayOf = readFileSync('emails/TransferDayOf.tsx', 'utf8')
    expect(dayOf).toContain("value={driverVehicle || 'Being confirmed'}")
    expect(dayOf).toContain("value={driverPlate || 'Being confirmed'}")
  })
})

describe('when nobody is the default driver (as before Dec 24 2026, or should it be taken out)', () => {
  beforeEach(() => { dd.mode = 'none' })

  test('nothing is read and nothing is stamped, whatever is saved in the roster', async () => {
    for (const s of [svc({ data: [row()], error: null }), svc({ data: null, error: { message: 'down' } }), svc(null, { throwOnFrom: true })]) {
      expect(await defaultDriverColumns(s)).toBeNull()
      expect(s.seen).toEqual([])
    }
  })

  test('the three paths that settle a paid ride stamp only what they are given, and go on when that is nothing', () => {
    // The webhook, and what both checkouts do for a booking a gift card covers (no Stripe payment).
    for (const [f, onlyWithDetails] of [
      ['app/api/webhooks/stripe/route.ts', /defaults\s*\n?\s*\?\s*await[\s\S]*: \{ error: null \}/],
      ['lib/gift-paid.ts', /if \(defaults\) \{\n[^\n]*\.update\(defaults\)/],
    ] as const) {
      const src = readFileSync(f, 'utf8')
      const at = src.indexOf('await defaultDriverColumns(')
      expect(at, f).toBeGreaterThan(-1)
      const after = src.slice(at, at + 900)
      // An update is made only with details in hand, and no throw follows from having none.
      expect(after, f).toMatch(onlyWithDetails)
      expect(after, f).not.toMatch(/throw /)
    }
    for (const f of ['app/api/transfers/checkout/route.ts', 'app/api/checkout/route.ts']) expect(readFileSync(f, 'utf8'), f).toContain('await finishGiftPaid(')
  })

  // A paid ride exactly as the webhook leaves it: every driver column null.
  const ride = {
    id: 'abcd1234-6c73-444e-83c6-1f79f15a59d1', status: 'paid', booking_type: 'transfer', first_name: 'Ada', last_name: 'Lovelace', email: 'ada@example.com', phone: '+1 555 0100',
    subtotal: 100, booking_fee: 20, total_paid: 120, confirmation_email_sent_at: '2099-01-01T12:00:00Z', operator_email_sent_at: '2099-01-01T12:00:01Z',
    driver_name: null, driver_phone: null, driver_vehicle: null, driver_plate: null, dispatch: {} as Record<string, string>,
    booking_items: [{ item_type: 'transfer', airport: 'NAS', zone: 'NAS:paradise-island', hotel: 'The Coral at Atlantis', trip_type: 'round_trip', passengers: 2, arrival_at: '2099-12-03T16:06:00+00:00', arrival_flight: 'AA1234', departure_at: '2099-12-07T13:00:00+00:00' }],
  }

  test('the partner was told all the same, and naming a driver is the step dispatch is shown next', () => {
    const now = Date.parse('2099-06-01T12:00:00Z')
    expect(autoStepDone(ride, 'sent_to_driver', now)).toBe('booking alert emailed to the partner')
    expect(autoStepDone(ride, 'customer_confirmed', now)).toBe('confirmation emailed to the guest')
    expect(autoStepDone(ride, 'driver_confirmed', now)).toBeNull()
    expect(nextStep(ride)?.key).toBe('driver_confirmed')
    // With no partner inbox set, or before the alert has gone, that step is still a person's to do.
    expect(autoStepDone(ride, 'sent_to_driver', now, { driverEmailConfigured: false })).toBeNull()
    expect(autoStepDone({ ...ride, operator_email_sent_at: null }, 'sent_to_driver', now)).toBeNull()
  })

  test('every reader says there is no driver yet, and none invents one', () => {
    expect(assignedDriver(ride)).toBeNull()
    expect(driverLine(shownDriverOf(ride))).toBe('No driver yet')
    const toGuest = msgCustomerConfirmation(ride)
    for (const line of ['Driver: (to be confirmed)', 'Vehicle: (to be confirmed)', 'Plate: (to be confirmed)', 'Driver WhatsApp: (to be confirmed)']) expect(toGuest).toContain(line)
    expect(msgDriverRequest(ride, moneyBlock(ride, null))).toContain('Please confirm availability and reply with:')
    for (const text of [toGuest, msgDriverRequest(ride, moneyBlock(ride, null))]) expect(text).not.toMatch(/null|undefined/)
  })

  test('a day-of email that went with no driver ticks nothing about one, until a driver update tells the guest', () => {
    const after = Date.parse('2099-12-04T02:00:00Z') // well after the 4:06 PM landing in Nassau
    const sent = { dayof_arrival_sent: '2099-12-03T09:00:00Z', dayof_departure_sent: '2099-12-07T09:00:00Z' }
    const named = { ...ride, driver_name: 'Marcus Rolle', driver_phone: '+1 242 555 0123', dispatch: sent }
    // Sent with a driver in it: the partner's copy is the reminder, and the guest had everything.
    for (const k of ['driver_reconfirmed', 'departure_reminded']) expect(autoStepDone(named, k, after), k).toBe('day-of email BCCed to the driver')
    expect(autoStepDone(named, 'arrival_followup', after)).toBe('guest had full day-of details')
    // Sent before anybody was named: it was true only that the email went.
    const without = { ...ride, dispatch: { ...sent, [dayOfNoDriverKey('arrival')]: sent.dayof_arrival_sent, [dayOfNoDriverKey('departure')]: sent.dayof_departure_sent } }
    for (const k of ['driver_reconfirmed', 'arrival_followup', 'departure_reminded']) expect(autoStepDone(without, k, after), k).toBeNull()
    // The driver update then names them (lib/driver-update sentKey), leg by leg.
    const told = { ...without, driver_name: 'Marcus Rolle', driver_phone: '+1 242 555 0123', dispatch: { ...without.dispatch, driver_update_arrival_sent: '2099-12-03T11:00:00Z' } }
    expect(autoStepDone(told, 'driver_reconfirmed', after)).toBe('day-of email BCCed to the driver')
    expect(autoStepDone(told, 'arrival_followup', after)).toBe('guest had full day-of details')
    expect(autoStepDone(told, 'departure_reminded', after)).toBeNull()
    // With no partner inbox nobody was copied, so nobody was reminded.
    expect(autoStepDone(named, 'driver_reconfirmed', after, { driverEmailConfigured: false })).toBeNull()
  })
})

describe('the day somebody is named (a made-up driver in place of the constant)', () => {
  test('one working row: its details as a booking stores them', async () => {
    const s = svc({ data: [row()], error: null })
    expect(await defaultDriverColumns(s)).toEqual({ driver_name: 'Marcus Rolle', driver_phone: '+1 242 555 0177', driver_vehicle: 'Honda Odyssey, white', driver_plate: 'TN 177' })
    expect(s.seen).toContainEqual(['from', 'drivers'])
    expect(s.seen).toContainEqual(['eq:active', true])
    expect(s.seen).toContainEqual(['eq:name', 'Marcus Rolle'])
  })

  test('anything else is the constant: no row, two rows, an error, a thrown read, a missing detail', async () => {
    for (const s of [
      svc({ data: [], error: null }),
      svc({ data: [row(), row({ plate: 'TN 178' })], error: null }),
      svc({ data: null, error: { message: 'down' } }),
      svc(null, { throwOnFrom: true }),
      svc({ data: [row({ plate: '' })], error: null }),
      svc({ data: [row({ active: false })], error: null }),
    ]) expect(await defaultDriverColumns(s)).toEqual({ ...dd.named })
  })

  test('a read that does not answer in time is the constant, and the paid path is not held', async () => {
    vi.useFakeTimers()
    const p = defaultDriverColumns(svc({ data: [row()], error: null }, { delayMs: 10_000 }))
    await vi.advanceTimersByTimeAsync(DEFAULT_DRIVER_WAIT_MS + 1)
    expect(await p).toEqual({ ...dd.named })
    vi.useRealTimers()
    expect(DEFAULT_DRIVER_WAIT_MS).toBeLessThanOrEqual(1500)
  })
})
