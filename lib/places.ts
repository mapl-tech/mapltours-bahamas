/**
 * Places: real restaurants and cultural sites travelers can add to an
 * itinerary but do NOT pay for here.
 *
 * These are deliberately a separate concept from `Experience` (lib/experiences.ts):
 *
 *   Experience — MAPL sells it, it has a price, it goes through checkout.
 *   Place      — a real third-party venue. MAPL routes you there as part of
 *                the day; you settle your own bill on arrival.
 *
 * Keeping them apart is not cosmetic. /api/checkout prices every cart line
 * against the experiences catalogue and REJECTS ids it does not recognise,
 * so a place added to the paid cart would fail checkout outright. Places
 * live in their own store (lib/places-cart.ts) and never reach pricing.
 *
 * ── Two things the owner must settle before launch ──────────────────────
 *
 * 1. IMAGES are licensed stock, not photographs of these venues. Real photos
 *    of a named business cannot be used without either the owner's
 *    permission or a licensed source; `imageIsPlaceholder` marks every one
 *    so none of this is mistaken for the real thing. Options are noted in
 *    the section at the bottom of this file.
 *
 * 2. RATINGS are intentionally absent. Attaching an invented score to a real
 *    third-party business misrepresents someone else's reputation, so the
 *    field stays null until it is wired to a real source. The UI simply
 *    omits the rating chip when it is null.
 *
 * Parish and town are researched but should be confirmed by someone on the
 * ground before launch — a wrong parish on a real business is the kind of
 * error a local visitor spots immediately.
 */

export type PlaceKind = 'food' | 'culture'

/** The islands our tours pick up on (lib/tour-zones), where a place would sit. None are listed yet. */
export type PlaceParish = 'New Providence'

export const PLACE_PARISHES: PlaceParish[] = ['New Providence']

export interface PlaceRating {
  value: number
  /** Where the score came from, shown to the traveler for provenance. */
  source: string
}

export interface Place {
  id: string
  kind: PlaceKind
  name: string
  /** Town or district, shown with the parish as the real location. */
  town: string
  parish: PlaceParish
  /** One line on why it is worth the stop. */
  blurb: string
  image: string
  /** True while `image` is licensed stock rather than a photo of this venue. */
  imageIsPlaceholder: boolean
  /** Starting point for the traveler's own time choice, in hours. */
  suggestedHours: number
  /**
   * Seeded rating. Left null in the catalogue — the live score comes from
   * Google at render time (see lib/google-places.ts). Never invent this.
   */
  rating: PlaceRating | null
  /**
   * Text query used to resolve this venue against Google Places. Kept
   * human-readable so it can be corrected by hand when a lookup misses;
   * an opaque place id could not be sanity-checked by eye.
   */
  googleQuery: string
}

/**
 * None yet: each one here has to be a real, operating place
 * checked on the ground before a guest is sent to it.
 */
export const PLACES: Place[] = []

export const FOOD_PLACES = PLACES.filter((p) => p.kind === 'food')
export const CULTURE_PLACES = PLACES.filter((p) => p.kind === 'culture')

export function getPlace(id: string): Place | undefined {
  return PLACES.find((p) => p.id === id)
}

/** "Arawak Cay · New Providence": the real location, as displayed on the card. */
export function placeLocation(p: Place): string {
  return `${p.town} · ${p.parish}`
}

/** Choices offered when a traveler says how long they want somewhere. */
export const HOUR_CHOICES = [0.5, 1, 1.5, 2, 3, 4] as const

export function formatHours(h: number): string {
  if (h < 1) return `${Math.round(h * 60)} min`
  if (Number.isInteger(h)) return `${h} hr`
  return `${h} hrs`
}

/* ── Getting real photos and ratings in ───────────────────────────────────
 *
 * Google Places API returns both, licensed for display, keyed by place id:
 * a Place Details call gives `rating`, `user_ratings_total` and photo
 * references, and Google's terms allow showing them with attribution. That
 * is the only route that supplies both without contacting each venue.
 *
 * Otherwise: photograph the venues, or get written permission from each.
 * Populate `image` + set `imageIsPlaceholder: false`, and fill `rating`
 * with { value, source } so the card can show where the score came from.
 */
