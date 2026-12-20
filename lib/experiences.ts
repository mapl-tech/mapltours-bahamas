import { HERO } from './images'
import { CATALOG } from './catalogue'
import { CONTACT_EMAIL } from './region'
import { TOUR_ZONES, type TourZone } from './tour-zones'
import { applyRateCards, type RateCard } from './tour-rates'
import rateSnapshot from './tour-rates.snapshot.json'
import { isTourPaused } from './tour-pause'

export type ExperienceCategory = 'Adventure' | 'Nature' | 'Music' | 'Food' | 'Culture' | 'Water'

export interface Comment {
  id: number
  user: string
  avatar: string
  text: string
  time: string
  likes: number
}

/**
 * How the operator charges for a tour. Four shapes cover the whole rate sheet:
 *
 *  group      a flat rate covering a party of 1..tierMax (a private tour: one
 *             person or four pay the same), then `extraPerPerson` x party
 *             size once the party is larger.
 *  per_person `baseRate` per head up to tierMax, then the discounted
 *             `extraPerPerson` per head for larger parties.
 *  by area    a group tour with `zoneRates`: the flat rate for 1..tierMax
 *             depends on the zone the guest is picked up from (lib/tour-zones),
 *             and each guest past tierMax ADDS `extraPerPerson` on top of it.
 *  by area, per person
 *             a per_person tour with `zoneRates`: every guest pays the rate of
 *             the zone the party is picked up from, whatever the party's size.
 *             `tierMax` and `extraPerPerson` do not apply to this shape.
 *
 * `perPersonAddon` is added for every guest in any shape: the second site's
 * entry when two sights share one day.
 *
 * These are the OPERATOR's costs. What the customer pays is derived from them
 * by tourPrice(), which adds MAPL's margin and covers card processing. The
 * live rate cards are edited in /admin/tour-rates and published with each
 * deploy (lib/tour-rates.ts); the values in the catalog below are the
 * defaults they start from.
 */
export interface TourPricing {
  mode: 'group' | 'per_person'
  /**
   * Operator cost for a party of 1..tierMax (flat for group, per head
   * otherwise). For a tour priced by area it is the cheapest zone's rate, kept
   * so a reader that knows nothing of zones still prints a true "from".
   */
  baseRate: number
  tierMax: number
  /**
   * Operator cost PER PERSON once the party exceeds tierMax: the whole party
   * per head for group and per_person, each extra guest on top of the zone
   * rate for a group tour priced by area. Unused by a per-person tour priced
   * by area, whose every guest pays the zone's rate.
   */
  extraPerPerson: number
  /**
   * Operator rate by pickup zone: for the party of 1..tierMax on a group
   * tour, for each guest on a per_person one. A zone left out is not sold online.
   */
  zoneRates?: Partial<Record<TourZone, number>>
  /** Added for every guest on top of everything else. */
  perPersonAddon?: number
}

/** True when the price depends on where the guest is picked up. */
export function isZonePriced(p: TourPricing): boolean {
  return !!p.zoneRates && Object.values(p.zoneRates).some((v) => typeof v === 'number')
}

/** The zones this tour is sold from, west to east. */
export function zonesSold(p: TourPricing): TourZone[] {
  return isZonePriced(p) ? TOUR_ZONES.filter((z) => typeof p.zoneRates?.[z] === 'number') : []
}

/** Whether a guest picked up in this zone can book it online. Always true for a tour not priced by area. */
export function zoneSells(p: TourPricing, zone: TourZone | null | undefined): boolean {
  if (!isZonePriced(p)) return true
  return !!zone && typeof p.zoneRates?.[zone] === 'number'
}

/** The zones a tour priced by area is NOT sold from online, west to east. Empty for any other tour. */
export function zonesNotSold(p: TourPricing): TourZone[] {
  return isZonePriced(p) ? TOUR_ZONES.filter((z) => typeof p.zoneRates?.[z] !== 'number') : []
}

/** The town a guest knows each zone by, for sentences (the full labels carry "&"). */
export const ZONE_TOWN: Record<TourZone, string> = {
  nassau: 'Nassau',
}

const listWords = (words: string[], last: 'and' | 'or') =>
  words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} ${last} ${words[words.length - 1]}`

/** A zone in the sentence that says where a tour picks up, when its town alone would leave guests out. */
const PICKUP_WORDS: Partial<Record<TourZone, string>> = { nassau: 'Nassau and Paradise Island' }

/**
 * Where a tour priced by area is booked online, in a guest's words: "in Nassau
 * and Paradise Island", or "from A to C" for a run of three or more
 * neighbouring areas.
 */
export function soldFromPhrase(p: TourPricing): string {
  const sold = zonesSold(p)
  const idx = sold.map((z) => TOUR_ZONES.indexOf(z))
  const neighbours = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1)
  if (sold.length >= 3 && neighbours) return `from ${ZONE_TOWN[sold[0]]} to ${ZONE_TOWN[sold[sold.length - 1]]}`
  return `in ${listWords(sold.map((z) => PICKUP_WORDS[z] ?? ZONE_TOWN[z]), 'and')}`
}

/**
 * The tour page's line under the area prices: names the areas the tour is not
 * booked from online, so a guest staying there knows before checkout, then the
 * usual offer.
 */
export function notSoldAreasNote(p: TourPricing): string {
  const off = zonesNotSold(p)
  return off.length
    ? `Not booked online from ${listWords(off.map((z) => ZONE_TOWN[z]), 'or')}. Staying there or anywhere else? Write to us for a price.`
    : 'Staying somewhere else? Write to us for a price.'
}

/**
 * Checkout's sentence when the guest's pickup is outside the areas a tour is
 * booked from: where it IS booked, and the two things they can do (write for
 * a price, or remove it). Never "choose another pickup": a guest cannot move
 * hotels to buy a tour.
 */
export function notSoldOnlineLine(title: string, p: TourPricing, zone: TourZone | null | undefined): string {
  return `${title} is booked online only for pickups ${soldFromPhrase(p)}. For a pickup ${zone && ZONE_TOWN[zone] ? `in ${ZONE_TOWN[zone]}` : 'anywhere else'}, write to ${CONTACT_EMAIL} and we will send you a price, or remove it from your trip.`
}

/** True when every guest pays their own pickup zone's rate: a per-person tour priced by area. */
export function isPerPersonByArea(p: TourPricing): boolean {
  return p.mode === 'per_person' && isZonePriced(p)
}

/**
 * The zone's rate (the flat rate for 1..tierMax on a group tour, the rate per
 * guest on a per-person one): the zone's own when it is sold there, otherwise
 * the cheapest zone's, which is what every "from" price shows. Checkout never
 * relies on the fallback: priceTourCart refuses a tour priced by area unless
 * zoneSells() is true for the guest's zone.
 */
function partyRate(p: TourPricing, zone: TourZone | null | undefined): number {
  if (!isZonePriced(p)) return p.baseRate
  if (zone && typeof p.zoneRates?.[zone] === 'number') return p.zoneRates[zone] as number
  return Math.min(...zonesSold(p).map((z) => p.zoneRates?.[z] as number))
}

/**
 * MAPL's profit on a tour, as a share of the operator's rate, after card fees
 * and after paying the operator: 15%, the owner's rule for rides and tours
 * alike ("reduce both to 15%", Nov 24 2026, on the first of these sites).
 *
 * Paying the operator is taken as free, so a tour carries no payout allowance.
 * How this partner is paid is not settled (GO-LIVE.md, "Paying the partner"):
 * if it is by a route that costs money, the price has to carry that cost.
 * A per-person price still multiplies out: n guests never pay more than n
 * times the price for one, because the card's fixed fee is charged once.
 * tests/unit/tour-price-rule.spec.ts holds every tour, pickup area and party
 * size of 1 to 12 to that.
 */
export const TOUR_MARGIN = 0.15
/**
 * Card processing on a US-dollar charge that Stripe settles in US dollars:
 * 2.9% + 0.8% for a foreign card (measured on the live charges, which showed
 * the 2% conversion as its own line), and a fixed fee taken as US$0.30 (it
 * was C$0.30, about US$0.22, while the account settled in Canadian dollars).
 */
const CARD_RATE = 0.037
const CARD_FIXED = 0.3

/**
 * What MAPL owes the operator for a party of this size. `zone` matters only
 * for a tour priced by area; without one (or from a zone it is not sold in)
 * the cheapest zone is used, which is the "from" price.
 */
export function tourOperatorCost(p: TourPricing, travelers: number, zone?: TourZone | null): number {
  const n = Math.max(1, Math.round(travelers))
  const addon = (p.perPersonAddon ?? 0) * n
  if (isZonePriced(p)) {
    // Per person by area: the zone's rate for every guest, at any party size.
    if (p.mode === 'per_person') return partyRate(p, zone) * n + addon
    return partyRate(p, zone) + p.extraPerPerson * Math.max(0, n - p.tierMax) + addon
  }
  if (n <= p.tierMax) {
    return (p.mode === 'group' ? p.baseRate : p.baseRate * n) + addon
  }
  return p.extraPerPerson * n + addon
}

/**
 * All-in price the customer pays for a party of this size: operator cost plus
 * MAPL's margin, grossed up so card processing does not eat it. Rounded UP so
 * a booking can never come in under cost. Paying the operator costs nothing
 * (see TOUR_MARGIN), so nothing else is in it.
 */
export function tourPrice(p: TourPricing, travelers: number, zone?: TourZone | null): number {
  const cost = tourOperatorCost(p, travelers, zone)
  return Math.ceil((cost * (1 + TOUR_MARGIN) + CARD_FIXED) / (1 - CARD_RATE))
}

/** The price for this party from every zone the tour is sold in, west to east. */
export function zonePrices(p: TourPricing, travelers: number): { zone: TourZone; price: number }[] {
  return zonesSold(p).map((zone) => ({ zone, price: tourPrice(p, travelers, zone) }))
}

/**
 * How to label a tour's headline price. A group tour covers the whole party
 * up to tierMax, so labelling it "/person" would overstate what a couple pays
 * and understate what a group of six pays.
 */
/**
 * Where a tour runs, as guests read it: "Nassau, New Providence", or just
 * "Nassau" when the place and the island field say the same, never
 * "Nassau, Nassau".
 */
export function placeLabel(p: { destination: string; parish?: string | null }): string {
  return p.parish && p.parish !== p.destination ? `${p.destination}, ${p.parish}` : p.destination
}

export function priceUnitLabel(p: TourPricing): string {
  if (p.mode !== 'group') return 'per person'
  // Every guest adds to a price with a per-person add-on, so its headline
  // (the price for one) is not a group price.
  return p.perPersonAddon ? 'for 1 person' : `up to ${p.tierMax} people`
}

/**
 * The caption under a line total, e.g. "3 × $85.00" or "Private tour, up to
 * 3 people". It must always reconcile with tourPrice(p, travelers): the
 * checkout previously printed `catalogPrice × travelers`, which for a group
 * tour claimed 5 × $351 next to a $478 total.
 *
 * Returns null when no per-head figure is meaningful (a flat group rate), so
 * the caller can render the tier language instead of fake arithmetic.
 */
export function perTravelerPrice(p: TourPricing, travelers: number, zone?: TourZone | null): number | null {
  const n = Math.max(1, Math.round(travelers))
  // A flat group rate covers the whole party: dividing it by heads would
  // invent a per-person price that is not what anyone is charged. A tour
  // priced by area is a flat rate plus extras, never a per-head price.
  if (p.mode === 'group' && (n <= p.tierMax || isZonePriced(p))) return null
  const total = tourPrice(p, n, zone)
  // Only claim "N x $X" when it multiplies back to the exact total. A party
  // of 5 on a $478 tour is $95.60 each, which displays as $96 and reads as
  // $480: the caption would contradict the total sitting beside it.
  return total % n === 0 ? total / n : null
}

export interface Experience {
  id: number
  destination: string
  parish: string
  title: string
  /**
   * The tour page's <title> before " | MAPL Tours Bahamas": the words people search for first, 60
   * characters at most (scripts/build-tour-catalogue.mts checks), true to the tour's own facts. The title is used
   * where there is none.
   */
  seoTitle?: string
  /** One short sentence that opens the tour page's meta description (lib/tour-facts tourMetaDescription). */
  seoLead?: string
  /** Operator rate card. Source of truth for every price shown or charged. */
  pricing: TourPricing
  /**
   * The smallest party the operator takes, when it is more than one. No tour
   * here has one: a group's price is the same for a guest travelling alone.
   * Read by the tour email so a party below it is never offered the tour.
   * Checkout, the cart and the agent tools do not enforce it: whether a solo
   * guest is refused or pays for two is the owner's decision.
   */
  minGuests?: number
  /**
   * All-in price for the SMALLEST party, i.e. what the cards advertise. For a
   * group tour this covers up to `pricing.tierMax` people; for a per-person
   * tour it is one traveler; for a tour priced by area it is the cheapest
   * zone's, shown as a "from". Derived from `pricing` when the catalog loads,
   * never set by hand.
   */
  price: number
  /**
   * The whole outing, hotel pickup to drop-off, as our tour partner states it
   * ("6 hrs", rounded up to the hour), or "Full day" for a day of more than
   * eight hours. parseDurationHours reads it for the 8-hour
   * daily cap in the cart and at checkout. scripts/build-tour-catalogue.mts
   * allows only "N hrs" or "Full day".
   */
  duration: string
  /** The tour's film on our tour partner's YouTube channel; the reel plays it (lib/reel-film). */
  youtubeId?: string
  /**
   * The second of the film the reel starts at, and goes back to at each loop:
   * the first footage of the stretch chosen for the reel, past the opening
   * title card (the partner's logo, title text), chosen by looking at its
   * frames. Set exactly when `youtubeId` is.
   */
  youtubeStart?: number
  /**
   * The second the chosen stretch ends, where the reel goes back to
   * `youtubeStart`: before a closing card, a posed group photo or a guide
   * talking to the camera (Dec 10 2026). Absent, the film plays to its end.
   * Only with `youtubeId`.
   */
  youtubeEnd?: number
  rating: number
  reviews: number
  category: ExperienceCategory
  creator: string
  followers: string
  gradient: string
  emoji: string
  /**
   * The tour's picture, one of its partner's photos chosen for it
   * (docs/partners/jermaine-catalogue-plan.json `photo`): the reel, the cards
   * and the page's social preview all show it.
   */
  image: string
  /**
   * The home page's "Watch the tours" circle: another of the tour's own photos, a moment from its short (the plan's
   * `storyPhoto`), so the circle and the card below it never show the same picture (owner, Dec 10 2026: "Try not to
   * use the same images twice for tours"). Falls back to `image`.
   */
  storyImage?: string
  storyImagePosition?: string
  /**
   * The point of `image` a cropping frame keeps in view (CSS object-position,
   * "x% y%"): a portrait reel keeps about a third of a landscape photo's width,
   * and the activity is not always in the middle of it. Absent means centred.
   */
  imagePosition?: string
  video: string
  /**
   * True when the clip is stock footage of the activity, not of this place:
   * the reel then paints `image` before the clip instead of the clip's first
   * frame, so the first thing seen keeps the card's promise even where the
   * moving picture cannot. Drop the flag when a clip of the place lands.
   */
  genericClip?: boolean
  description: string
  tags: string[]
  highlights?: string[]
  /**
   * 'package' = a ready-made combo day the operator sells as one product.
   * Packages are deliberately kept OUT of the reel feed and the build your
   * own itinerary surfaces: every one is a recombination of activities also
   * sold singly, so mixing them there produces duplicate reels and lets a
   * guest book the same attraction twice.
   */
  kind: 'single' | 'package'
  /** For packages: ids of the single experiences this bundles. */
  includes?: number[]

  // ── Detail-page content ────────────────────────────────────────────────
  // All optional. The detail page renders each block only when it is present,
  // so an experience with none of these still produces a complete page and
  // nothing has to be invented to fill a section. Populate per tour as the
  // real operator information comes in.

  /** Full activity write-up. Falls back to `description` when absent. */
  about?: string
  /** e.g. 'Suitable for ages 8 and up'. */
  ages?: string
  /** Fitness or mobility notes a guest needs BEFORE booking. */
  fitness?: string
  /** What the price covers. */
  included?: string[]
  /** What the price does NOT cover, so there are no surprises on the day. */
  notIncluded?: string[]
  /** What to bring. */
  bring?: string[]
  /** Anything else worth knowing: weather policy, timings, etiquette. */
  additionalInfo?: string[]
  /** Where the day starts, when it is not simply hotel pickup. */
  meetingPoint?: string
  /**
   * Where the tour picks up: the hotels, areas and terminals our tour partner
   * collects from ("Pickup at your hotel in Nassau or on Paradise Island, at
   * the airport or at the cruise port."). A sentence, not a time (the duration already runs
   * hotel to hotel). Shown in the details sheet ("Pickup"), llms.txt and the
   * agent tools' get_tour.
   */
  fromHotel?: string
  comments: Comment[]
}

export function slugify(title: string): string {
  return title
    .toLowerCase()
    // Accents off first ("Café" is cafe): otherwise the letter became a hyphen.
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['']/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '')
}

export function getExperienceBySlug(slug: string): Experience | undefined {
  return experiences.find((e) => slugify(e.title) === slug)
}

export function getSlug(exp: Experience): string {
  return slugify(exp.title)
}

// These double as TEXT colors for the category label on white cards/pills,
// so each clears AAA (7:1) on white, --bg-warm and --surface.
export const CATEGORY_COLORS: Record<ExperienceCategory, string> = {
  // The logo's deep aqua for culture, music, food and water (8.4:1 on white); adventure a poinciana red (7.8) and
  // nature its green (8.1), so a card's label still says which is which.
  Adventure: '#A50E1E',
  Nature:    '#0A5C30',
  Music:     '#005566',
  Food:      '#005566',
  Culture:   '#005566',
  Water:     '#005566',
}

export const HERO_IMAGE = HERO

/**
 * A tour's own clip plays from lib/catalogue: `video` names a clip in
 * public/media/partners/<source>/shorts (each file and where it came from in
 * lib/partner-media.json, held by the deploy guard until its licence is
 * recorded), whose files the helpers below derive. Each is one continuous take
 * of real footage, and no second of film is used twice (tests/unit/jermaine-sheet.spec.ts).
 */

/**
 * Phone versions of the clips above: 720x1280, 30 fps or the film's own rate,
 * about 2.5 Mbps, no audio, index at the front, so a clip starts at once on a
 * phone's connection. The recipe each was cut with is in its record
 * (lib/partner-media.json `edit`).
 */
/**
 * Where a clip's files live: a source's shorts folder, public/media/partners/<source>/shorts (listed in
 * lib/partner-media.json, so the deploy guard holds them until they are licensed). Each folder
 * keeps the phone files and still under m/ and the card's crop under c/.
 */
const CLIP_PATH = /^(\/media\/(?:video|partners\/[a-z0-9-]+\/shorts))\/([^/]+)\.mp4$/
export function mobileVideo(video: string): string {
  return video.replace(CLIP_PATH, '$1/m/$2.mp4')
}
/**
 * The same phone clip in HEVC (hvc1), about half the bytes of the H.264 file
 * at the same look: every iPhone and most Android phones play it, and a
 * browser that cannot skips to the H.264 <source> after it. On a weak hotel or
 * roaming connection the H.264 clip (~2.5 Mbps) stalled; this one (~1.3 Mbps)
 * keeps up. Built by scripts/encode-reel-hevc.mjs for every catalogue video.
 */
export function mobileHevcVideo(video: string): string {
  return video.replace(CLIP_PATH, '$1/m/$2.hevc.mp4')
}
/**
 * The exact type of those twins: HEVC Main, level 3.1, the hvc1 tag (what
 * scripts/encode-reel-hevc.mjs writes for a 720x1280 30 fps clip). Chrome
 * refuses the bare 'codecs="hvc1"' and so never chose the smaller file even
 * where it can decode HEVC; it answers "probably" to the full string, as
 * Safari does.
 */
export const HEVC_SOURCE_TYPE = 'video/mp4; codecs="hvc1.1.6.L93.B0"'
/**
 * Desktop card version of the clips above: the 4:3 centre crop the tour card
 * shows, at most 960x720, 30 fps, about 2.5 Mbps, 10 seconds (or the window
 * the script's CUT gives a clip), about 3 MB.
 * The card played the original before (up to 57 MB, 18.5 Mbps, 120 fps),
 * which stalled on home broadband and was never cached at Netlify's edge.
 * Built by scripts/encode-card-clips.mjs for every catalogue video.
 */
export function cardVideo(video: string): string {
  return video.replace(CLIP_PATH, '$1/c/$2.mp4')
}
/**
 * The first frame of the phone clip, so the still and the video are one shot:
 *   ffmpeg -i m/<id>.mp4 -frames:v 1 -vf "scale=in_color_matrix=bt709:
 *     in_range=tv:out_range=pc,format=bgra" -c:v libwebp -quality 80
 *     -compression_level 6 m/<id>.webp
 * Without the BT.709 matrix, libwebp reads the clip's colours as BT.601 and
 * the still's water is visibly a different colour from the clip it gives way to.
 */
export function videoPoster(video: string): string {
  return video.replace(CLIP_PATH, '$1/m/$2.webp')
}
/**
 * The tour's photo as a reel shows it: through the image optimiser at the
 * file's own size. The reel covers a portrait screen, so it is the photo's
 * HEIGHT that has to fill it: asked for at w=750, a 1400px-wide picture came
 * back 287px tall and was stretched to fill a phone (Dec 5 2026). 2560 is as
 * wide as any photo here and the optimiser never enlarges, so this is every
 * pixel the file has, re-encoded for the browser.
 */
export function reelPhoto(exp: Pick<Experience, 'image'>): string {
  return `/_next/image?url=${encodeURIComponent(exp.image)}&w=2560&q=70`
}
/**
 * The still a reel shows before its clip plays: the clip's own first frame,
 * or the tour's photo (reelPhoto) when the clip is stock footage of the
 * activity rather than this place (see Experience.genericClip) or when there
 * is no clip at all. One rule for the reel and for the tour page's preload,
 * so the two URLs are always the same request.
 */
export function reelPoster(exp: Pick<Experience, 'video' | 'genericClip' | 'image'>): string {
  return exp.video && !exp.genericClip ? videoPoster(exp.video) : reelPhoto(exp)
}
/**
 * What a tour's reel shows:
 * - its film from the partner's YouTube channel (`youtubeId`), looping from
 *   `youtubeStart` (past the title card) to `youtubeEnd` when it has one,
 *   under a cover until the player reports the film playing clear of
 *   YouTube's own buttons (lib/reel-film). The cover is the tour's own clip
 *   when it has one (`cover`, playing at once, Dec 10 2026), else its photo;
 * - else its own clip (`video`), on its poster;
 * - else its photo, held at `imagePosition`, with nothing that plays.
 * The still is the same request in every case (reelPoster, the page's preload).
 */
export type ReelMedia =
  | { kind: 'clip'; poster: string }
  | { kind: 'film'; youtubeId: string; start: number; end?: number; photo: string; position: string; cover?: string }
  | { kind: 'photo'; src: string; position: string }
export function reelMedia(exp: Pick<Experience, 'video' | 'genericClip' | 'image' | 'imagePosition' | 'youtubeId' | 'youtubeStart' | 'youtubeEnd'>): ReelMedia {
  const position = exp.imagePosition ?? '50% 50%'
  if (exp.youtubeId) {
    // A tour with a clip AND a film (Dec 10 2026): the clip plays at once as the film's cover, and the film, the
    // partner's real footage, takes over when it plays clear of YouTube's buttons. The still is the clip's.
    return {
      kind: 'film',
      youtubeId: exp.youtubeId,
      start: exp.youtubeStart ?? 0,
      ...(exp.youtubeEnd !== undefined ? { end: exp.youtubeEnd } : {}),
      photo: exp.video ? reelPoster(exp) : reelPhoto(exp),
      position,
      ...(exp.video ? { cover: exp.video } : {}),
    }
  }
  if (exp.video) return { kind: 'clip', poster: reelPoster(exp) }
  return { kind: 'photo', src: reelPhoto(exp), position }
}

/** A catalog entry as written in lib/catalogue.ts: its headline `price` is derived, never typed. */
export type CatalogEntry = Omit<Experience, 'price'>

/**
 * The live catalog: the entries above with the rate cards published from
 * /admin/tour-rates applied (lib/tour-rates.snapshot.json, written by
 * scripts/snapshot-tour-rates.mjs at the start of each deploy), and every
 * headline price worked out from the result. A card that does not validate
 * throws here, so a bad card fails the deploy instead of selling at a wrong
 * price; the deploy already live keeps serving.
 */
export const experiences: Experience[] = CATALOG.map((e) => ({ ...e, price: 0 }))
applyRateCards(experiences, rateSnapshot.cards)
for (const e of experiences) e.price = tourPrice(e.pricing, 1)

/** The catalog's own card for a tour, before any published change: what "back to the default" restores. */
export function defaultRateCard(id: number): RateCard | null {
  const e = CATALOG.find((x) => x.id === id)
  return e ? { pricing: e.pricing, minGuests: e.minGuests ?? 1 } : null
}

/**
 * When this deploy published its rate cards and the newest change among them;
 * both null for a build that published none (a local build, the catalog's
 * defaults). /admin/tour-rates compares them with what is saved to say
 * whether a change is live yet.
 */
export const RATES_PUBLISHED: { snapshotAt: string | null; latestChange: string | null } = {
  snapshotAt: rateSnapshot.snapshotAt,
  latestChange: rateSnapshot.latestChange,
}

/**
 * Places our tours go, derived from the catalog so the "Popular destinations"
 * surfaces can never drift from what is bookable. One per place and province.
 * Ordered by how many tours each has.
 */
export const TOUR_DESTINATIONS: { name: string; parish: string; count: number }[] = (() => {
  const seen = new Map<string, { name: string; parish: string; count: number }>()
  for (const e of experiences) {
    if (isTourPaused(e.id)) continue
    const key = `${e.destination}|${e.parish}`
    const cur = seen.get(key)
    if (cur) cur.count += 1
    else seen.set(key, { name: e.destination, parish: e.parish, count: 1 })
  }
  return Array.from(seen.values()).sort((a, b) => b.count - a.count)
})()

/**
 * Everything a guest can assemble themselves: reels, explore, day builder.
 * A paused tour (lib/tour-pause) is not among them: it keeps its page, but
 * no list a guest browses offers it.
 */
export const singleExperiences = experiences.filter((e) => e.kind === 'single' && !isTourPaused(e.id))

/** Ready-made combo days, sold whole from their own home-page section. Paused ones left out, as above. */
export const packageExperiences = experiences.filter((e) => e.kind === 'package' && !isTourPaused(e.id))

/**
 * Ids that would double-book if these two products shared a cart: a package
 * against its own components, or a component against a package containing it.
 */
/**
 * Largest party the rate card is written for.
 *
 * Derived from pricing rather than stored, so it can never drift from what a
 * booking actually costs. A group tour is capped at `tierMax`; a per-person
 * tour has no inherent ceiling in the rate card, so it returns null and the
 * detail page simply omits the line instead of asserting a limit we do not have.
 */
export function maxGroupSize(exp: Experience): number | null {
  return exp.pricing.mode === 'group' ? exp.pricing.tierMax : null
}

export function conflictingIds(exp: Experience): number[] {
  if (exp.kind === 'package') return exp.includes ?? []
  return packageExperiences
    .filter((p) => (p.includes ?? []).includes(exp.id))
    .map((p) => p.id)
}
