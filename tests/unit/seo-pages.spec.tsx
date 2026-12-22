import { describe, test, expect, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync } from 'node:fs'

// The pages' own views are large client components; these tests read what the routes say about themselves.
vi.mock('@/components/FeedView', () => ({ default: () => null }))
vi.mock('@/components/ExploreView', () => ({ default: () => null }))
vi.mock('@/components/BlogIndex', () => ({ default: () => null }))
vi.mock('@/components/transfers/TransfersView', () => ({ default: () => null }))

import Home, { metadata as homeMetadata } from '../../app/page'
import { generateMetadata as exploreMetadata } from '../../app/explore/page'
import TransfersPage, { metadata as transfersMetadata } from '../../app/transfers/page'
import { generateMetadata as areaMetadata } from '../../app/transfers/to/[area]/page'
import BlogPage, { generateMetadata as blogMetadata } from '../../app/blog/page'
import { generateMetadata as postMetadata } from '../../app/blog/[slug]/page'
import { BRAND, COUNTRY, COUNTRY_CODE, SITE_ORIGIN, SOCIAL_PLATFORM_HOMES, brandProfiles } from '../../lib/region'
import { cheapestFare, DESTINATIONS, getTransferPrice } from '../../lib/airport-transfers'
import { singleExperiences, slugify } from '../../lib/experiences'
import { BLOG_POSTS, blockStrings } from '../../lib/blog'
import { HOME_AIRPORT, TRANSFER_AREAS, areaBySlug, areaFares, areaPath, areaZone, driveWords } from '../../lib/transfer-areas'
import { absoluteUrl, canonicalUrl, pageMetadata, TITLE_SUFFIX } from '../../lib/page-metadata'
import { exploreCard, homeCard, shareImage } from '../../lib/og/card-data'
import { BLOG_NAME, BLOG_TITLE, DESCRIPTION_MAX, EXPLORE_TITLE, HOME_TITLE, TITLE_MAX, lowestTourPrice, tourKinds } from '../../lib/seo-copy'
import { ORGANIZATION_ID, WEBSITE_ID } from '../../lib/structured-data'
import { organizationJsonLd, priceSpan } from '../../lib/organization-ld'
import { tourPriceFacts } from '../../lib/tour-facts'

const ldOf = (html: string) => Array.from(html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g), (m) => JSON.parse(m[1]))

describe('lib/page-metadata: one page\'s head, the same on every card', () => {
  test('title, description, canonical, Open Graph and X card from one title and one description', () => {
    const m = pageMetadata({ title: 'A page', description: 'What it is.', path: '/a', image: { url: '/media/a.webp', width: 10, height: 5, alt: 'A' } })
    expect(m.title).toBe('A page')
    expect(m.alternates?.canonical).toBe(`${SITE_ORIGIN}/a`)
    expect(m.openGraph).toMatchObject({ type: 'website', url: `${SITE_ORIGIN}/a`, title: 'A page', description: 'What it is.', siteName: BRAND, locale: 'en_US' })
    expect((m.openGraph as { images: unknown[] }).images).toEqual([{ url: `${SITE_ORIGIN}/media/a.webp`, width: 10, height: 5, alt: 'A' }])
    expect(m.twitter).toMatchObject({ card: 'summary_large_image', title: 'A page', description: 'What it is.' })
    expect(m.robots).toBeUndefined()
  })

  test('without an image the site\'s own card is written, on Open Graph and X alike; noindex keeps links followed', () => {
    const m = pageMetadata({ title: { absolute: 'Whole title' }, description: 'D.', path: '/', noindex: true })
    // A page that sets its own openGraph without an image would go out with none (Next applies a folder's
    // opengraph-image only to a page whose openGraph it writes itself), and its link would unfurl bare.
    const site = shareImage(homeCard())
    expect((m.openGraph as { images: unknown[] }).images).toEqual([site])
    expect((m.twitter as { images: unknown[] }).images).toEqual([site])
    expect(m.openGraph?.title).toBe('Whole title')
    expect(m.alternates?.canonical).toBe(SITE_ORIGIN)
    expect(m.robots).toMatchObject({ index: false, follow: true })
  })

  test('addresses are absolute on this site\'s own host', () => {
    expect(absoluteUrl('https://x.test/a')).toBe('https://x.test/a')
    expect(absoluteUrl('/og/home?v=1')).toBe(`${SITE_ORIGIN}/og/home?v=1`)
    expect(canonicalUrl('')).toBe(SITE_ORIGIN)
    expect(TITLE_SUFFIX).toBe(` | ${BRAND}`)
  })
})

const titleOf = (meta: { title?: unknown }) => (typeof meta.title === 'string' ? meta.title : (meta.title as { absolute: string }).absolute)

describe('the main pages\' titles and descriptions: searched words first, every number worked out', () => {
  const pages = async () => [
    { path: '/', meta: homeMetadata },
    { path: '/explore', meta: exploreMetadata() },
    { path: '/transfers', meta: transfersMetadata },
    ...TRANSFER_AREAS.map((a) => ({ path: areaPath(a), meta: areaMetadata({ params: { area: a.slug } }) })),
    { path: '/blog', meta: blogMetadata() },
    ...BLOG_POSTS.map((p) => ({ path: `/blog/${p.slug}`, meta: postMetadata({ params: { slug: p.slug } }) })),
  ]

  test('each has its own canonical, og:url, site name and locale, and its X card says what its Open Graph card says', async () => {
    for (const { path, meta } of await pages()) {
      const url = path === '/' ? SITE_ORIGIN : `${SITE_ORIGIN}${path}`
      expect(meta.alternates?.canonical, path).toBe(url)
      expect(meta.openGraph, path).toMatchObject({ url, siteName: BRAND, locale: 'en_US', description: meta.description })
      expect(meta.twitter, path).toMatchObject({ card: 'summary_large_image', title: meta.openGraph?.title, description: meta.description })
      const said = `${titleOf(meta)} ${meta.description}`
      expect(said, path).not.toMatch(/meet-and-greet|\bjermaine\b/i)
      // A range is said with "to", never a dash.
      expect(said, path).not.toMatch(/[–—]/)
    }
  })

  test('each title fits the 60 characters a results page shows before the brand, each description its 160', async () => {
    const long = (await pages()).flatMap(({ path, meta }) => [
      // The home page's title leads with the brand and is whole as it stands.
      ...(path !== '/' && titleOf(meta).length > TITLE_MAX ? [`${path} title, ${titleOf(meta).length}: ${titleOf(meta)}`] : []),
      ...(meta.description!.length > DESCRIPTION_MAX ? [`${path} description, ${meta.description!.length}: ${meta.description}`] : []),
    ])
    expect(long).toEqual([])
  })

  test('home: the brand, then Nassau transfers and tours; the lowest fare, the count and the lowest tour price', () => {
    expect(homeMetadata.title).toEqual({ absolute: HOME_TITLE })
    expect(HOME_TITLE).toBe(`${BRAND}: Nassau Airport Transfers & Tours`)
    // The cruise port is the rides' (a ride goes to or from it); the ride to the dolphins, one of the tours, never
    // starts there, so the line does not promise it of every tour.
    expect(homeMetadata.description).toBe(
      `Private Nassau airport transfers from $${cheapestFare('one_way')} for two, to your hotel, villa or the cruise port, and ${singleExperiences.length} private tours from $${lowestTourPrice()} for your group. Book online.`,
    )
    expect(lowestTourPrice()).toBe(Math.min(...singleExperiences.map((e) => tourPriceFacts(e).amount)))
    // The site's own card, named: the same address the pages without a card of their own share.
    expect((homeMetadata.openGraph as { images: Array<{ url: string }> }).images[0].url).toBe(shareImage(homeCard()).url)
  })

  test('/explore has its own card and /blog the site\'s; /blog names its subject first', () => {
    const explore = exploreMetadata()
    const blog = blogMetadata()
    expect(explore.title).toBe(EXPLORE_TITLE)
    expect(blog.title).toBe(BLOG_TITLE)
    expect((explore.openGraph as { images: Array<{ url: string }> }).images[0].url).toBe(shareImage(exploreCard()).url)
    expect((blog.openGraph as { images: Array<{ url: string }> }).images[0].url).toBe(shareImage(homeCard()).url)
    // "for your group", or "per group" where the five kinds of tour leave no room for it within 160 characters.
    expect(explore.description).toMatch(new RegExp(`^${singleExperiences.length} private Nassau tours from \\$${lowestTourPrice()} (for your|per) group: `))
    // Every kind on sale is named, the ride to the dolphins among them.
    for (const k of tourKinds()) expect(explore.description).toContain(k)
    expect(tourKinds()).toContain('a ride to the dolphins')
  })

  test('/transfers: the lowest one-way fare in the title', () => {
    // A fare covers one or two guests, so the title says whose it is.
    expect(transfersMetadata.title).toBe(`Nassau Airport Transfers from $${cheapestFare('one_way')} for Two`)
    expect(cheapestFare('one_way')).toBe(Math.min(...DESTINATIONS.map((d) => getTransferPrice(d.id, 'one_way') ?? Infinity)))
  })

  test('an area page: its fare in the title, its drive and both fares in the description', () => {
    for (const a of TRANSFER_AREAS) {
      const m = areaMetadata({ params: { area: a.slug } })
      const f = areaFares(a)
      expect(m.title, a.slug).toMatch(/^(Nassau|NAS) Airport to .+ Transfer, /)
      expect(m.title, a.slug).toContain(`$${f.oneWay.min}`)
      expect(m.description, a.slug).toContain(driveWords(areaZone(a, HOME_AIRPORT)!))
      // One fare covers an area, whichever hotel it is.
      expect([f.oneWay.max, f.roundTrip.max], a.slug).toEqual([f.oneWay.min, f.roundTrip.min])
      expect(m.description, a.slug).toContain(`$${f.oneWay.min} one way or $${f.roundTrip.min} round trip for one or two guests`)
    }
    expect(areaMetadata({ params: { area: 'paradise-island' } }).title).toBe(`Nassau Airport to Paradise Island Transfer, $${areaFares(areaBySlug('paradise-island')!).oneWay.min} for Two`)
  })
})

describe('structured data', () => {
  test('the home page names the site, its publisher and its search, which /explore runs on the server', () => {
    const [site] = ldOf(renderToStaticMarkup(<Home />))
    expect(site).toMatchObject({
      '@type': 'WebSite', '@id': WEBSITE_ID, url: SITE_ORIGIN, name: BRAND, inLanguage: 'en',
      publisher: { '@id': ORGANIZATION_ID },
      potentialAction: { '@type': 'SearchAction', target: { urlTemplate: `${SITE_ORIGIN}/explore?q={search_term_string}` }, 'query-input': 'required name=search_term_string' },
    })
    expect(WEBSITE_ID).toBe(`${SITE_ORIGIN}/#website`)
    expect(ORGANIZATION_ID).toBe(`${SITE_ORIGIN}/#organization`)
  })

  test('the business: its @id, a price range from the real lowest and highest prices, no map point, a contact point', () => {
    const org = organizationJsonLd('Description.')
    const fares = DESTINATIONS.map((d) => getTransferPrice(d.id, 'one_way')!)
    const tours = singleExperiences.map((e) => tourPriceFacts(e).amount)
    expect(priceSpan()).toEqual({ low: Math.min(...fares, ...tours), high: Math.max(...fares, ...tours) })
    expect(org).toMatchObject({
      '@type': 'TravelAgency', '@id': ORGANIZATION_ID, name: BRAND,
      priceRange: `$${priceSpan().low} to $${priceSpan().high}`,
      address: { addressCountry: COUNTRY_CODE, addressRegion: 'New Providence' },
      contactPoint: { '@type': 'ContactPoint', contactType: 'customer service', availableLanguage: ['English'] },
    })
    expect(COUNTRY_CODE).toBe('BS')
    expect(org.slogan).toBeTruthy()
    expect(org).not.toHaveProperty('geo')
    // The same as: the brand's own accounts and listings, every one it has and nothing else (none yet; socials.spec.tsx
    // holds what the first one does). Never a platform's home page or a sister site's.
    expect(org.sameAs).toEqual(brandProfiles().map((p) => p.url))
    for (const url of org.sameAs) {
      expect(Object.values(SOCIAL_PLATFORM_HOMES)).not.toContain(url)
      expect(url).not.toMatch(/jamaica|dominican|mapltoursdr/i)
    }
    // Every place it says it serves is on the fare card, an island in the country; never the whole country, which an
    // engine would read as rides on every island.
    expect(org.areaServed.map((p) => p.name)).toEqual(Array.from(new Set(DESTINATIONS.map((d) => d.parish))).sort())
    for (const p of org.areaServed) expect(p).toMatchObject({ '@type': 'AdministrativeArea', containedInPlace: { '@type': 'Country', name: COUNTRY } })
    // Everything it sells: every tour on sale, then the airport transfers (/transfers' own service).
    const items = org.hasOfferCatalog.itemListElement
    expect(items).toHaveLength(singleExperiences.length + 1)
    singleExperiences.forEach((e, i) => {
      expect(items[i].url).toBe(`${SITE_ORIGIN}/experience/${slugify(e.title)}`)
      expect(items[i].availability).toBe('https://schema.org/InStock')
      expect(items[i].itemOffered).not.toHaveProperty('touristType')
    })
    const rides = items[items.length - 1] as { url: string; itemOffered: { '@id': string }; priceSpecification: { minPrice: string } }
    expect(rides.url).toBe(`${SITE_ORIGIN}/transfers`)
    expect(rides.itemOffered['@id']).toBe(`${SITE_ORIGIN}/transfers#service`)
    expect(rides.priceSpecification.minPrice).toBe(String(cheapestFare('one_way')))
    // The layout uses it, its first script still the whitespace fix (tests/unit/head-whitespace-fix.spec.ts).
    expect(readFileSync('app/layout.tsx', 'utf8')).toContain('organizationJsonLd(DESCRIPTION)')
  })

  test('/transfers lists each hotel\'s ride as a TaxiService with a name and its page; the journal\'s images are absolute', () => {
    const lds = ldOf(renderToStaticMarkup(<TransfersPage />))
    const service = lds.find((l) => l['@type'] === 'TaxiService')
    expect(service.provider['@id']).toBe(ORGANIZATION_ID)
    for (const o of service.hasOfferCatalog.itemListElement) {
      expect(o.itemOffered['@type']).toBe('TaxiService')
      expect(o.itemOffered.name).toMatch(/ private transfer$/)
      const page = o.itemOffered.url.replace(`${SITE_ORIGIN}/transfers/`, '')
      expect(DESTINATIONS.find((d) => d.id === page), o.itemOffered.url).toBeTruthy()
    }
    const [blog, crumbs] = ldOf(renderToStaticMarkup(<BlogPage />))
    expect(blog.name).toBe(BLOG_NAME)
    for (const p of blog.blogPost) expect(p.image).toMatch(/^https:\/\//)
    expect(crumbs.itemListElement.map((c: { name: string }) => c.name)).toEqual(['Home', BLOG_NAME])
  })
})

describe('the journal links the area pages where it names an area to stay in or ride to', () => {
  const links = (slug: string) => {
    const post = BLOG_POSTS.find((p) => p.slug === slug)!
    return Array.from(post.body.flatMap(blockStrings).join(' ').matchAll(/\]\((\/transfers\/to\/[a-z-]+)\)/g), (m) => m[1])
  }
  test('every area link is to an area that has a page', () => {
    const paths = new Set(TRANSFER_AREAS.map(areaPath))
    for (const p of BLOG_POSTS) for (const l of links(p.slug)) expect(paths.has(l), `${p.slug}: ${l}`).toBe(true)
  })
  test('the fares guide and the where-to-stay guide link all seven; each route guide links the area it rides to', () => {
    for (const slug of ['nassau-airport-transfer-prices', 'where-to-stay-nassau']) expect(new Set(links(slug)), slug).toEqual(new Set(TRANSFER_AREAS.map(areaPath)))
    for (const [slug, area] of [
      ['nassau-airport-to-atlantis-paradise-island', 'paradise-island'],
      ['nassau-airport-to-baha-mar-cable-beach', 'cable-beach'],
      ['nassau-airport-to-cruise-port', 'cruise-port'],
    ]) expect(links(slug), slug).toContain(`/transfers/to/${area}`)
    // Half the journal leads a reader to the page that prices their ride.
    expect(BLOG_POSTS.filter((p) => links(p.slug).length > 0).length).toBeGreaterThanOrEqual(Math.floor(BLOG_POSTS.length / 2))
  })
})
