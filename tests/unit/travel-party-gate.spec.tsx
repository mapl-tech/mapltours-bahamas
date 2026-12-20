import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { renderToStaticMarkup } from 'react-dom/server'

/**
 * The booking number and email in front of the travel party (the owner's rule:
 * "We need the person to also enter the booking number and then enter the
 * email so it can be more secure"): the rules (lib/travel-party refCode, the signed half hour in
 * lib/travel-party-server), the real verify route over a fake database and the
 * real proof check, and the page and card rendered on the server, which must
 * name nothing about the booking before the check.
 */

const env = vi.hoisted(() => {
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key'
  return {
    jar: '' as string | undefined,
    party: '' as string | undefined,
    user: null as null | { id: string; email?: string; email_confirmed_at?: string | null },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    svc: null as any,
    limited: false,
  }
})

vi.mock('next/headers', () => ({
  cookies: () => ({
    get: (name: string) =>
      name === 'mapl_trip' && env.jar ? { name, value: env.jar }
      : name === 'mapl_party' && env.party ? { name, value: env.party }
      : undefined,
  }),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: env.user } }) } }),
}))
vi.mock('@/lib/supabase/service', () => ({ createServiceClient: () => env.svc }))
vi.mock('@/lib/rate-limit', () => ({ getIp: () => '203.0.113.9', rateLimit: () => env.limited }))
vi.mock('@/lib/email/send', () => ({ sendEmail: vi.fn(async () => ({ ok: true, id: 'em_1' })) }))

import { sendEmail } from '@/lib/email/send'
import { POST as VERIFY } from '@/app/api/travel-party/verify/route'
import { POST as ADD } from '@/app/api/travel-party/route'
import TravelPartyPage from '@/app/travel-party/page'
import TravelPartyCard from '@/components/checkout/TravelPartyCard'
import { addProof } from '@/lib/confirm-proof'
import { bookingProof } from '@/lib/confirm-proof-server'
import { PARTY_COPY, PARTY_GETS, bookingRef, partyTripLines, refCode, tidyRefInput } from '@/lib/travel-party'
import {
  PARTY_ACCESS_COOKIE, PARTY_ACCESS_TTL_S, hasPartyAccess, partyAccessCookie, readPartyAccess, signPartyAccess,
} from '@/lib/travel-party-server'
import { BOOKING_ID, fakeDb, member, rideBooking } from './travel-party-fakes'

const SECRET = 'test-secret-for-travel-party-0123456789'
const REF = 'MAPL-ABCD1234'
const sendEmailMock = vi.mocked(sendEmail)

const verify = (body: unknown, origin = 'https://mapltoursbahamas.com') =>
  VERIFY(new NextRequest('https://mapltoursbahamas.com/api/travel-party/verify', {
    method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body),
  }))

const holdsLink = () => { env.jar = addProof('', bookingProof(BOOKING_ID)!) }
const cookieValue = (res: Response): string | null => {
  const m = (res.headers.get('set-cookie') ?? '').match(new RegExp(`${PARTY_ACCESS_COOKIE}=([^;]*)`))
  return m ? decodeURIComponent(m[1]) : null
}

beforeEach(() => {
  env.jar = ''
  env.party = ''
  env.user = null
  env.limited = false
  sendEmailMock.mockClear()
  vi.stubEnv('CART_REMINDER_SECRET', SECRET)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.unstubAllEnvs())

describe('the booking number, typed any way a guest types it', () => {
  test('case, spaces, dashes, a #, the MAPL- prefix or none, and O, I and L for 0 and 1', () => {
    for (const typed of ['MAPL-ABCD1234', 'mapl-abcd1234', ' MAPL ABCD 1234 ', '#MAPL-ABCD1234', 'abcd1234', 'ABCD-1234', 'mapl abcd I234', 'MAPL-ABCDl234', 'Booking: MAPL-ABCD1234', 'Booking MAPL-ABCD1234']) {
      expect(refCode(typed), typed).toBe('ABCD1234')
    }
    expect(refCode('MAPL-5697EB5O')).toBe('5697EB50')
  })

  test('anything else is not a booking number', () => {
    for (const typed of ['', '   ', 'MAPL-', 'MAPL-ABCD123', 'MAPL-ABCD12345', 'MAPL-ABCG1234', 'MAPL TOURS ABCD1234', 'x'.repeat(41)]) {
      expect(refCode(typed), typed).toBeNull()
    }
    for (const typed of [null, undefined, 12345678, {}]) expect(refCode(typed)).toBeNull()
  })

  test('the reference is printed as every page and email prints it', () => {
    expect(bookingRef(BOOKING_ID)).toBe(REF)
  })

  test('the field (which prints MAPL- itself) tidies what is typed or pasted into the 8 characters after it', () => {
    // Pasted whole, with words, spaces or a #: only the code stays.
    for (const pasted of ['MAPL-ABCD1234', 'mapl-abcd1234', 'Booking: MAPL-ABCD1234', '#MAPL ABCD 1234', 'MAPL-ABCD1234 thanks', 'abcd-1234']) {
      expect(tidyRefInput(pasted), pasted).toBe('ABCD1234')
    }
    // Typed one key at a time, MAPL- included: a lone MAPL stays until the next character, then folds into the printed prefix.
    const typed = 'MAPL-ABCD1234'.split('').reduce<string[]>((seen, ch) => [...seen, tidyRefInput((seen.at(-1) ?? '') + ch)], [])
    expect(typed).toEqual(['M', 'MA', 'MAP', 'MAPL', 'MAPL', 'A', 'AB', 'ABC', 'ABCD', 'ABCD1', 'ABCD12', 'ABCD123', 'ABCD1234'])
    // O, I and L are read as 0 and 1; never more than 8; whatever it shows, refCode accepts the same code.
    expect(tidyRefInput('5697eb5o')).toBe('5697EB50')
    expect(tidyRefInput('abcd123456')).toBe('ABCD1234')
    expect(refCode(tidyRefInput('Booking: MAPL-ABCD1234'))).toBe('ABCD1234')
    expect(tidyRefInput('')).toBe('')
  })
})

describe('the half hour a match is remembered', () => {
  const now = Date.UTC(2026, 10, 29, 16, 0, 0)
  const exp = Math.floor(now / 1000) + PARTY_ACCESS_TTL_S

  test('opens exactly the booking it names, until it ends', () => {
    const value = signPartyAccess(BOOKING_ID.toUpperCase(), exp, SECRET)
    expect(readPartyAccess(value, SECRET, now)).toBe(BOOKING_ID)
    expect(readPartyAccess(value, SECRET, now + (PARTY_ACCESS_TTL_S - 1) * 1000)).toBe(BOOKING_ID)
    expect(readPartyAccess(value, SECRET, exp * 1000)).toBeNull()
  })

  test('forged, moved to another booking, signed with another key, too long-lived or junk: nothing', () => {
    const value = signPartyAccess(BOOKING_ID, exp, SECRET)
    const [, , mac] = value.split('.')
    const other = '29a59968-82af-4587-94cc-269dac9e4bbc'
    expect(readPartyAccess(`${other}.${exp}.${mac}`, SECRET, now)).toBeNull()
    expect(readPartyAccess(`${BOOKING_ID}.${exp + 60}.${mac}`, SECRET, now)).toBeNull()
    expect(readPartyAccess(signPartyAccess(BOOKING_ID, exp, 'another-key-another-key-0123'), SECRET, now)).toBeNull()
    expect(readPartyAccess(signPartyAccess(BOOKING_ID, exp + 3600, SECRET), SECRET, now)).toBeNull()
    for (const junk of [undefined, null, '', 'x', `${BOOKING_ID}.${exp}`, `${value}x`, value.replace('.', '..'), 'a'.repeat(500)]) {
      expect(readPartyAccess(junk, SECRET, now)).toBeNull()
    }
  })

  test('the cookie: HttpOnly, Lax, the whole site, half an hour, Secure on https', () => {
    expect(partyAccessCookie('v', true)).toEqual({
      name: 'mapl_party', value: 'v', httpOnly: true, sameSite: 'lax', secure: true, path: '/', maxAge: 1800,
    })
    expect(partyAccessCookie('v', false).secure).toBe(false)
  })

  test('hasPartyAccess reads the cookie for this booking only, and says no without a key', () => {
    env.party = signPartyAccess(BOOKING_ID, Math.floor(Date.now() / 1000) + 600, SECRET)
    expect(hasPartyAccess(BOOKING_ID)).toBe(true)
    expect(hasPartyAccess(BOOKING_ID.toUpperCase())).toBe(true)
    expect(hasPartyAccess('29a59968-82af-4587-94cc-269dac9e4bbc')).toBe(false)
    vi.stubEnv('CART_REMINDER_SECRET', '')
    vi.stubEnv('MENTIONS_SECRET', '')
    vi.stubEnv('TRIP_TIPS_SECRET', '')
    expect(hasPartyAccess(BOOKING_ID)).toBe(false)
  })
})

describe('the check (app/api/travel-party/verify)', () => {
  const right = { bookingId: BOOKING_ID, ref: REF, email: 'ana@example.com' }

  test('another site, or a browser without the link or the account, learns nothing, even with the right details', async () => {
    env.svc = fakeDb({ bookings: [rideBooking()] }).svc
    const evil = await verify(right, 'https://evil.example')
    expect(evil.status).toBe(403)
    expect(await evil.json()).toEqual({ ok: false, message: PARTY_COPY.notAllowed })
    for (const body of [right, { ...right, bookingId: '29a59968-82af-4587-94cc-269dac9e4bbc' }, { ...right, bookingId: 'nope' }]) {
      const res = await verify(body)
      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({ ok: false, message: PARTY_COPY.notAllowed })
      expect(cookieValue(res)).toBeNull()
    }
  })

  test('what was typed is checked for shape first, per field, saying nothing about any booking', async () => {
    env.svc = fakeDb({ bookings: [rideBooking()] }).svc
    const say = async (ref: unknown, email: unknown) => { const r = await verify({ bookingId: BOOKING_ID, ref, email }); return [r.status, await r.json()] }
    expect(await say('', 'ana@example.com')).toEqual([400, { ok: false, field: 'ref', message: PARTY_COPY.refMissing }])
    expect(await say('MAPL-12', 'ana@example.com')).toEqual([400, { ok: false, field: 'ref', message: PARTY_COPY.refInvalid }])
    expect(await say(REF, '  ')).toEqual([400, { ok: false, field: 'email', message: PARTY_COPY.gateEmailMissing }])
    expect(await say(REF, 'ana at example')).toEqual([400, { ok: false, field: 'email', message: PARTY_COPY.gateEmailInvalid }])
  })

  test('one refusal, word for word, whichever of the two is wrong, and no cookie', async () => {
    const f = fakeDb({ bookings: [rideBooking()] })
    env.svc = f.svc
    holdsLink()
    const bodies = [
      { ...right, ref: 'MAPL-ABCD1235' },
      { ...right, email: 'someone@example.com' },
      { ...right, ref: 'MAPL-FFFF0000', email: 'someone@example.com' },
    ]
    const answers = []
    for (const b of bodies) {
      const res = await verify(b)
      expect(res.status).toBe(403)
      expect(cookieValue(res)).toBeNull()
      answers.push(await res.json())
    }
    expect(answers).toEqual(Array(3).fill({ ok: false, message: PARTY_COPY.mismatch }))
    expect(f.db.updates).toEqual([])
  })

  test('the right two, typed any way, open the party for half an hour, and say what the page shows next', async () => {
    const f = fakeDb({ bookings: [rideBooking()], party: [member(1, { confirmation_sent_at: '2026-11-24T10:05:00Z' })] })
    env.svc = f.svc
    holdsLink()
    const res = await verify({ bookingId: BOOKING_ID.toUpperCase(), ref: ' mapl abcd1234 ', email: '  Ana@Example.COM ' })
    expect(res.status).toBe(200)
    const items = rideBooking().booking_items
    expect(await res.json()).toEqual({
      ok: true,
      message: PARTY_COPY.confirmed,
      view: {
        ref: REF, kind: 'transfer', cap: 3, lines: partyTripLines(items, true),
        members: [{ email: 'friend1@example.com', sent: true, stopped: false }],
      },
    })
    const set = res.headers.get('set-cookie') ?? ''
    expect(set).toMatch(/HttpOnly/i)
    expect(set).toMatch(/SameSite=Lax/i)
    expect(set).toMatch(/Path=\//)
    expect(set).toMatch(/Max-Age=1800/)
    expect(set).toMatch(/Secure/i)
    expect(readPartyAccess(cookieValue(res), SECRET)).toBe(BOOKING_ID)
    // Nothing written, nothing sent: the check only reads.
    expect(f.db.updates).toEqual([])
    expect(f.db.rpc).toEqual([])
    expect(sendEmailMock).not.toHaveBeenCalled()
  })

  test("and that cookie is what lets the booker add someone: the whole way, the link, the check, the add", async () => {
    const f = fakeDb({ bookings: [rideBooking()] })
    env.svc = f.svc
    holdsLink()
    const add = () => ADD(new NextRequest('https://mapltoursbahamas.com/api/travel-party', {
      method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://mapltoursbahamas.com' },
      body: JSON.stringify({ bookingId: BOOKING_ID, email: 'friend9@example.com' }),
    }))
    expect((await add()).status).toBe(401)
    env.party = cookieValue(await verify(right)) ?? ''
    const res = await add()
    expect(res.status).toBe(200)
    expect((await res.json()).message).toBe(PARTY_COPY.added('friend9@example.com'))
    expect(sendEmailMock).toHaveBeenCalledTimes(1)
  })

  test('the account signed in with the booking email types them too, and it works the same', async () => {
    env.svc = fakeDb({ bookings: [rideBooking()] }).svc
    env.user = { id: 'u1', email: 'ana@example.com', email_confirmed_at: '2026-11-01T00:00:00Z' }
    expect((await verify(right)).status).toBe(200)
    expect((await verify({ ...right, email: 'other@example.com' })).status).toBe(403)
  })

  test("the booking's state only after both match", async () => {
    for (const [status, message] of [['pending', PARTY_COPY.notPaid], ['refunded', PARTY_COPY.inactive], ['cancelled', PARTY_COPY.inactive]] as const) {
      env.svc = fakeDb({ bookings: [rideBooking({ status })] }).svc
      holdsLink()
      const wrong = await verify({ ...right, email: 'someone@example.com' })
      expect(await wrong.json()).toEqual({ ok: false, message: PARTY_COPY.mismatch })
      const res = await verify(right)
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ ok: false, message })
      expect(cookieValue(res)).toBeNull()
    }
  })

  test('too many tries: told to wait, with a way to reach us', async () => {
    env.svc = fakeDb({ bookings: [rideBooking()] }).svc
    holdsLink()
    env.limited = true
    const res = await verify(right)
    expect(res.status).toBe(429)
    expect(await res.json()).toEqual({ ok: false, message: PARTY_COPY.tooMany })
  })

  test('no signing key or a failed read: a plain failure, never a match', async () => {
    holdsLink()
    const f = fakeDb({ bookings: [rideBooking()] })
    env.svc = f.svc
    f.db.failRead = 'boom'
    expect((await verify(right)).status).toBe(500)
    f.db.failRead = null
    vi.stubEnv('CART_REMINDER_SECRET', '')
    vi.stubEnv('MENTIONS_SECRET', '')
    vi.stubEnv('TRIP_TIPS_SECRET', '')
    const res = await verify(right)
    expect(res.status).toBe(500)
    expect(cookieValue(res)).toBeNull()
  })
})

describe('what the page and the card show before and after', () => {
  const page = async () => renderToStaticMarkup(await TravelPartyPage({ searchParams: { b: BOOKING_ID } }))

  test('without the link: where to find it, and nothing about the booking', async () => {
    env.svc = fakeDb({ bookings: [rideBooking()] }).svc
    const html = await page()
    expect(html).toContain('Open this from your confirmation email.')
    expect(html).not.toContain(REF)
  })

  test('with the link only: the two fields, and not the reference, the trip, the state or anyone added', async () => {
    env.svc = fakeDb({ bookings: [rideBooking()], party: [member(1)] }).svc
    holdsLink()
    const html = await page()
    for (const s of ['Your travel party', PARTY_COPY.gateIntro, 'Booking number', 'Email you booked with', 'Open my travel party', 'autoComplete="email"'.toLowerCase()]) {
      expect(html.toLowerCase()).toContain(s.toLowerCase())
    }
    for (const s of [REF, 'Grand Hyatt Baha Mar', 'friend1@example.com', 'Their email address', 'added.']) expect(html).not.toContain(s)
    // A refunded booking looks exactly the same until the check.
    env.svc = fakeDb({ bookings: [rideBooking({ status: 'refunded' })] }).svc
    expect(await page()).toBe(html)
  })

  test('after the check in this browser: the reference, the trip and the list', async () => {
    env.svc = fakeDb({ bookings: [rideBooking()], party: [member(1)] }).svc
    holdsLink()
    env.party = signPartyAccess(BOOKING_ID, Math.floor(Date.now() / 1000) + 600, SECRET)
    const html = await page()
    for (const s of [`Booking ${REF}`, 'Their email address', 'friend1@example.com']) expect(html).toContain(s)
    expect(html).not.toContain('Email you booked with')
    // The first step reads as done, in words; the second is the one being done.
    expect(html).toContain(`Done: </span>${PARTY_COPY.stepConfirm}`)
    expect(html).toMatch(new RegExp(`aria-current="step"[^>]*>.*?${PARTY_COPY.stepAdd}`))
  })

  test('the page names the two steps and what each person gets, before anything is typed, and still nothing about the booking', async () => {
    env.svc = fakeDb({ bookings: [rideBooking()] }).svc
    holdsLink()
    const html = await page()
    expect(html).toContain(`aria-label="${PARTY_COPY.stepsLabel}"`)
    expect(html).toMatch(new RegExp(`aria-current="step"[^>]*>.*?${PARTY_COPY.stepConfirm}`))
    expect(html).toContain('MAPL-</span>')
    expect(html).toContain(PARTY_GETS.title)
    for (const item of PARTY_GETS.items) expect(html).toContain(item.head.replace('’', '’'))
    expect(html).toContain(PARTY_GETS.foot)
    for (const s of [REF, 'Grand Hyatt Baha Mar']) expect(html).not.toContain(s)
    // One h1, and the panel's heading under it.
    expect(html.match(/<h1/g)).toHaveLength(1)
    expect(html).toContain('<h2 id="tp-aside-title"')
  })

  test('the card on a confirmation page while locked: the ask, the promise and the two fields, never a list', () => {
    const html = renderToStaticMarkup(
      <TravelPartyCard bookingId={BOOKING_ID} cap={3} initial={[{ email: 'friend1@example.com', sent: true, stopped: false }]} kind="transfer" locked />,
    )
    for (const s of ['Traveling with others?', 'driver’s name, plate and WhatsApp', 'Booking number', 'Email you booked with']) expect(html).toContain(s)
    for (const s of ['friend1@example.com', 'Their email address']) expect(html).not.toContain(s)
    expect(html).toContain('role="status"')
  })
})
