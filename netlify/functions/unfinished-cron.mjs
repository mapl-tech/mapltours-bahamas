/**
 * Every fifteen minutes: whatever a request began and never finished is
 * finished now (app/api/unfinished): a refund whose money has not gone, a
 * booking, a gift card or a cancellation somebody has not been told about.
 * Idempotent: money moves once and each email goes once, and a run with
 * nothing owed finds nothing.
 */
export default async () => {
  const base = process.env.URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://mapltoursbahamas.com'
  const secret = process.env.CRON_SECRET
  if (!secret) {
    console.error('[unfinished-cron] CRON_SECRET not set')
    return new Response(JSON.stringify({ error: 'CRON_SECRET not set' }), { status: 500 })
  }
  // Secret rides in a header, not the query string (query strings land in request logs).
  const res = await fetch(`${base}/api/unfinished`, { headers: { authorization: `Bearer ${secret}` } })
  const body = await res.text()
  console.log('[unfinished-cron]', res.status, body.slice(0, 400))
  return new Response(body, { status: res.status, headers: { 'content-type': 'application/json' } })
}

export const config = { schedule: '*/15 * * * *' }
