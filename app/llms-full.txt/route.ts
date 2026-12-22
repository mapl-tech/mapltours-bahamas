import { AIRPORTS, HOME_AIRPORT, airportLabel } from '@/lib/airports'
import { INCLUDED_WORDS, MAX_TRANSFER_PASSENGERS, cheapestFare, extraGuestWords } from '@/lib/airport-transfers'
import { TRANSFER_FAQS } from '@/lib/airport-transfers-content'
import { MAX_TOUR_GUESTS } from '@/lib/agent/booking-link'
import { MIN_LEAD_TIME_HOURS } from '@/lib/booking-window'
import { HELP_CATEGORIES } from '@/lib/help-faqs'
import { PAYMENT_METHODS } from '@/lib/payment-methods'
import { CANCELLATION_SUMMARY } from '@/lib/refund-pricing'
import { BRAND, CONTACT_EMAIL, COUNTRY, SITE_ORIGIN, TIME_LABEL } from '@/lib/region'
import { TRANSFER_AREAS, areaName, areaPath } from '@/lib/transfer-areas'
import {
  OTHER_ROW_LABEL,
  airportTimeWords,
  areaFacts,
  areaFareWords,
  areaHotelNames,
  areaHotelRows,
  faqAnswer,
  fareTable,
  findUsLine,
  guideLines,
  lines,
  noDashes,
  notSoldExtras,
  numberWord,
  onePricePerArea,
  onSaleTours,
  pausedSentences,
  pickupLeadsWords,
  tourBlock,
  toursFacts,
  usd,
} from '@/lib/llms-text'

/**
 * /llms-full.txt: everything /llms.txt points to, in one file for an assistant that wants it all: the ride rules and
 * fares, every hotel on the card by area with its booking page, each tour on sale in full with where it picks up (the
 * ride to the dolphins starts at a hotel or villa only), what is not sold online, the rides answers from /transfers,
 * the help answers from /help, and the guides. Built from the same helpers as llms.txt and checkout (lib/llms-text), so
 * the two files and the pages agree. A full text, not a list of links: its H2 sections hold prose, which the llms.txt
 * format keeps for llms.txt alone.
 */
const baseUrl = SITE_ORIGIN

export const dynamic = 'force-static'

export function GET() {
  const tours = onSaleTours()
  const areas = numberWord(TRANSFER_AREAS.length)
  const hotelCount = TRANSFER_AREAS.reduce((n, a) => n + areaHotelNames(a).length, 0)
  const oneFare = onePricePerArea()
  const facts = toursFacts(tours)
  const faq = (items: { q: string; a: string }[]) => items.map((f) => `### ${f.q}\n\n${f.a}`).join('\n\n')

  const body = `# ${BRAND}: everything in full

> Private airport rides and private tours in Nassau and on Paradise Island, ${COUNTRY}, booked and paid online at ${baseUrl}, or through an AI assistant with the MCP server at ${baseUrl}/mcp. This is the long form of ${baseUrl}/llms.txt.

## Ride rules

- One all-in price for a private car or van between ${airportLabel(HOME_AIRPORT)} and the hotel, villa or cruise port, either way: from ${usd(cheapestFare('one_way'))} one way for ${INCLUDED_WORDS}. The fare is set by the area${oneFare ? ', the same for every hotel and villa in it' : ', and a hotel with its own fare says so in its line below'}.
- The fare covers ${INCLUDED_WORDS}. Each extra guest adds ${extraGuestWords('one_way')} one way or ${extraGuestWords('round_trip')} to a round trip, up to ${MAX_TRANSFER_PASSENGERS} in all. ${MAX_TRANSFER_PASSENGERS + 1} or more are quoted by email at ${CONTACT_EMAIL}.
- A round trip is the ride to the hotel and the ride back to the airport, booked together.
- Every ride includes the driver waiting at arrivals with your name, flight tracking (a late landing moves the pickup at no extra charge), any bridge toll, and an email before the pickup with the driver's name, the vehicle, its plate and how to reach them. Nothing is added at checkout.
- Luggage: ${faqAnswer('How much luggage can we bring?', 2)}
- For the flight home, checkout suggests a pickup this long before the flight departs: ${pickupLeadsWords()}. That leaves ${airportTimeWords()}.
- Booking closes ${MIN_LEAD_TIME_HOURS} hours before the pickup, on ${TIME_LABEL}. Sooner than that, email ${CONTACT_EMAIL}.
- Our drivers work on New Providence and Paradise Island only. A place on another island (Exuma, Eleuthera or Grand Bahama, for example), or on a cay with no road, cannot be booked online: email ${CONTACT_EMAIL} to ask.

## Ride fares

All-in, in US dollars, between ${AIRPORTS[HOME_AIRPORT].short} and any hotel, villa or other place in the area, by party size:

${fareTable(baseUrl)}

## Hotels by area

${hotelCount} hotels on our list and the cruise port, in ${areas} areas. Each line is one place and its booking page${oneFare ? ', at its area\'s fares in the table above' : `, with its fare for ${INCLUDED_WORDS}`}. A hotel or villa that is not listed books as "${OTHER_ROW_LABEL}" in its area, priced like the hotels around it.

${TRANSFER_AREAS.map((a) => `### [${areaName(a)}](${baseUrl}${areaPath(a)})\n\n${areaFacts(a)} For ${INCLUDED_WORDS}: ${areaFareWords(a)}.\n\n${areaHotelRows(a, baseUrl)}`).join('\n\n')}

## Tours on sale

${tours.length} private tours: your group only, with a local driver in a private car or van, picked up and brought back. ${facts.pickup}${facts.cruise ? ` ${facts.cruise}` : ''} Booking closes ${MIN_LEAD_TIME_HOURS} hours before the tour day starts (midnight ${TIME_LABEL}), so a tour can be booked until noon the day before; tours are booked online for 1 to ${MAX_TOUR_GUESTS} guests. Every total below is all-in, the price checkout charges.

${tours.map((e) => tourBlock(e, baseUrl)).join('\n\n')}

## Not sold online

${lines(
    ...pausedSentences(baseUrl).map((s) => `- ${s}`),
    `- Rides for ${MAX_TRANSFER_PASSENGERS + 1} or more passengers, tours for ${MAX_TOUR_GUESTS + 1} or more guests, and anywhere off New Providence and Paradise Island: email ${CONTACT_EMAIL}.`,
    ...notSoldExtras(CONTACT_EMAIL).map((s) => `- ${s}`),
    '- Seats on a shared shuttle or a group tour: every ride and every tour is for one party alone.',
  )}

## Booking terms

${lines(
    `- Cancellation: ${CANCELLATION_SUMMARY.lead} ${CANCELLATION_SUMMARY.detail} No-shows are charged in full.`,
    `- Payment: in US dollars when booking, ${PAYMENT_METHODS}, through Stripe. No account is needed.`,
    `- Contact: ${CONTACT_EMAIL}`,
    findUsLine(),
    `- [Terms](${baseUrl}/terms) and [Privacy](${baseUrl}/privacy)`,
  )}

## Airport transfer answers (from ${baseUrl}/transfers)

${faq(TRANSFER_FAQS)}

## Help answers (from ${baseUrl}/help)

${HELP_CATEGORIES.filter((c) => !c.markedUpOn).map((c) => `### ${c.label}\n\n${c.faqs.map((f) => `**${f.q}** ${f.a}`).join('\n\n')}`).join('\n\n')}

## Guides

${guideLines(baseUrl)}
`

  return new Response(noDashes(body), {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=3600, s-maxage=3600',
    },
  })
}
