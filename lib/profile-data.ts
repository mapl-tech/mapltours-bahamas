/**
 * Pure derivations for the profile page.
 *
 * Everything here is deterministic and testable without React, Supabase or a
 * browser: how bookings split into upcoming and past, which of them is next,
 * what a guest has done with us, and how each value is written out. The view
 * only wires hooks to these.
 *
 * Three of these functions exist because the inline versions they replace
 * were wrong in ways a guest could see. Each is called out at its definition.
 */
import { AIRPORTS, AIRPORT_CODES, type AirportCode } from './airports'
import { localDateKey } from './local-time'
import { experiences, placeLabel } from './experiences'

export interface ProfileBookingItem {
  title: string
  destination: string
  travelers: number
  /** "YYYY-MM-DD", or null when a transfer carried neither leg time. */
  date: string | null
  /** 0 for airport transfers: /api/profile/bookings stamps them that way. */
  experience_id: number
  /* Transfers only, from the widened route. */
  hotel?: string | null
  tripType?: string | null
  arrivalAt?: string | null
  arrivalFlight?: string | null
  departureAt?: string | null
  departureFlight?: string | null
}

/** Released by the route on the operator's schedule, never ahead of it. */
export interface ProfileDriver {
  name: string
  vehicle: string | null
  plate: string | null
  /** Null until the operator has sent the customer their confirmation. */
  phone: string | null
}

export interface ProfileBooking {
  id: string
  /** "MAPL-XXXXXXXX", stamped by the route. */
  ref?: string
  kind?: 'tour' | 'transfer'
  created_at: string
  paid_at: string | null
  status: string
  refund_state: string
  refund_amount: number | null
  total_paid: number
  gift_card_amount?: number | null
  stripe_payment_id?: string | null
  driver?: ProfileDriver | null
  booking_items: ProfileBookingItem[]
}

/** The reference a guest quotes to support. Same shape both confirm pages print. */
export function bookingRef(id: string): string {
  return 'MAPL-' + id.slice(0, 8).toUpperCase()
}

/** Airport transfers arrive with experience_id 0; the catalog starts at 1. */
export function isTransfer(item: ProfileBookingItem): boolean {
  return !experiences.some((e) => e.id === item.experience_id)
}

/**
 * The photo for a booked item, or null when there is honestly no photo.
 *
 * Never the first tour's photo as a stand-in: an airport transfer
 * (experience_id 0) would then show a tour the guest did not buy, which tells
 * them something false about what they did. Null here means the view draws a
 * transfer card instead of guessing.
 */
export function itemImage(item: ProfileBookingItem): string | null {
  return experiences.find((e) => e.id === item.experience_id)?.image ?? null
}

/**
 * Where a booked tour runs, the place and its island from one source: the
 * catalogue, while the tour is in it. The place stored with an old booking
 * beside the catalogue's new island could name two places at once. Otherwise
 * the place stored with the booking.
 */
export function itemPlace(item: ProfileBookingItem): string | null {
  const exp = experiences.find((e) => e.id === item.experience_id)
  return exp ? placeLabel(exp) : item.destination || null
}

/** The island a tour is on (the catalogue's `parish`), or null for a transfer. */
export function itemParish(item: ProfileBookingItem): string | null {
  return experiences.find((e) => e.id === item.experience_id)?.parish ?? null
}

/** The soonest date on a booking, or null when it carries none. */
export function earliestDate(b: ProfileBooking): string | null {
  const dates = b.booking_items.map((i) => i.date).filter((d): d is string => !!d)
  return dates.length ? dates.reduce((a, d) => (d < a ? d : a)) : null
}

/** The latest date on a booking, or null when it carries none. */
export function latestDate(b: ProfileBooking): string | null {
  const dates = b.booking_items.map((i) => i.date).filter((d): d is string => !!d)
  return dates.length ? dates.reduce((a, d) => (d > a ? d : a)) : null
}

/**
 * Split bookings into what is still coming and what is done.
 *
 * The version this replaces used `some(i => i.date >= today)` for upcoming
 * and `every(i => i.date < today)` for past. Both comparisons are false when
 * date is null, because relational comparison coerces null to 0 and the date
 * string to NaN, so a booking with no resolvable date matched NEITHER filter
 * and disappeared from the page completely, taking its cancel button with it.
 * A transfer whose legs are both absent produces exactly that row.
 *
 * Anything undated is treated as upcoming. An undated booking is far more
 * likely to be one we have not run yet than one already traveled, and the
 * failure modes are not symmetrical: showing a finished trip under "upcoming"
 * is untidy, while hiding a live one loses the guest their cancel button.
 */
export function splitBookings(bookings: ProfileBooking[], today: string): {
  upcoming: ProfileBooking[]
  past: ProfileBooking[]
} {
  const upcoming: ProfileBooking[] = []
  const past: ProfileBooking[] = []
  for (const b of bookings) {
    const last = latestDate(b)
    if (last === null || last >= today) upcoming.push(b)
    else past.push(b)
  }
  upcoming.sort((a, c) => (earliestDate(a) ?? '9999').localeCompare(earliestDate(c) ?? '9999'))
  past.sort((a, c) => (latestDate(c) ?? '').localeCompare(latestDate(a) ?? ''))
  return { upcoming, past }
}

/** A booking still owed to the guest: not refunded, so it still counts. */
export function isLive(b: ProfileBooking): boolean {
  return b.status !== 'refunded'
}

export interface NextTrip {
  booking: ProfileBooking
  item: ProfileBookingItem
  date: string
  daysAway: number
}

/**
 * The single next thing happening to this guest, for the top of the page.
 * Refunded bookings are skipped: nobody is coming to pick them up.
 */
export function nextTrip(bookings: ProfileBooking[], today: string): NextTrip | null {
  let best: NextTrip | null = null
  for (const booking of bookings) {
    if (!isLive(booking)) continue
    for (const item of booking.booking_items) {
      if (!item.date || item.date < today) continue
      if (!best || item.date < best.date) {
        best = { booking, item, date: item.date, daysAway: daysBetween(today, item.date) }
      }
    }
  }
  return best
}

/** Whole days from one "YYYY-MM-DD" to another, zone-free. */
export function daysBetween(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`)
  const b = Date.parse(`${to}T00:00:00Z`)
  if (Number.isNaN(a) || Number.isNaN(b)) return 0
  return Math.round((b - a) / 86_400_000)
}

/** "Today", "Tomorrow", "In 6 days", "In 3 weeks". */
export function countdownLabel(daysAway: number): string {
  if (daysAway <= 0) return 'Today'
  if (daysAway === 1) return 'Tomorrow'
  if (daysAway < 14) return `In ${daysAway} days`
  if (daysAway < 60) {
    const weeks = Math.round(daysAway / 7)
    return `In ${weeks} weeks`
  }
  const months = Math.round(daysAway / 30)
  return `In ${months} months`
}

export interface ProfileStats {
  /** Bookings whose last date has passed, refunds excluded. */
  trips: number
  /** Distinct tours booked, refunds excluded. */
  tours: number
  /** Airport transfers booked, refunds excluded. */
  transfers: number
}

/**
 * The counters under the guest's name. A tour booked twice is one tour, and a
 * ride is never counted as one: its destination is a hotel's name, which a
 * count of places would take for somewhere the guest toured.
 */
export function profileStats(bookings: ProfileBooking[], today: string): ProfileStats {
  const live = bookings.filter(isLive)
  const tours = new Set<number>()
  let transfers = 0
  for (const b of live) {
    for (const item of b.booking_items) {
      if (isTransfer(item)) { transfers += 1; continue }
      tours.add(item.experience_id)
    }
  }
  const trips = live.filter((b) => {
    const last = latestDate(b)
    return last !== null && last < today
  }).length
  return { trips, tours: tours.size, transfers }
}

const tripCount = (n: number) => `${n} ${n === 1 ? 'trip' : 'trips'}`

/**
 * The headings over the two lists. A cancelled booking stays in its list, marked Cancelled, and is counted in
 * neither heading: "1 more coming up" over a ride that was refunded tells the guest a driver is still coming.
 */
export function otherTripsHeading(others: ProfileBooking[]): { kicker: string; title: string } {
  const live = others.filter(isLive).length
  return live > 0
    ? { kicker: 'Also booked', title: `${live} more coming up` }
    : { kicker: 'Your bookings', title: `${others.length} cancelled ${others.length === 1 ? 'trip' : 'trips'}` }
}
export function pastTripsHeading(past: ProfileBooking[]): string {
  const taken = past.filter(isLive).length
  return taken > 0 ? `${tripCount(taken)} behind you` : 'Your trip record'
}

/** "Fri, Oct 17" from "2026-10-17", zone-free so the day never shifts. */
export function formatTripDate(day: string | null): string {
  if (!day) return 'Date to be confirmed'
  const m = day.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return day
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12))
  return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
}

/** "October 17, 2026" from "2026-10-17", zone-free. */
export function formatLongDate(day: string | null): string {
  if (!day) return 'Date to be confirmed'
  const m = day.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return day
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12))
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}

/** Today in The Bahamas as "YYYY-MM-DD" (lib/local-time). */
export function todayLocal(now: Date = new Date()): string {
  return localDateKey(now.getTime())
}

/** "1 guest" / "3 guests". */
export function guestLabel(n: number): string {
  return `${n} ${n === 1 ? 'guest' : 'guests'}`
}

/**
 * A booking the page cannot file as upcoming or past.
 *
 * A row with no line items at all has nothing to read a tour or a day from.
 * It is rare, and it means something went wrong at checkout, so it is
 * surfaced with the reference rather than hidden or guessed at.
 */
export function isUnfiled(b: ProfileBooking): boolean {
  return b.booking_items.length === 0
}

/** "10:35 AM" from "2026-10-17T10:35:00", zone-free. */
export function formatLegTime(value: string | null | undefined): string | null {
  if (!value) return null
  const m = value.match(/T(\d{2}):(\d{2})/)
  if (!m) return null
  const hh = Number(m[1])
  const mm = m[2]
  const suffix = hh >= 12 ? 'PM' : 'AM'
  const h12 = hh % 12 === 0 ? 12 : hh % 12
  return `${h12}:${mm} ${suffix}`
}

export interface TransferLeg {
  kind: 'arrival' | 'departure'
  label: string
  date: string
  time: string | null
  flight: string | null
}

/**
 * The legs of a transfer, in travel order, for display.
 *
 * Only legs the booking actually stored are returned, so a one way never
 * invents the leg it does not have. That mirrors planTransferLegs on the
 * server, where a stray leg was a real defect worth a guard.
 */
export function transferLegs(item: ProfileBookingItem): TransferLeg[] {
  const legs: TransferLeg[] = []
  if (item.arrivalAt) {
    legs.push({
      kind: 'arrival',
      label: 'Airport pickup',
      date: item.arrivalAt.slice(0, 10),
      time: formatLegTime(item.arrivalAt),
      flight: item.arrivalFlight ?? null,
    })
  }
  if (item.departureAt) {
    legs.push({
      kind: 'departure',
      // Not "Hotel pickup": the ride may start at a villa or the cruise port, and this row does not say which.
      label: 'Pickup for your flight home',
      date: item.departureAt.slice(0, 10),
      time: formatLegTime(item.departureAt),
      flight: item.departureFlight ?? null,
    })
  }
  return legs
}

/**
 * "Nassau airport" is what a guest recognises; NAS is airline jargon. Only the airport on the card
 * (lib/airports) is spelled out: any other code in a stored title is left as it was written.
 */
const AIRPORT_CODE_IN_TITLE = new RegExp(`\\b(${AIRPORT_CODES.join('|')})\\b`, 'g')
export function readableTitle(item: ProfileBookingItem): string {
  return item.title.replace(AIRPORT_CODE_IN_TITLE, (code) => `${AIRPORTS[code as AirportCode].city} airport`)
}

/**
 * What was paid, struck through once it has been refunded. To the cent when there are cents: a code makes them, and
 * "$125" beside an emailed receipt for $125.40 reads as a mistake. What became of a cancellation is the
 * card's own line (ProfileView CancelBooking), said once.
 */
export function paymentLabel(b: ProfileBooking): { amount: string; struck: boolean } {
  const paid = Number(b.total_paid)
  return { amount: `$${Number.isInteger(paid) ? paid : paid.toFixed(2)}`, struck: b.status === 'refunded' }
}
