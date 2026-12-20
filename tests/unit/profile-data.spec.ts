import { describe, test, expect } from 'vitest'
import {
  bookingRef, isTransfer, itemImage, itemParish, splitBookings, nextTrip,
  daysBetween, countdownLabel, profileStats, formatTripDate, formatLongDate,
  todayLocal, guestLabel, paymentLabel, earliestDate, latestDate,
  transferLegs, formatLegTime, readableTitle, isUnfiled, otherTripsHeading, pastTripsHeading,
  type ProfileBooking, type ProfileBookingItem,
} from '../../lib/profile-data'
import { experiences } from '../../lib/experiences'

const TODAY = '2026-09-09'

// Real catalog ids so the island and image lookups exercise real data.
const TOUR_A = experiences[0]
const TOUR_B = experiences.find((e) => e.id !== TOUR_A.id)!

function item(over: Partial<ProfileBookingItem> = {}): ProfileBookingItem {
  return { title: 'Tour', destination: 'Nassau', travelers: 2, date: '2026-10-01', experience_id: TOUR_A.id, ...over }
}

function booking(over: Partial<ProfileBooking> = {}): ProfileBooking {
  return {
    id: 'abcdef12-3456-7890-abcd-ef1234567890',
    created_at: '2026-08-01T10:00:00Z',
    paid_at: '2026-08-01T10:01:00Z',
    status: 'paid',
    refund_state: 'none',
    refund_amount: null,
    total_paid: 351,
    booking_items: [item()],
    ...over,
  }
}

describe('booking reference', () => {
  test('matches the format both confirmation pages print', () => {
    expect(bookingRef('abcdef12-3456-7890-abcd-ef1234567890')).toBe('MAPL-ABCDEF12')
  })
})

describe('transfers versus tours', () => {
  test('experience_id 0 is a transfer and has no photo or island', () => {
    const t = item({ experience_id: 0, title: 'Airport transfer: NAS to Sandals Bahamas Nassau' })
    expect(isTransfer(t)).toBe(true)
    // Never the first tour's photo as a stand-in: a ride would show a tour
    // the guest did not buy.
    expect(itemImage(t)).toBeNull()
    expect(itemParish(t)).toBeNull()
  })

  test('a real catalog id resolves to its own photo and island', () => {
    const t = item({ experience_id: TOUR_A.id })
    expect(isTransfer(t)).toBe(false)
    expect(itemImage(t)).toBe(TOUR_A.image)
    expect(itemParish(t)).toBe(TOUR_A.parish)
  })

  test('an id the catalog no longer sells is treated as photoless, not as tour one', () => {
    const t = item({ experience_id: 99999 })
    expect(itemImage(t)).toBeNull()
  })
})

describe('splitting upcoming from past', () => {
  test('an undated booking stays visible instead of vanishing', () => {
    // `some(d >= today)` and `every(d < today)` are BOTH false for a null
    // date, so such a booking could match neither list and disappear from the
    // guest's profile along with its cancel button.
    const undated = booking({ id: 'u', booking_items: [item({ date: null })] })
    const { upcoming, past } = splitBookings([undated], TODAY)
    expect(upcoming.map((b) => b.id)).toEqual(['u'])
    expect(past).toHaveLength(0)
  })

  test('every booking lands in exactly one list', () => {
    const rows = [
      booking({ id: 'future', booking_items: [item({ date: '2026-12-01' })] }),
      booking({ id: 'pastone', booking_items: [item({ date: '2026-01-01' })] }),
      booking({ id: 'undated', booking_items: [item({ date: null })] }),
      booking({ id: 'today', booking_items: [item({ date: TODAY })] }),
    ]
    const { upcoming, past } = splitBookings(rows, TODAY)
    expect(upcoming.length + past.length).toBe(rows.length)
    expect(past.map((b) => b.id)).toEqual(['pastone'])
    expect(upcoming.map((b) => b.id).sort()).toEqual(['future', 'today', 'undated'])
  })

  test('a booking is past only once its LAST date has gone', () => {
    const mixed = booking({ id: 'm', booking_items: [item({ date: '2026-01-01' }), item({ date: '2026-12-01' })] })
    const { upcoming, past } = splitBookings([mixed], TODAY)
    expect(upcoming.map((b) => b.id)).toEqual(['m'])
    expect(past).toHaveLength(0)
  })

  test('upcoming reads soonest first, past reads most recent first', () => {
    const rows = [
      booking({ id: 'later', booking_items: [item({ date: '2026-12-01' })] }),
      booking({ id: 'sooner', booking_items: [item({ date: '2026-10-01' })] }),
      booking({ id: 'old', booking_items: [item({ date: '2025-01-01' })] }),
      booking({ id: 'recent', booking_items: [item({ date: '2026-08-01' })] }),
    ]
    const { upcoming, past } = splitBookings(rows, TODAY)
    expect(upcoming.map((b) => b.id)).toEqual(['sooner', 'later'])
    expect(past.map((b) => b.id)).toEqual(['recent', 'old'])
  })

  test('earliest and latest read the extremes, and null when there are none', () => {
    const b = booking({ booking_items: [item({ date: '2026-11-05' }), item({ date: '2026-10-02' })] })
    expect(earliestDate(b)).toBe('2026-10-02')
    expect(latestDate(b)).toBe('2026-11-05')
    expect(earliestDate(booking({ booking_items: [item({ date: null })] }))).toBeNull()
  })
})

describe('the next trip', () => {
  test('picks the soonest future item and counts the days to it', () => {
    const rows = [
      booking({ id: 'far', booking_items: [item({ date: '2026-12-01' })] }),
      booking({ id: 'near', booking_items: [item({ date: '2026-09-15', title: 'Nassau Sightseeing Tour' })] }),
    ]
    const next = nextTrip(rows, TODAY)
    expect(next?.booking.id).toBe('near')
    expect(next?.date).toBe('2026-09-15')
    expect(next?.daysAway).toBe(6)
  })

  test('skips refunded bookings, because nobody is coming for them', () => {
    const rows = [
      booking({ id: 'refunded', status: 'refunded', booking_items: [item({ date: '2026-09-10' })] }),
      booking({ id: 'live', booking_items: [item({ date: '2026-09-20' })] }),
    ]
    expect(nextTrip(rows, TODAY)?.booking.id).toBe('live')
  })

  test('a trip happening today still counts as next', () => {
    expect(nextTrip([booking({ booking_items: [item({ date: TODAY })] })], TODAY)?.daysAway).toBe(0)
  })

  test('returns null when nothing is coming', () => {
    expect(nextTrip([booking({ booking_items: [item({ date: '2020-01-01' })] })], TODAY)).toBeNull()
    expect(nextTrip([], TODAY)).toBeNull()
  })
})

describe('countdown wording', () => {
  test('reads naturally across the range', () => {
    expect(daysBetween(TODAY, '2026-09-10')).toBe(1)
    expect(daysBetween(TODAY, '2026-09-09')).toBe(0)
    expect(countdownLabel(0)).toBe('Today')
    expect(countdownLabel(1)).toBe('Tomorrow')
    expect(countdownLabel(6)).toBe('In 6 days')
    expect(countdownLabel(21)).toBe('In 3 weeks')
    expect(countdownLabel(90)).toBe('In 3 months')
  })

  test('spans a month boundary and a leap day without drifting', () => {
    expect(daysBetween('2026-02-27', '2026-03-02')).toBe(3)
    expect(daysBetween('2028-02-27', '2028-03-01')).toBe(3) // 2028 is a leap year
  })
})

describe('the stats under the name', () => {
  test('counts tours and rides apart: a ride is never a tour, whatever its hotel', () => {
    const rows = [
      booking({ id: '1', booking_items: [item({ experience_id: TOUR_A.id })] }),
      booking({ id: '2', booking_items: [item({ experience_id: TOUR_B.id })] }),
      booking({ id: '3', booking_items: [
        item({ experience_id: 0, destination: 'The Coral at Atlantis' }),
        item({ experience_id: 0, destination: 'Grand Hyatt Baha Mar' }),
      ] }),
    ]
    const s = profileStats(rows, TODAY)
    expect(s.tours).toBe(2)
    expect(s.transfers).toBe(2)
  })

  test('the same tour booked twice is one tour', () => {
    const rows = [
      booking({ id: '1', booking_items: [item({ experience_id: TOUR_A.id })] }),
      booking({ id: '2', booking_items: [item({ experience_id: TOUR_A.id })] }),
    ]
    expect(profileStats(rows, TODAY).tours).toBe(1)
  })

  test('refunded bookings count for nothing', () => {
    const rows = [booking({ status: 'refunded', booking_items: [item({ date: '2026-01-01' })] })]
    expect(profileStats(rows, TODAY)).toEqual({ trips: 0, tours: 0, transfers: 0 })
  })

  test('trips counts only bookings that have finished', () => {
    const rows = [
      booking({ id: 'done', booking_items: [item({ date: '2026-01-01' })] }),
      booking({ id: 'coming', booking_items: [item({ date: '2026-12-01' })] }),
      booking({ id: 'undated', booking_items: [item({ date: null })] }),
    ]
    expect(profileStats(rows, TODAY).trips).toBe(1)
  })
})

describe('the headings over the lists count trips, never cancellations', () => {
  const live = (id: string) => booking({ id })
  const gone = (id: string) => booking({ id, status: 'refunded', refund_state: 'approved' })

  test('what is still coming: a refunded ride beside it is listed and not counted', () => {
    expect(otherTripsHeading([live('1')])).toEqual({ kicker: 'Also booked', title: '1 more coming up' })
    expect(otherTripsHeading([live('1'), live('2'), gone('3')]).title).toBe('2 more coming up')
  })

  test('nothing but cancellations says so, and never that anything is coming', () => {
    expect(otherTripsHeading([gone('1')])).toEqual({ kicker: 'Your bookings', title: '1 cancelled trip' })
    expect(otherTripsHeading([gone('1'), gone('2')]).title).toBe('2 cancelled trips')
  })

  test('a cancellation whose day has passed is not a trip behind them', () => {
    expect(pastTripsHeading([])).toBe('Your trip record')
    expect(pastTripsHeading([gone('1')])).toBe('Your trip record')
    expect(pastTripsHeading([live('1'), gone('2')])).toBe('1 trip behind you')
    expect(pastTripsHeading([live('1'), live('2')])).toBe('2 trips behind you')
  })

  test('a request still under review is a live trip', () => {
    expect(otherTripsHeading([booking({ refund_state: 'requested' })]).title).toBe('1 more coming up')
  })
})

describe('dates on screen', () => {
  test('render the stated day in every timezone, never the one before', () => {
    expect(formatTripDate('2026-10-17')).toBe('Sat, Oct 17')
    expect(formatLongDate('2026-10-17')).toBe('October 17, 2026')
    // A UTC-noon anchor cannot cross a day boundary in any real offset.
    expect(formatTripDate('2026-01-01')).toBe('Thu, Jan 1')
    expect(formatLongDate('2026-12-31')).toBe('December 31, 2026')
  })

  test('say so plainly when there is no date rather than printing Invalid Date', () => {
    expect(formatTripDate(null)).toBe('Date to be confirmed')
    expect(formatLongDate(null)).toBe('Date to be confirmed')
  })

  test('today rolls at midnight in Nassau, winter and summer, not at the browser midnight', () => {
    // September is summer time: 03:59 UTC on the 10th is still 11:59 PM on the 9th.
    expect(todayLocal(new Date('2026-09-10T03:59:00Z'))).toBe('2026-09-09')
    expect(todayLocal(new Date('2026-09-10T04:00:00Z'))).toBe('2026-09-10')
    // December is an hour further behind.
    expect(todayLocal(new Date('2026-12-10T04:59:00Z'))).toBe('2026-12-09')
    expect(todayLocal(new Date('2026-12-10T05:00:00Z'))).toBe('2026-12-10')
  })
})

describe('money and guest wording', () => {
  test('guest counts are singular and plural correctly', () => {
    expect(guestLabel(1)).toBe('1 guest')
    expect(guestLabel(3)).toBe('3 guests')
  })

  test('a refunded booking is struck through', () => {
    expect(paymentLabel(booking({ status: 'refunded', refund_amount: 280.8 }))).toEqual({ amount: '$351', struck: true })
  })

  test('a requested or declined cancellation never reads as cancelled', () => {
    // The booking is still live until an admin approves, and a guest who
    // reads "cancelled" here skips a trip they are still booked on.
    for (const refund_state of ['requested', 'declined', 'none']) {
      expect(paymentLabel(booking({ refund_state })), refund_state).toEqual({ amount: '$351', struck: false })
    }
  })

  test('cents are shown when there are any, so the page matches the receipt', () => {
    expect(paymentLabel(booking({ total_paid: 125.4 })).amount).toBe('$125.40')
    expect(paymentLabel(booking({ total_paid: 59.45 })).amount).toBe('$59.45')
    // As the database sends a numeric column.
    expect(paymentLabel(booking({ total_paid: '66.00' as never })).amount).toBe('$66')
  })
})

describe('transfer legs and titles', () => {
  test('a round trip shows both legs in travel order with their flights', () => {
    const legs = transferLegs(item({
      experience_id: 0,
      arrivalAt: '2026-10-17T14:35:00', arrivalFlight: 'AA1234',
      departureAt: '2026-10-24T06:30:00', departureFlight: 'AA4321',
    }))
    expect(legs.map((l) => l.kind)).toEqual(['arrival', 'departure'])
    expect(legs[0]).toMatchObject({ date: '2026-10-17', time: '2:35 PM', flight: 'AA1234' })
    expect(legs[1]).toMatchObject({ date: '2026-10-24', time: '6:30 AM', flight: 'AA4321' })
  })

  test('a one way never invents the leg it does not have', () => {
    const outbound = transferLegs(item({ experience_id: 0, departureAt: '2026-10-24T06:30:00', departureFlight: 'AA4321' }))
    expect(outbound).toHaveLength(1)
    expect(outbound[0].kind).toBe('departure')
    expect(transferLegs(item({ experience_id: 0 }))).toEqual([])
  })

  test('midnight and noon do not flip the meridiem', () => {
    expect(formatLegTime('2026-10-17T00:05:00')).toBe('12:05 AM')
    expect(formatLegTime('2026-10-17T12:00:00')).toBe('12:00 PM')
    expect(formatLegTime(null)).toBeNull()
    expect(formatLegTime('2026-10-17')).toBeNull()
  })

  test('airline jargon is expanded for the guest: the airport code reads as Nassau airport, at either end', () => {
    expect(readableTitle(item({ title: 'Airport transfer: NAS to The Coral at Atlantis' })))
      .toBe('Airport transfer: Nassau airport to The Coral at Atlantis')
    expect(readableTitle(item({ title: 'Airport transfer: Grand Hyatt Baha Mar to NAS' })))
      .toBe('Airport transfer: Grand Hyatt Baha Mar to Nassau airport')
    // A code that is no airport of ours is left as written, rather than naming one no ride of ours meets.
    for (const code of ['FPO', 'GGT']) {
      expect(readableTitle(item({ title: `Airport transfer: ${code} to a hotel` }))).toBe(`Airport transfer: ${code} to a hotel`)
    }
    // A code inside a word is not an airport.
    expect(readableTitle(item({ title: 'Airport transfer: NASX to a hotel' }))).toBe('Airport transfer: NASX to a hotel')
  })
})

describe('bookings the page cannot file', () => {
  test('a booking with no line items is flagged, not dereferenced', () => {
    // Reading booking_items[0].experience_id off an empty array throws, which
    // would blank the whole profile for that guest.
    const empty = booking({ booking_items: [] })
    expect(isUnfiled(empty)).toBe(true)
    expect(() => splitBookings([empty], TODAY)).not.toThrow()
    expect(profileStats([empty], TODAY).trips).toBe(0)
    expect(nextTrip([empty], TODAY)).toBeNull()
  })

  test('an ordinary booking is not flagged', () => {
    expect(isUnfiled(booking())).toBe(false)
  })
})
