import { notThisHour } from '../lib/nassau-clock.mjs'

/**
 * Daily trigger for the post-trip review request.
 *
 * Daily rather than hourly, unlike the day-of job: there is no time-of-day
 * precision to hit here. A guest whose trip ended yesterday is equally happy
 * to be asked at any hour, and the endpoint is idempotent, so an extra run is
 * always harmless.
 *
 * 9 am in Nassau (netlify/lib/nassau-clock), which is 9 am on the North American east
 * coast too, where most guests are by the time they get this.
 */
/** The hour in Nassau this job runs at (the schedule below names both UTC hours it can be). */
export const HOUR = 9

export default async () => {
  const skip = notThisHour('review-request-cron', HOUR)
  if (skip) return skip
  const base = process.env.URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://mapltoursbahamas.com'
  const secret = process.env.CRON_SECRET
  if (!secret) {
    console.error('[review-request-cron] CRON_SECRET not set')
    return new Response(JSON.stringify({ error: 'CRON_SECRET not set' }), { status: 500 })
  }
  // Secret rides in a header, not the query string (query strings land in
  // request logs).
  const res = await fetch(`${base}/api/review-requests`, {
    headers: { authorization: `Bearer ${secret}` },
  })
  const body = await res.text()
  console.log('[review-request-cron]', res.status, body.slice(0, 600))
  return new Response(body, { status: res.status, headers: { 'content-type': 'application/json' } })
}

export const config = { schedule: '0 13,14 * * *' }
