/**
 * Shared FAQ + review copy for the transfers flow. Lives in its own file so
 * the server-side /transfers page can import the FAQ array for FAQPage
 * JSON-LD alongside the client-side TransfersView component that renders it.
 */

import { AIRPORT_TIME_MIN, MIN_LEAD_TIME_HOURS, MIN_PICKUP_LEAD_MIN, leadHoursText } from './booking-window'
import { INCLUDED_WORDS, MAX_TRANSFER_PASSENGERS, ZONES, extraGuestWords, zonePickupLeadMin, type TransferZone } from './airport-transfers'
import { airportLabel, HOME_AIRPORT } from './airports'
import { CONTACT_EMAIL } from './region'
import { ADMIN_CHARGE_PERCENT } from './refund-pricing'

/**
 * Bags, as our partner's page gives them (docs/partners/jermaine-site.json `luggage`, held to it by jermaine-sheet.spec):
 * two carry-on pieces per guest included, then a set fee for each piece beyond that and for a golf bag, paid to the
 * driver on the day. Typed here, not imported: the partner's record names him, and this file ships to the browser.
 */
export const BAG_FEES = { includedPieces: 2, eachExtraPiece: 2, golfBag: 1.75 } as const
const bagUsd = (n: number) => (Number.isInteger(n) ? `$${n}` : `$${n.toFixed(2)}`)
/** "Two carry-on pieces per guest are included. Each piece beyond that is $2, and a golf bag $1.75, paid to your driver on the day." */
export const BAGS_SENTENCE = `Two carry-on pieces per guest are included. Each piece beyond that is ${bagUsd(BAG_FEES.eachExtraPiece)}, and a golf bag ${bagUsd(BAG_FEES.golfBag)}, paid to your driver on the day.`

const listAnd = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

/**
 * The checkout's suggested hotel pickup before the flight home, in words, read from the zones (lib/airport-transfers
 * zonePickupLeadMin): "3½ hours before the flight from most hotels, and 3 hours 45 minutes from Paradise Island".
 */
const PICKUP_LEADS = (() => {
  const byLead = new Map<number, string[]>()
  for (const z of Object.keys(ZONES) as TransferZone[]) {
    const lead = zonePickupLeadMin(z)
    if (lead <= MIN_PICKUP_LEAD_MIN) continue
    byLead.set(lead, [...(byLead.get(lead) ?? []), ZONES[z].label])
  }
  const far = Array.from(byLead.entries()).sort((a, b) => a[0] - b[0]).map(([lead, areas]) => `${leadHoursText(lead)} from ${listAnd(areas)}`)
  const most = `${leadHoursText(MIN_PICKUP_LEAD_MIN)} before the flight from most hotels`
  if (!far.length) return `${leadHoursText(MIN_PICKUP_LEAD_MIN)} before the flight`
  // Groups apart by semicolons throughout, as each group can hold its own "and".
  return far.length === 1 ? `${most}, and ${far[0]}` : `${most}; ${far.slice(0, -1).join('; ')}; and ${far[far.length - 1]}`
})()


/**
 * Guest reviews shown on the transfers page.
 *
 * EMPTY, and it must stay empty until these are real. This array previously
 * held three invented five-star reviews attributed to invented people, which
 * is unlawful in MAPL's main markets (FTC Act s5, Canada's Competition Act,
 * the UK DMCC Act 2024) quite apart from being untrue. The section renders
 * nothing at all when this is empty, which is the honest state for a business
 * whose real review count is currently zero.
 *
 * Add entries here ONLY by copying what a real guest actually wrote, with
 * their permission.
 */
export interface TransferFaq {
  q: string
  a: string
}

export const TRANSFER_FAQS: TransferFaq[] = [
  {
    q: 'What does the price cover?',
    a: `A private vehicle for your party alone, your driver and any bridge toll, for ${INCLUDED_WORDS}. Each extra guest adds ${extraGuestWords('one_way')} to a one-way ride, up to ${MAX_TRANSFER_PASSENGERS} of you, and the page shows your own price as soon as you choose. It is all-in: nothing is added at checkout. Groups of ${MAX_TRANSFER_PASSENGERS + 1} or more get a price by email.`,
  },
  {
    q: 'What vehicle will we ride in?',
    a: 'A private car or van from our partner\'s licensed taxis, sized to your party and reserved for you alone. You never share it with other passengers, and it is never a shuttle or a coach.',
  },
  {
    q: 'How much luggage can we bring?',
    // His words: two carry-on pieces, then a fee a piece (a suitcase is a piece beyond them). Not "a suitcase and a
    // carry-on each", which neither he nor the government's rule (two pieces of hand baggage) says.
    a: `${BAGS_SENTENCE} Bringing more than usual? Say so under "Anything we should know?" at checkout, so the vehicle fits.`,
  },
  {
    q: 'We are traveling with a baby or young children. Do you have car seats?',
    // Not a promise of a seat: nobody has confirmed the drivers carry them (docs/partners/jermaine-site.json questions).
    a: 'Tell us each child\'s age and weight under "Anything we should know?" at checkout, and we will confirm by email, before your ride, whether your driver can bring the right seat. Children under three travel free, so leave them out of the passenger count.',
  },
  {
    q: 'Who drives us?',
    a: 'Our local partner in Nassau, with licensed taxi drivers who know the island, the same team that runs our tours. The vehicle may not carry our name, so look for yours.',
  },
  {
    q: 'Will we know who our driver is?',
    a: 'Yes. Before your pickup we send your driver\'s name, the vehicle and its registration plate, and how to reach them.',
  },
  {
    q: 'What happens if my flight is delayed?',
    a: 'We follow your flight, and if you land late your driver waits, at no extra charge. If your flight is cancelled or you miss it, tell us before your planned landing time and we will move your pickup; a ride nobody was told about is a no-show.',
  },
  {
    q: 'How do I find my driver at the airport?',
    a: `At ${airportLabel(HOME_AIRPORT)}, go through immigration, collect your bags, clear customs and walk out through the arrivals doors. Your driver will be waiting there with your name. If you do not see them within ten minutes, contact us using the details in your confirmation email.`,
  },
  {
    q: 'How do we set the pickup for our flight home?',
    a: `You choose it at checkout. Enter the time your flight home departs and we suggest a hotel pickup that leaves time for the drive and ${leadHoursText(AIRPORT_TIME_MIN)} at the airport, because flights to the United States clear US customs in Nassau before you board: ${PICKUP_LEADS}. You can change it. Be checked out and in the lobby at that time.`,
  },
  {
    q: 'How late can I book?',
    a: `Online booking closes ${MIN_LEAD_TIME_HOURS} hours before your pickup: for the ride to your hotel, that is when your flight lands. Need a ride sooner than that? Email ${CONTACT_EMAIL} with your flight number, hotel and party size, and we will tell you whether a driver is free.`,
  },
  {
    q: 'Can I pay in cash?',
    a: 'Payment is taken online up front via Stripe, in US dollars, which the Bahamian dollar equals one for one. That is how we keep the pricing transparent and how you get a real receipt. A cash tip is up to you: around 15% is usual in Nassau.',
  },
  {
    q: 'My hotel or villa is not on the list. Can you still take us?',
    a: 'Yes. Choose "Other hotel or villa" in its area: it is priced like the hotels around it. Tell us the address under "Anything we should know?" at checkout. For somewhere on New Providence outside the areas we list, email us your dates and the address and we will send a price.',
  },
  {
    q: 'What is your cancellation policy?',
    a: 'Flexible cancellation within 48 hours of booking. Request it from your Profile page or by replying to your confirmation email, and we review it before refunding, with a refund of the amount paid less an administration charge equivalent to ' + ADMIN_CHARGE_PERCENT + ' of the total amount of fees paid plus taxes (if applicable). Changes to your pickup run on the same 48-hour window, just contact us. After that window the fare is non-refundable, your driver is already booked and is turning down other trips. No-shows are charged in full.',
  },
]
