import type { Metadata } from 'next'
import TransfersView from '@/components/transfers/TransfersView'
import { ZONES, DESTINATIONS, INCLUDED_PASSENGERS, INCLUDED_WORDS, MAX_TRANSFER_PASSENGERS, extraGuestWords, getTransferPrice, zoneFromPrice, reopensAhead } from '@/lib/airport-transfers'
import { TRANSFER_FAQS } from '@/lib/airport-transfers-content'
import { HERO } from '@/lib/images'
import { AIRPORTS, AIRPORT_CODES } from '@/lib/airports'
import { BRAND, COUNTRY, COUNTRY_CODE, SITE_ORIGIN } from '@/lib/region'
import { areaLinks, driveWords } from '@/lib/transfer-areas'
import { areaServedPlaces } from '@/lib/organization-ld'
import { pageMetadata } from '@/lib/page-metadata'
import { shareImage, transfersCard } from '@/lib/og/card-data'
import { transfersDescription, transfersTitle } from '@/lib/seo-copy'
import { ridePageName } from '@/lib/ride-pages'
import { ORGANIZATION_ID } from '@/lib/structured-data'

const SITE_URL = SITE_ORIGIN
const PAGE_URL = `${SITE_URL}/transfers`
const listAnd = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)
/** "Nassau airport": the airports, read from lib/airports. */
const AIRPORT_NAMES = listAnd(AIRPORT_CODES.map((c) => AIRPORTS[c].short))
/** "Paradise Island, Cable Beach, Downtown Nassau, ...": each area once, read from the card. */
const AREA_NAMES = listAnd(Array.from(new Set(Object.values(ZONES).map((z) => z.label.split(' & ')[0]))))
const upperFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** What a fare covers, as an offer states it: the one-way offers' words, then the round trips' (an extra guest adds more to two rides). */
const COVERS_ROUND_TRIP = `For ${INCLUDED_WORDS} in a private vehicle; each extra guest adds ${extraGuestWords('round_trip')} to a round trip, up to ${MAX_TRANSFER_PASSENGERS}. One fare for every hotel in the area.`
const COVERS = `For ${INCLUDED_WORDS} in a private vehicle; each extra guest adds ${extraGuestWords('one_way')} one way, up to ${MAX_TRANSFER_PASSENGERS}. One fare for every hotel in the area.`
// The searched words and the lowest one-way fare first (60 characters at most before the layout's brand suffix),
// the areas and the fare in the description: every figure from the fare card (lib/seo-copy).
export const metadata: Metadata = {
  ...pageMetadata({
    title: transfersTitle(),
    description: transfersDescription(),
    path: '/transfers',
    image: shareImage(transfersCard()),
  }),
  keywords: [
    'Nassau airport transfer',
    'NAS airport transfer',
    'Nassau airport to Atlantis',
    'Nassau airport to Paradise Island',
    'Nassau airport to Baha Mar',
    'Nassau airport to Cable Beach',
    'Nassau airport to cruise port',
    'Nassau airport to downtown',
    'Lynden Pindling airport transfer',
    'Nassau airport taxi price',
    'Nassau private transfer',
    'Bahamas airport transfer',
  ],
}

/**
 * Build the structured-data payload the /transfers page emits. Google and
 * LLM crawlers ingest these as separate entities:
 *
 *  • Service, the offering, with an AggregateOffer and price range that
 *    renders as a rich price snippet in some search UIs.
 *  • FAQPage, the full FAQ, which Google can surface as "People also ask".
 *  • BreadcrumbList, home > transfers crumb trail.
 */
function buildStructuredData() {
  const allOneWay = DESTINATIONS.map((d) => getTransferPrice(d.id, 'one_way') ?? 0).filter(Boolean)
  const allRound = DESTINATIONS.map((d) => getTransferPrice(d.id, 'round_trip') ?? 0).filter(Boolean)
  const minPrice = Math.min(...allOneWay)
  const maxPrice = Math.max(...allRound)

  const serviceSchema = {
    '@context': 'https://schema.org',
    // TaxiService is the schema.org subtype for ground transport; it inherits
    // everything Service has but classifies the page precisely for
    // airport-transfer intent in search engines and AI crawlers.
    '@type': 'TaxiService',
    '@id': `${PAGE_URL}#service`,
    serviceType: 'Airport transfer',
    name: `${BRAND}, Private Airport Transfers`,
    description:
      `Private fixed-price airport transfers from ${AIRPORT_NAMES} to hotels, resorts, villas and the cruise port in Nassau and Paradise Island, ${COUNTRY}: ${AREA_NAMES}. Private drivers, flight tracking, your driver waiting at arrivals with your name, flexible cancellation within 48 hours of booking.`,
    image: HERO.startsWith('http') ? HERO : `${SITE_URL}${HERO}`,
    url: PAGE_URL,
    brand: { '@type': 'Brand', name: BRAND },
    // The layout's Organization, by @id: one business across every page's structured data.
    provider: {
      '@type': 'Organization',
      '@id': ORGANIZATION_ID,
      name: BRAND,
      url: SITE_URL,
      logo: `${SITE_URL}/brand/mapl-icon-1024.png`,
    },
    // Geographic coverage: every area on the fare card, so search engines tie
    // the service to each.
    // The islands it drives on, in the country; never the whole country (lib/organization-ld areaServedPlaces).
    areaServed: areaServedPlaces(),
    // Where the service starts: the airports (lib/airports), each with its code and coordinates, as the channel's
    // serviceLocation (a Place). `location` is not a property of a Service (schema.org): a validator drops it.
    availableChannel: {
      '@type': 'ServiceChannel',
      serviceUrl: PAGE_URL,
      availableLanguage: ['en'],
      serviceLocation: AIRPORT_CODES.map((code) => ({
        '@type': 'Airport',
        name: AIRPORTS[code].name,
        iataCode: code,
        address: { '@type': 'PostalAddress', addressLocality: AIRPORTS[code].city, addressRegion: AIRPORTS[code].province, addressCountry: COUNTRY_CODE },
        geo: { '@type': 'GeoCoordinates', latitude: AIRPORTS[code].lat, longitude: AIRPORTS[code].lng },
      })),
    },
    offers: {
      '@type': 'AggregateOffer',
      priceCurrency: 'USD',
      lowPrice: String(minPrice),
      highPrice: String(maxPrice),
      offerCount: Object.keys(ZONES).length * 2,
      availability: 'https://schema.org/InStock',
      offers: Object.values(ZONES).flatMap((z) => [
        {
          '@type': 'Offer',
          name: `One-way transfer, ${z.label}, from ${z.airport}`,
          // One fare for every hotel in the area, so the price itself, for the party it covers.
          price: String(zoneFromPrice(z.code, 'one_way')),
          eligibleQuantity: { '@type': 'QuantitativeValue', minValue: 1, maxValue: INCLUDED_PASSENGERS, unitText: 'passengers' },
          priceSpecification: {
            '@type': 'PriceSpecification',
            minPrice: String(zoneFromPrice(z.code, 'one_way')),
            priceCurrency: 'USD',
          },
          priceCurrency: 'USD',
          availability: 'https://schema.org/InStock',
          areaServed: z.label,
          // The drive in words ("About 25 to 45 minutes"): the card's own "25–45 min" carries an en dash.
          description: `${upperFirst(driveWords(z))}. ${COVERS}`,
        },
        {
          '@type': 'Offer',
          name: `Round-trip transfer, ${z.label}, from ${z.airport}`,
          price: String(zoneFromPrice(z.code, 'round_trip')),
          eligibleQuantity: { '@type': 'QuantitativeValue', minValue: 1, maxValue: INCLUDED_PASSENGERS, unitText: 'passengers' },
          priceSpecification: {
            '@type': 'PriceSpecification',
            minPrice: String(zoneFromPrice(z.code, 'round_trip')),
            priceCurrency: 'USD',
          },
          priceCurrency: 'USD',
          availability: 'https://schema.org/InStock',
          areaServed: z.label,
          description: `${upperFirst(driveWords(z))}, both ways. ${COVERS_ROUND_TRIP}`,
        },
      ]),
    },
    hasOfferCatalog: {
      '@type': 'OfferCatalog',
      name: 'Airport-transfer destinations',
      // Every entry carries its real fare, from getTransferPrice, the same
      // function the checkout prices with, so a published figure cannot drift
      // from the charged one.
      itemListElement: DESTINATIONS.map((d) => {
        const ow = getTransferPrice(d.id, 'one_way')
        // Kept deliberately lean, because every field is paid for once per
        // hotel and again in the RSC payload. The offer is the one-way ride (the
        // figure people compare on); each area's round trip is its own offer
        // above, and the hotel's page has both. A round trip once rode here in a
        // priceSpecification, which schema.org reads as this same offer's price:
        // one offer, two prices. Who the fare covers is stated once on the
        // service above rather than repeated on every offer.
        return {
          '@type': 'Offer',
          name: 'One way',
          priceCurrency: 'USD',
          ...(ow != null ? { price: String(ow) } : {}),
          // A resort shut for renovation is not in stock, and saying so beats
          // quoting a fare for a closed hotel.
          availability: reopensAhead(d.reopens)
            ? 'https://schema.org/PreOrder'
            : 'https://schema.org/InStock',
          // The ride itself, with its own page, not the hotel as a place: what is sold is the transfer to it.
          itemOffered: {
            '@type': 'TaxiService',
            name: `${AIRPORTS[d.airport].short} (${d.airport}) to ${ridePageName(d)} private transfer`,
            url: `${SITE_URL}/transfers/${d.id}`,
          },
        }
      }),
    },
  }

  const faqSchema = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: TRANSFER_FAQS.map((f) => ({
      '@type': 'Question',
      name: f.q,
      acceptedAnswer: {
        '@type': 'Answer',
        text: f.a,
      },
    })),
  }

  const breadcrumbs = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
      { '@type': 'ListItem', position: 2, name: 'Airport transfers', item: PAGE_URL },
    ],
  }

  return { serviceSchema, faqSchema, breadcrumbs }
}

// The activity line changes hourly, so the page cannot be baked at build
// time. Five minutes means a new hour's figures appear within five minutes of
// the hour turning.
//
// To show REAL bookings instead, swap the import for getRealTransferActivity
// and await it; it returns null on a quiet day and the line hides itself.
export const revalidate = 300

export default function TransfersPage() {
  const { serviceSchema, faqSchema, breadcrumbs } = buildStructuredData()
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(serviceSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs) }}
      />
      <TransfersView hotelDirectory areas={areaLinks()} />
    </>
  )
}
