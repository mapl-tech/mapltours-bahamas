import { SITE_HOST, SITE_ORIGIN } from './region'

/**
 * IndexNow: the free, open way to tell Bing, Yandex, Naver, Seznam and Yep that pages are new or
 * changed, instead of waiting for their crawlers. Bing has stopped reading sitemap pings and asks for IndexNow
 * instead, and ChatGPT's web search leans on Bing, so this is the quick route into both.
 *
 * The key proves the site is ours: it is served as a plain text file at the site's root
 * (public/<key>.txt, holding the key and nothing else), and every submission names it. It is public by design.
 * scripts/indexnow-submit.mts sends the sitemap's pages; run it after a deploy that adds or changes pages.
 */
export const INDEXNOW_KEY = 'c526a752873a09ecf4eb4a04916d5332'

/** Where the key file is served. */
export const INDEXNOW_KEY_LOCATION = `${SITE_ORIGIN}/${INDEXNOW_KEY}.txt`

/** The shared endpoint: one submission reaches every engine that takes part. */
export const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow'

/** IndexNow takes up to 10,000 addresses in one submission. */
export const INDEXNOW_MAX_URLS = 10_000

/** This site's own pages only: IndexNow refuses a submission naming another host, and this site never speaks for one. */
export function ownUrls(urls: string[]): string[] {
  const seen = new Set<string>()
  for (const u of urls) {
    try {
      const parsed = new URL(u.trim())
      if (parsed.protocol === 'https:' && parsed.host === SITE_HOST) seen.add(parsed.toString())
    } catch {
      // not an address: skipped
    }
  }
  return Array.from(seen)
}

/** The JSON body IndexNow expects. */
export function indexNowBody(urls: string[]): { host: string; key: string; keyLocation: string; urlList: string[] } {
  return { host: SITE_HOST, key: INDEXNOW_KEY, keyLocation: INDEXNOW_KEY_LOCATION, urlList: ownUrls(urls).slice(0, INDEXNOW_MAX_URLS) }
}

/** What IndexNow's answer means, in words (its documented status codes). */
export function indexNowAnswer(status: number): string {
  switch (status) {
    case 200: return 'accepted'
    case 202: return 'accepted; the key is still being checked'
    case 400: return 'refused: the request was malformed'
    case 403: return 'refused: the key file was not found or does not match'
    case 422: return 'refused: an address is not on this host, or the key does not match the file'
    case 429: return 'refused: too many submissions, try later'
    default: return `unexpected answer ${status}`
  }
}
