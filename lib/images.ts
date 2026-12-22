/**
 * The site's photographs and the home page's film. Every one shows Nassau, New Providence or Paradise Island, is listed
 * with its source, its licence and what was done to it in lib/partner-media.json, and is refused by the deploy guard
 * (scripts/check-partner-media.mjs) while its permission is pending. A changed picture takes a new name, never an old
 * one's: /media is kept by browsers for a year.
 *
 * A tour's own picture is its catalogue `image` (lib/catalogue, built from docs/partners/jermaine-catalogue-plan.json).
 */

/** The site's first picture, and the share image of a page without a card of its own. */
export const HERO = '/media/partners/commons/nassau-lighthouse-atlantis-low-sun.webp'
/** HERO's size, for the share image's width and height (Open Graph). */
export const HERO_SIZE = { width: 2400, height: 1256 } as const
/** What HERO shows, for the share image's alt text. */
export const HERO_ALT = 'Nassau Harbour Lighthouse on Paradise Island in low sun, the towers of Atlantis glowing behind.'

/**
 * The home hero's film: five shots of Nassau, calm and movement in turn, 0.5 s crossfades, no sound. Pixabay films only,
 * free to use, so nothing in it waits for a permission; each shot's source and seconds are in lib/partner-media.json
 * (`hero`). On a desktop the interest is kept centre and right, clear of the headline. One file per screen size, H.264
 * with the index first so iOS starts it inline (FeedView.HeroVideo picks by width); phones get an upright 2:3 cut, the
 * shape of their hero box, and its HEVC twin where the browser plays HEVC.
 */
export const HERO_VIDEO_540: string | null = '/media/partners/hero/nassau-540.mp4'
export const HERO_VIDEO_720: string | null = '/media/partners/hero/nassau-720.mp4'
export const HERO_VIDEO_1080: string | null = '/media/partners/hero/nassau-1080.mp4'
export const HERO_VIDEO_PHONE: string | null = '/media/partners/hero/nassau-phone.mp4'
/** The phone loop in HEVC (hvc1, level 3.1): fewer bytes at the same look. */
export const HERO_VIDEO_PHONE_HEVC: string | null = '/media/partners/hero/nassau-phone.hevc.mp4'
/** The hero's still on a phone: the phone loop's first frame, so nothing swaps scene when the loop starts. */
export const HERO_POSTER_PHONE: string | null = '/media/partners/hero/nassau-phone.webp'
/** The desktop still: the film's first frame. */
export const HERO_POSTER = '/media/partners/hero/nassau.webp'
/** The point the hero keeps when its box crops it, the still and the film alike, so they line up as one fades into the other. */
export const HERO_POSITION = '50% 45%'

/**
 * The culture section ("The authenticity of local culture."): Junkanoo Beach and downtown Nassau from the air, the
 * beach and its umbrellas, the hotels along the shore, the cruise port and Paradise Island's resorts across the harbour
 * (owner, Dec 20 2026, after a yellow door, the Straw Market, a Junkanoo costume, a wave from straight above and a
 * Paradise Island resort: "It needs to be a picture of shoreline with resorts", then "Use a more local image"). The
 * people on the beach are too small to know; no face in it.
 */
export const CULTURE_IMAGE = '/media/partners/pixabay/junkanoo-beach-downtown-nassau-from-the-air.webp'
export const CULTURE_IMAGE_ALT = "Junkanoo Beach and downtown Nassau from the air, the hotels along the shore and Paradise Island's resorts across the harbor"
/** The point the section's crop keeps: tall and narrow on a desktop, 4:3 on a phone (the beach, the hotels behind it). */
export const CULTURE_IMAGE_POSITION = '58% 50%'

/** The rides page's tall picture, from 901px. */
export const RIDES_HERO_IMAGE = {
  src: '/media/partners/commons/nassau-harbour-lighthouse-point.webp',
  position: '50% 50%',
  alt: 'Nassau Harbour Lighthouse on the rocky tip of Paradise Island from the air, with Atlantis in the distance',
} as const

/**
 * One photo of each ride area, taken there (lib/transfer-area-list's slugs): the cards on /transfers and the hotel pages,
 * and the home page's destinations. tests/unit/area-photos.spec.ts holds one to every area.
 */
export const AREA_PHOTOS: Record<string, { src: string; position: string; shows: string }> = {
  'paradise-island': { src: '/media/partners/commons/atlantis-paradise-island-shore.webp', position: '26% 50%', shows: 'The pink towers of Atlantis above the palms and jetties of Paradise Island' },
  'cable-beach': { src: '/media/partners/tampa-aerial-media/goodmans-bay-beach-baha-mar.webp', position: '72% 50%', shows: 'White sand, small boats and turquoise water at Goodman\'s Bay on Cable Beach, the resort hotels behind' },
  'downtown': { src: '/media/partners/commons/house-of-assembly-queen-victoria.webp', position: '20% 40%', shows: 'The pink House of Assembly and Queen Victoria\'s statue in Parliament Square, downtown Nassau' },
  'cruise-port': { src: '/media/partners/commons/nassau-cruise-port-aerial.webp', position: '80% 50%', shows: 'Cruise ships at the Nassau Cruise Port from the air, Paradise Island behind' },
  'lyford-cay': { src: '/media/partners/commons/lyford-cay-west-end-aerial.webp', position: '22% 50%', shows: 'The turquoise bay and wooded shore at the west end of New Providence, Lyford Cay across the water' },
  'south-ocean': { src: '/media/partners/commons/clifton-beach-aerial.webp', position: '55% 50%', shows: 'The beach and reef at Clifton, on New Providence\'s south-west coast, from the air' },
  'montagu': { src: '/media/partners/pixabay/fort-montagu-palm-sunrise.webp', position: '66% 50%', shows: 'Fort Montagu and a palm by the sea at sunrise, at the east end of Nassau Harbour' },
}

/**
 * Pages that set a scene with a photo, each with one of its own, chosen for the page rather than named after a place.
 * SITE_IMAGE_ALT says what each shows, for the pages that describe it; SITE_IMAGE_POSITION is the point each crop keeps,
 * from a phone's tall box to a desktop's wide strip.
 */
export const SITE_IMAGES = {
  login: '/media/partners/commons/downtown-nassau-harbour-aerial.webp',
  driverLogin: '/media/partners/commons/downtown-nassau-harbour-aerial.webp',
  legal: '/media/partners/commons/nassau-harbour-bridge-boats.webp',
  about: '/media/partners/commons/cabbage-beach-shoreline.webp',
  aboutStory: '/media/partners/commons/west-hill-street-painted-house.webp',
  contact: '/media/partners/commons/atlantis-lagoon-turquoise.webp',
  help: '/media/partners/commons/parliament-square-dusk.webp',
  careers: '/media/partners/pixabay/paradise-island-bridges-dusk.webp',
  partner: '/media/partners/pixabay/nassau-marina-sunset.webp',
  partnerStory: '/media/partners/commons/government-house-nassau-gates.webp',
  press: '/media/partners/pixabay/fort-montagu-cannon-sunrise.webp',
  blog: '/media/partners/pixabay/montagu-beach-from-above.webp',
  safety: '/media/partners/pixabay/nassau-lighthouse-open-sea.webp',
  accessibility: '/media/partners/pixabay/western-esplanade-pier.webp',
  gifts: '/media/partners/commons/atlantis-palms-blue-sky.webp',
  giftCard: '/media/partners/pixabay/junkanoo-beach-teal-water.webp',
} as const

/** What each of those photos shows, for the pages that give it alt text. */
export const SITE_IMAGE_ALT = {
  about: 'Waves coming in on the pale sand of Cabbage Beach, Paradise Island',
  aboutStory: 'A painted wooden house with shutters and a balcony on West Hill Street, Nassau',
  contact: 'A turquoise lagoon lined with palms on Paradise Island, Nassau',
  help: 'The pink buildings of Parliament Square in Nassau at dusk, Queen Victoria\'s statue in the middle',
  careers: 'The two Paradise Island bridges across Nassau Harbour at dusk',
  partner: 'Yachts in a Nassau marina at sunset',
  partnerStory: 'The gates and long steps of pink Government House in Nassau',
  press: 'Old cannons on the wall of Fort Montagu, Nassau, with the sunrise on the water',
  blog: 'Montagu Beach in Nassau from straight above, with palms, pale sand and turquoise water',
  safety: 'Nassau Harbour Lighthouse on its low green point, with open blue water all round',
  accessibility: 'A level pier running out over turquoise water at the Western Esplanade, Nassau',
  gifts: 'Palms against a clear blue sky beside a turquoise lagoon on Paradise Island',
  giftCard: 'Clear teal water off Junkanoo Beach, Nassau',
} as const

/** Where each photo is held when a page crops it (CSS object-position). */
export const SITE_IMAGE_POSITION: Partial<Record<keyof typeof SITE_IMAGES, string>> = {
  login: '40% 40%',
  legal: '50% 28%',
  about: '50% 80%',
  aboutStory: '15% 50%',
  contact: '50% 85%',
  help: '50% 30%',
  careers: '50% 70%',
  partner: '72% 50%',
  partnerStory: '50% 50%',
  press: '40% 62%',
  blog: '50% 60%',
  safety: '50% 44%',
  accessibility: '50% 69%',
  gifts: '60% 30%',
  giftCard: '50% 50%',
}

/** The journal's guides (lib/blog-posts-*), each with a photo of its own. */
export const GUIDE_PHOTOS = {
  fares: { src: '/media/partners/pixabay/paradise-island-bridge-atlantis.webp', position: '50% 50%', alt: 'The bridge to Paradise Island and the towers of Atlantis, seen across Nassau Harbour' },
  atlantis: { src: '/media/partners/commons/atlantis-royal-towers-pool.webp', position: '50% 30%', alt: 'The Royal Towers of Atlantis, Paradise Island, above palms and a pool' },
  bahaMar: { src: '/media/partners/tampa-aerial-media/baha-mar-beach-pier-aerial.webp', position: '50% 50%', alt: 'Baha Mar\'s beach and curved pier on Cable Beach, Nassau, from the air' },
  cruisePort: { src: '/media/partners/pixabay/gull-cruise-ships-nassau.webp', position: '50% 70%', alt: 'A gull on a post in Nassau Harbour, with cruise ships behind' },
  gettingAround: { src: '/media/partners/commons/prince-george-wharf-painted-kiosks.webp', position: '50% 20%', alt: 'Taxi vans and a row of painted kiosks at Prince George Wharf, Nassau' },
  whereToStay: { src: '/media/partners/commons/paradise-island-palms-speedboat.webp', position: '40% 75%', alt: 'A speedboat passing the palms and white sand of Paradise Island' },
  cruiseDay: { src: '/media/partners/pixabay/nassau-port-junkanoo-beach-aerial.webp', position: '70% 70%', alt: 'Cruise ships in port and Junkanoo Beach from the air, Nassau' },
  sights: { src: '/media/partners/ocean-shells/queens-staircase-waterfall-palms.webp', position: '30% 50%', alt: 'The waterfall beside the Queen\'s Staircase in Nassau, between limestone walls and palms' },
  fishFry: { src: '/media/partners/tampa-aerial-media/fish-fry-stalls-arawak-cay.webp', position: '100% 100%', alt: 'Stalls and a beach hut by the water at the Fish Fry, Arawak Cay, Nassau' },
  whenToGo: { src: '/media/partners/commons/bahamas-flag-over-nassau.webp', position: '50% 40%', alt: 'The flag of The Bahamas flying over Nassau Harbour' },
} as const

/**
 * The places our tours go, on the home page's Popular destinations (lib/popular-places), each a photo taken there that
 * the home page shows nowhere else, by the place's name as the tile says it (and /explore searches it). Nassau, Paradise
 * Island and Cable Beach use their ride areas' photos (AREA_PHOTOS).
 */
export const PLACE_PHOTOS: Record<string, { src: string; position: string }> = {
  // The red lories visitors feed by hand there (no flamingo photo of Ardastra may be used: every one is share-alike).
  'Ardastra Gardens': { src: '/media/partners/commons/ardastra-gardens-red-lory.webp', position: '36% 50%' },
  'Arawak Cay Fish Fry': { src: GUIDE_PHOTOS.fishFry.src, position: '62% 60%' },
  // Its sea lions: no dolphin photo taken on the island may be used (every one is share-alike).
  'Blue Lagoon Island': { src: '/media/partners/commons/blue-lagoon-island-sea-lions.webp', position: '40% 50%' },
}
