/**
 * The share cards (Open Graph and X, 1200x630): what each page's card says, worked out from the catalogue, the fare
 * card and the journal, never typed. app/og draws them (lib/og/render); each page names its own card in its metadata
 * (lib/page-metadata pageMetadata's `image`).
 *
 * No prices (owner, Dec 13 2026, of the sister site: "do not add prices to our social share card"). A card says what is
 * sold, where and how long it takes, never what it costs, and its alt text the same; the price is on the page the card
 * opens. tests/unit/og-cards.spec.tsx refuses a "$" on any card.
 *
 * One card per kind of page:
 *   - a tour on sale (never a paused one: lib/tour-pause): its title, private, its hours and pickup, "For two or more
 *     guests" where the tour says so, its own card photo;
 *   - an area page and /transfers: the route, the private vehicle, and a map of the island with the drive from the
 *     airport (no photo of a vehicle: owner, Dec 5 2026, "No images for transfers");
 *   - the hotel pages in search results (lib/ride-pages isIndexedRidePage): the area card with the hotel as its title;
 *   - a journal post: its photo and its search title;
 *   - /explore, /gifts and the home page: what they sell.
 *
 * A card's address carries a version token, a hash of everything the card shows and of DESIGN_VERSION: the cards are
 * static and served for a year, and a chat app or a social network keeps a card by its address, so new words or a new
 * photo have to arrive under a new address. Bump DESIGN_VERSION when the drawing changes (lib/og/render).
 *
 * The words follow the site's rules: no em or en dashes (a range is "10 to 20 min"), the brand in full, every count and
 * drive from the helpers, and the tour partner never named. tests/unit/og-cards.spec.tsx holds them.
 */
import { BRAND, COUNTRY, SITE_HOST, SITE_ORIGIN } from '../region'
import { experiences, placeLabel, singleExperiences, slugify, type Experience } from '../experiences'
import { isTourPaused } from '../tour-pause'
import { hoursWords, listAnd, minGuestsLine, pickupPhrase, picksUpAtPort } from '../tour-facts'
import { AIRPORTS } from '../airports'
import { DESTINATIONS, MAX_TRANSFER_PASSENGERS, ZONES, getTransferPrice, type TransferDestination, type ZoneInfo } from '../airport-transfers'
import { HOME_AIRPORT, TRANSFER_AREAS, areaOf, areaZone, driveShort, isOtherRow, type TransferArea } from '../transfer-areas'
import { areaInDescription, isIndexedRidePage, titleName } from '../ride-pages'
import { BLOG_POSTS, formatPostDate, type BlogPost } from '../blog'
import { GIFT_VALID_MONTHS } from '../gift-cards'
import { CULTURE_IMAGE, HERO, SITE_IMAGES } from '../images'
import { placesServed, tourKinds } from '../seo-copy'
import { TOUR_ZONES, TOUR_ZONE_LABEL } from '../tour-zones'

/** The size every platform's large card wants (Facebook, LinkedIn, WhatsApp, iMessage, X's summary_large_image). */
export const OG_WIDTH = 1200
export const OG_HEIGHT = 630

/** Part of every card's version token: bump it when the drawing (lib/og/render) changes, so cached cards refresh. */
// c: photo cards sent as full-colour JPEGs, not a 256-colour PNG (lib/og/render cardFormat), Dec 20 2026.
export const DESIGN_VERSION = '2026-12-20c'

/** Where a photo's square crop is held when the page's own crop point would cut its subject in a square. */
export const SQUARE_POSITION: Readonly<Record<string, string>> = {}

export interface Photo {
  /** A site path under public/ ("/media/..."): the renderer reads the file and crops it to the card's box. */
  src: string
  /** CSS object-position of the crop ("40% 50%"). */
  position: string
}

/** A line under the map: a place, and how long the drive is. */
export interface DriveRow {
  place: string
  /** "25 to 45 min". */
  drive: string
}

interface Base {
  /** The card's path under /og ("tour", "nassau-sightseeing-tour"). */
  segments: string[]
  /** The image's alt text: what the card says and the brand. */
  alt: string
}

export interface HomeCard extends Base {
  kind: 'home'
  /** The home page's own headline, the country set apart (in the flag's colours, as on the page). */
  headline: { before: string; flag: string; after: string }
  lede: string
  photo: Photo
}
export interface ExploreCard extends Base { kind: 'explore'; kicker: string; title: string; facts: string; second: string; photo: Photo }
export interface GiftsCard extends Base {
  kind: 'gifts'
  kicker: string
  title: string
  facts: string
  photo: Photo
  art: Photo
  /** The words on the gift card's face, where a card shows its value: what it buys. */
  face: string
}
export interface TourCard extends Base { kind: 'tour'; kicker: string; title: string; facts: string; note: string | null; photo: Photo }
export interface TransfersCard extends Base { kind: 'transfers'; kicker: string; title: string; facts: string; drives: DriveRow[] }
export interface RideCard extends Base {
  kind: 'area' | 'hotel'
  kicker: string
  title: string
  /** A hotel's area and drive ("Cable Beach · 10 to 20 min"); none for an area, whose title names it. */
  sub: string | null
  facts: string
  /** The ride area pinned on the map, and its name there. */
  map: { area: string; label: string }
  /** The drive from the airport. */
  drives: DriveRow[]
}
export interface BlogCard extends Base { kind: 'blog'; kicker: string; title: string; readTime: string; photo: Photo }

export type OgCard = HomeCard | ExploreCard | GiftsCard | TourCard | TransfersCard | RideCard | BlogCard

/** "Nassau", "Paradise Island": the places every tour picks up in, in the regions' order (as the layout names them). */
const PLACES = TOUR_ZONES.flatMap((z) => TOUR_ZONE_LABEL[z].split(/, | & /))

/** Every card's last line: the site's address and the places it serves. */
export const FOOTER_PARTS = [SITE_HOST, ...PLACES]

/** A range as a card writes it: "to", never a dash ("10–15 min" is "10 to 15 min"). */
const rangeWords = (text: string) => text.replace(/\s*[–-]\s*/g, ' to ')

/** The drive as a card writes it: the card's own "10–15 min" with "to" for the range ("10 to 15 min", "about 25 min"). */
const driveText = (zone: ZoneInfo) => rangeWords(driveShort(zone))

/** A 53-bit string hash (cyrb53), short in base 36: the card's version token. */
function hash(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

/** The card's version: a hash of everything it shows and of the drawing's version. */
export function cardVersion(card: OgCard): string {
  return hash(`${DESIGN_VERSION}|${JSON.stringify(card)}`)
}

/** The card's address on this site, with its version token. */
export function cardPath(card: OgCard): string {
  return `/og/${card.segments.join('/')}?v=${cardVersion(card)}`
}

/** The card as a page's metadata names it: its absolute address on this site (a crawler has no page to resolve a path against), its size and its words. */
export function shareImage(card: OgCard): { url: string; width: number; height: number; alt: string } {
  return { url: `${SITE_ORIGIN}${cardPath(card)}`, width: OG_WIDTH, height: OG_HEIGHT, alt: card.alt }
}

/* ── Tours ─────────────────────────────────────────────────────────────── */

/** "about 4 hrs", "a full day": the outing, hotel to hotel (Experience.duration), short enough for a card. */
function hoursShort(exp: Pick<Experience, 'duration'>): string {
  if (exp.duration === 'Full day') return 'a full day'
  return /^\d+ hrs?$/.test(exp.duration) ? `about ${exp.duration}` : exp.duration
}

/** A tour on sale's card, or null for a paused tour or a package (neither has one). */
export function tourCard(exp: Experience): TourCard | null {
  if (exp.kind !== 'single' || isTourPaused(exp.id)) return null
  const pickup = pickupPhrase(exp)
  const note = minGuestsLine(exp)?.replace(/\.$/, '') ?? null
  const slug = slugify(exp.title)
  return {
    kind: 'tour',
    segments: ['tour', slug],
    kicker: placeLabel(exp),
    title: exp.title,
    facts: `Private tour · ${hoursShort(exp)} · ${pickup}`,
    note,
    photo: { src: exp.image, position: SQUARE_POSITION[`tour:${exp.id}`] ?? exp.imagePosition ?? '50% 50%' },
    alt: `${exp.title}: a private tour of ${hoursWords(exp)} with ${pickup}${note ? `. ${note}` : ''}. ${BRAND}.`,
  }
}

/* ── Rides ─────────────────────────────────────────────────────────────── */

/** Who one vehicle takes, and how the ride starts: the facts every ride card gives. */
const VEHICLE = `Private vehicle, up to ${MAX_TRANSFER_PASSENGERS} guests`
const MEET = 'your driver meets you at arrivals'
const FROM_AIRPORT = `From ${AIRPORTS[HOME_AIRPORT].short}`

export function areaCard(area: TransferArea): RideCard {
  const zone = areaZone(area, HOME_AIRPORT)
  if (!zone) throw new Error(`The fare card sells no ride from ${HOME_AIRPORT} to ${area.slug}`)
  const title = `Nassau Airport to ${area.linkName ?? area.mapName}`
  return {
    kind: 'area',
    segments: ['area', area.slug],
    kicker: 'Private airport transfer',
    title,
    sub: null,
    facts: `${VEHICLE} · ${MEET}`,
    map: { area: area.slug, label: area.mapName },
    drives: [{ place: FROM_AIRPORT, drive: driveText(zone) }],
    alt: `${title}: a private transfer for up to ${MAX_TRANSFER_PASSENGERS} guests, ${driveText(zone)} from the airport, with a map of the island. ${BRAND}.`,
  }
}

/** The hotel ride pages that have a card: those in search results (lib/ride-pages). */
export function hotelPagesWithCards(): TransferDestination[] {
  return DESTINATIONS.filter(isIndexedRidePage)
}

/** A hotel page's card, or null for a page out of search results (it shares its area's card or the rides card). */
export function hotelCard(d: TransferDestination): RideCard | null {
  if (!isIndexedRidePage(d)) return null
  const area = areaOf(d)
  const zone = ZONES[d.zone]
  // A hotel the rate card does not sell has no page to share, so no card.
  if (!area || !zone || getTransferPrice(d.id, 'one_way') == null) return null
  // Where it is: the area, the island's west end in full (lib/ride-pages). The port's own area is itself, so its wharf.
  const place = area.slug === 'cruise-port' ? 'Prince George Wharf' : areaInDescription(area)
  return {
    kind: 'hotel',
    segments: ['hotel', d.id],
    kicker: `Private transfer from ${d.airport}`,
    // A bracketed note, or a second place after a slash, is left for the page.
    title: titleName(d.name),
    sub: `${place} · ${driveText(zone)}`,
    facts: `${VEHICLE} · ${MEET}`,
    map: { area: area.slug, label: areaInDescription(area) },
    drives: [{ place: FROM_AIRPORT, drive: driveText(zone) }],
    alt: `${titleName(d.name)}, ${place}: a private transfer from ${AIRPORTS[d.airport].short} (${d.airport}) for up to ${MAX_TRANSFER_PASSENGERS} guests, ${driveText(zone)} from the airport. ${BRAND}.`,
  }
}

/**
 * The card a hotel page shares: its own when it is in search results; else its area's (an "Other hotel or villa" row is
 * the area's own catch-all); else the rides card.
 */
export function hotelPageCard(d: TransferDestination): RideCard | TransfersCard {
  const own = hotelCard(d)
  if (own) return own
  const area = areaOf(d)
  return d.airport === HOME_AIRPORT && area && isOtherRow(d) ? areaCard(area) : transfersCard()
}

/** The areas asked for first, with the drive to each: what the rides card lists under its map. */
const LISTED_AREAS = 4

export function transfersCard(): TransfersCard {
  const drives = TRANSFER_AREAS.slice(0, LISTED_AREAS).map((a) => ({ place: a.linkName ?? a.mapName, drive: driveText(areaZone(a, HOME_AIRPORT)!) }))
  return {
    kind: 'transfers',
    segments: ['transfers'],
    kicker: 'Private airport transfers',
    title: 'Airport to your hotel. Avoid the hassle.',
    facts: `${VEHICLE} · ${MEET}`,
    drives,
    alt: `Private transfers from ${AIRPORTS[HOME_AIRPORT].short} (${HOME_AIRPORT}) to ${listAnd(TRANSFER_AREAS.map((a) => a.linkName ?? a.mapName))}, for up to ${MAX_TRANSFER_PASSENGERS} guests, with a map of the island. ${BRAND}.`,
  }
}

/* ── The journal ───────────────────────────────────────────────────────── */

/** "Guide · updated December 20, 2026". */
function guideKicker(post: BlogPost): string {
  return `Guide · updated ${formatPostDate(post.updatedAt ?? post.publishedAt)}`
}

/** A guide's card: its photo and its search title, the fares guide's too (never a fare). */
export function blogCard(post: BlogPost): BlogCard {
  const title = post.seoTitle ?? post.title
  const date = formatPostDate(post.updatedAt ?? post.publishedAt)
  return {
    kind: 'blog',
    segments: ['blog', post.slug],
    kicker: guideKicker(post),
    title,
    readTime: `${post.readTime} min read`,
    photo: { src: post.image, position: SQUARE_POSITION[`blog:${post.slug}`] ?? post.imagePosition ?? '50% 50%' },
    alt: `${title}: a guide from ${BRAND}, updated ${date}.`,
  }
}

/* ── The main pages ────────────────────────────────────────────────────── */

const NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve']
const word = (n: number) => NUMBER_WORDS[n] ?? String(n)

export function exploreCard(): ExploreCard {
  const n = singleExperiences.length
  const kinds = tourKinds()
  const title = `${n === 1 ? 'A private tour' : `${word(n)} private tours`} of Nassau`
  // The cruise port only while every tour on sale starts there: the ride to the dolphins starts at a hotel or villa.
  const allPort = singleExperiences.every(picksUpAtPort)
  return {
    kind: 'explore',
    segments: ['explore'],
    kicker: 'Private tours',
    title,
    // The kinds as a list, without their articles: "Queen's Staircase · marching flamingos · Fish Fry · ...".
    facts: kinds.map((k) => k.replace(/^(?:the|a|an) /, '')).join(' · '),
    second: allPort ? 'Hotel or cruise port pickup' : 'Pickup at your hotel or villa',
    photo: { src: CULTURE_IMAGE, position: SQUARE_POSITION['explore'] ?? '50% 50%' },
    alt: `${title}: ${listAnd(kinds)}, with ${allPort ? 'hotel or cruise port pickup' : 'pickup at your hotel or villa'}. ${BRAND}.`,
  }
}

export function giftsCard(): GiftsCard {
  return {
    kind: 'gifts',
    segments: ['gifts'],
    kicker: 'Gift cards',
    title: 'Give a private tour or ride',
    // The gift card page's own terms (components/GiftCardsView): spent across bookings, valid for GIFT_VALID_MONTHS.
    facts: `Spend it across bookings · Valid for ${GIFT_VALID_MONTHS} months`,
    photo: { src: SITE_IMAGES.gifts, position: SQUARE_POSITION['gifts'] ?? '50% 50%' },
    art: { src: SITE_IMAGES.giftCard, position: '50% 50%' },
    face: 'Any tour or ride',
    alt: `Gift cards for any private tour or airport ride in ${placesServed()}, valid for ${GIFT_VALID_MONTHS} months. ${BRAND}.`,
  }
}

export function homeCard(): HomeCard {
  return {
    kind: 'home',
    segments: ['home'],
    headline: { before: 'Discover', flag: COUNTRY, after: 'beyond the resort.' },
    lede: 'Private airport rides and private tours in Nassau, with a local driver.',
    photo: { src: HERO, position: SQUARE_POSITION['home'] ?? '50% 50%' },
    alt: `Discover ${COUNTRY} beyond the resort: private airport rides and private tours in ${placesServed()}. ${BRAND}.`,
  }
}

/* ── Every card ────────────────────────────────────────────────────────── */

/** Every card the site serves, each once: the build renders these (app/og generateStaticParams). */
export function allCards(): OgCard[] {
  return [
    homeCard(),
    exploreCard(),
    giftsCard(),
    transfersCard(),
    ...experiences.map(tourCard).filter((c): c is TourCard => c !== null),
    ...TRANSFER_AREAS.map(areaCard),
    ...hotelPagesWithCards().map(hotelCard).filter((c): c is RideCard => c !== null),
    ...BLOG_POSTS.map(blogCard),
  ]
}

/** The card at a path under /og, or null (an unknown, paused or out-of-search page has none). */
export function cardAt(segments: string[]): OgCard | null {
  const [kind, id, ...rest] = segments
  if (rest.length) return null
  switch (kind) {
    case 'home': return id ? null : homeCard()
    case 'explore': return id ? null : exploreCard()
    case 'gifts': return id ? null : giftsCard()
    case 'transfers': return id ? null : transfersCard()
    case 'tour': {
      const exp = experiences.find((e) => slugify(e.title) === id)
      return exp ? tourCard(exp) : null
    }
    case 'area': {
      const area = TRANSFER_AREAS.find((a) => a.slug === id)
      return area ? areaCard(area) : null
    }
    case 'hotel': {
      const d = DESTINATIONS.find((x) => x.id === id)
      return d ? hotelCard(d) : null
    }
    case 'blog': {
      const post = BLOG_POSTS.find((p) => p.slug === id)
      return post ? blogCard(post) : null
    }
    default: return null
  }
}

/** The share image a page without a card of its own names: the home page's card, the site's own. */
export function siteCardImage() {
  return shareImage(homeCard())
}
