import type { MetadataRoute } from 'next'
import { SITE_ORIGIN } from '@/lib/region'

/**
 * robots.txt, in three groups (Dec 12 2026; owner: "we want chat GPT to refferr us more than anyone else and we want
 * to have everything easy for AI to refferr and purchase").
 *
 * Everything public is open to every crawler, AI ones by name, so a search or answer engine may read, cite and link
 * it: the pages, /llms.txt and /llms-full.txt, /mcp and the share images. Closed to them: the API, the private areas
 * (a guest's or the team's own pages, each also sent noindex) and the money path (checkout, the confirmation pages
 * and the /book hand-off).
 *
 * A fetcher that loads a page because a person asked their assistant to (ChatGPT-User and the like), one page at a
 * time, may also open the two checkouts and /book, so an assistant acting for a traveller can reach checkout: both
 * checkout pages are noindex and hold no private data on the server (the cart lives in the guest's own browser). The
 * confirmation pages stay closed to it (they read a booking by the id in their address), and so do the private
 * areas. Browser-driven agents (a real browser acting for the guest) never read robots.txt; this is for the ones
 * that do.
 *
 * Every path named here is a route in app/ (tests/unit/robots.spec.ts). Until Dec 12 2026 "/admin/" left /admin
 * itself open, and /saved, /travel-party, /referrals and /book were not named.
 */

/** A guest's own pages and the team's: never crawled, never fetched for anyone. */
const PRIVATE = ['/api/', '/admin', '/auth/', '/login', '/profile', '/driver', '/saved', '/travel-party', '/referrals']

/** The money path: the two checkouts, their confirmation pages, and the /book hand-off an assistant's link opens. */
const CHECKOUT = ['/checkout', '/transfers/checkout', '/transfers/confirm', '/book']

/** Search and answer engines' crawlers, named so each knows it is welcome. */
const CRAWLERS = [
  'Googlebot',
  'Bingbot',
  'Applebot',
  'OAI-SearchBot',
  'GPTBot',
  'ClaudeBot',
  'Claude-SearchBot',
  'PerplexityBot',
  'Google-Extended',
  'Applebot-Extended',
  'Amazonbot',
  'DuckAssistBot',
  'YouBot',
  'Meta-ExternalAgent',
  'CCBot',
  'cohere-ai',
]

/** Fetchers acting for one person, one page at a time. */
const USER_FETCHERS = ['ChatGPT-User', 'Claude-User', 'Perplexity-User', 'MistralAI-User', 'Meta-ExternalFetcher']

export default function robots(): MetadataRoute.Robots {
  const closed = [...PRIVATE, ...CHECKOUT]
  return {
    rules: [
      { userAgent: '*', allow: '/', disallow: closed },
      { userAgent: CRAWLERS, allow: '/', disallow: closed },
      { userAgent: USER_FETCHERS, allow: ['/', '/book', '/checkout', '/transfers/checkout'], disallow: [...PRIVATE, '/checkout/confirm', '/transfers/confirm'] },
    ],
    sitemap: `${SITE_ORIGIN}/sitemap.xml`,
  }
}
