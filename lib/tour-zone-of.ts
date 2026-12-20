/**
 * Which pickup zone a guest is in (lib/tour-zones), worked out the same way
 * everywhere: the checkout page, the checkout server, the agent tools and the
 * tour email all call zoneOfPickup, so the zone a guest is quoted is the zone
 * checkout charges.
 *
 * Kept apart from lib/tour-zones because it reads the fare card's hotels;
 * the catalog, which every page loads, only needs the zone names.
 */
import { DESTINATIONS, aliasOf, placeSpelling, type TransferDestination } from './airport-transfers'
import { PICKUP_PLACES } from '@/components/checkout/one-page/pickup-places'
import { isTourZone, TOUR_ZONE_OF_AREA, type TourZone } from './tour-zones'

/**
 * The tour zone of a fare-card hotel: its area's (lib/tour-zones
 * TOUR_ZONE_OF_AREA). An area in no zone gives none.
 */
export function zoneOfDestination(d: Pick<TransferDestination, 'area'>): TourZone | null {
  return TOUR_ZONE_OF_AREA[d.area] ?? null
}

const norm = (s: string) => s.normalize('NFC').trim().toLowerCase()

/** Lowercase with the accents taken off, so "Café" is "cafe". */
export const fold = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/**
 * Places guests name that are on another island of The Bahamas, or nowhere near it: quoted by email, never booked
 * online. Matched on plain words (plain). The checkout and the agent tools read this one list. A place with hotels on
 * the fare card is not here, and nor is a word that New Providence also uses ("Harbour Island" is here; "harbour" is
 * not). The last group is the cays off Nassau that a boat goes to and no car does (lib/road-islands).
 */
export const OUT_OF_AREA = /\b(?:grand bahama|freeport|lucaya|port lucaya|west end grand|exumas?|george ?town|staniel cay|great exuma|eleuthera|harbour island|spanish wells|governors? harbour|abacos?|marsh harbour|treasure cay|hope town|green turtle cay|guana cay|elbow cay|bimini|andros|cat island|long island|san salvador|rum cay|inagua|acklins|crooked island|mayaguana|ragged island|berry islands|coco ?cay|castaway cay|half moon cay|ocean cay|celebration key|princess cays?|great stirrup|turks and caicos|providenciales|miami|fort lauderdale|blue lagoon|salt cay|rose island|pearl island|balmoral island)\b/

/** Words alone: accents and apostrophes off, "&" as "and", anything else not a letter or digit a space ("Governor's Harbour", "Turks & Caicos"), and one spelling for a place written two ways ("Marsh Harbor"). */
const plain = (s: string) => placeSpelling(fold(s).replace(/['\u2019]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim())

/** Whether typed text names a place off New Providence and Paradise Island (OUT_OF_AREA). */
export function inTownOffTheCard(text: string | null | undefined): boolean {
  return OUT_OF_AREA.test(plain(text ?? ''))
}

/**
 * A hotel on the fare card by its name, or by a name it carried before (lib/airport-transfers NAME_ALIASES): a guest
 * who types "Sandals Royal Bahamian" means Sandals Bahamas Nassau, its name now, and is not asked which area it is in.
 */
function knownHotel(name: string): TransferDestination | undefined {
  return DESTINATIONS.find((d) => {
    if (norm(d.name) === name) return true
    const alias = aliasOf(d)
    return alias ? norm(alias) === name : false
  })
}

/**
 * The zone a tour is picked up from.
 *  1. A place on the checkout's pickup list: that place's zone, or none.
 *  2. A transfer hotel, by its exact name (a tour email's or an agent's link
 *     carries one): that hotel's zone.
 *  3. Anything else, a typed hotel or villa: the area the guest chose for it,
 *     unless it names a place on another island (inTownOffTheCard). Then it
 *     has no zone whatever area is sent, and checkout refuses it, as the agent
 *     tools do: a villa in Exuma is not a pickup for a tour of Nassau.
 * The guest's area never overrides a place we already know, so nobody is
 * quoted a tour for a pickup it does not serve by picking the wrong area.
 */
export function zoneOfPickup(pickup: string | null | undefined, area?: string | null): TourZone | null {
  const name = norm(pickup ?? '')
  if (!name) return null
  const listed = PICKUP_PLACES.find((p) => norm(p.name) === name)
  if (listed) return listed.zone ?? null
  const hotel = knownHotel(name)
  if (hotel) return zoneOfDestination(hotel)
  if (inTownOffTheCard(name)) return null
  return isTourZone(area) ? area : null
}

/**
 * Area words an assistant or a booking link may use for where a traveller is
 * staying, for text that names no hotel we know ("Cable Beach", "a villa in
 * Lyford Cay"), and the cruise port by the names its guests use. Matched with
 * the accents taken off.
 */
const AREA_WORDS: Array<[TourZone, RegExp]> = [
  ['nassau', /\bnassau\b|\bparadise island\b|\batlantis\b|\bcable beach\b|\bbaha ?mar\b|\bnew providence\b|\blyford cay\b|\bold fort bay\b|\blove beach\b|\bgambier\b|\bsouth ocean\b|\balbany\b|\bmontagu?e?\b|\beastern road\b|\bsandyport\b|\bjunkanoo beach\b|\bprince george wharf\b|\bcruise port\b|\blynden pindling\b/],
]

/**
 * The zone a free-text place names, for a traveller an assistant describes:
 * a known place or hotel first (zoneOfPickup), then area words. Text that
 * names two areas is ambiguous and gets none, so nobody is quoted the cheaper
 * one by accident.
 */
export function zoneFromPlaceText(text: string | null | undefined): TourZone | null {
  const known = zoneOfPickup(text)
  if (known) return known
  // A hotel we know decides, even when its area is in no tour region: a known hotel whose name carries a town in
  // the region but which stands outside it must not be sold the region's tours (checkout would then refuse them,
  // as zoneOfPickup gives it no zone).
  const name = norm(text ?? '')
  if (name && (PICKUP_PLACES.some((p) => norm(p.name) === name) || knownHotel(name))) return null
  const t = norm(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  if (!t) return null
  const hits = AREA_WORDS.filter(([, re]) => re.test(t)).map(([z]) => z)
  return hits.length === 1 ? hits[0] : null
}

/**
 * Whether the guest still has to say which area an unlisted pickup is in:
 * true for a typed place (or "Other hotel or villa" with no name yet) that no
 * list knows. A listed place or a known transfer hotel never asks, and nor
 * does a place on another island: no area could
 * make it a pickup we serve, so the page says so at once instead of asking,
 * and the server's refusal names where the tour is booked
 * (lib/checkout-pricing, a known pickup with no zone).
 */
export function pickupNeedsArea(pickup: string | null | undefined): boolean {
  const name = norm(pickup ?? '')
  if (!name) return false
  return !PICKUP_PLACES.some((p) => norm(p.name) === name) && !knownHotel(name) && !inTownOffTheCard(name)
}
