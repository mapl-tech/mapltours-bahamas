/**
 * The business itself as structured data (the TravelAgency app/layout.tsx puts on every page), built here so it can
 * be tested. Every page's own structured data points at it by ORGANIZATION_ID (provider, brand, publisher).
 *
 * Its price range is worked out from the real lowest and highest of what it sells. It gives no map point, which would
 * imply a storefront the business does not have, and the islands it works on, not the country, as its region.
 */
import { isZonePriced, singleExperiences, slugify, zonePrices, type Experience } from './experiences'
import { DESTINATIONS, cheapestFare, getTransferPrice } from './airport-transfers'
import { BRAND, CONTACT_EMAIL, COUNTRY, COUNTRY_CODE, HOME_CITY, SITE_ORIGIN, brandProfiles } from './region'
import { ORGANIZATION_ID } from './structured-data'
import { tourOffer } from './tour-offer'

/**
 * Where the business works: each island on the ride card (New Providence, Paradise Island), placed in the country. Never
 * the country itself: its drivers work on these two islands only (llms.txt, /press), and an engine that reads "The
 * Bahamas" as the area served offers a ride on Grand Bahama or Exuma. /transfers' service says the same.
 */
export function areaServedPlaces(): Array<{ '@type': 'AdministrativeArea'; name: string; containedInPlace: { '@type': 'Country'; name: string } }> {
  return Array.from(new Set(DESTINATIONS.map((d) => d.parish))).sort().map((name) => ({
    '@type': 'AdministrativeArea' as const,
    name,
    containedInPlace: { '@type': 'Country' as const, name: COUNTRY },
  }))
}

/** Every price a tour's headline can show: one, or one per pickup area. */
const headlinePrices = (e: Experience): number[] => (isZonePriced(e.pricing) ? zonePrices(e.pricing, 1).map((z) => z.price) : [e.price])

/**
 * A tour on sale as the catalogue's offer: its page's own offer (lib/tour-offer: what the price buys, for how many, and
 * what each guest after that adds), and the tour it sells. Never a bare price: "$180" read alone is a price per person.
 */
function catalogOffer(e: Experience) {
  const url = `${SITE_ORIGIN}/experience/${slugify(e.title)}`
  return {
    ...tourOffer(e, url),
    itemOffered: { '@type': 'TouristTrip', '@id': `${url}#tour`, name: e.title, description: e.description, url },
  }
}

/** The lowest and highest price the business sells at: every tour on sale's headline price and every one-way ride fare. */
export function priceSpan(): { low: number; high: number } {
  const oneWay = DESTINATIONS.map((d) => getTransferPrice(d.id, 'one_way')).filter((n): n is number => typeof n === 'number')
  const tours = singleExperiences.flatMap(headlinePrices)
  return { low: Math.min(...oneWay, ...tours), high: Math.max(...oneWay, ...tours) }
}

export function organizationJsonLd(description: string) {
  const { low, high } = priceSpan()
  return {
    '@context': 'https://schema.org',
    '@type': 'TravelAgency',
    '@id': ORGANIZATION_ID,
    name: BRAND,
    url: SITE_ORIGIN,
    // Google wants a crawlable raster logo (>=112px); the SVG favicon route is not reliable for this.
    logo: `${SITE_ORIGIN}/brand/mapl-icon-1024.png`,
    description,
    // The brand's own line, as its share image says it (app/opengraph-image.tsx).
    slogan: `Discover ${COUNTRY} beyond the resort.`,
    email: CONTACT_EMAIL,
    contactPoint: {
      '@type': 'ContactPoint',
      contactType: 'customer service',
      email: CONTACT_EMAIL,
      availableLanguage: ['English'],
    },
    // The island it works on. No street address and no map point: it sells online, with no storefront to walk into.
    address: {
      '@type': 'PostalAddress',
      addressCountry: COUNTRY_CODE,
      addressRegion: 'New Providence',
    },
    // Every place the business serves: each island on the ride card, in the country (areaServedPlaces).
    areaServed: areaServedPlaces(),
    priceRange: `$${low} to $${high}`,
    // The brand's own profiles (lib/region brandProfiles): its social accounts that exist and its Google listing, so
    // search and answer engines tie them to this business. Never a platform's home page, never a sister site's.
    sameAs: brandProfiles().map((p) => p.url),
    // aggregateRating intentionally omitted: there are no reviews of this site yet, and Google rejects "self-serving"
    // ratings on the business itself.
    // Everything it sells: every tour on sale (a paused one is not: singleExperiences), then the airport transfers,
    // whose own service and offers are /transfers' (its @id).
    hasOfferCatalog: {
      '@type': 'OfferCatalog',
      name: `${HOME_CITY} Tours & Airport Transfers`,
      itemListElement: [
        ...singleExperiences.map(catalogOffer),
        {
          '@type': 'Offer',
          url: `${SITE_ORIGIN}/transfers`,
          availability: 'https://schema.org/InStock',
          priceCurrency: 'USD',
          priceSpecification: { '@type': 'PriceSpecification', minPrice: String(cheapestFare('one_way')), priceCurrency: 'USD' },
          itemOffered: { '@type': 'TaxiService', '@id': `${SITE_ORIGIN}/transfers#service`, name: 'Private airport transfers', url: `${SITE_ORIGIN}/transfers` },
        },
      ],
    },
  }
}
