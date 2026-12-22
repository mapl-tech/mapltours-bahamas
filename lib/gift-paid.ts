import 'server-only'
import type { createServiceClient } from '@/lib/supabase/service'
import { defaultDriverColumns } from '@/lib/default-driver'
import { announceNow } from '@/lib/email/announce'
import type { BookingItemRow, BookingRow } from '@/lib/email/booking'
import { addSettledBookingToOpsCalendar } from '@/lib/ops-calendar'
import { readTwice } from '@/lib/read-twice'

/**
 * What a booking is owed once a gift card has paid for all of it: its driver, both emails, and its place on the office's
 * calendar.
 *
 * A card payment is finished by Stripe's webhook. A gift card alone makes no payment and no message, so the checkout
 * that settled it does all of this itself, in the time its request has left. Each checkout held a copy, and each read the
 * booking's lines without looking at whether the database had answered: with that one read failed, the guest's
 * confirmation said "0 experiences" and the partner's alert named no trip at all (Dec 21 2026).
 *
 * It never throws and never changes the answer: the trip is paid. Whatever could not be read or sent is left to the job
 * that finishes things (lib/unfinished), which finds the booking within a quarter of an hour because nothing is marked as
 * sent until it is.
 */
export async function finishGiftPaid(
  supabase: ReturnType<typeof createServiceClient>,
  bookingId: string,
  /** When the request began: it may be ended ten seconds after (lib/email/announce). */
  startedAt: number,
  log: string,
): Promise<void> {
  try {
    // The row and its lines in one read, as the job reads them: the same email whoever sends it.
    const { data, error } = await readTwice(() => supabase.from('bookings').select('*, booking_items(*)').eq('id', bookingId).maybeSingle())
    const { booking_items: items, ...booking } = (data ?? {}) as unknown as BookingRow & { booking_items: BookingItemRow[] | null }
    if (error || !data || !items?.length) {
      console.error(log, 'CRITICAL: paid by gift card and could not be read back, its emails are left to the job that finishes things', { booking: bookingId, error: error?.message ?? (data ? 'no lines' : 'no such booking') })
      return
    }

    // The webhook gives a paid ride its default driver, and never sees this one. The driver's details as saved now
    // (lib/default-driver); none configured, and the ride waits for dispatch to name somebody. Never over a real one.
    if (booking.booking_type === 'transfer' && !booking.driver_name && !booking.driver_phone) {
      const defaults = await defaultDriverColumns(supabase)
      if (defaults) {
        const { error: driverErr } = await supabase.from('bookings').update(defaults)
          .eq('id', bookingId).is('driver_name', null).is('driver_phone', null).eq('status', 'paid')
        if (driverErr) console.warn(log, 'default driver assign failed', driverErr.message)
        else Object.assign(booking, defaults)
      }
    }

    // Side by side: the calendar may take three seconds of the same ten, and it never throws.
    const [{ traveler, operator }] = await Promise.all([
      announceNow(supabase, booking, items, startedAt),
      addSettledBookingToOpsCalendar(booking as never, items as never, log),
    ])
    if (!traveler.ok || !operator.ok) {
      console.error(log, 'CRITICAL: gift-covered booking emails undelivered', {
        booking: bookingId,
        traveler: traveler.ok ? 'sent' : traveler.reason,
        operator: operator.ok ? 'sent' : operator.reason,
      })
    }
  } catch (err) {
    console.error(log, 'CRITICAL: paid by gift card and not finished, its emails are left to the job that finishes things', { booking: bookingId, error: err instanceof Error ? err.message : String(err) })
  }
}
