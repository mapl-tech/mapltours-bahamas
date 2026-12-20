import { CONTACT_EMAIL } from '@/lib/region'

/**
 * What a confirmation link shows once its booking has been refunded (Dec 17 2026). The link stays in the guest's history
 * and inbox, and it went on saying "Your driver will be there." Nothing about the guest or the trip, so it needs no proof
 * of who is asking (lib/confirm-proof): the reference, where the refund is explained, and how to reach us.
 */
export default function CancelledConfirmation({ kind, bookingRef }: { kind: 'ride' | 'trip'; bookingRef: string | null }) {
  return (
    <div className="pc">
      <p className="pc-kicker" style={{ color: 'var(--text-tertiary)' }}>Booking cancelled</p>
      <h1 className="pc-title">
        This {kind} <em>is cancelled.</em>
      </h1>
      <p className="pc-lede">Your refund is explained in the email we sent you when it was cancelled.</p>
      {bookingRef && (
        <p className="pc-ref">
          <span>BOOKING REF</span>
          {bookingRef}
        </p>
      )}
      <p className="pc-help">
        Questions? Email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> and we will help.
      </p>
    </div>
  )
}
