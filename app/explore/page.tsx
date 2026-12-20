import type { Metadata } from 'next'
import ExploreView from '@/components/ExploreView'
import { pageMetadata } from '@/lib/page-metadata'
import { exploreCard, shareImage } from '@/lib/og/card-data'
import { EXPLORE_TITLE, exploreDescription } from '@/lib/seo-copy'

// Its own title, description and canonical on every card (it used to carry the home page's og:title and
// og:description, and no og:url), the count and the lowest price worked out from the catalogue (lib/seo-copy). The
// share image is its own card (/og/explore: the count and the kinds of tour, no price: lib/og/card-data). A
// search (?q=) is the same page: the canonical is /explore.
export function generateMetadata(): Metadata {
  return pageMetadata({
    title: EXPLORE_TITLE,
    description: exploreDescription(),
    path: '/explore',
    image: shareImage(exploreCard()),
  })
}

/**
 * The catalogue hub, and until now the emptiest page on the site.
 *
 * ExploreView is a client component, which is fine: 'use client' means it
 * hydrates, not that it skips server rendering. What actually emptied the page
 * was useSearchParams() inside it. That hook forces the nearest Suspense
 * boundary to bail out of prerendering, and the boundary here had no fallback,
 * so Next emitted nothing at all: 28KB of shell, zero headings, zero links to
 * any tour. Every footer Destinations link, every blog catalogue link and a
 * priority 0.9 sitemap entry all landed on a blank document.
 *
 * Reading the query on the server and handing it down as a prop removes the
 * bail-out, so the grid, the headings and every tour link are in the
 * HTML. searchParams makes this route dynamic, which is the correct trade: a
 * rendered dynamic page beats an empty static one.
 */
export default function ExplorePage({
  searchParams,
}: {
  searchParams?: { q?: string | string[] }
}) {
  const q = Array.isArray(searchParams?.q) ? searchParams?.q[0] : searchParams?.q
  return <ExploreView initialQuery={q ?? ''} />
}
