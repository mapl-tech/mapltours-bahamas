/**
 * This site's connector: the tools a remote AI assistant (Meta's Muse, ChatGPT,
 * Claude, Gemini, Perplexity, Copilot...) gets from /mcp.
 *
 * One source of truth with the in-browser WebMCP tools (lib/webmcp-tools):
 *   - The five read tools ARE the WebMCP tools: same code, same prices
 *     (buildQuote / tourPrice, which checkout also uses), same answers.
 *   - The two booking tools run the WebMCP booking tools' own validation
 *     unchanged, capturing the validated ride or tour (capture.ts) and
 *     returning a /book link built from it (booking-link.ts). A remote booking
 *     can never accept a ride the in-browser path refuses.
 *   - book_and_pay_transfer (agent-pay.ts) is listed only when agent payments
 *     are switched on AND the assistant's directory allows payment tools:
 *     Claude's directory bans tools that move money, and ChatGPT's requires
 *     checkout on the merchant's own site.
 *
 * Nothing here writes to the database, sends email or touches Stripe except
 * book_and_pay_transfer, which goes through the real checkout route.
 */
import { extraGuestWords, INCLUDED_WORDS, MAX_TRANSFER_PASSENGERS } from '../airport-transfers'
import { TRANSFER_FAQS } from '../airport-transfers-content'
import { MIN_LEAD_TIME_HOURS } from '../booking-window'
import { experiences, getSlug } from '../experiences'
import { PAYMENT_METHODS } from '../payment-methods'
import { CANCELLATION_SUMMARY } from '../refund-pricing'
import { BRAND, CONTACT_EMAIL, HOME_CITY, SITE_HOST, TIME_LABEL } from '../region'
import { isTourPaused, pauseNotice, pausedLine } from '../tour-pause'
import { NOT_SOLD_PLACES, NO_AIRPORT_RIDE, PICKUP_RULE, hotelOnlySentences, resolveDestination, toursExtraGuestUsd, toursPickupWords } from '../webmcp-tools'
import { bookingLink, MAX_TOUR_GUESTS, type Handoff, type Via } from './booking-link'
import { bookAndPayTransfer, PAY_TOOL_NAME, payToolDefinition, type AgentPayDeps } from './agent-pay'
import { capturingTools, rideHandoff, toolNamed, validateRide } from './capture'

export interface ConnectorAnnotations {
  title: string
  readOnlyHint: boolean
  destructiveHint: boolean
  idempotentHint: boolean
  openWorldHint: boolean
}

export interface ConnectorTool {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: ConnectorAnnotations
  execute: (input: Record<string, unknown>) => Promise<Record<string, unknown>>
}

export interface ConnectorContext {
  /** Absolute origin for links (lib/region SITE_ORIGIN). */
  origin: string
  /** Which assistant this endpoint was added to (/mcp?via=...). */
  via: Via
  now?: () => Date
  /** Present only when agent payments are switched on (AGENT_PAYMENTS_ENABLED=1). */
  pay?: AgentPayDeps | null
  /** The caller's IP, passed to the checkout route's own rate limit. */
  ip?: string
  /** When the HTTP request arrived (ms), for the payment tool's time budget. */
  startedAt?: number
}

/**
 * Bumped when the tool list or a tool's contract changes; reported in serverInfo, and the same in mcp/server.json,
 * which the MCP Registry publishes (lib/agent/registry-key says how). Not published yet.
 */
export const CONNECTOR_VERSION = '1.0.0'

/** Directories whose rules forbid payment tools. */
export const NO_PAY_VIAS: ReadonlySet<Via> = new Set<Via>(['claude', 'chatgpt'])

const READ_TOOLS: ReadonlyArray<[string, string]> = [
  ['find_transfer_destination', 'Find a hotel or villa'],
  ['get_transfer_quote', 'Price an airport ride'],
  ['check_transfer_timing', 'Check pickup timing'],
  ['list_tours', 'List tours'],
  ['get_tour', 'Tour details and price'],
]

// .short, as every site surface: .lead alone says "free" and leaves out the
// admin charge. .detail says when the booking stops being refundable, which
// Muse's policies want stated before a traveler commits to pay.
const CANCELLATION = { summary: CANCELLATION_SUMMARY.short, detail: CANCELLATION_SUMMARY.detail }

/**
 * What is not booked online, and why, for get_booking_terms: each paused tour with its reason and the tour on sale
 * instead (lib/tour-pause PAUSE_NOTICE), then what goes to email and what is not sold at all.
 */
const NOT_SOLD: string[] = [
  ...experiences.filter((e) => isTourPaused(e.id)).map((e) => {
    const n = pauseNotice(e.id)
    const instead = n ? experiences.find((x) => x.id === n.instead && !isTourPaused(x.id)) : undefined
    return `${pausedLine(e.title)}${n ? ` ${n.reason}` : ''}${instead ? ` Offer the ${instead.title} (${getSlug(instead)}) instead.` : ''}`
  }),
  `Another island of The Bahamas (Exuma, Eleuthera or Grand Bahama, for example) or a cay with no road: our drivers work on New Providence and Paradise Island only, so the traveler asks by email at ${CONTACT_EMAIL}.`,
  ...NOT_SOLD_PLACES.map((p) => p.line),
  `${NO_AIRPORT_RIDE} The traveler asks by email at ${CONTACT_EMAIL}.`,
  `A ride for ${MAX_TRANSFER_PASSENGERS + 1} or more and a tour for ${MAX_TOUR_GUESTS + 1} or more are quoted by email at ${CONTACT_EMAIL}.`,
  'Shared shuttles and group tours with strangers: every ride and every tour is for one party alone.',
]

/**
 * Where the tours on sale pick up, for get_booking_terms, from each tour's own pickup line (lib/tour-facts
 * toursPickupPhrase), then each that starts at a hotel or villa only with its catalogue reason: never "every tour picks
 * up at the airport or the port", which the ride to the dolphins does not.
 */
const TOUR_PICKUP = `${toursPickupWords().replace(/^pickup at your\b/, "Pickup and drop-off at the traveler's").replace(/\bof them\b/, 'of the tours')}, plus what get_tour lists as included.${hotelOnlySentences().map((s) => ` ${s}`).join('')}`

/** What each guest past a tour's group adds, from the prices checkout charges, said once while every tour on sale agrees. */
const TOUR_EXTRA = toursExtraGuestUsd()

/** The rides answer about luggage, as the rides page gives it (lib/airport-transfers-content): what is included, and what the driver charges on the day. */
const LUGGAGE = TRANSFER_FAQS.find((f) => f.q === 'How much luggage can we bring?')?.a ?? `Ask about luggage at ${CONTACT_EMAIL}.`

const readOnly = (title: string): ConnectorAnnotations => ({ title, readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false })

export function buildConnectorTools(ctx: ConnectorContext): ConnectorTool[] {
  const now = ctx.now ?? (() => new Date())
  const origin = ctx.origin.replace(/\/$/, '')
  const base = capturingTools(origin, now).tools
  const payOn = !!ctx.pay && !NO_PAY_VIAS.has(ctx.via)

  const read = Object.fromEntries(
    READ_TOOLS.map(([name, title]) => {
      const t = toolNamed(base, name)
      const tool: ConnectorTool = { name, title, description: t.description, inputSchema: t.inputSchema, annotations: readOnly(title), execute: t.execute }
      return [name, tool]
    }),
  ) as Record<string, ConnectorTool>

  // Every quote carries a link that books exactly that ride: the traveler
  // taps once and lands on checkout with the hotel, trip and party set (and
  // adds flights there). start_transfer_booking still makes the fuller link.
  const quoteTool = read.get_transfer_quote
  read.get_transfer_quote = {
    ...quoteTool,
    execute: async (input) => {
      const r = await quoteTool.execute(input)
      if (typeof r.error === 'string' || typeof r.priceUsd !== 'number') return r
      const d = resolveDestination(input.destination, input.airport)
      if (!('dest' in d)) return r
      const tripType = r.tripType === 'one_way' ? 'one_way' : 'round_trip'
      const h: Handoff = { kind: 'ride', destinationId: d.dest.id, tripType, passengers: Number(r.passengers), fromAirport: r.direction !== 'hotel_to_airport' }
      return { ...r, cancellation: CANCELLATION, bookingUrl: bookingLink(origin, h, ctx.via, 'get_transfer_quote') }
    },
  }

  const browserRide = toolNamed(base, 'start_transfer_booking')
  const start_transfer_booking: ConnectorTool = {
    name: 'start_transfer_booking',
    title: 'Get a booking link for a ride',
    description:
      `Make a booking link for an airport transfer. It opens checkout with the ride, flights and times set; the traveler adds name, email and phone and pays there, ${PAYMENT_METHODS}. Books and charges nothing by itself. A one-way needs direction: airport_to_hotel takes arrival_at and arrival_flight; hotel_to_airport takes departure_at (or departure_flight_at) and departure_flight. Confirm the ride and its price (get_transfer_quote) first.`,
    inputSchema: browserRide.inputSchema,
    annotations: readOnly('Get a booking link for a ride'),
    execute: async (input) => {
      const { result, captured } = await validateRide(input, origin, now)
      if (typeof result.error === 'string') return result
      const h = rideHandoff(captured)
      if (!h) return { error: 'The ride could not be prepared. Check the hotel, trip type and passengers.' }
      return {
        status: 'booking_link_ready',
        bookingUrl: bookingLink(origin, h, ctx.via, 'start_transfer_booking'),
        ride: result.ride,
        prefilled: result.prefilled,
        ...(result.departurePickupSet ? { departurePickupSet: result.departurePickupSet } : {}),
        ...(result.warning ? { warning: result.warning } : {}),
        cancellation: CANCELLATION,
        nextStep: payOn
          ? `Give the traveler bookingUrl with the price and the cancellation terms. On that page they add contact details and pay; nothing is charged until they do. If they would rather you pay for them with a Stripe shared payment token, use ${PAY_TOOL_NAME} instead.`
          : 'Give the traveler bookingUrl with the price and the cancellation terms. On that page they add contact details and pay; nothing is charged until they do.',
      }
    },
  }

  const browserTour = toolNamed(base, 'start_tour_booking')
  const tourSchema = browserTour.inputSchema as Record<string, unknown>
  const start_tour_booking: ConnectorTool = {
    name: 'start_tour_booking',
    title: 'Get a booking link for a tour',
    description: `Make a ${SITE_HOST} booking link for a tour on a date for a party size. The traveler opens it and lands on checkout with the tour, date and guests filled in; they add contact details, accept the activity waiver and pay there. Books and charges nothing by itself. Needs ${MIN_LEAD_TIME_HOURS} hours' notice; get_tour gives the earliest date and the exact price. Confirm tour, date, guests and price with the traveler first.`,
    // The date is required here: without one, checkout would open on a
    // default day the traveler never chose.
    inputSchema: { ...tourSchema, required: ['tour', 'guests', 'date'] },
    annotations: readOnly('Get a booking link for a tour'),
    execute: async (input) => {
      if (typeof input.date !== 'string' || !input.date.trim()) {
        return { error: `date is required, "YYYY-MM-DD" (${HOME_CITY}). get_tour gives the earliest bookable date.` }
      }
      const { tools, captured } = capturingTools(origin, now)
      const result = await toolNamed(tools, 'start_tour_booking').execute(input)
      if (typeof result.error === 'string') return result
      const t = captured.tour
      if (!t || !t.slug || !t.date) return { error: 'The tour could not be prepared. Check the tour, date and guests.' }
      const h: Handoff = { kind: 'tour', slug: t.slug, guests: t.guests, date: t.date, ...(t.pickupHotel ? { pickupHotel: t.pickupHotel } : {}) }
      return {
        status: 'booking_link_ready',
        bookingUrl: bookingLink(origin, h, ctx.via, 'start_tour_booking'),
        tour: result.tour,
        priceForParty: result.priceForParty,
        ...(typeof result.note === 'string' ? { note: result.note } : {}),
        ...(t.pickupHotel ? { pickupHotel: t.pickupHotel } : {}),
        date: t.date,
        cancellation: CANCELLATION,
        nextStep: 'Give the traveler bookingUrl with the price and the cancellation terms. On that page they confirm the pickup, add contact details, accept the activity waiver and pay; nothing is charged until they do.',
      }
    },
  }

  const get_booking_terms: ConnectorTool = {
    name: 'get_booking_terms',
    title: 'Booking terms',
    description:
      `What a ${BRAND} booking includes and the rules that apply: all-in pricing, notice needed, flight tracking, luggage, what is not sold, cancellation and refunds, payment methods and contact. Tell the traveler the cancellation terms before they book. Read-only.`,
    inputSchema: { type: 'object', properties: {} },
    annotations: readOnly('Booking terms'),
    execute: async () => ({
      rides: {
        pricing: `One all-in fare for ${INCLUDED_WORDS}; each extra guest, up to ${MAX_TRANSFER_PASSENGERS} in all, adds ${extraGuestWords('one_way')} one way or ${extraGuestWords('round_trip')} to a round trip (get_transfer_quote gives the exact price); ${MAX_TRANSFER_PASSENGERS + 1} or more are quoted by email at ${CONTACT_EMAIL}. Nothing is added at checkout.`,
        includes: [
          'a private car or van and its driver, for one party alone',
          "the driver waits at arrivals with the traveler's name",
          'flight tracking, so a late landing moves the pickup at no extra charge',
          'any bridge toll',
          "the driver's name, vehicle, plate and WhatsApp number, emailed before pickup",
        ],
        luggage: LUGGAGE,
        notice: `${MIN_LEAD_TIME_HOURS} hours' notice for every pickup, in ${TIME_LABEL}`,
        flightHome: PICKUP_RULE,
      },
      tours: {
        pricing: TOUR_EXTRA
          ? `Each tour has one price for the group it covers, and each guest after that adds ${TOUR_EXTRA}, up to ${MAX_TOUR_GUESTS} in all; get_tour gives the exact total for a party.`
          : `Each tour has one price for the group it covers; get_tour gives what each guest after that adds, up to ${MAX_TOUR_GUESTS} in all, and the exact total for a party.`,
        private: "Every tour is private: the traveler's group only, with its own driver and vehicle.",
        includes: `${TOUR_PICKUP} Entry fees and meals are paid on the day.`,
        notice: `${MIN_LEAD_TIME_HOURS} hours' notice, counted from midnight ${TIME_LABEL}`,
        waiver: 'Every tour needs the activity waiver, which the traveler accepts on the checkout page.',
      },
      notSold: NOT_SOLD,
      cancellation: CANCELLATION,
      payment: `Paid in US dollars when booking, ${PAYMENT_METHODS}. Stripe processes the payment.`,
      currency: 'USD',
      contact: CONTACT_EMAIL,
      terms: `${origin}/terms`,
      privacy: `${origin}/privacy`,
    }),
  }

  const tools: ConnectorTool[] = [
    read.find_transfer_destination,
    read.get_transfer_quote,
    read.check_transfer_timing,
    start_transfer_booking,
    read.list_tours,
    read.get_tour,
    start_tour_booking,
    get_booking_terms,
  ]
  if (payOn && ctx.pay) {
    const deps = ctx.pay
    const def = payToolDefinition(browserRide)
    tools.push({ ...def, execute: (input) => bookAndPayTransfer(input, { deps, origin, via: ctx.via, ip: ctx.ip ?? '', now, ...(ctx.startedAt ? { startedAt: ctx.startedAt } : {}) }) })
  }
  return tools
}

/** Bounds the tools enforce, for the /connect page and the tests. */
export const LIMITS = { maxPassengers: MAX_TRANSFER_PASSENGERS, maxTourGuests: MAX_TOUR_GUESTS }
