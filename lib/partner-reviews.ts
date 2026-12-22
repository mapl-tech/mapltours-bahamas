/**
 * What travellers say about the local team that drives our airport rides and runs our tours, from its Google listing
 * (owner, Dec 20 2026, pasting the reviews: "these are the reviews for the transfer page").
 *
 * The source is docs/partners/jermaine-google-reviews.md, the owner's paste word for word, and
 * tests/unit/partner-reviews.spec.ts finds every quote below in it. Each quote is a run of a review's own whole
 * sentences, never edited, under the reviewer's first name and initial. Left out, sentence by sentence:
 *   - every sentence that names the operator (the site never does): most of the reviews name him, and are quoted
 *     only where they do not;
 *   - every word on price ("better than just hailing a taxi", "the lowest out of all five companies"): those are his
 *     own fares, and the site's carry its booking service and the card's fee on top of them;
 *   - WhatsApp, and a driver called a tour guide: the site offers neither;
 *   - and past the last whole sentence of a review the listing cuts short ("… More").
 * Left out whole: the reviews with no words, and two whose reviewer cannot be shown as a first name and an initial
 * ("T", and "John Doe").
 *
 * The listing's score and count are the owner's word (Dec 20 2026: "it is 5 stars", "it has 20 reviews"), said as the
 * team's, never the site's: the twenty reviews in the paste. No quote carries stars of its own, and none is marked up
 * as structured data.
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

/** The listing the reviews were read from, and the day: named on every card and in the band. */
export const PARTNER_LISTING: { site: string; readOn: string } | null = { site: 'Google', readOn: '2026-12-20' }

/**
 * One line of proof under a page's booking button, where the guest decides: the time kept, both ways, in a guest's own
 * words (a run of Mark B.'s review below, word for word).
 */
export const PICKUP_QUOTE: { reviewer: string; name: string; quote: string; note: string } | null = {
  reviewer: 'Mark Batka',
  name: 'Mark B.',
  quote: 'On time and super friendly, to and from airport.',
  note: 'on Google',
}

/** The listing's score, its count of reviews (null where unknown: the band then says none) and the day, or null. */
export const PARTNER_RATING: { score: string; count: number | null; site: string; readOn: string } | null = { score: '5.0', count: 20, site: 'Google', readOn: '2026-12-20' }

/** The pickup, the time kept and the drivers first: the transfer pages lead with what a ride is judged on. */
export const PARTNER_REVIEWS: PartnerReview[] = [
  { reviewer: 'Lynette Judge', name: 'Lynette J.', quote: "Shavanda, was ABSOLUTELY FANTASTIC! From airport pickup to LATE night pickup, she was professional and on time. During our transports Shavanda was engaging and shared much of the island's history.", highlight: 'From airport pickup to LATE night pickup, she was professional and on time.' },
  { reviewer: 'Mark Batka', name: 'Mark B.', quote: 'Amazing car service. On time and super friendly, to and from airport.', highlight: 'On time and super friendly, to and from airport.' },
  { reviewer: 'Petra K', name: 'Petra K.', quote: 'On the way back from hotel to the airport the driver has been on time, was very friendly and helpful.', highlight: 'the driver has been on time' },
  { reviewer: 'Karla Moreira', name: 'Karla M.', quote: 'The driver was punctual, professional, and extremely friendly. The vehicle was clean and comfortable, and the ride felt very safe.', highlight: 'punctual, professional, and extremely friendly' },
  { reviewer: 'Mor Assouline', name: 'Mor A.', quote: 'I never had to wait for him, he was always punctual. Also, he’s super responsive and accommodating. Next time I’m at the Bahamas, I’ll go with his service again. Felt very at home', highlight: 'I never had to wait for him, he was always punctual.' },
  { reviewer: 'Al Eckland', name: 'Al E.', quote: 'They were very easy to work with. Our driver Tanya was excellent! She was very friendly and full of useful information.', highlight: 'very easy to work with' },
]
