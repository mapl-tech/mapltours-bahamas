import 'server-only'
import type { createServiceClient } from '@/lib/supabase/service'
import { maybeSendOperatorAlert, maybeSendTravelerConfirmation, type EmailResult } from './booking'

/**
 * Telling the guest and the partner about a paid booking, where Stripe's webhook does not.
 *
 * A card payment is announced by the webhook, and Stripe repeats its message for three days until both emails have
 * gone. A trip a gift card paid for in full has no payment and no message: it is announced inside the checkout request
 * and nowhere else. With the mail server down for those few seconds the booking was paid, and neither the guest nor
 * the partner ever heard of it (reproduced Dec 21 2026, with every scheduled job run an hour later).
 *
 * So the checkout tries inside the time it has, and the job that finishes things sends whatever is still owed
 * (lib/unfinished). Each email is claimed before it goes, only for a booking that is still paid (lib/email/booking).
 */

type Db = ReturnType<typeof createServiceClient>
type Booking = Parameters<typeof maybeSendTravelerConfirmation>[1]
type Items = Parameters<typeof maybeSendTravelerConfirmation>[2]

export interface Announced { traveler: EmailResult; operator: EmailResult }

/**
 * Netlify was measured to end a request at 10 seconds (its documentation says 60 now, read Dec 21 2026; a guest waits for
 * neither), and an email cut off half-way is marked as sent and never goes. A round takes 3.5 at most
 * (lib/email/confirmation-send), so none starts after 5.5 and the answer has a second to get out.
 */
export const LAST_ROUND_STARTS_MS = 5_500

/** Both emails side by side: one after the other, two stalled sends alone could outlast the request. */
export async function announceOnce(supabase: Db, booking: Booking, items: Items): Promise<Announced> {
  const [traveler, operator] = await Promise.all([
    maybeSendTravelerConfirmation(supabase, booking, items),
    maybeSendOperatorAlert(supabase, booking, items),
  ])
  return { traveler, operator }
}

/** From inside the checkout that settled the booking: up to three rounds, for as long as there is time. `startedAt` is when the request began. */
export async function announceNow(supabase: Db, booking: Booking, items: Items, startedAt: number): Promise<Announced> {
  for (let attempt = 0; ; attempt++) {
    const out = await announceOnce(supabase, booking, items)
    const again = (!out.traveler.ok && out.traveler.retryable) || (!out.operator.ok && out.operator.retryable)
    const wait = 1_000 * (attempt + 1)
    if (!again || attempt >= 2 || Date.now() - startedAt + wait > LAST_ROUND_STARTS_MS) return out
    await new Promise((r) => setTimeout(r, wait))
  }
}
