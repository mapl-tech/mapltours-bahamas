import type { createServiceClient } from '@/lib/supabase/service'

/**
 * Atomically CLAIM one email channel on a booking before sending.
 *
 * `.is(column, null)` is the concurrency gate: of two duplicate deliveries
 * (a retried Stripe webhook, a double-clicked cancel) only one matches a row
 * and proceeds to send. The loser sees zero rows and skips silently.
 *
 * Extracted from the Stripe webhook so the cancellation path reuses the same
 * proven mechanism rather than reimplementing check-then-act, which under
 * concurrency sends twice.
 *
 * THREE outcomes, not two, because two of them used to wear the same boolean.
 * 'lost' means another delivery holds the claim, which is success: the email
 * is being sent, just not by us. 'error' means the database never answered,
 * which is failure: nobody holds the claim and nobody is sending anything.
 * Collapsing both into `false` meant a transient Supabase blip during a
 * webhook was read as "the other retry won" and acknowledged to Stripe with a
 * 200, so the confirmation for a PAID booking was dropped, permanently, with
 * every log line looking routine.
 */

type ServiceClient = ReturnType<typeof createServiceClient>

export type ClaimOutcome = 'claimed' | 'lost' | 'error'

export async function claimEmailChannel(
  supabase: ServiceClient,
  bookingId: string,
  column: string,
  // Gift cards claim their delivery on gift_cards.delivered_at, not on a
  // booking. This was hardcoded to 'bookings', so the gift claim updated the
  // wrong table with an id that matched nothing, always returned false, and
  // the recipient's card was never emailed.
  table: 'bookings' | 'gift_cards' = 'bookings',
  /** `at` is the mark itself, for whoever may have to take it off again. */
  opts?: { requireStatus?: string; at?: string },
): Promise<ClaimOutcome> {
  let q = supabase
    .from(table)
    .update({ [column]: opts?.at ?? new Date().toISOString() })
    .eq('id', bookingId)
    .is(column, null)
  // The paid path must never claim a channel for a booking that stopped
  // being paid between its read and this write (a refund racing the
  // handler, caught by adversarial review). The cancellation path runs
  // against non-paid rows, so the guard is opt-in.
  if (opts?.requireStatus) q = q.eq('status', opts.requireStatus)
  const { data, error } = await q.select('id')
  if (error) {
    console.error('[email-claim] claim ERRORED, nobody holds this channel', {
      table, bookingId, column, error: error.message,
    })
    return 'error'
  }
  return (data?.length ?? 0) > 0 ? 'claimed' : 'lost'
}

/**
 * Hand the channel back after a failed send, so a retry can try again. Only the mark this caller made (`at`): the job
 * that finishes things may have found it old, sent the email itself and marked that, and a request that had hung then
 * took the job's mark off (Dec 21 2026, with the job racing everybody).
 */
export async function releaseEmailChannel(
  supabase: ServiceClient,
  bookingId: string,
  column: string,
  table: 'bookings' | 'gift_cards' = 'bookings',
  at?: string,
): Promise<void> {
  const off = supabase.from(table).update({ [column]: null }).eq('id', bookingId)
  await (at ? off.eq(column, at) : off)
}

/** No request is still in the middle of sending its own by then. */
export const STILL_SENDING_MS = 5 * 60_000
/** Resend drops a repeat of the same email for 24 hours. Past that a second one could arrive, so an older mark is taken at its word. */
export const REPEAT_IS_SAFE_MS = 20 * 3_600_000

/**
 * What a mark says about its email: it `went`, it `never` went (the mark is off again, and the caller sends it), or
 * nobody can say yet.
 *
 * The claim above is made before the send, so a request that stopped in between, or whose claim landed while its answer
 * was lost, left the mark and no email. The guest, or the partner who drives, was never told, and the desk said "Sent"
 * (Dec 21 2026, with each call failed in turn). A send that went leaves its proof under its name (lib/email/send), so a
 * mark some minutes old with none is one that did not. Asked for again it is the same message under the same name: had
 * it gone after all, Resend drops the repeat.
 *
 * `unsure` is a mark with no proof whose request may still be sending it, or a record that could not be read. It is not
 * `went`: a refund pressed again a second after it was cut off took the mark at its word and was filed as finished.
 */
export async function whatBecameOf(
  supabase: ServiceClient,
  email: { name: string; id: string; column: string; markedAt: string; table?: 'bookings' | 'gift_cards'; now?: number },
): Promise<'went' | 'never' | 'unsure'> {
  const age = (email.now ?? Date.now()) - Date.parse(email.markedAt)
  if (!(age < REPEAT_IS_SAFE_MS)) return 'went'
  const { data: proof, error } = await supabase.from('sent_emails').select('name').eq('name', email.name).maybeSingle()
  if (error) return 'unsure'
  if (proof) return 'went'
  if (!(age > STILL_SENDING_MS)) return 'unsure'
  // Only the mark that was read: another request may have taken it over already.
  const { data: taken } = await supabase
    .from(email.table ?? 'bookings')
    .update({ [email.column]: null })
    .eq('id', email.id)
    .eq(email.column, email.markedAt)
    .select('id')
  if (!taken?.length) return 'unsure'
  console.warn('[email-claim] marked as sent with nothing to show for it, sending it now', { name: email.name, markedAt: email.markedAt })
  return 'never'
}
