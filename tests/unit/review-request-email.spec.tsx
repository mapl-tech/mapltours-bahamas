import { describe, test, expect } from 'vitest'
import { render } from '@react-email/render'
import ReviewRequest from '../../emails/ReviewRequest'
import { reviewSiteOf } from '../../lib/review-request'

/**
 * The post-trip review request.
 *
 * Two things these lock down. The wording must match what the guest actually
 * bought, because asking a transfer customer about a tour they never took
 * tells them we do not know who they are. And the compliance posture must
 * hold: Tripadvisor and Google both prohibit incentivised reviews, and routing
 * people by sentiment ("if you enjoyed it, review us") is review gating, which
 * both forbid too: the same violation with better manners.
 */

const base = {
  bookingRef: 'MAPL-7F3A21C4',
  firstName: 'Sanjay',
  // A Tripadvisor review page as its address looks, with a made-up listing: this site has none yet, and until
  // REVIEW_URL is set no request goes (review-request-send.spec). Never a sister site's.
  reviewUrl: 'https://www.tripadvisor.com/UserReviewEdit-g147416-d00000000-MAPL_Tours_Bahamas-Nassau_New_Providence_Island_Bahamas.html',
  supportEmail: 'contact@mapltoursbahamas.com',
}

/** react-email escapes apostrophes, and a date keeps its day on the month's line, so compare on the words as read. */
const decode = (html: string) =>
  html.replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&rsquo;|’/g, "'").replace(/\u00a0|&nbsp;/g, ' ')

const transfer = () => render(ReviewRequest({
  ...base, isTransfer: true, tripLabel: 'The Royal at Atlantis', tripDates: 'August 15 to August 25',
}))
const tour = () => render(ReviewRequest({
  ...base, firstName: 'Linda', isTransfer: false,
  tripLabel: 'Nassau Tour with Flamingos & Fish Fry', tourWords: 'the Nassau Tour with Flamingos & Fish Fry', tripDates: 'September 20',
}))

describe('asks about the right thing', () => {
  test('a transfer guest is asked about the driving', async () => {
    const html = decode(await transfer())
    expect(html).toContain('We drove you to and from The Royal at Atlantis, August 15 to August 25.')
    expect(html).toMatch(/drove you/i)
    expect(html).toMatch(/arrivals/i)
    // Never tour language.
    expect(html).not.toMatch(/what you ate/i)
  })

  test('a tour guest reads nothing about airports, landing or getting home', async () => {
    // The ride's lines are not theirs.
    const html = decode(await tour())
    expect(html).not.toMatch(/airport|when they land|got home|sand in it|arrivals/i)
    // And they may have come off a ship, so no hotel is named, and nobody but the driver showed them round.
    expect(html).not.toMatch(/\bhotel\b|\bguides?\b|air.?condition/i)
    expect(html).toContain('We hope it was a good one, and that the ride back was an easy one.')
    expect(html).toContain('whether a few hours out with us are worth the money')
  })

  test('a tour guest is asked about the tour, by name', async () => {
    const html = decode(await tour())
    expect(html).toContain('We took you out on the Nassau Tour with Flamingos & Fish Fry, September 20.')
    expect(html).toMatch(/thanks for seeing Nassau with us, Linda\./i)
    // Never transfer language.
    expect(html).not.toMatch(/drove you to and from/i)
  })

  test('the guest name and booking reference both appear', async () => {
    const html = decode(await transfer())
    expect(html).toContain('Sanjay')
    expect(html).toContain('MAPL-7F3A21C4')
  })
})

/**
 * A ride is told as the ride it was. The email said "We drove you to and from
 * {hotel}" and asked whether the guest "walked out of arrivals" and "got to
 * the resort", to a guest who had booked a single direction. A guest who only
 * rode in is mid-trip when it lands, so "got home" and the sand in the bag are
 * wrong for them as well.
 */
describe('a ride is told in the direction it ran', () => {
  const ride = (legs?: 'arrival' | 'departure' | 'both') => render(ReviewRequest({
    ...base, firstName: 'Kalen', isTransfer: true, legs,
    tripLabel: 'Grand Hyatt Baha Mar', tripDates: 'October 18',
  }))

  test('a ride in is a ride in, for a guest who is still on holiday', async () => {
    const html = decode(await ride('arrival'))
    expect(html).toContain('We drove you from the airport to Grand Hyatt Baha Mar, October 18.')
    expect(html).not.toMatch(/to and from/i)
    expect(html).toContain('settled in')
    expect(html).not.toMatch(/got home/i)
    expect(html).not.toMatch(/sand in it/i)
    // The prompts are about the arrival they actually had.
    expect(html).toMatch(/walked out of arrivals/i)
    expect(html).toMatch(/got to the door without drama/i)
  })

  test('a ride out is a ride out, with no arrivals anywhere in it', async () => {
    const html = decode(await ride('departure'))
    expect(html).toContain('We drove you from Grand Hyatt Baha Mar to the airport, October 18.')
    expect(html).not.toMatch(/to and from/i)
    expect(html).not.toMatch(/arrivals/i)
    expect(html).not.toMatch(/when they land/i)
    expect(html).not.toMatch(/got to the door/i)
    expect(html).toContain('Whether the driver was waiting when you came out.')
    expect(html).toContain('Whether you got to the airport without drama')
    // They flew home afterwards, so the line about the bag still holds.
    expect(html).toContain('got home easily')
  })

  test('a round trip, and a ride with no direction given, read as they always did', async () => {
    for (const html of [decode(await ride('both')), decode(await ride(undefined))]) {
      expect(html).toContain('We drove you to and from Grand Hyatt Baha Mar, October 18.')
      expect(html).toContain('got home easily')
      expect(html).toMatch(/walked out of arrivals/i)
      expect(html).toMatch(/when they land/i)
    }
  })

  test('every direction keeps the compliance posture and the house rules', async () => {
    for (const legs of ['arrival', 'departure', 'both'] as const) {
      const raw = await ride(legs)
      const html = decode(raw)
      expect(raw).not.toContain('—')
      expect(html).not.toMatch(/discount|voucher|prize|giveaway|competition/i)
      expect(html).not.toMatch(/if you enjoyed|if you were happy|only if you/i)
      expect(html).toMatch(/leave the review as well/i)
      expect(html).toContain('Grand Hyatt Baha Mar')
    }
  })

  test('the footnote says "ride" for a guest who only rode in, who is mid-holiday, and "trip" for everyone else', async () => {
    const rideIn = decode(await ride('arrival'))
    expect(rideIn).toContain('You get this once, the day after your ride. We will not chase you about it.')
    expect(rideIn).not.toContain('the day after your trip')
    for (const legs of ['departure', 'both', undefined] as const) {
      const html = decode(await ride(legs))
      expect(html, String(legs)).toContain('You get this once, the day after your trip. We will not chase you about it.')
    }
    const tour = decode(await render(ReviewRequest({
      ...base, firstName: 'Linda', isTransfer: false, legs: 'arrival',
      tripLabel: 'Nassau Tour with Flamingos & Fish Fry', tourWords: 'the Nassau Tour with Flamingos & Fish Fry', tripDates: 'September 20',
    })))
    expect(tour).toContain('the day after your trip')
  })

  test('signs off with the brand in full, in every direction', async () => {
    // The brand alone, after "Thanks for coming."
    for (const legs of ['arrival', 'departure', 'both'] as const) {
      const html = decode(await ride(legs))
      expect(html, legs).toMatch(/Thanks for coming\.\s*<br\s*\/?>\s*MAPL Tours Bahamas\s*</)
      expect(html, legs).not.toMatch(/MAPL Tours(?! Bahamas)(?!_)/)
      expect(html, legs).not.toMatch(/Jamaica|Montego Bay|Walk good|Dominican|Puerto Plata/)
    }
  })

  test('a tour is told as a tour, whatever legs it is handed', async () => {
    const html = decode(await render(ReviewRequest({
      ...base, firstName: 'Linda', isTransfer: false, legs: 'departure',
      tripLabel: 'Nassau Tour with Flamingos & Fish Fry', tourWords: 'the Nassau Tour with Flamingos & Fish Fry', tripDates: 'September 20',
    })))
    expect(html).toContain('We took you out on the Nassau Tour with Flamingos & Fish Fry, September 20.')
    expect(html).not.toMatch(/drove you/i)
  })
})

describe('compliance holds', () => {
  test('offers no incentive of any kind', async () => {
    // Not offering one is the compliant act. The email used to also ANNOUNCE
    // that it was not offering one, which read as small print answering an
    // accusation nobody had made, so this checks for absence instead.
    for (const html of [decode(await transfer()), decode(await tour())]) {
      expect(html).not.toMatch(/discount/i)
      expect(html).not.toMatch(/voucher/i)
      expect(html).not.toMatch(/prize|giveaway|competition/i)
      expect(html).not.toMatch(/free (trip|transfer|tour|ride)/i)
      expect(html).not.toMatch(/in (exchange|return) for/i)
    }
  })

  test('does not gate by sentiment', async () => {
    for (const html of [decode(await transfer()), decode(await tour())]) {
      expect(html).not.toMatch(/if you enjoyed/i)
      expect(html).not.toMatch(/if you were happy/i)
      expect(html).not.toMatch(/only if you/i)
    }
  })

  test('offers the private route in addition to the review, not instead of it', async () => {
    const html = decode(await transfer())
    expect(html).toContain('contact@mapltoursbahamas.com')
    expect(html).toMatch(/leave the review as well/i)
  })

  test('carries no em dash', async () => {
    for (const html of [await transfer(), await tour()]) {
      expect(html).not.toContain('—')
    }
  })

  test('links this site\'s Tripadvisor review page, says Tripadvisor, and prefills the complaint subject with the booking ref', async () => {
    const html = decode(await transfer())
    expect(html).toContain(`href="${base.reviewUrl}"`)
    expect(html).toContain('Write a review on Tripadvisor')
    expect(html).toContain('Two minutes on Tripadvisor, if you have them.')
    expect(html).toContain('Tripadvisor will ask you to sign in or make an account first')
    expect(html).not.toMatch(/google/i)
    expect(html).toContain('MAPL-7F3A21C4%3A%20something%20fell%20short')
  })

  test('names the site its link is on: Google for the Google listing\'s link, no site for any other', async () => {
    const google = decode(await render(ReviewRequest({ ...base, reviewUrl: 'https://g.page/r/Cxxxxxxxxxxxx/review', isTransfer: false, tripLabel: 'Nassau Sightseeing Tour', tripDates: 'December 20' })))
    expect(google).toContain('href="https://g.page/r/Cxxxxxxxxxxxx/review"')
    expect(google).toContain('Write a review on Google')
    expect(google).toContain('Two minutes on Google, if you have them.')
    expect(google).toMatch(/review box on our\s+Google listing/)
    expect(google).not.toMatch(/tripadvisor/i)
    const other = decode(await render(ReviewRequest({ ...base, reviewUrl: 'https://example.test/review', isTransfer: false, tripLabel: 'Nassau Sightseeing Tour', tripDates: 'December 20' })))
    expect(other).toContain('Write a review')
    expect(other).not.toMatch(/tripadvisor|google/i)
  })
})

describe('reviewSiteOf', () => {
  test('knows Tripadvisor on any of its domains and Google by its short links, Maps and search', () => {
    expect(reviewSiteOf(base.reviewUrl)).toBe('Tripadvisor')
    expect(reviewSiteOf('https://www.tripadvisor.co.uk/UserReviewEdit-g147416-d00000000')).toBe('Tripadvisor')
    expect(reviewSiteOf('https://g.page/r/Cxxxxxxxxxxxx/review')).toBe('Google')
    expect(reviewSiteOf('https://search.google.com/local/writereview?placeid=ChIJxxxxxxxxxxxxxxxxxxxxxxx')).toBe('Google')
    expect(reviewSiteOf('https://www.google.com/maps?cid=1234567890123456789')).toBe('Google')
  })

  test('names no site for any other link or for what is not a link', () => {
    expect(reviewSiteOf('https://example.test/review')).toBeNull()
    expect(reviewSiteOf('https://www.trustpilot.com/review/mapltoursbahamas.com')).toBeNull()
    expect(reviewSiteOf('not a link')).toBeNull()
  })
})
