/**
 * Help Center FAQ content. Lives in a plain module (no 'use client') so both
 * the client accordion and the server-rendered FAQPage structured data read
 * the same source and can never drift apart.
 */

import { TRANSFER_FAQS } from './airport-transfers-content'
import { experiences, singleExperiences } from './experiences'
import { ADMIN_CHARGE_PERCENT } from './refund-pricing'
import { BRAND, CONTACT_EMAIL, COUNTRY, GOOGLE_SIGN_IN_CLIENT_ID } from './region'
import { MAX_TOUR_GUESTS, cruiseLine, hotelOnlyTours, toursExtraGuestUsd, toursPickupPhrase } from './tour-facts'

/**
 * The tours on sale that start at a hotel or villa only, never at the airport or the cruise port, each named with the
 * catalogue's own reason (its cruise line, lib/tour-facts cruiseLine): "The Ride to the Dolphins and Back is the
 * exception: Dolphin Encounters asks cruise guests to book through their ship, so this ride starts at a hotel or villa."
 * Empty while every tour starts at both, or none does (toursPickupPhrase then says it all). For the sentences that say
 * where the tours pick up (here, and on /about), so none of them speaks for a tour it is not true of.
 */
const hotelOnly = hotelOnlyTours()
export const HOTEL_ONLY_SENTENCE = hotelOnly.length && hotelOnly.length < singleExperiences.length
  ? hotelOnly.map((e) => {
    const why = (cruiseLine(e) ?? '').replace(/^Coming in on a cruise ship\?\s*/i, '').trim()
    return `The ${e.title} is ${hotelOnly.length === 1 ? 'the' : 'an'} exception: ${why || 'it starts at a hotel or villa only.'}`
  }).join(' ')
  : ''
/** " The Ride to the Dolphins and Back is the exception: ...", or nothing: to follow a sentence in place. */
const hotelOnlyAfter = HOTEL_ONLY_SENTENCE ? ` ${HOTEL_ONLY_SENTENCE}` : ''

/** "5 or 7": the party sizes one price covers on the tours priced for the group, read from the rate cards. */
const groupLimits = Array.from(new Set(experiences.filter((e) => e.pricing.mode === 'group').map((e) => e.pricing.tierMax))).sort((a, b) => a - b)
export const GROUP_PARTY_LIMITS = groupLimits.length > 1
  ? `${groupLimits.slice(0, -1).join(', ')} or ${groupLimits[groupLimits.length - 1]}`
  : groupLimits.length === 1 ? String(groupLimits[0]) : ''
const everyTourIsForTheGroup = experiences.length > 0 && experiences.every((e) => e.pricing.mode === 'group')
/** How tours are priced, worked out from the rate cards, so it says only what is still true. */
export const TOUR_PRICING_SENTENCE = everyTourIsForTheGroup
  // The figure, worked from the price rule checkout charges (lib/tour-facts), never "a little".
  ? `A tour has one price for your whole group, up to ${GROUP_PARTY_LIMITS} guests${groupLimits.length > 1 ? ' depending on the tour' : ''}${toursExtraGuestUsd() ? `, and each guest past that adds ${toursExtraGuestUsd()}, up to ${MAX_TOUR_GUESTS} in all` : ''}.`
  : GROUP_PARTY_LIMITS
    ? `Some tours are priced for up to ${GROUP_PARTY_LIMITS} guests together, with a per-person rate for a larger party; the rest are priced per person.`
    : 'Every tour is priced per person.'

export interface HelpFaq {
  q: string
  a: string
}

export interface HelpCategory {
  id: string
  label: string
  faqs: HelpFaq[]
  /**
   * The page whose FAQPage markup already carries these answers. Google wants
   * a repeated question marked up once, so /help shows them but leaves them
   * out of its own structured data.
   */
  markedUpOn?: string
}

export const HELP_CATEGORIES: HelpCategory[] = [
  {
    id: 'booking',
    label: 'Booking',
    faqs: [
      {
        q: 'How do I book an experience?',
        a: 'Browse experiences on the homepage or Explore page. Tap "Add to Trip" on any experience, then head to checkout. You\'ll choose your date, your number of guests and where we pick you up, then pay securely through Stripe. You do not need an account.',
      },
      {
        q: 'Can I book for a group?',
        a: `Yes. ${TOUR_PRICING_SENTENCE} Set your guest count at checkout and the total updates. Every tour is private: your group only, with your own driver and vehicle. For a large group, email us and we will send you a price.`,
      },
      {
        q: 'How far in advance should I book?',
        a: 'Bookings close 12 hours before an experience or pickup begins, and experience days are counted from midnight in Nassau, so a tour can be booked until noon the day before. Book earlier where you can, especially from December to April, when the weather is at its best.',
      },
      {
        q: 'Can I modify my booking after checkout?',
        a: 'Changes run on the same window as cancellations: within 48 hours of booking, and before the experience has started. Contact our support team with the date or guest count you need and we\'ll sort it out with your driver. Once that 48-hour window closes the booking is locked in, the same point at which it stops being refundable.',
      },
    ],
  },
  {
    // The /transfers page's own answers, so the two can never disagree.
    id: 'transfers',
    label: 'Airport Transfers',
    faqs: TRANSFER_FAQS,
    markedUpOn: '/transfers',
  },
  {
    id: 'cancellations',
    label: 'Cancellations & Refunds',
    faqs: [
      {
        q: 'Can I cancel my booking?',
        a: 'Yes, within 48 hours of booking. Request the cancellation from your Profile page, where we quote you the exact refund before you confirm, and our team reviews it. Your booking stays confirmed until we approve the request. Refunds are the amount you paid less an administration charge equivalent to ' + ADMIN_CHARGE_PERCENT + ' of the total amount of fees paid plus taxes (if applicable). After the 48-hour window bookings are non-refundable, a booking whose experience has already started can no longer be refunded, and no-shows are charged in full.',
      },
      {
        q: `What if ${BRAND} has to cancel my booking?`,
        a: 'If we have to cancel, you receive a full refund with no administration charge, or you can choose to rebook at no additional cost. We\'ll notify you as soon as we know and help arrange an alternative experience if you prefer.',
      },
      {
        q: 'How long do refunds take to process?',
        a: 'Once your request is approved we send the refund to Stripe straight away, usually within 24 hours of the request. It then typically appears in your account within 5-10 business days, depending on your bank or card issuer.',
      },
    ],
  },
  {
    id: 'experience',
    label: 'Your Experience',
    faqs: [
      {
        q: 'What should I bring?',
        a: `Each tour lists what to bring on its page. Generally: comfortable shoes, sunscreen, a hat, some water, and a card or cash for entry fees, lunch and crafts. US and Bahamian dollars are worth the same and both are taken everywhere. We confirm your pickup time with you before the day, and anything you are unsure about goes to ${CONTACT_EMAIL}.`,
      },
      {
        // Where the tours pick up is worked out from their pickup lines (lib/tour-facts), never typed: the ride to the
        // dolphins starts at a hotel or villa only, so "every tour" stops at what every tour does.
        q: 'Is transportation included?',
        a: `Yes. Every tour picks you up and brings you back in a private car or van, just your group and your driver. Our tours come with ${toursPickupPhrase()}.${hotelOnlyAfter} Airport rides are private too: just your party, from the airport to your door. Either way the transport is in the price you see, with nothing to arrange on the day.`,
      },
      {
        q: 'Are entry fees and lunch included?',
        a: 'No. A tour\'s price covers your driver, the vehicle and the time. Entry to places that charge it, such as Ardastra Gardens or Fort Charlotte, and lunch at the Fish Fry are paid there, so you choose what you do and what you eat. Each tour\'s page lists what is included and what is not.',
      },
      {
        q: 'We are coming on a cruise ship. How does the pickup work?',
        a: `Your driver picks you up at the Nassau Cruise Port, on Bay Street in the middle of town, and brings you back there.${hotelOnlyAfter} Put your ship and its all-aboard time in the note at checkout, and your driver plans the day around it. Ships do change their hours in port: if yours does, tell us and we will move your pickup.`,
      },
      {
        q: 'What happens if it rains?',
        a: COUNTRY + ' gets short tropical showers, mostly from May to October, and most tours run rain or shine. If severe weather forces a cancellation, we reschedule you at no cost, to another day or another experience of the same value. A full refund is issued only where no reschedule works, for example if you are leaving the country before the next available date.',
      },
      {
        q: 'Are experiences suitable for children?',
        a: `Yes. Every tour is private, so it goes at your family's pace, and nothing on it is strenuous: the Queen's Staircase is 65 steps, and you can see it from the bottom. Tell us each child's age and weight in the note at checkout, and we will confirm by email whether your driver can bring the right seat. When in doubt, email ${CONTACT_EMAIL} with your children's ages and we'll confirm for you.`,
      },
    ],
  },
  {
    id: 'payments',
    label: 'Payments & Pricing',
    faqs: [
      {
        q: 'What currencies and payment methods do you accept?',
        a: 'We accept all major credit and debit cards, and Apple Pay, Google Pay or Link where your device offers them. Prices are in US dollars and your card is charged in US dollars. To see approximate amounts in your own currency while you browse, use the currency switcher: in the header on a computer, in the menu on a phone.',
      },
      {
        q: 'Is my payment information secure?',
        a: 'Completely. All payments are processed through Stripe, a PCI Level 1 certified payment processor, the highest security standard in the industry. We never store your card details.',
      },
    ],
  },
  {
    id: 'account',
    label: 'Your Account',
    faqs: [
      {
        q: 'How do I create an account?',
        a: `You do not need an account to book: checkout only asks for your name, email and phone. An account keeps your trips in one place. Sign up with ${GOOGLE_SIGN_IN_CLIENT_ID ? 'Google or ' : ''}your email address in under 30 seconds, and bookings made with that email appear in your profile once the address is verified.`,
      },
      {
        q: 'Can I update my personal information?',
        a: 'Yes. Head to your Profile page where you can edit your name, email, phone number, and location. Changes save instantly.',
      },
      {
        q: 'How do I delete my account?',
        a: `Write to ${CONTACT_EMAIL} with your request. We'll process it within 48 hours and delete all your personal data in accordance with our privacy policy.`,
      },
    ],
  },
]
