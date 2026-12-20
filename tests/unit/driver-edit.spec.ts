import { describe, test, expect } from 'vitest'
import { render } from '@react-email/render'
import DriverUpdate from '@/emails/DriverUpdate'
import { planChange } from '@/lib/dispatch-change'
import { bookingAhead, carries, changedFields, columnsOf, lockedFields, touchesGuests, type SavedDriver } from '@/lib/driver-edit'
import { diffRows, editWords, type EditWords, type EditWordsInput } from '@/lib/driver-edit-words'
import { buildDriverUpdate } from '@/lib/driver-update'
import type { Driver, DriverFields } from '@/lib/drivers'
import { BRAND } from '@/lib/region'
import { wallInstantMs } from '@/lib/local-time'

/**
 * Changing a saved driver's details: the rules (lib/driver-edit),
 * the words of the review a fleet manager or an admin reads before saving
 * (lib/driver-edit-words), and the email a guest gets when the details they
 * were given changed (lib/driver-update, `about: details`). Made-up guests and
 * drivers.
 */

/** Every "MAPL" but a booking reference, and the brand's length after it, so a brand cut short shows. */
const mapl = (t: string) =>
  Array.from(t.matchAll(new RegExp(`MAPL(?!-[A-Z0-9])[^\\n]{0,${BRAND.length - 'MAPL'.length}}`, 'g'))).map((m) => m[0])
const wall = (s: string) => `${s}:00+00:00`
/** The real instant of "YYYY-MM-DDTHH:MM" on Nassau's clock (lib/local-time). */
const nassau = (s: string) => wallInstantMs(`${s}:00Z`)
const NOW = nassau('2026-11-26T09:00')

const marcusRow: SavedDriver = { id: '11111111-1111-4111-8111-111111111111', name: 'Marcus Rolle', whatsapp: '+1 242 555 0100', vehicle: 'Toyota HiAce', colour: 'silver', plate: 'TN 234', email: 'marcus@example.com', active: true, role: 'driver' }
const leeRow: SavedDriver = { id: '33333333-3333-4333-8333-333333333333', name: 'Lee Grant', whatsapp: '+1 242 555 0102', vehicle: 'Honda Odyssey', colour: 'white', plate: 'TN 202', email: 'lee@example.com', active: true, role: 'fleet_manager' }
const fields = (d: SavedDriver): DriverFields => ({ name: d.name, whatsapp: d.whatsapp, vehicle: d.vehicle, colour: d.colour, plate: d.plate, email: d.email })
const newVan: DriverFields = { ...fields(marcusRow), vehicle: 'Honda Odyssey', colour: 'white', plate: 'TN 209' }
const marcusCols = columnsOf(marcusRow)

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ride = (over: Record<string, any> = {}, item: Record<string, any> = {}) => ({
  id: 'abcd1234-6c73-444e-83c6-1f79f15a59d1', booking_type: 'transfer', status: 'paid', email: 'maya@example.com', first_name: 'Maya', ...marcusCols, dispatch: {},
  booking_items: [{ item_type: 'transfer', hotel: 'Grand Hyatt Baha Mar', airport: 'NAS', zone: 'NAS:cable-beach', trip_type: 'round_trip', passengers: 2, arrival_at: wall('2026-11-27T14:10'), arrival_flight: 'AA 1311', departure_at: wall('2026-11-30T15:30'), departure_flight: 'AA1312', ...item }],
  ...over,
})
const sentAt = (s: string) => new Date(nassau(s) + 4000).toISOString()
/** Kim lands today at 4:00 PM, and the day-of email went at 6:00 this morning with the old details. */
const kim = () => ride({ id: 'bbbb5678-6c73-444e-83c6-1f79f15a59d1', first_name: 'Kim', email: 'kim@example.com', dispatch: { dayof_arrival_sent: sentAt('2026-11-26T06:00') } }, { trip_type: 'one_way', arrival_at: wall('2026-11-26T16:00'), departure_at: null })
const tour = (over: Record<string, unknown> = {}) => ({ id: 'cccc9012-6c73-444e-83c6-1f79f15a59d1', booking_type: 'tour', status: 'paid', email: 'tom@example.com', first_name: 'Tom', pickup_time: null, ...marcusCols, booking_items: [{ item_type: 'experience', title: 'Nassau Tour with Flamingos & Fish Fry', date: '2026-12-02' }], ...over })

function words(over: Partial<EditWordsInput> & { bookings?: Record<string, unknown>[]; to?: DriverFields } = {}): EditWords {
  const to = over.to ?? newVan
  const before = over.before ?? fields(marcusRow)
  const changed = over.changed ?? changedFields({ ...marcusRow, ...before } as SavedDriver, to)
  const bookings = over.bookings ?? [ride()]
  return editWords({
    name: over.name ?? before.name,
    before,
    after: to,
    changed,
    role: over.role,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    rides: bookings.map((b) => ({ b: b as any, plan: planChange(b as any, { kind: 'driver', after: columnsOf(to) }, over.nowMs ?? NOW) })),
    other: over.other ?? 0,
    nowMs: over.nowMs ?? NOW,
    payeeUnset: over.payeeUnset ?? false,
  })
}

function allText(w: EditWords): string[] {
  return [w.title, w.primary, w.ridesIntro ?? '', ...w.diff.flatMap((r) => [r.label, r.from, r.to]), ...w.rides.flatMap((r) => [r.title, ...r.lines.flatMap((l) => [l.label, l.when ?? '', l.note, l.next ?? ''])]),
    ...w.notes.map((n) => n.text), ...(w.question ? Object.values(w.question) : [])]
}

describe('the rules', () => {
  test('a fleet manager may change any regular driver in full, and a fleet manager except the name and the sign-in email; an admin, anything', () => {
    expect(lockedFields(marcusRow, 'fleet_manager')).toEqual([])
    expect(lockedFields(leeRow, 'fleet_manager')).toEqual(['name', 'email'])
    expect(lockedFields(leeRow, 'admin')).toEqual([])
    expect(lockedFields({ ...marcusRow, role: null }, 'fleet_manager')).toEqual([])
  })

  test('what changed, in display order, spaces aside; only what a guest is told moves rides', () => {
    expect(changedFields(marcusRow, { ...newVan, email: 'marcus@example.com' })).toEqual(['vehicle', 'colour', 'plate'])
    expect(changedFields(marcusRow, { ...fields(marcusRow), name: ' Marcus Rolle ' })).toEqual([])
    expect(changedFields(marcusRow, { ...fields(marcusRow), email: null, whatsapp: '+1 242 555 0199' })).toEqual(['whatsapp', 'email'])
    expect(touchesGuests(['email'])).toBe(false)
    expect(touchesGuests([])).toBe(false)
    for (const k of ['name', 'whatsapp', 'vehicle', 'colour', 'plate'] as const) expect(touchesGuests([k])).toBe(true)
  })

  test('a booking carries a driver only with every detail exactly as saved', () => {
    expect(carries(ride() as never, marcusCols)).toBe(true)
    expect(carries(ride({ driver_vehicle: 'Toyota HiAce, grey' }) as never, marcusCols)).toBe(false)
    expect(carries(ride({ driver_phone: '+18095550100' }) as never, marcusCols)).toBe(false)
    expect(carries(ride({ driver_name: 'marcus rolle' }) as never, marcusCols)).toBe(false)
  })

  test('still ahead: an arrival until two hours after landing, a pickup until its time, a tour day from today', () => {
    const b = ride({}, { trip_type: 'one_way', arrival_at: wall('2026-11-26T08:00'), departure_at: null })
    expect(bookingAhead(b as never, nassau('2026-11-26T09:59'))).toBe(true)
    expect(bookingAhead(b as never, nassau('2026-11-26T10:00'))).toBe(false)
    const home = ride({}, { trip_type: 'one_way', arrival_at: null, departure_at: wall('2026-11-26T12:00') })
    expect(bookingAhead(home as never, nassau('2026-11-26T11:59'))).toBe(true)
    expect(bookingAhead(home as never, nassau('2026-11-26T12:00'))).toBe(false)
    // A round trip whose arrival is over is still ahead by its ride home.
    expect(bookingAhead(ride() as never, nassau('2026-11-28T09:00'))).toBe(true)
    expect(bookingAhead(ride() as never, nassau('2026-11-30T15:31'))).toBe(false)
    expect(bookingAhead(tour() as never, nassau('2026-12-02T23:00'))).toBe(true)
    expect(bookingAhead(tour() as never, nassau('2026-12-03T00:01'))).toBe(false)
    expect(bookingAhead(ride({ booking_items: [] }) as never, NOW)).toBe(false)
  })
})

describe('the review, sentence by sentence', () => {
  test('a new van, rides days ahead: the change, each ride and when its guest hears, then save', () => {
    const w = words()
    expect(w.title).toBe("Change Marcus Rolle's details")
    expect(w.diff).toEqual([
      { label: 'Vehicle', from: 'silver Toyota HiAce', to: 'white Honda Odyssey' },
      { label: 'Plate', from: 'TN 234', to: 'TN 209' },
    ])
    expect(w.rides).toEqual([{
      bookingId: 'abcd1234-6c73-444e-83c6-1f79f15a59d1',
      title: 'MAPL-ABCD1234 · Maya',
      lines: [
        { leg: 'arrival', label: 'Arrival', when: 'Fri, Nov 27 · 2:10 PM', note: "Maya's day-of email, about 2:00 AM tomorrow, will have the new details.", tone: 'ok' },
        { leg: 'departure', label: 'Ride to the airport', when: 'Mon, Nov 30 · 3:30 PM', note: "Maya's day-of email, about 3:00 AM on Monday, will have the new details.", tone: 'ok' },
      ],
    }])
    // The summary is a plain line under the rides' heading, never a card that looks like another ride.
    expect(w.ridesIntro).toBe("Saving gives this ride Marcus's new details. Past rides keep what their guests were told.")
    expect(w.notes).toEqual([])
    expect(w.primary).toBe('Save changes')
    expect(w.question).toBeNull()
  })

  test('a guest whose day-of email already went with the old details: asked about, by name, with what could go wrong', () => {
    const w = words({ bookings: [kim(), ride()] })
    expect(w.rides[0].lines).toEqual([
      { leg: 'arrival', label: 'Arrival', when: 'Thu, Nov 26 · 4:00 PM', note: "Kim's day-of email went at 6:00 AM today with the old details.", next: 'You choose next whether to email Kim now.', tone: 'ask' },
    ])
    expect(w.ridesIntro).toBe("Saving gives these rides Marcus's new details. Past rides keep what their guests were told.")
    expect(w.primary).toBe('Continue')
    expect(w.question).toEqual({
      title: 'Email Kim now?',
      body: "Kim (arrival today at 4:00 PM) has Marcus's old details. Without a new email, Kim may look for the wrong vehicle.",
      summary: "The email gives Marcus's new details for that ride.",
      send: 'Save and email Kim',
      skip: 'Save without emailing',
      skipNote: "MAPL Tours Bahamas gets an alert that Kim wasn't emailed.",
    })
  })

  test("a round trip on one day with both day-of emails gone: one guest, both rides in one bracket", () => {
    const b = ride({ first_name: 'Joy', dispatch: { dayof_arrival_sent: sentAt('2026-11-26T05:00'), dayof_departure_sent: sentAt('2026-11-26T06:00') } }, { arrival_at: wall('2026-11-26T10:00'), departure_at: wall('2026-11-26T20:00') })
    const w = words({ bookings: [b] })
    expect(w.question?.title).toBe('Email Joy now?')
    expect(w.question?.body).toBe("Joy (arrival today at 10:00 AM and ride to the airport today at 8:00 PM) has Marcus's old details. Without a new email, Joy may look for the wrong vehicle.")
    expect(w.question?.send).toBe('Save and email Joy')
  })

  test('two or three guests to ask: named together, with a button for all of them', () => {
    const two = words({ bookings: [kim(), { ...kim(), id: 'dddd3456-6c73-444e-83c6-1f79f15a59d1', first_name: 'Ana', email: 'ana@example.com' }] })
    expect(two.question).toMatchObject({
      title: 'Email these 2 guests now?',
      body: "Kim (arrival today at 4:00 PM) and Ana (arrival today at 4:00 PM) have Marcus's old details. Without a new email, they may look for the wrong vehicle.",
      summary: "Each email gives Marcus's new details for that ride.",
      send: 'Save and email both',
      skipNote: "MAPL Tours Bahamas gets an alert that they weren't emailed.",
    })
    const three = words({ bookings: [kim(), { ...kim(), id: 'dddd3456-6c73-444e-83c6-1f79f15a59d1', first_name: 'Ana' }, { ...kim(), id: 'eeee3456-6c73-444e-83c6-1f79f15a59d1', first_name: 'Sol' }] })
    expect(three.question?.send).toBe('Save and email all 3')
    expect(three.question?.body.startsWith('Kim (arrival today at 4:00 PM), Ana (arrival today at 4:00 PM) and Sol (arrival today at 4:00 PM) have')).toBe(true)
  })

  test('what could go wrong follows what changed', () => {
    const ask = (to: DriverFields) => words({ bookings: [kim()], to }).question?.body.replace(/^.* may /, '')
    expect(ask({ ...fields(marcusRow), whatsapp: '+1 242 555 0199' })).toBe('message the old number.')
    expect(ask({ ...fields(marcusRow), name: 'Marcus Rollee' })).toBe('ask for the wrong driver.')
    expect(ask({ ...fields(marcusRow), plate: 'TN 235' })).toBe('look for the wrong vehicle.')
    expect(ask({ ...newVan, whatsapp: '+1 242 555 0199' })).toBe('look for the wrong vehicle or message the old number.')
    expect(ask({ ...newVan, whatsapp: '+1 242 555 0199', name: 'Marcus Rollee' })).toBe('look for the wrong vehicle, message the old number or ask for the wrong driver.')
  })

  test('a renamed driver: the old details are said by the old name, the new ones by the new', () => {
    const w = words({ bookings: [kim()], to: { ...fields(marcusRow), name: 'Devin Brown' } })
    expect(w.title).toBe("Change Marcus Rolle's details")
    expect(w.diff).toEqual([{ label: 'Name', from: 'Marcus Rolle', to: 'Devin Brown' }])
    expect(w.question?.body).toBe("Kim (arrival today at 4:00 PM) has Marcus's old details. Without a new email, Kim may ask for the wrong driver.")
    expect(w.question?.summary).toBe("The email gives Devin's new details for that ride.")
  })

  test('no email address: the person is told to tell the guest on WhatsApp, and that the office will know', () => {
    const w = words({ bookings: [{ ...kim(), email: null }] })
    expect(w.rides[0].lines[0]).toMatchObject({ tone: 'warn', note: "This booking has no email address, so Kim can't be emailed. Tell Kim on WhatsApp. MAPL Tours Bahamas will be told." })
    expect(w.question).toBeNull()
    expect(w.primary).toBe('Save changes')
  })

  test('a tour: carried along, and the person is told tour guests are not emailed about their driver', () => {
    const w = words({ bookings: [tour() as never] })
    expect(w.rides[0]).toEqual({
      bookingId: 'cccc9012-6c73-444e-83c6-1f79f15a59d1', title: 'MAPL-CCCC9012 · Tom',
      lines: [{ leg: null, label: 'Tour', when: 'Wed, Dec 2', note: "Tour guests aren't emailed about their driver. Tell Tom yourself if needed.", tone: 'muted' }],
    })
    expect(w.question).toBeNull()
  })

  test('only the sign-in email, or only the role: no ride moves, and the review says what follows', () => {
    const email = words({ bookings: [], to: { ...fields(marcusRow), email: 'marcus.b@example.com' } })
    expect(email.diff).toEqual([{ label: 'Sign-in email', from: 'marcus@example.com', to: 'marcus.b@example.com' }])
    expect(email.rides).toEqual([])
    expect(email.ridesIntro).toBeNull()
    expect(email.notes).toEqual([
      { text: 'No guest sees the sign-in email, so no ride changes.', tone: 'muted' },
      { text: 'Marcus will sign in to the driver portal with marcus.b@example.com.', tone: 'muted' },
    ])
    const gone = words({ bookings: [], to: { ...fields(marcusRow), email: null } })
    expect(gone.diff).toEqual([{ label: 'Sign-in email', from: 'marcus@example.com', to: 'None' }])
    expect(gone.notes[1]).toEqual({ text: 'With no email, Marcus can no longer sign in to the driver portal.', tone: 'caution' })
    const role = words({ bookings: [], to: fields(marcusRow), changed: [], role: { from: 'driver', to: 'fleet_manager' } })
    expect(role.diff).toEqual([{ label: 'Role', from: 'Driver', to: 'Fleet manager' }])
    expect(role.notes).toEqual([
      { text: 'No guest sees the role, so no ride changes.', tone: 'muted' },
      { text: 'As fleet manager, Marcus will see every ride and tour in the driver portal, with pay, and can change drivers and times and add drivers.', tone: 'caution' },
    ])
    const back = words({ bookings: [], to: fields(marcusRow), changed: [], role: { from: 'fleet_manager', to: 'driver' } })
    expect(back.notes[1].text).toBe('As a driver, Marcus will see only the rides and tours given to Marcus, with no pay.')
    const both = words({ bookings: [], to: { ...fields(marcusRow), email: 'marcus.b@example.com' }, role: { from: 'driver', to: 'fleet_manager' } })
    expect(both.notes[0].text).toBe('No guest sees the sign-in email or the role, so no ride changes.')
  })

  test('no rides ahead, rides with other details, and a name the payout job cannot pay', () => {
    expect(words({ bookings: [] }).notes).toEqual([{ text: 'Marcus has no rides ahead with these details. Rides given to Marcus from now on carry the new ones.', tone: 'muted' }])
    expect(words({ bookings: [] }).ridesIntro).toBeNull()
    expect(words({ other: 1 }).notes[0]).toEqual({ text: '1 ride ahead names Marcus with other details and is left as it is.', tone: 'caution' })
    expect(words({ other: 2 }).notes[0].text).toBe('2 rides ahead name Marcus with other details and are left as they are.')
    const renamed = words({ to: { ...fields(marcusRow), name: 'Devin Brown' }, payeeUnset: true })
    expect(renamed.notes.at(-1)).toEqual({ text: "Devin Brown isn't set up for payment yet, so rides under the new name are held until MAPL Tours Bahamas adds it. Saving tells them.", tone: 'caution' })
  })

  test('the vehicle and its colour are one row; an empty value reads None', () => {
    expect(diffRows(fields(marcusRow), { ...fields(marcusRow), colour: 'grey' }, ['colour'])).toEqual([{ label: 'Vehicle', from: 'silver Toyota HiAce', to: 'grey Toyota HiAce' }])
    expect(diffRows({ ...fields(marcusRow), email: null }, fields(marcusRow), ['email'])).toEqual([{ label: 'Sign-in email', from: 'None', to: 'marcus@example.com' }])
  })

  test('the house rules, in every sentence of every review', () => {
    const texts = [
      words(), words({ bookings: [kim(), ride()] }), words({ bookings: [{ ...kim(), email: null }] }), words({ bookings: [tour() as never] }),
      words({ bookings: [kim()], to: { ...newVan, whatsapp: '+1 242 555 0199', name: 'Devin Brown' }, payeeUnset: true, other: 2 }),
      words({ bookings: [], to: { ...fields(marcusRow), email: null }, role: { from: 'driver', to: 'fleet_manager' } }),
      words({ bookings: [ride({ first_name: '  ' })] }),
    ].flatMap(allText)
    for (const t of texts) {
      expect(t).not.toMatch(/[—–→←]|->/)
      expect(t).not.toMatch(/\b(he|she|him|her|his|hers)\b/i)
      expect(t).not.toMatch(/\bcollect/i)
      for (const m of mapl(t)) expect(m).toMatch(new RegExp(`^${BRAND}`))
    }
  })
})

describe('the email a guest gets about new details', () => {
  const driver = (f: DriverFields): Driver => ({ id: marcusRow.id, ...f, active: true })
  const mail = async (b: ReturnType<typeof ride>, leg: 'arrival' | 'departure', to: DriverFields, nowMs = NOW) => {
    const after = { ...b, ...columnsOf(to) }
    const m = buildDriverUpdate(after as never, leg, driver(to), nowMs, true, { kind: 'details', before: marcusCols })
    return { ...m, text: await render(DriverUpdate(m.props), { plainText: true }) }
  }

  test('a new van for tomorrow\'s arrival: the subject, the headline, and what changed, said once', async () => {
    const m = await mail(ride(), 'arrival', newVan)
    expect(m.subject).toBe('Your driver tomorrow: updated details (MAPL-ABCD1234)')
    expect(m.props.eyebrow).toBe('Tomorrow · Driver details')
    expect(m.props.headline).toBe('Updated details for your driver tomorrow.')
    expect(m.props.lead).toBe('Marcus Rolle now drives a white Honda Odyssey, plate TN 209. Everything else about your ride stays the same.')
    expect(m.props.preheader).toBe('Marcus Rolle, white Honda Odyssey, plate TN 209, WhatsApp +1 242 555 0100 · MAPL-ABCD1234')
    expect(m.text).toContain('TN 209')
    expect(m.text).not.toContain('TN 234')
    expect(m.text).not.toContain('silver')
  })

  test('the ride home on a later day, a new number, a new name', async () => {
    const home = await mail(ride(), 'departure', newVan)
    expect(home.subject).toBe('Your ride to the airport on Monday, November 30: updated driver details (MAPL-ABCD1234)')
    expect(home.props.eyebrow).toBe('Driver details')
    const phone = await mail(ride(), 'arrival', { ...fields(marcusRow), whatsapp: '+1 242 555 0199' })
    expect(phone.props.lead).toBe("Marcus's WhatsApp number is now +1 242 555 0199. Everything else about your ride stays the same.")
    expect(phone.text).toContain('+1 242 555 0199')
    const name = await mail(ride(), 'arrival', { ...fields(marcusRow), name: 'Devin Brown' })
    expect(name.props.lead).toBe("We had your driver's name as Marcus Rolle. It is Devin Brown. Everything else about your ride stays the same.")
    const all = await mail(ride(), 'arrival', { ...newVan, name: 'Devin Brown', whatsapp: '+1 242 555 0199' })
    expect(all.props.lead).toBe("We had your driver's name as Marcus Rolle. It is Devin Brown. Devin Brown now drives a white Honda Odyssey, plate TN 209. Devin's WhatsApp number is now +1 242 555 0199. Everything else about your ride stays the same.")
  })

  test('the house rules hold in every new-details email', async () => {
    for (const [leg, to] of [['arrival', newVan], ['departure', { ...newVan, whatsapp: '+1 242 555 0199' }], ['arrival', { ...fields(marcusRow), name: 'Devin Brown' }]] as const) {
      const m = await mail(ride(), leg, to)
      const all = `${m.subject}\n${m.props.preheader}\n${m.text}`
      expect(all).not.toMatch(/[—–]/)
      expect(all).not.toMatch(/\bcollect/i)
      expect(all).not.toMatch(/\b(he|she|him|her|his|hers)\b/i)
      for (const x of mapl(all)) expect(x).toMatch(new RegExp(`^${BRAND}`))
    }
  })
})
