import { CONTACT_EMAIL } from '@/lib/region'

/**
 * What a confirmation link shows when we could not look: the database, or Stripe, did not answer, twice.
 *
 * It used to say "We can't find that booking" and send the guest to start a new trip, which is what an unread answer
 * looked like, to somebody who had just paid (Dec 21 2026). So it says what is known, asks for one more look, and never
 * for another payment. Styles live in globals.css (.pc-*), as PrivateConfirmation's do.
 */
export default function UnreadConfirmation({
  kind,
  paid,
  bookingRef,
  again,
}: {
  kind: 'ride' | 'trip'
  /** Stripe says the money arrived; it is our own copy of the booking that could not be opened. */
  paid: boolean
  bookingRef: string | null
  /** This same page. */
  again: string
}) {
  return (
    <div className="pc">
      <p className="pc-kicker">{paid ? 'Payment received' : 'One moment'}</p>
      <h1 className="pc-title">
        {paid ? <>Your {kind} <em>is paid for.</em></> : <>We could not open <em>your booking.</em></>}
      </h1>
      <p className="pc-lede">
        {paid
          ? 'We could not open its details just now. Your confirmation email has them.'
          : 'This is our side, not yours. If you have just paid, please do not pay again: your confirmation comes by email.'}
      </p>
      {bookingRef && (
        <p className="pc-ref">
          <span>BOOKING REF</span>
          {bookingRef}
        </p>
      )}
      <div style={{ marginTop: 28 }}>
        {/* A plain link: the page is asked for again, never shown from the browser's memory. */}
        <a href={again} className="btn-primary" style={{ height: 48, padding: '0 28px', fontSize: 16 }}>
          Try again
        </a>
      </div>
      <p className="pc-help">
        Questions? Email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> and we will help.
      </p>
    </div>
  )
}
