/**
 * What /llms.txt and /llms-full.txt say about fares, areas, tours and guides, built once for both.
 *
 * Answer engines read these files verbatim and lift sentences from them, so every price, count and drive here is
 * worked from the helpers checkout itself uses (getTransferPrice, tourPrice, the ride card's zones), never typed. A
 * stale or rounded sentence here is an assistant confidently quoting a traveler a fare checkout will not charge.
 */
import { AIRPORTS, HOME_AIRPORT } from './airports'
import {
  DESTINATIONS, INCLUDED_PASSENGERS, INCLUDED_WORDS, MAX_TRANSFER_PASSENGERS, getTransferPrice, isHotelRow, reopensAhead, zonePickupLeadMin,
  type TransferDestination, type TransferTripType,
} from './airport-transfers'
import { TRANSFER_FAQS } from './airport-transfers-content'
import { BLOG_POSTS } from './blog'
import { AIRPORT_TIME_MIN, leadHoursText } from './booking-window'
import { experiences, getSlug, isZonePriced, placeLabel, priceUnitLabel, tourPrice, zonesSold, type Experience } from './experiences'
import { picksUpAtPort, priceRuleLines } from './tour-facts'
import { isTourPaused, pauseNotice, pausedLine } from './tour-pause'
import { TRANSFER_AREAS, areaName, areaPath, areaZone, isOtherRow, type TransferArea } from './transfer-areas'
import { HOME_CITY, brandProfiles } from './region'
import { OTHER_PLACE_LABEL } from '@/components/checkout/one-page/pickup-places'
import { MAX_TOUR_GUESTS, NOT_SOLD_PLACES, NO_AIRPORT_RIDE, extraTourGuestUsd, hotelOnlySentences, toursExtraGuestUsd, toursPickupWords } from './webmcp-tools'

/**
 * Hotels on the card whose names are out of date: nothing written for assistants names one, so no assistant recommends
 * a hotel that is gone, while a guest who books by the old name still gets a ride. None today.
 */
export const OUT_OF_DATE_HOTEL_IDS: ReadonlySet<string> = new Set<string>()

/** A named hotel on the card, its out-of-date names and the cruise port (a pier) aside. */
export const isListedHotel = (d: Pick<TransferDestination, 'hotelId' | 'zone'>) => isHotelRow(d) && !OUT_OF_DATE_HOTEL_IDS.has(d.hotelId as string)

/** "$61", "$1,187". */
export const usd = (n: number) => `$${n.toLocaleString('en-US')}`

/** "a, b and c". */
export const listAnd = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

/**
 * The line that says where else the brand is, "- Find us on: [Instagram](...) and [Google Maps](...)" (lib/region
 * brandProfiles), or nothing while it has no profile of its own: a platform's home page is never one.
 */
export function findUsLine(): string {
  const profiles = brandProfiles()
  return profiles.length ? `- Find us on: ${listAnd(profiles.map((p) => `[${p.name}](${p.url})`))}` : ''
}

const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']
/** "two" for 2; the digits past twelve. */
export const numberWord = (n: number) => NUMBER_WORDS[n] ?? String(n)

/**
 * The house rule (no en or em dashes) for text that is read, not typed here: the ride card writes a drive as
 * "25–45 min" and some guides' excerpts quote it. A number range reads "25 to 45 min".
 */
export const noDashes = (text: string) => text.replace(/(\d½?)\s*[–—]\s*(\d)/g, '$1 to $2')

/** A zone's drive as a sentence reads it: "10 to 20 min", "about 25 min". */
export const driveText = (duration: string) => noDashes(duration.replace(/ from [A-Z]{3}$/, '').replace(/^About /, 'about '))

/* ── Rides ───────────────────────────────────────────────────────────────── */

/** The party sizes the fare table shows after the fare's own party: each size up to the largest booked online. */
export const PARTY_SIZES: number[] = Array.from({ length: MAX_TRANSFER_PASSENGERS - INCLUDED_PASSENGERS }, (_, i) => INCLUDED_PASSENGERS + 1 + i)

interface Range { min: number; max: number }
const range = (xs: number[]): Range => ({ min: Math.min(...xs), max: Math.max(...xs) })
/** "$61", or "$61 to $70" where hotels in one area are priced apart. */
export const rangeUsd = (r: Range) => (r.min === r.max ? usd(r.min) : `${usd(r.min)} to ${usd(r.max)}`)

const price = (id: string, trip: TransferTripType, n: number) => {
  const p = getTransferPrice(id, trip, n)
  if (p == null) throw new Error(`llms: ${id} has no ${trip} fare for ${n}`)
  return p
}

/** Every row of the card in an area: its hotels, its "Other hotel or villa" row, or the cruise port alone. */
const areaRows = (area: Pick<TransferArea, 'slug'>) => DESTINATIONS.filter((d) => d.zone === areaZone(area, HOME_AIRPORT)?.code)

/** The area's fare for a party, across its rows. */
const areaFare = (area: Pick<TransferArea, 'slug'>, trip: TransferTripType, n: number) => range(areaRows(area).map((d) => price(d.id, trip, n)))

/** The fare table: one way and round trip to each area, for the fare's own party and each size above. Every area links to its page. */
export function fareTable(origin: string): string {
  const sizes = [INCLUDED_PASSENGERS, ...PARTY_SIZES]
  const head = `| Area | Trip | ${INCLUDED_WORDS} | ${PARTY_SIZES.map((n) => `${n} guests`).join(' | ')} |`
  const rule = `|---|---|${sizes.map(() => '---').join('|')}|`
  const rows = TRANSFER_AREAS.flatMap((a) => {
    const cells = (trip: TransferTripType) => sizes.map((n) => rangeUsd(areaFare(a, trip, n))).join(' | ')
    const name = `[${areaName(a)}](${origin}${areaPath(a)})`
    return [`| ${name} | One way | ${cells('one_way')} |`, `| ${name} | Round trip | ${cells('round_trip')} |`]
  })
  return [head, rule, ...rows].join('\n')
}

/** True while every hotel and villa in an area has that area's one fare, as the card prices rides today. */
export function onePricePerArea(): boolean {
  return TRANSFER_AREAS.every((a) => (['one_way', 'round_trip'] as const).every((trip) => [INCLUDED_PASSENGERS, ...PARTY_SIZES].every((n) => {
    const r = areaFare(a, trip, n)
    return r.min === r.max
  })))
}

/** An area's named hotels on the card, out-of-date names aside, A to Z. Empty for the cruise port. */
export function areaHotelNames(area: Pick<TransferArea, 'slug'>): string[] {
  return areaRows(area).filter(isListedHotel).map((d) => d.name).sort((a, b) => a.localeCompare(b, 'en'))
}

/**
 * A rides answer as the /transfers page gives it (lib/airport-transfers-content), so these files and the page say the
 * same; `sentences` keeps only its first ones, for the short file. A question that is reworded or removed there fails
 * the build here, rather than leaving a sentence behind.
 */
export function faqAnswer(q: string, sentences?: number): string {
  const f = TRANSFER_FAQS.find((x) => x.q === q)
  if (!f) throw new Error(`llms: the rides FAQ has no "${q}"`)
  if (!sentences) return f.a
  // A sentence ends at a stop with a space or nothing after it: "$1.75 for a golf bag" does not end one.
  const parts = f.a.match(/[\s\S]+?[.!?](?=\s|$)/g) ?? [f.a]
  return parts.slice(0, sentences).join('').trim()
}

/**
 * How long before the flight home checkout suggests the pickup, area by area (lib/airport-transfers
 * zonePickupLeadMin): "3½ hours, or 3 hours 45 minutes from Paradise Island". Most areas share the shortest, so only
 * the others are named.
 */
export function pickupLeadsWords(): string {
  const byLead = new Map<number, string[]>()
  for (const a of TRANSFER_AREAS) {
    const z = areaZone(a, HOME_AIRPORT)
    if (!z) continue
    const lead = zonePickupLeadMin(z.code)
    byLead.set(lead, [...(byLead.get(lead) ?? []), areaName(a)])
  }
  const [shortest, ...longer] = Array.from(byLead.entries()).sort((a, b) => a[0] - b[0])
  return [leadHoursText(shortest[0]), ...longer.map(([lead, areas]) => `${leadHoursText(lead)} from ${listAnd(areas)}`)].join(', or ')
}
/** Why it is that long: the airport's own advice, for flights that clear US customs here. */
export const airportTimeWords = () => `${leadHoursText(AIRPORT_TIME_MIN)} of it at the airport, because flights to the United States clear US customs in ${HOME_CITY}`

/** How many hotels we list in an area, and the drive to it: "11 hotels. Drive: 25 to 45 min." */
export function areaFacts(area: Pick<TransferArea, 'slug'>): string {
  const named = areaHotelNames(area).length
  const drive = `Drive from ${AIRPORTS[HOME_AIRPORT].short}: ${driveText(areaZone(area, HOME_AIRPORT)!.duration)}.`
  return named ? `${named} ${named === 1 ? 'hotel' : 'hotels'}. ${drive}` : `One place, where the ships dock. ${drive}`
}

/** An area's fares for the party a fare covers: "$61 one way or $120 round trip". */
export function areaFareWords(area: Pick<TransferArea, 'slug'>): string {
  return `${rangeUsd(areaFare(area, 'one_way', INCLUDED_PASSENGERS))} one way or ${rangeUsd(areaFare(area, 'round_trip', INCLUDED_PASSENGERS))} round trip`
}

/** Each area once, in the list's order: its page, how many hotels we list there, and the drive. */
export function areaLines(origin: string): string {
  return TRANSFER_AREAS.map((a) => `- [${areaName(a)}](${origin}${areaPath(a)}): ${areaFacts(a)}`).join('\n')
}

/**
 * What a guest picks for a hotel or villa that is not on the list: "Other hotel or villa", as checkout's pickup list
 * says it (components/checkout/one-page/pickup-places), and as the card names each area's row ("Other hotel or villa,
 * Paradise Island", the name checkout shows for a ride booked on it).
 */
export const OTHER_ROW_LABEL = OTHER_PLACE_LABEL

/**
 * Every place on the card in one area, one line each, linked to its booking page (out-of-date names aside), then the
 * area's "Other hotel or villa", by the card's own name for it. While an area has one fare (today), the fares are the
 * table's and each line is only the place; should two hotels in an area ever differ, each carries its own. For
 * llms-full.txt.
 */
export function areaHotelRows(area: Pick<TransferArea, 'slug'>, origin: string): string {
  const ownFares = !onePricePerArea()
  const rows = areaRows(area).filter((d) => isOtherRow(d) || !d.hotelId || !OUT_OF_DATE_HOTEL_IDS.has(d.hotelId))
    .sort((a, b) => Number(isOtherRow(a)) - Number(isOtherRow(b)) || a.name.localeCompare(b.name, 'en'))
  return rows.map((d) => {
    const name = d.name
    // A hotel listed as closed says so until that date is behind us (reopensAhead), as every other surface does.
    const closed = reopensAhead(d.reopens)
    const fare = ownFares ? `: ${usd(price(d.id, 'one_way', INCLUDED_PASSENGERS))} one way or ${usd(price(d.id, 'round_trip', INCLUDED_PASSENGERS))} round trip` : ''
    return `- [${name}](${origin}/transfers/${d.id})${closed ? ` (reopening ${closed})` : ''}${fare}`
  }).join('\n')
}

/* ── Tours ───────────────────────────────────────────────────────────────── */

/** The tours an assistant may offer: the catalogue less any paused one (lib/tour-pause). */
export const onSaleTours = (): Experience[] => experiences.filter((e) => !isTourPaused(e.id))

/** The one region a tour is sold from, or null. */
const oneZone = (e: Experience) => { const sold = zonesSold(e.pricing); return sold.length === 1 ? sold[0] : null }

/** "$180 for up to 5 people", "$55 per person": a tour's price for its smallest party, and what it covers. */
export function tourPriceWords(e: Experience): string {
  const unit = priceUnitLabel(e.pricing)
  const from = isZonePriced(e.pricing) && zonesSold(e.pricing).length > 1 ? 'from ' : ''
  return `${from}${usd(e.price)} ${unit.startsWith('up to') ? `for ${unit}` : unit}`
}
/** ", and $35 to $36 for each guest after that": what a bigger group pays, or nothing for a tour priced by the head. */
export function tourExtraWords(e: Experience): string {
  const extra = extraTourGuestUsd(e.pricing, oneZone(e))
  return extra ? `, and ${extra} for each guest after that` : ''
}

/** ", for two or more guests" when the tour runs for a smallest party of more than one (shown, not enforced). */
export const minGuestsWords = (e: Pick<Experience, 'minGuests'>) => (e.minGuests && e.minGuests > 1 ? `, for ${numberWord(e.minGuests)} or more guests` : '')

/** "About 2 hrs, pickup to drop-off" or "A full day, pickup to drop-off": every duration runs from one to the other. */
export const tourHours = (e: Pick<Experience, 'duration'>) => (e.duration === 'Full day' ? 'A full day, pickup to drop-off' : `About ${e.duration}, pickup to drop-off`)

/** A catalogue list in one sentence, its own words kept: "Food and drinks; A tip for your driver". */
const listOf = (xs?: string[]) => (xs?.length ? xs.join('; ') : '')

/**
 * " Not included: Your dolphin program, booked and paid with Dolphin Encounters or Atlantis; ...": what the tour's price
 * leaves out, in the catalogue's words, so no line reads as more than it sells (a ride to the dolphins is not the dolphin
 * program). Nothing for a tour whose catalogue names nothing.
 */
export const notIncludedWords = (e: Pick<Experience, 'notIncluded'>) => (e.notIncluded?.length ? ` Not included: ${listOf(e.notIncluded)}.` : '')

/** The pickup sentence most tours on sale share, or null when no two share one (then each tour's line carries its own). */
export function sharedPickup(): string | null {
  // The pickup most tours share, said once above the list, with the tours it is not for (sharedPickupFacts); a tour with
  // its own (the ride to the dolphins starts at a hotel or villa only) says it on its line.
  const counts = new Map<string, number>()
  for (const e of onSaleTours()) if (e.fromHotel) counts.set(e.fromHotel, (counts.get(e.fromHotel) ?? 0) + 1)
  const [top, n] = Array.from(counts).sort((a, b) => b[1] - a[1])[0] ?? ['', 0]
  return n > 1 || (n === 1 && counts.size === 1) ? top : null
}

/**
 * The shared pickup line as llms.txt says it once, above the tours, with the tours it is not for named first, so it
 * never reads as every tour's: "For every tour but the Ride to the Dolphins and Back: Pickup at hotels and villas in
 * Nassau, ..., at Nassau airport (NAS), and at the Nassau Cruise Port." Null when no two tours share a line.
 */
export function sharedPickupFacts(tours: Experience[] = onSaleTours()): string | null {
  const shared = sharedPickup()
  if (!shared) return null
  const own = tours.filter((e) => e.fromHotel !== shared)
  return own.length ? `For every tour but ${listAnd(own.map((e) => `the ${e.title}`))}: ${shared}` : shared
}

/**
 * One tour, one line: the price, what it covers and what each guest past that adds, who it runs for, how long, what it
 * is, the ages where it names them, and what its price does not include. Where it goes is in its title; the pickup most
 * tours share is said once above the list (sharedPickupFacts), and a tour with its own (the ride to the dolphins starts
 * at a hotel or villa only) says it here.
 */
export function tourLine(e: Experience, origin: string): string {
  const shared = sharedPickup()
  const pickup = e.fromHotel && e.fromHotel !== shared ? ` ${e.fromHotel}` : ''
  const ages = e.ages ? ` Ages ${e.ages}.` : ''
  return `- [${e.title}](${tourUrl(e, origin)}): ${tourPriceWords(e)}${tourExtraWords(e)}${minGuestsWords(e)}. ${tourHours(e)}. ${e.description}${pickup}${ages}${notIncludedWords(e)}`
}

/**
 * The tours on sale in a sentence, for the files' facts: what one price covers and what each guest past it adds (one
 * figure while every tour agrees, toursExtraGuestUsd), the largest party booked online, and where they pick up, each
 * that starts at a hotel or villa only said with its own catalogue reason (toursPickupWords, hotelOnlySentences). Built
 * from the tours, so it stays true whatever is on sale.
 */
export function toursFacts(tours: Experience[] = onSaleTours()): { price: string; pickup: string; cruise: string | null } {
  const extra = toursExtraGuestUsd(tours)
  const group = tours.every((e) => e.pricing.mode === 'group')
  const price = group
    ? `One price covers the group, ${extra ? `and each guest after that adds ${extra}` : 'and each tour\'s line below says what each guest after that adds'}, up to ${MAX_TOUR_GUESTS} in all; a bigger group is priced by email.`
    : `Each tour's line below says what its price covers, up to ${MAX_TOUR_GUESTS} guests in all; a bigger group is priced by email.`
  const words = toursPickupWords(tours)
  const pickup = `${words.charAt(0).toUpperCase()}${words.slice(1)}.`
  // Said only while some tour picks up at the port; the hotel-only ones are named, each with its catalogue reason.
  const cruise = tours.some(picksUpAtPort)
    ? [
        'On a cruise, your driver picks you up at the port and brings you back there: put the ship and its all-aboard time in the note at checkout, and the time is planned around it.',
        ...hotelOnlySentences(tours),
      ].join(' ')
    : null
  return { price, pickup, cruise }
}

/**
 * What is not sold online beyond paused tours, as each file's list says it: a place no tour goes to (Lucaya National
 * Park, lib/webmcp-tools NOT_SOLD_PLACES) and a ride that does not touch the airport (NO_AIRPORT_RIDE).
 */
export function notSoldExtras(email: string): string[] {
  return [...NOT_SOLD_PLACES.map((p) => p.line), `${NO_AIRPORT_RIDE} Email ${email} to ask.`]
}

/** A tour's own page. */
export const tourUrl = (e: Experience, origin: string) => `${origin}/experience/${getSlug(e)}`

/**
 * The total for each party size booked online, from the tour's smallest to the largest, from its one region; sizes
 * that pay the same are said together: "1 to 5 guests $180, 6 guests $216, ...".
 */
export function tourTotals(e: Experience, upTo = MAX_TOUR_GUESTS): string {
  const zone = oneZone(e)
  if (isZonePriced(e.pricing) && !zone) return ''
  const runs: { from: number; to: number; total: number }[] = []
  for (let n = Math.max(1, e.minGuests ?? 1); n <= upTo; n++) {
    const total = tourPrice(e.pricing, n, zone)
    const last = runs[runs.length - 1]
    if (last && last.total === total) last.to = n
    else runs.push({ from: n, to: n, total })
  }
  return runs.map((r) => `${r.from === r.to ? `${r.from} ${r.from === 1 ? 'guest' : 'guests'}` : `${r.from} to ${r.to} guests`} ${usd(r.total)}`).join(', ')
}

/** One tour in full, for llms-full.txt: everything its page says that a booking turns on. */
export function tourBlock(e: Experience, origin: string): string {
  const list = listOf
  const totals = tourTotals(e)
  // The catalogue's own line on what one price covers ("Each guest after that adds a little") goes: the price line
  // says it in dollars. Every other note stays, the one for cruise guests among them.
  const rule = priceRuleLines(e)
  const goodToKnow = (e.additionalInfo ?? []).filter((l) => !rule.includes(l))
  const lines = [
    `### [${e.title}](${tourUrl(e, origin)})`,
    '',
    `- Price: ${tourPriceWords(e)}${tourExtraWords(e)}${minGuestsWords(e)}.${totals ? ` Totals, all-in: ${totals}.` : ''}`,
    `- Where and how long: ${placeLabel(e)}. ${e.category}. ${tourHours(e)}.`,
    `- What it is: ${e.about ?? e.description}`,
    e.highlights?.length ? `- Highlights: ${list(e.highlights)}.` : '',
    e.included?.length ? `- Included: ${list(e.included)}.` : '',
    e.notIncluded?.length ? `- Not included: ${list(e.notIncluded)}.` : '',
    e.ages ? `- Ages: ${e.ages}.` : '',
    e.fitness ? `- Fitness: ${e.fitness}` : '',
    e.bring?.length ? `- Bring: ${list(e.bring)}.` : '',
    e.fromHotel ? `- Pickup: ${e.fromHotel.replace(/^Pickup (?=at )/, '')}` : '',
    goodToKnow.length ? `- Good to know: ${goodToKnow.join(' ')}` : '',
  ]
  return lines.filter((l, i) => l !== '' || i === 1).join('\n')
}

/**
 * Each paused tour said once with its reason and what is on sale instead (lib/tour-pause PAUSE_NOTICE): tours paused
 * for the same reason, with the same alternative, share one sentence. Never linked: a paused tour's page books
 * nothing. Empty while every tour is on sale.
 */
export function pausedSentences(origin: string): string[] {
  const groups = new Map<string, { titles: string[]; reason: string; instead: Experience | undefined }>()
  for (const e of experiences.filter((x) => isTourPaused(x.id))) {
    const n = pauseNotice(e.id)
    const key = n ? `${n.reason}|${n.instead}` : `|${e.id}`
    const g = groups.get(key) ?? { titles: [], reason: n?.reason ?? '', instead: n ? experiences.find((x) => x.id === n.instead && !isTourPaused(x.id)) : undefined }
    g.titles.push(e.title)
    groups.set(key, g)
  }
  return Array.from(groups.values()).map((g) => {
    const first = g.titles.length === 1 ? pausedLine(g.titles[0]) : `${listAnd(g.titles)} are not taking bookings right now.`
    const instead = g.instead ? ` The [${g.instead.title}](${origin}/experience/${getSlug(g.instead)}) is on sale instead.` : ''
    return `${first}${g.reason ? ` ${g.reason}` : ''}${instead}`
  })
}

/* ── Guides ──────────────────────────────────────────────────────────────── */

/** Every guide, newest first: its title, its page and its excerpt. */
export function guideLines(origin: string): string {
  return BLOG_POSTS.slice()
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .map((p) => `- [${p.title}](${origin}/blog/${p.slug}): ${p.excerpt}`)
    .join('\n')
}

/** Lines joined as a list block, the empty ones left out. */
export const lines = (...xs: string[]) => xs.filter(Boolean).join('\n')
