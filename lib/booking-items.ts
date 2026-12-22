import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Atomically replace a booking's line items.
 *
 * The reuse path in both checkout routes refreshes a pending booking's items
 * when the same cart is re-POSTed. Done as two auto-committed statements
 * (DELETE then INSERT), concurrent same-cart requests can interleave and
 * leave doubled or zero item rows under a still-payable PaymentIntent
 * (audit findings, 2026-08-22). Migration 025's replace_booking_items RPC
 * collapses both into one transaction, and migration 048 has it lock the
 * booking first: without the lock two overlapping replacements still doubled
 * the lines (measured Dec 21 2026). It is asked through 049's order_lines,
 * which first looks at whose request this is.
 *
 * Deploy-ahead-of-migration doctrine (see lib/checkout-schema.ts): if the
 * function does not exist in the live schema yet, degrade to the legacy
 * two-statement path — racy, but exactly as racy as the code being replaced,
 * so shipping this is safe in either order. PostgREST reports the missing
 * function as PGRST202; Postgres itself as 42883.
 */
/**
 * Keys a ride item may carry that only migration 046 has columns for (the
 * flight home as the guest gave it, lib/ride-times). Both RPCs read only the
 * columns they declare, so 025's simply ignores them; the raw insert below
 * would fail on them instead. The fallback runs only when no RPC exists, and
 * 046 creates one, so these columns cannot exist there: they are left out.
 */
const COLUMNS_FROM_046 = ['departure_flight_at', 'departure_pickup_calculated_at', 'departure_pickup_booked_at', 'arrival_booked_at']
/**
 * A place not on the rate card (migration 047): its Google id, the hotel it
 * was priced as, the distance. Same reasoning: 046's RPC ignores them, the
 * raw insert would fail on them, and 047 creates its own RPC.
 */
const COLUMNS_FROM_047 = ['place_id', 'priced_as', 'place_distance_m']

/**
 * Why nothing was written: `closed`, the page has moved on from the request that asked, and one that woke late put the old
 * flight number back on a corrected ride; `not_pending`, the booking no longer waits to be paid.
 */
export type LinesRefused = 'closed' | 'not_pending'

export function withoutColumnsFrom046(rows: Record<string, unknown>[]): Record<string, unknown>[] {
  return rows.map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !COLUMNS_FROM_046.includes(k) && !COLUMNS_FROM_047.includes(k))))
}

export async function replaceBookingItems(
  supabase: SupabaseClient,
  bookingId: string,
  rows: Record<string, unknown>[],
  /** The page's name for the request that asks (lib/open-order). */
  attempt: string | null = null,
): Promise<{ error: string | null; refused?: LinesRefused }> {
  const { data, error } = await supabase.rpc('order_lines', {
    p_booking: bookingId,
    p_attempt: attempt,
    p_items: rows,
  })
  if (!error) return data === 'closed' || data === 'not_pending' ? { error: null, refused: data } : { error: null }

  if (error.code === 'PGRST202' || error.code === '42883') {
    console.warn(
      '[booking-items] order_lines RPC missing (migration 049 not applied); using legacy two-statement fallback',
    )
    const del = await supabase.from('booking_items').delete().eq('booking_id', bookingId)
    if (del.error) return { error: del.error.message }
    const ins = await supabase.from('booking_items').insert(withoutColumnsFrom046(rows))
    if (ins.error) return { error: ins.error.message }
    return { error: null }
  }

  return { error: error.message }
}
