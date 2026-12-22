import { CONTACT_EMAIL } from '@/lib/region'

/**
 * Above a confirmation the guest was sent to instead of paying: this trip was theirs already (lib/already-paid).
 *
 * Their phone lost the answer to a first tap, or this tab was copied from the one that paid, and the order may have
 * changed since. They were shown the first trip with not a word about the change, and could take it for booked (found by
 * an independent review, Dec 21 2026). `already=1` on the address says so (lib/checkout-form readCheckoutAnswer).
 */
export default function AlreadyPaidNote({ kind }: { kind: 'ride' | 'trip' }) {
  return (
    <p className="pc-already">
      <strong>You had already paid for this {kind}, so you were not charged again.</strong>{' '}
      Anything you changed after that is not booked. Email <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> and we will help.
    </p>
  )
}
