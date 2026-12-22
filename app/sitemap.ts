import { MetadataRoute } from 'next'
import { experiences, slugify } from '@/lib/experiences'
import { BLOG_POSTS, postInstantIso } from '@/lib/blog'
import { DESTINATIONS } from '@/lib/airport-transfers'
import { SITE_ORIGIN } from '@/lib/region'
import { TRANSFER_AREAS, areaPath } from '@/lib/transfer-areas'
import { isTourPaused } from '@/lib/tour-pause'
import { isIndexedRidePage } from '@/lib/ride-pages'

/**
 * Only pages meant for search results, and lastmod only where it is a real date: a blog post's own updatedAt (or
 * publishedAt), and the journal's index, which changes when its newest post does. Every other page used to say it
 * had changed at the moment of the build, so each deploy told Google that 290 pages were new, and Google learns to
 * ignore a lastmod that is always "now" (Search Console, Nov 24 2026). The tour pages and the ride pages are drawn
 * from the catalogue and the rate card, which carry no date of their own, so they have none; Google then schedules
 * those crawls itself.
 *
 * Left out, though their pages stay up and linked: a paused tour (lib/tour-pause), whose page is noindex,follow; and
 * each area's "Other hotel or villa" ride page (lib/ride-pages isIndexedRidePage), noindex,follow too.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const baseUrl = SITE_ORIGIN
  // The start of the post's day in Nassau, not UTC midnight (the evening before there): lib/blog postInstantIso.
  const postDate = (p: (typeof BLOG_POSTS)[number]) => new Date(postInstantIso(p.updatedAt ?? p.publishedAt))
  const newestPost = BLOG_POSTS.length ? new Date(Math.max(...BLOG_POSTS.map((p) => postDate(p).getTime()))) : undefined

  const staticPages = [
    { url: baseUrl, changeFrequency: 'weekly' as const, priority: 1.0 },
    { url: `${baseUrl}/explore`, changeFrequency: 'weekly' as const, priority: 0.9 },
    { url: `${baseUrl}/transfers`, changeFrequency: 'weekly' as const, priority: 0.85 },
    { url: `${baseUrl}/blog`, ...(newestPost ? { lastModified: newestPost } : {}), changeFrequency: 'weekly' as const, priority: 0.8 },
    { url: `${baseUrl}/about`, changeFrequency: 'monthly' as const, priority: 0.7 },
    { url: `${baseUrl}/contact`, changeFrequency: 'monthly' as const, priority: 0.6 },
    { url: `${baseUrl}/help`, changeFrequency: 'monthly' as const, priority: 0.6 },
    { url: `${baseUrl}/gifts`, changeFrequency: 'monthly' as const, priority: 0.6 },
    { url: `${baseUrl}/safety`, changeFrequency: 'monthly' as const, priority: 0.5 },
    { url: `${baseUrl}/accessibility`, changeFrequency: 'monthly' as const, priority: 0.5 },
    { url: `${baseUrl}/careers`, changeFrequency: 'monthly' as const, priority: 0.5 },
    { url: `${baseUrl}/partner`, changeFrequency: 'monthly' as const, priority: 0.6 },
    { url: `${baseUrl}/connect`, changeFrequency: 'monthly' as const, priority: 0.6 },
    { url: `${baseUrl}/press`, changeFrequency: 'monthly' as const, priority: 0.5 },
    { url: `${baseUrl}/terms`, changeFrequency: 'yearly' as const, priority: 0.3 },
    { url: `${baseUrl}/privacy`, changeFrequency: 'yearly' as const, priority: 0.3 },
  ]

  const experiencePages = experiences
    .filter((exp) => !isTourPaused(exp.id))
    .map((exp) => ({
      url: `${baseUrl}/experience/${slugify(exp.title)}`,
      changeFrequency: 'weekly' as const,
      priority: 0.8,
    }))

  const blogPages = BLOG_POSTS.map((post) => ({
    url: `${baseUrl}/blog/${post.slug}`,
    lastModified: postDate(post),
    changeFrequency: 'monthly' as const,
    priority: post.featured ? 0.75 : 0.65,
  }))

  // One URL per hotel, and the cruise port's. An ad or an assistant lands on these, so they need to be crawlable in
  // their own right rather than living only behind the picker on /transfers. Canonical form is the lower-case id; a
  // title-cased spelling resolves to the same page and canonicalises here. /transfers links every one
  // (HotelDirectory), so the sitemap is not their only way in.
  const transferPages = DESTINATIONS.filter(isIndexedRidePage).map((d) => ({
    url: `${baseUrl}/transfers/${d.id}`,
    changeFrequency: 'monthly' as const,
    priority: 0.7,
  }))

  // One URL per ride area (Dec 12 2026): every hotel there, its fare from each airport, the drive and the answers
  // travellers ask. /transfers links every one (HotelDirectory's "By area"), and each hotel page links its own area.
  const areaPages = TRANSFER_AREAS.map((a) => ({
    url: `${baseUrl}${areaPath(a)}`,
    changeFrequency: 'monthly' as const,
    priority: 0.75,
  }))

  return [...staticPages, ...experiencePages, ...blogPages, ...areaPages, ...transferPages]
}
