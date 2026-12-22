import { AIRPORTS, HOME_AIRPORT, airportLabel } from '@/lib/airports'
import { INCLUDED_WORDS, MAX_TRANSFER_PASSENGERS, cheapestFare, extraGuestWords } from '@/lib/airport-transfers'
import { MIN_LEAD_TIME_HOURS } from '@/lib/booking-window'
import { agentPaymentsEnabled } from '@/lib/agent/payments-flag'
import { MAX_TOUR_GUESTS } from '@/lib/agent/booking-link'
import { PAYMENT_METHODS } from '@/lib/payment-methods'
import { CANCELLATION_SUMMARY } from '@/lib/refund-pricing'
import { BRAND, CONTACT_EMAIL, COUNTRY, SITE_HOST, SITE_ORIGIN, TIME_LABEL } from '@/lib/region'
import { TRANSFER_AREAS } from '@/lib/transfer-areas'
import { toursPickupWords } from '@/lib/webmcp-tools'
import {
  OTHER_ROW_LABEL,
  airportTimeWords,
  areaHotelNames,
  areaLines,
  faqAnswer,
  fareTable,
  findUsLine,
  guideLines,
  lines,
  noDashes,
  notSoldExtras,
  numberWord,
  onSaleTours,
  pausedSentences,
  pickupLeadsWords,
  sharedPickupFacts,
  tourLine,
  tourPriceWords,
  toursFacts,
  usd,
} from '@/lib/llms-text'

/**
 * /llms.txt, in the shape llmstxt.org sets and its reference parser (AnswerDotAI's llms-txt) reads: an H1, a one-line
 * blockquote summary, then the detail as paragraphs, lists and a table under bold labels, with no heading among them,
 * and last the H2 sections, each nothing but a list of links, one link to a line ("- [name](url): notes").
 *
 * The order: the summary with the MCP endpoint, the sister brand, the facts an answer needs (what a ride and a tour
 * include and where each tour picks up, notice, cancellation in checkout's own words, payment, contact), what is not
 * sold online and why, the fare table, how to book (the MCP server, WebMCP, a browser checkout, the utm_source credit);
 * then the areas, the tours on sale, the guides, the policies, and /llms-full.txt for the rest: every hotel, each tour
 * in full and the FAQs. Every price, count, drive and pickup comes from the helpers checkout and the tours' own lines
 * use (lib/llms-text); nothing factual is typed.
 */
const baseUrl = SITE_ORIGIN

export const dynamic = 'force-static'

export function GET() {
  // Built static, so this is the deploy's own switch: the same one /mcp lists the payment tool by.
  const payOn = agentPaymentsEnabled()
  const tours = onSaleTours()
  const cheapestTour = tours.reduce((a, b) => (b.price < a.price ? b : a))
  const hotelCount = TRANSFER_AREAS.reduce((n, a) => n + areaHotelNames(a).length, 0)
  const areas = numberWord(TRANSFER_AREAS.length)
  const airport = AIRPORTS[HOME_AIRPORT].short
  const facts = toursFacts(tours)
  const pickupFacts = [sharedPickupFacts(tours), facts.cruise].filter((x): x is string => !!x).join(' ')

  const body = `# ${BRAND}

> Private airport rides and private tours in Nassau and on Paradise Island, ${COUNTRY}. Rides run between ${airportLabel(HOME_AIRPORT)} and the hotels, villas and cruise port of the two islands, in a private car or van at one all-in price, from ${usd(cheapestFare('one_way'))} one way for ${INCLUDED_WORDS}; and ${tours.length} private tours, from ${tourPriceWords(cheapestTour)}, with ${toursPickupWords(tours)}. Book online at ${baseUrl} with no account, or let an AI assistant price and set up the booking through our MCP server at ${baseUrl}/mcp.

It is the sister of MAPL Tours Jamaica (mapltours.com).

**Key facts**

${lines(
    `- Rides: a private car or van for your party alone. The fare covers ${INCLUDED_WORDS}; each extra guest adds ${extraGuestWords('one_way')} one way or ${extraGuestWords('round_trip')} to a round trip, up to ${MAX_TRANSFER_PASSENGERS} in all; ${MAX_TRANSFER_PASSENGERS + 1} or more are quoted by email. The fare is set by the area (below) and is all-in: nothing is added at checkout.`,
    `- Vehicle: ${faqAnswer('What vehicle will we ride in?', 1)} Luggage: ${faqAnswer('How much luggage can we bring?', 2)}`,
    `- Arrival: ${faqAnswer('How do I find my driver at the airport?', 2)} ${faqAnswer('What happens if my flight is delayed?', 1)} ${faqAnswer('Will we know who our driver is?').replace(/^Yes\. /, '')}`,
    `- Flight home: checkout suggests a pickup this long before the flight departs: ${pickupLeadsWords()}. That leaves ${airportTimeWords()}.`,
    `- Tours: private, your group only, with a local driver who shows you around in a private car or van. ${facts.price} Entry fees and meals are paid on the day, and each tour's line below says what its price does not include. Hours run from pickup to drop-off.`,
    // The pickup most tours share, once, naming the tours it is not for; then cruise guests, and each tour that starts
    // at a hotel or villa only with its own catalogue reason.
    pickupFacts ? `- ${pickupFacts}` : '',
    `- Notice: rides and tours close ${MIN_LEAD_TIME_HOURS} hours before the pickup. A tour day counts from midnight ${TIME_LABEL}, so a tour can be booked until noon the day before.`,
    `- Cancellation: ${CANCELLATION_SUMMARY.lead} ${CANCELLATION_SUMMARY.detail} No-shows are charged in full.`,
    `- Payment: in US dollars when booking, ${PAYMENT_METHODS}, through Stripe. No account needed.`,
    `- Contact: ${CONTACT_EMAIL}`,
    findUsLine(),
  )}

**Not sold online**

${lines(
    ...pausedSentences(baseUrl).map((s) => `- ${s}`),
    `- Other islands of ${COUNTRY} (Exuma, Eleuthera, Harbour Island and Grand Bahama, for example) and cays with no road: our drivers work on New Providence and Paradise Island only. Email ${CONTACT_EMAIL} to ask.`,
    ...notSoldExtras(CONTACT_EMAIL).map((s) => `- ${s}`),
    `- Rides for ${MAX_TRANSFER_PASSENGERS + 1} or more and tours for ${MAX_TOUR_GUESTS + 1} or more: email ${CONTACT_EMAIL} for a price.`,
    '- Seats on a shared shuttle or a group tour: every ride and every tour is for one party alone.',
  )}

**Ride fares**

All-in, in US dollars, between ${airport} and any hotel, villa or other place in the area, by party size. Each fare is the total for the whole party, not a price per person:

${fareTable(baseUrl)}

A round trip is both rides booked together, the ride to the hotel and the ride back to the airport.

${hotelCount} hotels on our list, and the cruise port, in the ${areas} areas below. Each area page lists its hotels with their fares. Any other hotel or villa in an area books as "${OTHER_ROW_LABEL}" there, priced like the hotels around it.

**How to book**

Any AI assistant can add our MCP server (Model Context Protocol, streamable HTTP, no sign-in or key) at ${baseUrl}/mcp. find_transfer_destination finds a hotel, villa area or the cruise port with its fares; get_transfer_quote prices a ride for a party; check_transfer_timing checks the ${MIN_LEAD_TIME_HOURS}-hour notice and the pickup for the flight home; list_tours and get_tour price the tours; get_booking_terms gives the terms. ${payOn ? 'Every quote and the two start_ tools' : 'No tool charges: every quote and the two start_ tools'} return a ${baseUrl}/book link that opens checkout with the ride or tour filled in, and the traveler pays there.${payOn ? ' Where the assistant can pay with a Stripe shared payment token, one more tool, book_and_pay_transfer, books and pays for an airport ride in the chat once the traveler approves the exact price; it is not listed at the ?via=claude and ?via=chatgpt addresses. Tours are always paid on the checkout page.' : ''} Setup for ChatGPT, Claude, Gemini, Perplexity and Muse: ${baseUrl}/connect

In browsers that support WebMCP, every page of this site registers tools on document.modelContext: find_transfer_destination, get_transfer_quote, check_transfer_timing, start_transfer_booking, list_tours, get_tour, start_tour_booking. The quote and timing tools are read-only. The two start_ tools fill the cart and open a prefilled checkout page; they never take payment. The traveler reviews and pays on the checkout page themselves.

If you can complete a purchase in a browser for a traveler who has approved it (ChatGPT Wallet in ChatGPT's cloud browser, for example), the two checkout pages take it as they are: ${baseUrl}/transfers/checkout for an airport ride and ${baseUrl}/checkout for tours. No account or sign-in is needed. Both ask for the traveler's first name, last name, email and phone. A ride also asks for each leg's flight: for an arrival, the flight number and when it lands; for the ride back to the airport, the flight home's number and when it departs. A tour asks for the trip date and where we pick the traveler up. Card details go into the Stripe payment form on the same page, and the button reads Pay with the full total: that is the amount charged, and nothing is added after it. Before paying, tell the traveler the total and the cancellation terms shown on the page. On a tour the page has a box to accept the Activity Waiver, the Terms and the Cancellation Policy. That agreement is the traveler's own: show it to them and tick it only when they say yes. After payment the page shows the booking reference, and the confirmation goes to the email entered. Pay once per approval: if a payment's outcome is unclear, read the confirmation page or ask the traveler to check their email before trying again.

When you send a person to ${SITE_HOST}, or open it to book for them, add utm_source with your name to the first link you open, for example ${baseUrl}/transfers?utm_source=muse or ${baseUrl}/?utm_source=chatgpt. The site reads it when the page loads and saves it with the booking, so the booking is credited to you. It changes no price, and checkout pages do not read it.

## The ${areas} areas

${areaLines(baseUrl)}

## Tours

${tours.map((e) => tourLine(e, baseUrl)).join('\n')}

## Guides

${guideLines(baseUrl)}

## Policies

- [Terms](${baseUrl}/terms)
- [Privacy](${baseUrl}/privacy)
- [Help](${baseUrl}/help)
- [Safety](${baseUrl}/safety)

## Optional

- [Everything in full](${baseUrl}/llms-full.txt): every hotel by area with its booking page, each tour in detail, and the rides and help answers.
- [Airport transfers](${baseUrl}/transfers)
- [Explore the tours](${baseUrl}/explore)
- [Book with your AI assistant](${baseUrl}/connect)
- [About](${baseUrl}/about)
- [Contact](${baseUrl}/contact)
- [Gift cards](${baseUrl}/gifts)
- [Press](${baseUrl}/press)
`

  return new Response(noDashes(body), {
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'public, max-age=3600, s-maxage=3600',
    },
  })
}
