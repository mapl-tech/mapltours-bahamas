import Link from 'next/link'
import { INCLUDED_WORDS, MAX_TRANSFER_PASSENGERS, extraGuestWords } from '@/lib/airport-transfers'

/**
 * A hotel page's own top and details (app/transfers/[resort]). HotelTop: breadcrumb, one heading naming the hotel's
 * airport, the fares in one sentence, a reopening; then the quote card already set to the hotel;
 * then HotelDetails: what the fare covers, the area and the drive, the trust strip. The facts come from
 * lib/hotel-intro (hotelIntroFor), so a page and its tests read the same numbers.
 */
export interface HotelIntro {
  name: string
  /** Nassau or Paradise Island. */
  parish: string
  /** The one h1: "Nassau Airport (NAS) to Grand Hyatt Baha Mar". */
  heading: string
  /** "Lynden Pindling International Airport (NAS)". */
  fromLabel: string
  /** "on Paradise Island, about 25 to 45 minutes from the airport". */
  whereLine: string
  oneWayUsd: number | null
  roundTripUsd: number | null
  /** A reopening still ahead, else null. */
  reopens: string | null
  /** The area page listing this hotel beside its neighbours (/transfers/to/<area>) and where that is, else null. */
  area: { where: string; href: string } | null
}

const usd = (n: number) => `$${Math.round(n)}`

/** The breadcrumb, one heading, the fares in one sentence, and a reopening if there is one. */
export function HotelTop({ hotel }: { hotel: HotelIntro }) {
  const { oneWayUsd: ow, roundTripUsd: rt } = hotel
  return (
    <section className="xfer-hero xfer-hero--hotel">
      <div className="container" style={{ maxWidth: 820 }}>
        <nav aria-label="Breadcrumb" className="xfer-crumbs">
          <Link href="/transfers">Airport transfers</Link>
          <span aria-hidden="true"> / </span>
          <span aria-current="page">{hotel.name}</span>
        </nav>
        <h1 className="xfer-hero-h1 xfer-hero-h1--hotel">{hotel.heading}</h1>
        <p className="xfer-hotel-fare">
          Private transfer from {hotel.fromLabel}
          {ow && rt ? <>: <strong>{usd(ow)}</strong> one way or <strong>{usd(rt)}</strong> round trip for {INCLUDED_WORDS}.</>
            : ow ? <>: <strong>{usd(ow)}</strong> one way for {INCLUDED_WORDS}.</>
            : rt ? <>: <strong>{usd(rt)}</strong> round trip for {INCLUDED_WORDS}.</>
            : <>. Your price is below.</>}
        </p>
        {hotel.reopens ? <p className="xfer-hotel-note">This resort reopens {hotel.reopens}.</p> : null}
      </div>
    </section>
  )
}

/** Under the quote card: what the fare covers, the area and the drive, then the trust strip (desktop; phones show the
 *  same strip in .xfer-trust-mobile right after this). The party-size rule is the rate card's (lib/airport-transfers). */
export function HotelDetails({ hotel, trustItems }: { hotel: HotelIntro; trustItems: JSX.Element }) {
  return (
    <section className="xfer-hotel-details" aria-labelledby="xfer-hotel-details-h">
      <div className="container" style={{ maxWidth: 820 }}>
        <h2 id="xfer-hotel-details-h" className="xfer-hotel-details-h2">The ride to {hotel.name}</h2>
        <ul className="xfer-hotel-facts">
          <li>The fare is for a private vehicle and {INCLUDED_WORDS}. Each extra guest adds {extraGuestWords('one_way')} one way, up to {MAX_TRANSFER_PASSENGERS} of you, and any bridge toll is included.</li>
          <li>Your fare is locked at checkout. We track your flight, so a late landing is still met at arrivals with your name.</li>
          <li>{hotel.name.replace(/^Other hotel or villa.*/, 'Your place')} is {hotel.whereLine}.</li>
          {hotel.area ? (
            <li><Link href={hotel.area.href} prefetch={false}>{`Every hotel we drive to ${hotel.area.where}`}</Link></li>
          ) : null}
        </ul>
        <div className="xfer-trust-strip xfer-trust-strip--hotel">{trustItems}</div>
      </div>
    </section>
  )
}
