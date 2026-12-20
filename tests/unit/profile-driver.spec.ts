import { describe, expect, test, vi, beforeEach } from 'vitest'

/**
 * The driver on a guest's own account page. The page and the emails promise the driver's details "by email and here", but
 * the route waited for two steps ticked by hand on the dispatch desk, and the desk now counts both as done by themselves:
 * no guest ever saw their driver. The name, vehicle and plate show once all four details are on the booking; the driver's
 * own number only once an email or a message has given it to the guest, never ahead of it.
 */
const state = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>>, rpc: [] as Array<Record<string, unknown>>, booking: null as Record<string, unknown> | null }))

vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'u1', email: 'ada@example.com', email_confirmed_at: '2026-01-01T00:00:00Z' } } }) } }),
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    rpc: async (_fn: string, args: Record<string, unknown>) => { state.rpc.push(args); return { data: [], error: null } },
    from: (table: string) => {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      const one = async () => ({ data: table === 'admins' ? { user_id: 'u1' } : state.booking, error: null })
      Object.assign(chain, {
        select: self, in: self, order: self, limit: self, or: self, eq: self, update: self, is: self, maybeSingle: one, single: one,
        then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: state.rows, error: null }).then(resolve),
      })
      return chain
    },
  }),
}))
vi.mock('@/lib/email/send', () => ({ sendEmail: async () => ({ ok: true }) }))
vi.mock('@/lib/email/driver-paid', () => ({ notifyDriverPaid: async () => null }))

import { GET } from '../../app/api/profile/bookings/route'
import { POST } from '../../app/api/admin/dispatch/route'
import { CONFIRMED_DRIVER_KEY, dayOfNoDriverKey } from '../../lib/dispatch'
import { toldBefore } from '../../lib/driver-update'

const ID = '3f2a9c10-0000-4000-8000-000000000001'
const DRIVER = { driver_name: 'Marcus Rolle', driver_phone: '+1 242 555 0100', driver_vehicle: 'Toyota HiAce, silver', driver_plate: 'TN 123' }
const ride = (over: Record<string, unknown> = {}) => ({
  id: ID, created_at: '2026-12-01T12:00:00Z', paid_at: '2026-12-01T12:00:00Z', total_paid: 53, status: 'paid', booking_type: 'transfer',
  email: 'ada@example.com', user_id: 'u1', dispatch: {}, driver_name: null, driver_phone: null, driver_vehicle: null, driver_plate: null,
  booking_items: [{ item_type: 'transfer', hotel: 'Grand Hyatt Baha Mar', airport: 'NAS', zone: 'NAS:cable-beach', trip_type: 'round_trip', passengers: 2, arrival_at: '2027-01-10T15:00:00+00:00', departure_at: '2027-01-17T11:00:00+00:00' }],
  ...over,
})
const shown = async (row: Record<string, unknown>) => { state.rows = [row]; return ((await (await GET()).json()) as { data: Array<{ driver: unknown }> }).data[0].driver }

beforeEach(() => { state.rows = []; state.rpc = []; state.booking = null })

describe('the driver a guest sees on their account page', () => {
  test('nobody, until all four details are on the booking', async () => {
    expect(await shown(ride())).toBeNull()
    for (const missing of Object.keys(DRIVER)) expect(await shown(ride({ ...DRIVER, [missing]: null })), missing).toBeNull()
  })

  test('then the name, the vehicle and the plate, with no hand ticking anything; the number waits for the email that gives it', async () => {
    const before = { name: 'Marcus Rolle', vehicle: 'Toyota HiAce, silver', plate: 'TN 123', phone: null }
    expect(await shown(ride(DRIVER))).toEqual(before)
    // A day-of email that named nobody gave the guest no number either.
    expect(await shown(ride({ ...DRIVER, dispatch: { dayof_arrival_sent: 'x', [dayOfNoDriverKey('arrival')]: 'x' } }))).toEqual(before)
    for (const given of [{ dayof_arrival_sent: 'x' }, { driver_update_arrival_sent: 'x' }, { driver_update_departure_sent: 'x' }, { customer_confirmed: 'x', [CONFIRMED_DRIVER_KEY]: 'Marcus Rolle' }]) {
      expect(await shown(ride({ ...DRIVER, dispatch: given })), JSON.stringify(given)).toEqual({ ...before, phone: '+1 242 555 0100' })
    }
  })
})

describe('the confirmation sent by hand', () => {
  const tick = async (booking: Record<string, unknown>, done = true) => {
    state.booking = booking
    state.rpc = []
    const res = await POST(new Request('http://localhost/api/admin/dispatch', { method: 'POST', body: JSON.stringify({ bookingId: ID, step: 'customer_confirmed', done }) }) as never)
    expect(res.status).toBe(200)
    return state.rpc[0]
  }

  test('is recorded with whoever it named, so a later update knows whether it replaces a driver or introduces one', async () => {
    expect(await tick(ride(DRIVER))).toMatchObject({ p_patch: { customer_confirmed: expect.any(String), [CONFIRMED_DRIVER_KEY]: 'Marcus Rolle' } })
    const none = await tick(ride())
    expect(none).toMatchObject({ p_remove: [CONFIRMED_DRIVER_KEY] })
    expect(Object.keys(none.p_patch as object)).toEqual(['customer_confirmed'])
    expect(await tick(ride(DRIVER), false)).toEqual({ p_booking_id: ID, p_remove: ['customer_confirmed', CONFIRMED_DRIVER_KEY] })

    expect(toldBefore(ride({ ...DRIVER, dispatch: { customer_confirmed: 'x' } }) as never, 'arrival')).toBe(false)
    expect(toldBefore(ride({ ...DRIVER, dispatch: { customer_confirmed: 'x', [CONFIRMED_DRIVER_KEY]: 'Marcus Rolle' } }) as never, 'arrival')).toBe(true)
  })
})
