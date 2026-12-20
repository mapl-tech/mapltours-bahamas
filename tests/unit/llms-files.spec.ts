import { describe, test, expect, beforeAll, vi, afterEach } from 'vitest'
import * as shortRoute from '../../app/llms.txt/route'
import * as fullRoute from '../../app/llms-full.txt/route'
import { cheapestFare } from '../../lib/airport-transfers'
import { TRANSFER_FAQS } from '../../lib/airport-transfers-content'
import { BLOG_POSTS } from '../../lib/blog'
import { experiences, getSlug, tourPrice, zonesSold } from '../../lib/experiences'
import { HELP_CATEGORIES } from '../../lib/help-faqs'
import { noDashes } from '../../lib/llms-text'
import { PAYMENT_METHODS } from '../../lib/payment-methods'
import { CANCELLATION_SUMMARY } from '../../lib/refund-pricing'
import { SOCIAL_PLATFORM_HOMES, brandProfiles } from '../../lib/region'
import { isTourPaused } from '../../lib/tour-pause'

/**
 * /llms.txt and /llms-full.txt. llms.txt is the short file an answer engine reads first, in a set order: the summary
 * with the MCP endpoint, the sister brands, the key facts, what is not sold, the fares, the areas, the tours on sale,
 * how to book, the guides, the policies, and an optional section pointing to /llms-full.txt, which carries every hotel
 * row, each tour in full and the FAQs. Every figure is worked from the helpers checkout uses.
 */
const SITE = 'https://mapltoursbahamas.com'
const SISTERS = 'It is the sister of MAPL Tours Jamaica (mapltours.com) and MAPL Tours Dominican Republic (mapltoursdr.com).'
const onSale = experiences.filter((e) => !isTourPaused(e.id))
const usd = (n: number) => `$${n.toLocaleString('en-US')}`

let body: string
let full: string
beforeAll(async () => {
  body = await shortRoute.GET().text()
  full = await fullRoute.GET().text()
})

describe('llms.txt', () => {
  test('its sections, in order', () => {
    const heads = ['# MAPL Tours Bahamas\n', '\n> ', SISTERS, '\n## Key facts\n', '\n## Not sold online\n', '\n## Ride fares\n', '\n## The seven areas\n', '\n## Tours\n', '\n## How to book\n', '\n## Guides\n', '\n## Policies\n', '\n## Optional\n']
    const at = heads.map((h) => body.indexOf(h))
    heads.forEach((h, i) => expect(at[i], h).toBeGreaterThan(-1))
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })

  test('the summary says what we sell, where, from what price, how to book, and the MCP endpoint', () => {
    const summary = body.slice(body.indexOf('\n> ') + 3, body.indexOf('\n', body.indexOf('\n> ') + 3))
    expect(summary).toContain('Nassau and on Paradise Island, The Bahamas')
    expect(summary).toContain('Lynden Pindling International Airport (NAS)')
    expect(summary).toContain(`from ${usd(cheapestFare('one_way'))} one way for 1 or 2 guests`)
    const cheapest = onSale.reduce((a, b) => (b.price < a.price ? b : a))
    expect(summary).toContain(`${onSale.length} private tours, from ${usd(cheapest.price)} for up to ${cheapest.pricing.tierMax} people`)
    expect(summary).toContain(`${SITE}/mcp`)
    expect(summary).toContain('the Nassau Cruise Port')
  })

  test("the key facts are the checkout's own: notice, cancellation, payment, contact", () => {
    const facts = body.slice(body.indexOf('## Key facts'), body.indexOf('## Not sold online'))
    expect(facts).toContain(`Cancellation: ${CANCELLATION_SUMMARY.lead} ${CANCELLATION_SUMMARY.detail}`)
    expect(facts).toContain(`Payment: in US dollars when booking, ${PAYMENT_METHODS}, through Stripe.`)
    expect(facts).toContain('Contact: contact@mapltoursbahamas.com')
    expect(facts).toContain('close 12 hours before the pickup')
    expect(facts).toContain('A tour day counts from midnight Nassau time')
    expect(facts).toContain('put the ship and its all-aboard time in the note at checkout')
    expect(facts).toContain('Your driver will be waiting there with your name.')
    expect(facts).toContain('3 hours of it at the airport, because flights to the United States clear US customs in Nassau')
    expect(body).not.toMatch(/cards and Apple Pay/)
  })

  test('what is not sold, and where to ask: another island, a cay with no road, a bigger party', () => {
    const no = body.slice(body.indexOf('## Not sold online'), body.indexOf('## Ride fares'))
    expect(no).toContain('Other islands of The Bahamas (Exuma, Eleuthera, Harbour Island and Grand Bahama, for example) and cays with no road')
    expect(no).toContain('Rides for 8 or more and tours for 13 or more: email contact@mapltoursbahamas.com for a price.')
    expect(no).toContain('every ride and every tour is for one party alone')
  })

  test('each tour on sale: its page, what its price covers, what each guest past that adds, hours, what it is and its ages', () => {
    const tours = body.slice(body.indexOf('\n## Tours\n'), body.indexOf('\n## How to book\n'))
    expect(tours.trim().split('\n').filter((l) => l.startsWith('- ['))).toHaveLength(onSale.length)
    for (const e of onSale) {
      const line = tours.split('\n').find((l) => l.startsWith(`- [${e.title}](${SITE}/experience/${getSlug(e)}): `))
      expect(line, e.title).toBeDefined()
      expect(line).toContain(`${usd(e.price)} ${e.pricing.mode === 'group' ? `for up to ${e.pricing.tierMax} people` : 'per person'}`)
      if (e.pricing.mode === 'group') {
        const steps = Array.from({ length: 12 - e.pricing.tierMax }, (_, i) => tourPrice(e.pricing, e.pricing.tierMax + i + 1, 'nassau') - tourPrice(e.pricing, e.pricing.tierMax + i, 'nassau'))
        expect(line).toContain(`, and ${usd(Math.min(...steps))} to ${usd(Math.max(...steps))} for each guest after that.`)
      }
      expect(line!.includes(', for two or more guests.'), e.title).toBe((e.minGuests ?? 1) === 2)
      expect(line).toContain(`About ${e.duration}, pickup to drop-off.`)
      expect(line).toContain(e.description)
      if (e.ages) expect(line).toContain(`Ages ${e.ages}.`)
      else expect(line).not.toContain('Ages ')
    }
  })

  test('how to book: the MCP server, that no tool charges, the setup page, WebMCP, the checkout and the credit line', () => {
    const book = body.slice(body.indexOf('## How to book'), body.indexOf('## Guides'))
    expect(book).toContain(`our MCP server (Model Context Protocol, streamable HTTP, no sign-in or key) at ${SITE}/mcp`)
    expect(book).toContain('No tool charges')
    expect(book).toContain(`${SITE}/connect`)
    expect(book).toContain('document.modelContext')
    expect(book).toContain('add utm_source with your name')
  })

  test('the guides, newest first, each with its title, page and excerpt', () => {
    expect(BLOG_POSTS.length).toBeGreaterThan(0)
    for (const p of BLOG_POSTS) expect(body).toContain(`- [${p.title}](${SITE}/blog/${p.slug}): ${noDashes(p.excerpt)}`)
  })

  test('the optional section points to llms-full.txt', () => {
    expect(body.slice(body.indexOf('## Optional'))).toContain(`[Everything in full](${SITE}/llms-full.txt)`)
  })
})

describe('llms-full.txt', () => {
  test('is built static and served as text, like llms.txt', async () => {
    for (const route of [shortRoute, fullRoute]) {
      expect(route.dynamic).toBe('force-static')
      expect(route.GET().headers.get('content-type')).toBe('text/plain; charset=utf-8')
    }
  })

  test('each tour on sale in full: price, totals checkout charges, what it is, included, ages, bring, pickup', () => {
    for (const e of onSale) {
      const start = full.indexOf(`### [${e.title}](${SITE}/experience/${getSlug(e)})`)
      expect(start, e.title).toBeGreaterThan(-1)
      const end = full.indexOf('\n### ', start + 4)
      const block = full.slice(start, Math.min(end === -1 ? full.length : end, full.indexOf('\n## ', start)))
      const zone = zonesSold(e.pricing)[0] ?? null
      // Every size to twelve: the group's one price said once, then each bigger party's total.
      const totals = block.match(/Totals, all-in: (.+?)\.\n/)![1].split(', ')
      const said = new Map<number, number>()
      for (const t of totals) {
        const m = /^(\d+)(?: to (\d+))? guests? \$([\d,]+)$/.exec(t)!
        expect(m, t).not.toBeNull()
        for (let n = Number(m[1]); n <= Number(m[2] ?? m[1]); n++) said.set(n, Number(m[3].replace(/,/g, '')))
      }
      expect(said.size, e.title).toBe(12)
      for (let n = 1; n <= 12; n++) expect(said.get(n), `${e.title} for ${n}`).toBe(tourPrice(e.pricing, n, zone))
      expect(totals[0]).toBe(`1 to ${e.pricing.tierMax} guests ${usd(e.price)}`)
      expect(block).toContain(noDashes(e.about ?? e.description))
      for (const item of e.included ?? []) expect(block).toContain(item)
      for (const item of e.notIncluded ?? []) expect(block).toContain(item)
      for (const item of e.bring ?? []) expect(block).toContain(item)
      // A tour that names no ages gets no line about them, never a guess.
      if (e.ages) expect(block).toContain(`- Ages: ${e.ages}.`)
      else expect(block).not.toContain('- Ages:')
      if (e.fromHotel) expect(block).toContain(`- Pickup: ${e.fromHotel.replace(/^Pickup (?=at )/, '')}`)
      if (e.fitness) expect(block).toContain(`- Fitness: ${e.fitness}`)
    }
  })

  test('the rides answers from /transfers and the help answers from /help, once each', () => {
    for (const f of TRANSFER_FAQS) {
      const block = `### ${noDashes(f.q)}\n\n${noDashes(f.a)}`
      expect(full, f.q).toContain(block)
      expect(full.split(`### ${noDashes(f.q)}\n`), f.q).toHaveLength(2)
    }
    const inFull = HELP_CATEGORIES.filter((x) => !x.markedUpOn)
    expect(inFull.length).toBeGreaterThan(0)
    for (const c of inFull) {
      expect(full).toContain(`### ${c.label}`)
      for (const f of c.faqs) expect(full, f.q).toContain(`**${noDashes(f.q)}** ${noDashes(f.a)}`)
    }
  })

  test('the guides and the booking terms', () => {
    for (const p of BLOG_POSTS) expect(full).toContain(`(${SITE}/blog/${p.slug})`)
    expect(full).toContain(`Payment: in US dollars when booking, ${PAYMENT_METHODS}, through Stripe.`)
  })
})

describe('both files', () => {
  test('follow the house rules: no en or em dash, the brand in full, nothing undefined', () => {
    for (const text of [body, full]) {
      expect(text).not.toMatch(/[–—]/)
      expect(text.replace(SISTERS, '')).not.toMatch(/MAPL Tours(?! Bahamas)/)
      expect(text).not.toMatch(/undefined|NaN|\[object|\$\{/)
    }
  })

  test('name a sister site only as a sister, and nothing of where they work', () => {
    expect(body.split(SISTERS)).toHaveLength(2)
    expect(full).not.toContain(SISTERS)
    for (const text of [body, full]) {
      expect(text.replace(SISTERS, '')).not.toMatch(/Jamaica|Dominican|mapltoursdr|mapltours\.com|Puerto Plata|Punta Cana|Montego|\b(?:MBJ|POP|STI|SDQ|PUJ)\b/i)
    }
  })

  test('promise nothing nobody has confirmed, and never name our partner', () => {
    for (const text of [body, full]) {
      expect(text).not.toMatch(/air[- ]condition|wi-?fi|bottled water|holding a sign|a sign with your name|five[- ]star|guests say/i)
      expect(text).not.toMatch(/Jermaine/i)
      // A round trip is two one-ways: no saving, no discount, and no fare "for 1 to 4".
      expect(text).not.toMatch(/round trip saves|% off a round|saves? \d+%|1 to 4 guests|per vehicle/i)
    }
  })

  test('name the domain from lib/region, never a sister\'s; off the site, only the brand\'s own profiles', () => {
    const own = new Set(brandProfiles().map((p) => p.url))
    for (const text of [body, full]) {
      for (const m of Array.from(text.matchAll(/https?:\/\/[^\s)]+/g))) {
        const url = m[0].replace(/[.,;:]+$/, '')
        if (own.has(url)) continue
        expect(url, url).toMatch(/^https:\/\/mapltoursbahamas\.com(\/|$)/)
      }
    }
  })
})

describe('where else the brand is', () => {
  afterEach(() => { vi.doUnmock('../../lib/region'); vi.resetModules() })

  test('no line while the brand has no account or listing of its own, and never a platform\'s home page', () => {
    for (const text of [body, full]) {
      expect(text.split('\n').filter((l) => l.startsWith('- Find us on: '))).toHaveLength(brandProfiles().length ? 1 : 0)
      for (const home of Object.values(SOCIAL_PLATFORM_HOMES)) expect(text).not.toContain(`(${home})`)
    }
  })

  test('one line, once in each file, the day it has them', async () => {
    const PROFILES = [{ name: 'Instagram', url: 'https://www.instagram.com/example/' }, { name: 'Tripadvisor', url: 'https://www.tripadvisor.com/Example' }]
    vi.resetModules()
    vi.doMock('../../lib/region', async (orig) => ({ ...(await orig<typeof import('../../lib/region')>()), brandProfiles: () => PROFILES }))
    const [short, long] = await Promise.all([import('../../app/llms.txt/route'), import('../../app/llms-full.txt/route')])
    for (const text of [await short.GET().text(), await long.GET().text()]) {
      expect(text.split('\n').filter((l) => l.startsWith('- Find us on: '))).toEqual(['- Find us on: [Instagram](https://www.instagram.com/example/) and [Tripadvisor](https://www.tripadvisor.com/Example)'])
    }
  })
})
