import { notThisHour } from '../lib/nassau-clock.mjs'

/**
 * Nightly trigger for the clip-review email (app/api/clip-digest): one email
 * per guest about the clips reviewed that day, instead of one per clip.
 *
 * 8 pm in Nassau, which is midnight UTC in summer and 1 am in winter (netlify/lib/nassau-clock),
 * and 8 pm in New York and Toronto too: after a day's reviewing, still the same evening
 * for most guests. It runs again 20 and 40 minutes later, and each
 * run calls the endpoint up to three times: one call stops taking new guests
 * well inside the 10 s a function gets and reports how many it left
 * (deferred), which the next call takes. The endpoint is idempotent, so the
 * extra runs and calls only find nothing due.
 */
/** The hour in Nassau this job runs at (the schedule below names both UTC hours it can be). */
export const HOUR = 20

export default async () => {
  const skip = notThisHour('clip-digest-cron', HOUR)
  if (skip) return skip
  const base = process.env.URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://mapltoursbahamas.com'
  const secret = process.env.CRON_SECRET
  if (!secret) {
    console.error('[clip-digest-cron] CRON_SECRET not set')
    return new Response(JSON.stringify({ error: 'CRON_SECRET not set' }), { status: 500 })
  }
  let status = 0
  let body = ''
  for (let call = 0; call < 3; call++) {
    // Secret rides in a header, not the query string (query strings land in
    // request logs).
    const res = await fetch(`${base}/api/clip-digest`, {
      headers: { authorization: `Bearer ${secret}` },
    })
    status = res.status
    body = await res.text()
    console.log('[clip-digest-cron]', status, body.slice(0, 600))
    let deferred = 0
    try {
      deferred = Number(JSON.parse(body).deferred) || 0
    } catch {
      deferred = 0
    }
    if (!res.ok || deferred <= 0) break
  }
  return new Response(body, { status, headers: { 'content-type': 'application/json' } })
}

export const config = { schedule: '0,20,40 0,1 * * *' }
