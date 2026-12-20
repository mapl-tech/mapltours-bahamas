import type { Metadata } from 'next'
import Link from 'next/link'
import { createServiceClient } from '@/lib/supabase/service'
import { canSeeConfirmation } from '@/lib/confirm-proof-server'
import { bookingRef, partyCap, partyTripLines, type PartyUnlockedView } from '@/lib/travel-party'
import { hasPartyAccess, partyView, readPartyRows } from '@/lib/travel-party-server'
import TravelPartyPageBody from '@/components/checkout/TravelPartyPageBody'
import { BRAND, CONTACT_EMAIL } from '@/lib/region'

/**
 * The booker's travel party page (lib/travel-party), opened from the link in
 * their confirmation email on any device. The link's booking proof is moved
 * into the HttpOnly proof cookie by the middleware before this page renders,
 * so the address holds only the booking id; the page then applies the
 * confirmation page's own rule (lib/confirm-proof-server canSeeConfirmation).
 * Anyone else is told where the link is and learns nothing about the booking.
 *
 * Holding the link is not enough (owner, Nov 29 2026): until the booking
 * number and the email it was booked with are typed and match
 * (app/api/travel-party/verify), the page shows only the request for them,
 * never the booking's reference, trip or state. Matched in this browser in the
 * last half hour, it shows what the booker needs to recognise the trip (its
 * reference and what and when), never money or contact details. It reports
 * no sale and clears no cart: that is the confirmation page's ConfirmClient alone.
 */

export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: 'Your travel party',
  description: `Send the people traveling with you their own copy of your ${BRAND} trip details.`,
  robots: { index: false, follow: false },
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type View =
  | { state: 'private' }
  | { state: 'inactive'; ref: string; pending: boolean }
  /** `initial` null: the booking number and email are asked for first. */
  | { state: 'party'; bookingId: string; initial: PartyUnlockedView | null }

async function load(raw: string | undefined): Promise<View> {
  if (typeof raw !== 'string' || !UUID.test(raw)) return { state: 'private' }
  const svc = createServiceClient()
  const { data: b } = await svc
    .from('bookings')
    .select('id, email, user_id, status, booking_type, booking_items(item_type, title, destination, date, travelers, hotel, trip_type, passengers, arrival_at, departure_at)')
    .eq('id', raw.toLowerCase())
    .maybeSingle()
  if (!b || !(await canSeeConfirmation({ id: b.id, email: b.email ?? null, user_id: b.user_id ?? null }))) return { state: 'private' }
  // Nothing about the booking, not even whether it is still active, before the booking number and email.
  if (!hasPartyAccess(b.id)) return { state: 'party', bookingId: b.id, initial: null }
  if (b.status !== 'paid') return { state: 'inactive', ref: bookingRef(b.id), pending: b.status === 'pending' }
  const items = (b.booking_items ?? []) as Parameters<typeof partyTripLines>[0] & Parameters<typeof partyCap>[0]
  const rows = await readPartyRows(svc, b.id)
  const kind = b.booking_type === 'transfer' ? 'transfer' : 'tour'
  return {
    state: 'party',
    bookingId: b.id,
    initial: {
      ref: bookingRef(b.id),
      kind,
      cap: partyCap(items),
      lines: partyTripLines(items, kind === 'transfer'),
      members: rows ? partyView(rows) : [],
    },
  }
}

export default async function TravelPartyPage({ searchParams }: { searchParams: { b?: string } }) {
  const view = await load(searchParams.b)

  return (
    <div className="tp-page">
      <div className={view.state === 'party' ? 'container tp-page-inner tp-page-inner--wide' : 'container tp-page-inner'}>
        {view.state === 'party' ? (
          <TravelPartyPageBody bookingId={view.bookingId} initial={view.initial} />
        ) : view.state === 'inactive' ? (
          <>
            <p className="tp-page-eyebrow">Booking {view.ref}</p>
            <h1 className="tp-page-h1">{view.pending ? 'Your payment is still being confirmed.' : 'This booking is not active.'}</h1>
            <p className="tp-page-lead">
              {view.pending
                ? 'Open this link again in a minute to add your travel party.'
                : `There is nothing to send for it. Questions? Write to ${CONTACT_EMAIL}.`}
            </p>
          </>
        ) : (
          <>
            <h1 className="tp-page-h1">Open this from your confirmation email.</h1>
            <p className="tp-page-lead">
              To add your travel party, tap &ldquo;Add your travel party&rdquo; in your booking confirmation email. It works on
              any device. Can&rsquo;t find the email? Write to{' '}
              <a href={`mailto:${CONTACT_EMAIL}`} style={{ color: 'var(--text-primary)', textDecoration: 'underline' }}>{CONTACT_EMAIL}</a>.
            </p>
            <Link href="/" className="btn-outline" style={{ height: 46, padding: '0 22px' }}>
              Back to {BRAND}
            </Link>
          </>
        )}
      </div>
    </div>
  )
}
