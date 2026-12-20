import type { Metadata } from 'next'
import { BRAND, SITE_ORIGIN } from './region'
import { siteCardImage } from './og/card-data'

/**
 * One page's head, said the same way on every surface that reads it: the <title>, the meta description, the
 * canonical, the Open Graph card (Facebook, WhatsApp, iMessage, LinkedIn) and the X card.
 *
 * Why one helper (Dec 12 2026): Next merges `openGraph` and `twitter` per key, shallowly. A page that set its own
 * `openGraph` and no `twitter` kept the home page's twitter:title and twitter:description (the ride pages, /partner);
 * a page that set `openGraph` without `siteName` or `locale` lost them (hotel, area, tour and blog pages); a page that
 * set no `openGraph` at all kept the home page's og:title, og:description and no og:url (/explore). Every field here
 * is set every time, from one title and one description.
 *
 * `image`: the page's own share card (lib/og/card-data shareImage: a tour, an area, a hotel, a guide, /explore,
 * /gifts, /transfers). Left out, the page shares the site's own card, the home page's (Dec 12 2026): Next applies a
 * folder's opengraph-image file only to a page whose `openGraph` names no image, and a page that set its own
 * `openGraph` without one (every page here) went out with no image at all, so About, Contact, Gifts and the other
 * footer pages unfurled bare. Always written now, the same on og:image and twitter:image. A path is made absolute on
 * this site's own address: a social crawler has no page to resolve it against.
 */
export interface ShareImage {
  url: string
  width?: number
  height?: number
  alt?: string
}

export interface PageMetadataInput {
  /** The page's part of the <title>, before the layout's " | MAPL Tours Bahamas"; or { absolute } for the whole title. */
  title: string | { absolute: string }
  description: string
  /** The page's own path ("/explore", "/blog/x"): the canonical and og:url. "/" for the home page. */
  path: string
  image?: ShareImage
  type?: 'website' | 'article'
  /** Out of search results, links still followed: noindex,follow. */
  noindex?: boolean
  /** Extra Open Graph fields for an article (publishedTime, modifiedTime, section, authors). */
  article?: { publishedTime?: string; modifiedTime?: string; section?: string; authors?: string[] }
  keywords?: string[]
}

/** The layout's title template appends this to every page's own title (app/layout.tsx `title.template`). */
export const TITLE_SUFFIX = ` | ${BRAND}`

/** A site path or an outside address, as an absolute URL on this site's own address. */
export function absoluteUrl(pathOrUrl: string): string {
  return /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : new URL(pathOrUrl, SITE_ORIGIN).toString()
}

/** The page's canonical address: the origin alone for "/", never a trailing slash. */
export function canonicalUrl(path: string): string {
  return path === '/' || path === '' ? SITE_ORIGIN : `${SITE_ORIGIN}${path.startsWith('/') ? path : `/${path}`}`
}

/** The <title> as a browser shows it, the layout's suffix included. */
export function fullTitle(title: PageMetadataInput['title']): string {
  return typeof title === 'string' ? `${title}${TITLE_SUFFIX}` : title.absolute
}

export function pageMetadata({ title, description, path, image, type = 'website', noindex = false, article, keywords }: PageMetadataInput): Metadata {
  const url = canonicalUrl(path)
  // The card's title is the page's own words: the brand is og:site_name, and the X card names the site from it.
  const socialTitle = typeof title === 'string' ? title : title.absolute
  const card = image ?? siteCardImage()
  const images = [{ ...card, url: absoluteUrl(card.url) }]
  return {
    title,
    description,
    ...(keywords?.length ? { keywords } : {}),
    alternates: { canonical: url },
    openGraph: {
      type,
      url,
      title: socialTitle,
      description,
      siteName: BRAND,
      locale: 'en_US',
      images,
      ...(type === 'article' && article ? article : {}),
    },
    twitter: {
      card: 'summary_large_image',
      title: socialTitle,
      description,
      // The same card as Open Graph's, by the same address, with its size and words.
      images: images.map((i) => ({ url: i.url, ...(i.width ? { width: i.width } : {}), ...(i.height ? { height: i.height } : {}), ...(i.alt ? { alt: i.alt } : {}) })),
    },
    // Only a page kept out of search says anything: the layout's robots (index, follow, large previews) stands otherwise.
    ...(noindex ? { robots: { index: false, follow: true, googleBot: { index: false, follow: true } } } : {}),
  }
}
