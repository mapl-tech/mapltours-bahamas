import { describe, test, expect, vi } from 'vitest'
import { wallIso } from '@/lib/local-time'

/**
 * What the driver portal loads, by role (lib/driver-portal-data). A regular
 * driver's browser never receives another driver's ride, any pay, or the saved
 * drivers; a fleet manager's receives all of it. Made-up people.
 */

// Ana's landing, moved by the fleet manager on Nov 27 (local wall clock, 26 hours ahead, as soon(30) below).
const T = vi.hoisted(() => ({ landedNow: new Date(Date.now() + 26 * 3_600_000).toISOString() }))

vi.mock('@/lib/driver-access-server', () => ({ DRIVER_ROLE_COLS: 'id, name, role' }))
// Tours in the portal are a region switch (lib/region FEATURES.toursInDriverPortal): on where one partner runs the
// rides and the tours, as here, off where the tours are another company's. Both states stay covered; the last block
// pins this site's.
const F = vi.hoisted(() => ({ features: { couponPopup: false, toursInDriverPortal: true } }))
vi.mock('@/lib/region', async (orig) => ({ ...(await orig<typeof import('@/lib/region')>()), FEATURES: F.features }))
vi.mock('@/lib/dispatch-change-server', () => ({
  changeLog: async (_svc: unknown, ids: string[]) => ({
    last: Object.fromEntries(ids.map((id) => [id, { text: 'changed', changeId: 'c' }])),
    legEdits: { 'r-marcus': { arrival: { by: 'Lee Grant', savedAt: '2026-11-27T15:00:00Z', to: T.landedNow } } },
  }),
}))

import { loadPortal } from '@/lib/driver-portal-data'

const HOUR = 3_600_000
/**
 * A stored time `h` hours from now: Nassau's wall clock, as checkout stores it. "Now" is read once, so a ride's pickup
 * and the pickup it was booked with are the same time: read at each call, a millisecond between the two made the
 * pickup read as changed, and this spec failed now and then.
 */
const START = Date.now()
const soon = (h: number) => wallIso(START + h * HOUR)

type Row = Record<string, unknown>
const bookings: Row[] = [
  { id: 'r-marcus', booking_type: 'transfer', status: 'paid', first_name: 'Ana', last_name: 'B', phone: null, subtotal: 100, special_requests: null, dispatch: { paid_first: 'x' }, driver_name: 'Marcus Rolle', driver_vehicle: 'Toyota HiAce, silver', driver_plate: 'TN 234', booking_items: [{ item_type: 'transfer', hotel: 'Seaview Resort', trip_type: 'one_way', passengers: 2, arrival_at: T.landedNow, arrival_booked_at: soon(29) }] },
  { id: 'r-marcus-2', booking_type: 'transfer', status: 'paid', first_name: 'Cy', last_name: 'D', phone: null, subtotal: 80, special_requests: null, dispatch: {}, driver_name: ' marcus rolle ', driver_vehicle: null, driver_plate: null, booking_items: [{ item_type: 'transfer', hotel: 'Hilltop Villa', trip_type: 'one_way', passengers: 1, departure_at: soon(60), departure_flight_at: soon(63.5), departure_pickup_calculated_at: soon(60), departure_pickup_booked_at: soon(60) }] },
  { id: 'r-marcusne', booking_type: 'transfer', status: 'paid', first_name: 'Eve', last_name: 'F', phone: null, subtotal: 90, special_requests: null, dispatch: {}, driver_name: 'Marcus Rollee', driver_vehicle: null, driver_plate: null, booking_items: [{ item_type: 'transfer', hotel: 'Bay Inn', trip_type: 'one_way', passengers: 1, arrival_at: soon(40) }] },
  { id: 'r-ann', booking_type: 'transfer', status: 'paid', first_name: 'Gil', last_name: 'H', phone: null, subtotal: 70, special_requests: null, dispatch: {}, driver_name: 'Ann Lee', driver_vehicle: null, driver_plate: null, booking_items: [{ item_type: 'transfer', hotel: 'Cove Hotel', trip_type: 'one_way', passengers: 3, arrival_at: soon(20) }] },
  { id: 't-marcus', booking_type: 'tour', status: 'paid', first_name: 'Ida', last_name: 'J', phone: null, special_requests: null, pickup: 'Seaview Resort', pickup_time: '08:30', driver_name: 'Marcus Rolle', driver_vehicle: 'Toyota HiAce, silver', driver_plate: 'TN 234', booking_items: [{ title: 'Nassau Sightseeing Tour', destination: 'Nassau', date: '2026-12-02', travelers: 2 }] },
  { id: 't-none', booking_type: 'tour', status: 'paid', first_name: 'Kay', last_name: 'L', phone: null, special_requests: null, pickup: null, pickup_time: null, driver_name: null, booking_items: [{ title: 'Private Driver for Half a Day', destination: 'Nassau', date: '2026-12-03', travelers: 1 }] },
]
const drivers: Row[] = [{ id: 'd1', name: 'Marcus Rolle', role: 'driver', active: true }, { id: 'd2', name: 'Lee Grant', role: 'fleet_manager', active: true }]

function svc() {
  const reads: string[] = []
  const from = (table: string) => {
    const filters: Array<(r: Row) => boolean> = []
    const api: Record<string, unknown> = {}
    api.select = (cols: string) => { reads.push(`${table}:${cols}`); return api }
    api.eq = (k: string, v: unknown) => { filters.push((r) => r[k] === v); return api }
    api.or = () => api
    api.order = () => api
    api.limit = () => api
    api.ilike = (k: string, v: string) => {
      const re = new RegExp(`^${v.replace(/\\(.)/g, '$1').replace(/[.*+?^${}()|[\]]/g, '\\$&').replace(/%/g, '.*')}$`, 'i')
      filters.push((r) => re.test(String(r[k] ?? '')))
      return api
    }
    api.then = (ok: (v: unknown) => unknown) => Promise.resolve({ data: structuredClone((table === 'drivers' ? drivers : bookings).filter((r) => filters.every((f) => f(r)))), error: null }).then(ok)
    return api
  }
  return { svc: { from }, reads }
}

describe('a regular driver', () => {
  test('gets only the rides and tours that name them, exactly, and no pay', async () => {
    const { svc: s, reads } = svc()
    const d = await loadPortal(s, { role: 'driver', driver: { id: 'd1', name: 'Marcus Rolle' } as never })
    expect(d.trips.map((t) => t.id).sort()).toEqual(['r-marcus', 'r-marcus-2'])
    expect(d.tours.map((t) => t.id)).toEqual(['t-marcus'])
    for (const t of d.trips) {
      expect(t.payoutTotal).toBe(0)
      expect(t.payoutLegs).toEqual([])
    }
    expect(JSON.stringify(d)).not.toMatch(/"amount"|paid_first|"subtotal"/)
    // The record of a ride's times is the fleet manager's: never built for a driver.
    for (const t of d.trips) expect('times' in t).toBe(false)
    expect(JSON.stringify(d)).not.toMatch(/Flight departs|Pickup we set|Landing booked|Lee Grant/)
    expect(d.drivers).toBe(null)
    expect(d.changes).toBe(null)
    // The saved drivers are never even read for them.
    expect(reads.some((r) => r.startsWith('drivers:'))).toBe(false)
  })

  test('a regular driver with no saved row sees nothing at all', async () => {
    const d = await loadPortal(svc().svc, { role: 'driver', driver: null })
    expect(d).toEqual({ trips: [], tours: [], drivers: null, changes: null, incomplete: false })
  })

  test('a name with LIKE characters matches only itself', async () => {
    const d = await loadPortal(svc().svc, { role: 'driver', driver: { id: 'dx', name: 'Marcus%' } as never })
    expect(d.trips).toEqual([])
  })
})

describe('a fleet manager', () => {
  test('gets every ride and tour, with pay, the drivers and the last changes', async () => {
    const d = await loadPortal(svc().svc, { role: 'fleet_manager', driver: null })
    expect(d.trips).toHaveLength(4)
    expect(d.tours).toHaveLength(2)
    expect(d.trips.find((t) => t.id === 'r-marcus')!.payoutTotal).toBe(100)
    expect(d.trips.find((t) => t.id === 'r-marcus')!.driver).toEqual({ name: 'Marcus Rolle', vehicle: 'silver Toyota HiAce', plate: 'TN 234' })
    expect(d.tours.find((t) => t.id === 't-marcus')).toMatchObject({ pickup: 'Seaview Resort', pickupTime: '08:30' })
    expect(d.tours.find((t) => t.id === 't-none')).toMatchObject({ pickup: null, pickupTime: null, driver: null })
    expect(d.drivers!.map((x) => [x.name, x.role])).toEqual([['Marcus Rolle', 'driver'], ['Lee Grant', 'fleet_manager']])
    expect(Object.keys(d.changes!)).toHaveLength(6)
  })

  test("each ride carries its times as booked and as changed, with who changed them (migration 046)", async () => {
    const d = await loadPortal(svc().svc, { role: 'fleet_manager', driver: null })
    const ana = d.trips.find((t) => t.id === 'r-marcus')!
    expect(ana.times!.departure).toEqual([])
    expect(ana.times!.arrival.map((l) => l.tone)).toEqual(['plain', 'changed'])
    expect(ana.times!.arrival[0].text).toMatch(/^Landing booked: .+ \(from the guest\)$/)
    expect(ana.times!.arrival[1].text).toMatch(/^Landing now .+, changed by Lee Grant, Nov 27$/)
    const cy = d.trips.find((t) => t.id === 'r-marcus-2')!
    expect(cy.times!.arrival).toEqual([])
    expect(cy.times!.departure).toHaveLength(2)
    expect(cy.times!.departure[0].text).toMatch(/^Flight departs .+ \(from the guest\)$/)
    expect(cy.times!.departure[1].text).toMatch(/^Pickup we set: /)
    // A ride booked before 046, or never changed and booked with no flight time: nothing beyond the card's own time.
    expect(d.trips.find((t) => t.id === 'r-ann')!.times).toEqual({ arrival: [], departure: [] })
  })
})

describe('the switch off: the portal is the ride partner\'s, and tours are another company\'s', () => {
  test('no tour is read or shown, for a fleet manager or a driver; rides are unchanged', async () => {
    F.features.toursInDriverPortal = false
    try {
      const fleet = svc()
      const d = await loadPortal(fleet.svc, { role: 'fleet_manager', driver: null })
      expect(d.tours).toEqual([])
      expect(d.trips).toHaveLength(4)
      // The tour query is never sent, so not one tour guest's name reaches the partner's browser.
      expect(fleet.reads.filter((r) => r.startsWith('bookings:'))).toHaveLength(1)
      expect(JSON.stringify(d)).not.toMatch(/Sightseeing|Half a Day|Ida|Kay/)
      const driver = await loadPortal(svc().svc, { role: 'driver', driver: { id: 'd1', name: 'Marcus Rolle' } as never })
      expect(driver.tours).toEqual([])
      expect(driver.trips.map((t) => t.id).sort()).toEqual(['r-marcus', 'r-marcus-2'])
    } finally {
      F.features.toursInDriverPortal = true
    }
  })

  test('the real switch is on here: one partner runs the rides and the tours', async () => {
    const real = await vi.importActual<typeof import('@/lib/region')>('@/lib/region')
    expect(real.FEATURES.toursInDriverPortal).toBe(true)
  })
})
