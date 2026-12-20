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
