import { placeSpelling, searchDestinations, ZONES, type TransferDestination, type TransferZone } from './airport-transfers'
import { filterExperiences, normalizeSearchText } from './explore-search'
import { singleExperiences, type Experience } from './experiences'
import { HOME_AIRPORT } from './airports'
import { HOME_CITY } from './region'
import { TRANSFER_AREAS, areaPath, type TransferArea } from './transfer-area-list'

/**
 * What the header's search finds, for the desktop's "Where" list and the phone's search sheet alike:
 *  - hotels from the rides page's own search (lib/airport-transfers searchDestinations): accents, former names ("royal
 *    bahamian"), typing slips and area names, each hotel once;
 *  - an area typed by name opens its own page, every hotel in it with its fare; before anything is typed, the areas are
 *    what the list shows, most asked for first;
 *  - tours by the explore page's own filter;
 *  - Search goes where the list points (headerSearchHref), so it never opens an empty page over a list of hotels.
 */

const MAX_HOTELS = 5

export interface HeaderHits {
  /** Nothing to search yet (under two letters): the list shows the ride areas. */
  browsing: boolean
  /** The ride areas, while nothing is typed. */
  areas: TransferArea[]
  /** Every tour the words find, by the explore page's own filter, so the list and the page it opens agree. */
  tours: Experience[]
  area: TransferArea | null
  hotels: TransferDestination[]
  /** The words ask for the airport ride itself ("airport", "taxi", "nas"). */
  rides: boolean
  none: boolean
}

const RIDE_WORDS = new Set(['airport', 'transfer', 'transfers', 'taxi', 'taxis', 'cab', 'shuttle', 'ride', 'rides', 'driver', 'nas', 'lpia', 'lynden', 'pindling'])

const isOther = (d: Pick<TransferDestination, 'id'>) => d.id.endsWith('-other')

/**
 * The first hotels of a search, every one named: an area's "Other hotel or villa" row takes a place only when there is
 * one to spare, or when it answers best ("villa", "airbnb"). "Atlantis" is five hotels, and the row took the fifth's.
 */
function topHotels(found: TransferDestination[]): TransferDestination[] {
  if (!found.length || isOther(found[0])) return found.slice(0, MAX_HOTELS)
  return [...found.filter((d) => !isOther(d)), ...found.filter(isOther)].slice(0, MAX_HOTELS)
}

/** The area's own name on the fare card ("Cable Beach & Baha Mar"). */
export const areaLabel = (area: Pick<TransferArea, 'slug'>): string => ZONES[`${HOME_AIRPORT}:${area.slug}` as TransferZone].label

/**
 * The area whose name holds every word typed, each from the start of a word ("cable", "baha mar", "paradise isl").
 * The city alone names none: "Nassau" is where every tour runs and six of the seven areas stand, not Downtown Nassau.
 */
function areaNamed(terms: string[]): TransferArea | null {
  if (!terms.some((t) => t.length >= 3)) return null
  if (terms.length === 1 && HOME_CITY.toLowerCase().startsWith(terms[0])) return null
  return TRANSFER_AREAS.find((a) => {
    const words = normalizeSearchText(`${a.mapName} ${a.linkName ?? ''} ${areaLabel(a)}`).split(' ')
    return terms.every((t) => words.some((w) => w.startsWith(t)))
  }) ?? null
}

export function headerSearch(query: string): HeaderHits {
  const q = normalizeSearchText(query)
  if (q.length < 2) return { browsing: true, areas: TRANSFER_AREAS, tours: [], area: null, hotels: [], rides: false, none: false }
  const terms = q.split(' ')
  const area = areaNamed(placeSpelling(q).split(' '))
  const rides = terms.some((t) => RIDE_WORDS.has(t))
  // The ride itself and nothing else ("airport", "NAS"): the rides page, not whatever carries those letters.
  const rideOnly = terms.every((t) => RIDE_WORDS.has(t))
  // An area's own name is a place to ride to: "cable beach" is its hotels, not every tour whose words mention it.
  const tours = area || rideOnly ? [] : filterExperiences(singleExperiences, { search: query })
  // Where a tour answers, only hotels that carry the words in their own name are worth a row beside it.
  const hotels = rideOnly ? [] : tours.length
    ? searchDestinations(query, 40, HOME_AIRPORT)
        .filter((d) => !isOther(d) && terms.every((t) => normalizeSearchText(d.name).split(' ').some((w) => w.startsWith(t))))
        .slice(0, MAX_HOTELS)
    : topHotels(searchDestinations(query, 40, HOME_AIRPORT))
  return { browsing: false, areas: [], tours, area, hotels, rides, none: !tours.length && !area && !hotels.length && !rides }
}

/** Where Search and Enter go: to what the list shows first. An area is its own page; a tour, the explore page; a hotel, its fare; several hotels of one area, that area's page. */
export function headerSearchHref(query: string): string {
  const q = query.trim()
  if (!q) return '/explore'
  const hits = headerSearch(q)
  if (!hits.browsing && !hits.tours.length) {
    if (hits.area) return areaPath(hits.area)
    const named = hits.hotels.filter((d) => !isOther(d))
    // Several hotels of one area ("atlantis" is five on Paradise Island): its page, where each has its fare, not the
    // first of them by name.
    const areas = Array.from(new Set(named.map((d) => ZONES[d.zone].area)))
    const shared = named.length > 1 && areas.length === 1 ? TRANSFER_AREAS.find((a) => a.slug === areas[0]) : undefined
    if (shared) return areaPath(shared)
    if (named.length) return `/transfers?to=${named[0].id}`
    if (hits.hotels.length || hits.rides) return '/transfers'
  }
  return `/explore?q=${encodeURIComponent(q)}`
}
