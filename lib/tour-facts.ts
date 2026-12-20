/**
 * A tour's facts as sentences, for the places that state them in words: the tour page's "About this tour" section
 * (components/TourAboutSection, in the page's HTML) and the details dialog (components/TourDetailsSheet), its five
 * questions and the FAQPage structured data that repeats them (app/experience/[slug]), and its title and meta
 * description.
 *
 * Built only from the catalogue (lib/catalogue.ts, our own words from the tour partner's facts) and the price rule:
 * nothing here is typed per tour, and a fact the catalogue does not hold (an age, what to bring) is never said. Pure:
 * no hooks, no rate card, safe in the browser and on the server.
 */
import { isZonePriced, priceUnitLabel, singleExperiences, slugify, tourPrice, zonePrices, type Experience } from './experiences'
import { TOUR_ZONE_LABEL } from './tour-zones'
import { pauseNotice } from './tour-pause'

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
const numberWord = (n: number) => NUMBER_WORDS[n] ?? String(n)

/** "a, b and c": a list in a sentence. */
export function listAnd(items: string[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** An item from a list as it reads mid-sentence: "A towel" is "a towel"; a name in capitals ("ATV") keeps them. */
const midSentence = (s: string) => {
  const first = s.split(/\s/)[0]
  return first.length > 1 && first === first.toUpperCase() ? s : s.charAt(0).toLowerCase() + s.slice(1)
}
/** The same with an article when the item has none: "Private car or van" is "a private car or van". */
const withArticle = (s: string) => (/^(a|an|the|your|our)\b/i.test(s) ? midSentence(s) : `a ${midSentence(s)}`)
/** A list item mid-sentence, given an article only where a bare noun would read wrong ("Private car or van"). */
const withArticleIfBare = (s: string) => (/^Private\b/.test(s) ? withArticle(s) : midSentence(s))
/** "a; b; and c": items that hold commas of their own, in one sentence. */
const listSemi = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join('; ')}; and ${items[items.length - 1]}`)

/** "the Private Driver for Half a Day tour", or "the Nassau Sightseeing Tour" when the title already says tour. */
export function tourNoun(exp: Pick<Experience, 'title'>): string {
  return /\btour\b/i.test(exp.title) ? `the ${exp.title}` : `the ${exp.title} tour`
}

/** The whole outing in words: "about 4 hours", "about 2 hours", "a full day" (Experience.duration runs hotel to hotel). */
export function hoursWords(exp: Pick<Experience, 'duration'>): string {
  if (exp.duration === 'Full day') return 'a full day'
  const m = /^(\d+) hrs?$/.exec(exp.duration)
  return m ? `about ${m[1]} ${m[1] === '1' ? 'hour' : 'hours'}` : exp.duration
}

/** The catalogue's line for cruise guests (every tour has it: they meet guests at the port), or null. */
export function cruiseLine(exp: Pick<Experience, 'additionalInfo'>): string | null {
  return (exp.additionalInfo ?? []).find((l) => /cruise ship/i.test(l)) ?? null
}

/**
 * The words on what opens a tour's facts (components/TourFacts, in the details dialog): what that dialog holds, and no
 * more (a line promising ages to a tour that has none is a promise the dialog breaks). `lead` is the reel's "What's included" or the side panel's "All details"; ages (else
 * fitness) and what to bring follow only where the catalogue has them: "What's included, fitness and what to bring" for the sightseeing tour.
 * The side panel's words are translated (lib/i18n), one key for each label the catalogue gives.
 */
export function factsOpenerLabel(
  exp: Pick<Experience, 'included' | 'ages' | 'fitness' | 'bring'>,
  lead: "What's included" | 'All details' = "What's included",
): string {
  const head = lead === "What's included" && !exp.included?.length ? 'Details' : lead
  const more = [exp.ages ? 'ages' : exp.fitness ? 'fitness' : null, exp.bring?.length ? 'what to bring' : null]
  return listAnd([head, ...more.filter((x): x is string => x !== null)])
}

/** "For two or more guests." when the tour has a smallest party, else null. Shown, not enforced (lib/experiences minGuests). */
export function minGuestsLine(exp: Pick<Experience, 'minGuests'>): string | null {
  return exp.minGuests && exp.minGuests > 1 ? `For ${numberWord(exp.minGuests)} or more guests.` : null
}

/** The catalogue's own words on what a group price covers ("One price covers your group of up to five. Each guest after..."). */
const PRICE_RULE = /^(The price is for|One price covers)\b/
export function priceRuleLines(exp: Pick<Experience, 'additionalInfo'>): string[] {
  return (exp.additionalInfo ?? []).filter((l) => PRICE_RULE.test(l))
}

/** The catalogue's other notes, those the pickup and price lines do not already say ("Best in spring, summer and autumn."). */
export function goodToKnowLines(exp: Pick<Experience, 'additionalInfo'>): string[] {
  return (exp.additionalInfo ?? []).filter((l) => !/cruise ship/i.test(l) && !PRICE_RULE.test(l) && !/^For \w+ or more guests\.$/.test(l))
}

export interface TourPriceFacts {
  /** The headline price: one guest, or the whole party a group price covers. */
  amount: number
  /** "per person", "for up to 2 people", "for 1 person". */
  unit: string
  /** Each pickup area it is sold from, with its price (lib/experiences zonePrices). */
  areas: { label: string; price: number }[]
  /** "$66 per person", "$180 for up to 5 people". */
  short: string
}

/** The tour's price from the price rule itself (zonePrices, tourPrice), never typed. */
export function tourPriceFacts(exp: Pick<Experience, 'pricing'>): TourPriceFacts {
  const p = exp.pricing
  // A flat group price is for the whole party up to tierMax; every other headline is for one guest.
  const flatGroup = p.mode === 'group' && !p.perPersonAddon
  const party = flatGroup ? p.tierMax : 1
  const label = priceUnitLabel(p)
  const unit = label.startsWith('up to') ? `for ${label}` : label
  const areas = isZonePriced(p) ? zonePrices(p, party).map((z) => ({ label: TOUR_ZONE_LABEL[z.zone], price: z.price })) : []
  const amount = areas.length ? Math.min(...areas.map((a) => a.price)) : tourPrice(p, party)
  return { amount, unit, areas, short: `${areas.length > 1 ? 'From ' : ''}$${amount} ${unit}` }
}

export interface TourFaq { q: string; a: string }

/**
 * The tour's questions, in the words its page shows and its FAQPage structured data repeats: is it private, how long
 * from hotel to hotel, the minimum age, a pickup from the cruise port, what to bring; then what the price
 * includes, standing in for a fact the catalogue does not hold. Five at most, every answer read from the catalogue.
 * None for a paused tour: it is not on sale, so "yes, we pick you up" would be untrue.
 */
export function tourFaqs(exp: Experience): TourFaq[] {
  if (pauseNotice(exp.id)) return []
  const name = tourNoun(exp)
  const included = exp.included ?? []
  const vehicle = included.find((l) => /\b(vehicle|car or van)\b/i.test(l))
  const guide = included.find((l) => /^A (guide|local driver)\b/.test(l))
  const cruise = cruiseLine(exp)
  const out: TourFaq[] = []
  out.push({
    q: `Is ${name} private?`,
    a: `Yes, it is private for your group, never shared with other guests.${vehicle || guide ? ` The price includes ${listAnd([vehicle, guide].filter((x): x is string => !!x).map(withArticle))}.` : ''}`,
  })
  out.push({
    q: `How long is ${name}, from hotel to hotel?`,
    a: `${hoursWords(exp).replace(/^./, (c) => c.toUpperCase())}, from pickup at your hotel or the cruise port to drop-off.`,
  })
  if (exp.ages) {
    out.push({
      q: `What is the minimum age for ${name}?`,
      a: `Ages ${exp.ages}.${exp.fitness ? ` ${exp.fitness}` : ''}`,
    })
  }
  if (cruise) {
    out.push({
      q: `Can cruise guests book ${name} from the Nassau Cruise Port?`,
      a: `Yes. ${cruise.replace(/^Coming in on a cruise ship\?\s*/i, '')}`,
    })
  }
  if (exp.bring?.length) {
    out.push({
      q: `What should we bring on ${name}?`,
      a: `${(exp.bring.some((b) => / and /.test(b)) ? listSemi : listAnd)(exp.bring.map((b, i) => (i === 0 ? b : midSentence(b))))}.`,
    })
  }
  if (out.length < 5 && included.length) {
    out.push({
      q: `What does the price of ${name} include?`,
      a: `${listSemi(included.map((b, i) => (i === 0 ? b : withArticleIfBare(b))))}.`,
    })
  }
  return out.slice(0, 5)
}

/** The <title> words before the brand: the catalogue's search title when it has one, else the tour's own title. */
export function tourPageTitle(exp: Pick<Experience, 'title' | 'seoTitle'>): string {
  return exp.seoTitle ?? exp.title
}

/** Why a paused tour is off sale and what to book instead, as one sentence, or null for a tour on sale. */
export function tourPausedSentence(exp: Pick<Experience, 'id'>, all: Pick<Experience, 'id' | 'title'>[]): string | null {
  const n = pauseNotice(exp.id)
  if (!n) return null
  const instead = all.find((e) => e.id === n.instead)
  return `Not on sale: ${n.reason}${instead ? ` See ${instead.title} instead.` : ''}`
}

/**
 * The meta description: the tour's short lead, then what every tour is (private, the hours, the pickup), then its
 * price, in the longest form a results page shows whole (160 characters). A paused tour says why it is off sale and
 * what to book instead.
 */
export function tourMetaDescription(exp: Experience, all: Pick<Experience, 'id' | 'title'>[]): string {
  const paused = tourPausedSentence(exp, all)
  if (paused) return paused
  const lead = exp.seoLead ?? exp.description
  const price = `${tourPriceFacts(exp).short}.`
  const forms = [
    `${lead} Private for your group, ${hoursWords(exp)} with hotel or cruise port pickup. ${price}`,
    `${lead} Private, ${hoursWords(exp)}, with hotel or cruise port pickup. ${price}`,
    `${lead} Private, with hotel or port pickup. ${price}`,
  ]
  return forms.find((f) => f.length <= 160) ?? forms[forms.length - 1]
}

/** A few other tours on sale to offer from a tour's page: those sharing a tag or a place first, in catalogue order. */
export function relatedTours(exp: Pick<Experience, 'id' | 'tags' | 'destination'>, limit = 4): Experience[] {
  const others = singleExperiences.filter((e) => e.id !== exp.id)
  const score = (e: Experience) => e.tags.filter((t) => exp.tags.includes(t)).length * 2 + (e.destination === exp.destination ? 1 : 0)
  return others
    .map((e, i) => ({ e, i, s: score(e) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.e)
}

/** A tour's page path. */
export const tourPath = (exp: Pick<Experience, 'title'>) => `/experience/${slugify(exp.title)}`

/**
 * The journal's guide to a tour's kind, by the tour's own tags, first match first: the flamingos and the Fish Fry, then
 * the sights, then getting around for a driver by the hour; the guide to a day from a cruise ship for anything else.
 * tests/unit/tour-about.spec.tsx holds every slug to a post.
 */
export const TOUR_GUIDE_BY_TAG: ReadonlyArray<{ tag: string; slug: string }> = [
  { tag: 'Flamingos', slug: 'nassau-fish-fry-and-flamingos' },
  { tag: 'City Tour', slug: 'things-to-see-in-nassau' },
  { tag: 'Private Driver', slug: 'getting-around-nassau' },
]
export const SHORE_GUIDE = 'one-day-in-nassau-from-a-cruise-ship'

export function tourGuideSlug(exp: Pick<Experience, 'tags'>): string {
  return TOUR_GUIDE_BY_TAG.find((g) => exp.tags.includes(g.tag))?.slug ?? SHORE_GUIDE
}
