/**
 * Whether an address is nobody's booking: a made-up guest, one of Resend's test inboxes, or somebody who tests the site
 * with an address of their own. Those are named in TEST_EMAILS (comma-separated: a whole address, or "@domain.com" for
 * everyone at it) and never typed here, because this file may be public.
 *
 * They never reach HubSpot, Resend's contacts, the trip tips or the weekly numbers (lib/booking-sync, lib/trip-tips,
 * lib/weekly-report); their rows are stamped as skipped, so they leave each queue.
 */
const MADE_UP = /@example\.com$|[@.]resend\.dev$/i

export function isTestAddress(email: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  const e = (email ?? '').trim().toLowerCase()
  if (!e) return false
  if (MADE_UP.test(e)) return true
  return (env.TEST_EMAILS ?? '').split(',').map((x) => x.trim().toLowerCase()).filter((x) => x.includes('@'))
    .some((x) => (x.startsWith('@') ? e.endsWith(x) : e === x))
}
