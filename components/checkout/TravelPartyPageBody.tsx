'use client'

import { useState } from 'react'
import TravelPartyCard from '@/components/checkout/TravelPartyCard'
import TravelPartyAside from '@/components/checkout/TravelPartyAside'
import type { PartyUnlockedView } from '@/lib/travel-party'

/**
 * /travel-party for a browser that may see the booking (app/travel-party/page):
 * the heading and the card, and, once the booking number and email match,
 * the reference and the trip above it. Before they match nothing on the page
 * names the booking (owner, Nov 29 2026). `initial` is set when this browser
 * matched them in the last half hour (lib/travel-party-server hasPartyAccess).
 * The heading names the card, so the card carries no head of its own.
 */

export default function TravelPartyPageBody({ bookingId, initial }: { bookingId: string; initial: PartyUnlockedView | null }) {
  const [view, setView] = useState<PartyUnlockedView | null>(initial)
  // Matched just now (not on load): the reference and the trip arrive with the party.
  const [revealed, setRevealed] = useState(false)
  return (
    <div className="tp-layout">
      <div className="tp-intro">
        {view && <p className={revealed ? 'tp-page-eyebrow tp-reveal' : 'tp-page-eyebrow'}>Booking {view.ref}</p>}
        <h1 className="tp-page-h1">Your travel party</h1>
        <p className="tp-page-lead">Send the people traveling with you their own copy of your trip details.</p>
        {view && view.lines.length > 0 && (
          <ul className={revealed ? 'tp-trip tp-reveal' : 'tp-trip'} aria-label="Your trip">
            {view.lines.map((l) => <li key={l}>{l}</li>)}
          </ul>
        )}
      </div>
      <div className="tp-main">
        <TravelPartyCard
          bookingId={bookingId}
          cap={initial?.cap ?? 1}
          initial={initial?.members ?? []}
          kind={initial?.kind}
          ask={false}
          head={false}
          locked={initial === null}
          onUnlock={(v) => { setView(v); setRevealed(true) }}
          onRelock={() => setView(null)}
        />
      </div>
      <TravelPartyAside />
    </div>
  )
}
