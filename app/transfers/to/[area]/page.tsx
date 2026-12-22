import type { Metadata } from 'next'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import Footer from '@/components/Footer'
import ReviewCarousel from '@/components/ReviewCarousel'
import AreaHotelList from '@/components/transfers/AreaHotelList'
import AreaMap from '@/components/transfers/AreaMap'
import AreaStickyBar from '@/components/transfers/AreaStickyBar'
import Arrow from '@/components/ui/Arrow'
import { PARTNER_LISTING, PARTNER_RATING, PARTNER_REVIEWS, PICKUP_QUOTE } from '@/lib/partner-reviews'
import { ADMIN_CHARGE_RATE, CANCELLATION_WINDOW_HOURS } from '@/lib/refund-pricing'
import { BRAND, SITE_ORIGIN } from '@/lib/region'
import { pageMetadata } from '@/lib/page-metadata'
import { areaCard, shareImage } from '@/lib/og/card-data'
import { areaPageDescription, areaPageTitle } from '@/lib/seo-copy'
import { ORGANIZATION_ID } from '@/lib/structured-data'
import {
  HOME_AIRPORT,
  TRANSFER_AREAS,
  areaBySlug,
  areaFareSentence,
  areaFares,
  areaHeading,
  areaHotels,
  areaInWords,
  areaName,
  areaPath,
  areaUsualFare,
  areaZone,
  driveShort,
  driveWords,
  extraGuestLine,
  faqsFor,
  fareWords,
  isOnePlace,
  partyFares,
} from '@/lib/transfer-areas'
import { INCLUDED_WORDS } from '@/lib/airport-transfers'
import { AIRPORTS, airportLabel } from '@/lib/airports'
import { COUNTRY, HOME_CITY } from '@/lib/region'

const SITE_URL = SITE_ORIGIN

/**
 * Nassau airport to a ride area, short and answer-first:
 *   1. The top: the route as the heading, the fare every hotel here pays as large numerals with what it covers, one
 *      filled action ("Find your hotel"), three reassurances, a map that draws the road from the airport (AreaMap) and
 *      the price for each party size.
 *   2. "Where are you staying?": the area's hotels, each a link to its own booking page. The cruise port is one place,
 *      so it has one link and no list.
 *   3. What travellers say, once there are reviews to show (ReviewCarousel).
 *   4. How the ride goes, in three steps.
 *   5. The questions, folded (the first open), with the same words in the FAQPage structured data.
 *   6. The other areas.
 * Every figure is the fare card's (lib/transfer-areas); nothing here prices or takes a payment.
 * Styles: the .town-*, .tm and .rv blocks in app/globals.css.
 */
export const dynamicParams = false

export function generateStaticParams() {
  return TRANSFER_AREAS.map((a) => ({ area: a.slug }))
}

// The route and the fare before the layout's brand suffix, and the drive and both fares in the description, all from
// the fare card (lib/seo-copy); the same on every card. The share image is the area's own card (/og/area/<area>).
export function generateMetadata({ params }: { params: { area: string } }): Metadata {
  const area = areaBySlug(params.area)
  if (!area) return { title: 'Transfer not found', robots: { index: false, follow: false } }
  return pageMetadata({
    title: areaPageTitle(area),
    description: areaPageDescription(area),
    path: areaPath(area),
    image: shareImage(areaCard(area)),
  })
}

/* Small drawn icons (the site types no icon glyphs). Decorative: the words beside them carry the meaning. */
const Check = () => (
  <svg className="town-chip-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M5 12.5l4.2 4.2L19 7" />
  </svg>
)
const STEP_ICONS = [
  <svg key="plane" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M12 2c.8 0 1.4.7 1.4 1.5V9l7.6 4.4v2l-7.6-2.2v4.9l2.2 1.6V21L12 20.2 8.4 21v-1.3l2.2-1.6v-4.9L3 15.4v-2L10.6 9V3.5C10.6 2.7 11.2 2 12 2z" /></svg>,
  <svg key="sign" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="4" width="18" height="11" rx="2" /><path d="M7 8h10M7 11.5h6M12 15v5" /></svg>,
  <svg key="van" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d="M2.5 16.5V8a2 2 0 0 1 2-2h9.5l4.5 4.5h1a2 2 0 0 1 2 2v4h-1.6M6.2 16.5h8.6" /><circle cx="8" cy="17" r="1.9" /><circle cx="17" cy="17" r="1.9" /><path d="M14 6v4.5h4.5" /></svg>,
]

export default function AreaTransferPage({ params }: { params: { area: string } }) {
  const area = areaBySlug(params.area)
  if (!area) notFound()

  const name = areaName(area)
  const place = areaInWords(area)
  const hotels = areaHotels(area)
  const fares = areaFares(area)
  const usual = areaUsualFare(area)
  const home = areaZone(area, HOME_AIRPORT)!
  const from = AIRPORTS[HOME_AIRPORT]
  const onePlace = isOnePlace(area)
  // The area is one place with one page (the cruise port): its own page is where it is booked.
  const only = onePlace ? hotels[0] : null
  const parties = partyFares(hotels[0].id)
  const action = only ? { label: `Book the ride`, href: `/transfers/${only.id}` } : { label: 'Find your hotel', href: '#hotels' }
  const faqs = faqsFor(area)
  const neighbours = TRANSFER_AREAS.filter((a) => a.slug !== area.slug)
  const url = `${SITE_URL}${areaPath(area)}`
  const refundPct = Math.round((1 - ADMIN_CHARGE_RATE) * 100)
  const named = hotels.filter((h) => !h.other).length

  const steps = [
    { title: 'We watch your flight', body: 'Land late and your driver is still there. No charge for the wait.' },
    { title: 'Your driver meets you', body: 'Just outside arrivals, with your name.' },
    { title: only ? 'Straight to the port' : 'Straight to your hotel', body: `A private vehicle for your party alone, ${driveWords(home)} from ${from.short}.` },
  ]

  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'TaxiService',
        '@id': `${url}#service`,
        serviceType: 'Airport transfer',
        name: `${from.short} (${HOME_AIRPORT}) to ${place} private transfer`,
        description: `${areaFareSentence(area)} The drive is ${driveWords(home)}.`,
        url,
        provider: { '@type': 'Organization', '@id': ORGANIZATION_ID, name: BRAND, url: SITE_URL },
        areaServed: { '@type': 'Place', name: `${name}, ${HOME_CITY}, ${COUNTRY}` },
        offers: {
          '@type': 'AggregateOffer',
          priceCurrency: 'USD',
          lowPrice: String(fares.oneWay.min),
          highPrice: String(fares.roundTrip.max),
          offerCount: hotels.length * 2,
          availability: 'https://schema.org/InStock',
        },
        hasOfferCatalog: {
          '@type': 'OfferCatalog',
          // "the Nassau Cruise Port" is one place, not a set of hotels.
          name: isOnePlace(area) ? `Airport transfers to ${place}` : `Airport transfers to ${place} hotels`,
          // Each hotel's one-way and round-trip fares as offers of their own: one offer carrying both prices was read
          // as one price with a contradiction in it.
          itemListElement: hotels.flatMap((h) => {
            const at = (trip: string, price: number) => ({
              '@type': 'Offer',
              name: `${h.name}, ${trip}`,
              url: `${SITE_URL}/transfers/${h.id}`,
              price: String(price),
              priceCurrency: 'USD',
              availability: h.reopens ? 'https://schema.org/PreOrder' : 'https://schema.org/InStock',
            })
            return [at('one way', h.oneWayUsd), at('round trip', h.roundTripUsd)]
          }),
        },
      },
      {
        '@type': 'FAQPage',
        '@id': `${url}#faq`,
        mainEntity: faqs.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
      },
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
          { '@type': 'ListItem', position: 2, name: 'Airport transfers', item: `${SITE_URL}/transfers` },
          { '@type': 'ListItem', position: 3, name, item: url },
        ],
      },
    ],
  }

  return (
    <div className="town-page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

      <section className="town-hero">
        <div className="container town-wrap town-hero-grid">
          <div className="town-hero-head">
            <nav aria-label="Breadcrumb" className="town-crumbs">
              <Link href="/transfers">Airport transfers</Link>
              <span aria-hidden="true"> / </span>
              <span aria-current="page">{name}</span>
            </nav>
            <h1 className="town-h1">{areaHeading(area)}</h1>
          </div>

          <div className="town-price">
            <p className="town-price-who">
              {only ? `From ${from.short}, for ${INCLUDED_WORDS}` : usual.every ? `Every hotel here, for ${INCLUDED_WORDS}` : `Most hotels here (${usual.count} of ${usual.of}), for ${INCLUDED_WORDS}`}
            </p>
            <div className="town-price-row">
              <p className="town-price-fare">
                <span className="town-amt">${usual.oneWayUsd}</span> <span className="town-unit">one way</span>
              </p>
              <p className="town-price-fare">
                <span className="town-amt">${usual.roundTripUsd}</span> <span className="town-unit">round trip</span>
              </p>
            </div>
            <p className="town-price-note">
              {extraGuestLine()} All-in, and locked when you pay.
              {usual.every ? '' : ` Every hotel's own fare is on its page (${fareWords(fares.oneWay)} one way).`}
            </p>
            <a href={action.href} id="town-cta" className="town-cta">
              {action.label}
              <Arrow dir={only ? 'right' : 'down'} />
            </a>
            {PICKUP_QUOTE ? (
              <figure className="town-proof">
                <blockquote>
                  <p>&ldquo;{PICKUP_QUOTE.quote}&rdquo;</p>
                </blockquote>
                <figcaption>{PICKUP_QUOTE.name}, {PICKUP_QUOTE.note}</figcaption>
              </figure>
            ) : null}
          </div>

          <div className="town-hero-map">
            <AreaMap area={area} drive={driveShort(home)} />
            <table className="town-airports" id="party">
              <caption>What your party pays</caption>
              <thead>
                <tr>
                  <th scope="col">Party</th>
                  <th scope="col">One way</th>
                  <th scope="col">Round trip</th>
                </tr>
              </thead>
              <tbody>
                {parties.map((p, i) => (
                  <tr key={p.guests} className={i === 0 ? 'is-home' : undefined}>
                    <th scope="row"><span className="town-airports-city">{p.guests}</span></th>
                    <td>${p.oneWay}</td>
                    <td>${p.roundTrip}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <ul className="town-chips" aria-label="Every ride includes">
            <li><Check />Flight tracked</li>
            <li><Check />Met at arrivals with your name</li>
            <li><Check />{refundPct}% back if you cancel within {CANCELLATION_WINDOW_HOURS} hours of booking</li>
          </ul>
        </div>
      </section>

      {only ? (
        <section className="town-hotels" id="hotels" aria-labelledby="town-hotels-h">
          <div className="container town-wrap">
            <h2 id="town-hotels-h" className="town-h2">One fare, to the port&rsquo;s gate.</h2>
            <p className="town-lede">
              Joining a ship, leaving one, or meeting friends off one: the ride is the same price in either direction,
              between {airportLabel(HOME_AIRPORT)} and the port on Bay Street. Flying out the day your ship docks? Flights to
              the United States clear US customs in Nassau, so be at the airport three hours before yours.
            </p>
            <ul className="town-list">
              <li>
                <Link href={`/transfers/${only.id}`} prefetch={false} className="town-row">
                  <span className="town-row-name">{only.name}</span>
                  <Arrow className="town-row-arrow" />
                </Link>
              </li>
            </ul>
          </div>
        </section>
      ) : (
        <section className="town-hotels" id="hotels" aria-labelledby="town-hotels-h">
          <div className="container town-wrap">
            <h2 id="town-hotels-h" className="town-h2">Where are you staying?</h2>
            <p className="town-lede">Pick your hotel and book the ride on its own page.</p>
            <AreaHotelList
              hotels={hotels.map((h) => ({ key: h.key, name: h.name, shortName: h.shortName, reopens: h.reopens, other: h.other }))}
              fare={`${areaFareSentence(area)} The drive is ${driveWords(home)}.`}
              areaName={name}
              search={named > 10}
              labelledBy="town-hotels-h"
            />
          </div>
        </section>
      )}

      <ReviewCarousel
        headingId="town-reviews-h"
        className="rv--area"
        action={{ label: action.label, href: action.href, arrow: only ? 'right' : 'up', note: `${fareWords(fares.oneWay)} one way from ${from.short}, for ${INCLUDED_WORDS}.` }}
      />

      <section className="town-steps" aria-labelledby="town-steps-h">
        <div className="container town-wrap">
          <h2 id="town-steps-h" className="town-h2">How the ride goes</h2>
          <ol className="town-steps-list">
            {steps.map((s, i) => (
              <li key={s.title} className="town-step">
                <span className="town-step-icon">{STEP_ICONS[i]}</span>
                <span className="town-step-text">
                  <span className="town-step-title">{s.title}</span>
                  <span className="town-step-body">{s.body}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="town-faq" aria-labelledby="town-faq-h">
        <div className="container town-wrap">
          <h2 id="town-faq-h" className="town-h2">Questions about the ride to {place}</h2>
          <div className="town-faq-list">
            {faqs.map((f, i) => (
              <details key={f.q} className="town-faq-item" open={i === 0}>
                <summary><h3>{f.q}</h3></summary>
                <p>{f.a}</p>
              </details>
            ))}
          </div>
          <p className="town-again">
            <a href={action.href} className="town-cta town-cta--again">
              {action.label}
              <Arrow dir={only ? 'right' : 'up'} />
            </a>
          </p>
        </div>
      </section>

      <nav className="town-others" aria-labelledby="town-others-h">
        <div className="container town-wrap">
          <h2 id="town-others-h" className="town-h2">Other areas we drive to</h2>
          <ul className="town-others-list">
            {neighbours.map((a) => {
              const z = areaZone(a, HOME_AIRPORT)!
              return (
                <li key={a.slug}>
                  <Link href={areaPath(a)} prefetch={false} className="town-other">
                    <span className="town-other-name">{areaName(a)}</span>{' '}
                    <span className="town-other-meta">{`$${areaFares(a).oneWay.min} one way, ${driveShort(z)}`}</span>
                    <Arrow className="town-row-arrow" />
                  </Link>
                </li>
              )
            })}
          </ul>
          <p className="town-all">
            <Link href="/transfers">All airport transfers, and the fare for any hotel</Link>
          </p>
          {PARTNER_LISTING && PARTNER_REVIEWS.length ? (
            <p className="town-rating-note">
              The reviews on this page are of our local team in Nassau on {PARTNER_LISTING.site}
              {PARTNER_RATING ? (PARTNER_RATING.count ? ` (${PARTNER_RATING.score} from ${PARTNER_RATING.count} reviews)` : ` (rated ${PARTNER_RATING.score} there)`) : ''}, quoted word for word.
            </p>
          ) : null}
        </div>
      </nav>
      <AreaStickyBar label={area.mapName} from={`$${usual.oneWayUsd} one way`} action={action} />
      <Footer />
    </div>
  )
}
