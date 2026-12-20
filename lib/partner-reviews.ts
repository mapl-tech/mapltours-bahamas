/**
 * What travellers say about the local team that drives our airport rides and runs our tours.
 *
 * EMPTY, and it stays empty until the owner supplies reviews we may quote. Jermaine's Taxi & Tours has hundreds on
 * Tripadvisor (docs/partners/jermaine-site.json `business.tripadvisor`), but Tripadvisor does not let other sites
 * copy its members' words, and nobody has given them to us. Invented or borrowed ones are never an option: the sister
 * site's are about another team in another country.
 *
 * To fill it: paste the reviews word for word into docs/partners/, quote each as a run of its own words (never
 * edited), show a reviewer as a first name and an initial, leave out any that name the operator (the site never
 * does), and say the rating as the team's ("of our local team"), never as the site's, with where and when it was read.
 * While the list is empty, ReviewCarousel, PickupQuote and the area pages' quote draw nothing.
 */

export interface PartnerReview {
  /** The reviewer as the listing names them: the key into the source. */
  reviewer: string
  /** As the site shows them: "Andrea C." */
  name: string
  /** The review's own words. */
  quote: string
  /** A translation the listing itself made, said under it. */
  translated?: string
  /** The phrase a skimmer should catch, set heavier on the card: a run of the quote's own words. */
  highlight?: string
}

/** One line of proof under a page's booking button, in a guest's own words, or null. */
export const PICKUP_QUOTE: { reviewer: string; name: string; quote: string; note: string } | null = null

/** The listing's score, its count and the day it was read, or null. */
export const PARTNER_RATING: { score: string; count: number; site: string; readOn: string } | null = null

export const PARTNER_REVIEWS: PartnerReview[] = []
