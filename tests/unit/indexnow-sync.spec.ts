import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { NextRequest } from 'next/server'
import { IGNORED_OPENING_TAG, INDEX_IGNORE_ATTR, INDEXNOW_ENDPOINT, INDEXNOW_KEY, pageFingerprint, planIndexNow, stripIgnored } from '@/lib/indexnow'

/**
 * IndexNow after each deploy and once a day (app/api/indexnow): only the pages whose words changed, the new ones and
 * the removed ones are sent, as IndexNow asks ("Do not resubmit unchanged URLs"). The database, the site and IndexNow
 * are stand-ins that answer as each case needs.
 */

const page = (o: { title?: string; description?: string; words?: string; script?: string; ld?: string; robots?: string; dateline?: string } = {}) => `<!DOCTYPE html><html lang="en"><head>
<meta charSet="utf-8"/><title>${o.title ?? 'Private tours in Nassau | MAPL Tours Bahamas'}</title>
<meta name="description" content="${o.description ?? 'Four private tours, priced for your party.'}"/>
${o.robots ? `<meta name="robots" content="${o.robots}"/>` : ''}<link rel="canonical" href="https://mapltoursbahamas.com/explore"/>
<script src="/_next/static/chunks/${o.script ?? 'main-a1b2c3'}.js" async=""></script>
<script type="application/ld+json">${o.ld ?? '{"@type":"TouristTrip","name":"Nassau Sightseeing Tour"}'}</script></head>
<body><header><a href="/">MAPL Tours Bahamas</a></header>
<div data-index-ignore="dateline"><p>Vol. I · No. XII</p><p>${o.dateline ?? 'Wednesday, December 23, 2026'}</p></div>
<main><h1>Private tours</h1><p>${o.words ?? 'The Nassau Sightseeing Tour, 2 hours, for up to 5.'}</p></main>
<script>self.__next_f.push([1,"${o.script ?? 'main-a1b2c3'} build payload"])</script></body></html>`

describe('pageFingerprint: what a search engine reads, never what the build renames', () => {
  test('a new build of the same words is the same page', () => {
    expect(pageFingerprint(page({ script: 'main-zz99yy' }))).toBe(pageFingerprint(page()))
  })

  test('the journal\'s dateline is the build\'s day, not news', () => {
    expect(pageFingerprint(page({ dateline: 'Thursday, December 24, 2026' }))).toBe(pageFingerprint(page()))
  })

  test('the title, the description, the robots rule, the structured data and the words each make it a changed page', () => {
    const base = pageFingerprint(page())
    for (const change of [{ title: 'Tours | MAPL Tours Bahamas' }, { description: 'Five private tours.' }, { robots: 'noindex' }, { ld: '{"@type":"TouristTrip","name":"Ride to the Dolphins"}' }, { words: 'The Nassau Sightseeing Tour, 3 hours, for up to 5.' }]) {
      expect(pageFingerprint(page(change)), JSON.stringify(change)).not.toBe(base)
    }
  })

  test('the marked element goes with everything nested in it, and an element left open loses only its tag', () => {
    expect(stripIgnored('<p>a</p><div data-index-ignore="x"><div>b</div><div>c</div></div><p>d</p>').replace(/\s+/g, '')).toBe('<p>a</p><p>d</p>')
    expect(stripIgnored('<p>a</p><div data-index-ignore="x"><p>kept</p>')).toBe('<p>a</p><p>kept</p>')
    expect(stripIgnored('<span data-index-ignore="1">x</span> y <span data-index-ignore="2">z</span>').replace(/\s+/g, ' ').trim()).toBe('y')
  })

  test('the journal\'s dateline strip carries the mark', () => {
    expect(readFileSync('components/BlogIndex.tsx', 'utf8')).toMatch(/data-index-ignore="dateline"/)
  })

  test('the mark is found by a regex literal, which the production minifier cannot rewrite, in step with the attribute', () => {
    // Dec 24 2026: built with new RegExp from a template of constants, the pattern was folded into a string in the
    // production build with its \b written as a backspace, so on the live site it matched nothing.
    expect(IGNORED_OPENING_TAG).toBeInstanceOf(RegExp)
    expect(IGNORED_OPENING_TAG.source).toContain(`\\s${INDEX_IGNORE_ATTR}\\b`)
    expect(IGNORED_OPENING_TAG.flags).toBe('')
    expect(readFileSync('lib/indexnow.ts', 'utf8')).not.toMatch(/new RegExp\(`<\(\[a-zA-Z\]/)
  })

  test('the live journal\'s own markup: the same fingerprint whatever day the dateline names', () => {
    const live = '<head><title>The MAPL Tours Bahamas Journal</title></head><body><div data-index-ignore="dateline" style="display:flex;justify-content:space-between;align-items:center"><span style="font-weight:600">Vol. I · No. XII</span><span style="color:var(--text-tertiary)">Thursday, December 24, 2026</span></div><main><h1>Journal</h1><p>Ten guides to Nassau.</p></main></body>'
    expect(stripIgnored(live)).not.toContain('December 24')
    expect(pageFingerprint(live)).toBe(pageFingerprint(live.replace('Thursday, December 24', 'Friday, December 25')))
    expect(pageFingerprint(live)).not.toBe(pageFingerprint(live.replace('Ten guides', 'Eleven guides')))
  })
})

describe('planIndexNow: the changed, the new and the removed, and nothing else', () => {
  const A = 'https://mapltoursbahamas.com/'
  const B = 'https://mapltoursbahamas.com/explore'
  const C = 'https://mapltoursbahamas.com/transfers'
  const D = 'https://mapltoursbahamas.com/blog'

  test('the first run records every page and sends none', () => {
    const plan = planIndexNow(new Map(), [{ url: A, fingerprint: 'a' }, { url: B, fingerprint: 'b' }, { url: C, fingerprint: null }])
    expect(plan).toEqual({ baseline: true, changed: [], removed: [], submit: [], unchanged: [A, B], unread: [C] })
  })

  test('a changed page, a new page and a removed page are sent; an unchanged one and an unread one are not', () => {
    const known = new Map([[A, 'a'], [B, 'b'], [D, 'd']])
    const plan = planIndexNow(known, [{ url: A, fingerprint: 'a' }, { url: B, fingerprint: 'b2' }, { url: C, fingerprint: 'c' }, { url: 'https://elsewhere.example/x', fingerprint: 'x' }])
    expect(plan.baseline).toBe(false)
    expect(plan.changed).toEqual([B, C, 'https://elsewhere.example/x'])
    expect(plan.removed).toEqual([D])
    expect(plan.submit).toEqual([B, C, D])
    expect(plan.unchanged).toEqual([A])
  })

  test('a page that could not be read is neither sent nor taken for removed', () => {
    const plan = planIndexNow(new Map([[A, 'a'], [B, 'b']]), [{ url: A, fingerprint: 'a' }, { url: B, fingerprint: null }])
    expect(plan.submit).toEqual([])
    expect(plan.unread).toEqual([B])
  })
})

const db = vi.hoisted(() => ({
  rows: new Map<string, { fingerprint: string; submitted_at?: string | null; seen_at?: string }>(),
  readError: null as { message: string } | null,
  upserts: [] as Array<Array<Record<string, unknown>>>,
  deletes: [] as string[][],
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceClient: () => ({
    from: () => ({
      select: () => {
        const q = {
          order: () => q,
          range: async (from: number, to: number) => db.readError
            ? { data: null, error: db.readError }
            : { data: Array.from(db.rows, ([url, r]) => ({ url, fingerprint: r.fingerprint })).sort((x, y) => x.url.localeCompare(y.url)).slice(from, to + 1), error: null },
        }
        return q
      },
      upsert: async (rows: Array<Record<string, unknown>>) => {
        db.upserts.push(rows)
        for (const r of rows) db.rows.set(String(r.url), { ...(db.rows.get(String(r.url)) ?? {}), ...(r as { fingerprint: string }) })
        return { error: null }
      },
      delete: () => ({ in: async (_c: string, urls: string[]) => { db.deletes.push(urls); for (const u of urls) db.rows.delete(u); return { error: null } } }),
    }),
  }),
}))

import { GET } from '@/app/api/indexnow/route'

const site = vi.hoisted(() => ({
  pages: new Map<string, string>(),
  status: new Map<string, number>(),
  sitemapStatus: 200,
  indexnowStatus: 200,
  posts: [] as Array<{ urlList: string[]; key: string; host: string }>,
}))

const SECRET = 'cron-secret-for-tests-0123456789'
const run = (query = '', secret = SECRET) => GET(new NextRequest(`https://mapltoursbahamas.com/api/indexnow${query}`, { headers: secret ? { authorization: `Bearer ${secret}` } : {} }))
const URLS = ['https://mapltoursbahamas.com/', 'https://mapltoursbahamas.com/explore', 'https://mapltoursbahamas.com/transfers', 'https://mapltoursbahamas.com/blog']

describe('GET /api/indexnow', () => {
  beforeEach(() => {
    process.env.CRON_SECRET = SECRET
    db.rows = new Map()
    db.readError = null
    db.upserts = []
    db.deletes = []
    site.pages = new Map(URLS.map((u, i) => [u, page({ words: `Page ${i}` })]))
    site.status = new Map()
    site.sitemapStatus = 200
    site.indexnowStatus = 200
    site.posts = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url)
      if (u === INDEXNOW_ENDPOINT) {
        site.posts.push(JSON.parse(String(init?.body)))
        return new Response('', { status: site.indexnowStatus })
      }
      if (u.endsWith('/sitemap.xml')) {
        const xml = `<?xml version="1.0"?><urlset>${Array.from(site.pages.keys()).map((p) => `<url><loc>${p}</loc></url>`).join('')}</urlset>`
        return new Response(xml, { status: site.sitemapStatus })
      }
      const html = site.pages.get(u)
      return new Response(html ?? 'Not found', { status: site.status.get(u) ?? (html ? 200 : 404) })
    }))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.CRON_SECRET
  })

  const body = async (r: Response) => (await r.json()) as Record<string, unknown>
  const quiet = () => { const l = vi.spyOn(console, 'log').mockImplementation(() => {}); const e = vi.spyOn(console, 'error').mockImplementation(() => {}); return () => { l.mockRestore(); e.mockRestore() } }

  test('without the job password nothing runs', async () => {
    expect((await run('', '')).status).toBe(401)
    expect((await run('', 'wrong-secret-of-the-same-size-xx')).status).toBe(401)
    delete process.env.CRON_SECRET
    expect((await run()).status).toBe(500)
    expect(site.posts).toHaveLength(0)
  })

  test('the first run records every page and sends nothing', async () => {
    const done = quiet()
    const r = await body(await run())
    done()
    expect(r).toMatchObject({ ok: true, baseline: true, pages: 4, submitted: 0 })
    expect(site.posts).toHaveLength(0)
    expect(db.rows.size).toBe(4)
    expect(db.upserts.flat().every((x) => !('submitted_at' in x))).toBe(true)
  })

  test('the next run with nothing changed sends nothing', async () => {
    const done = quiet()
    await run()
    const r = await body(await run())
    done()
    expect(r).toMatchObject({ ok: true, baseline: false, changed: [], removed: [], submitted: 0, status: null })
    expect(site.posts).toHaveLength(0)
  })

  test('a changed page, a new page and a removed page go to IndexNow with this site\'s key, and are written down once taken', async () => {
    const done = quiet()
    await run()
    site.pages.set(URLS[1], page({ words: 'Page 1, now with a fifth tour' }))
    site.pages.set('https://mapltoursbahamas.com/credits', page({ words: 'Photo credits' }))
    site.pages.delete(URLS[3])
    const r = await body(await run())
    done()
    expect(r).toMatchObject({ ok: true, changed: [URLS[1], 'https://mapltoursbahamas.com/credits'], removed: [URLS[3]], submitted: 3, status: 200, answer: 'accepted' })
    expect(site.posts).toHaveLength(1)
    expect(site.posts[0]).toMatchObject({ host: 'mapltoursbahamas.com', key: INDEXNOW_KEY })
    expect(site.posts[0].urlList).toEqual([URLS[1], 'https://mapltoursbahamas.com/credits', URLS[3]])
    expect(db.rows.has(URLS[3])).toBe(false)
    expect(db.rows.get(URLS[1])!.fingerprint).toBe(pageFingerprint(page({ words: 'Page 1, now with a fifth tour' })))
    expect(db.rows.get(URLS[1])!.submitted_at).toBeTruthy()
    // Told once: the next run finds nothing to send.
    const again = quiet()
    expect(await body(await run())).toMatchObject({ submitted: 0 })
    again()
    expect(site.posts).toHaveLength(1)
  })

  test('IndexNow refusing or out of reach: nothing is written down, so the next run sends the same pages again', async () => {
    const done = quiet()
    await run()
    site.pages.set(URLS[0], page({ words: 'A new home page' }))
    site.indexnowStatus = 429
    const refused = await run()
    expect(refused.status).toBe(502)
    expect(await body(refused)).toMatchObject({ ok: false, status: 429, submitted: 1 })
    site.indexnowStatus = 200
    expect(await body(await run())).toMatchObject({ ok: true, changed: [URLS[0]], submitted: 1, status: 200 })
    done()
    expect(site.posts.map((p) => p.urlList)).toEqual([[URLS[0]], [URLS[0]]])
  })

  test('a dry run says what it would send, and sends and writes nothing', async () => {
    const done = quiet()
    await run()
    const writes = db.upserts.length
    site.pages.set(URLS[2], page({ words: 'Fares from $27' }))
    const r = await body(await run('?dry=1'))
    done()
    expect(r).toMatchObject({ dry: true, changed: [URLS[2]], submitted: 0, status: null })
    expect(site.posts).toHaveLength(0)
    expect(db.upserts.length).toBe(writes)
  })

  test('a page that does not answer 200 is left for the next run, neither sent nor crossed off', async () => {
    const done = quiet()
    await run()
    site.status.set(URLS[1], 503)
    const r = await body(await run())
    done()
    expect(r).toMatchObject({ unread: [URLS[1]], removed: [], submitted: 0 })
    expect(db.rows.has(URLS[1])).toBe(true)
  })

  test('a sitemap or a record that cannot be read: nothing is sent', async () => {
    const done = quiet()
    site.sitemapStatus = 500
    expect((await run()).status).toBe(502)
    site.sitemapStatus = 200
    db.readError = { message: 'timeout' }
    expect((await run()).status).toBe(503)
    done()
    expect(site.posts).toHaveLength(0)
  })

  test('a sitemap that lost most of its pages is a broken build: IndexNow is not told they are gone', async () => {
    const done = quiet()
    for (let i = 0; i < 20; i++) site.pages.set(`https://mapltoursbahamas.com/blog/post-${i}`, page({ words: `Post ${i}` }))
    await run()
    for (let i = 0; i < 20; i++) site.pages.delete(`https://mapltoursbahamas.com/blog/post-${i}`)
    const r = await run()
    done()
    expect(r.status).toBe(500)
    expect(await body(r)).toMatchObject({ ok: false, error: 'sitemap shrank' })
    expect(site.posts).toHaveLength(0)
    expect(db.rows.size).toBe(24)
  })
})

describe('the deploy trigger', () => {
  const calls: Array<{ url: string; auth: string | null }> = []
  beforeEach(() => {
    calls.length = 0
    process.env.CRON_SECRET = SECRET
    process.env.URL = 'https://mapltoursbahamas.com'
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), auth: new Headers(init?.headers).get('authorization') })
      return new Response('{"ok":true}', { status: 200 })
    }))
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.CRON_SECRET
    delete process.env.URL
  })
  const event = (payload: unknown) => new Request('https://mapltoursbahamas.com/.netlify/functions/deploy-succeeded', { method: 'POST', body: JSON.stringify(payload) })

  test('a published production deploy runs the job with the job password; a preview, a branch deploy or one not published does not', async () => {
    const { default: onDeploy } = await import('../../netlify/functions/deploy-succeeded.mjs')
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    try {
      await onDeploy(event({ payload: { id: 'd1', context: 'production', published_at: '2026-12-23T17:00:00Z' } }))
      await onDeploy(event({ deploy: { id: 'd2', context: 'production', publishedAt: '2026-12-23T17:00:00Z' }, site: {} }))
      await onDeploy(event({ payload: { id: 'd3', context: 'deploy-preview', published_at: null } }))
      await onDeploy(event({ payload: { id: 'd4', context: 'branch-deploy' } }))
      await onDeploy(event({ payload: { id: 'd5', context: 'production', published_at: null } }))
    } finally {
      log.mockRestore()
    }
    expect(calls).toEqual([
      { url: 'https://mapltoursbahamas.com/api/indexnow', auth: `Bearer ${SECRET}` },
      { url: 'https://mapltoursbahamas.com/api/indexnow', auth: `Bearer ${SECRET}` },
    ])
  })

  test('it is Netlify\'s event, not a schedule', () => {
    const src = readFileSync('netlify/functions/deploy-succeeded.mjs', 'utf8')
    expect(src).not.toMatch(/schedule:/)
    expect(readFileSync('netlify/functions/indexnow-cron.mjs', 'utf8')).toContain("notThisHour('indexnow-cron', HOUR)")
  })
})
