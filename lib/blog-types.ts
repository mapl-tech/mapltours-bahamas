/**
 * The journal's shapes, and the small functions that need no article behind them.
 *
 * Apart from lib/blog on purpose: the journal's index is a client component (components/BlogIndex), and lib/blog holds
 * every article, so importing a date formatter from there put all ten guides in that page's JavaScript. Server code
 * reads everything from lib/blog, which re-exports this file.
 */

export type BlogCategory = 'Stories' | 'Guides' | 'Food' | 'Culture' | 'Adventure'

export type BlogBlock =
  | { type: 'p'; text: string }
  | { type: 'h2'; text: string }
  | { type: 'quote'; text: string; attribution?: string }
  | { type: 'image'; src: string; caption?: string }
  | { type: 'list'; items: string[] }
  /** Questions people actually search; rendered open on the page and emitted as FAQPage schema. */
  | { type: 'faq'; items: { q: string; a: string }[] }
  /**
   * A real table: fares, hours and drive times read best, and are quoted most exactly by AI answers, as rows.
   * The first cell of each row is its header. Cells take the same [text](/path) links as a paragraph.
   */
  | { type: 'table'; caption: string; head: string[]; rows: string[][] }
  /**
   * Where a guide's outside facts come from: official pages first, linked out. Post copy itself links internally only
   * (the page's withLinks), so a source is listed here, and every url must be https.
   */
  | { type: 'sources'; items: { label: string; url: string }[] }

export interface BlogAuthor {
  name: string
  role: string
  initials: string
}

export interface BlogPost {
  slug: string
  title: string
  /** The <title> when the headline is longer than a search result shows (the layout adds " | MAPL Tours Bahamas"). */
  seoTitle?: string
  excerpt: string
  category: BlogCategory
  image: string
  /** Where a crop of the photo keeps its subject ("30% 50%"), as a tour card's imagePosition: the index card is portrait. */
  imagePosition?: string
  /** What the photo shows, for its alt text and its caption. */
  imageAlt?: string
  readTime: number
  publishedAt: string
  author: BlogAuthor
  featured?: boolean
  body: BlogBlock[]
  relatedSlugs?: string[]
  /** Set when a post is substantially rewritten; feeds dateModified. */
  updatedAt?: string
}

/**
 * A post as a list shows it: everything but the article. The /blog index is a client component, so whatever it is
 * handed is written into the page's HTML, and whole posts would put every article there.
 */
export type BlogCard = Pick<BlogPost, 'slug' | 'title' | 'excerpt' | 'category' | 'image' | 'imagePosition' | 'imageAlt' | 'readTime' | 'publishedAt' | 'author' | 'featured'>

export function toBlogCard(p: BlogPost): BlogCard {
  return {
    slug: p.slug, title: p.title, excerpt: p.excerpt, category: p.category, image: p.image, imagePosition: p.imagePosition,
    imageAlt: p.imageAlt, readTime: p.readTime, publishedAt: p.publishedAt, author: p.author, featured: p.featured,
  }
}

/** The words a reader reads in a block, as strings: what word counts, price checks and copy checks read. */
export function blockStrings(b: BlogBlock): string[] {
  switch (b.type) {
    case 'list': return b.items
    case 'faq': return b.items.flatMap((x) => [x.q, x.a])
    case 'image': return b.caption ? [b.caption] : []
    case 'table': return [b.caption, ...b.head, ...b.rows.flat()]
    case 'sources': return b.items.map((x) => x.label)
    default: return [b.text]
  }
}

export const BLOG_CATEGORIES: (BlogCategory | 'All')[] = [
  'All',
  'Stories',
  'Guides',
  'Food',
  'Culture',
  'Adventure',
]

export function formatPostDate(iso: string): string {
  const d = new Date(iso)
  // UTC on both sides: a date-only ISO string is UTC midnight, so the visitor's own zone
  // showed the day before west of UTC and the page failed to hydrate.
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
}
