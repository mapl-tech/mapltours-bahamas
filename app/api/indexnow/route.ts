import { NextResponse, type NextRequest } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { createServiceClient } from '@/lib/supabase/service'
import { readTwice } from '@/lib/read-twice'
import { SITE_ORIGIN } from '@/lib/region'
import {
  INDEXNOW_ENDPOINT,
  indexNowAnswer,
  indexNowBody,
  ownUrls,
  pageFingerprint,
  planIndexNow,
  type PageRead,
} from '@/lib/indexnow'

/**
 * Tells IndexNow (Bing, Yandex, Naver, Seznam, Yep) about the sitemap's pages that changed since it was last told: new
 * ones, ones whose content fingerprint moved (lib/indexnow pageFingerprint), and ones that left the sitemap. Unchanged
 * pages are never sent: IndexNow asks for that ("Do not resubmit unchanged URLs").
 *
 * Called after each production deploy (netlify/functions/deploy-succeeded.mjs) and once a day
 * (netlify/functions/indexnow-cron.mjs), which also finds a change made without a deploy, such as a tour's price on the
 * office's desk. The first run records every page and sends none: all of them were sent by hand on Dec 22 and 23 2026.
 * A page's fingerprint moves (table indexnow_pages, migration 050) only once IndexNow has taken it, so a refused or
 * failed submission is tried again by the next run. `?dry=1` says what it would send and writes and sends nothing.
 *
 * Auth: CRON_SECRET in `Authorization: Bearer`, compared in constant time.
 */
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const TABLE = 'indexnow_pages'
const CONCURRENCY = 8
const PAGE_MS = 8_000
const SUBMIT_MS = 10_000
const UA = 'mapltoursbahamas-indexnow'
/** A sitemap that lost more than this share of the pages IndexNow knows is a broken build, not a site that shrank. */
const MAX_REMOVED_SHARE = 0.5

function json(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'cache-control': 'no-store' } })
}

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const got = Buffer.from((req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, ''))
  const want = Buffer.from(secret)
  return got.length === want.length && timingSafeEqual(got, want)
}

/** The live sitemap's pages, this site's own only, or null when it cannot be read. */
async function readSitemap(): Promise<string[] | null> {
  try {
    const r = await fetch(`${SITE_ORIGIN}/sitemap.xml`, { cache: 'no-store', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(PAGE_MS) })
    if (!r.ok) return null
    const xml = await r.text()
    return ownUrls(Array.from(xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g), (m) => m[1]))
  } catch {
    return null
  }
}

/** One page as a search engine reads it, or null for anything but a plain 200 (it is left for the next run). */
async function readPage(url: string): Promise<PageRead> {
  try {
    const r = await fetch(url, { cache: 'no-store', redirect: 'manual', headers: { 'user-agent': UA }, signal: AbortSignal.timeout(PAGE_MS) })
    if (r.status !== 200) return { url, fingerprint: null }
    return { url, fingerprint: pageFingerprint(await r.text()) }
  } catch {
    return { url, fingerprint: null }
  }
}

async function readPages(urls: string[]): Promise<PageRead[]> {
  const out: PageRead[] = new Array(urls.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, urls.length) }, async () => {
    while (next < urls.length) {
      const i = next++
      out[i] = await readPage(urls[i])
    }
  }))
  return out
}

type Db = ReturnType<typeof createServiceClient>

/** What IndexNow was last told of each page, a thousand rows at a time (Supabase answers no more), or null unread. */
async function readKnown(svc: Db): Promise<Map<string, string> | null> {
  const known = new Map<string, string>()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await readTwice(() => svc.from(TABLE).select('url, fingerprint').order('url').range(from, from + 999))
    if (error) return null
    const rows = (data ?? []) as Array<{ url: string; fingerprint: string }>
    for (const r of rows) known.set(r.url, r.fingerprint)
    if (rows.length < 1000) return known
  }
}

export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET) return json({ error: 'CRON_SECRET not set' }, 500)
  if (!authorized(req)) return json({ error: 'unauthorized' }, 401)
  const dry = req.nextUrl.searchParams.get('dry') === '1'

  const urls = await readSitemap()
  if (!urls || urls.length === 0) {
    console.error('[indexnow] the sitemap could not be read; nothing sent')
    return json({ ok: false, error: 'sitemap unread' }, 502)
  }
  const svc = createServiceClient()
  const known = await readKnown(svc)
  if (!known) {
    console.error('[indexnow] what IndexNow was told could not be read; nothing sent')
    return json({ ok: false, error: 'state unread' }, 503)
  }

  const pages = await readPages(urls)
  const plan = planIndexNow(known, pages)
  if (plan.removed.length > Math.max(5, known.size * MAX_REMOVED_SHARE)) {
    console.error('[indexnow] the sitemap lost too many pages to be true; nothing sent', { known: known.size, sitemap: urls.length, removed: plan.removed.length })
    return json({ ok: false, error: 'sitemap shrank', removed: plan.removed.length }, 500)
  }

  let status: number | null = null
  let answer: string | null = null
  const send = !dry && !plan.baseline && plan.submit.length > 0
  if (send) {
    try {
      const r = await fetch(INDEXNOW_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json; charset=utf-8' },
        body: JSON.stringify(indexNowBody(plan.submit)),
        signal: AbortSignal.timeout(SUBMIT_MS),
      })
      status = r.status
    } catch {
      status = 0
    }
    answer = status === 0 ? 'unreachable' : indexNowAnswer(status)
  }
  const taken = status === 200 || status === 202

  let written = true
  if (!dry) {
    const nowIso = new Date().toISOString()
    const fingerprintOf = new Map(pages.flatMap((p) => (p.fingerprint ? [[p.url, p.fingerprint] as const] : [])))
    // Two writes, each with the same columns in every row: a column left out of one row would be written as empty.
    const seen = plan.unchanged.map((url) => ({ url, fingerprint: fingerprintOf.get(url)!, seen_at: nowIso }))
    const told = taken ? plan.changed.map((url) => ({ url, fingerprint: fingerprintOf.get(url)!, seen_at: nowIso, submitted_at: nowIso })) : []
    for (const rows of [seen, told]) {
      if (!rows.length) continue
      const { error } = await svc.from(TABLE).upsert(rows, { onConflict: 'url' })
      if (error) { written = false; console.error('[indexnow] not written down', { error: error.message }) }
    }
    if (taken && plan.removed.length) {
      const { error } = await svc.from(TABLE).delete().in('url', plan.removed)
      if (error) { written = false; console.error('[indexnow] removed pages not crossed off', { error: error.message }) }
    }
  }

  const result = {
    ok: !send || taken,
    dry,
    baseline: plan.baseline,
    pages: urls.length,
    changed: plan.changed,
    removed: plan.removed,
    unread: plan.unread,
    submitted: send ? plan.submit.length : 0,
    status,
    answer,
    written,
  }
  if (send || plan.unread.length || plan.baseline) console.log('[indexnow]', JSON.stringify(result))
  return json(result, send && !taken ? 502 : 200)
}
