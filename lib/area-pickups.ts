/**
 * The tour checkout's pickup list for the area the guest said they are
 * staying in (lib/stay-area), A to Z: the tour list's own places there (the
 * airport and the cruise port included) and every hotel on the ride fare card
 * in that area that the tour list does not already name.
 *
 * Every name here resolves to this area through zoneOfPickup, as the
 * checkout server resolves it, so the price a guest is shown for the place
 * they pick is the price they are charged (tests/unit/stay-area.spec.ts).
 */
import { DESTINATIONS, ZONES, searchDestinations } from './airport-transfers'
import { PICKUP_PLACES } from '@/components/checkout/one-page/pickup-places'
import { inTownOffTheCard, zoneOfDestination, zoneOfPickup } from './tour-zone-of'
import type { TourZone } from './tour-zones'
import type { Experience } from './experiences'
import { cruiseLine, picksUpAtAirport, picksUpAtPort } from './tour-facts'

/*
 * Where a tour may start, one rule for the agent tools (lib/webmcp-tools), the checkout page, its server
 * (app/api/checkout) and the /book link (lib/agent/booking-link): the airport and the cruise port only for a tour whose
 * own pickup line names them. The ride to the dolphins starts at a hotel or villa only. Here, not in lib/webmcp-tools,
 * so the checkout page carries it without the tools.
 */

/** The airport or the cruise port, as the pickup lists name it. */
export interface PickupSpot { kind: 'airport' | 'cruise'; name: string }

/**
 * The airport or the cruise port, when a traveler's words name one of them as the pickup lists spell it ("the cruise
 * port", "Prince George Wharf", "Nassau airport", "NAS": lib/area-pickups pickupPlaceName), else null: a hotel, a villa,
 * an area, or words no list knows. Read only to leave out or refuse a tour that does not pick up there; it never moves
 * anyone's pickup.
 */
export function airportOrPort(text: string): PickupSpot | null {
  const name = pickupPlaceName(text)
  const listed = name ? PICKUP_PLACES.find((p) => p.name === name) : undefined
  return listed && (listed.kind === 'airport' || listed.kind === 'cruise') ? { kind: listed.kind, name: listed.name } : null
}

/** Whether a tour picks up at that airport or port, as its own pickup line says (lib/tour-facts). */
export const picksUpAtSpot = (e: Pick<Experience, 'fromHotel'>, spot: PickupSpot) => (spot.kind === 'cruise' ? picksUpAtPort(e) : picksUpAtAirport(e))

/** The place in a sentence: "the Nassau Cruise Port (Prince George Wharf)", "Lynden Pindling International Airport (NAS)". */
const spotWords = (spot: PickupSpot) => (spot.kind === 'cruise' ? `the ${spot.name}` : spot.name)

/**
 * A tour's catalogue line for cruise guests, as the reason it does not start at the port, without its opening question:
 * "Dolphin Encounters asks cruise guests to book through their ship, so this ride starts at a hotel or villa." (the tour
 * page's question about the port answers in the same words, lib/tour-facts tourFaqs). Empty for a tour with no such line.
 */
export const cruiseReason = (e: Pick<Experience, 'additionalInfo'>) => (cruiseLine(e) ?? '').replace(/^Coming in on a cruise ship\?\s*/i, '').trim()

/**
 * Why a tour is not booked from the airport or the cruise port, in words an assistant passes on: that it starts at a
 * hotel or villa only, and why, from its own catalogue: its line for cruise guests at the port, and at the airport its
 * pickup line, the only word the catalogue has there. "Ride to the Dolphins and Back starts at a hotel or villa only, not
 * at the Nassau Cruise Port (Prince George Wharf): Dolphin Encounters asks cruise guests to book through their ship."
 * The checkout page shows it on its pickup field, and its server and the /book link refuse with it.
 */
export function notPickedUpThere(e: Experience, spot: PickupSpot): string {
  const hotelOnly = !picksUpAtPort(e) && !picksUpAtAirport(e)
  const head = hotelOnly
    ? `${e.title} starts at a hotel or villa only, not at ${spotWords(spot)}`
    : `${e.title} does not pick up at ${spotWords(spot)}`
  // The catalogue's line ends on what the head has just said ("…, so this ride starts at a hotel or villa."), and a
  // guest reads it at checkout: said once.
  const reason = spot.kind === 'cruise' ? cruiseReason(e) : ''
  const why = hotelOnly ? reason.replace(/,\s*so this (?:ride|tour) starts at a hotel or villa\.$/i, '.') : reason
  return why ? `${head}: ${why}` : `${head}.${e.fromHotel ? ` ${e.fromHotel}` : ''}`
}

/** The first tour in a cart that does not start at the airport or port a pickup names, with why; null when every one does. */
export function pickupRefusal(tours: Experience[], pickup: string | null | undefined): string | null {
  const spot = airportOrPort(pickup ?? '')
  const e = spot ? tours.find((x) => !picksUpAtSpot(x, spot)) : undefined
  return spot && e ? notPickedUpThere(e, spot) : null
}

/** Whether every tour in a cart starts at the airport, or the port: checkout offers those pickups only then. */
export const everyTourStartsAt = (tours: Pick<Experience, 'fromHotel'>[], kind: 'airport' | 'cruise') =>
  tours.every((e) => (kind === 'cruise' ? picksUpAtPort(e) : picksUpAtAirport(e)))


/**
 * A name as two lists may spell the same hotel: no case, no accents, no "the". A comma is part of resorts' own names
 * ("The Ocean Club, A Four Seasons Resort"), so nothing after one is dropped.
 */
function sameHotel(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function areaPickups(zone: TourZone): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  const add = (name: string) => {
    const key = sameHotel(name)
    if (!key || seen.has(key)) return
    seen.add(key)
    out.push(name)
  }
  // The tour list first, so its spelling (and its address hint) wins a tie.
  for (const p of PICKUP_PLACES) if (p.zone === zone && zoneOfPickup(p.name) === zone) add(p.name)
  for (const d of DESTINATIONS) {
    if (d.id.endsWith('-other')) continue
    if (zoneOfDestination(d) !== zone || zoneOfPickup(d.name) !== zone) continue
    add(d.name)
  }
  return out.sort((a, b) => a.localeCompare(b, 'en'))
}

/** Whether a pickup is one of the names some area's list offers (so checkout shows it as chosen, not as a typed place). */
export function isAreaPickup(name: string | null | undefined): boolean {
  if (!name) return false
  const zone = zoneOfPickup(name)
  return !!zone && areaPickups(zone).includes(name)
}

/** Words that say nothing about which place: left out before a typed name is compared with a list's names. */
const FILLER = new Set(['the', 'and', 'our', 'hotel', 'hotels', 'resort', 'resorts', 'spa', 'all', 'inclusive', 'bahamas', 'bahama'])

/**
 * The ride areas' own words ("Lyford Cay & Love Beach": lyford, cay, love, beach), and words that only say where. Typed
 * alone they name a place, never a hotel: "Lyford Cay" is one club's name too, and must not become that club.
 */
const PLACE_WORDS = new Set([
  ...Object.values(ZONES).flatMap((z) => sameHotel(`${z.label} ${z.province}`).split(' ')),
  'city', 'town', 'beach', 'bay', 'coast', 'near', 'centre', 'center', 'downtown', 'new', 'providence', 'island',
])

/** The same words without the cruise port's own two: what is left only says which part of the island. */
const AREA_ONLY = new Set(Array.from(PLACE_WORDS).filter((w) => w !== 'cruise' && w !== 'port'))

/** What follows "cruise" when a traveller means the port: "cruise ship", "cruise terminal", "the cruise dock". */
const CRUISE_WORDS = new Set(['ship', 'ships', 'terminal', 'dock', 'docks', 'pier', 'liner'])

/** A typed name's own words: three letters or more, filler out. */
const contentWords = (text: string) => sameHotel(text).split(' ').filter((w) => w.length > 2 && !FILLER.has(w))

/** True when every word is somewhere in the name (a word may be part of a longer one: "tangerin" in "tangerine"). */
const allIn = (words: string[], name: string) => {
  const own = sameHotel(name)
  return words.every((w) => own.includes(w))
}

/** True when every word is a whole word of the name: "port" is the cruise port's, and not the airport's. */
const wholeIn = (words: string[], name: string) => {
  const own = sameHotel(name).split(' ')
  return words.every((w) => own.includes(w))
}

/**
 * The place a traveller's words name, spelled as the pickup lists spell it, so the tour checkout shows it as chosen
 * and the tools price it from its own area: a listed place (the airport, the cruise port), or a hotel on the fare
 * card, found the way find_transfer_destination finds it.
 *
 * A name is resolved only when the search finds ONE hotel and every word typed, the area's own words aside, is in that
 * hotel's name: "Breezes Cable Beach" is Breezes Resort & Spa Bahamas. The pickup is where the driver goes, so anything
 * less certain comes back as typed: a villa or a street (checkout asks for its area), words two hotels answer to
 * ("Atlantis" is five), words that only name an area ("Cable Beach"), and a place on another island, which no hotel
 * here may stand in for ("Sandals Emerald Bay, Exuma" is not Sandals Bahamas Nassau).
 */
export function pickupPlaceName(text: string | null | undefined): string {
  const typed = (text ?? '').replace(/\s+/g, ' ').trim()
  if (!typed) return ''
  const key = sameHotel(typed)
  const listed = PICKUP_PLACES.find((p) => sameHotel(p.name) === key) ?? DESTINATIONS.find((d) => d.hotelId && sameHotel(d.name) === key)
  if (listed) return listed.name
  if (inTownOffTheCard(typed)) return typed
  // Words no list spells: the airport's local initials, and a cruise ship, its terminal or its dock (Nassau has one
  // cruise port). A cruise guest who finds no port in the list types these as their "hotel", and a tour that does not
  // start at the port must still see the port in them (airportOrPort).
  const own = key.split(' ')
  if (own.includes('lpia')) return PICKUP_PLACES.find((p) => p.kind === 'airport')?.name ?? typed
  if ((own.includes('cruise') && own.some((w) => CRUISE_WORDS.has(w))) || /^(our |my |a )?ship$/.test(key)) {
    return PICKUP_PLACES.find((p) => p.kind === 'cruise')?.name ?? typed
  }
  const words = contentWords(typed)
  // Words that only say where name an area, whatever place carries them: "Nassau" is not the Nassau Cruise Port.
  if (!words.length || words.every((w) => AREA_ONLY.has(w))) return typed
  // The airport and the cruise port by the words people use: "Prince George Wharf", "Nassau airport" (the area's own
  // words aside, as for a hotel below).
  const nameWords = words.filter((w) => !PLACE_WORDS.has(w))
  let places = PICKUP_PLACES.filter((p) => wholeIn(words, p.name))
  if (!places.length) places = PICKUP_PLACES.filter((p) => allIn(words, p.name))
  if (!places.length && nameWords.length) places = PICKUP_PLACES.filter((p) => allIn(nameWords, p.name))
  if (places.length === 1) return places[0].name
  if (places.length > 1 || !nameWords.length) return typed
  const found = searchDestinations(typed, 50).filter((d) => d.hotelId)
  if (new Set(found.map((d) => d.hotelId)).size !== 1) return typed
  return allIn(nameWords, found[0].name) ? found[0].name : typed
}
