import { describe, test, expect } from 'vitest'
import {
  lastServiceEndMs,
  reviewRequestBlockedReason,
  reviewRunOverBudget,
  describeForReview,
  REVIEW_STAMP_KEY,
  REVIEW_STAMP_FILTER,
  lastServiceDay,
  REVIEW_WINDOW_DAYS,
  REVIEW_SEND_BATCH,
  REVIEW_DEADLINE_MS,
  type ReviewableBooking,
} from '../../lib/review-request'

/**
 * When a guest may be asked for a review, and what they are asked about.
 *
 * The rule that matters most: never ask before the LAST leg is done. A
 * round-trip guest still needs picking up at their hotel, and asking them to
 * review the service while you still owe them half of it is both premature and
 * a service risk. The bug that would cause it is comparing against the first
 * leg, or against the paid date.
 *
 * Leg timestamps are Nassau wall-clock with a Z suffix (the lib/dispatch
 * convention), so '...T12:00:00Z' means noon in Nassau, whose real instant is
 * 16:00 UTC in summer and 17:00 UTC in winter.
 */

const HOUR = 3_600_000
const DAY = 24 * HOUR
const at = (iso: string) => new Date(iso).getTime()

function booking(over: Partial<ReviewableBooking> = {}): ReviewableBooking {
  return {
    id: 'b1',
    status: 'paid',
    email: 'guest@example.com',
    booking_type: 'transfer',
    dispatch: {},
    booking_items: [],
    ...over,
  }
}

const roundTrip = (arrive: string, depart: string) => booking({
  booking_items: [{
    item_type: 'transfer', hotel: 'Grand Hyatt Baha Mar',
    trip_type: 'round_trip', arrival_at: arrive, departure_at: depart,
  }],
})

describe('the trip is over when the LAST leg is over', () => {
  test('a round trip ends at the departure leg, not the arrival', () => {
    const b = roundTrip('2026-08-15T21:05:00Z', '2026-08-25T18:00:00Z')
    // 18:00 local on the 25th is 22:00 UTC.
    expect(lastServiceEndMs(b)).toBe(at('2026-08-25T22:00:00Z'))
    // In winter Nassau is an hour further behind: 18:00 on the 25th is 23:00 UTC.
    expect(lastServiceEndMs(roundTrip('2027-01-15T21:05:00Z', '2027-01-25T18:00:00Z'))).toBe(at('2027-01-25T23:00:00Z'))
  })

  test('a guest mid-trip is not asked', () => {
    const b = roundTrip('2026-08-15T21:05:00Z', '2026-08-25T18:00:00Z')
    // The 19th: arrival long done, departure still six days out.
    expect(reviewRequestBlockedReason(b, at('2026-08-19T12:00:00Z'))).toBe('trip_not_finished')
  })

  test('the same guest IS asked the day after the return leg', () => {
    const b = roundTrip('2026-08-15T21:05:00Z', '2026-08-25T18:00:00Z')
    expect(reviewRequestBlockedReason(b, at('2026-08-27T00:00:00Z'))).toBeNull()
  })

  test('the ask goes out the day after the last service day, on the local calendar', () => {
    const b = roundTrip('2026-08-15T21:05:00Z', '2026-08-25T18:00:00Z')
    expect(lastServiceDay(b)).toBe('2026-08-25')
    // 11:59 pm on the 25th local time (03:59 UTC on the 26th): still the day of the ride.
    expect(reviewRequestBlockedReason(b, at('2026-08-26T03:59:59Z'))).toBe('trip_not_finished')
    // Local midnight: the day after has begun.
    expect(reviewRequestBlockedReason(b, at('2026-08-26T04:00:00Z'))).toBeNull()
    // In winter midnight in Nassau is 05:00 UTC.
    const winter = roundTrip('2027-01-15T21:05:00Z', '2027-01-25T18:00:00Z')
    expect(reviewRequestBlockedReason(winter, at('2027-01-26T04:59:59Z'))).toBe('trip_not_finished')
    expect(reviewRequestBlockedReason(winter, at('2027-01-26T05:00:00Z'))).toBeNull()
  })

  test('the daily job (9:00 in Nassau, 13:00 UTC until November, 14:00 after) asks the NEXT morning, not the one after', () => {
    // A guest who landed on the 18th was asked on the 20th by an email that
    // says "the day after your ride": 24 hours after a 3 pm landing had not
    // passed by the next morning's run.
    const oneWay = booking({ booking_items: [{ item_type: 'transfer', hotel: 'The Coral at Atlantis', trip_type: 'one_way', arrival_at: '2026-10-18T15:00:00Z', date: '2026-10-18' }] })
    expect(reviewRequestBlockedReason(oneWay, at('2026-10-18T13:00:00Z'))).toBe('trip_not_finished')
    expect(reviewRequestBlockedReason(oneWay, at('2026-10-19T13:00:00Z'))).toBeNull()
    // A tour: the day itself is never "after", the next morning is.
    const tour = booking({ booking_type: 'tour', booking_items: [{ item_type: 'experience', title: 'Nassau Sightseeing Tour', date: '2026-09-20' }] })
    expect(reviewRequestBlockedReason(tour, at('2026-09-20T13:00:00Z'))).toBe('trip_not_finished')
    expect(reviewRequestBlockedReason(tour, at('2026-09-21T13:00:00Z'))).toBeNull()
    // The same after the clocks have gone back, when the job runs at 14:00 UTC.
    const winter = booking({ booking_items: [{ item_type: 'transfer', hotel: 'The Coral at Atlantis', trip_type: 'one_way', arrival_at: '2027-01-18T23:55:00Z' }] })
    expect(reviewRequestBlockedReason(winter, at('2027-01-18T14:00:00Z'))).toBe('trip_not_finished')
    expect(reviewRequestBlockedReason(winter, at('2027-01-19T14:00:00Z'))).toBeNull()
    // A ride that lands just before midnight is still asked the next morning.
    const late = booking({ booking_items: [{ item_type: 'transfer', hotel: 'The Coral at Atlantis', trip_type: 'one_way', arrival_at: '2026-10-18T23:55:00Z' }] })
    expect(reviewRequestBlockedReason(late, at('2026-10-19T13:00:00Z'))).toBeNull()
  })

  test('a month-old trip is not chased', () => {
    const b = roundTrip('2026-08-15T21:05:00Z', '2026-08-25T18:00:00Z')
    const end = at('2026-08-25T22:00:00Z')
    expect(reviewRequestBlockedReason(b, end + (REVIEW_WINDOW_DAYS - 1) * DAY)).toBeNull()
    expect(reviewRequestBlockedReason(b, end + (REVIEW_WINDOW_DAYS + 1) * DAY)).toBe('too_long_ago')
  })

  test('a tour day ends at local midnight, not UTC midnight', () => {
    const b = booking({
      booking_type: 'tour',
      booking_items: [{ item_type: 'experience', title: 'Nassau Sightseeing Tour', date: '2026-09-20' }],
    })
    // Local midnight ending the 20th is 04:00 UTC on the 21st, 05:00 once the clocks have gone back.
    expect(lastServiceEndMs(b)).toBe(at('2026-09-21T04:00:00Z'))
    expect(lastServiceEndMs(booking({ booking_type: 'tour', booking_items: [{ item_type: 'experience', title: 'Nassau Sightseeing Tour', date: '2026-12-20' }] }))).toBe(at('2026-12-21T05:00:00Z'))
    // Still the evening of the tour local time: not finished.
    expect(reviewRequestBlockedReason(b, at('2026-09-20T22:00:00Z'))).toBe('trip_not_finished')
  })

  test('the latest of several tour dates governs', () => {
    const b = booking({
      booking_type: 'tour',
      booking_items: [
        { item_type: 'experience', title: 'A', date: '2026-09-20' },
        { item_type: 'experience', title: 'B', date: '2026-09-24' },
      ],
    })
    expect(lastServiceEndMs(b)).toBe(at('2026-09-25T04:00:00Z'))
  })
})

describe('it fails closed', () => {
  const done = () => roundTrip('2026-08-15T21:05:00Z', '2026-08-16T18:00:00Z')
  const later = at('2026-09-01T12:00:00Z')

  test('a refunded trip is never asked about', () => {
    expect(reviewRequestBlockedReason({ ...done(), status: 'refunded' }, later)).toBe('not_paid')
  })

  test('an unpaid or cancelled booking is never asked about', () => {
    for (const status of ['pending', 'failed', 'canceled']) {
      expect(reviewRequestBlockedReason({ ...done(), status }, later)).toBe('not_paid')
    }
  })

  test('no email means no send', () => {
    expect(reviewRequestBlockedReason({ ...done(), email: null }, later)).toBe('no_email')
  })

  test('asking twice is refused', () => {
    const b = { ...done(), dispatch: { [REVIEW_STAMP_KEY]: '2026-08-18T00:00:00Z' } }
    expect(reviewRequestBlockedReason(b, later)).toBe('already_asked')
  })

  test('a booking with no usable time is skipped, not assumed finished', () => {
    expect(reviewRequestBlockedReason(booking({ booking_items: [] }), later)).toBe('no_service_time')
    expect(lastServiceEndMs(booking({ booking_items: [] }))).toBeNull()
  })

  test('an unreadable date is skipped rather than treated as long past', () => {
    const b = booking({ booking_type: 'tour', booking_items: [{ item_type: 'experience', date: 'not-a-date' }] })
    expect(reviewRequestBlockedReason(b, later)).toBe('no_service_time')
  })
})

describe('it asks about what they actually booked', () => {
  test('a transfer names the hotel and both leg days', () => {
    const d = describeForReview(roundTrip('2026-08-15T21:05:00Z', '2026-08-25T18:00:00Z'))
    expect(d.isTransfer).toBe(true)
    expect(d.tripLabel).toBe('Grand Hyatt Baha Mar')
    expect(d.tripDates).toBe('August 15 to August 25')
  })

  test('a one-way transfer names a single day', () => {
    const b = booking({
      booking_items: [{ item_type: 'transfer', hotel: 'The Coral at Atlantis', trip_type: 'one_way', arrival_at: '2026-08-15T21:05:00Z' }],
    })
    expect(describeForReview(b).tripDates).toBe('August 15')
  })

  // The email tells a ride as the ride it was, so it needs to know which way
  // it ran. A leg exists when its timestamp is set, as everywhere else.
  test('a ride in only is told as an arrival', () => {
    const b = booking({
      booking_items: [{ item_type: 'transfer', hotel: 'The Coral at Atlantis', trip_type: 'one_way', arrival_at: '2026-08-15T21:05:00Z' }],
    })
    expect(describeForReview(b).legs).toBe('arrival')
  })

  test('a ride out only is told as a departure, and still names its day', () => {
    const b = booking({
      booking_items: [{ item_type: 'transfer', hotel: 'The Coral at Atlantis', trip_type: 'one_way', departure_at: '2026-08-15T14:30:00Z' }],
    })
    const d = describeForReview(b)
    expect(d.legs).toBe('departure')
    expect(d.tripLabel).toBe('The Coral at Atlantis')
    expect(d.tripDates).toBe('August 15')
  })

  test('a round trip is told as both ways', () => {
    expect(describeForReview(roundTrip('2026-08-15T21:05:00Z', '2026-08-25T18:00:00Z')).legs).toBe('both')
  })

  test('a round trip stays both ways even when one of its times is missing', () => {
    // Checkout requires both legs for a round trip, so a missing time is a data
    // gap and not a one-way: it keeps the wording it always had.
    for (const gap of [{ departure_at: null }, { departure_at: '' }, { arrival_at: null }, { arrival_at: '' }]) {
      const b = booking({
        booking_items: [{
          item_type: 'transfer', hotel: 'The Coral at Atlantis', trip_type: 'round_trip',
          arrival_at: '2026-08-15T21:05:00Z', departure_at: '2026-08-25T18:00:00Z', ...gap,
        }],
      })
      expect(describeForReview(b).legs, JSON.stringify(gap)).toBe('both')
    }
  })

  test('a one-way carrying both timestamps is told as both ways, as before', () => {
    const b = booking({
      booking_items: [{
        item_type: 'transfer', hotel: 'The Coral at Atlantis', trip_type: 'one_way',
        arrival_at: '2026-08-15T21:05:00Z', departure_at: '2026-08-25T18:00:00Z',
      }],
    })
    expect(describeForReview(b).legs).toBe('both')
  })

  test('a legacy ride with no trip type is told by the legs it has', () => {
    const arrival = booking({ booking_items: [{ item_type: 'transfer', hotel: 'The Coral at Atlantis', trip_type: null, arrival_at: '2026-08-15T21:05:00Z' }] })
    const departure = booking({ booking_items: [{ item_type: 'transfer', hotel: 'The Coral at Atlantis', trip_type: null, departure_at: '2026-08-15T14:30:00Z' }] })
    expect(describeForReview(arrival).legs).toBe('arrival')
    expect(describeForReview(departure).legs).toBe('departure')
  })

  test('an arrival and a departure booked as two rides are both ways too', () => {
    const b = booking({
      booking_items: [
        { item_type: 'transfer', hotel: 'The Coral at Atlantis', trip_type: 'one_way', arrival_at: '2026-08-15T21:05:00Z' },
        { item_type: 'transfer', hotel: 'The Coral at Atlantis', trip_type: 'one_way', departure_at: '2026-08-25T18:00:00Z' },
      ],
    })
    expect(describeForReview(b).legs).toBe('both')
  })

  test('a tour carries no legs', () => {
    const b = booking({
      booking_type: 'tour',
      booking_items: [{ item_type: 'experience', title: 'Private Driver for Half a Day', date: '2026-09-20' }],
    })
    expect(describeForReview(b).legs).toBeUndefined()
  })

  test('a single tour is named exactly', () => {
    const b = booking({
      booking_type: 'tour',
      booking_items: [{ item_type: 'experience', title: 'Nassau Sightseeing Tour', date: '2026-09-20' }],
    })
    const d = describeForReview(b)
    expect(d.isTransfer).toBe(false)
    expect(d.tripLabel).toBe('Nassau Sightseeing Tour')
    // In a sentence the tour takes its article.
    expect(d.tourWords).toBe('the Nassau Sightseeing Tour')
    expect(d.tripDates).toBe('September 20')
  })

  test('several tours summarise rather than listing everything', () => {
    const b = booking({
      booking_type: 'tour',
      booking_items: [
        { item_type: 'experience', title: 'Nassau Sightseeing Tour', date: '2026-09-20' },
        { item_type: 'experience', title: 'Nassau Tour with Flamingos & Fish Fry', date: '2026-09-21' },
        { item_type: 'experience', title: 'Private Driver for Half a Day', date: '2026-09-22' },
      ],
    })
    const d = describeForReview(b)
    expect(d.tripLabel).toBe('Nassau Sightseeing Tour and 2 more')
    expect(d.tourWords).toBe('the Nassau Sightseeing Tour and 2 more')
    expect(d.tripDates).toBe('September 20 to September 22')
  })

  test('a tour booking is never described as a transfer', () => {
    const b = booking({
      booking_type: 'tour',
      booking_items: [{ item_type: 'experience', title: 'Private Driver for Half a Day', date: '2026-09-20' }],
    })
    expect(describeForReview(b).isTransfer).toBe(false)
  })
})

describe('the cron scan window holds only candidates (audit 2026-08-22)', () => {
  // Wiring, in the spirit of gift-card-delivery.spec.ts: the server-side
  // filter and the JS already_asked rule must name the SAME dispatch key.
  // `dispatch->wrong_key IS NULL` is true on every row, so a typo here would
  // not fail, it would silently exclude nothing and let stamped rows crowd
  // candidates back out of the newest-BATCH window.
  test('the SQL stamp filter and the JS already_asked rule read one key', () => {
    expect(REVIEW_STAMP_FILTER).toBe(`dispatch->${REVIEW_STAMP_KEY}`)
  })

  test('the filter names the key the stamp is actually written under', () => {
    // sendReviewRequest claims via merge_dispatch with this literal key; the
    // string is pinned so a rename of either side breaks a test, not guests.
    expect(REVIEW_STAMP_FILTER).toBe('dispatch->review_request_sent')
  })
})

describe('one run stops itself before the platform kills it (audit 2026-08-22)', () => {
  // The claim is committed BEFORE the send, so a 10-second platform kill
  // mid-send strands a stamp with no email behind it, and every later run
  // reads already_asked. The budget is what guarantees the loop returns
  // cleanly instead; deferred rows stay unstamped for tomorrow.
  test('a fresh run has budget', () => {
    expect(reviewRunOverBudget(0, 0)).toBe(false)
  })

  test('the send cap is honoured exactly', () => {
    expect(reviewRunOverBudget(REVIEW_SEND_BATCH - 1, 0)).toBe(false)
    expect(reviewRunOverBudget(REVIEW_SEND_BATCH, 0)).toBe(true)
  })

  test('the deadline is honoured to the millisecond', () => {
    expect(reviewRunOverBudget(0, REVIEW_DEADLINE_MS)).toBe(false)
    expect(reviewRunOverBudget(0, REVIEW_DEADLINE_MS + 1)).toBe(true)
  })

  test('either limit alone is enough to stop the run', () => {
    expect(reviewRunOverBudget(REVIEW_SEND_BATCH, 0)).toBe(true)
    expect(reviewRunOverBudget(0, REVIEW_DEADLINE_MS + 1)).toBe(true)
  })

  test('the deadline leaves room inside the 10-second cutoff', () => {
    // A send in flight when the budget trips still needs seconds to finish
    // before Netlify's kill. Raising the deadline past this breaks the
    // guarantee, and this test, first.
    expect(REVIEW_DEADLINE_MS).toBeLessThanOrEqual(7_000)
    expect(REVIEW_SEND_BATCH).toBeGreaterThan(0)
  })
})
