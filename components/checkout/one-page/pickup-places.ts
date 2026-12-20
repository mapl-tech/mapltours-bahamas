/**
 * Places a tour can start from besides the hotels on the ride fare card: the airport and the cruise port, where many
 * of our tour partner's guests arrive for the day. The checkout lists every fare-card hotel too (lib/area-pickups),
 * and "Other hotel or villa" takes any other.
 */
import type { TourZone } from '@/lib/tour-zones'

export type PlaceKind = 'airport' | 'cruise' | 'hotel'

/**
 * `zone` is the pickup zone a tour is quoted from (lib/tour-zones). No zone
 * means outside every region our tours pick up from: a tour is not sold
 * online from there, and the guest writes for a price.
 */
export const PICKUP_PLACES: { name: string; address: string; kind?: PlaceKind; zone?: TourZone }[] = [
  { kind: 'airport', name: 'Lynden Pindling International Airport (NAS)', address: 'Windsor Field Road, Nassau', zone: 'nassau' },
  { kind: 'cruise', name: 'Nassau Cruise Port (Prince George Wharf)', address: 'Bay Street, Downtown Nassau', zone: 'nassau' },
]

/**
 * A hotel that is not on the list still needs to be sayable. The stored value
 * keeps its old wording on purpose: carts saved before the checkout asked for
 * the name right under the list hold exactly this string, and a new spelling
 * would make it read as a typed hotel name. Guests see OTHER_PLACE_LABEL.
 */
export const OTHER_PLACE = 'Other hotel or villa (tell us in the note)'
export const OTHER_PLACE_LABEL = 'Other hotel or villa'

export function isListedPlace(name: string): boolean {
  return PICKUP_PLACES.some((p) => p.name === name)
}

/** The pickup as a guest should read it: never the stored instruction. */
export function placeShown(pickup: string): string {
  return pickup === OTHER_PLACE ? OTHER_PLACE_LABEL : pickup
}
