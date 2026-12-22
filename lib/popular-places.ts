import { singleExperiences } from './experiences'
import { filterExperiences } from './explore-search'
import { AREA_PHOTOS, PLACE_PHOTOS } from './images'

/**
 * The home page's Popular destinations (components/DestinationRail): Nassau, then the places our tours go (owner, Dec 20
 * 2026: "Popular destinations needs to be of tours and only city", then, asked, "Nassau + where tours go"). Until that
 * day the row was the seven ride areas with their airport fares; those stay on /transfers.
 *
 * Every tour runs from Nassau, so the city comes first, then each place a tour visits: by how many tours its search
 * finds, more first, then in the order below. A tile opens /explore searching its name, the search that page runs
 * (lib/explore-search), and the count on it is what that search finds; a place no tour on sale finds is not drawn. Each
 * photo is taken there and shows nowhere else on the home page (home-photos-once.spec).
 */
interface PlaceEntry {
  name: string
  image: string
  /** The point a 3:4 tile keeps in view (CSS object-position). */
  imagePosition: string
  /** The city every tour runs from: first, whatever the counts. */
  city?: boolean
}

const PLACES: PlaceEntry[] = [
  { name: 'Nassau', city: true, image: AREA_PHOTOS.downtown.src, imagePosition: AREA_PHOTOS.downtown.position },
  { name: 'Paradise Island', image: AREA_PHOTOS['paradise-island'].src, imagePosition: AREA_PHOTOS['paradise-island'].position },
  ...Object.entries(PLACE_PHOTOS).map(([name, p]) => ({ name, image: p.src, imagePosition: p.position })),
  { name: 'Cable Beach', image: AREA_PHOTOS['cable-beach'].src, imagePosition: AREA_PHOTOS['cable-beach'].position },
]

export interface PopularPlace {
  name: string
  /** /explore, searching the place's name. */
  href: string
  image: string
  imagePosition: string
  /** How many tours that search finds. */
  tours: number
}

export const POPULAR_PLACES: PopularPlace[] = PLACES
  .map((p, i) => ({ p, i, tours: filterExperiences(singleExperiences, { search: p.name }).length }))
  .filter(({ tours }) => tours > 0)
  .sort((a, b) => Number(Boolean(b.p.city)) - Number(Boolean(a.p.city)) || b.tours - a.tours || a.i - b.i)
  .map(({ p, tours }) => ({ name: p.name, href: `/explore?q=${encodeURIComponent(p.name)}`, image: p.image, imagePosition: p.imagePosition, tours }))
