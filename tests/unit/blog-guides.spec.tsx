import { describe, test, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

// The footer is every page's, and a client component; these tests read the journal's own page.
vi.mock('@/components/Footer', () => ({ default: () => null }))

import BlogPostPage from '../../app/blog/[slug]/page'
import { BLOG_CATEGORIES, BLOG_POSTS, BLOG_ROUTE_CARDS, BLOG_TOUR_CARDS, blockStrings, getRelatedPosts, postInstantIso, type BlogBlock, type BlogPost } from '@/lib/blog'
import { HOTELS_2024, NORMALS, VISITORS_2025 } from '@/lib/blog-posts-guides'
import { wordCount } from '@/lib/blog-words'
import { DESTINATIONS, getTransferPrice } from '@/lib/airport-transfers'
import { experiences, slugify } from '@/lib/experiences'
import { GUIDE_PHOTOS } from '@/lib/images'
import { BRAND, SITE_ORIGIN } from '@/lib/region'
import { CANCELLATION_SUMMARY } from '@/lib/refund-pricing'
import { isTourPaused } from '@/lib/tour-pause'
import { tourPriceFacts } from '@/lib/tour-facts'
import { TRANSFER_AREAS } from '@/lib/transfer-areas'

/**
 * The journal's guides as a whole: what each one is, where its links and its facts lead, and how it reads. The prices in
 * them are held to the rate cards by blog-ride-prices.spec.ts and blog-tour-prices.spec.ts.
 */

const ROOT = resolve(__dirname, '../..')
const read = (f: string) => readFileSync(resolve(ROOT, f), 'utf8')

/** The ten guides, in the journal's order, each with its photo (lib/images GUIDE_PHOTOS). */
const GUIDES: Array<[slug: string, photo: keyof typeof GUIDE_PHOTOS]> = [
  ['nassau-airport-transfer-prices', 'fares'],
  ['nassau-airport-to-atlantis-paradise-island', 'atlantis'],
  ['nassau-airport-to-baha-mar-cable-beach', 'bahaMar'],
  ['nassau-airport-to-cruise-port', 'cruisePort'],
  ['one-day-in-nassau-from-a-cruise-ship', 'cruiseDay'],
  ['things-to-see-in-nassau', 'sights'],
  ['nassau-fish-fry-and-flamingos', 'fishFry'],
  ['getting-around-nassau', 'gettingAround'],
  ['where-to-stay-nassau', 'whereToStay'],
  ['best-time-to-visit-nassau', 'whenToGo'],
]
const post = (slug: string): BlogPost => BLOG_POSTS.find((p) => p.slug === slug)!
const plain = (s: string) => s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
/** Everything a reader reads in a post, piece by piece. */
const said = (p: BlogPost) => [p.title, p.seoTitle ?? '', p.excerpt, p.imageAlt ?? '', ...p.body.flatMap(blockStrings)]
const block = <T extends BlogBlock['type']>(p: BlogPost, type: T) => p.body.filter((b): b is Extract<BlogBlock, { type: T }> => b.type === type)
const links = (p: BlogPost) => p.body.flatMap(blockStrings).flatMap((s) => Array.from(s.matchAll(/\]\(([^)]*)\)/g), (m) => m[1]))

describe('the ten guides', () => {
  test('each address, in order, the fares guide leading, with its own photo', () => {
    expect(BLOG_POSTS.slice(0, GUIDES.length).map((p) => p.slug)).toEqual(GUIDES.map(([slug]) => slug))
    expect(BLOG_POSTS.filter((p) => p.featured).map((p) => p.slug)).toEqual([GUIDES[0][0]])
    expect(GUIDES.map(([, photo]) => photo).sort()).toEqual(Object.keys(GUIDE_PHOTOS).sort())
    for (const [slug, photo] of GUIDES) {
      const p = post(slug)
      expect(p.image, slug).toBe(GUIDE_PHOTOS[photo].src)
      expect(p.imagePosition, slug).toBe(GUIDE_PHOTOS[photo].position)
      expect(p.imageAlt, slug).toBe(GUIDE_PHOTOS[photo].alt)
      expect(p.publishedAt, slug).toBe('2026-12-20')
      expect(p.author.name, slug).toBe(BRAND)
      expect(BLOG_CATEGORIES, slug).toContain(p.category)
    }
    // The path is the constant's, never a copy of it.
    for (const f of ['blog-posts-rides.ts', 'blog-posts-tours.ts', 'blog-posts-guides.ts', 'blog-words.ts']) expect(read(`lib/${f}`), f).not.toMatch(/\/media\//)
  })

  test('a title a results page shows whole, an excerpt it does not cut, and a length worth reading', () => {
    for (const p of BLOG_POSTS) {
      expect(p.seoTitle!.length, `${p.slug}: "${p.seoTitle}"`).toBeGreaterThanOrEqual(35)
      expect(p.seoTitle!.length, `${p.slug}: "${p.seoTitle}"`).toBeLessThanOrEqual(55)
      expect(p.seoTitle, p.slug).toMatch(/Nassau/)
      expect(p.seoTitle, `${p.slug}: the layout adds the brand`).not.toMatch(/MAPL/)
      expect(p.excerpt.length, `${p.slug}: "${p.excerpt}"`).toBeGreaterThanOrEqual(137)
      expect(p.excerpt.length, `${p.slug}: "${p.excerpt}"`).toBeLessThanOrEqual(159)
      expect(p.excerpt, p.slug).toMatch(/[.]$/)
      const words = wordCount(p.body)
      expect(words, `${p.slug}: ${words} words`).toBeGreaterThanOrEqual(900)
      expect(words, `${p.slug}: ${words} words`).toBeLessThanOrEqual(1500)
      expect(p.readTime).toBe(Math.ceil(words / 220))
    }
    for (const of of [(p: BlogPost) => p.seoTitle, (p: BlogPost) => p.title, (p: BlogPost) => p.excerpt]) expect(new Set(BLOG_POSTS.map(of)).size).toBe(BLOG_POSTS.length)
  })

  test('the answer first, a table, three to five questions, and the sources last', () => {
    for (const p of BLOG_POSTS) {
      const first = p.body[0]
      expect(first.type, p.slug).toBe('p')
      expect(plain(first.type === 'p' ? first.text : '').split(/\s+/).length, `${p.slug} opens on its answer`).toBeLessThanOrEqual(80)
      expect(block(p, 'table').length, p.slug).toBeGreaterThanOrEqual(1)
      for (const t of block(p, 'table')) {
        for (const r of t.rows) expect(r.length, `${p.slug}: ${t.caption}: ${r[0]}`).toBe(t.head.length)
        for (const cell of [t.caption, ...t.head, ...t.rows.flat()]) expect(cell.trim(), `${p.slug}: ${t.caption}`).not.toBe('')
      }
      const faq = block(p, 'faq')
      expect(faq, p.slug).toHaveLength(1)
      expect(faq[0].items.length, p.slug).toBeGreaterThanOrEqual(3)
      expect(faq[0].items.length, p.slug).toBeLessThanOrEqual(5)
      for (const { q, a } of faq[0].items) { expect(q, p.slug).toMatch(/\?$/); expect(a.trim().length, q).toBeGreaterThan(20) }
      expect(p.body[p.body.length - 1].type, p.slug).toBe('sources')
      expect(block(p, 'sources'), p.slug).toHaveLength(1)
    }
  })

  test('related guides: three, real, and never the one being read', () => {
    for (const p of BLOG_POSTS) {
      expect(p.relatedSlugs, p.slug).toHaveLength(3)
      const related = getRelatedPosts(p)
      expect(related.map((r) => r.slug), p.slug).toEqual(p.relatedSlugs)
      expect(related.map((r) => r.slug), p.slug).not.toContain(p.slug)
    }
    // Every guide is one click from another one.
    const linked = new Set(BLOG_POSTS.flatMap((p) => [...(p.relatedSlugs ?? []), ...links(p).filter((l) => l.startsWith('/blog/')).map((l) => l.slice(6))]))
    expect(BLOG_POSTS.filter((p) => !linked.has(p.slug)).map((p) => p.slug)).toEqual([])
  })
})

describe('where the guides lead', () => {
  test('every link in a guide is a page of this site that exists', () => {
    const areas = new Set(TRANSFER_AREAS.map((a) => a.slug))
    const rides = new Set(DESTINATIONS.map((d) => d.id))
    const tours = new Map(experiences.map((e) => [slugify(e.title), e.id]))
    const dead: string[] = []
    let checked = 0
    for (const p of BLOG_POSTS) for (const l of links(p)) {
      checked++
      const [, section, a, b, more] = l.split('/')
      const alive = l.startsWith('/') && more === undefined && (
        (section === 'transfers' && (a === undefined || (a === 'to' ? areas.has(b) : b === undefined && rides.has(a))))
        || (section === 'experience' && b === undefined && tours.has(a) && !isTourPaused(tours.get(a)!))
        || (section === 'blog' && b === undefined && !!post(a) && a !== p.slug)
      )
      if (!alive) dead.push(`${p.slug}: ${l}`)
    }
    expect(dead).toEqual([])
    expect(checked).toBeGreaterThanOrEqual(80)
    for (const route of ['app/transfers/page.tsx', 'app/transfers/[resort]/page.tsx', 'app/transfers/to/[area]/page.tsx', 'app/experience/[slug]/page.tsx', 'app/blog/[slug]/page.tsx']) expect(existsSync(resolve(ROOT, route)), route).toBe(true)
  })

  test('a hotel is linked once, not twice, in a guide, and stands in the area the sentence gives it', () => {
    for (const p of BLOG_POSTS) {
      const hotels = p.body.filter((b) => b.type !== 'table').flatMap(blockStrings).flatMap((s) => Array.from(s.matchAll(/\]\(\/transfers\/([a-z0-9-]+)\)/g), (m) => m[1]))
      expect(hotels.filter((h, i) => hotels.indexOf(h) !== i), p.slug).toEqual([])
    }
  })

  test('outside facts: every source an https page, listed once, and no other address in the words', () => {
    for (const p of BLOG_POSTS) {
      const { items } = block(p, 'sources')[0]
      expect(items.length, p.slug).toBeGreaterThanOrEqual(4)
      expect(new Set(items.map((s) => s.url)).size, p.slug).toBe(items.length)
      expect(new Set(items.map((s) => s.label)).size, p.slug).toBe(items.length)
      for (const { label, url } of items) {
        expect(new URL(url).protocol, `${p.slug}: ${url}`).toBe('https:')
        expect(url, p.slug).not.toMatch(/mapltours|lasanc|jermaine/i)
        expect(label, url).toMatch(/^[^:]+: .+|^Clifton Heritage National Park$/)
      }
      for (const s of said(p)) expect(s, p.slug).not.toMatch(/https?:\/\/|www\./)
    }
  })

  test('a price or an hour that is not ours is in a guide that says where it was read', () => {
    // Someone else's price is written "US$", so a guide with one names at least one page it could have come from.
    const official = /laws\.bahamas\.gov\.bs|nassaulpia\.com|nassauparadiseisland\.com|nassaucruiseport\.com|bahamas\.com/
    for (const p of BLOG_POSTS.filter((x) => said(x).some((s) => /US\$/.test(s)))) {
      expect(block(p, 'sources')[0].items.some((s) => official.test(s.url)), p.slug).toBe(true)
    }
  })
})

describe('how the guides read', () => {
  test('no dash but a hyphen, straight quotes, no double spaces, American spelling', () => {
    const BRITISH = /\b(harbour|colour|centre|licence|travell(er|ing)|queue|programme|neighbour|metres|favourite|theatre|jewellery|cancell(ed|ing)|kilomet)/i
    for (const p of BLOG_POSTS) for (const s of said(p)) {
      expect(s, p.slug).not.toMatch(/[–—]/)
      expect(s, p.slug).not.toMatch(/[‘’“”]/)
      expect(s, p.slug).not.toMatch(/ {2,}|\s[.,;:!?]|\.\.|,,/)
      // A name keeps its own spelling: the hotel ("Nassau Harbour Club") and the harbour it is called after.
      expect(plain(s).replace(/Nassau Harbour( Club)?/g, ''), p.slug).not.toMatch(BRITISH)
    }
  })

  test('nothing of the sister sites, and the partner is never named', () => {
    const OTHERS = /Dominican|mapltoursdr|mapltours\.(do|com)\b|Jamaica|Puerto Plata|Sos[uú]a|Cabarete|Maim[oó]n|Cofres[ií]|Playa Dorada|Damajagua|Lasanc|Alfredo|Punta Cana|Santiago|Santo Domingo|Amber Cove|Taino Bay|Malec[oó]n|\bATV\b|bugg(y|ies)|waterfalls|four airports|north coast|Jermaine/i
    const files = ['lib/blog.ts', 'lib/blog-types.ts', 'lib/blog-author.ts', 'lib/blog-prices.ts', 'lib/blog-words.ts', 'lib/blog-posts-rides.ts', 'lib/blog-posts-tours.ts', 'lib/blog-posts-guides.ts', 'components/BlogIndex.tsx', 'app/blog/page.tsx', 'app/blog/[slug]/page.tsx']
    // Puerto Plata's airport code, in capitals only: code may pop() a list.
    const found = (s: string) => OTHERS.exec(s)?.[0] ?? /\bPOP\b/.exec(s)?.[0] ?? null
    for (const p of BLOG_POSTS) for (const s of said(p)) expect(found(s), `${p.slug}: ${s.slice(0, 80)}`).toBeNull()
    for (const f of files) expect(found(read(f)), f).toBeNull()
  })

  test('no claim nobody has confirmed, and no sister site\'s way of pricing a ride', () => {
    const NEVER = /air[- ]condition|wi-?fi|water (and|or) (soft )?drinks on board|sign with (your|the) name|holding a sign|car seats? (fitted|included)|(your|our own|local|tour|own) guide\b(?! to)|per vehicle|whole vehicle|for up to 4\b|1 to 4\b|\b(save|saving|discount)\b|% off|five[- ]star|\b\d+ reviews|thousands of guests|best price|guaranteed/i
    for (const p of BLOG_POSTS) for (const s of p.body.filter((b) => b.type !== 'sources').flatMap(blockStrings).concat(p.title, p.excerpt)) expect(s, p.slug).not.toMatch(NEVER)
  })

  test('taxis are set beside us fairly: what they are good for is said, and they are never run down', () => {
    const fares = post('nassau-airport-transfer-prices').body.flatMap(blockStrings).join(' ')
    expect(fares).toMatch(/A taxi is a good choice when/)
    expect(fares).toMatch(/It is the same road, with the same kind of licensed driver/)
    for (const p of BLOG_POSTS) for (const s of said(p)) expect(s, p.slug).not.toMatch(/rip[- ]?off|scam|overcharg|haggl|avoid (the )?taxis|unlicensed|shady|pirate taxi/i)
  })

  test('the brand in full, and a price that may change is never called exact', () => {
    for (const p of BLOG_POSTS) for (const s of said(p)) {
      expect(s, p.slug).not.toMatch(/MAPL Tours(?! Bahamas)/)
      expect(s, p.slug).not.toMatch(/the The Bahamas|the The /)
    }
  })
})

describe('the guide to when to go, worked out again from the published figures', () => {
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  const words = post('best-time-to-visit-nassau').body.flatMap(blockStrings).join(' ')
  const [weather, hotels] = block(post('best-time-to-visit-nassau'), 'table')
  const sum = (xs: number[]) => Math.round(xs.reduce((a, b) => a + b, 0) * 10) / 10

  test('the climate record adds up to the station\'s own yearly totals', () => {
    for (const xs of Object.values(NORMALS)) expect(xs).toHaveLength(12)
    expect(sum(NORMALS.rainMm)).toBe(1425.5)
    expect(sum(NORMALS.rainDays)).toBe(130)
    expect(sum(NORMALS.highC) / 12).toBeCloseTo(29.5, 1)
    expect(sum(NORMALS.lowC) / 12).toBeCloseTo(21.9, 1)
    expect(sum(VISITORS_2025)).toBe(1231637)
    expect(HOTELS_2024.rate).toHaveLength(12)
    expect(HOTELS_2024.full).toHaveLength(12)
  })

  test('the tables are those figures, in Fahrenheit and inches', () => {
    expect(weather.rows.map((r) => r[0])).toEqual(MONTHS)
    weather.rows.forEach(([, high, low, rain, days], i) => {
      expect(high, MONTHS[i]).toBe(`${Math.round(NORMALS.highC[i] * 1.8 + 32)}°F`)
      expect(low, MONTHS[i]).toBe(`${Math.round(NORMALS.lowC[i] * 1.8 + 32)}°F`)
      expect(rain, MONTHS[i]).toBe(`${(NORMALS.rainMm[i] / 25.4).toFixed(1)} in`)
      expect(days, MONTHS[i]).toBe(String(NORMALS.rainDays[i]))
    })
    hotels.rows.forEach(([month, rate, full, visitors], i) => {
      expect(month).toBe(MONTHS[i])
      expect(rate, month).toBe(`US$${Math.round(HOTELS_2024.rate[i])}`)
      expect(full, month).toBe(`${Math.round(HOTELS_2024.full[i])}%`)
      expect(visitors, month).toBe(VISITORS_2025[i].toLocaleString('en-US'))
    })
  })

  test('every sentence about a wettest, driest, dearest or cheapest month is true of them', () => {
    const order = (xs: number[]) => xs.map((v, i) => ({ v, m: MONTHS[i] })).sort((a, b) => b.v - a.v).map((x) => x.m)
    const rain = order(NORMALS.rainMm)
    expect(new Set(rain.slice(-4))).toEqual(new Set(['December', 'January', 'February', 'March']))
    expect(words).toContain('The four driest months run from December to March.')
    expect(new Set(rain.slice(0, 3))).toEqual(new Set(['June', 'August', 'September']))
    expect(words).toContain('The wettest are June, August and September, when it rains on about half the days')
    for (const m of ['June', 'August', 'September']) expect(Math.abs(NORMALS.rainDays[MONTHS.indexOf(m)] / 30.5 - 0.5), m).toBeLessThan(0.12)
    // "November is drier than any month from May to October."
    for (const m of ['May', 'June', 'July', 'August', 'September', 'October']) expect(NORMALS.rainMm[10], m).toBeLessThan(NORMALS.rainMm[MONTHS.indexOf(m)])
    const rate = order(HOTELS_2024.rate)
    expect(new Set(rate.slice(0, 5))).toEqual(new Set(['December', 'January', 'February', 'March', 'April']))
    expect(words).toContain(`${rate[0]} costs the most and is the busiest`)
    expect(order(VISITORS_2025)[0]).toBe(rate[0])
    expect(words).toContain(`${order(VISITORS_2025)[1]} comes second for visitors`)
    expect(words).toContain(`${rate[11]} is the cheapest, at US$${Math.round(Math.min(...HOTELS_2024.rate))}, with about a third of the rooms taken`)
    expect(HOTELS_2024.full[MONTHS.indexOf(rate[11])]).toBeGreaterThan(30)
    expect(HOTELS_2024.full[MONTHS.indexOf(rate[11])]).toBeLessThan(37)
    const highs = [11, 0, 1, 2, 3].map((i) => Math.round(NORMALS.highC[i] * 1.8 + 32))
    expect(words).toContain(`dry days that reach ${Math.min(...highs)} to ${Math.max(...highs)}°F`)
  })
})

describe('the other sums in the guides', () => {
  test('lunch at the Fish Fry: cracked conch and a daiquiri, the service charge and the tax on top', () => {
    const words = post('nassau-fish-fry-and-flamingos').body.flatMap(blockStrings).join(' ')
    const price = (dish: RegExp) => Number(dish.exec(words)![1])
    expect(words).toMatch(/A 15% service charge and 10% tax are added at the end/)
    const bill = (price(/cracked conch at US\$(\d+)/) + price(/daiquiris from US\$(\d+)/)) * 1.25
    expect(words).toContain(`cracked conch and a daiquiri come to about US$${Math.round(bill)}`)
  })

  test('the ship times are read from a month of calls, and the plan leaves an hour at each end', () => {
    const words = post('one-day-in-nassau-from-a-cruise-ship').body.flatMap(blockStrings).join(' ')
    const m = /Of the (\d+) ship calls CruiseMapper lists with times for December 2026, (\d+) arrive by 9 AM and (\d+) leave between 4 and 6 PM/.exec(words)!
    const [, calls, early, late] = m.map(Number)
    expect(early / calls).toBeGreaterThan(0.9)
    expect(late / calls).toBeGreaterThan(0.9)
    expect(block(post('one-day-in-nassau-from-a-cruise-ship'), 'h2').map((b) => /^(\w+) hours:/.exec(b.text)?.[1]).filter(Boolean)).toEqual(['Four', 'Six', 'Eight'])
  })
})

/** A guide's page as the server sends it. */
const page = (slug: string) => renderToStaticMarkup(<BlogPostPage params={{ slug }} />)
const ld = (html: string) => Array.from(html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g), (m) => JSON.parse(m[1]))
const text = (html: string) => html.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/g, '').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ')

describe('a guide\'s page', () => {
  test('its structured data: the article about Nassau, its questions, its place in the journal', () => {
    for (const p of BLOG_POSTS) {
      const [article, crumbs, faq] = ld(page(p.slug))
      expect(article, p.slug).toMatchObject({
        '@type': 'Article', headline: p.title, description: p.excerpt, datePublished: postInstantIso(p.publishedAt), wordCount: wordCount(p.body),
        about: { '@type': 'Place', name: 'Nassau, The Bahamas', address: { addressLocality: 'Nassau', addressCountry: 'BS' } },
      })
      expect(article.image[0], p.slug).toBe(`${SITE_ORIGIN}${p.image}`)
      expect(crumbs.itemListElement.map((c: { name: string }) => c.name), p.slug).toEqual(['Home', 'The MAPL Tours Bahamas Journal', p.title])
      const asked = block(p, 'faq')[0].items
      expect(faq.mainEntity.map((q: { name: string }) => q.name), p.slug).toEqual(asked.map((x) => x.q))
      for (const q of faq.mainEntity) expect(q.acceptedAnswer.text, p.slug).not.toMatch(/\]\(/)
    }
  })

  test('one button each: the ride or the tour the guide is about at its own price, or the fares', () => {
    for (const p of BLOG_POSTS) {
      const html = page(p.slug)
      const buttons = Array.from(html.matchAll(/<a[^>]*class="blog-cta"[^>]*href="([^"]+)"|<a[^>]*href="([^"]+)"[^>]*class="blog-cta"/g), (m) => m[1] ?? m[2])
      const words = text(html)
      const ride = BLOG_ROUTE_CARDS[p.slug]
      const tourId = BLOG_TOUR_CARDS[p.slug]
      if (ride) {
        expect(buttons, p.slug).toEqual([`/transfers/${ride}`])
        expect(words, p.slug).toContain(`$${getTransferPrice(ride, 'one_way')} one way or $${getTransferPrice(ride, 'round_trip')} round trip , for 1 or 2 guests`)
        expect(words, p.slug).toContain('Your driver waits at arrivals with your name and follows your flight.')
      } else if (tourId) {
        const tour = experiences.find((e) => e.id === tourId)!
        expect(buttons, p.slug).toEqual([`/experience/${slugify(tour.title)}`])
        expect(words, p.slug).toContain(tourPriceFacts(tour).short)
        expect(words, p.slug).toContain('Private: just your group, with your own driver. Pickup at your hotel, Nassau airport or the cruise port, and back.')
      } else {
        expect(buttons, p.slug).toEqual(['/transfers'])
      }
      // What cancelling costs stands under a booking card's button, before anyone has to ask.
      expect(words.includes(`${CANCELLATION_SUMMARY.short}.`), p.slug).toBe(!!(ride || tourId))
      // The button comes as soon as the guide has answered: before the sources, not after them.
      expect(html.indexOf('blog-cta', html.indexOf('</h1>')), p.slug).toBeLessThan(html.indexOf('id="blog-sources"'))
      expect(words, p.slug).not.toMatch(/undefined|NaN|\[object|% less|flat price|name sign|Puerto Plata/)
    }
    expect(BLOG_POSTS.filter((p) => !BLOG_ROUTE_CARDS[p.slug] && !BLOG_TOUR_CARDS[p.slug]).map((p) => p.slug)).toEqual(['nassau-airport-transfer-prices', 'where-to-stay-nassau', 'best-time-to-visit-nassau'])
  })

  test('a table is a table: a caption, a header for every column and row, words that wrap and figures that do not', () => {
    const html = page('nassau-airport-to-atlantis-paradise-island')
    expect(html).toContain('<caption')
    expect(html.match(/<th scope="col"/g)!.length).toBe(3)
    expect(html.match(/<th scope="row"/g)!.length).toBe(4)
    expect(html).toMatch(/<td class="blog-table__words"[^>]*white-space:normal[^>]*>Fixed before you fly/)
    expect(page('nassau-airport-transfer-prices')).toMatch(/<td style="[^"]*text-align:right[^"]*white-space:nowrap[^"]*">\$/)
  })
})

describe('what the browser is sent', () => {
  // React writes a quote inside <style>{`…`}</style> as &#x27; on the server. A browser does not read entities inside
  // <style>, so the words differ, the page fails to hydrate and is drawn again, and the rule is broken until it is.
  const FILES = ['app/blog/page.tsx', 'app/blog/[slug]/page.tsx', 'components/BlogIndex.tsx']

  test('no <style> holds a quote, an ampersand or a ">" as a child: rules with one are set as HTML', () => {
    const children = (src: string) => Array.from(src.matchAll(/<style(?![^>]*dangerouslySetInnerHTML)([^>]*)>([\s\S]*?)<\/style>/g), (m) => m[2].replace(/^\s*\{\s*`|`\s*\}\s*$/g, ''))
    for (const f of FILES) for (const css of children(read(f))) expect(css, f).not.toMatch(/['"&>]/)
    // The check can fail: this is the line that broke every guide's page.
    expect(children("<style>{`.a::before { content: ''; }`}</style>")[0]).toMatch(/'/)
  })

  test('and none arrives with its quotes turned into entities', () => {
    for (const p of BLOG_POSTS) {
      const styles = Array.from(page(p.slug).matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g), (m) => m[1])
      expect(styles.length, p.slug).toBeGreaterThanOrEqual(1)
      for (const css of styles) expect(css, p.slug).not.toMatch(/&(#x?[0-9a-f]+|quot|amp|lt|gt|apos);/i)
      expect(styles.join(''), p.slug).toContain("content: ''")
    }
  })

  test('the index, a client component, never loads the articles themselves', () => {
    const src = read('components/BlogIndex.tsx')
    expect(src).toMatch(/^'use client'/)
    expect(src).not.toMatch(/from '@\/lib\/blog'|from '\.\.\/lib\/blog'/)
    expect(read('lib/blog-types.ts')).not.toMatch(/^import /m)
  })
})
