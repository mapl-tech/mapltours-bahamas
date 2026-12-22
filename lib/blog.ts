/**
 * The journal: every post, and the cards some of them end on. Server code reads it all from here; the index page, a
 * client component, imports lib/blog-types instead, so no article reaches its JavaScript.
 *
 * Every price, drive and rule in a post is read from where the site keeps it (lib/blog-prices, lib/blog-words), and the
 * checks below fail the build when a post leads nowhere.
 */
import { dayStartInstant } from './local-time'
import { AUTO_POSTS } from './blog-auto'
import { BLOG_ROUTE_CARDS, RIDE_POSTS } from './blog-posts-rides'
import { BLOG_TOUR_CARDS, TOUR_POSTS } from './blog-posts-tours'
import { GUIDE_POSTS } from './blog-posts-guides'
import { blockStrings, type BlogPost } from './blog-types'

export * from './blog-types'
export { MAPL_AUTHOR } from './blog-author'
export { BLOG_ROUTE_CARDS, BLOG_TOUR_CARDS }

/** In the order the journal shows them: the fares and the rides first, then the days out, then planning the trip. */
const HAND_POSTS: BlogPost[] = [...RIDE_POSTS, ...TOUR_POSTS, ...GUIDE_POSTS]

export const BLOG_POSTS: BlogPost[] = [...HAND_POSTS, ...AUTO_POSTS]

export function getPostBySlug(slug: string): BlogPost | undefined {
  return BLOG_POSTS.find((p) => p.slug === slug)
}

/** A slug that names no post would be a dead link, a missing card or a related story that never shows: it fails the build. */
for (const p of BLOG_POSTS) {
  if (BLOG_POSTS.filter((x) => x.slug === p.slug).length > 1) throw new Error(`Two posts share the address /blog/${p.slug}`)
  const linked = Array.from(p.body.flatMap(blockStrings).join(' ').matchAll(/\]\(\/blog\/([a-z0-9-]+)\)/g), (m) => m[1])
  for (const slug of [...linked, ...(p.relatedSlugs ?? [])]) {
    if (!getPostBySlug(slug)) throw new Error(`/blog/${p.slug} leads to /blog/${slug}, which is not a post`)
  }
}
for (const slug of [...Object.keys(BLOG_ROUTE_CARDS), ...Object.keys(BLOG_TOUR_CARDS)]) {
  if (!getPostBySlug(slug)) throw new Error(`A booking card is set for /blog/${slug}, which is not a post`)
}

export function getRelatedPosts(post: BlogPost, limit = 3): BlogPost[] {
  const explicit = (post.relatedSlugs ?? []).map(getPostBySlug).filter((p): p is BlogPost => !!p)
  if (explicit.length >= limit) return explicit.slice(0, limit)

  const rest = BLOG_POSTS.filter((p) => p.slug !== post.slug && !explicit.some((e) => e.slug === p.slug))
  return [...explicit, ...rest].slice(0, limit)
}

/**
 * A post's date ("2026-12-20", as the posts write it) as the instant its day began in Nassau, in ISO with its zone
 * ("2026-12-20T05:00:00.000Z"): for the structured data, the share tags and the sitemap. A bare date has no zone (Google
 * asks for one), and read as UTC midnight it is 7 PM the evening before in Nassau.
 */
export function postInstantIso(ymd: string): string {
  return new Date(dayStartInstant(ymd)).toISOString()
}
