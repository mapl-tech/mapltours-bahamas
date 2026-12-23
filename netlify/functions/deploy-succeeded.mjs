/**
 * After each production deploy: tells IndexNow (Bing, Yandex, Naver, Seznam, Yep) about the pages whose words changed
 * (app/api/indexnow), so their crawlers read them now rather than whenever they come round. Unchanged pages are not
 * sent.
 *
 * Netlify runs a function of this name when a deploy finishes, and signs the event so nobody else can run it
 * (docs.netlify.com/build/functions/trigger-on-events, read Dec 23 2026). A preview or a branch deploy is not the site.
 * The documentation does not say whether the deploy is already live when this runs: one not yet published is left to
 * the daily run (indexnow-cron.mjs), which then finds the pages that changed, as it does a change made without a deploy.
 */
export default async (req) => {
  let deploy = {}
  try {
    const body = await req.json()
    deploy = body?.payload ?? body?.deploy ?? body ?? {}
  } catch {
    deploy = {}
  }
  const answer = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  const context = deploy.context ?? null
  if (context && context !== 'production') {
    console.log('[indexnow-deploy] not the site: a', context, 'deploy')
    return answer({ skipped: context })
  }
  // Null is "not published"; a field that is not there says nothing. (`??` would take the null for missing.)
  const published = 'published_at' in deploy ? deploy.published_at : deploy.publishedAt
  if (published === null) {
    console.log('[indexnow-deploy] the deploy is not published; the daily run will read it')
    return answer({ skipped: 'not published' })
  }
  const base = process.env.URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://mapltoursbahamas.com'
  const secret = process.env.CRON_SECRET
  if (!secret) {
    console.error('[indexnow-deploy] CRON_SECRET not set')
    return answer({ error: 'CRON_SECRET not set' }, 500)
  }
  // The secret rides in a header, not the query string (query strings land in request logs).
  const res = await fetch(`${base}/api/indexnow`, { headers: { authorization: `Bearer ${secret}` } })
  const body = await res.text()
  console.log('[indexnow-deploy]', res.status, body.slice(0, 600))
  return new Response(body, { status: res.status, headers: { 'content-type': 'application/json' } })
}
