import { describe, test, expect, beforeAll, vi, afterEach } from 'vitest'
import * as shortRoute from '../../app/llms.txt/route'
import * as fullRoute from '../../app/llms-full.txt/route'
import { DESTINATIONS, cheapestFare, extraGuestWords } from '../../lib/airport-transfers'
import { TRANSFER_FAQS } from '../../lib/airport-transfers-content'
import { BLOG_POSTS } from '../../lib/blog'
import { experiences, getSlug, tourPrice, zonesSold } from '../../lib/experiences'
import { HELP_CATEGORIES } from '../../lib/help-faqs'
import { noDashes } from '../../lib/llms-text'
import { PAYMENT_METHODS } from '../../lib/payment-methods'
import { CANCELLATION_SUMMARY } from '../../lib/refund-pricing'
import { SOCIAL_PLATFORM_HOMES, brandProfiles } from '../../lib/region'
import { cruiseLine, hotelOnlyTours, picksUpAtPort, toursPickupPhrase } from '../../lib/tour-facts'
import { isTourPaused } from '../../lib/tour-pause'
import { OTHER_PLACE_LABEL } from '../../components/checkout/one-page/pickup-places'

/**
 * /llms.txt and /llms-full.txt. llms.txt is the short file an answer engine reads first, in the shape llmstxt.org sets
 * and its reference parser reads: an H1, a one-line blockquote summary, then the detail under bold labels with no
 * heading among it (the sister brand, the key facts, what is not sold, the fares, how to book), then H2 sections that
 * are only lists of links (the areas, the tours on sale, the guides, the policies, and an optional section pointing to
 * /llms-full.txt, which carries every hotel row, each tour in full and the FAQs). Every figure is worked from the
 * helpers checkout uses, and every pickup from the tours' own lines.
 */
const SITE = 'https://mapltoursbahamas.com'
// The owner, Dec 20 2026: "Replace all references of DR". The sister line names Jamaica's alone.
const SISTERS = 'It is the sister of MAPL Tours Jamaica (mapltours.com).'
const onSale = experiences.filter((e) => !isTourPaused(e.id))
const usd = (n: number) => `$${n.toLocaleString('en-US')}`
/** What each guest past the group adds, across every tour on sale, worked here from tourPrice: "$35 to $36". */
const tourSteps = onSale.flatMap((e) => Array.from({ length: 12 - e.pricing.tierMax }, (_, i) => tourPrice(e.pricing, e.pricing.tierMax + i + 1, 'nassau') - tourPrice(e.pricing, e.pricing.tierMax + i, 'nassau')))
const TOUR_STEP = Math.min(...tourSteps) === Math.max(...tourSteps) ? usd(tourSteps[0]) : `${usd(Math.min(...tourSteps))} to ${usd(Math.max(...tourSteps))}`
/** The pickup line most tours on sale share: said once in the key facts, above the list. */
const SHARED_PICKUP = 'Pickup at hotels and villas in Nassau, on Cable Beach and on Paradise Island, at Nassau airport (NAS), and at the Nassau Cruise Port.'
/** A tour's catalogue line for cruise guests without its opening question: why it is not picked up at the port. */
const reasonOf = (e: (typeof onSale)[number]) => (cruiseLine(e) ?? '').replace(/^Coming in on a cruise ship\?\s*/i, '')
/** The text between two markers, the second searched after the first. */
const between = (text: string, from: string, to: string) => {
  const a = text.indexOf(from)
  return a < 0 ? '' : text.slice(a, text.indexOf(to, a + from.length) < 0 ? text.length : text.indexOf(to, a + from.length))
}

let body: string
let full: string
beforeAll(async () => {
  body = await shortRoute.GET().text()
  full = await fullRoute.GET().text()
})

describe('llms.txt', () => {
  test('its sections, in order', () => {
    const heads = ['# MAPL Tours Bahamas\n', '\n> ', SISTERS, '\n**Key facts**\n', '\n**Not sold online**\n', '\n**Ride fares**\n', '\n**How to book**\n', '\n## The seven areas\n', '\n## Tours\n', '\n## Guides\n', '\n## Policies\n', '\n## Optional\n']
    const at = heads.map((h) => body.indexOf(h))
    heads.forEach((h, i) => expect(at[i], h).toBeGreaterThan(-1))
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })

  test('follows llmstxt.org as its reference parser reads it: no heading in the detail, and every H2 a list of links, one to a line', () => {
    // AnswerDotAI's llms-txt splits the file at every line that starts "##" (a "###" too), reads the head as the H1, a
    // one-line blockquote and free text, and reads every non-empty line of an H2 section as "- [name](url): notes",
    // failing on any other line. These are its rules, written out here.
    const lines = body.split('\n')
    expect(lines[0]).toBe('# MAPL Tours Bahamas')
    expect(lines.filter((l) => /^#(?!#)/.test(l))).toEqual(['# MAPL Tours Bahamas'])
    expect(lines.filter((l) => /^###/.test(l))).toEqual([])
    const [head, ...rest] = body.split(/^##\s*(.*?)$/m)
    // The summary: one blockquote line right under the H1, and no other quote.
    expect(head).toMatch(/^# MAPL Tours Bahamas\n\n> [^\n]+\n\n/)
    expect(head.split('\n').filter((l) => l.startsWith('>'))).toHaveLength(1)
    const names = rest.filter((_, i) => i % 2 === 0)
    expect(names).toEqual(['The seven areas', 'Tours', 'Guides', 'Policies', 'Optional'])
    for (let i = 0; i < rest.length; i += 2) {
      const items = rest[i + 1].split(/\n+/).filter((l) => l.trim())
      expect(items.length, rest[i]).toBeGreaterThan(0)
      for (const item of items) {
        expect(item, rest[i]).toMatch(/^- \[[^\]]+\]\(https:\/\/[^)\s]+\)(?::\s.+)?$/)
        // One link to a bullet: a second one on the line is lost to the parser.
        expect(item.split('](').length, item).toBe(2)
      }
    }
  })

  test('the summary says what we sell, where, from what price, how to book, the MCP endpoint, and where tours pick up', () => {
    const summary = body.slice(body.indexOf('\n> ') + 3, body.indexOf('\n', body.indexOf('\n> ') + 3))
    expect(summary).toContain('Nassau and on Paradise Island, The Bahamas')
    expect(summary).toContain('Lynden Pindling International Airport (NAS)')
    expect(summary).toContain(`from ${usd(cheapestFare('one_way'))} one way for 1 or 2 guests`)
    const cheapest = onSale.reduce((a, b) => (b.price < a.price ? b : a))
    expect(summary).toContain(`${onSale.length} private tours, from ${usd(cheapest.price)} for up to ${cheapest.pricing.tierMax} people`)
    expect(summary).toContain(`${SITE}/mcp`)
    expect(summary).toContain('the Nassau Cruise Port')
    // Where the tours pick up, from their own lines: never every tour at the airport and the port while one starts at a
    // hotel or villa only (the ride to the dolphins).
    expect(summary).toContain(`with ${toursPickupPhrase(onSale, 'Nassau airport')}.`)
    expect(hotelOnlyTours(onSale).length).toBeGreaterThan(0)
    expect(summary).not.toContain('with pickup at your hotel or villa, Nassau airport or the Nassau Cruise Port')
  })

  test("the key facts are the checkout's own: notice, cancellation, payment, contact", () => {
    const facts = between(body, '**Key facts**', '**Not sold online**')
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

  test('the key facts on tours: where each picks up, the exception in its own words, and what one more guest adds in dollars', () => {
    const facts = between(body, '**Key facts**', '**Not sold online**')
    // The pickup line most tours share, said once, with the tours it is not for named first: never every tour's.
    const shared = SHARED_PICKUP
    const own = onSale.filter((e) => e.fromHotel !== shared)
    expect(own.map((e) => e.id)).toEqual([204])
    expect(facts).toContain(`- For every tour but the ${own[0].title}: ${shared} On a cruise, your driver picks you up at the port and brings you back there`)
    // Each tour that starts at a hotel or villa only is named after the cruise sentence, with its catalogue reason.
    for (const e of hotelOnlyTours(onSale)) {
      expect(reasonOf(e), e.title).toMatch(/\bhotel or villa\b/)
      expect(facts).toContain(`The ${e.title} is the exception: ${reasonOf(e)}`)
    }
    expect(facts).toContain(`One price covers the group, and each guest after that adds ${TOUR_STEP}, up to 12 in all; a bigger group is priced by email.`)
    expect(TOUR_STEP).toBe('$35 to $36')
    expect(body).not.toMatch(/adds a little/)
    expect(facts).toContain("each tour's line below says what its price does not include")
  })

  test('what is not sold, and where to ask: another island, Lucaya, a ride off the airport, a cay with no road, a bigger party', () => {
    const no = between(body, '**Not sold online**', '**Ride fares**')
    expect(no).toContain('Other islands of The Bahamas (Exuma, Eleuthera, Harbour Island and Grand Bahama, for example) and cays with no road')
    expect(no).toContain('- Lucaya National Park, on Grand Bahama: no tour goes there, and our local partner has not confirmed one.')
    // Every ride is the airport and one place (lib/airport-transfers buildQuote), so none runs between two others.
    expect(no).toContain('- A ride that does not start or end at Nassau airport, such as from the cruise port to a hotel: every ride runs between the airport and one hotel, villa or the cruise port. Email contact@mapltoursbahamas.com to ask.')
    expect(no).toContain('Rides for 8 or more and tours for 13 or more: email contact@mapltoursbahamas.com for a price.')
    expect(no).toContain('every ride and every tour is for one party alone')
  })

  test('the fare table says a fare is the whole party\'s, and an unlisted place books as the row checkout names', () => {
    const fares = between(body, '**Ride fares**', '**How to book**')
    expect(fares).toContain('Each fare is the total for the whole party, not a price per person:\n\n| Area | Trip |')
    expect(fares).toContain(`Any other hotel or villa in an area books as "${OTHER_PLACE_LABEL}" there, priced like the hotels around it.`)
    expect(OTHER_PLACE_LABEL).toBe('Other hotel or villa')
  })

  test('each tour on sale: its page, what its price covers, what each guest past that adds, hours, what it is, where it picks up, its ages and what it leaves out', () => {
    const tours = between(body, '\n## Tours\n', '\n## Guides\n')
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
      // Its own pickup line when it is not the one most tours share (said once above): the ride to the dolphins' names
      // hotels and villas only. The airport and the port are on a line only where the tour picks up there.
      expect(line!.includes(` ${e.fromHotel}`), e.title).toBe(e.fromHotel !== SHARED_PICKUP)
      if (line!.includes('Nassau Cruise Port')) expect(picksUpAtPort(e), e.title).toBe(true)
      if (e.ages) expect(line).toContain(`Ages ${e.ages}.`)
      else expect(line).not.toContain('Ages ')
      // What the price leaves out, in the catalogue's words, last: the ride to the dolphins is not the dolphin program.
      expect(e.notIncluded?.length, e.title).toBeGreaterThan(0)
      expect(line!.endsWith(` Not included: ${e.notIncluded!.join('; ')}.`), e.title).toBe(true)
    }
  })

  test('how to book: the MCP server, that no tool charges, the setup page, WebMCP, the checkout and the credit line', () => {
    const book = between(body, '**How to book**', '\n## ')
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

  test('the policies, one link to a line', () => {
    expect(between(body, '\n## Policies\n', '\n## Optional\n')).toContain(['terms', 'privacy', 'help', 'safety'].map((p) => `- [${p.charAt(0).toUpperCase()}${p.slice(1)}](${SITE}/${p})`).join('\n'))
  })

  test('the optional section points to llms-full.txt, then each page on a line of its own', () => {
    const optional = body.slice(body.indexOf('## Optional'))
    expect(optional).toContain(`[Everything in full](${SITE}/llms-full.txt)`)
    for (const [name, path] of [['Airport transfers', 'transfers'], ['Explore the tours', 'explore'], ['Book with your AI assistant', 'connect'], ['About', 'about'], ['Contact', 'contact'], ['Gift cards', 'gifts'], ['Press', 'press']]) {
      expect(optional).toContain(`\n- [${name}](${SITE}/${path})\n`)
    }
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
      // The catalogue's notes, its line for cruise guests among them; its "each guest after that adds a little" gives
      // way to the price line's dollars.
      const cruise = cruiseLine(e)
      if (cruise) expect(block).toContain(cruise)
      expect(block).not.toMatch(/adds a little/)
    }
  })

  test('the tours on sale: where they pick up, from their own lines, and the one that starts at a hotel or villa only', () => {
    const intro = between(full, '\n## Tours on sale\n', '\n### ')
    const words = toursPickupPhrase(onSale, 'Nassau airport')
    expect(intro).toContain(`picked up and brought back. ${words.charAt(0).toUpperCase()}${words.slice(1)}.`)
    expect(intro).toContain('On a cruise, your driver picks you up at the port and brings you back there')
    for (const e of hotelOnlyTours(onSale)) expect(intro).toContain(`The ${e.title} is the exception: ${reasonOf(e)}`)
  })

  test('not sold online: Lucaya National Park, and a ride that does not touch the airport', () => {
    const no = between(full, '\n## Not sold online\n', '\n## Booking terms\n')
    expect(no).toContain('- Lucaya National Park, on Grand Bahama: no tour goes there, and our local partner has not confirmed one.')
    expect(no).toContain('- A ride that does not start or end at Nassau airport, such as from the cruise port to a hotel: every ride runs between the airport and one hotel, villa or the cruise port. Email contact@mapltoursbahamas.com to ask.')
  })

  test('a place off the list books as the row checkout names: "Other hotel or villa", each area\'s by its name on the card', () => {
    expect(full).toContain(`A hotel or villa that is not listed books as "${OTHER_PLACE_LABEL}" in its area, priced like the hotels around it.`)
    const others = DESTINATIONS.filter((d) => d.id.endsWith('-other'))
    expect(others.length).toBeGreaterThan(0)
    for (const d of others) {
      // The card's name is the one checkout shows for a ride booked on the row.
      expect(d.name.startsWith(`${OTHER_PLACE_LABEL}, `), d.id).toBe(true)
      expect(full).toContain(`- [${d.name}](${SITE}/transfers/${d.id})`)
    }
    // Never a label checkout does not show ("Any other hotel or villa" was llms-full's own words for the row).
    expect(full).not.toMatch(/Any other hotel or villa/i)
    expect(body).not.toMatch(/["[]Any other hotel or villa/i)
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

  test('never say every tour picks up at the airport or the cruise port while one starts at a hotel or villa only', () => {
    expect(hotelOnlyTours(onSale).map((e) => e.id)).toEqual([204])
    // The files' own words: the help answers quoted at the end of llms-full.txt are /help's (lib/help-faqs).
    for (const text of [body, full.slice(0, full.indexOf('\n## Airport transfer answers'))]) {
      expect(text).not.toMatch(/pickup at (?:your|a) hotel or villa(?: on New Providence or Paradise Island)?, (?:at )?Nassau airport,? (?:or|and) (?:at )?the (?:Nassau )?Cruise Port/i)
      expect(text).not.toMatch(/every tour (?:picks|pick) (?:you )?up[^.]*(?:airport|cruise port)/i)
    }
  })

  test('a ride\'s extra-guest price always says which trip it is for', () => {
    // "$4 to $6 one way", "$9 to $11 to a round trip": never a bare range beside a round-trip fare.
    for (const text of [body, full]) {
      for (const trip of ['one_way', 'round_trip'] as const) {
        const range = extraGuestWords(trip)
        for (let at = text.indexOf(range); at > -1; at = text.indexOf(range, at + 1)) {
          if (/\d/.test(text[at + range.length] ?? '')) continue
          const after = text.slice(at + range.length, at + range.length + 20)
          expect(after, `${trip}: ${text.slice(at - 40, at + 40)}`).toMatch(trip === 'one_way' ? /^ (?:one way|to a one-way ride)/ : /^ to a round trip/)
        }
      }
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
