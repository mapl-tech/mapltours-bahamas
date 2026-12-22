import { describe, expect, test } from 'vitest'
import { replaceBookingItems, withoutColumnsFrom046 } from '@/lib/booking-items'

/**
 * The legacy fallback (no order_lines in the database) inserts the
 * rows as they are, so a key with no column would fail the checkout. Only the
 * columns migration 046 adds can be missing there (046 creates the RPC too),
 * and they are left out. Both RPCs ignore keys they do not declare.
 */
describe('replaceBookingItems without the RPC', () => {
  const row = { booking_id: 'b1', item_type: 'transfer', departure_at: '2027-06-20T11:00:00.000Z', departure_flight_at: '2027-06-20T14:30:00.000Z', departure_pickup_calculated_at: '2027-06-20T11:00:00.000Z' }

  test('the rows reach the raw insert without the 046 columns, and nothing else changes', async () => {
    const inserted: unknown[] = []
    const supabase = {
      rpc: async () => ({ error: { code: 'PGRST202', message: 'no such function' } }),
      from: () => ({
        delete: () => ({ eq: async () => ({ error: null }) }),
        insert: async (rows: unknown[]) => { inserted.push(...rows); return { error: null } },
      }),
    }
    const out = await replaceBookingItems(supabase as never, 'b1', [row])
    expect(out).toEqual({ error: null })
    expect(inserted).toEqual([{ booking_id: 'b1', item_type: 'transfer', departure_at: '2027-06-20T11:00:00.000Z' }])
  })

  test('the RPC is handed the rows untouched', async () => {
    const calls: unknown[] = []
    const supabase = { rpc: async (_n: string, args: unknown) => { calls.push(args); return { error: null } } }
    expect(await replaceBookingItems(supabase as never, 'b1', [row], 'a1')).toEqual({ error: null })
    await replaceBookingItems(supabase as never, 'b1', [row])
    expect(calls).toEqual([{ p_booking: 'b1', p_attempt: 'a1', p_items: [row] }, { p_booking: 'b1', p_attempt: null, p_items: [row] }])
  })

  test.each(['closed', 'not_pending'] as const)('%s: nothing was written, and the caller is told why', async (said) => {
    const supabase = { rpc: async () => ({ data: said, error: null }) }
    expect(await replaceBookingItems(supabase as never, 'b1', [row], 'a1')).toEqual({ error: null, refused: said })
  })

  test('withoutColumnsFrom046 strips exactly the four', () => {
    expect(withoutColumnsFrom046([{ a: 1, departure_flight_at: 'x', departure_pickup_calculated_at: 'y', departure_pickup_booked_at: 'z', arrival_booked_at: 'w' }])).toEqual([{ a: 1 }])
  })
})

describe('a place not on the rate card (migration 047) without the RPC', () => {
  test('the 047 columns are left out of the raw insert too, and the place still names the ride', () => {
    const rows = [{ booking_id: 'b1', item_type: 'transfer', hotel: 'Villa Serenity, West Bay Street, Nassau', place_id: 'ChIJvillaPlaceId001', priced_as: 'compass-point-beach-resort', place_distance_m: 330 }]
    expect(withoutColumnsFrom046(rows)).toEqual([{ booking_id: 'b1', item_type: 'transfer', hotel: 'Villa Serenity, West Bay Street, Nassau' }])
  })
})
