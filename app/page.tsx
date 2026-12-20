import type { Metadata } from 'next'
import FeedView from '@/components/FeedView'
import { cheapestFare } from '@/lib/airport-transfers'
import { TRANSFER_AREAS, areaFares, areaName, areaPath } from '@/lib/transfer-areas'
import { AREA_PHOTOS } from '@/lib/images'
import { pageMetadata } from '@/lib/page-metadata'
import { homeCard, shareImage } from '@/lib/og/card-data'
import { HOME_TITLE, homeDescription } from '@/lib/seo-copy'
import { BRAND, SITE_ORIGIN } from '@/lib/region'
import { BLOG_POSTS } from '@/lib/blog'
import { ORGANIZATION_ID, WEBSITE_ID } from '@/lib/structured-data'

// The brand first, then what it sells (title.absolute: no suffix after it), and a description whose every figure is
// worked out from the rate card and the catalogue (lib/seo-copy). The share card is the site's own (/og/home: the
// home page's headline and lede, no prices: lib/og/card-data), the card every page without one of its
// own shares too.
export const metadata: Metadata = pageMetadata({
  title: { absolute: HOME_TITLE },
  description: homeDescription(),
  path: '/',
  image: shareImage(homeCard()),
})

/**
 * The site itself, for search engines and assistants: its name, its publisher (the layout's Organization, by @id)
 * and its search, which /explore runs on the server (app/explore/page.tsx reads ?q= and the list in its HTML is
 * already filtered).
 */
const WEBSITE_LD = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  '@id': WEBSITE_ID,
  url: SITE_ORIGIN,
  name: BRAND,
  inLanguage: 'en',
  publisher: { '@id': ORGANIZATION_ID },
  potentialAction: {
    '@type': 'SearchAction',
    target: { '@type': 'EntryPoint', urlTemplate: `${SITE_ORIGIN}/explore?q={search_term_string}` },
    'query-input': 'required name=search_term_string',
  },
}

// Read on the server from the fare card: each part of the island with its photo, its page and its lowest one-way fare.
const AREAS = TRANSFER_AREAS.map((a) => ({
  name: areaName(a),
  href: areaPath(a),
  image: AREA_PHOTOS[a.slug].src,
  imagePosition: AREA_PHOTOS[a.slug].position,
  fromUsd: areaFares(a).oneWay.min,
}))

/** The guides a guest planning the trip reads first, by address; one that is gone is simply not shown. */
const GUIDE_SLUGS = ['nassau-airport-transfer-prices', 'one-day-in-nassau-from-a-cruise-ship', 'where-to-stay-nassau']
const GUIDES = GUIDE_SLUGS.flatMap((slug) => {
  const p = BLOG_POSTS.find((x) => x.slug === slug)
  return p ? [{ href: `/blog/${p.slug}`, title: p.title, image: p.image, imagePosition: p.imagePosition ?? '50% 50%', readTime: p.readTime }] : []
})

export default function Home() {
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(WEBSITE_LD) }} />
      <FeedView rideFrom={cheapestFare('one_way')} areas={AREAS} guides={GUIDES} />
    </>
  )
}
