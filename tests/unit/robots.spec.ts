import { describe, test, expect } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import robots from '../../app/robots'
import { SITE_ORIGIN } from '../../lib/region'
import { TRANSFER_AREAS } from '../../lib/transfer-area-list'
import { experiences, slugify } from '../../lib/experiences'
import { DESTINATIONS } from '../../lib/airport-transfers'

/**
 * A small robots.txt matcher: the group for the most specific user agent,
 * then the longest matching rule, allow winning a tie (RFC 9309).
 */
const rules = () => {
  const r = robots().rules
  return Array.isArray(r) ? r : [r]
}
const agentsOf = (g: ReturnType<typeof rules>[number]) => (Array.isArray(g.userAgent) ? g.userAgent : [g.userAgent ?? '*'])
const list = (v: string | string[] | undefined) => (v == null ? [] : Array.isArray(v) ? v : [v])

function allowed(userAgent: string, path: string): boolean {
  const groups = rules()
  const ua = userAgent.toLowerCase()
  const has = (g: (typeof groups)[number]) => agentsOf(g).map((a) => a.toLowerCase())
  const group = groups.find((g) => has(g).includes(ua)) ?? groups.find((g) => has(g).includes('*'))!
  let best = { len: -1, allow: true }
  for (const [paths, allow] of [[list(group.allow), true], [list(group.disallow), false]] as const) {
    for (const p of paths) {
      if (!path.startsWith(p)) continue
      if (p.length > best.len || (p.length === best.len && allow)) best = { len: p.length, allow }
    }
  }
  return best.allow
}

const CRAWLERS = ['Googlebot', 'Bingbot', 'Applebot', 'OAI-SearchBot', 'GPTBot', 'ClaudeBot', 'Claude-SearchBot', 'PerplexityBot', 'Google-Extended', 'Applebot-Extended', 'Amazonbot', 'DuckAssistBot', 'YouBot', 'Meta-ExternalAgent', 'CCBot', 'cohere-ai']
const FETCHERS = ['ChatGPT-User', 'Claude-User', 'Perplexity-User', 'MistralAI-User', 'Meta-ExternalFetcher']
const PRIVATE = ['/admin', '/admin/bookings', '/api/checkout', '/auth/callback', '/login', '/login/reset', '/profile', '/driver', '/driver/login', '/saved', '/travel-party', '/referrals', '/referrals/login']
const PUBLIC = [
  '/', '/transfers', '/explore', '/blog', '/connect', '/mcp', '/llms.txt', '/llms-full.txt', '/opengraph-image', '/og/home', '/sitemap.xml', '/.well-known/mcp.json',
  // Every hotel's, area's and tour's own page, and their share images: no address of one may start with a closed path.
  ...DESTINATIONS.map((d) => `/transfers/${d.id}`),
  ...TRANSFER_AREAS.flatMap((a) => [`/transfers/to/${a.slug}`, `/og/area/${a.slug}`]),
  ...experiences.flatMap((e) => [`/experience/${slugify(e.title)}`, `/og/tour/${slugify(e.title)}`]),
]

describe('robots.txt', () => {
  test('three groups: everyone, the crawlers by name, and the fetchers that act for one person', () => {
    const groups = rules()
    expect(groups).toHaveLength(3)
    expect(agentsOf(groups[0])).toEqual(['*'])
    expect(agentsOf(groups[1])).toEqual(CRAWLERS)
    expect(agentsOf(groups[2])).toEqual(FETCHERS)
  })

  test('crawlers read every public page, llms.txt, llms-full.txt and /mcp, and stay out of checkout and private pages', () => {
    for (const bot of ['*', ...CRAWLERS]) {
      for (const p of PUBLIC) expect(allowed(bot, p), `${bot} ${p}`).toBe(true)
      for (const p of [...PRIVATE, '/checkout', '/checkout/confirm?booking_id=x', '/transfers/checkout', '/transfers/confirm', '/book', '/book?ride=x']) {
        expect(allowed(bot, p), `${bot} ${p}`).toBe(false)
      }
    }
  })

  test('a fetcher acting for a person may open both checkouts and /book, and nothing more private', () => {
    for (const agent of FETCHERS) {
      for (const p of [...PUBLIC, '/checkout', '/transfers/checkout', '/book', '/book?tour=x&guests=2']) expect(allowed(agent, p), `${agent} ${p}`).toBe(true)
      for (const p of [...PRIVATE, '/checkout/confirm?booking_id=x', '/transfers/confirm?booking_id=x', '/api/transfers/checkout']) {
        expect(allowed(agent, p), `${agent} ${p}`).toBe(false)
      }
    }
  })

  test('the sitemap is the site\'s own, and there is no Host line (not a standard field)', () => {
    const r = robots()
    expect(r.sitemap).toBe(`${SITE_ORIGIN}/sitemap.xml`)
    expect(r.host).toBeUndefined()
  })

  test('every path it names is a route in app/, and every page it closes also sends noindex', () => {
    const named = new Set(rules().flatMap((g) => [...list(g.allow), ...list(g.disallow)]).filter((p) => p !== '/'))
    for (const p of Array.from(named)) {
      const dir = join(process.cwd(), 'app', p.replace(/\/$/, ''))
      expect(existsSync(dir), `${p} is a route`).toBe(true)
      if (p === '/api/' || p === '/auth/') continue // JSON and a sign-in redirect: no page to index
      // The checkouts and /book are open to a person's fetcher, so their noindex is what keeps them out of an index.
      const src = ['page.tsx', 'layout.tsx'].map((f) => join(dir, f)).filter(existsSync).map((f) => readFileSync(f, 'utf8')).join('\n')
      expect(src, `${p} sends noindex`).toMatch(/index: false/)
    }
  })
})
