import type { TourZone } from './tour-zones'
/**
 * Where the day planner measures drives from and to, more exactly than a town.
 *
 * Our tour partner collects guests where they are staying for each tour and gives each tour's time from pickup to
 * drop-off, so every tour stands on the town of its pickup region (TOUR_SITES below), two tours are no drive apart,
 * and the planner adds up their hours. A food stop, if one is ever added, would stand at its own door (STOP_VENUES).
 *
 * Changing a point here changes nothing until lib/drive-times.json is built again (scripts/build-drive-times.mts);
 * tests/unit/drive-times.spec.ts fails while the two disagree.
 */

export interface DrivePoint {
  lat: number
  lng: number
  /** The OpenStreetMap feature the point was read from. */
  source: string
}

export interface TourSite extends DrivePoint {
  /** The catalogue destination this site belongs to: a guard against a stale id. */
  destination: string
  /** Short name for the place, used where a sentence names it. */
  name: string
}

export interface StopVenue extends DrivePoint {
  /** The lib/eats town this venue belongs to: a guard against a renamed stop. */
  town: string
}

/**
 * Each tour region's point in the drive table (lib/transportation LOCATIONS): the town its tours are measured
 * from, and the one a guest staying there is measured from. Guests read the regions by lib/experiences ZONE_TOWN.
 */
export const ZONE_POINT: Record<TourZone, string> = {
  nassau: 'Nassau',
}

const TOWN = { lat: 25.07779, lng: -77.34048, source: 'the region town: Parliament Square, OSM relation/14900727' }

/** Where each tour's day is measured from, by catalogue id. */
export const TOUR_SITES: Record<number, TourSite> = {
  201: { destination: 'Nassau', name: 'Nassau', ...TOWN },
  202: { destination: 'Nassau', name: 'Nassau', ...TOWN },
  203: { destination: 'Nassau', name: 'Nassau', ...TOWN },
}

/** Food stops at their own door, by lib/eats name. None (lib/eats is empty). */
export const STOP_VENUES: Record<string, StopVenue> = {}

/** The table key for a town or hotel in lib/transportation LOCATIONS. */
export const placeKey = (location: string) => `place:${location}`
/** The table key for a tour's own site. */
export const siteKey = (id: number) => `site:${id}`
/** The table key for a food stop's own door. */
export const venueKey = (name: string) => `stop:${name}`
