import { afterEach, describe, expect, test, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import ReviewCarousel from '@/components/ReviewCarousel'
import PickupQuote from '@/components/transfers/PickupQuote'
import { experiences } from '@/lib/experiences'
import { PARTNER_LISTING, PARTNER_RATING, PARTNER_REVIEWS, PICKUP_QUOTE, type PartnerReview } from '@/lib/partner-reviews'

/**
 * What travellers say about the local team, on the transfer pages (lib/partner-reviews, components/ReviewCarousel).
 *
 * Since Dec 20 2026 the team's Google reviews, from the owner's paste (docs/partners/jermaine-google-reviews.md), and
 * the listing's score and count by the owner's word (5.0, from 20 reviews). The rules are a
 * check that the lists are put through as they stand, shown here catching each fault in made-up reviews: every quote
 * word for word from a source kept in docs/partners, a reviewer as a first name and an initial, the operator never
 * named, nothing on price, WhatsApp or a guide, the score (once there is one) said as the team's and never the site's,
 * no stars on a single review and no review markup.
 */

const ROOT = process.cwd()
const src = (p: string) => readFileSync(join(ROOT, p), 'utf8')
const flat = (s: string) => s.replace(/\s+/g, ' ').trim()
const draw = (component: Parameters<typeof createElement>[0], props: object = {}) => renderToStaticMarkup(createElement(component as never, props))

type Rating = NonNullable<typeof PARTNER_RATING>
type Quote = NonNullable<typeof PICKUP_QUOTE>
type Listing = NonNullable<typeof PARTNER_LISTING>
interface Shown { reviews: PartnerReview[]; listing: Listing | null; rating: Rating | null; pickup: Quote | null; source: string }

/** Everything wrong with a set of reviews, in words: nothing, when they may be shown. */
function faults({ reviews, listing, rating, pickup, source }: Shown): string[] {
  const body = flat(source)
  const out: string[] = []
  for (const r of [...reviews, ...(pickup ? [pickup] : [])]) {
    // The quote follows its reviewer's own name in the source, before anyone else's words.
    const at = body.indexOf(`${r.reviewer} `)
    if (at < 0) out.push(`${r.reviewer} is not in the source`)
    else if (body.indexOf(flat(r.quote), at) < 0) out.push(`${r.reviewer}: not their words`)
    // The initial is a surname's: the first of two in a Spanish name, else the last.
    const [first, ...rest] = r.reviewer.split(' ')
    if (!rest.some((w) => `${first} ${w[0]}.` === r.name)) out.push(`${r.reviewer} shows as ${r.name}`)
    if (/jermaine|viator|getyourguide/i.test(r.quote)) out.push(`${r.reviewer}: the quote names the operator or another seller`)
    // His fares are not the site's, which carry the booking service and the card's fee; the site offers no WhatsApp line
    // and no separate guide.
    if (/pric|cheap|afford|\bfares?\b|hailing|\$|whatsapp|\bguides?\b/i.test(r.quote)) out.push(`${r.reviewer}: the quote is about price, WhatsApp or a guide`)
    // A run of whole sentences: it starts as a sentence does.
    if (!/^[A-Z]/.test(r.quote)) out.push(`${r.reviewer}: the quote starts in the middle of a sentence`)
  }
  for (const r of reviews) if (r.highlight && !r.quote.includes(r.highlight)) out.push(`${r.reviewer}: the heavier phrase is not in the quote`)
  if (new Set(reviews.map((r) => r.reviewer)).size !== reviews.length) out.push('a reviewer is shown twice')
  // The band says where the reviews are from on every card; a score is said only once it has been read, from there.
  if (reviews.length && !listing) out.push('reviews with no listing to say they are from: the band draws nothing')
  if (rating && !reviews.length) out.push('a score with no reviews to show')
  if (rating && !(body.includes(rating.score) && (rating.count === null || body.includes(`${rating.count} reviews`)))) out.push("the score and the count are not the source's")
  if (rating && listing && rating.site !== listing.site) out.push("the score is another listing's")
  return out
}

const SOURCES = readdirSync(join(ROOT, 'docs/partners')).filter((f) => /review/i.test(f))

describe('what the transfer pages quote today', () => {
  test('six reviews from the team\'s Google listing, its 5.0 from 20 reviews, and the line under the Book button', () => {
    expect(PARTNER_REVIEWS).toHaveLength(6)
    expect(PARTNER_LISTING).toEqual({ site: 'Google', readOn: '2026-12-20' })
    expect(PARTNER_RATING).toEqual({ score: '5.0', count: 20, site: 'Google', readOn: '2026-12-20' })
    expect(SOURCES).toEqual(['jermaine-google-reviews.md'])
    const source = src('docs/partners/jermaine-google-reviews.md')
    expect(source).toContain('by the owner\'s word the same day ("it is 5 stars"): 5.0')
    expect(source).toContain('by the owner\'s word ("it has\n20 reviews\'"): 20 reviews')
    // The twenty in the paste: each reviewer's line is followed by their standing on the listing ("Local Guide", "N reviews").
    expect(source.split('\n---\n')[1].match(/\n(?:Local Guide·)?\d+ reviews?(?:·\d+ photos?)?\n/g)).toHaveLength(PARTNER_RATING!.count!)
    const html = draw(ReviewCarousel, { className: 'rv--xfer', action: { label: 'Get your fare', href: '#quote' } })
    expect(html.match(/<li class="rv-card"/g)).toHaveLength(6)
    const said = flat(html.replace(/<[^>]*>/g, ' '))
    expect(said).toContain('5.0 out of 5 on Google, 20 reviews of the team that drives you')
    expect(html.match(/<span class="rv-stars" aria-hidden="true">(?:<svg[\s\S]*?<\/svg>){5}<\/span>/g)).toHaveLength(1)
    for (const card of html.match(/<li class="rv-card"[\s\S]*?<\/li>/g)!) expect(card).not.toMatch(/rv-stars|★|out of 5/)
    expect(draw(PickupQuote)).toContain('On time and super friendly, to and from airport.')
    const area = src('app/transfers/to/[area]/page.tsx')
    expect(area).toContain('{PICKUP_QUOTE ? (')
    expect(area).toContain('{PARTNER_LISTING && PARTNER_REVIEWS.length ? (')
    expect(area).toContain('` (${PARTNER_RATING.score} from ${PARTNER_RATING.count} reviews)`')
  })

  test('the line under the Book button is a run of a review the band shows, under the same name', () => {
    const shown = PARTNER_REVIEWS.find((r) => r.reviewer === PICKUP_QUOTE!.reviewer)
    expect(shown?.name).toBe(PICKUP_QUOTE!.name)
    expect(shown!.quote).toContain(PICKUP_QUOTE!.quote)
  })

  test('a tour nobody has rated says so on its card, and carries no score', () => {
    for (const e of experiences) expect([e.rating, e.reviews], e.title).toEqual([0, 0])
    for (const f of ['components/ExpCard.tsx', 'components/MobileShort.tsx', 'components/ExperienceDetail.tsx']) expect(src(f), f).toMatch(/reviews > 0 \?/)
  })

  test('no page, email or agent tool claims a rating, a count of reviews or an award', () => {
    const walk = (dir: string): string[] => readdirSync(join(ROOT, dir)).flatMap((name) => {
      const rel = `${dir}/${name}`
      return statSync(join(ROOT, rel)).isDirectory() ? walk(rel) : /\.(tsx?|html)$/.test(name) ? [rel] : []
    })
    const claim = /\b(?:highly|top|best)[- ]rated\b|\b(?:five|5)[- ]stars?\b|\bout of (?:5|five)\b|\b(?:loved|trusted|recommended) by\b|\baward[- ]winning\b|\b\d[\d,]* (?:\w+ )?reviews\b|★/i
    // The band itself, which draws only once there are reviews, and the one line that says whose they are.
    const onceThereAreSome = ['components/ReviewCarousel.tsx', 'app/transfers/to/[area]/page.tsx']
    const found = ['app', 'components', 'lib', 'emails'].flatMap(walk).filter((f) => !onceThereAreSome.includes(f)).flatMap((f) => {
      const code = src(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1')
      return Array.from(code.matchAll(new RegExp(claim, 'gi')), (m) => `${f}: ${m[0]}`)
    })
    expect(found).toEqual([])
  })
})

describe('a review may be shown only as it was written', () => {
  const SOURCE = `Listing A, read for this test.
    4.9 212 reviews
    Andrea Cole Smith  3 reviews
    Our driver was at the port before us and knew every step of the Queen's Staircase.
    Marcus Reid  Local guide
    On time, kind, and the kids loved the flamingos.`
  const GOOD: Shown = {
    source: SOURCE,
    listing: { site: 'Listing A', readOn: '2026-12-20' },
    rating: { score: '4.9', count: 212, site: 'Listing A', readOn: '2026-12-20' },
    reviews: [
      { reviewer: 'Andrea Cole Smith', name: 'Andrea C.', quote: "Our driver was at the port before us and knew every step of the Queen's Staircase.", highlight: 'at the port before us' },
      { reviewer: 'Marcus Reid', name: 'Marcus R.', quote: 'On time, kind, and the kids loved the flamingos.', translated: 'French' },
    ],
    pickup: { reviewer: 'Marcus Reid', name: 'Marcus R.', quote: 'On time, kind', note: 'on Listing A' },
  }
  const [andrea, marcus] = GOOD.reviews

  test('the check passes honest ones and names each way a review can be wrong', () => {
    expect(faults(GOOD)).toEqual([])
    const one = (r: Partial<PartnerReview>) => faults({ ...GOOD, reviews: [{ ...andrea, ...r }, marcus] })
    expect(one({ quote: 'Our driver was at the port before us and knew every step.', highlight: undefined })).toEqual(['Andrea Cole Smith: not their words'])
    expect(one({ reviewer: 'Andrea Stone', name: 'Andrea S.' })).toEqual(['Andrea Stone is not in the source'])
    expect(one({ name: 'Andrea Cole Smith' })).toEqual(['Andrea Cole Smith shows as Andrea Cole Smith'])
    expect(one({ highlight: 'the best driver in Nassau' })).toEqual(['Andrea Cole Smith: the heavier phrase is not in the quote'])
    expect(faults({ ...GOOD, reviews: [andrea, andrea] })).toEqual(['a reviewer is shown twice'])
    expect(faults({ ...GOOD, rating: null })).toEqual([])
    expect(faults({ ...GOOD, listing: null })).toEqual(['reviews with no listing to say they are from: the band draws nothing'])
    expect(faults({ ...GOOD, rating: { ...GOOD.rating!, site: 'Listing B' } })).toEqual(["the score is another listing's"])
    expect(faults({ ...GOOD, reviews: [] })).toEqual(['a score with no reviews to show'])
    expect(faults({ ...GOOD, rating: { ...GOOD.rating!, count: 300 } })).toEqual(["the score and the count are not the source's"])
    const named = { ...andrea, quote: 'Jermaine was at the port before us.', highlight: undefined }
    expect(faults({ ...GOOD, source: SOURCE.replace(andrea.quote, named.quote), reviews: [named, marcus] })).toEqual(['Andrea Cole Smith: the quote names the operator or another seller'])
    for (const said of ['The prices were better than just hailing a taxi.', 'We sorted the pickup on WhatsApp.', 'A fantastic tour guide!']) {
      const r = { ...andrea, quote: said, highlight: undefined }
      expect(faults({ ...GOOD, source: SOURCE.replace(andrea.quote, said), reviews: [r, marcus] }), said).toEqual(['Andrea Cole Smith: the quote is about price, WhatsApp or a guide'])
    }
    const half = { ...andrea, quote: 'was at the port before us and knew every step of the Queen\'s Staircase.', highlight: undefined }
    expect(one(half)).toEqual(['Andrea Cole Smith: the quote starts in the middle of a sentence'])
  })

  test("the site's own lists pass it, against the sources kept in docs/partners", () => {
    const source = SOURCES.map((f) => src(`docs/partners/${f}`)).join('\n')
    expect(faults({ reviews: PARTNER_REVIEWS, listing: PARTNER_LISTING, rating: PARTNER_RATING, pickup: PICKUP_QUOTE, source })).toEqual([])
    if (!PARTNER_REVIEWS.length) expect(SOURCES, 'a source with nothing quoted from it').toEqual([])
  })

  describe('and the band that shows them', () => {
    afterEach(() => { vi.doUnmock('@/lib/partner-reviews'); vi.resetModules() })
    const band = async (rating: Rating | null = GOOD.rating) => {
      vi.resetModules()
      vi.doMock('@/lib/partner-reviews', () => ({ PARTNER_REVIEWS: GOOD.reviews, PARTNER_LISTING: GOOD.listing, PARTNER_RATING: rating, PICKUP_QUOTE: GOOD.pickup }))
      const { default: Band } = await import('@/components/ReviewCarousel')
      const { default: Line } = await import('@/components/transfers/PickupQuote')
      return { html: draw(Band, { action: { label: 'Get your fare', href: '#quote' } }), line: draw(Line) }
    }
    const words = (html: string) => flat(html.replace(/<[^>]*>/g, ' ').replace(/&#x27;/g, "'").replace(/&rsquo;/g, '’'))

    test('says the score as the team\'s, with five stars there and none on a review', async () => {
      const { html } = await band()
      expect(words(html)).toContain('4.9 out of 5 on Listing A, 212 reviews of the team that drives you')
      expect(html.match(/<span class="rv-stars" aria-hidden="true">(?:<svg[\s\S]*?<\/svg>){5}<\/span>/g)).toHaveLength(1)
      for (const card of html.match(/<li class="rv-card"[\s\S]*?<\/li>/g)!) expect(card).not.toMatch(/rv-stars|★|out of 5/)
    })

    test('with no score, says only whose reviews they are: no number and no stars', async () => {
      const { html } = await band(null)
      expect(words(html)).toContain('Reviews on Listing A of the team that drives you, quoted word for word')
      expect(html).not.toMatch(/rv-score|rv-stars|out of 5/)
    })

    test('with a score and no count, the score alone, as the listing\'s', async () => {
      const { html } = await band({ ...GOOD.rating!, count: null })
      expect(words(html)).toContain('4.9 out of 5 Listing A rating of the team that drives you')
      expect(words(html)).not.toMatch(/\d+ reviews/)
    })

    test('prints each quote whole under a first name and an initial, its own phrase set heavier', async () => {
      const { html, line } = await band()
      const cards = html.match(/<li class="rv-card"[\s\S]*?<\/li>/g)!
      expect(cards).toHaveLength(2)
      expect(words(cards[0])).toContain("Our driver was at the port before us and knew every step of the Queen's Staircase.")
      expect(cards[0]).toContain('<strong>at the port before us</strong>')
      expect(words(cards[0])).toContain('Andrea C.')
      expect(words(html)).not.toMatch(/Andrea Cole|Marcus Reid/)
      expect(words(line)).toBe('“On time, kind” Marcus R. on Listing A')
    })

    test('credits the listing each review came from, and says when its words are a translation', async () => {
      const { html } = await band()
      expect(words(html)).toContain('translated from French')
      // These are Listing A's: a card that says they are another site's gives a guest the wrong place to check them.
      expect(Array.from(html.matchAll(/[^<>"]*Google[^<>"]*/g), (m) => m[0])).toEqual([])
    })
  })

  test('no review is marked up anywhere on the site', () => {
    for (const f of ['components/ReviewCarousel.tsx', 'components/transfers/TransfersView.tsx', 'app/transfers/to/[area]/page.tsx', 'app/transfers/[resort]/page.tsx', 'app/transfers/page.tsx', 'app/experience/[slug]/page.tsx', 'app/layout.tsx', 'lib/organization-ld.ts', 'lib/structured-data.ts']) {
      expect(src(f).replace(/\/\/[^\n]*/g, ''), f).not.toMatch(/['"]@type['"]:\s*['"](Review|AggregateRating)['"]|aggregateRating/)
    }
  })
})

describe('the band itself', () => {
  test('nothing moves by itself, the arrows are named and wrap, a move is spoken', () => {
    const carousel = src('components/ReviewCarousel.tsx')
    // No motion of its own (WCAG 2.2.2 does not arise): no animation, no timer that advances the cards.
    expect(carousel).not.toMatch(/setInterval|autoplay/i)
    expect(carousel).toContain('aria-label="Previous reviews"')
    expect(carousel).toContain('aria-label="Next reviews"')
    expect(carousel.match(/aria-controls=\{railId\}/g)).toHaveLength(2)
    // From the last card on to the first, and back.
    expect(carousel).toContain('const to = dir > 0 ? 0 : max')
    expect(carousel).toContain('aria-live="polite"')
    // Reduced motion: an instant move, no fade.
    expect(carousel).toContain("matchMedia('(prefers-reduced-motion: reduce)')")
    const css = src('app/globals.css')
    expect(css).not.toMatch(/@keyframes rv-/)
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\) \{ \.rv-rail, \.rv-arrow, \.rv-cta \{ transition: none; \} \}/)
    // The arrows are never hidden: beside the cards from 1024px, under them below.
    expect(css).not.toMatch(/\.rv-arrow[^{]*\{[^}]*display: none/)
  })

  test("it ends on the page's booking action, except where a sticky bar offers it", () => {
    expect(src('components/transfers/TransfersView.tsx')).toContain('className="rv--xfer"')
    expect(src('app/transfers/to/[area]/page.tsx')).toContain('className="rv--area"')
    const css = src('app/globals.css')
    // /transfers and the hotel pages show their sticky bar to 600px, the area pages theirs to 899px.
    expect(css).toContain('@media (max-width: 600px) { .rv--xfer .rv-act { display: none; } }')
    expect(css).toContain('@media (max-width: 899px) { .rv--area .rv-act { display: none; } }')
    expect(css).toMatch(/@media \(min-width: 900px\) \{ \.town-bar \{ display: none; \}/)
  })
})
