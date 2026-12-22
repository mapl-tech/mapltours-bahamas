/**
 * What the journal's guides share (lib/blog-posts-*): names, links, drives and hours read from where the site keeps them,
 * the passages every ride guide repeats, the official pages several of them cite, and the checks that fail a build when a
 * sentence stops being true.
 *
 * The rules for a guide:
 *  - Our prices are read, never typed (lib/blog-prices), and written "$61". Anyone else's price is written "US$44".
 *  - What the site already says is read from where it says it: drives and areas from the fare card, the pickup for a
 *    flight home from lib/booking-window, the rides' rules from the rides page's own questions (rideAnswer), a tour's
 *    length from its catalogue entry. What a sentence says a tour includes is held to the entry by says().
 *  - Every outside fact comes from a page listed in the guide's `sources` block, read on the day the guide is dated,
 *    official pages first. Where a price or an hour may change the guide says so. What could not be confirmed is not said.
 *  - The partner is never named, and nothing is claimed that nobody has confirmed: no air conditioning, WiFi or drinks on
 *    board, no child seats fitted, no name sign (docs/partners, `questions`).
 *  - No em or en dashes: a drive reads "25 to 45 minutes".
 */
import { blockStrings, type BlogBlock, type BlogCategory, type BlogPost } from './blog-types'
import { MAPL_AUTHOR } from './blog-author'
import { blogInArea, blogFrom, blogUnit } from './blog-prices'
import { DESTINATIONS, INCLUDED_WORDS, MAX_TRANSFER_PASSENGERS, zonePickupLeadMin, type ZoneInfo } from './airport-transfers'
import { TRANSFER_FAQS } from './airport-transfers-content'
import { HOME_AIRPORT } from './airports'
import { AIRPORT_TIME_MIN, MIN_LEAD_TIME_HOURS, leadHoursText } from './booking-window'
import { experiences, getExperienceBySlug, slugify, type Experience } from './experiences'
import { GUIDE_PHOTOS } from './images'
import { ADMIN_CHARGE_PERCENT, CANCELLATION_WINDOW_HOURS } from './refund-pricing'
import { CONTACT_EMAIL } from './region'
import { hoursWords, listAnd } from './tour-facts'
import { isTourPaused } from './tour-pause'
import { TOUR_ZONE_OF_AREA } from './tour-zones'
import { TRANSFER_AREAS, areaInWords, areaMdLink, areaZone, driveShort, driveWords, extraGuestLine, oneFare } from './transfer-areas'

export { listAnd }

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
export const inWords = (n: number) => WORDS[n] ?? String(n)
export const cap = (s: string) => `${s.charAt(0).toUpperCase()}${s.slice(1)}`

/* ------------------------------------------------------------------------------------------------------------------ */
/* Areas, drives and hotels, from the fare card                                                                        */
/* ------------------------------------------------------------------------------------------------------------------ */

/** Every ride area's key, most asked for first. */
export const AREAS = TRANSFER_AREAS.map((a) => a.slug)

/** An area's zone from Nassau airport. An area that is not on the card fails the build here, never prints "undefined". */
export function zone(area: string): ZoneInfo {
  const z = areaZone({ slug: area }, HOME_AIRPORT)
  if (!z) throw new Error(`A guide names ride area "${area}", which is not on the fare card`)
  return z
}

/** "Cable Beach and Baha Mar", "the Nassau Cruise Port": an area in a sentence. */
export const areaWords = (area: string) => { zone(area); return areaInWords({ slug: area }) }

/** "[Cable Beach](/transfers/to/cable-beach)": an area's own page. */
export const areaLink = (area: string, text?: string) => areaMdLink(area, text)

/** "25 to 45 minutes": the drive from the airport, in a sentence. */
export const minutes = (area: string) => driveWords(zone(area)).replace(/^about /, '')

/** "25 to 45 min": the same, in a table. */
export const minutesShort = (area: string) => driveShort(zone(area)).replace(/\s*[–-]\s*/g, ' to ')

/** "45 minutes": the top of the range, which the suggested pickup for a flight home allows for. */
export const longestDrive = (area: string) => `${zone(area).driveMaxMin} minutes`

/** "3 hours 45 minutes": how long before a flight home checkout suggests leaving a hotel in this area. */
export const lead = (area: string) => leadHoursText(zonePickupLeadMin(zone(area).code))

/**
 * "3 hours 45 minutes before your flight from Paradise Island and from Montagu and Eastern Road, and 3½ hours from
 * everywhere else": every area's suggested pickup, grouped and read from the zones, so the sentence moves with the card.
 */
export function leadsFromEveryArea(): string {
  const byLead = new Map<number, string[]>()
  for (const a of AREAS) {
    const min = zonePickupLeadMin(zone(a).code)
    byLead.set(min, [...(byLead.get(min) ?? []), areaWords(a)])
  }
  const groups = Array.from(byLead.entries()).sort((a, b) => a[1].length - b[1].length || b[0] - a[0])
  const most = groups.pop()!
  if (!groups.length) return `${leadHoursText(most[0])} before your flight, from every area`
  const parts = groups.map(([min, names], i) => `${leadHoursText(min)}${i === 0 ? ' before your flight' : ''} ${listAnd(names.map((n) => `from ${n}`))}`)
  return `${parts.join('; ')}, and ${leadHoursText(most[0])} from everywhere else`
}

/** ", the same to every hotel there" while one fare covers the area, and nothing once the card prices its hotels apart. */
export const sameFareThere = (area: string, words = ', the same to every hotel there') => (oneFare({ slug: area }) ? words : '')

/** "[Grand Hyatt Baha Mar](/transfers/grand-hyatt-baha-mar)": a hotel's own page. A row that is not on the card fails the build. */
export function hotelLink(id: string, text?: string): string {
  const d = DESTINATIONS.find((x) => x.id === id)
  if (!d) throw new Error(`A guide links /transfers/${id}, which is not on the fare card`)
  return `[${text ?? d.name}](/transfers/${d.id})`
}

/** "A, B and C", each linked, and each held to the area the sentence is about. */
export function hotelsIn(area: string, ids: string[]): string {
  return listAnd(ids.map((id) => {
    if (!DESTINATIONS.some((d) => d.id === id && d.area === area)) throw new Error(`A guide puts hotel ${id} in ${area}, and the fare card does not`)
    return hotelLink(id)
  }))
}

// "Our tours pick you up in every one of these areas": each ride area is in a tour pickup zone.
for (const a of AREAS) {
  if (!TOUR_ZONE_OF_AREA[a]) throw new Error(`The guides say the tours pick up in every ride area, and ${a} is in no tour zone`)
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Tours, from the catalogue                                                                                           */
/* ------------------------------------------------------------------------------------------------------------------ */

/** A tour from the catalogue. An id that is not there fails the build here, never prints "undefined". */
export function tour(id: number): Experience {
  const e = experiences.find((x) => x.id === id)
  if (!e) throw new Error(`A guide names tour ${id}, which is not in the catalogue`)
  return e
}

/** A tour's page, its slug worked out from its title as the site's own links are. Never a paused tour's. */
export function tourLink(id: number, text?: string): string {
  if (isTourPaused(id)) throw new Error(`A guide links tour ${id}, which is paused (lib/tour-pause): its page takes no bookings, so leave it out`)
  const slug = slugify(tour(id).title)
  if (getExperienceBySlug(slug)?.id !== id) throw new Error(`A guide links /experience/${slug}, which does not lead to tour ${id}`)
  return `[${text ?? tour(id).title}](/experience/${slug})`
}

/** "about 2 hours": a tour's length, as its catalogue entry gives it. */
export const tourHours = (id: number) => hoursWords(tour(id))

/** 2: the same in hours, for choosing a tour that fits a day. Another shape fails the build. */
export function tourHourCount(id: number): number {
  const m = /^(\d+) hrs?$/.exec(tour(id).duration)
  if (!m) throw new Error(`A guide reads tour ${id}'s length, and "${tour(id).duration}" is not "N hrs"`)
  return Number(m[1])
}

/**
 * "$180 for up to five people, picked up in Nassau or on Paradise Island": a tour's price with the region it picks up
 * in. If the prices desk ever stops selling the tour there, the clause prints the headline price without the place, so
 * the sentence stays true and the build still publishes (lib/blog-prices blogInArea).
 */
export function pickedUpInNassau(id: number): string {
  return blogInArea(id, 1, 'nassau', (price) => `${price} ${blogUnit(id)}, picked up in Nassau or on Paradise Island`, blogFrom(id))
}

/**
 * Holds a sentence to the catalogue: each phrase must still be in the entry of every tour named (lib/catalogue), or the
 * build fails (at checkSays, below a file's posts) and the post is rewritten, instead of promising what a tour no longer
 * includes. Every phrase missing is named at once.
 */
const unsaid: string[] = []
export function says(ids: number[], ...phrases: string[]): void {
  for (const id of ids) {
    const entry = JSON.stringify(tour(id))
    for (const p of phrases) if (!entry.includes(p)) unsaid.push(`tour ${id}: "${p}"`)
  }
}
export function checkSays(): void {
  if (unsaid.length) throw new Error(`The guides say what these catalogue entries no longer do (lib/catalogue.ts); rewrite the passages:\n${unsaid.join('\n')}`)
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Passages the ride guides share                                                                                      */
/* ------------------------------------------------------------------------------------------------------------------ */

/** The rides page's own answer to one of its questions (lib/airport-transfers-content), so the two can never disagree. */
function rideAnswer(question: string): string {
  const f = TRANSFER_FAQS.find((x) => x.q === question)
  if (!f) throw new Error(`A guide repeats the rides page's answer to "${question}", which it no longer has`)
  return f.a
}

/** What the driver charges for a bag past the ones the fare includes, as the rides page gives it: "$2", "$1.75". */
export const BAGS = (() => {
  // From the rides page's own answer, so a guide never says other than it does.
  const m = /Two carry-on pieces per guest are included\. Each piece beyond that is \$([\d.]+), and a golf bag \$([\d.]+)/.exec(rideAnswer('How much luggage can we bring?'))
  if (!m) throw new Error('The guides say what extra bags cost with us, and the rides page\'s luggage answer has changed: rewrite BAGS and the passages that read it')
  return { extra: `$${m[1]}`, golf: `$${m[2]}` }
})()

/** "Children under three travel free": held to the rides page's answer. */
if (!/Children under three travel free/.test(rideAnswer('We are traveling with a baby or young children. Do you have car seats?'))) {
  throw new Error('The guides say children under three ride free with us, and the rides page no longer does')
}

/** "1 or 2 guests": the party a fare covers. */
export const TWO = INCLUDED_WORDS

/** "Each extra guest adds $4 to $6, up to 7 in all." */
export const EACH_EXTRA = extraGuestLine()

/** What happens when a guest lands: the rides page's answers, in one passage. The fares guide has it in full. */
export const AT_ARRIVALS = 'After immigration, collect your bags, clear customs and walk out through the arrivals doors, where your driver waits with your name. We follow your flight, so if you land late your driver waits at no extra charge. Before the day we send you your driver\'s name, the vehicle and its registration plate, and how to reach them.'
/** The same in a line, for a guide to one route. */
export const AT_ARRIVALS_SHORT = 'Immigration first, then your bags, then customs, and your driver is waiting at the arrivals doors with your name. If your flight is late they wait, at no extra charge.'

export const VEHICLE = 'You ride in a private car or van from our local partner\'s licensed taxis, sized to your party and shared with nobody else.'

export const PAY_AND_CANCEL = `You pay online when you book, in US dollars, and nothing is added at checkout. Cancel within ${CANCELLATION_WINDOW_HOURS} hours of booking and you get the amount paid back, less a ${ADMIN_CHARGE_PERCENT} administration charge. After that, or once the ride has begun, it is non-refundable.`

/**
 * Why a flight home needs the time it does: US customs, and the airport's own advice. Its checklist gives two hours for
 * an international flight that is not to the US and its questions page three, so a guest is told the safer one.
 */
export const THREE_HOURS = `Flights to the United States clear US immigration and customs in Nassau, before you board, so the airport asks you to be there at least ${leadHoursText(AIRPORT_TIME_MIN)} ahead. For other international flights its pages say two hours or three, so allow three.`

/** How late a ride can be booked online, and what to do after that: the rides page's rule, for a hotel or for a ship. */
export const bookAhead = (to: 'hotel' | 'ship') => `Online booking closes ${MIN_LEAD_TIME_HOURS} hours before the pickup, which for a ride to your ${to} is when your flight lands. For anything sooner, email ${CONTACT_EMAIL} with your flight number, ${to} and party size, and we will tell you whether a driver is free.`

export const OTHER_HOTEL = 'A villa, apartment or hotel that is not on our list goes under "Other hotel or villa" in its area, at the same fare as the hotels around it.'

export const BIGGER_PARTY = `For ${MAX_TRANSFER_PASSENGERS + 1} guests or more, write to ${CONTACT_EMAIL} for a price.`

/* ------------------------------------------------------------------------------------------------------------------ */
/* Official pages more than one guide cites                                                                            */
/* ------------------------------------------------------------------------------------------------------------------ */

const LAWS = 'https://laws.bahamas.gov.bs/cms/images/LEGISLATION/AMENDING/2024'
const BOARD = 'https://www.nassauparadiseisland.com'
const PORT = 'https://nassaucruiseport.com'
const TRIBUNE = 'https://www.tribune242.com/news'

export const SOURCE = {
  zoneFares: { label: 'Government of The Bahamas: New Providence taxi zone fares, S.I. No. 14 of 2024', url: `${LAWS}/2024-0014S/2024-0014S.pdf` },
  hourFares: { label: 'Government of The Bahamas: taxi maximum fares, bags and hire by the hour, S.I. No. 15 of 2024', url: `${LAWS}/2024-0015S/2024-0015S.pdf` },
  airportTaxis: { label: 'Lynden Pindling International Airport: taxis and zone fares', url: 'https://nassaulpia.com/to-from/taxis/' },
  airportChecklist: { label: 'Lynden Pindling International Airport: when to arrive for your flight', url: 'https://nassaulpia.com/airport-guide/airport-checklist/' },
  airportFaqs: { label: 'Lynden Pindling International Airport: questions and answers', url: 'https://nassaulpia.com/help/faqs/' },
  boardAround: { label: 'Nassau & Paradise Island Promotion Board: getting around', url: `${BOARD}/plan-your-trip/getting-around` },
  boardInfo: { label: 'Nassau & Paradise Island Promotion Board: helpful information', url: `${BOARD}/plan-your-trip/information` },
  boardForts: { label: 'Nassau & Paradise Island Promotion Board: the forts, with the closure notice', url: `${BOARD}/experiences/tour-local-forts` },
  boardStaircase: { label: 'Nassau & Paradise Island Promotion Board: the Queen\'s Staircase', url: `${BOARD}/experiences/the-queens-staircase` },
  boardDowntown: { label: 'Nassau & Paradise Island Promotion Board, March 2026: things to do downtown', url: `${BOARD}/blog/top-things-to-do-in-downtown-nassau` },
  boardFishFry: { label: 'Nassau & Paradise Island Promotion Board: the Fish Fry at Arawak Cay', url: `${BOARD}/experiences/guided-tours/food-drink/arawak-cay-the-fish-fry` },
  bridge: { label: 'Bahamas Information Services: the Paradise Island bridge tolls', url: 'https://www.bahamascustoms.gov.bs/minister-shane-gibson-announced-bridge-toll-increases/' },
  bridgeCards: { label: 'The Tribune, June 2025: the bridge toll booth takes cards', url: `${TRIBUNE}/2025/jun/12/sir-sidney-poitier-bridge-toll-booth-now-accepting-credit-and-debit-cards/` },
  taxiUnion: { label: 'The Tribune, October 2026: the taxi union asks for higher fares', url: `${TRIBUNE}/2026/oct/16/taxi-union-demands-5-fare-hike-amid-rising-fuel-costs/` },
  rideApps: { label: 'The Tribune, November 2026: the taxi union backs a ride app, and Uber has no license', url: `${TRIBUNE}/2026/nov/09/taxi-union-backs-bahamian-built-ride-hailing-app/` },
  jitneyFare: { label: 'Our News, May 2024: the adult jitney fare goes to US$1.50', url: 'https://ournews.bs/bus-drivers-what-25-cents-could-do-for-me/' },
  port: { label: 'Nassau Cruise Port: berths, terminal and distances', url: `${PORT}/port/` },
  portFaqs: { label: 'Nassau Cruise Port: questions and answers', url: `${PORT}/frequently-asked-questions/` },
  portAround: { label: 'Nassau Cruise Port: getting around, with the ferry', url: `${PORT}/transportation/` },
  portSights: { label: 'Nassau Cruise Port: the sights, with walking times', url: `${PORT}/destination/top-attractions/` },
  portServices: { label: 'Nassau Cruise Port: guest services', url: `${PORT}/services-home/guest-services/` },
  shipTimes: { label: 'CruiseMapper: ships calling at Nassau, December 2026', url: 'https://www.cruisemapper.com/ports/nassau-port-27?month=2026-12' },
  norwegian: { label: 'Norwegian Cruise Line: back on board in port, and leaving a cruise early', url: 'https://www.ncl.com/faq/boarding-times' },
  royalMissed: { label: 'Royal Caribbean: if you miss the ship', url: 'https://www.royalcaribbean.com/faq/questions/miss-departure-time' },
  royalEarly: { label: 'Royal Caribbean: joining late or leaving early', url: 'https://www.royalcaribbean.com/faq/questions/different-departure-port-city' },
  atlantis: { label: 'Atlantis Paradise Island: questions and answers', url: 'https://www.atlantisbahamas.com/faq' },
  atlantisDay: { label: 'Atlantis Paradise Island: day passes', url: 'https://www.atlantisbahamas.com/daybooking' },
  bahaMar: { label: 'Baha Mar: questions and answers', url: 'https://bahamar.com/faq/' },
  ardastra: { label: 'Ardastra Gardens: entrance rates and the day\'s schedule', url: 'https://ardastra.com/visitor-registration/' },
  ardastraShows: { label: 'Ardastra Gardens: animal interactions', url: 'https://ardastra.com/animal-interactions/' },
  watlings: { label: 'John Watling\'s Distillery: tours', url: 'https://johnwatlings.com/visit-us/rum-academy/' },
  junkanoo: { label: 'Ministry of Tourism, November 2026: this season\'s Junkanoo parades', url: 'https://www.bahamas.com/pressroom/seasons-greetings-from-the-bahamas-unwrap-new-ways-to-explore-the-islands-this-december' },
  canada: { label: 'Government of Canada: travel advice for The Bahamas', url: 'https://travel.gc.ca/destinations/bahamas' },
  uk: { label: 'UK government: travel advice for The Bahamas', url: 'https://www.gov.uk/foreign-travel-advice/the-bahamas/safety-and-security' },
} as const satisfies Record<string, { label: string; url: string }>

/** A guide's sources block. */
export const sources = (...items: { label: string; url: string }[]): BlogBlock => ({ type: 'sources', items })

/* ------------------------------------------------------------------------------------------------------------------ */
/* A guide                                                                                                             */
/* ------------------------------------------------------------------------------------------------------------------ */

/** Words a reader reads: link targets left out. */
export function wordCount(body: BlogBlock[]): number {
  return body.flatMap(blockStrings).join(' ').replace(/\]\([^)]*\)/g, ']').split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length
}

/** The day the ten guides were written and their outside facts read. A guide rewritten later sets `updatedAt`. */
const WRITTEN = '2026-12-20'

/** A post with its photo from GUIDE_PHOTOS (lib/images), its reading time worked out and the brand's byline. */
export function guide(
  photo: keyof typeof GUIDE_PHOTOS,
  p: Omit<BlogPost, 'category' | 'image' | 'imagePosition' | 'imageAlt' | 'readTime' | 'publishedAt' | 'author'> & { category?: BlogCategory },
): BlogPost {
  const { src, position, alt } = GUIDE_PHOTOS[photo]
  return {
    ...p,
    category: p.category ?? 'Guides',
    image: src,
    imagePosition: position,
    imageAlt: alt,
    readTime: Math.max(1, Math.ceil(wordCount(p.body) / 220)),
    publishedAt: WRITTEN,
    author: MAPL_AUTHOR,
  }
}
