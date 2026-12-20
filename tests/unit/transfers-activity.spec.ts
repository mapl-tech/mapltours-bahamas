import { describe, test, expect, vi } from 'vitest'

/**
 * The public "Latest booking" line on /transfers (app/api/transfers/activity)
 * names only a hotel on the rate card. A ride to a guest's own place stores
 * that place (a villa, a house) as its hotel (lib/unlisted-place), and this
 * line must never print where a guest is staying.
 */

const last = vi.hoisted(() => ({ hotel: 'Breezes Resort & Spa Bahamas' as string | undefined }))

vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: () => {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      Object.assign(chain, {
        select: self, eq: self, gte: self, order: self, limit: self,
        maybeSingle: async () => ({ data: { paid_at: new Date(Date.now() - 30 * 60_000).toISOString(), booking_items: [{ hotel: last.hotel, trip_type: 'round_trip' }] } }),
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ count: 3 }).then(ok),
      })
      return chain
    },
  }),
}))

import { GET } from '@/app/api/transfers/activity/route'

describe('GET /api/transfers/activity', () => {
  test('a listed hotel is named', async () => {
    last.hotel = 'Breezes Resort & Spa Bahamas'
    const body = await (await GET()).json()
    expect(body.lastHotel).toBe('Breezes Resort & Spa Bahamas')
    expect(body.lastTrip).toBe('round trip')
    expect(body.count24h).toBe(3)
  })

  test("a guest's own place is never named, and the rest of the line stands", async () => {
    last.hotel = 'Villa Serenity, West Bay Street, Nassau'
    const body = await (await GET()).json()
    expect(body.lastHotel).toBeNull()
    expect(JSON.stringify(body)).not.toContain('Villa Serenity')
    expect(body.lastAgoMin).toBe(30)
  })
})
