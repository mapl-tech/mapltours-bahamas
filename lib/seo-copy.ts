/**
 * The titles and descriptions of the site's main landing pages, every number worked out from the catalogue and the
 * fare card (getTransferPrice and the tour price rule underneath), never typed.
 *
 * A title is the page's own words before the layout's " | MAPL Tours Bahamas" (21 characters), so the searched words
 * come first and the part before the brand stays at 60 characters or less; a description stays at 160 or less
 * (tests/unit/seo-pages.spec.tsx holds both for every page here).
 */
import { BRAND } from './region'
import { cheapestFare } from './airport-transfers'
import { singleExperiences } from './experiences'
import { TOUR_ZONES, TOUR_ZONE_LABEL } from './tour-zones'
import { tourPriceFacts, listAnd, picksUpAtPort } from './tour-facts'
import { HOME_AIRPORT, TRANSFER_AREAS, areaFares, areaZone, driveWords, fareWords, type TransferArea } from './transfer-areas'

export const TITLE_MAX = 60
export const DESCRIPTION_MAX = 160

/** The first form that fits a results page, else the last (the shortest): a price or a name that grows must not cut the line. */
const fits = (forms: string[]) => forms.find((f) => f.length <= DESCRIPTION_MAX) ?? forms[forms.length - 1]

/** "Nassau and Paradise Island": every place the tour regions name, in their order (as app/layout's description). */
export function placesServed(): string {
  return listAnd(TOUR_ZONES.flatMap((z) => TOUR_ZONE_LABEL[z].split(/, | & /)))
}

/** The lowest headline price of a tour on sale: per person, or a group's whole price (lib/tour-facts). */
export function lowestTourPrice(): number {
  return Math.min(...singleExperiences.map((e) => tourPriceFacts(e).amount))
}

/** The home page's whole title (title.absolute: the brand leads it, so the layout's suffix is not added). */
export const HOME_TITLE = `${BRAND}: Nassau Airport Transfers & Tours`

/** Which tours start at the cruise port as well as at hotels (all but the ride to the dolphins today), in words. */
function portPickupSentence(): string {
  const port = singleExperiences.filter(picksUpAtPort).length
  if (port === singleExperiences.length) return 'Hotel or cruise port pickup.'
  return port ? `Cruise port pickup on ${port} of them.` : ''
}

export function homeDescription(): string {
  // The rides go to the cruise port too; not every tour starts there (portPickupSentence), so the port is the rides'.
  return `Private Nassau airport transfers from $${cheapestFare('one_way')} for two, to your hotel, villa or the cruise port, and ${singleExperiences.length} private tours from $${lowestTourPrice()} for your group. Book online.`
}

export const EXPLORE_TITLE = 'Private Nassau Tours & Shore Excursions'

/** What the tours on sale are, by their own tags: a kind is named only while a tour on sale has it. */
const KINDS: Array<[tag: string, words: string]> = [
  ["Queen's Staircase", "the Queen's Staircase"],
  ['Flamingos', 'the marching flamingos'],
  ['Fish Fry', 'the Fish Fry'],
  ['Private Driver', 'a driver for half a day'],
  ['Dolphins', 'a ride to the dolphins'],
]

/** The kinds of tour on sale, in words ("the Queen's Staircase", "the marching flamingos", ...): /explore's description and its share card. */
export function tourKinds(): string[] {
  return KINDS.filter(([tag]) => singleExperiences.some((e) => e.tags.includes(tag))).map(([, w]) => w)
}

export function exploreDescription(): string {
  const kinds = listAnd(tourKinds())
  const what = `${singleExperiences.length} private Nassau tours from $${lowestTourPrice()} for your group: ${kinds}.`
  // "per group" says the same in fewer letters, for when the five kinds leave no room for "for your group".
  const short = `${singleExperiences.length} private Nassau tours from $${lowestTourPrice()} per group: ${kinds}.`
  return fits([`${what} ${portPickupSentence()}`.trim(), what, short])
}

export function transfersTitle(): string {
  return `Nassau Airport Transfers from $${cheapestFare('one_way')} for Two`
}

export function transfersDescription(): string {
  // The areas asked for first, by name, so the line fits whatever the card sells.
  const named = TRANSFER_AREAS.slice(0, 4).map((a) => a.linkName ?? a.mapName)
  const what = `Private rides from Nassau airport (NAS) to ${listAnd(named)}, from $${cheapestFare('one_way')} for one or two guests.`
  return fits([`${what} Fixed fares, booked online.`, `${what} Fixed fares.`, what])
}

/** "Nassau Airport to Paradise Island Transfer, $61 for Two"; the area's short name, and shorter forms past 60 characters. */
export function areaPageTitle(area: TransferArea): string {
  const f = areaFares(area)
  const fare = f.oneWay.min === f.oneWay.max ? `$${f.oneWay.min}` : `from $${f.oneWay.min}`
  const place = area.linkName ?? area.mapName
  const forms = [
    `Nassau Airport to ${place} Transfer, ${fare} for Two`,
    `Nassau Airport to ${place} Transfer, ${fare}`,
    `NAS Airport to ${place} Transfer, ${fare}`,
  ]
  return forms.find((t) => t.length <= TITLE_MAX) ?? forms[forms.length - 1]
}

/** The drive from Nassau airport and both fares for one or two guests, from the card. */
export function areaPageDescription(area: TransferArea): string {
  const f = areaFares(area)
  const home = areaZone(area, HOME_AIRPORT)
  const place = area.slug === 'cruise-port' ? `the ${area.mapName}` : area.linkName ?? area.mapName
  const drive = home ? `, ${driveWords(home)} away` : ''
  const price = `${fareWords(f.oneWay)} one way or ${fareWords(f.roundTrip)} round trip for one or two guests`
  const forms = [
    `Private transfer from Nassau airport (NAS) to ${place}${drive}: ${price}, in your own vehicle.`,
    `Private transfer from Nassau airport (NAS) to ${place}${drive}: ${price}.`,
    `Private transfer from Nassau airport (NAS) to ${place}: ${price}.`,
  ]
  return fits(forms)
}

/** The journal's index: its subject first, the journal's name in its heading (components/BlogIndex). */
export const BLOG_TITLE = 'Nassau Travel Guides: Airport Rides, Tours, Where to Stay'
/** The journal's name, the brand in full: the sister site's is "The MAPL Tours Journal" (Dec 20 2026). */
export const BLOG_NAME = `The ${BRAND} Journal`
/** The line under the journal's name on its index, in the title's words. */
export const BLOG_SUBJECT = 'Nassau travel guides: airport rides, tours, where to stay'

export function blogDescription(postCount: number): string {
  return `${postCount} guides to Nassau and Paradise Island: airport transfer fares, getting to Atlantis and Baha Mar, a day from your cruise ship, the sights and where to stay.`
}
