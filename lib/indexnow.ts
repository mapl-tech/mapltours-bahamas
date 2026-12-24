import { createHash } from 'node:crypto'
import { SITE_HOST, SITE_ORIGIN } from './region'

/**
 * IndexNow: the free, open way to tell Bing, Yandex, Naver, Seznam and Yep that pages are new or
 * changed, instead of waiting for their crawlers. Bing has stopped reading sitemap pings and asks for IndexNow
 * instead, and ChatGPT's web search leans on Bing, so this is the quick route into both.
 *
 * The key proves the site is ours: it is served as a plain text file at the site's root
 * (public/<key>.txt, holding the key and nothing else), and every submission names it. It is public by design.
 * app/api/indexnow sends the pages that changed, by itself after each production deploy and once a day (below);
 * scripts/indexnow-submit.mts is for a send by hand.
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

/* ── Only the pages that changed (app/api/indexnow, after each deploy and once a day) ─────────────────────────── */

/**
 * IndexNow asks for pages "added, updated, or removed", and "Do not resubmit unchanged URLs" (indexnow.org, read Dec 23
 * 2026). A deploy rewrites every page's HTML (its scripts are renamed for each build) while the words stay the same, so
 * a page is compared by what a search engine reads there: the title, the description, the robots rule, the canonical,
 * the structured data and the words on the page. Two builds of the same words fingerprinted the same on all 77 pages,
 * when their raw HTML differed on every one (Dec 23 2026).
 */

/** What an element marked `data-index-ignore` holds is not the page's content: the journal's dateline is the build's day. */
export const INDEX_IGNORE_ATTR = 'data-index-ignore'

/**
 * The opening tag of a marked element. A regex literal, never `new RegExp` of a template: the production minifier
 * folds a template that holds only constants into a string, and wrote its `\b` there as a backspace. On the live
 * site the pattern then matched nothing, the dateline counted, and the journal was sent again on Dec 24 2026, while
 * every test, run on the unminified source, passed. `indexnow-sync.spec` holds the attribute and this in step.
 */
export const IGNORED_OPENING_TAG = /<([a-zA-Z][\w-]*)\b[^>]*\sdata-index-ignore\b[^>]*>/

/** The HTML without the elements marked `data-index-ignore`, nested elements of the same name and all. */
export function stripIgnored(html: string): string {
  let out = html
  for (let guard = 0; guard < 100; guard++) {
    const open = IGNORED_OPENING_TAG.exec(out)
    if (!open) break
    const tag = open[1]
    const start = open.index
    const after = start + open[0].length
    const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi')
    re.lastIndex = after
    let depth = 1
    let end = -1
    for (let t = re.exec(out); t; t = re.exec(out)) {
      if (t[0].endsWith('/>')) continue
      depth += t[1] ? -1 : 1
      if (depth === 0) { end = t.index + t[0].length; break }
    }
    // An element left open is malformed: only its opening tag goes, so no words after it are lost.
    out = end === -1 ? out.slice(0, start) + out.slice(after) : `${out.slice(0, start)} ${out.slice(end)}`
  }
  return out
}

const attrOf = (tag: string, name: string): string => new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i').exec(tag)?.[1] ?? ''

/** A page's content fingerprint: what a search engine reads there, never what changes with the build. */
export function pageFingerprint(html: string): string {
  const page = stripIgnored(html)
  const head = /<head\b[\s\S]*?<\/head>/i.exec(page)?.[0] ?? ''
  const title = (/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? '').trim()
  const metas = Array.from(head.matchAll(/<meta\b[^>]*>/gi), (m) => m[0])
  const meta = (name: string) => attrOf(metas.find((t) => attrOf(t, 'name').toLowerCase() === name) ?? '', 'content')
  const links = Array.from(head.matchAll(/<link\b[^>]*>/gi), (m) => m[0])
  const canonical = attrOf(links.find((t) => attrOf(t, 'rel').toLowerCase() === 'canonical') ?? '', 'href')
  // Structured data wherever the page puts it, in the head or the body.
  const data = Array.from(page.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi), (m) => m[1].trim())
  const words = page
    .replace(/<head\b[\s\S]*?<\/head>/i, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<template\b[\s\S]*?<\/template>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return createHash('sha256').update(JSON.stringify([title, meta('description'), meta('robots'), canonical, data, words])).digest('hex').slice(0, 32)
}

/** A sitemap page as one run read it: its fingerprint, or null when it could not be read (it is left for the next run). */
export interface PageRead {
  url: string
  fingerprint: string | null
}

export interface IndexNowPlan {
  /** The first run: every page is recorded and none is sent (they were all sent by hand on Dec 22 and 23 2026). */
  baseline: boolean
  /** Pages new to the sitemap, and pages whose fingerprint changed. */
  changed: string[]
  /** Pages that left the sitemap: IndexNow asks for removed pages too, which now answer 404 or a redirect. */
  removed: string[]
  /** What goes to IndexNow: the changed pages, then the removed ones. */
  submit: string[]
  /** Pages read and the same as before. */
  unchanged: string[]
  /** Pages that could not be read this run: neither sent nor forgotten. */
  unread: string[]
}

/** What to send, from what IndexNow was last told of each page (`known`, url to fingerprint) and what a run read now. */
export function planIndexNow(known: Map<string, string>, pages: PageRead[]): IndexNowPlan {
  const now = new Set(pages.map((p) => p.url))
  const unread = pages.filter((p) => p.fingerprint == null).map((p) => p.url)
  const read = pages.filter((p): p is { url: string; fingerprint: string } => p.fingerprint != null)
  if (known.size === 0) {
    return { baseline: true, changed: [], removed: [], submit: [], unchanged: read.map((p) => p.url), unread }
  }
  const changed = read.filter((p) => known.get(p.url) !== p.fingerprint).map((p) => p.url)
  const unchanged = read.filter((p) => known.get(p.url) === p.fingerprint).map((p) => p.url)
  const removed = Array.from(known.keys()).filter((u) => !now.has(u))
  return { baseline: false, changed, removed, submit: ownUrls([...changed, ...removed]).slice(0, INDEXNOW_MAX_URLS), unchanged, unread }
}
