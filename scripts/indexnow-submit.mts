/**
 * Tells Bing (and every engine taking part in IndexNow: Yandex, Naver, Seznam, Yep) about this site's pages, so
 * they crawl them now rather than whenever their crawlers come round. Bing feeds ChatGPT's web search, which is
 * why this matters (lib/indexnow).
 *
 *   npx tsx scripts/indexnow-submit.mts            reads the live sitemap and submits every page in it
 *   npx tsx scripts/indexnow-submit.mts --dry-run  prints what it would send, sends nothing
 *   npx tsx scripts/indexnow-submit.mts <url> ...  submits just those pages (this site's only)
 *
 * Since Dec 23 2026 the site does this by itself, after each production deploy and once a day, and sends only the
 * pages that changed (app/api/indexnow). This script is for a send by hand: it first checks that the live key file
 * holds the key, since IndexNow refuses the submission otherwise. Name the pages that changed rather than send the
 * whole sitemap: the engines ask for changed pages only ("Do not resubmit unchanged URLs").
 */
import { INDEXNOW_ENDPOINT, INDEXNOW_KEY, INDEXNOW_KEY_LOCATION, indexNowAnswer, indexNowBody, ownUrls } from '../lib/indexnow'
import { SITE_ORIGIN } from '../lib/region'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const given = args.filter((a) => !a.startsWith('--'))

async function sitemapUrls(): Promise<string[]> {
  const res = await fetch(`${SITE_ORIGIN}/sitemap.xml`, { headers: { 'user-agent': 'mapltoursbahamas-indexnow' } })
  if (!res.ok) throw new Error(`The sitemap answered ${res.status}`)
  const xml = await res.text()
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1])
}

const urls = ownUrls(given.length ? given : await sitemapUrls())
if (given.length && urls.length !== given.length) {
  console.error(`Only this site's own https pages can be submitted; ${given.length - urls.length} of the addresses given are not.`)
  process.exit(1)
}
if (!urls.length) {
  console.error('Nothing to submit.')
  process.exit(1)
}
const body = indexNowBody(urls)
console.log(`${body.urlList.length} page(s) for ${body.host}, key file ${body.keyLocation}`)

if (dryRun) {
  for (const u of body.urlList) console.log(`  ${u}`)
  console.log('Dry run: nothing sent.')
  process.exit(0)
}

const keyRes = await fetch(INDEXNOW_KEY_LOCATION, { headers: { 'user-agent': 'mapltoursbahamas-indexnow' } })
const keyText = keyRes.ok ? (await keyRes.text()).trim() : ''
if (keyText !== INDEXNOW_KEY) {
  console.error(`The live key file ${keyRes.ok ? 'does not hold the key' : `answered ${keyRes.status}`}: deploy first, then run this again.`)
  process.exit(1)
}

const res = await fetch(INDEXNOW_ENDPOINT, {
  method: 'POST',
  headers: { 'content-type': 'application/json; charset=utf-8' },
  body: JSON.stringify(body),
})
console.log(`IndexNow answered ${res.status}: ${indexNowAnswer(res.status)}`)
const detail = (await res.text()).trim()
if (detail) console.log(detail.slice(0, 500))
process.exit(res.status === 200 || res.status === 202 ? 0 : 1)
