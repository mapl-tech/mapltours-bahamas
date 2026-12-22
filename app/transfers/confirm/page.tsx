import { rideAirport } from '@/lib/airports'
import { endWord, zoneLine } from '@/lib/airport-transfers'
import type { Metadata } from 'next'
import Link from 'next/link'
import Stripe from 'stripe'
import { createServiceClient } from '@/lib/supabase/service'
import { ADMIN_CHARGE_PERCENT } from '@/lib/refund-pricing'
import ConfirmClient from './ConfirmClient'
import ClaimAccountCard from '@/components/ClaimAccountCard'
import PrivateConfirmation from '@/components/checkout/PrivateConfirmation'
import CancelledConfirmation from '@/components/checkout/CancelledConfirmation'
import UnreadConfirmation from '@/components/checkout/UnreadConfirmation'
import AlreadyPaidNote from '@/components/checkout/AlreadyPaidNote'
import { paymentSplit, splitOfBooking, type PaymentSplit } from '@/lib/payment-split'
import { canSeeConfirmation } from '@/lib/confirm-proof-server'
import { readTwice } from '@/lib/read-twice'
import { partyForConfirmation, type ConfirmParty } from '@/lib/travel-party-server'
import TravelPartyCard from '@/components/checkout/TravelPartyCard'
import Arrow from '@/components/ui/Arrow'
import { isUuid } from '@/lib/uuid'
import { BRAND, CONTACT_EMAIL, TIME_LABEL, TIME_ZONE } from '@/lib/region'

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Transfer Confirmation',
  description: `Your ${BRAND} airport transfer booking confirmation.`,
  robots: { index: false, follow: false },
}

interface SearchParams {
  payment_intent?: string
  /** Set when a gift card covered the whole fare, so no PaymentIntent exists. */
  booking_id?: string
  redirect_status?: string
  /** '1' when the guest was sent here instead of paying: it was theirs already. */
  already?: string
}

interface ConfirmedTransfer {
  destination: string
  zone: string
  tripType: 'one_way' | 'round_trip'
  passengers: number
  priceUsd: number
  arrivalAt: string | null
  arrivalFlight: string | null
  departureAt: string | null
  departureFlight: string | null
}

interface ConfirmData {
  /**
   * 'cancelled' once the booking has been refunded, whatever its payment says: the link outlives the trip. 'unread' when
   * nobody could be asked: never "we can't find that booking", which sends a guest who has paid to pay again.
   */
  status: 'succeeded' | 'processing' | 'failed' | 'cancelled' | 'unknown' | 'unread'
  /** With 'unread': Stripe says it is paid for, and only our own copy could not be opened. */
  paid?: boolean
  /** 'full' only for the browser that booked or the signed-in owner (lib/confirm-proof). */
  access: 'full' | 'private'
  bookingRef: string | null
  paidAt: string | null
  customerName: string | null
  email: string | null
  phone: string | null
  country: string | null
  specialRequests: string | null
  subtotal: number | null
  bookingFee: number | null
  couponCode: string | null
  couponDiscount: number | null
  totalPaid: number | null
  /** The gift card's part and the card's, when a gift card paid some of it. */
  split: PaymentSplit | null
  currency: string
  transfers: ConfirmedTransfer[]
  /** The booker's travel party card (lib/travel-party), or null when it is not shown. */
  party: ConfirmParty | null
}

function emptyData(): ConfirmData {
  return {
    status: 'unknown',
    access: 'private',
    bookingRef: null,
    paidAt: null,
    customerName: null,
    email: null,
    phone: null,
    country: null,
    specialRequests: null,
    subtotal: null,
    bookingFee: null,
    couponCode: null,
    couponDiscount: null,
    totalPaid: null,
    split: null,
    currency: 'USD',
    transfers: [],
    party: null,
  }
}

async function resolveConfirm(
  piId: string | undefined,
  redirectStatus: string | undefined,
  bookingIdParam?: string,
): Promise<ConfirmData> {
  const empty = emptyData()

  // Gift-covered transfer: paid entirely from a card balance, so Stripe never
  // saw it. The booking row is the authority, and only a row already marked
  // paid resolves.
  if (!piId && bookingIdParam) return resolveConfirmFromBooking(bookingIdParam)

  if (!piId) return empty

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
  let pi: Stripe.PaymentIntent
  try {
    pi = await stripe.paymentIntents.retrieve(piId)
  } catch (err) {
    // No such payment is an answer; Stripe not answering is not.
    return (err as { type?: string } | null)?.type === 'StripeInvalidRequestError' ? empty : { ...empty, status: 'unread' }
  }

  const stripeStatus: ConfirmData['status'] =
    pi.status === 'succeeded'
      ? 'succeeded'
      : pi.status === 'processing'
      ? 'processing'
      : pi.status === 'requires_payment_method' || pi.status === 'canceled'
      ? 'failed'
      : 'unknown'

  const status: ConfirmData['status'] =
    redirectStatus === 'failed' || redirectStatus === 'requires_payment_method'
      ? 'failed'
      : stripeStatus

  const supabase = createServiceClient()
  let { data: booking, error: bookingErr } = await readTwice(() => supabase
    .from('bookings')
    .select(
      'id, email, user_id, first_name, last_name, phone, country, special_requests, subtotal, booking_fee, coupon_code, coupon_discount, total_paid, currency, paid_at, booking_type, status, gift_card_amount, stripe_payment_id',
    )
    .eq('stripe_payment_id', piId)
    .eq('booking_type', 'transfer')
    .maybeSingle())

  // Fall back to metadata.booking_id if attach update never persisted. Only a
  // UUID can be one of our bookings (lib/uuid, Dec 12 2026): the Stripe
  // account is shared, so another site's intent can arrive here with metadata
  // of its own.
  if (!booking && !bookingErr && isUuid(pi.metadata?.booking_id)) {
    ;({ data: booking, error: bookingErr } = await readTwice(() => supabase
      .from('bookings')
      .select(
        'id, email, user_id, first_name, last_name, phone, country, special_requests, subtotal, booking_fee, coupon_code, coupon_discount, total_paid, currency, paid_at, booking_type, status, gift_card_amount, stripe_payment_id',
      )
      .eq('id', pi.metadata.booking_id)
      .eq('booking_type', 'transfer')
      .maybeSingle()))
  }

  // Asked twice, and nobody could say what this payment is for. Stripe's word on the money stands.
  if (bookingErr) return { ...empty, status: 'unread', paid: status === 'succeeded', bookingRef: isUuid(pi.metadata?.booking_id) ? humanizeId(pi.metadata.booking_id) : null }

  // The payment still says it succeeded once it has been refunded; the booking knows better.
  if (booking?.status === 'refunded') return { ...empty, status: 'cancelled', bookingRef: humanizeId(booking.id) }

  // PRIVACY: anyone holding the link reaches this page (the payment_intent id
  // sits in analytics, history and forwarded emails), so the trip shows only
  // to the browser that paid or the signed-in owner. Everyone else is told the
  // booking is confirmed and nothing about it. Even the owner never sees the
  // contact details here; those stay in the confirmation email.
  const full = await canSeeConfirmation(
    { id: booking?.id ?? null, email: booking?.email ?? null, user_id: booking?.user_id ?? null },
    pi.client_secret,
  )
  if (!full) return { ...empty, status, bookingRef: booking ? humanizeId(booking.id) : null }

  const { data: items, error: itemsErr } = booking
    ? await readTwice(() => supabase
        .from('booking_items')
        .select(
          'hotel, destination, zone, trip_type, passengers, price_per_person, arrival_at, arrival_flight, departure_at, departure_flight',
        )
        .eq('booking_id', booking!.id)
        .eq('item_type', 'transfer'))
    : { data: null, error: null }
  // A confirmation of a ride with no ride on it is not one.
  if (itemsErr) return { ...empty, status: 'unread', paid: status === 'succeeded', bookingRef: booking ? humanizeId(booking.id) : null }

  const customerName = booking
    ? (booking.first_name ?? '').trim() || null
    : null
  const party = booking
    ? await partyForConfirmation(supabase, { id: booking.id, email: booking.email ?? null, user_id: booking.user_id ?? null, status: booking.status ?? null }, (items ?? []).map((i) => ({ item_type: 'transfer', passengers: i.passengers ?? null, travelers: null })))
    : null

  return {
    status,
    access: 'full',
    bookingRef: booking ? humanizeId(booking.id) : null,
    paidAt: booking?.paid_at ?? null,
    customerName,
    email: null,
    phone: null,
    country: null,
    specialRequests: null,
    subtotal: booking?.subtotal != null ? Number(booking.subtotal) : null,
    bookingFee: booking?.booking_fee != null ? Number(booking.booking_fee) : null,
    couponCode: (booking as { coupon_code?: string | null } | null)?.coupon_code ?? null,
    couponDiscount: (booking as { coupon_discount?: number | string | null } | null)?.coupon_discount != null ? Number((booking as { coupon_discount?: number | string | null }).coupon_discount) : null,
    totalPaid: booking?.total_paid != null ? Number(booking.total_paid) : pi.amount / 100,
    // Stripe's own figure for the card's part: the row may be a webhook behind.
    split: booking ? paymentSplit(Number(booking.total_paid ?? 0), booking.gift_card_amount != null ? Number(booking.gift_card_amount) : null, pi.amount / 100) : null,
    currency: (booking?.currency ?? pi.currency ?? 'usd').toUpperCase(),
    transfers: (items ?? []).map((i) => ({
      destination: i.hotel ?? i.destination,
      zone: i.zone ?? '',
      tripType: ((i.trip_type ?? 'one_way') as 'one_way' | 'round_trip'),
      passengers: i.passengers ?? 1,
      priceUsd: Number(i.price_per_person),
      arrivalAt: i.arrival_at,
      arrivalFlight: i.arrival_flight,
      departureAt: i.departure_at,
      departureFlight: i.departure_flight,
    })),
    party,
  }
}

/**
 * Confirmation for a transfer with no card payment, because a gift card
 * covered the whole fare. Same privacy posture as the PaymentIntent path.
 */
async function resolveConfirmFromBooking(bookingId: string): Promise<ConfirmData> {
  const empty = emptyData()
  if (!/^[0-9a-f-]{36}$/i.test(bookingId)) return empty

  const supabase = createServiceClient()
  const { data: booking, error: bookingErr } = await readTwice(() => supabase
    .from('bookings')
    .select('id, email, user_id, first_name, subtotal, booking_fee, coupon_code, coupon_discount, total_paid, currency, paid_at, status, booking_type, gift_card_amount, stripe_payment_id')
    .eq('id', bookingId)
    .eq('booking_type', 'transfer')
    .maybeSingle())

  if (bookingErr) return { ...empty, status: 'unread' }
  if (!booking) return empty
  // Paid at Stripe a moment ago, and its message to us still on the way: the row
  // is behind and Stripe is not. A guest whose phone lost the answer taps again,
  // is sent here, and was told their booking could not be found and to start a
  // new trip (Dec 21 2026). Anything less than paid is still no booking here.
  if (booking.status !== 'paid' && booking.status !== 'refunded') {
    if (!booking.stripe_payment_id) return empty
    const byPayment = await resolveConfirm(booking.stripe_payment_id, undefined)
    if (byPayment.status === 'succeeded' || byPayment.status === 'processing' || byPayment.paid) return byPayment
    // Stripe could not be asked. Whoever holds the booking hears that it is
    // being confirmed, never that there is nothing here.
    const theirs = byPayment.status === 'unread' && (await canSeeConfirmation({ id: booking.id, email: booking.email ?? null, user_id: booking.user_id ?? null }))
    if (theirs) return { ...empty, status: 'processing', bookingRef: humanizeId(booking.id) }
    return byPayment.status === 'unread' ? byPayment : empty
  }
  if (booking.status === 'refunded') return { ...empty, status: 'cancelled', bookingRef: humanizeId(booking.id) }
  if (!(await canSeeConfirmation({ id: booking.id, email: booking.email ?? null, user_id: booking.user_id ?? null }))) {
    return { ...empty, status: 'succeeded', bookingRef: humanizeId(booking.id) }
  }

  const { data: items, error: itemsErr } = await readTwice(() => supabase
    .from('booking_items')
    .select('destination, hotel, zone, trip_type, passengers, price_per_person, arrival_at, arrival_flight, departure_at, departure_flight')
    .eq('booking_id', booking.id))
  if (itemsErr) return { ...empty, status: 'unread', paid: true, bookingRef: humanizeId(booking.id) }

  return {
    status: 'succeeded',
    access: 'full',
    bookingRef: humanizeId(booking.id),
    paidAt: booking.paid_at ?? null,
    customerName: (booking.first_name ?? '').trim() || null,
    email: null,
    phone: null,
    country: null,
    specialRequests: null,
    subtotal: booking.subtotal != null ? Number(booking.subtotal) : null,
    bookingFee: booking.booking_fee != null ? Number(booking.booking_fee) : null,
    couponCode: (booking as { coupon_code?: string | null }).coupon_code ?? null,
    couponDiscount: (booking as { coupon_discount?: number | string | null }).coupon_discount != null ? Number((booking as { coupon_discount?: number | string | null }).coupon_discount) : null,
    totalPaid: booking.total_paid != null ? Number(booking.total_paid) : null,
    split: splitOfBooking(booking),
    currency: (booking.currency ?? 'usd').toUpperCase(),
    transfers: (items ?? []).map((i) => ({
      destination: (i.hotel as string | null) ?? (i.destination as string),
      zone: (i.zone as string | null) ?? '',
      tripType: (((i.trip_type as string | null) ?? 'one_way') as 'one_way' | 'round_trip'),
      passengers: (i.passengers as number | null) ?? 1,
      priceUsd: Number(i.price_per_person),
      arrivalAt: i.arrival_at as string | null,
      arrivalFlight: i.arrival_flight as string | null,
      departureAt: i.departure_at as string | null,
      departureFlight: i.departure_flight as string | null,
    })),
    party: await partyForConfirmation(
      supabase,
      { id: booking.id, email: booking.email ?? null, user_id: booking.user_id ?? null, status: booking.status ?? null },
      (items ?? []).map((i) => ({ item_type: 'transfer', passengers: (i.passengers as number | null) ?? null, travelers: null })),
    ),
  }
}

/** The address of this page as it was asked for, for one more look. */
function samePage(path: string, params: SearchParams): string {
  const q = new URLSearchParams()
  for (const k of ['payment_intent', 'redirect_status', 'booking_id', 'already'] as const) if (typeof params[k] === 'string') q.set(k, params[k]!)
  return `${path}?${q}`
}

function humanizeId(id: string): string {
  return 'MAPL-' + id.slice(0, 8).toUpperCase()
}

function formatMoney(n: number | null, currency: string): string {
  if (n === null || !Number.isFinite(n)) return '-'
  const sign = n < 0 ? '-' : ''
  const abs = Math.abs(n).toFixed(2)
  return `${sign}${currency === 'USD' ? '$' : currency + ' '}${abs}`
}

function formatDateTime(iso: string | null): string | null {
  if (!iso) return null
  try {
    const d = new Date(iso)
    // Flight times are stored as the customer's typed wall-clock (Nassau).
    // Read them back in UTC so they show verbatim in every timezone, never
    // shifted to the viewer's local zone.
    return d.toLocaleString('en-US', {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: 'UTC',
    })
  } catch {
    return iso
  }
}

/**
 * When the card was charged: a real instant, unlike the legs' wall clock above, so it is told in Nassau time
 * and says so, as the confirmation email does. Read like a leg until Dec 17 2026, a 1:00 PM payment showed as 5:00 PM.
 */
function formatPaidAt(iso: string | null): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return `${d.toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: TIME_ZONE })} ${TIME_LABEL}`
}

export default async function TransferConfirmPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const data = await resolveConfirm(
    searchParams.payment_intent,
    searchParams.redirect_status,
    searchParams.booking_id,
  )
  const isPrivate = data.status === 'succeeded' && data.access === 'private'
  // Its one action is to look again.
  const isUnread = data.status === 'unread'

  return (
    <div
      style={{
        minHeight: '100vh',
        paddingTop: 'var(--nav-h)',
        background: 'var(--bg-warm)',
        color: 'var(--text-primary)',
      }}
    >
      {/* 72px on desktop, 40px on a phone, so the first card is not pushed below the fold */}
      <div className="container" style={{ maxWidth: 720, padding: 'clamp(40px, 9vw, 72px) 20px' }}>
        {data.status === 'succeeded' && searchParams.already === '1' && <AlreadyPaidNote kind="ride" />}
        {data.status === 'succeeded' ? (
          isPrivate ? <PrivateConfirmation kind="ride" bookingRef={data.bookingRef} /> : <Success data={data} />
        ) : data.status === 'cancelled' ? (
          <CancelledConfirmation kind="ride" bookingRef={data.bookingRef} />
        ) : data.status === 'processing' ? (
          <Processing />
        ) : data.status === 'failed' ? (
          <Failed />
        ) : isUnread ? (
          <UnreadConfirmation kind="ride" paid={!!data.paid} bookingRef={data.bookingRef} again={samePage('/transfers/confirm', searchParams)} />
        ) : (
          <Unknown />
        )}

        {/* The signed-out page has one action, signing in. */}
        {!isPrivate && !isUnread && (
          <div
            style={{
              marginTop: 40,
              display: 'flex',
              gap: 12,
              justifyContent: 'center',
              flexWrap: 'wrap',
            }}
          >
            <Link href="/explore" className="btn-primary" style={{ height: 46, padding: '0 26px' }}>
              Add tours to your trip
            </Link>
            <Link href="/transfers" className="btn-outline" style={{ height: 46, padding: '0 22px' }}>
              Book another transfer
            </Link>
          </div>
        )}
      </div>

      {/* Clears the cart and reports the sale: only in the browser that booked
          it, never in one that merely opened the link. */}
      {data.status === 'succeeded' && data.access === 'full' && (
        <ConfirmClient
          bookingRef={data.bookingRef}
          totalPaid={data.totalPaid}
          currency={data.currency}
          items={data.transfers.map((t) => ({
            id: t.destination,
            name: `Airport transfer, ${t.destination}`,
            category: t.tripType === 'round_trip' ? 'transfer round trip' : 'transfer one way',
            // Per vehicle, and a booking is one vehicle: quantity is 1, never
            // the passenger count, or GA would report a 4-passenger ride at
            // four times the fare.
            price: t.priceUsd,
            quantity: 1,
          }))}
        />
      )}
    </div>
  )
}

function Success({ data }: { data: ConfirmData }) {
  // Transfers are sold at one all-in price; `subtotal` is the driver's cost
  // and `bookingFee` is MAPL's margin, so neither is ever shown to the guest.
  // The only lines above the total are the fare they were quoted and the
  // code they applied, when there is one.
  const showBreakdown = data.couponDiscount !== null && data.couponDiscount > 0 && data.totalPaid !== null
  // Same rule as the confirmation email: a departure and no arrival is a
  // hotel-to-airport one-way, picked up at the hotel rather than met at the airport.
  const departureOnly = !data.transfers.some((t) => t.arrivalAt) && data.transfers.some((t) => t.departureAt)

  return (
    <div style={{ textAlign: 'center' }}>
      <p
        style={{
          fontFamily: 'var(--font-dm-sans)',
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: '0.22em',
          textTransform: 'uppercase',
          color: 'var(--emerald)',
          marginBottom: 14,
        }}
      >
        Transfer confirmed
      </p>
      <h1
        style={{
          fontFamily: 'var(--font-dm-sans)',
          fontWeight: 700,
          fontSize: 'clamp(2.25rem, 5vw, 3.5rem)',
          lineHeight: 1.05,
          letterSpacing: '-0.02em',
          marginBottom: 14,
        }}
      >
        Your driver{' '}
        <span style={{ fontStyle: 'italic', fontWeight: 500 }}>will be there.</span>
      </h1>
      <p
        style={{
          fontFamily: 'var(--font-dm-sans)',
          fontStyle: 'italic',
          fontSize: 17,
          lineHeight: 1.5,
          color: 'var(--text-secondary)',
          maxWidth: 560,
          margin: '0 auto 24px',
        }}
      >
        {data.email
          ? `Confirmation on its way to ${data.email}.`
          : 'A confirmation email is on the way.'}{' '}
        We will send your driver’s details before your pickup.
      </p>


      <ClaimAccountCard email={data.email} />


      {data.bookingRef && (
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 12,
            padding: '12px 22px',
            borderRadius: 'var(--r-md)',
            border: '1px solid var(--border-strong)',
            background: '#fff',
            fontFamily: 'var(--font-dm-sans)',
            fontSize: 14,
            fontWeight: 700,
            letterSpacing: '0.08em',
            color: 'var(--text-primary)',
            marginBottom: 32,
          }}
        >
          <span style={{ color: 'var(--text-tertiary)', fontSize: 12, letterSpacing: '0.22em' }}>BOOKING REF</span>
          {data.bookingRef}
        </div>
      )}

      {/* Itinerary card, flight info per leg */}
      {data.transfers.length > 0 && (
        <Card title={`Itinerary · ${data.transfers.length} transfer${data.transfers.length !== 1 ? 's' : ''}`}>
          {data.transfers.map((t, i) => (
            <div
              key={i}
              style={{
                padding: '18px 24px',
                borderBottom: i < data.transfers.length - 1 ? '1px solid var(--border)' : 'none',
                textAlign: 'left',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 12, marginBottom: 6, flexWrap: 'wrap' }}>
                <p
                  style={{
                    fontFamily: 'var(--font-dm-sans)',
                    fontWeight: 700,
                    fontSize: 16,
                    letterSpacing: '-0.005em',
                  }}
                >
                  {t.destination}
                </p>
                <span style={{ fontFamily: 'var(--font-dm-sans)', fontWeight: 700, color: 'var(--text-primary)', fontFeatureSettings: '"tnum" 1' }}>
                  {formatMoney(t.priceUsd, data.currency)}
                </span>
              </div>
              <p
                style={{
                  fontFamily: 'var(--font-dm-sans)',
                  fontSize: 12,
                  color: 'var(--text-tertiary)',
                  marginBottom: 10,
                }}
              >
                {zoneLine(t.zone) || 'Airport ride'} ·{' '}
                {t.tripType === 'round_trip' ? 'Round-trip' : 'One-way'} · {t.passengers} passenger{t.passengers !== 1 ? 's' : ''}
              </p>

              {t.arrivalAt && (
                <Leg
                  label={<>Arrival · {rideAirport(undefined, t.zone) ?? 'Airport'}<Arrow place="between" />{endWord(t.zone)}</>}
                  whenLabel={`${formatDateTime(t.arrivalAt)} ${TIME_LABEL}`}
                  flight={t.arrivalFlight}
                  dot="var(--emerald)"
                />
              )}
              {/* A round trip's return, or the ride's ONLY leg: gating on
                  round_trip alone left a one-way hotel-to-airport ride with no
                  leg at all on this page. A one-way that also carries an
                  arrival keeps ignoring a stray departure, as dispatch does. */}
              {t.departureAt && (t.tripType === 'round_trip' || !t.arrivalAt) && (
                <Leg
                  label={<>Departure · {endWord(t.zone)}<Arrow place="between" />{rideAirport(undefined, t.zone) ?? 'Airport'}</>}
                  whenLabel={`${endWord(t.zone) === 'port' ? 'Port' : 'Hotel'} pickup ${formatDateTime(t.departureAt)} ${TIME_LABEL}`}
                  flight={t.departureFlight}
                  dot="var(--accent)"
                />
              )}
            </div>
          ))}
        </Card>
      )}

      {/* The travel party (owner, Nov 24 2026): optional, after the trip it shares. */}
      {data.party && (
        <TravelPartyCard
          bookingId={data.party.bookingId}
          cap={data.party.cap}
          initial={data.party.members}
          kind="transfer"
          pending={data.party.pending}
          locked={data.party.locked}
        />
      )}

      {/* Customer */}
      {(data.customerName || data.email || data.phone || data.country) && (
        <Card title="Your details">
          <DetailRows
            rows={[
              data.customerName && { label: 'Name', value: data.customerName },
              data.email && { label: 'Email', value: data.email },
              data.phone && { label: 'Phone', value: data.phone },
              data.country && { label: 'Country', value: data.country },
            ].filter(Boolean) as { label: string; value: string }[]}
          />
        </Card>
      )}

      {/* Special requests */}
      {data.specialRequests && (
        <Card title="Special requests" accent>
          <div style={{ padding: '16px 24px', textAlign: 'left' }}>
            <p
              style={{
                fontFamily: 'var(--font-dm-sans)',
                fontStyle: 'italic',
                fontSize: 14,
                color: 'var(--text-primary)',
                lineHeight: 1.55,
                whiteSpace: 'pre-wrap',
              }}
            >
              {data.specialRequests}
            </p>
          </div>
        </Card>
      )}

      {/* Breakdown */}
      <Card title="Payment summary">
        <div style={{ padding: '16px 24px 18px' }}>
          {showBreakdown && (
            <>
              <BreakdownRow label="Fare" value={formatMoney((data.totalPaid ?? 0) + (data.couponDiscount ?? 0), data.currency)} />
              <BreakdownRow label={data.couponCode ? `Code ${data.couponCode}` : 'Discount code'} value={`− ${formatMoney(data.couponDiscount ?? 0, data.currency)}`} emphasis="emerald" />
            </>
          )}
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'baseline',
              paddingTop: showBreakdown ? 12 : 0,
              marginTop: showBreakdown ? 8 : 0,
              borderTop: showBreakdown ? '1px solid var(--border)' : 'none',
            }}
          >
            <span
              style={{
                fontFamily: 'var(--font-dm-sans)',
                fontWeight: 700,
                fontSize: 14,
                color: 'var(--text-primary)',
              }}
            >
              Total paid
              {data.paidAt && (
                <span
                  style={{
                    display: 'block',
                    marginTop: 2,
                    fontFamily: 'var(--font-dm-sans)',
                    fontStyle: 'normal',
                    fontWeight: 500,
                    fontSize: 12,
                    color: 'var(--text-tertiary)',
                    letterSpacing: '0.02em',
                  }}
                >
                  {formatPaidAt(data.paidAt)}
                </span>
              )}
            </span>
            <span
              style={{
                fontFamily: 'var(--font-dm-sans)',
                fontWeight: 800,
                fontSize: 24,
                letterSpacing: '-0.01em',
                color: 'var(--text-primary)',
                fontFeatureSettings: '"tnum" 1',
              }}
            >
              {formatMoney(data.totalPaid, data.currency)}
            </span>
          </div>
          {/* Under the total, as the email says it: two parts of it, not deductions from it. */}
          {data.split && data.split.giftPaid > 0 && (
            <div style={{ marginTop: 12 }}>
              <BreakdownRow label="Paid with gift card" value={formatMoney(data.split.giftPaid, data.currency)} />
              {data.split.cardPaid > 0 && <BreakdownRow label="Paid by card" value={formatMoney(data.split.cardPaid, data.currency)} />}
              {data.split.coveredByUs > 0 && <BreakdownRow label={`Covered by ${BRAND}`} value={formatMoney(data.split.coveredByUs, data.currency)} />}
            </div>
          )}
        </div>
      </Card>

      {/* On the ground: the arrival steps, or for a hotel-to-airport one-way
          the pickup at the hotel. The last two lines are shared. */}
      <Card title={departureOnly ? 'Before you go' : 'On arrival'}>
        <div style={{ padding: '14px 24px 18px', textAlign: 'left' }}>
          <ul
            style={{
              listStyle: 'none',
              margin: 0,
              padding: 0,
              fontFamily: 'var(--font-dm-sans)',
              fontSize: 14,
              color: 'var(--text-secondary)',
              lineHeight: 1.7,
            }}
          >
            {departureOnly ? (
              <>
                <li>
                  · Be ready a few minutes before your pickup time. Your driver
                  will be waiting {data.transfers.some((t) => endWord(t.zone) === 'port') ? 'outside the port' : 'outside your hotel'}.
                </li>
                <li>
                  · If your flight time changes, reply to your confirmation
                  email and we will adjust your pickup.
                </li>
              </>
            ) : (
              <>
                <li>· Clear immigration, collect your bags and go through customs.</li>
                <li>
                  · Walk out through the arrivals doors. Your driver will be
                  waiting there with your name.
                </li>
              </>
            )}
            <li>
              · Reach us any time:{' '}
              <Link href={`mailto:${CONTACT_EMAIL}`} style={{ color: 'var(--text-primary)', textDecoration: 'underline' }}>
                {CONTACT_EMAIL}
              </Link>
            </li>
            <li>· Flexible cancellation within 48 hours of booking. Request it from your Profile page, or reply to your confirmation email, and we will review it. Refunds are less a {ADMIN_CHARGE_PERCENT} administration charge plus taxes (if applicable).</li>
          </ul>
        </div>
      </Card>
    </div>
  )
}

/* ─── Card primitives (mirror the tours confirm page) ─── */

function Card({
  title,
  accent,
  children,
}: {
  title: string
  accent?: boolean
  children: React.ReactNode
}) {
  return (
    <section
      style={{
        position: 'relative',
        borderRadius: 'var(--r-xl)',
        background: '#fff',
        border: accent ? '1px solid rgba(0, 119, 139, 0.30)' : '1px solid var(--border)',
        boxShadow: 'var(--shadow-sm)',
        marginBottom: 16,
        overflow: 'hidden',
        textAlign: 'left',
      }}
    >
      <div
        aria-hidden
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: 2,
          background: 'linear-gradient(90deg, transparent, var(--gold) 50%, transparent)',
          opacity: 0.5,
        }}
      />
      <div
        style={{
          padding: '14px 24px',
          borderBottom: '1px solid var(--border)',
        }}
      >
        <p
          style={{
            fontFamily: 'var(--font-dm-sans)',
            fontSize: 12,
            fontWeight: 700,
            letterSpacing: '0.22em',
            textTransform: 'uppercase',
            color: 'var(--text-tertiary)',
          }}
        >
          {title}
        </p>
      </div>
      {children}
    </section>
  )
}

function DetailRows({
  rows,
}: {
  rows: { label: string; value: string; dot?: string }[]
}) {
  return (
    <div style={{ padding: '8px 24px' }}>
      {rows.map((row, i) => (
        <div
          key={row.label}
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            padding: '10px 0',
            borderBottom: i < rows.length - 1 ? '1px solid var(--border)' : 'none',
            gap: 16,
          }}
        >
          <span
            style={{
              fontFamily: 'var(--font-dm-sans)',
              fontSize: 12,
              fontWeight: 700,
              letterSpacing: '0.18em',
              textTransform: 'uppercase',
              color: 'var(--text-tertiary)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 8,
              flexShrink: 0,
            }}
          >
            {row.dot && (
              <span
                style={{
                  display: 'inline-block',
                  width: 8,
                  height: 8,
                  borderRadius: '50%',
                  background: row.dot,
                }}
              />
            )}
            {row.label}
          </span>
          <span
            style={{
              fontFamily: 'var(--font-dm-sans)',
              fontWeight: 700,
              fontSize: 14,
              color: 'var(--text-primary)',
              textAlign: 'right',
              wordBreak: 'break-word',
            }}
          >
            {row.value}
          </span>
        </div>
      ))}
    </div>
  )
}

function Leg({
  label,
  whenLabel,
  flight,
  dot,
}: {
  label: React.ReactNode
  whenLabel: string | null
  flight: string | null
  dot: string
}) {
  return (
    <div style={{ display: 'flex', gap: 10, marginTop: 8, alignItems: 'flex-start' }}>
      <span
        aria-hidden
        style={{
          display: 'inline-block',
          marginTop: 5,
          width: 8,
          height: 8,
          borderRadius: '50%',
          background: dot,
          flexShrink: 0,
        }}
      />
      <div>
        <p
          style={{
            fontFamily: 'var(--font-dm-sans)',
            fontSize: 12,
            fontWeight: 700,
            letterSpacing: '0.18em',
            textTransform: 'uppercase',
            color: 'var(--text-tertiary)',
            marginBottom: 2,
          }}
        >
          {label}
        </p>
        <p
          style={{
            fontFamily: 'var(--font-dm-sans)',
            fontSize: 14,
            color: 'var(--text-primary)',
          }}
        >
          {whenLabel ?? 'Time TBC'}
          {flight ? ` · ${flight}` : ''}
        </p>
      </div>
    </div>
  )
}

function BreakdownRow({ label, value, emphasis }: { label: string; value: string; emphasis?: 'emerald' }) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        fontFamily: 'var(--font-dm-sans)',
        fontSize: 13,
        color: 'var(--text-secondary)',
        marginBottom: 6,
      }}
    >
      <span>{label}</span>
      <span style={{ fontFamily: 'var(--font-dm-sans)', fontFeatureSettings: '"tnum" 1', color: emphasis === 'emerald' ? 'var(--emerald)' : 'var(--text-primary)', fontWeight: emphasis === 'emerald' ? 700 : 600 }}>
        {value}
      </span>
    </div>
  )
}

/* ─── State variants ─── */

function Processing() {
  return (
    <div style={{ textAlign: 'center' }}>
      <p
        style={{
          fontFamily: 'var(--font-dm-sans)',
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: '0.22em',
          textTransform: 'uppercase',
          color: 'var(--text-tertiary)',
          marginBottom: 14,
        }}
      >
        Processing
      </p>
      <h1
        style={{
          fontFamily: 'var(--font-dm-sans)',
          fontWeight: 700,
          fontSize: 'clamp(2rem, 4.5vw, 3rem)',
          letterSpacing: '-0.02em',
          marginBottom: 14,
        }}
      >
        Your bank{' '}
        <span style={{ fontStyle: 'italic', fontWeight: 500 }}>is still confirming.</span>
      </h1>
      <p
        style={{
          fontFamily: 'var(--font-dm-sans)',
          fontStyle: 'italic',
          fontSize: 17,
          color: 'var(--text-secondary)',
          maxWidth: 480,
          margin: '0 auto',
          lineHeight: 1.5,
        }}
      >
        We&rsquo;ll email you the moment it clears, usually under a minute.
      </p>
    </div>
  )
}

function Failed() {
  return (
    <div style={{ textAlign: 'center' }}>
      <p
        style={{
          fontFamily: 'var(--font-dm-sans)',
          fontSize: 12,
          fontWeight: 700,
          letterSpacing: '0.22em',
          textTransform: 'uppercase',
          color: '#c00',
          marginBottom: 14,
        }}
      >
        Payment not completed
      </p>
      <h1
        style={{
          fontFamily: 'var(--font-dm-sans)',
          fontWeight: 700,
          fontSize: 'clamp(2rem, 4.5vw, 3rem)',
          letterSpacing: '-0.02em',
          marginBottom: 14,
        }}
      >
        Nothing{' '}
        <span style={{ fontStyle: 'italic', fontWeight: 500 }}>was charged.</span>
      </h1>
      <p
        style={{
          fontFamily: 'var(--font-dm-sans)',
          fontStyle: 'italic',
          fontSize: 17,
          color: 'var(--text-secondary)',
          maxWidth: 480,
          margin: '0 auto 24px',
          lineHeight: 1.5,
        }}
      >
        Try another card and we&rsquo;ll have your ride on the books.
      </p>
      <Link href="/transfers/checkout" className="btn-primary" style={{ height: 46, padding: '0 26px' }}>
        Try again
      </Link>
    </div>
  )
}

function Unknown() {
  return (
    <div style={{ textAlign: 'center' }}>
      <h1
        style={{
          fontFamily: 'var(--font-dm-sans)',
          fontWeight: 700,
          fontSize: 'clamp(2rem, 4.5vw, 3rem)',
          letterSpacing: '-0.02em',
          marginBottom: 14,
        }}
      >
        We can&rsquo;t find{' '}
        <span style={{ fontStyle: 'italic', fontWeight: 500 }}>that booking.</span>
      </h1>
      <p
        style={{
          fontFamily: 'var(--font-dm-sans)',
          fontStyle: 'italic',
          fontSize: 17,
          color: 'var(--text-secondary)',
          maxWidth: 480,
          margin: '0 auto',
          lineHeight: 1.5,
        }}
      >
        If you just paid, your email will arrive shortly. Otherwise start a
        new booking from the transfers page.
      </p>
    </div>
  )
}
