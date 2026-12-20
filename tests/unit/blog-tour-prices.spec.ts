import { describe, test, expect } from 'vitest'
import { BLOG_POSTS, BLOG_TOUR_CARDS, blockStrings, type BlogBlock } from '@/lib/blog'
import { experiences, slugify, tourPrice, zonesSold, isZonePriced, type Experience } from '@/lib/experiences'
import { TOUR_ZONES, type TourZone } from '@/lib/tour-zones'
import { isTourPaused } from '@/lib/tour-pause'
import { TAXI, areaClause, BLOG_AREA_FALLBACKS, blogFrom, blogInArea, blogIsGroupPrice, blogNotPerHead, blogPrice, blogPriceNumber, blogShare, blogUnit, taxiByTheHour } from '@/lib/blog-prices'
import { HELP_CATEGORIES, GROUP_PARTY_LIMITS, TOUR_PRICING_SENTENCE } from '@/lib/help-faqs'
import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'

// Taken as soon as the posts have loaded, before any test below calls a helper itself.
const fallbacksWhenThePostsLoaded = [...BLOG_AREA_FALLBACKS]

/**
 * A post or a help answer that quotes one of our tours has to quote what the rate card charges, in the unit the card
 * charges it in: a price for the group once split "three ways" into a share of a price two changes old.
 *
 * What this file reads, in every post that is not about a ride (tests/unit/blog-ride-prices.spec.ts has those): each
 * "$123" (never "US$25", which is how the posts write someone else's price), in a paragraph, an answer or a table row.
 * Each amount is held to the tour linked before it in the same passage, or to the first one after it when none comes
 * before:
 *  - it must be a price that tour's card charges a party of 1 to 8, or one guest's share of such a price;
 *  - "for up to N" after it: the tour must be one price for the party, N its card's number, and the amount that price;
 *  - "per person", "a head" or "each" after it: a price for one guest of a per-person tour, or a share of a group price;
 *  - "for N hours" after it: the tour's own length;
 *  - "picked up in <area>" after it: that area's price.
 * An amount in a passage that links no tour fails: nobody could say what it is the price of.
 *
 * A clause that quotes one pickup area's price is written through blogInArea (lib/blog-prices), which also holds what
 * to print once that area is no longer sold: an area can be switched off at the prices desk, and neither a false
 * sentence nor a failed build is acceptable then. This file fails when a post is on that other wording, so the passage
 * gets rewritten.
 *
 * What it cannot see, so nobody relies on it for these: a unit put in other words ("the two of you pay"); our own price
 * written "US$180"; a helper called with the right tour and the wrong party size. The rule for writers is in
 * lib/blog-words: use the helpers.
 */

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
const bySlug = new Map(experiences.map((e) => [slugify(e.title), e]))
const byId = (id: number) => experiences.find((e) => e.id === id)!

/** A pickup region as the posts name it (lib/tour-zones). One region: the two islands, all priced as Nassau. */
const PLACES: Array<[RegExp, TourZone]> = [[/^(Nassau|Cable Beach|Paradise Island)/, 'nassau']]
const PLACE = '(Nassau|Cable Beach|Paradise Island)'
const zoneOfPlace = (name: string) => PLACES.find(([re]) => re.test(name))?.[1]

/** The guides that quote rides: every "$" in them is a fare, read by blog-ride-prices.spec.ts. */
const RIDE_GUIDES = new Set(['nassau-airport-transfer-prices', 'nassau-airport-to-atlantis-paradise-island', 'nassau-airport-to-baha-mar-cable-beach', 'nassau-airport-to-cruise-port', 'where-to-stay-nassau'])

/** The passages of a post: a paragraph, an answer, a list item, and a table row read as one line. */
const passages = (b: BlogBlock): string[] => (b.type === 'table' ? [b.caption, ...b.rows.map((r) => r.join(' | '))] : b.type === 'sources' ? [] : blockStrings(b))

const zonesOf = (e: Experience): Array<TourZone | undefined> => (isZonePriced(e.pricing) ? [undefined, ...zonesSold(e.pricing)] : [undefined])
const flatGroup = (e: Experience) => e.pricing.mode === 'group' && !e.pricing.perPersonAddon

/** Every total a party of 1 to 8 pays, from the given area or from any, and each guest's share of one. */
function prices(e: Experience, zone?: TourZone): Set<number> {
  const out = new Set<number>()
  for (const z of zone ? [zone] : zonesOf(e)) {
    for (let n = 1; n <= 8; n++) {
      const total = tourPrice(e.pricing, n, z)
      out.add(total)
      out.add(Math.ceil(total / n))
    }
  }
  return out
}
/** The one price a group tour charges a party it covers, from each area. */
const flatPrices = (e: Experience) => new Set(zonesOf(e).map((z) => tourPrice(e.pricing, e.pricing.tierMax, z)))
/** What one guest pays: alone, or as their share of any party up to 12 (bigger parties can pay less each). */
function guestPrices(e: Experience): Set<number> {
  const out = new Set<number>()
  for (const z of zonesOf(e)) for (let n = 1; n <= 12; n++) out.add(Math.ceil(tourPrice(e.pricing, n, z) / n))
  return out
}
/** A share of a group price: the flat price over 2 to tierMax guests, or a bigger party's total over its size. */
function shares(e: Experience): Set<number> {
  const out = new Set<number>()
  for (const z of zonesOf(e)) for (let n = 2; n <= 12; n++) out.add(Math.ceil(tourPrice(e.pricing, n, z) / n))
  return out
}

interface Quote { post: string; passage: string; amount: number; after: string; tour: Experience }

const quotes: Quote[] = []
const unowned: string[] = []
const deadLinks: string[] = []
const pausedLinks: string[] = []
let linkedPassages = 0
// "$180", never "US$25" (someone else's price), never part of a longer token.
const AMOUNT = /(?<![A-Za-z$])\$([0-9][0-9,]*)(?![0-9])/g
const LINK = /\]\(\/experience\/([a-z0-9-]+)\)/g

for (const post of BLOG_POSTS) {
  for (const s of [post.title, post.excerpt, ...post.body.flatMap(passages)]) {
    const links = Array.from(s.matchAll(LINK)).map((m) => ({ slug: m[1], at: m.index ?? 0 }))
    for (const l of links) {
      const e = bySlug.get(l.slug)
      if (!e) deadLinks.push(`${post.slug}: /experience/${l.slug}`)
      else if (isTourPaused(e.id)) pausedLinks.push(`${post.slug}: /experience/${l.slug}`)
    }
    if (links.length) linkedPassages++
    if (RIDE_GUIDES.has(post.slug)) continue
    const named = links.filter((l) => bySlug.has(l.slug)).map((l) => ({ tour: bySlug.get(l.slug)!, at: l.at }))
    for (const m of Array.from(s.matchAll(AMOUNT))) {
      const at = m.index ?? 0
      const amount = Number(m[1].replace(/,/g, ''))
      if (!named.length) { unowned.push(`${post.slug}: $${amount} in "${s.slice(0, 120)}"`); continue }
      // The tour linked before the amount, the nearest one; with none before it, the first one after.
      const before = named.filter((n) => n.at <= at)
      quotes.push({ post: post.slug, passage: s, amount, after: s.slice(at + m[0].length, at + m[0].length + 80), tour: (before.length ? before[before.length - 1] : named[0]).tour })
    }
  }
}

const say = (q: Quote, why: string) => `${q.post}: $${q.amount} ${why} (${q.tour.title}) :: ${q.passage.slice(0, 170)}`

describe('blog posts quote the prices the rate cards charge', () => {
  test('the posts link real tours on sale, every "$" belongs to one, and there is something to check', () => {
    expect(deadLinks).toEqual([])
    expect(pausedLinks).toEqual([])
    expect(unowned).toEqual([])
    // If these ever read zero the test has stopped looking at anything.
    expect(linkedPassages).toBeGreaterThanOrEqual(8)
    expect(quotes.length).toBeGreaterThanOrEqual(7)
    // Every tour on sale is quoted somewhere in the journal.
    expect(new Set(quotes.map((q) => q.tour.id))).toEqual(new Set(experiences.filter((e) => !isTourPaused(e.id)).map((e) => e.id)))
  })

  test('every dollar amount beside a tour is a price that tour charges, or a guest\'s share of one', () => {
    expect(quotes.filter((q) => !prices(q.tour).has(q.amount)).map((q) => say(q, 'is not a price of the tour named nearest it'))).toEqual([])
    // The check can fail: no two tours share a headline price.
    const headline = experiences.map((e) => tourPrice(e.pricing, 1))
    expect(new Set(headline).size).toBe(headline.length)
  })

  test('"for up to N" follows only a group tour\'s own flat price, with that card\'s number', () => {
    const wrong: string[] = []
    let checked = 0
    for (const q of quotes) {
      const m = /^\s*for up to (\w+)/.exec(q.after)
      if (!m) continue
      checked++
      const said = WORDS.indexOf(m[1].toLowerCase()) >= 0 ? WORDS.indexOf(m[1].toLowerCase()) : Number(m[1])
      if (!flatGroup(q.tour)) wrong.push(say(q, `is called a price "for up to ${m[1]}", and the tour is not one price for the party`))
      else if (said !== q.tour.pricing.tierMax) wrong.push(say(q, `is said to cover up to ${m[1]}; the card covers ${q.tour.pricing.tierMax}`))
      else if (!flatPrices(q.tour).has(q.amount)) wrong.push(say(q, 'is not the flat price the card charges a party it covers'))
    }
    expect(wrong).toEqual([])
    expect(checked).toBeGreaterThanOrEqual(6)
  })

  test('"per person", "a head" and "each" follow one guest\'s price, never a party\'s total', () => {
    const wrong: string[] = []
    for (const q of quotes) {
      if (!/^\s*(per person|per guest|a person|a head|each\b)/.test(q.after)) continue
      if (flatGroup(q.tour)) { if (!shares(q.tour).has(q.amount)) wrong.push(say(q, 'is called per person, and the tour is one price for the party')) }
      else if (!guestPrices(q.tour).has(q.amount)) wrong.push(say(q, 'is called per person and is not what one guest pays'))
    }
    expect(wrong).toEqual([])
  })

  test('"for one person" is said only of a tour where every guest adds to the price', () => {
    expect(quotes.filter((q) => /^\s*for one person/.test(q.after) && !q.tour.pricing.perPersonAddon).map((q) => say(q, 'is called a price for one person'))).toEqual([])
  })

  test('"for four hours" after a price is the tour\'s own length, and so is every "about N hours" beside its link', () => {
    for (const q of quotes) {
      const m = /^\s*for (\w+) hours/.exec(q.after)
      if (m) expect(q.tour.duration, say(q, 'is for another length')).toBe(`${WORDS.indexOf(m[1])} hrs`)
    }
    let checked = 0
    for (const post of BLOG_POSTS) for (const s of post.body.flatMap(passages)) {
      const links = Array.from(s.matchAll(LINK)).map((m) => ({ tour: bySlug.get(m[1])!, at: m.index ?? 0 }))
      for (const m of Array.from(s.matchAll(/\babout (\d+) hours/g))) {
        if (!links.length) continue
        const before = links.filter((l) => l.at <= (m.index ?? 0))
        checked++
        expect((before.length ? before[before.length - 1] : links[0]).tour.duration, `${post.slug}: ${s.slice(0, 120)}`).toBe(`${m[1]} hrs`)
      }
    }
    expect(checked).toBeGreaterThanOrEqual(4)
  })

  test('a price said to be from a pickup area is that area\'s price', () => {
    const wrong: string[] = []
    let checked = 0
    for (const q of quotes) {
      const m = new RegExp(`^[^.$;(]{0,45}?picked up in ${PLACE}`).exec(q.after) ?? new RegExp(`^\\s*in ${PLACE}`).exec(q.after)
      if (!m || !isZonePriced(q.tour.pricing)) continue
      const zone = zoneOfPlace(m[1])
      checked++
      if (!zone || !zonesSold(q.tour.pricing).includes(zone)) wrong.push(say(q, `is said to be from ${m[1]}, where the card has no price`))
      else if (!prices(q.tour, zone).has(q.amount)) wrong.push(say(q, `is not the price from ${m[1]}`))
    }
    expect(wrong).toEqual([])
    expect(checked).toBeGreaterThanOrEqual(1)
  })

  test('the half day with a driver is set beside the hourly taxi fare only while the comparison is true', () => {
    const DRIVER = 203
    const text = BLOG_POSTS.find((p) => p.slug === 'getting-around-nassau')!.body.flatMap(blockStrings).join(' ')
    const hours = Number(/^(\d+) hrs$/.exec(byId(DRIVER).duration)![1])
    const car = TAXI.firstHour.upToFive + (hours - 1) * 2 * TAXI.halfHour.upToFive
    const van = TAXI.firstHour.larger + (hours - 1) * 2 * TAXI.halfHour.larger
    expect([taxiByTheHour(hours, 'upToFive'), taxiByTheHour(hours, 'larger')].map((n) => n.toFixed(2))).toEqual([car.toFixed(2), van.toFixed(2)])
    const holds = Math.abs(blogPriceNumber(DRIVER, 5) - car) <= 10 && blogPriceNumber(DRIVER, 7) < van
    expect(text.includes('about what the hourly taxi costs for up to five of you, and less than it for six or seven')).toBe(holds)
  })
})

describe('the tour a guide ends on', () => {
  test('each card is a tour on sale, and the guide above it links that tour', () => {
    expect(BLOG_TOUR_CARDS).toEqual({ 'one-day-in-nassau-from-a-cruise-ship': 201, 'things-to-see-in-nassau': 201, 'nassau-fish-fry-and-flamingos': 202, 'getting-around-nassau': 203 })
    for (const [slug, id] of Object.entries(BLOG_TOUR_CARDS)) {
      expect(isTourPaused(id), slug).toBe(false)
      const text = BLOG_POSTS.find((p) => p.slug === slug)!.body.flatMap(blockStrings).join(' ')
      expect(text, slug).toContain(`(/experience/${slugify(byId(id).title)})`)
    }
  })

  test('the cruise guide offers a tour only in a plan it fits, an hour to spare', () => {
    const body = BLOG_POSTS.find((p) => p.slug === 'one-day-in-nassau-from-a-cruise-ship')!.body
    let hours = 0
    let checked = 0
    for (const b of body) {
      if (b.type === 'h2') { hours = WORDS.indexOf(/^(\w+) hours:/.exec(b.text)?.[1].toLowerCase() ?? 'zero'); continue }
      if (!hours || b.type !== 'p') continue
      for (const m of Array.from(b.text.matchAll(LINK))) {
        checked++
        expect(Number(/^(\d+) hrs$/.exec(bySlug.get(m[1])!.duration)![1]), `${hours} hours ashore: ${m[1]}`).toBeLessThanOrEqual(hours - 1)
      }
    }
    expect(checked).toBe(3)
  })
})

describe('the helpers the posts quote with', () => {
  test('the unit is read from the card', () => {
    // Every tour is picked up in one region (lib/catalogue), so its headline is one price, with no "from": a "from"
    // says the price depends on where we pick the guest up, and here it does not. Every tour is one price for the
    // group, whose headline says whom it covers in the card's own number: "for up to five people".
    // The shapes no tour has today (per person, a per-guest add-on, several regions) are in blog-prices-shapes.spec.ts.
    for (const e of experiences) {
      expect(zonesSold(e.pricing), `tour ${e.id}`).toHaveLength(1)
      const party = e.pricing.mode === 'group' && !e.pricing.perPersonAddon
      const unit = e.pricing.mode !== 'group' ? 'per person' : e.pricing.perPersonAddon ? 'for one person' : `for up to ${WORDS[e.pricing.tierMax]} people`
      expect(blogUnit(e.id), `tour ${e.id}`).toBe(unit)
      expect(blogFrom(e.id), `tour ${e.id}`).toBe(`$${tourPrice(e.pricing, 1)} ${unit}`)
      expect(blogFrom(e.id)).toBe(`$${e.price} ${unit}`)
      expect(blogFrom(e.id)).not.toMatch(/^from /)
      expect(blogIsGroupPrice(e.id), `tour ${e.id}`).toBe(party)
      expect(blogNotPerHead(e.id), `tour ${e.id}`).toBe(party ? ' rather than per head' : '')
      // One price for the party it covers: the first guest and the last of them pay the same.
      if (party) expect(tourPrice(e.pricing, e.pricing.tierMax)).toBe(tourPrice(e.pricing, 1))
    }
    expect(experiences.filter((e) => blogIsGroupPrice(e.id)).length).toBeGreaterThan(0)
  })

  test('a share is the total over the party, rounded up, never less than the share', () => {
    for (const [id, party, zone] of [[201, 3, 'nassau'], [202, 7, 'nassau'], [203, 6, 'nassau'], [201, 5, undefined], [202, 4, undefined], [203, 8, undefined]] as const) {
      const total = tourPrice(byId(id).pricing, party, zone)
      // One named area's share comes through the area clause; without an area, blogShare.
      const printed = zone ? areaClause(byId(id).pricing, party, zone, (_price, share) => share, 'not sold from there') : blogShare(id, party)
      const share = Number(printed.slice(1))
      expect(printed).toMatch(/^\$[0-9]+$/)
      expect(share * party).toBeGreaterThanOrEqual(total)
      expect((share - 1) * party).toBeLessThan(total)
    }
    for (const e of experiences) for (const party of [1, 5, 8]) {
      expect(blogPrice(e.id, party)).toBe(`$${tourPrice(e.pricing, party)}`)
      expect(blogPriceNumber(e.id, party)).toBe(tourPrice(e.pricing, party))
    }
    // Without an area, a tour priced by area answers with its cheapest area: a "from".
    expect(blogPrice(201, 1)).toBe(`$${Math.min(...zonesSold(byId(201).pricing).map((z) => tourPrice(byId(201).pricing, 1, z)))}`)
  })

  test('a clause about one pickup area prints that area\'s price while it is sold', () => {
    const city = byId(201)
    // Sold from there: that area's own price and share reach the sentence.
    expect(blogInArea(201, 1, 'nassau', (price) => `${price} picked up in Nassau`, 'the other wording')).toBe(`$${tourPrice(city.pricing, 1, 'nassau')} picked up in Nassau`)
    expect(blogInArea(201, 4, 'nassau', (_price, share) => `about ${share}`, 'the other wording')).toBe(`about $${Math.ceil(tourPrice(city.pricing, 4, 'nassau') / 4)}`)
    // Past the party a card covers, each guest adds to it, and the clause follows.
    expect(blogInArea(202, 8, 'nassau', (price, share) => `${price}, ${share} each`, 'the other wording')).toBe(`$${tourPrice(byId(202).pricing, 8, 'nassau')}, $${Math.ceil(tourPrice(byId(202).pricing, 8, 'nassau') / 8)} each`)
    // A tour that is one price from everywhere has no area price to quote.
    const everywhere = { mode: 'group' as const, baseRate: 200, tierMax: 4, extraPerPerson: 50 }
    expect(areaClause(everywhere, 2, 'nassau', (price) => `${price} picked up in Nassau`, 'one price everywhere')).toBe('one price everywhere')
    // The other wording for a region a tour is not sold from, and for an area the prices desk leaves off a card, needs a
    // second region, which this site does not have (lib/tour-zones): blog-prices-shapes.spec.ts adds one and checks both
    // there, along with the trap (tourPrice alone gives the cheapest area's price) and that the clause never throws.
  })

  test('no post is on its other wording today: every pickup area a post quotes is still sold', () => {
    // If this fails, the site is fine (it published, and the sentence it printed is true), but the post was
    // written around an area that is no longer sold. Read the passage and rewrite it.
    expect(fallbacksWhenThePostsLoaded).toEqual([])
    // Every area price in a post goes through pickedUpInNassau, which is blogInArea with the tour's own unit.
    const read = (f: string) => readFileSync(resolve(process.cwd(), 'lib', f), 'utf8')
    expect(read('blog-words.ts')).toMatch(/export function pickedUpInNassau\(id: number\): string \{\s*return blogInArea\(id, 1, 'nassau', /)
    const posts = readdirSync(resolve(process.cwd(), 'lib')).filter((n) => /^blog-posts-.*\.ts$/.test(n))
    expect(posts.map((f) => (read(f).match(/pickedUpInNassau\([A-Z0-9]+\)/g) ?? []).length).reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(1)
    for (const f of posts) expect(read(f), `${f} types a pickup area beside a price`).not.toMatch(/blog(Price|From|Unit)\([^)]*\)\}[^`'.]{0,40}picked up in/)
    // And no post passes an area to the plain helpers, where the area's name would be typed beside a price
    // that is not tied to it (TypeScript refuses a third argument; this reads the source as well).
    const AREA_ARG = new RegExp(`blog(Price|Share)\\([^)]*'(${TOUR_ZONES.join('|')})'`)
    for (const f of readdirSync(resolve(process.cwd(), 'lib')).filter((n) => /^blog.*\.ts$/.test(n) && n !== 'blog-prices.ts')) {
      expect(read(f), f).not.toMatch(AREA_ARG)
      expect(read(f), f).not.toMatch(/blog(Price|Share)\(\s*\w+\s*,[^,)]*,/)
    }
  })
})

describe('the help page says who a group price covers from the cards', () => {
  test('the party sizes named are the ones the group cards cover', () => {
    const limits = Array.from(new Set(experiences.filter((e) => e.pricing.mode === 'group').map((e) => e.pricing.tierMax))).sort((a, b) => a - b)
    // Every tour is one price for the group; the help answer names exactly the party sizes the cards cover.
    expect(limits.length).toBeGreaterThan(0)
    expect(GROUP_PARTY_LIMITS.split(/, | or /).map(Number)).toEqual(limits)
    expect(TOUR_PRICING_SENTENCE).toContain(`up to ${GROUP_PARTY_LIMITS} guests`)
    expect(TOUR_PRICING_SENTENCE).not.toBe('Every tour is priced per person.')
    const answer = HELP_CATEGORIES.flatMap((c) => c.faqs).find((f) => f.q === 'Can I book for a group?')?.a ?? ''
    expect(answer).toContain(`Yes. ${TOUR_PRICING_SENTENCE}`)
    // The tours are private (your group only), never "shared".
    expect(answer).toMatch(/private/i)
    expect(answer).not.toMatch(/\bshared\b/i)
    for (const f of HELP_CATEGORIES.flatMap((c) => c.faqs)) expect(`${f.q} ${f.a}`, f.q).not.toMatch(/\$\{|\bundefined\b|\bNaN\b/)
  })
})
