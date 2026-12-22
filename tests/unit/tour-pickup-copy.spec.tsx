import { describe, test, expect } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'
import HelpCenter from '../../components/HelpCenter'
import TourFacts, { extraGuestLine } from '../../components/TourFacts'
import { areaSheetLine } from '../../components/AreaSheet'
import AboutPage from '../../app/about/page'
import PressPage from '../../app/press/page'
import SafetyPage from '../../app/safety/page'
import { HELP_CATEGORIES, HOTEL_ONLY_SENTENCE } from '../../lib/help-faqs'
import { experiences, singleExperiences } from '../../lib/experiences'
import { cruiseLine, extraTourGuestSentence, hotelOnlyTours, picksUpAtAirport, picksUpAtPort, toursPickupPhrase } from '../../lib/tour-facts'

/**
 * Where the tours pick up, said where the site speaks of them all: the help answers, /about, /press, /safety, the
 * explore page's lead, the home page's "Private tours" card and the area sheet. Three tours start at a hotel or villa,
 * Nassau airport or the Nassau Cruise Port; the ride to the dolphins at a hotel or villa only (Dolphin Encounters asks
 * cruise guests to book through their ship). Every one of those pages once said "your ship" or "the cruise port" of every
 * tour (audit, Dec 20 2026). And on a tour's own page and in the reel, what each guest past the party adds is a figure,
 * never "a little".
 */

const read = (p: string) => readFileSync(p, 'utf8')
const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, '\u00a0').replace(/&amp;/g, '&')
const text = (html: string) => decode(html.replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<!-- -->/g, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ')
const answer = (q: string) => HELP_CATEGORIES.flatMap((c) => c.faqs).find((f) => f.q === q)!.a
/** Words that say every tour picks you up at the ship, the port or the airport: each way the site once said it. */
const EVERY_TOUR_AT_THE_PORT = /\b(every|each|all) tours?\b[^.]{0,40}\bpick[^.]{0,160}\b(your ship|the ship|cruise port|airport)\b|at your hotel or (your|the) (ship|cruise port)|your hotel, your villa or your ship|hotel or the ship/i

describe('the catalogue these words are written for', () => {
  test('three tours start at a hotel or villa, the airport and the port, and the ride to the dolphins at a hotel or villa only', () => {
    // The day this changes, toursPickupPhrase and hotelOnlyTours say so on their own; this says it was looked at.
    expect(singleExperiences.map((e) => [e.id, picksUpAtPort(e), picksUpAtAirport(e)])).toEqual([[201, true, true], [202, true, true], [203, true, true], [204, false, false]])
    expect(toursPickupPhrase()).toBe('pickup at your hotel or villa, and for three of them at Nassau airport or the Nassau Cruise Port too')
    expect(hotelOnlyTours().map((e) => e.id)).toEqual([204])
    // The cruise answer opens with the port: it holds while a tour still starts there.
    expect(singleExperiences.some(picksUpAtPort)).toBe(true)
  })
})

describe('the help answers', () => {
  const all = HELP_CATEGORIES.flatMap((c) => c.faqs)

  test('"Is transportation included?" says where the tours pick up, and names the one that starts at a hotel or villa only, with its reason', () => {
    const a = answer('Is transportation included?')
    expect(a).toContain(`Our tours come with ${toursPickupPhrase()}.`)
    expect(a).toContain(HOTEL_ONLY_SENTENCE)
    expect(HOTEL_ONLY_SENTENCE).toBe('The Ride to the Dolphins and Back is the exception: Dolphin Encounters asks cruise guests to book through their ship, so this ride starts at a hotel or villa.')
    for (const e of hotelOnlyTours()) expect(cruiseLine(e), e.title).toContain(HOTEL_ONLY_SENTENCE.split(': ')[1])
  })

  test('the cruise answer says which tour does not start at the port', () => {
    const a = answer('We are coming on a cruise ship. How does the pickup work?')
    expect(a).toMatch(/^Your driver picks you up at the Nassau Cruise Port, on Bay Street in the middle of town, and brings you back there\. The Ride to the Dolphins and Back is the exception: /)
    expect(a).toContain('Put your ship and its all-aboard time in the note at checkout')
  })

  test('no answer says every tour starts at the ship, the port or the airport', () => {
    for (const f of all) expect(`${f.q} ${f.a}`, f.q).not.toMatch(EVERY_TOUR_AT_THE_PORT)
  })

  test('a child\'s seat is asked about, never promised: nobody has confirmed one (docs/partners/jermaine-site.json, questions)', () => {
    const a = answer('Are experiences suitable for children?')
    expect(a).toContain('Tell us each child\'s age and weight in the note at checkout, and we will confirm by email whether your driver can bring the right seat.')
    expect(read('lib/help-faqs.ts')).not.toMatch(/confirm the right seat/)
  })
})

describe('/help: every answer is in the page\'s own HTML, the topics are tabs', () => {
  const html = renderToStaticMarkup(<HelpCenter />)
  const words = text(html)

  test('every topic\'s questions and answers, not only the first topic\'s', () => {
    for (const c of HELP_CATEGORIES) for (const f of c.faqs) {
      expect(words, f.q).toContain(f.q)
      expect(words, f.q).toContain(f.a)
    }
  })

  test('a tab list: each tab names its panel, one is chosen and in the Tab order, the other panels are hidden', () => {
    expect(html).toMatch(/<div role="tablist" aria-label="Help topics"/)
    const tabs = Array.from(html.matchAll(/<button[^>]*role="tab"[^>]*>/g), (m) => m[0])
    const panels = Array.from(html.matchAll(/<div[^>]*role="tabpanel"[^>]*>/g), (m) => m[0])
    expect(tabs).toHaveLength(HELP_CATEGORIES.length)
    expect(panels).toHaveLength(HELP_CATEGORIES.length)
    HELP_CATEGORIES.forEach((c, i) => {
      const chosen = i === 0
      expect(tabs[i]).toContain(`id="help-tab-${c.id}"`)
      expect(tabs[i]).toContain(`aria-controls="help-panel-${c.id}"`)
      expect(tabs[i]).toContain(`aria-selected="${chosen}"`)
      expect(tabs[i]).toContain(`tabindex="${chosen ? 0 : -1}"`)
      expect(panels[i]).toContain(`id="help-panel-${c.id}"`)
      expect(panels[i]).toContain(`aria-labelledby="help-tab-${c.id}"`)
      expect(panels[i].includes('hidden=""'), c.id).toBe(!chosen)
    })
    expect(html).not.toContain('aria-pressed')
  })

  test('the arrows, Home and End move between the tabs', () => {
    const src = read('components/HelpCenter.tsx')
    for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) expect(src).toContain(`e.key === '${key}'`)
    expect(src).toContain('onKeyDown={(e) => onTabKey(e, i)}')
    expect(src).toContain('tabRefs.current[to]?.focus()')
  })
})

describe('/about, /press and /safety', () => {
  const about = renderToStaticMarkup(<AboutPage />)
  const press = renderToStaticMarkup(<PressPage />)
  const safety = renderToStaticMarkup(<SafetyPage />)

  test('none says every tour picks you up at your ship or the port', () => {
    for (const [name, html] of [['about', about], ['press', press], ['safety', safety]] as const) {
      expect(text(html), name).not.toMatch(EVERY_TOUR_AT_THE_PORT)
      expect(text(html), name).toContain(toursPickupPhrase())
    }
    expect(text(about)).toContain(`Our tours come with ${toursPickupPhrase()}. ${HOTEL_ONLY_SENTENCE} Coming in on a cruise?`)
    expect(text(about)).toContain('you are picked up at your hotel or villa and brought back')
    expect(text(press)).toContain(`The tours come with ${toursPickupPhrase()}.`)
    expect(text(safety)).toContain(`Our tours are just as private and run by the same licensed local operator in Nassau, with ${toursPickupPhrase()}.`)
  })

  test('/about: the photo\'s place is its caption, never a line on its own that reads as our address', () => {
    expect(about).toMatch(/<figure class="about-split-img">[\s\S]*?<figcaption[^>]*><span class="visually-hidden">Photo: <\/span>West Hill Street, Nassau<\/figcaption><\/figure>/)
    expect(text(about)).toContain('Photo: West Hill Street, Nassau')
  })
})

describe('the translated lines say what every tour does', () => {
  test('the explore page\'s lead and the home page\'s "Private tours" card: a hotel or villa, never the ship or the port', () => {
    const explore = read('components/ExploreView.tsx')
    const [, withChips, without] = /\{t\(FILTERS\s+\? '([^']+)'\s+: '([^']+)'\)\}/.exec(explore)!
    for (const s of [withChips, without]) {
      expect(s).toContain('pickup at your hotel or villa included in the price')
      expect(s).not.toMatch(/cruise|ship|airport/i)
    }
    const card = /kicker: 'Private tours',[\s\S]*?body: '([^']+)'/.exec(read('components/FeedView.tsx'))![1]
    expect(card).toBe('Pick a tour and it is yours alone. Your driver picks you up at your hotel or villa in a private vehicle and brings you back.')
  })

  test('the area sheet says each tour\'s own pickup (lib/tour-facts pickupPhrase)', () => {
    const sheet = read('components/AreaSheet.tsx')
    expect(sheet).toContain(".replace('{pickup}', () => t(pickupPhrase(exp)))")
    expect(sheet).toContain('{exp ? areaSheetLine(exp, t, unit) : \'\'}')
    expect(sheet).not.toMatch(/cruise port and back/)
    // Nassau is one pickup area, so the sheet never opens here today (lib/stay-area onlyZone); what it would say:
    const said = (id: number) => areaSheetLine(singleExperiences.find((e) => e.id === id)!, (s) => s, (u) => u)
    expect(said(201)).toBe('Nassau Sightseeing Tour, up to 5 people, with hotel or cruise port pickup and drop-off.')
    expect(said(204)).toBe('Ride to the Dolphins and Back, up to 7 people, with hotel or villa pickup and drop-off.')
  })
})

describe('what each guest past the party adds, in figures', () => {
  test('extraGuestLine says, in English and dollars, exactly what lib/tour-facts says', () => {
    for (const e of experiences) expect(extraGuestLine(e), e.title).toBe(extraTourGuestSentence(e))
    expect(extraGuestLine(singleExperiences[0])).toBe('Each guest after 5 adds $35 to $36, up to 12 in all; a bigger group is priced by email.')
    // None for a tour priced by the head.
    expect(extraGuestLine({ pricing: { ...singleExperiences[0].pricing, mode: 'per_person' } })).toBeNull()
  })

  test('in the dialog and the reel, in the guest\'s language and currency', () => {
    const t = (s: string) => ({
      'Each guest after {n} adds {price}, up to {max} in all; a bigger group is priced by email.': 'Cada persona más allá de {n} suma {price}, hasta {max} personas en total; para un grupo más grande, te damos el precio por correo.',
      to: 'a',
    } as Record<string, string>)[s] ?? s
    const euros = (usd: number) => `€${Math.round(usd * 0.92)}`
    expect(extraGuestLine(singleExperiences[0], t, euros)).toBe('Cada persona más allá de 5 suma €32 a €33, hasta 12 personas en total; para un grupo más grande, te damos el precio por correo.')
  })

  test.each(singleExperiences.map((e) => [e.id, e] as const))('tour %i: its facts give the figure where the catalogue said "adds a little", and the ride to the dolphins its own pickup', (_, e) => {
    const words = text(renderToStaticMarkup(<TourFacts exp={e} />))
    expect(words).not.toContain('adds a little')
    expect(words).toContain(extraTourGuestSentence(e)!)
    expect(words).toContain(picksUpAtPort(e) ? 'with pickup anywhere in Nassau & Paradise Island.' : 'with pickup at any hotel or villa in Nassau & Paradise Island.')
  })

  test('the reel says the figure too, translated, in place of the catalogue\'s line', () => {
    const reel = read('components/ExperienceDetail.tsx')
    expect(reel).toContain('const extraGuests = extraGuestLine(exp, t, formatPrice)')
    expect(reel).not.toContain('priceRuleLines')
  })
})
