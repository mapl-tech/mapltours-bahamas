import { notThisHour } from '../lib/nassau-clock.mjs'

/**
 * Daily at 11:00 in Nassau (netlify/lib/nassau-clock), after the payouts at 09:30 and
 * 09:45: the referral partners' weekly news (Mondays, only when there is
 * some) and monthly statement (the 1st, caught up to the 7th, only when there
 * is something to report). app/api/referrals/digests/route.ts runs it and
 * lib/referrals/digest has the rules. Built Dec 3 2026.
 *
 * Inert until launch: unless REFERRAL_DIGESTS_ENABLED is exactly '1' this
 * function does not even call the route (a dry run is asked for by hand:
 * `curl -H "Authorization: Bearer $CRON_SECRET" "https://mapltoursbahamas.com/api/referrals/digests?dry=1&kind=weekly"`).
 * The route keeps its own gate as well. The log line is counts only, never a
 * name or an address. Repeated runs are harmless: each send is recorded in
 * referral_events and carries a Resend key per partner and day or month.
 */
/** The hour in Nassau this job runs at (the schedule below names both UTC hours it can be). */
export const HOUR = 11

export default async () => {
  const skip = notThisHour('referral-digests-cron', HOUR)
  if (skip) return skip
  if (process.env.REFERRAL_DIGESTS_ENABLED !== '1') {
    console.log('[referral-digests-cron] referral digests are not switched on (REFERRAL_DIGESTS_ENABLED); nothing run')
    return new Response(JSON.stringify({ skipped: 'not enabled' }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const base = process.env.URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://mapltoursbahamas.com'
  const secret = process.env.CRON_SECRET
  if (!secret) {
    console.error('[referral-digests-cron] CRON_SECRET not set')
    return new Response(JSON.stringify({ error: 'CRON_SECRET not set' }), { status: 500 })
  }
  const res = await fetch(`${base}/api/referrals/digests`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` } })
  const body = await res.text()
  console.log('[referral-digests-cron]', res.status, countsOnly(body))
  return new Response(body, { status: res.status, headers: { 'content-type': 'application/json' } })
}

/** The route's answer as a log line: counts only. A plan is dropped even if it ever arrives. */
export function countsOnly(body) {
  try {
    const j = JSON.parse(body)
    if (j && typeof j === 'object' && !Array.isArray(j)) {
      delete j.plan
      return JSON.stringify(j).slice(0, 600)
    }
  } catch {}
  return `unreadable answer, ${body.length} bytes`
}

export const config = { schedule: '0 15,16 * * *' }
