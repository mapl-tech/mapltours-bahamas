import { notThisHour } from '../lib/nassau-clock.mjs'

/**
 * Once a day: tells IndexNow about the pages that changed since it was last told (app/api/indexnow). After a deploy
 * deploy-succeeded.mjs does it at once; this run finds what that one could not (a deploy not yet live when it ran, an
 * answer that failed) and a change made without a deploy, such as a tour's price on the office's desk. A day with
 * nothing changed sends nothing.
 *
 * 5 am in Nassau: 10:00 UTC in winter and 9:00 UTC in summer (netlify/lib/nassau-clock), before the day's visitors.
 */
/** The hour in Nassau this job runs at (the schedule below names both UTC hours it can be). */
export const HOUR = 5

export default async () => {
  const skip = notThisHour('indexnow-cron', HOUR)
  if (skip) return skip
  const base = process.env.URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://mapltoursbahamas.com'
  const secret = process.env.CRON_SECRET
  if (!secret) {
    console.error('[indexnow-cron] CRON_SECRET not set')
    return new Response(JSON.stringify({ error: 'CRON_SECRET not set' }), { status: 500 })
  }
  // The secret rides in a header, not the query string (query strings land in request logs).
  const res = await fetch(`${base}/api/indexnow`, { headers: { authorization: `Bearer ${secret}` } })
  const body = await res.text()
  console.log('[indexnow-cron]', res.status, body.slice(0, 600))
  return new Response(body, { status: res.status, headers: { 'content-type': 'application/json' } })
}

export const config = { schedule: '41 9,10 * * *' }
