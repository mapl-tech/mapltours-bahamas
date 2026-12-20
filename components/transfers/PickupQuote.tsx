import { PICKUP_QUOTE } from '@/lib/partner-reviews'

/**
 * One short quote under the quote card's Book button, where the decision is made: what a rider worries about at that
 * moment is being picked up on time. Word for word from a review (lib/partner-reviews PICKUP_QUOTE), with where it came
 * from; no stars, no review markup. Draws nothing while there is none.
 * Styles: .pickup-quote in globals.css.
 */
export default function PickupQuote() {
  // Nothing to quote yet (lib/partner-reviews).
  if (!PICKUP_QUOTE) return null
  return (
    <figure className="pickup-quote">
      <blockquote>
        <p>&ldquo;{PICKUP_QUOTE.quote}&rdquo;</p>
      </blockquote>
      <figcaption>
        <strong>{PICKUP_QUOTE.name}</strong> {PICKUP_QUOTE.note}
      </figcaption>
    </figure>
  )
}
