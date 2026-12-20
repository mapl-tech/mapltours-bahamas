/**
 * The business itself as structured data (the TravelAgency app/layout.tsx puts on every page), built here so it can
 * be tested. Every page's own structured data points at it by ORGANIZATION_ID (provider, brand, publisher).
 *
 * Its price range is worked out from the real lowest and highest of what it sells. It gives no map point, which would
 * imply a storefront the business does not have, and the island, not the country, as its region.
 */
import { experiences, isZonePriced, singleExperiences, slugify, zonePrices, type Experience } from './experiences'
import { DESTINATIONS, getTransferPrice } from './airport-transfers'
import { BRAND, CONTACT_EMAIL, COUNTRY, COUNTRY_CODE, COUNTRY_SHORT, SITE_ORIGIN, brandProfiles } from './region'
import { isTourPaused } from './tour-pause'
import { ORGANIZATION_ID } from './structured-data'

/** The tours that lead the catalogue entity, one of each kind people come for. A paused tour here fails the build. */
export const FEATURED_TOURS = [201, 202, 203]
for (const id of FEATURED_TOURS) {
  if (isTourPaused(id)) throw new Error(`lib/organization-ld FEATURED_TOURS offers tour ${id}, which is paused (lib/tour-pause)`)
}

const tourById = (id: number): Experience => {
  const e = experiences.find((x) => x.id === id)
  if (!e) throw new Error(`tour ${id} is not in the catalog`)
  return e
}

/** Every price a tour's headline can show: one, or one per pickup area. */
const headlinePrices = (e: Experience): number[] => (isZonePriced(e.pricing) ? zonePrices(e.pricing, 1).map((z) => z.price) : [e.price])

/** A featured tour as the catalogue's offer: its page, on sale, its headline price (a range over its pickup areas when it has several). */
function catalogOffer(e: Experience) {
  const prices = headlinePrices(e)
  const url = `${SITE_ORIGIN}/experience/${slugify(e.title)}`
  return {
    '@type': 'Offer',
    url,
    availability: 'https://schema.org/InStock',
    priceCurrency: 'USD',
    ...(prices.length > 1
      ? { priceSpecification: { '@type': 'PriceSpecification', minPrice: String(Math.min(...prices)), maxPrice: String(Math.max(...prices)), priceCurrency: 'USD' } }
      : { price: String(prices[0]) }),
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
    // Every place the business serves: the country and each island on the ride card.
    areaServed: [
      { '@type': 'Country', name: COUNTRY },
      ...Array.from(new Set(DESTINATIONS.map((d) => d.parish))).sort().map((name) => ({ '@type': 'AdministrativeArea', name })),
    ],
    priceRange: `$${low} to $${high}`,
    // The brand's own profiles (lib/region brandProfiles): its social accounts that exist and its Google listing, so
    // search and answer engines tie them to this business. Never a platform's home page, never a sister site's.
    sameAs: brandProfiles().map((p) => p.url),
    // aggregateRating intentionally omitted: there are no reviews of this site yet, and Google rejects "self-serving"
    // ratings on the business itself.
    hasOfferCatalog: {
      '@type': 'OfferCatalog',
      name: `${COUNTRY_SHORT} Tours & Airport Transfers`,
      itemListElement: FEATURED_TOURS.map(tourById).map(catalogOffer),
    },
  }
}
