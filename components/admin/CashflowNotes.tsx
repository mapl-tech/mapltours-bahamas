import {
  estimatedRateDestinations, driverCost, getTransferPrice,
  TRANSFER_MARGIN, CARD_RATE, CARD_FIXED, ROUND_TRIP_DISCOUNT,
} from '@/lib/airport-transfers'
import { REMITLY_FLAT_USD, REMITLY_FX as REMITLY_EST_FX } from '@/lib/dispatch'
import { TOUR_MARGIN } from '@/lib/experiences'
import { WISE_FEE_RATE } from '@/lib/payout-fees'
import { money } from '@/lib/admin-format'

/**
 * The cash-flow page's server-rendered close: the ride rates still to
 * confirm with the transport partner, and how the numbers are worked out. Every figure in
 * the note is read from the pricing code itself, so it cannot drift from what
 * guests pay. Styles: the .adm-cf block in app/globals.css.
 */

/** "10%", "2.05%": a pricing constant as the note prints it. */
const pct = (x: number) => `${Number((x * 100).toFixed(2))}%`

export default function CashflowNotes() {
  // Ride rates the transport partner has not confirmed yet (every one, until
  // it does). Surfaced here so they can be confirmed; the deploy guard (scripts/check-partner-media.mjs) keeps the
  // site from going live while they are samples, so nothing sells at them.
  const estimates = estimatedRateDestinations()
  return (
    <>
      {estimates.length > 0 && (
        <section className="adm-card adm-cf-card adm-cf-confirm" aria-labelledby="cf-rates">
          <div className="adm-card-in">
            <h2 id="cf-rates" className="adm-h3">Ride rates to confirm with the transport partner <span className="adm-badge adm-badge--warn">{estimates.length}</span></h2>
            <p className="adm-help adm-help--soft">
              These rates stand in until the transport partner confirms its own: the fares it publishes where it gives one,
              the government&rsquo;s taxi fares where it does not. Confirm them and the guest price updates by itself.
            </p>
            {/* The list runs long, so it opens on request. */}
            <details className="adm-details">
              <summary>Show all {estimates.length} rates</summary>
              <div className="adm-cf-scroll" role="region" aria-label="Driver rates to confirm, scrolls sideways" tabIndex={0}>
                <table className="adm-table adm-cf-rates">
                  <caption className="visually-hidden">Driver rates to confirm and the guest prices they make</caption>
                  <thead>
                    <tr>
                      <th scope="col">Hotel</th>
                      <th scope="col" className="adm-num">Partner, one way</th>
                      <th scope="col" className="adm-num">Guest, one way</th>
                      <th scope="col" className="adm-num">Guest, round trip</th>
                    </tr>
                  </thead>
                  <tbody>
                    {estimates.map((d) => (
                      <tr key={d.id}>
                        <th scope="row">{d.name}</th>
                        <td className="adm-num">{money(driverCost(d.id, 'one_way'))}</td>
                        <td className="adm-num">{money(getTransferPrice(d.id, 'one_way'))}</td>
                        <td className="adm-num">{money(getTransferPrice(d.id, 'round_trip'))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </div>
        </section>
      )}

      {/* How the numbers are worked out. Every figure here is read from the
          pricing code itself, so the note cannot drift from what guests pay. */}
      <details className="adm-details adm-cf-method">
        <summary>How these numbers are worked out</summary>
        <ul className="adm-cf-method-list">
          <li>
            All figures are US dollars, the currency guests pay in.
          </li>
          <li>
            Rides are priced at the transport partner&rsquo;s rate plus MAPL&rsquo;s {pct(TRANSFER_MARGIN)}, grossed up for card
            processing on a US-dollar charge ({pct(CARD_RATE)} plus {money(CARD_FIXED)}). A fare carries no payout allowance: it
            assumes the partner is paid to its own Wise account, balance to balance, for nothing. If a partner is paid by a route
            that costs money, the price has to carry that cost. A round trip is {Number((2 * (1 - ROUND_TRIP_DISCOUNT)).toFixed(2))} times
            the one-way rate.
          </li>
          <li>
            Tours are priced at the tour partner&rsquo;s rate plus MAPL&rsquo;s {pct(TOUR_MARGIN)}, grossed up for card processing on
            a US-dollar charge.
          </li>
          <li>
            Payout fees are what sending each payout costs, half by half for a round trip. Where Wise has paid it, it is
            Wise&rsquo;s own fee on that payment, shared across the trips it carried
            {WISE_FEE_RATE === 0
              ? <>. Where the payout job will pay it, it is nothing, if the partner is paid to its own Wise account, balance to balance.</>
              : <>. Where the payout job will pay it, it is Wise&rsquo;s {pct(WISE_FEE_RATE)} (est.).</>}{' '}
            Where a payment was ticked as paid by hand, it is estimated at about {money(REMITLY_FLAT_USD)} a send plus{' '}
            {pct(REMITLY_EST_FX)} on the amount, a hand transfer&rsquo;s typical cost. So Net kept is profit after everything.
          </li>
          <li>
            A coupon lowers Gross and Net kept only: the transport or tour partner is always paid their full rate.
          </li>
        </ul>
      </details>
    </>
  )
}
