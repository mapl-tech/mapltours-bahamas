/**
 * Where to eat in Nassau and on Paradise Island: the home page's "A Taste of Nassau" (components/TasteOfNassau), as
 * the Jamaica site's "A Taste of Jamaica" (owner, Dec 20 2026: "Can we add a section like the jamaica site for
 * Resturants", then choosing recommendations).
 *
 * Recommendations, never stops: nothing here is sold or booked through MAPL Tours Bahamas, no price or rating is
 * shown, and no tour promises a stop at one. The day planner's free food stops are a different list (lib/eats) and
 * stay off: the owner chose recommendations over them. Meals are paid at the restaurant.
 *
 * Every entry is a real restaurant, open as its own page or listing said on the day it was read (`checked`, `source`),
 * with the dish it is known for. Its photo is of food, under a licence the media rules allow, recorded in
 * lib/partner-media.json with its credit (so /credits names its maker); a photo of a dish at another restaurant is
 * never captioned as this one's.
 */
export interface Restaurant {
  name: string
  /** Where it is, as a guest finds it: "Arawak Cay", "Paradise Island". */
  area: string
  /** The dish it is known for, in a few words. */
  knownFor: string
  /** One or two sentences, from what its own page and its listings say. */
  description: string
  image: string
  /** What the photo shows: a dish, never "at" this restaurant unless it was taken there. */
  imageAlt: string
  /** What Google Maps is asked for its directions link. */
  mapsQuery: string
  /** The page read to see it is open, for the next person who checks it. */
  source: string
  /** When that page was read (YYYY-MM-DD). */
  checked: string
}

/*
 * Read Dec 20 2026, each against two recent sources (its own page, the tourism board, The Tribune or The Infatuation,
 * and its live Google listing with dated reviews). Left out: Goldie's Conch House (burned in the Arawak Cay fire of
 * Nov 16 2025, not reopened), Oh Andros (listed as closed), Bahamian Cookin' and Lukka Kairi downtown (no second recent
 * source), and Bimini Road at Atlantis (open, but most of its 2026 reviews three stars out of five). In the order shown,
 * the dishes and the areas taking turns.
 */
export const RESTAURANTS: Restaurant[] = [
  {
    name: 'Twin Brothers',
    area: 'The Fish Fry, Arawak Cay',
    knownFor: 'Cracked conch, conch salad and daiquiris',
    description: 'Three generations of one family have cooked on the Fish Fry row, serving cracked conch, conch salad and whole snapper beside the daiquiris the house calls world famous.',
    image: '/media/partners/commons/fried-conch-with-fries.webp',
    imageAlt: 'Fried conch with fries and coleslaw',
    mapsQuery: 'Twin Brothers, Arawak Cay, Nassau, Bahamas',
    source: 'https://twinbrothersbahamas.com/',
    checked: '2026-12-20',
  },
  {
    name: "McKenzie's Fresh Fish & Conch",
    area: "Potter's Cay",
    knownFor: 'Conch salad, plain or tropical',
    description: 'Kenneth McKenzie, a conch fisherman turned cook, has run this stand under the Paradise Island bridge for decades, chopping conch salad plain or tropical.',
    image: '/media/partners/flickr/conch-salad-close-up-long-island.webp',
    imageAlt: 'Conch salad with tomato, sweet peppers and onion',
    mapsQuery: "Mckenzie's Fresh Fish & Conch, Potter's Cay, Nassau, Bahamas",
    source: 'https://www.tribune242.com/news/2026/aug/12/vendor-open-but-cautious-on-2m-potters-cay-marina-plan/',
    checked: '2026-12-20',
  },
  {
    name: 'The New Duff',
    area: 'West Bay Street, by the Fish Fry',
    knownFor: 'Guava duff, classic and as steamed buns',
    description: 'The kitchen serves guava duff, the pudding Bahamian grandmothers once boiled in a pillowcase, as it always was and steamed into soft buns, sweet or savory.',
    image: '/media/partners/commons/guava-duff-butter-sauce-nassau.webp',
    imageAlt: 'A slice of guava duff under butter sauce',
    mapsQuery: 'The New Duff, 139 West Bay Street, Nassau, Bahamas',
    source: 'https://www.nassauparadiseisland.com/blog/authentic-bahamian-food-must-try-dishes-in-nassau-paradise-island',
    checked: '2026-12-20',
  },
  {
    name: 'The Poop Deck',
    area: 'East Bay Street',
    knownFor: "The day's whole fish and cracked conch",
    description: "A marina restaurant at the Nassau Yacht Haven for decades: the day's whole fish comes grilled, fried, steamed or blackened, with peas and rice and plantain on the side.",
    image: '/media/partners/flickr/whole-fried-snapper-with-rice.webp',
    imageAlt: 'A whole fried snapper with rice, greens and lime',
    mapsQuery: 'The Poop Deck, East Bay Street, Nassau, Bahamas',
    source: 'https://thepoopdeck.com/',
    checked: '2026-12-20',
  },
  {
    name: 'The Pink Shack',
    area: 'Sandyport, West Bay Street',
    knownFor: 'Conch fritters, jerk chicken and burgers',
    description: 'An evening spot in Sandyport with the feel of a backyard cookout, known for its conch fritters, jerk chicken and thick burgers.',
    image: '/media/partners/wordpress/conch-fritters-in-a-basket.webp',
    imageAlt: 'Conch fritters in a paper-lined basket',
    mapsQuery: 'The Pink Shack, Sandyport, West Bay Street, Nassau, Bahamas',
    source: 'https://www.theinfatuation.com/nassau/reviews/the-pink-shack',
    checked: '2026-12-20',
  },
  {
    name: "Dino's Gourmet Conch Salad",
    area: 'Gambier Village, West Bay Street',
    knownFor: 'Tropical conch salad, with pineapple, mango and apple',
    description: 'A roadside stand that says it invented the tropical conch salad, tossed with pineapple, mango and apple. The line can be long.',
    image: '/media/partners/flickr/conch-salad-in-a-red-bowl.webp',
    imageAlt: 'Conch salad heaped in a red bowl',
    mapsQuery: "Dino's Gourmet Conch Salad, West Bay Street, Gambier, Nassau, Bahamas",
    source: 'https://www.theinfatuation.com/nassau/guides/best-restaurants-nassau-bahamas',
    checked: '2026-12-20',
  },
]

/** The Google Maps search a card's Directions link opens. */
export const directionsHref = (r: Pick<Restaurant, 'mapsQuery'>) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r.mapsQuery)}`

/**
 * The tours with time for a meal, by id, said under the cards: the flamingo tour stops for lunch at the Fish Fry on
 * Arawak Cay, and on the half day the guest chooses the stops, lunch among them (each tour's own copy says so,
 * tests/unit/restaurants.spec). Meals are never in a tour's price.
 */
export const LUNCH_TOUR_IDS = [202, 203]
