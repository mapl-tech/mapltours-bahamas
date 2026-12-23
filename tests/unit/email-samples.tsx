import type React from 'react'
import { createElement } from 'react'
import AbandonedCart from '@/emails/AbandonedCart'
import AbandonedCartFollowUp from '@/emails/AbandonedCartFollowUp'
import AuthEmail, { AUTH_EMAILS, type AuthEmailKind } from '@/emails/AuthEmail'
import BookingCancelled from '@/emails/BookingCancelled'
import BookingConfirmed from '@/emails/BookingConfirmed'
import ClipReviewDigest from '@/emails/ClipReviewDigest'
import ContactAutoReply from '@/emails/ContactAutoReply'
import ContactMessage from '@/emails/ContactMessage'
import DriverPaid from '@/emails/DriverPaid'
import DriverUpdate from '@/emails/DriverUpdate'
import GiftCardDelivered from '@/emails/GiftCardDelivered'
import GiftCardReceipt from '@/emails/GiftCardReceipt'
import MentionNotification from '@/emails/MentionNotification'
import NewClipAlert from '@/emails/NewClipAlert'
import OperatorBookingAlert from '@/emails/OperatorBookingAlert'
import OperatorCancellationAlert from '@/emails/OperatorCancellationAlert'
import OperatorRefundApproval from '@/emails/OperatorRefundApproval'
import OpsAlert from '@/emails/OpsAlert'
import PriceRequestAutoReply from '@/emails/PriceRequestAutoReply'
import ReferralInvite from '@/emails/ReferralInvite'
import ReferralNews from '@/emails/ReferralNews'
import ReferralPaid from '@/emails/ReferralPaid'
import ReferralPayoutAccount from '@/emails/ReferralPayoutAccount'
import ReferralStatement from '@/emails/ReferralStatement'
import RefundDeclined from '@/emails/RefundDeclined'
import RefundRequested from '@/emails/RefundRequested'
import ReviewRequest from '@/emails/ReviewRequest'
import RewardUnlocked from '@/emails/RewardUnlocked'
import TourPaid from '@/emails/TourPaid'
import TourPriceRequestReply from '@/emails/TourPriceRequestReply'
import TourUpsell from '@/emails/TourUpsell'
import TransferConfirmed from '@/emails/TransferConfirmed'
import TransferDayOf from '@/emails/TransferDayOf'
import TransferOperatorAlert from '@/emails/TransferOperatorAlert'
import TravelPartyCancelled from '@/emails/TravelPartyCancelled'
import WelcomeCode from '@/emails/WelcomeCode'
import TravelPartyTrip from '@/emails/TravelPartyTrip'
import VideoSubmitted from '@/emails/VideoSubmitted'
import { getTransferPrice } from '@/lib/airport-transfers'
import { airportLine } from '@/lib/airports'
import { buildClipDigest, type ReviewedClip } from '@/lib/clip-digest'
import { buildDriverUpdate } from '@/lib/driver-update'
import type { Driver } from '@/lib/drivers'
import { upsellProps } from '@/lib/email/tour-upsell'
import { experiences, getSlug, tourPrice } from '@/lib/experiences'
import { CONTACT_EMAIL, SITE_ORIGIN, WELCOME_CODE, WELCOME_PERCENT } from '@/lib/region'
import { planUpsell, upsellSendDueMs, type UpsellBooking } from '@/lib/tour-upsell'
import { driverUpdateForParty } from '@/lib/travel-party'

/**
 * Every email this site sends, filled in as a real booking would fill it: made-up guests and drivers on real fares and
 * tours, each in the states that change its words (an arrival, a ride home, the cruise port, a travel party's copy). One
 * list, so the brand test (email-brand.spec.tsx) and anyone looking at the emails in a browser read the same ones.
 */

const HOTEL = 'Grand Hyatt Baha Mar'
const PORT = 'Nassau Cruise Port (Prince George Wharf)'
const REF = 'MAPL-7F3A21C4'
const PARTY_STOP = `${SITE_ORIGIN}/api/travel-party/stop?p=11111111-1111-4111-8111-111111111111&t=sig`
const REFERRALS = `${SITE_ORIGIN}/referrals`

const tour = (id: number) => experiences.find((e) => e.id === id)!
const priceOf = (id: number, guests: number) => tourPrice(tour(id).pricing, guests, 'nassau')
const tourLine = (id: number, travelers: number, date: string) => ({
  experienceId: id, title: tour(id).title, destination: tour(id).destination, date, travelers,
  pricePerPerson: Math.round((priceOf(id, travelers) / travelers) * 100) / 100, linePrice: priceOf(id, travelers),
})
const ITEMS = [{ title: tour(201).title, destination: 'Nassau', date: '2027-02-15', travelers: 2 }]
const RIDE_ITEMS = [{ title: `Nassau airport (NAS) to ${HOTEL}, round trip`, destination: 'Cable Beach', date: '2027-02-13', travelers: 2 }]

const rideLine = (over: Record<string, unknown> = {}) => ({
  destination: HOTEL, zone: 'NAS:cable-beach', tripType: 'round_trip' as 'round_trip' | 'one_way', passengers: 2,
  priceUsd: getTransferPrice('grand-hyatt-baha-mar', 'round_trip', 2)!,
  arrivalFlight: 'DL 1234' as string | null, arrivalAt: '2027-02-13T13:40:00+00:00' as string | null,
  departureFlight: 'DL 1235' as string | null, departureAt: '2027-02-20T09:15:00+00:00' as string | null,
  ...over,
})
const ROUND = rideLine()
const HOME_ONLY = rideLine({ tripType: 'one_way', priceUsd: getTransferPrice('grand-hyatt-baha-mar', 'one_way', 2)!, arrivalFlight: null, arrivalAt: null })
const PORT_ROUND = rideLine({ destination: PORT, zone: 'NAS:cruise-port', passengers: 4, priceUsd: getTransferPrice('nassau-cruise-port', 'round_trip', 4)! })
const PORT_HOME = rideLine({ destination: PORT, zone: 'NAS:cruise-port', tripType: 'one_way', priceUsd: getTransferPrice('nassau-cruise-port', 'one_way', 2)!, arrivalFlight: null, arrivalAt: null })

const guest = {
  bookingRef: REF, firstName: 'Jordan', lastName: 'Avery', email: 'jordan.avery@example.com', customerPhone: '+1 305 555 0100',
  country: 'United States', subtotal: null, bookingFee: null, currency: 'USD', paidAt: '2026-12-20T17:00:00Z',
  specialRequests: null as string | null, travelPartyUrl: `${SITE_ORIGIN}/travel-party?b=abcd1234-6c73-444e-83c6-1f79f15a59d1&trip_proof=b_x` as string | null,
}
const tourGuest = {
  bookingRef: REF, firstName: 'Priya', lastName: 'Shah', email: 'priya.shah@example.com', phone: '+1 305 555 0101', country: 'United States',
  currency: 'USD', paidAt: '2026-12-20T17:00:00Z', travelPartyUrl: guest.travelPartyUrl,
}
const operator = {
  bookingRef: REF, customerName: 'Jordan Avery', customerEmail: 'jordan.avery@example.com', customerPhone: '+1 305 555 0100',
  customerCountry: 'United States', currency: 'USD', paidAt: '2026-12-20T17:00:00Z',
}

const driver: Driver = {
  id: '11111111-1111-4111-8111-111111111111', name: 'Marcus Rolle', whatsapp: '+1 242 555 0100', vehicle: 'Toyota HiAce',
  colour: 'silver', plate: 'TN 123', email: null, active: true,
}
const dayOf = {
  bookingRef: REF, firstName: 'Jordan' as string | null, leg: 'arrival' as 'arrival' | 'departure', townEnd: 'hotel' as 'hotel' | 'port',
  whenLabel: 'Sat, Feb 13, 1:40 PM', dayLabel: 'Today' as 'Today' | 'Tomorrow', pickupLabel: airportLine('NAS'), dropoffLabel: HOTEL,
  flight: 'DL 1234' as string | null, passengers: 2, driverName: driver.name, driverPhone: driver.whatsapp, driverVehicle: 'Toyota HiAce, silver',
  driverPlate: driver.plate, supportEmail: CONTACT_EMAIL,
}
/** The booking a driver update is written from, as the database holds it. */
const rideRow = (over: Record<string, unknown> = {}) => ({
  id: 'abcd1234-6c73-444e-83c6-1f79f15a59d1', booking_type: 'transfer', status: 'paid', email: 'jordan.avery@example.com', first_name: 'Jordan',
  dispatch: { dayof_arrival_sent: '2027-02-13T10:00:00.000Z' },
  booking_items: [{
    hotel: HOTEL, airport: 'NAS', zone: 'NAS:cable-beach', trip_type: 'round_trip', passengers: 2,
    arrival_at: '2027-02-13T13:40:00+00:00', arrival_flight: 'DL1234', departure_at: '2027-02-20T09:15:00+00:00', departure_flight: 'DL1235', ...over,
  }],
})
const LANDING_DAY = Date.parse('2027-02-13T14:00:00Z')
const LEAVING_DAY = Date.parse('2027-02-20T11:00:00Z')
const update = (leg: 'arrival' | 'departure', now: number, over: Record<string, unknown> = {}, about?: Parameters<typeof buildDriverUpdate>[5]) =>
  buildDriverUpdate(rideRow(over) as never, leg, driver, now, true, about).props

const upsellBooking: UpsellBooking = {
  id: 'b1b2c3d4-0000-4000-8000-000000000001', status: 'paid', email: 'taylor.guest@example.com', first_name: 'Taylor', booking_type: 'transfer',
  created_at: '2026-12-01T15:00:00.000Z', special_requests: null,
  booking_items: [{ item_type: 'transfer', hotel: HOTEL, passengers: 2, arrival_at: '2027-02-10T12:20:00Z', departure_at: '2027-02-17T08:00:00Z' }],
}
const upsell = (() => {
  const r = planUpsell(upsellBooking, (upsellSendDueMs(upsellBooking) as number) + 1, { hasTour: false })
  if (!('plan' in r)) throw new Error('email-samples: the upsell sample was skipped')
  return upsellProps(r.plan, { unsubscribeUrl: `${SITE_ORIGIN}/api/trip-tips/unsubscribe?e=x&t=y`, postalAddress: null })
})()

const clip = (over: Partial<ReviewedClip> = {}): ReviewedClip => ({ id: 'c1', experience_id: 202, status: 'approved', admin_notes: null, caption: null, reviewed_at: '2027-02-16T20:00:00Z', ...over })
const cart = {
  bookingRef: REF, currency: 'USD', stopUrl: `${SITE_ORIGIN}/api/cart-reminders/stop?b=abcd1234-6c73-444e-83c6-1f79f15a59d1&t=sig`,
}
const rideCart = [{ title: `Airport transfer to ${HOTEL}`, sub: 'Cable Beach & Baha Mar, from Nassau airport · Round-trip · 2 passengers', price: ROUND.priceUsd }]
const tourCart = [{ title: tour(202).title, sub: 'Nassau · Feb 15, 2027 · 2 guests', price: priceOf(202, 2) }]
const party = { addedBy: 'Jordan' as string | null, supportEmail: CONTACT_EMAIL, stopUrl: PARTY_STOP, bookingRef: REF }
const partyRide = { destination: HOTEL, tripType: 'round_trip' as const, passengers: 3, arrivalAt: ROUND.arrivalAt, arrivalFlight: 'DL 1234', departureAt: ROUND.departureAt, departureFlight: 'DL 1235', airport: 'NAS', zone: 'NAS:cable-beach' }
const review = { bookingRef: REF, reviewUrl: 'https://www.tripadvisor.com/UserReviewEdit-g147416-d00000000', supportEmail: CONTACT_EMAIL, tripDates: 'February 13 to February 20' }
const earned = { what: 'Airport ride, round trip', days: 'Feb 13 to Feb 20', code: 'BEACH5', guestPaid: 'US$50.35', commission: 'US$1.51' }
const earnedTour = { what: tour(202).title, days: 'Feb 15', code: 'BEACH5', guestPaid: 'US$284.05', commission: 'US$8.52' }
const coming = { total: 'US$10.03', sentence: 'All of it is in the payout on March 1.', needsAccount: false }

export interface EmailSample {
  /** The template's file, emails/<template>.tsx. */
  template: string
  /** The template and what is different about this one, for a file name or a failure message. */
  name: string
  /** True for an email only our team or our partner reads. */
  internal?: boolean
  element: React.ReactElement
}

const s = (template: string, variant: string, element: React.ReactElement, internal = false): EmailSample => ({ template, name: variant ? `${template}--${variant}` : template, internal, element })

export const EMAIL_SAMPLES: EmailSample[] = [
  // The ride, booked and on the day.
  s('TransferConfirmed', 'round-trip', createElement(TransferConfirmed, { ...guest, totalPaid: ROUND.priceUsd, transfers: [ROUND] })),
  s('TransferConfirmed', 'to-the-airport-with-a-code', createElement(TransferConfirmed, { ...guest, totalPaid: 25.65, couponCode: WELCOME_CODE, couponDiscount: 1.35, transfers: [HOME_ONLY] })),
  s('TransferConfirmed', 'cruise-port', createElement(TransferConfirmed, { ...guest, firstName: 'Nina', totalPaid: PORT_ROUND.priceUsd, giftApplied: 50, specialRequests: 'Our ship is the Grande Lucaya, all aboard 5:30 PM.', transfers: [PORT_ROUND] })),
  s('TransferConfirmed', 'port-to-the-airport', createElement(TransferConfirmed, { ...guest, totalPaid: PORT_HOME.priceUsd, transfers: [PORT_HOME] })),
  s('TransferDayOf', 'arrival', createElement(TransferDayOf, dayOf)),
  s('TransferDayOf', 'departure-tomorrow', createElement(TransferDayOf, { ...dayOf, leg: 'departure', dayLabel: 'Tomorrow', whenLabel: 'Sat, Feb 20, 9:15 AM', pickupLabel: HOTEL, dropoffLabel: airportLine('NAS'), flight: 'DL 1235' })),
  s('TransferDayOf', 'departure-cruise-port', createElement(TransferDayOf, { ...dayOf, leg: 'departure', townEnd: 'port', whenLabel: 'Sat, Feb 20, 9:15 AM', pickupLabel: PORT, dropoffLabel: airportLine('NAS'), flight: 'DL 1235' })),
  s('TransferDayOf', 'no-driver-yet', createElement(TransferDayOf, { ...dayOf, driverName: null, driverPhone: null, driverVehicle: null, driverPlate: null, flight: null })),
  // The ride home with nobody named to drive yet: it goes a few hours before the pickup all the same.
  s('TransferDayOf', 'no-driver-yet-cruise-port', createElement(TransferDayOf, { ...dayOf, leg: 'departure', townEnd: 'port', whenLabel: 'Sat, Feb 20, 9:15 AM', pickupLabel: PORT, dropoffLabel: airportLine('NAS'), flight: 'DL 1235', driverName: null, driverPhone: null, driverVehicle: null, driverPlate: null })),
  s('TransferDayOf', 'travel-party', createElement(TransferDayOf, { ...dayOf, firstName: null, party: { addedBy: 'Jordan', stopUrl: PARTY_STOP } })),
  s('DriverUpdate', 'arrival', createElement(DriverUpdate, update('arrival', LANDING_DAY))),
  s('DriverUpdate', 'departure', createElement(DriverUpdate, update('departure', LEAVING_DAY))),
  s('DriverUpdate', 'departure-cruise-port', createElement(DriverUpdate, update('departure', LEAVING_DAY, { hotel: PORT, zone: 'NAS:cruise-port' }))),
  s('DriverUpdate', 'new-time', createElement(DriverUpdate, update('departure', LEAVING_DAY, {}, { kind: 'time', fromAt: '2027-02-20T08:45:00+00:00' }))),
  s('DriverUpdate', 'travel-party', createElement(DriverUpdate, driverUpdateForParty(update('arrival', LANDING_DAY), 'Jordan', PARTY_STOP))),
  // The tour, booked.
  s('BookingConfirmed', 'one-tour', createElement(BookingConfirmed, { ...tourGuest, pickup: HOTEL, dropoff: HOTEL, totalPaid: priceOf(201, 3), items: [tourLine(201, 3, '2027-02-15')] })),
  s('BookingConfirmed', 'two-tours-gift-card-and-note', createElement(BookingConfirmed, { ...tourGuest, pickup: PORT, dropoff: PORT, specialRequests: 'Ship: Grande Lucaya. All aboard 5:30 PM.', giftApplied: 100, totalPaid: priceOf(202, 2) + priceOf(203, 2), items: [tourLine(202, 2, '2027-02-15'), tourLine(203, 2, '2027-02-17')] })),
  // The travel party.
  s('TravelPartyTrip', 'ride', createElement(TravelPartyTrip, { ...party, kind: 'transfer', transfers: [partyRide], tours: [], pickup: null })),
  s('TravelPartyTrip', 'ride-from-the-port', createElement(TravelPartyTrip, { ...party, addedBy: null, kind: 'transfer', transfers: [{ ...partyRide, destination: PORT, zone: 'NAS:cruise-port', tripType: 'one_way', arrivalAt: null, arrivalFlight: null }], tours: [], pickup: null })),
  s('TravelPartyTrip', 'tour', createElement(TravelPartyTrip, { ...party, kind: 'tour', transfers: [], tours: [{ title: tour(202).title, destination: 'Nassau', date: '2027-02-15', travelers: 2 }], pickup: HOTEL })),
  s('TravelPartyCancelled', '', createElement(TravelPartyCancelled, { bookingRef: REF, addedBy: 'Jordan', isTransfer: true, lines: [`Airport ride · ${HOTEL} · arrival Sat, Feb 13, departure Sat, Feb 20`], supportEmail: CONTACT_EMAIL })),
  // Carts left behind.
  s('AbandonedCart', 'ride', createElement(AbandonedCart, { ...cart, firstName: 'Jordan', total: ROUND.priceUsd, ctaUrl: `${SITE_ORIGIN}/transfers/checkout`, ctaLabel: 'Finish my booking', kind: 'transfer', items: rideCart })),
  s('AbandonedCart', 'tour', createElement(AbandonedCart, { ...cart, firstName: 'Priya', total: priceOf(202, 2), ctaUrl: `${SITE_ORIGIN}/checkout`, ctaLabel: 'Finish my booking', kind: 'tour', items: tourCart })),
  s('AbandonedCartFollowUp', 'day-3-ride', createElement(AbandonedCartFollowUp, { ...cart, step: 2, firstName: 'Jordan', kind: 'transfer', items: rideCart, total: ROUND.priceUsd, coupon: null, ctaUrl: `${SITE_ORIGIN}/book?ride=grand-hyatt-baha-mar`, ctaLabel: 'Finish my booking', anyDevice: true, arrives: true })),
  s('AbandonedCartFollowUp', 'day-3-ride-home', createElement(AbandonedCartFollowUp, { ...cart, step: 2, firstName: 'Jordan', kind: 'transfer', items: rideCart, total: HOME_ONLY.priceUsd, coupon: null, ctaUrl: `${SITE_ORIGIN}/book?ride=grand-hyatt-baha-mar`, ctaLabel: 'Finish my booking', anyDevice: true, arrives: false })),
  s('AbandonedCartFollowUp', 'day-7-tour', createElement(AbandonedCartFollowUp, { ...cart, step: 3, firstName: 'Priya', kind: 'tour', items: tourCart, total: priceOf(202, 2), coupon: { code: WELCOME_CODE, percent: 5, totalWithCode: priceOf(202, 2) * 0.95 }, ctaUrl: `${SITE_ORIGIN}/book?tour=${getSlug(tour(202))}`, ctaLabel: 'Finish my booking', anyDevice: true, tourTitle: tour(202).title })),
  // Cancelling, and the money that goes back.
  s('BookingCancelled', 'tour', createElement(BookingCancelled, { bookingRef: REF, firstName: 'Priya', totalPaid: 180, refundAmount: 162, adminCharge: 18, currency: 'USD', items: ITEMS })),
  s('BookingCancelled', 'ride-split-with-a-gift-card', createElement(BookingCancelled, { bookingRef: REF, firstName: 'Jordan', totalPaid: 53, refundAmount: 47.7, adminCharge: 5.3, cashRefund: 27.7, giftRefund: 20, currency: 'USD', isTransfer: true, items: RIDE_ITEMS })),
  s('RefundRequested', '', createElement(RefundRequested, { bookingRef: REF, firstName: 'Priya', totalPaid: 180, refundAmount: 162, adminCharge: 18, currency: 'USD' })),
  s('RefundDeclined', '', createElement(RefundDeclined, { bookingRef: REF, firstName: 'Priya', reason: 'The 48-hour window had closed when we got your request.' })),
  // After the trip.
  s('ReviewRequest', 'ride', createElement(ReviewRequest, { ...review, firstName: 'Jordan', isTransfer: true, legs: 'both', tripLabel: HOTEL })),
  s('ReviewRequest', 'tour-travel-party', createElement(ReviewRequest, { ...review, firstName: null, isTransfer: false, tripLabel: tour(202).title, tourWords: `the ${tour(202).title}`, tripDates: 'February 15', party: { addedBy: 'Priya', stopUrl: PARTY_STOP } })),
  // The offer of a tour.
  s('TourUpsell', '', createElement(TourUpsell, upsell)),
  // Gift cards.
  s('GiftCardDelivered', '', createElement(GiftCardDelivered, { code: 'MAPL-7K4Q-P2XR', amount: 150, currency: 'USD', recipientName: 'Ana', senderName: 'Jordan', message: 'Happy birthday. Go and see the flamingos.', expiresAt: '2028-12-20T00:00:00.000Z' })),
  s('GiftCardReceipt', '', createElement(GiftCardReceipt, { code: 'MAPL-7K4Q-P2XR', amount: 150, currency: 'USD', recipientName: 'Ana', recipientEmail: 'ana@example.com', expiresAt: '2028-12-20T00:00:00.000Z' })),
  // Writing to us.
  s('ContactAutoReply', '', createElement(ContactAutoReply, { firstName: 'Sarah' })),
  s('PriceRequestAutoReply', '', createElement(PriceRequestAutoReply, { hotel: 'Villa Serena, Love Beach', tripType: 'round_trip', passengers: 5 })),
  s('TourPriceRequestReply', '', createElement(TourPriceRequestReply, { tour: tour(201).title, place: 'Valentines Resort, Harbour Island', guests: 4 })),
  s('ContactMessage', '', createElement(ContactMessage, { name: 'Sarah Lee', email: 'sarah@example.com', subject: 'Question', message: 'Do you pick up at the cruise port?\nWe are four.', submittedAt: '2026-12-20T17:00:00Z', origin: SITE_ORIGIN, autoReply: true }), true),
  // Clips and comments.
  s('VideoSubmitted', '', createElement(VideoSubmitted, { firstName: 'Nina', experienceTitle: tour(202).title, experienceId: 202 })),
  s('ClipReviewDigest', 'live-and-unlocked', createElement(ClipReviewDigest, { firstName: 'Nina', ...buildClipDigest([clip()], 5, { code: 'MAPL-AB12-5', percent: 5, expiresAt: '2028-02-16T20:00:00Z' }, SITE_ORIGIN) })),
  s('ClipReviewDigest', 'one-live-one-not', createElement(ClipReviewDigest, { firstName: 'Nina', ...buildClipDigest([clip({ id: 'a' }), clip({ id: 'b', experience_id: 201, status: 'rejected', admin_notes: 'Filmed sideways' })], 1, null, SITE_ORIGIN) })),
  s('RewardUnlocked', '', createElement(RewardUnlocked, { firstName: 'Nina', code: 'MAPL-AB12-5', percent: 5, expiresAt: '2028-02-16T20:00:00Z', milestone: 5 })),
  // The welcome popup's code (lib/welcome-lead-server).
  s('WelcomeCode', '', createElement(WelcomeCode, { code: WELCOME_CODE, percent: WELCOME_PERCENT })),
  s('MentionNotification', '', createElement(MentionNotification, {
    authorLabel: '@cara.lee', tourTitle: tour(202).title, destination: 'Nassau',
    parts: [{ kind: 'mention', text: '@Ana', isYou: true }, { kind: 'text', text: ' the flamingos walk right past you' }],
    commentUrl: `${SITE_ORIGIN}/experience/${getSlug(tour(202))}?comment=x`, stopUrl: `${SITE_ORIGIN}/api/mentions/unsubscribe?u=x&t=y`,
  })),
  // Signing in.
  ...(Object.keys(AUTH_EMAILS) as AuthEmailKind[]).map((kind) => s('AuthEmail', kind, createElement(AuthEmail, { kind }))),
  // Referral partners.
  s('ReferralInvite', '', createElement(ReferralInvite, { firstName: 'Ann', email: 'ann@example.com', discountPercent: '5%', commissionPercent: '3%', pageUrl: REFERRALS, supportEmail: CONTACT_EMAIL })),
  s('ReferralPayoutAccount', '', createElement(ReferralPayoutAccount, { firstName: 'Ann', kind: 'changed', last4: '4567', holder: 'Ann Lee', previousLast4: '1111', startsText: 'Sunday, February 21', pageUrl: REFERRALS, supportEmail: CONTACT_EMAIL })),
  s('ReferralNews', '', createElement(ReferralNews, {
    firstName: 'Ann', headline: 'A guest booked with your code', coming, pageUrl: REFERRALS, supportEmail: CONTACT_EMAIL, preheader: 'You earn US$1.51 once the trip has happened.',
    lines: [{ kind: 'booked', ...earned, sentence: 'You earn US$1.51 once the trip has happened, in the payout on March 1.', struck: false }, { kind: 'not_counted', ...earnedTour, sentence: 'Cancelled or refunded, so not earned.', struck: true }],
  })),
  s('ReferralStatement', '', createElement(ReferralStatement, {
    firstName: 'Ann', monthLabel: 'February', bookings: 2, commission: 'US$10.03', paidInMonth: 'US$0', sentToday: 'US$10.03', coming: null, pageUrl: REFERRALS, supportEmail: CONTACT_EMAIL, preheader: '2 bookings with your codes in February.',
    lines: [{ ...earned, sentence: 'Paid on March 1.', struck: false }, { ...earnedTour, sentence: 'Paid on March 1.', struck: false }],
  })),
  s('ReferralPaid', '', createElement(ReferralPaid, { firstName: 'Ann', amount: 'US$10.03', last4: '4567', lines: [earned, earnedTour], pageUrl: REFERRALS, supportEmail: CONTACT_EMAIL })),
  // Our team and our partner.
  s('TransferOperatorAlert', '', createElement(TransferOperatorAlert, { ...operator, totalPaid: ROUND.priceUsd, specialRequests: 'Two golf bags.', transfers: [ROUND, HOME_ONLY] }), true),
  s('OperatorBookingAlert', '', createElement(OperatorBookingAlert, { ...operator, pickup: HOTEL, dropoff: PORT, pickupTime: '09:30', specialRequests: 'One of us walks with a cane.', totalPaid: priceOf(202, 2), items: [tourLine(202, 2, '2027-02-15')] }), true),
  s('OperatorCancellationAlert', '', createElement(OperatorCancellationAlert, { ...operator, totalPaid: 53, refundAmount: 47.7, adminCharge: 5.3, isTransfer: true, source: 'self-serve', items: RIDE_ITEMS }), true),
  s('OperatorRefundApproval', '', createElement(OperatorRefundApproval, { ...operator, bookingId: 'abcd1234-6c73-444e-83c6-1f79f15a59d1', totalPaid: 53, refundAmount: 47.7, adminCharge: 5.3, isTransfer: true, serviceStartsAt: '2027-02-13T18:40:00.000Z', items: RIDE_ITEMS }), true),
  s('OpsAlert', '', createElement(OpsAlert, { title: 'Paid bookings stuck in pending', body: 'Stripe shows these payments as succeeded, but the booking rows still say pending.', lines: [`${REF} · booking abcd1234 · pi_1 · created 2026-12-20`] }), true),
  s('NewClipAlert', '', createElement(NewClipAlert, { tour: tour(202).title, name: 'Nina Hall', email: 'nina@example.com', caption: 'They march right past you', clipId: 'c1', posterUrl: null, durationSeconds: 14 }), true),
  s('DriverPaid', '', createElement(DriverPaid, { driverName: 'Marcus', bookingRef: REF, guestName: 'Jordan Avery', half: 'first', amount: '$22.00', totalForTrip: '$44.00', tripLabel: `Nassau airport (NAS) to ${HOTEL}`, whenLabel: 'Sat, Feb 13, 1:40 PM', passengers: 2 }), true),
  s('TourPaid', '', createElement(TourPaid, { payeeName: 'Marcus', bookingRef: REF, guestName: 'Priya Shah', amount: '$250.00', tours: [{ title: tour(202).title, dayLabel: 'Monday, February 15', guests: 2 }], pickup: HOTEL }), true),
]
