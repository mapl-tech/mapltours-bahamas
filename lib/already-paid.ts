import 'server-only'
import type { NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { requestHoldsBooking } from './confirm-proof-server'
import { normalizeGiftCode } from './gift-cards'
import { readTwice } from './read-twice'
import { isUuid } from './uuid'

/**
 * One trip is paid for once (Dec 17 2026).
 *
 * A checkout page names the booking it was last given (`supersedeBookingId`) on every POST for a changed order, and on
 * the one it sends when Stripe says the intent it holds is already settled (components/checkout/one-page/intent-session
 * payableIntent). Both checkout routes looked that booking up among PENDING and DECLINED rows only. So a guest whose
 * card was charged while their phone lost Stripe's answer, who tapped Pay again a few seconds later, was charged twice:
 * the webhook had marked the booking paid, the route no longer saw it, and it minted a second intent for the same trip.
 * Reproduced in a browser on both checkouts before this was written.
 *
 * A page that has paid leaves for the confirmation and never asks again, so a page that asks while naming a paid booking
 * of its own is one that never heard it was paid. The answer is that booking's confirmation, whatever the order now says.
 */

type Kind = 'tour' | 'transfer'

export type NamedBooking =
  /** Paid, and this guest's: send them to its confirmation. */
  | { state: 'paid'; bookingId: string }
  /** No booking named, or one that is not paid, or not theirs: check out as ever. */
  | { state: 'open' }
  /** It could not be read, so it cannot be ruled out: take no money on a guess. */
  | { state: 'unreadable' }

export const PAYMENT_STATE_UNKNOWN = 'Could not confirm your payment state just now. Please try again in a moment.'

const normalised = (email: string | null | undefined) => (email ?? '').trim().toLowerCase()

/**
 * The state of the booking a checkout page names as its own.
 *
 * Theirs means the email matches, the rule the routes' supersede uses, or this browser holds the signed proof it was
 * given with that booking (lib/confirm-proof-server), which survives an email corrected between the two taps. Anyone
 * else naming it is told nothing.
 */
export async function namedBooking(
  supabase: SupabaseClient,
  request: NextRequest,
  named: { id: unknown; kind: Kind; email: string | null | undefined },
): Promise<NamedBooking> {
  if (!isUuid(named.id)) return { state: 'open' }
  const { data, error } = await supabase
    .from('bookings')
    .select('id, email')
    .eq('id', named.id)
    .eq('booking_type', named.kind)
    .eq('status', 'paid')
    .maybeSingle()
  if (error) {
    console.error('[already-paid] the named booking could not be read', { booking: named.id, error: error.message })
    return { state: 'unreadable' }
  }
  if (!data) return { state: 'open' }
  const row = data as { id: string; email: string | null }
  const theirs = (!!normalised(row.email) && normalised(row.email) === normalised(named.email)) || requestHoldsBooking(request, row.id)
  return theirs ? { state: 'paid', bookingId: row.id } : { state: 'open' }
}

/** A booking as an earlier checkout left it (lib/retire-booking ends them). */
export interface EarlierRow { id: string; email: string | null; status: string; stripe_payment_id: string | null }
export const EARLIER_COLUMNS = 'id, email, status, stripe_payment_id'

/** More than anybody taps in a day with no answer. */
const MOST_NAMES = 50

/**
 * The orders this page sent and never had a good answer about, found by the names it gave them (`attempt_id`, migration
 * 049; components/checkout/one-page/intent-session).
 *
 * The page's names are random and nobody else's, so naming one is the proof that it is theirs. One that is paid for is
 * the guest's answer, however long ago and whatever they have changed since; the others are handed back, to be ended
 * before this order takes any money, which gives back the gift card value and the reward they hold.
 *
 * The names are closed before they are looked for (`closed_attempts`). One of those requests may still be at work, for a
 * minute at most, and about to pay for its trip with the gift card; from here on the database refuses it, so what is
 * read next is how each of them ends.
 *
 * It replaced a question the page asked first ("what became of this order?"), which was answered by the gift card and
 * the trip, for ten minutes: past that, after a reload, or when the question itself failed, the trip was sold again, and
 * an unpaid order still on the card left its owner told that the card was used up (found by an independent review, Dec
 * 21 2026).
 */
export async function unheardBookings(supabase: SupabaseClient, asked: { names: unknown; kind: Kind }): Promise<
  { state: 'paid'; bookingId: string; rows: EarlierRow[] } | { state: 'open'; rows: EarlierRow[] } | { state: 'unreadable'; rows: EarlierRow[] }
> {
  const names = (Array.isArray(asked.names) ? asked.names : []).filter(isUuid).slice(-MOST_NAMES)
  if (!names.length) return { state: 'open', rows: [] }
  const { error: openErr } = await readTwice(() => supabase.from('closed_attempts').upsert(names.map((id) => ({ id })), { onConflict: 'id', ignoreDuplicates: true }))
  const { data, error } = openErr
    ? { data: null, error: openErr }
    : await readTwice(() => supabase.from('bookings').select(EARLIER_COLUMNS).in('attempt_id', names).eq('booking_type', asked.kind))
  if (error) {
    console.error('[already-paid] the orders this page never heard about could not be read', { error: error.message })
    return { state: 'unreadable', rows: [] }
  }
  const rows = (data ?? []) as unknown as EarlierRow[]
  const paid = rows.find((r) => r.status === 'paid')
  return paid ? { state: 'paid', bookingId: paid.id, rows } : { state: 'open', rows }
}

/** How long after a gift card settles an order the same order with the same card is taken for a repeat. */
export const GIFT_REPEAT_MIN = 10

/**
 * The booking this very order, gift card code included, was settled by a moment ago.
 *
 * Asked only once a gift card has been refused. A card that covered the whole order settles it inside that one request,
 * and a guest whose phone lost the answer asks again with a card this order has just emptied: they were told it had no
 * balance and shown the card form for the full price of a trip they had paid for. `cartHash` is the route's own, over
 * the email, the items, the dates, the amount and the codes, so only the same order matches. One that cannot be read
 * takes nothing: refused on that guess, the page dropped the code and asked for the whole price of a trip already paid
 * for (Dec 21 2026).
 */
export async function settledByThisGift(supabase: SupabaseClient, order: { cartHash: string; kind: Kind; now?: number }): Promise<NamedBooking> {
  const { data, error } = await readTwice(() => supabase
    .from('bookings')
    .select('id, paid_at')
    .eq('cart_hash', order.cartHash)
    .eq('booking_type', order.kind)
    .eq('status', 'paid')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle())
  if (error) {
    console.error('[already-paid] whether this order was just settled could not be read', { error: error.message })
    return { state: 'unreadable' }
  }
  const row = data as { id: string; paid_at: string | null } | null
  const paidAt = Date.parse(row?.paid_at ?? '')
  return row && Number.isFinite(paidAt) && (order.now ?? Date.now()) - paidAt <= GIFT_REPEAT_MIN * 60_000 ? { state: 'paid', bookingId: row.id } : { state: 'open' }
}

/** A stored leg time ("2027-01-06T14:30:00.000Z" or Postgres's "+00:00") to the minute, or '' for a leg the ride does not have. */
const minute = (v: string | null | undefined): string => {
  const ms = v ? Date.parse(v) : NaN
  return Number.isNaN(ms) ? '' : new Date(ms).toISOString().slice(0, 16)
}

/** What was bought, whatever it was priced at: one line for each tour, its party and its day. */
export const tourTripLine = (t: { id: unknown; travelers: unknown; date: unknown }): string =>
  `tour ${t.id} for ${Math.round(Number(t.travelers))} on ${String(t.date ?? '').slice(0, 10)}`

/** The same for a ride: the place it is booked to (as the booking stores it), the trip, the party and both times. */
export const rideTripLine = (r: { place: string | null; tripType: string | null; passengers: number | null; arrivalAt?: string | null; departureAt?: string | null }): string =>
  `${r.tripType} ride, ${r.place}, for ${r.passengers}, landing ${minute(r.arrivalAt)}, pickup ${minute(r.departureAt)}`

interface TripItemRow {
  experience_id: number | null; travelers: number | null; date: string | null
  hotel: string | null; trip_type: string | null; passengers: number | null; arrival_at: string | null; departure_at: string | null
}

/**
 * The booking a gift card paid for IN FULL a moment ago, when this request is for that very trip (Dec 21 2026).
 *
 * settledByThisGift is asked once the card has been refused, and a card with change left on it is not refused. A $500
 * card that had just paid for a $180 tour paid for it again when the phone lost the answer and the guest tapped once
 * more: two bookings, $360, and nothing on the screen to say so. A $200 card gave up its last $20 and the page asked
 * for $160 more. Both reproduced on both checkouts before this was written.
 *
 * So both routes ask this first, before any code or price (the first booking may have used up a one-use code or the
 * guest's reward), and again just before the card is touched, because the first can settle in between. The trip is
 * compared by what was bought, never by what it cost, so a second trip on the same card is sold as ever. The gift code
 * is the proof that it is theirs, so an email corrected between the two taps changes nothing. Only a booking that no
 * bank card paid for: the page names any other itself (namedBooking). A read that fails takes nothing.
 */
export async function giftSettledTrip(supabase: SupabaseClient, order: { code: unknown; kind: Kind; trip: string[]; now?: number }): Promise<NamedBooking> {
  const code = typeof order.code === 'string' ? normalizeGiftCode(order.code) : null
  if (!code) return { state: 'open' }
  const unreadable = (message: string): NamedBooking => {
    console.error('[already-paid] what this gift card has just paid for could not be read', { error: message })
    return { state: 'unreadable' }
  }
  const { data: card, error: cardErr } = await supabase.from('gift_cards').select('id').eq('code', code).maybeSingle()
  if (cardErr) return unreadable(cardErr.message)
  if (!card) return { state: 'open' }
  const { data, error } = await supabase
    .from('bookings')
    .select('id, booking_items(experience_id, travelers, date, hotel, trip_type, passengers, arrival_at, departure_at)')
    .eq('gift_card_id', (card as { id: string }).id)
    .eq('booking_type', order.kind)
    .eq('status', 'paid')
    .is('stripe_payment_id', null)
    .gte('paid_at', new Date((order.now ?? Date.now()) - GIFT_REPEAT_MIN * 60_000).toISOString())
    .order('paid_at', { ascending: false })
    .limit(20)
  if (error) return unreadable(error.message)
  const wanted = order.trip.slice().sort().join('\n')
  const line = (i: TripItemRow) => order.kind === 'tour'
    ? tourTripLine({ id: i.experience_id, travelers: i.travelers, date: i.date })
    : rideTripLine({ place: i.hotel, tripType: i.trip_type, passengers: i.passengers, arrivalAt: i.arrival_at, departureAt: i.departure_at })
  const same = ((data ?? []) as unknown as { id: string; booking_items: TripItemRow[] | null }[])
    .find((b) => (b.booking_items ?? []).map(line).sort().join('\n') === wanted)
  return same ? { state: 'paid', bookingId: same.id } : { state: 'open' }
}
