import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import Image from 'next/image'
import Link from 'next/link'
import Footer from '@/components/Footer'
import { BRAND, COUNTRY, COUNTRY_CODE, HOME_CITY, SITE_ORIGIN } from '@/lib/region'
import { pageMetadata } from '@/lib/page-metadata'
import { BLOG_NAME } from '@/lib/seo-copy'
import { blogCard, shareImage } from '@/lib/og/card-data'
import { ORGANIZATION_ID } from '@/lib/structured-data'
import { getDestination, getTransferPrice, INCLUDED_WORDS } from '@/lib/airport-transfers'
import { AIRPORTS } from '@/lib/airports'
import { extraGuestLine } from '@/lib/transfer-areas'
import { minutes, sameFareThere, wordCount } from '@/lib/blog-words'
import { CANCELLATION_SUMMARY } from '@/lib/refund-pricing'
import { extraTourGuestSentence, hoursWords, picksUpAtPort, priceRuleLines, tourPath, tourPriceFacts } from '@/lib/tour-facts'
import {
  BLOG_POSTS,
  BLOG_ROUTE_CARDS,
  BLOG_TOUR_CARDS,
  getPostBySlug,
  getRelatedPosts,
  formatPostDate,
  type BlogBlock,
  type BlogPost,
  postInstantIso,
} from '@/lib/blog'
import Arrow from '@/components/ui/Arrow'
import { experiences } from '@/lib/experiences'

const SITE_URL = SITE_ORIGIN

function ArticleJsonLd({ post }: { post: BlogPost }) {
  const url = `${SITE_URL}/blog/${post.slug}`
  const data = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    mainEntityOfPage: { '@type': 'WebPage', '@id': url },
    headline: post.title,
    description: post.excerpt,
    articleSection: post.category,
    wordCount: wordCount(post.body),
    // Absolute: a crawler reading the JSON-LD alone has no page to resolve a path against.
    image: [new URL(post.image, SITE_URL).toString()],
    datePublished: postInstantIso(post.publishedAt),
    dateModified: postInstantIso(post.updatedAt ?? post.publishedAt),
    inLanguage: 'en-US',
    // The byline is the brand itself (lib/blog-author), so it is an Organization; a named writer would be a Person.
    author: post.author.name === BRAND
      ? { '@type': 'Organization', '@id': ORGANIZATION_ID, name: BRAND, url: SITE_URL }
      : { '@type': 'Person', name: post.author.name, jobTitle: post.author.role },
    // The layout's Organization, by @id.
    publisher: {
      '@type': 'Organization',
      '@id': ORGANIZATION_ID,
      name: BRAND,
      url: SITE_URL,
      logo: { '@type': 'ImageObject', url: `${SITE_URL}/brand/mapl-icon-1024.png` },
    },
    about: {
      '@type': 'Place',
      name: `${HOME_CITY}, ${COUNTRY}`,
      address: { '@type': 'PostalAddress', addressLocality: HOME_CITY, addressCountry: COUNTRY_CODE },
    },
  }

  const faq = post.body.flatMap((b) => (b.type === 'faq' ? b.items : []))

  const breadcrumbs = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE_URL },
      { '@type': 'ListItem', position: 2, name: BLOG_NAME, item: `${SITE_URL}/blog` },
      { '@type': 'ListItem', position: 3, name: post.title, item: url },
    ],
  }

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbs) }}
      />
      {faq.length > 0 && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify({
            '@context': 'https://schema.org',
            '@type': 'FAQPage',
            mainEntity: faq.map((i) => ({
              '@type': 'Question',
              name: i.q,
              acceptedAnswer: { '@type': 'Answer', text: i.a.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') },
            })),
          }) }}
        />
      )}
    </>
  )
}

export function generateStaticParams() {
  return BLOG_POSTS.map((p) => ({ slug: p.slug }))
}

export function generateMetadata({
  params,
}: {
  params: { slug: string }
}): Metadata {
  const post = getPostBySlug(params.slug)
  if (!post) return { title: 'Post not found' }

  // The same title and description on every card, with og:site_name and og:locale (lib/page-metadata). The share image
  // is the guide's own card (/og/blog/<slug>: its photo and search title; lib/og/card-data).
  return {
    ...pageMetadata({
      title: post.seoTitle ?? post.title,
      description: post.excerpt,
      path: `/blog/${post.slug}`,
      image: shareImage(blogCard(post)),
      type: 'article',
      article: {
        publishedTime: postInstantIso(post.publishedAt),
        modifiedTime: postInstantIso(post.updatedAt ?? post.publishedAt),
        section: post.category,
        authors: [post.author.name],
      },
    }),
    authors: [{ name: post.author.name }],
  }
}

/* ─── Primitives ─── */

function Kicker({
  children,
  color = 'var(--text-tertiary)',
  size = 12,
}: {
  children: React.ReactNode
  color?: string
  size?: number
}) {
  return (
    <span
      style={{
        fontFamily: 'var(--font-dm-sans)',
        fontWeight: 600,
        fontSize: size,
        textTransform: 'uppercase',
        letterSpacing: '0.22em',
        color,
      }}
    >
      {children}
    </span>
  )
}

function AuthorMonogram({ initials, size = 44 }: { initials: string; size?: number }) {
  return (
    <span
      style={{
        width: size, height: size, borderRadius: '50%',
        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
        border: '1px solid var(--accent)',
        color: 'var(--gold-text)',
        fontFamily: 'var(--font-dm-sans)',
        fontWeight: 700,
        fontSize: size * 0.38,
        letterSpacing: '0.02em',
        flexShrink: 0,
        background: 'transparent',
      }}
    >
      {initials}
    </span>
  )
}

/* ─── Block renderer ─── */

/**
 * Inline `[text](/path)` inside a paragraph, a list item, a table cell or an answer. A link in the middle of a sentence
 * is followed far more often than one set apart at the end, so it is parsed here and there is no `link` block.
 *
 * INTERNAL PATHS ONLY. The href must start with a single "/", so an author
 * cannot introduce javascript:, data:, or an offsite link through post copy.
 * Anything else is left as literal text rather than silently dropped, so a
 * mistake is visible in the article instead of invisible in the markup.
 */
const LINK_RE = /\[([^\]\n]+)\]\((\/[^)\s]*)\)/g

function withLinks(words: string): React.ReactNode {
  // "3 PM" never breaks across two lines, which a narrow table cell would do.
  const text = words.replace(/(\d) (AM|PM)\b/g, '$1\u00a0$2')
  if (!text.includes('](')) return text
  const nodes: React.ReactNode[] = []
  let last = 0
  let m: RegExpExecArray | null
  LINK_RE.lastIndex = 0
  while ((m = LINK_RE.exec(text)) !== null) {
    if (m.index > last) nodes.push(text.slice(last, m.index))
    nodes.push(
      <Link
        key={`${m.index}-${m[2]}`}
        href={m[2]}
        style={{ color: 'var(--accent-text)', textDecoration: 'underline', textUnderlineOffset: 3 }}
      >
        {m[1]}
      </Link>,
    )
    last = m.index + m[0].length
  }
  if (last < text.length) nodes.push(text.slice(last))
  return nodes
}

/**
 * A table column of words ("Daily, 10 AM to 6 PM") reads from the left and wraps; a column of figures ("$61", "25 to
 * 45 min") lines up on the right and never breaks. Told apart by the longest cell, so no guide has to say.
 */
const isWorded = (rows: string[][], col: number) => rows.some((r) => r[col].replace(/\]\([^)]*\)|\[/g, '').length > 14)

function Block({ block, isFirst }: { block: BlogBlock; isFirst: boolean }) {
  switch (block.type) {
    case 'h2':
      return (
        <>
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <span
              aria-hidden
              style={{
                display: 'block',
                width: 40,
                height: 1,
                background: 'var(--accent)',
                margin: '40px auto 24px',
              }}
            />
          </div>
          <h2
            style={{
              fontFamily: 'var(--font-dm-sans)',
              fontWeight: 700,
              fontSize: 'var(--fs-h2)',
              color: 'var(--text-primary)',
              lineHeight: 1.2,
              letterSpacing: '-0.02em',
              marginBottom: 20,
              textAlign: 'center',
            }}
          >
            {block.text}
          </h2>
        </>
      )
    case 'p':
      if (isFirst) {
        const first = block.text.charAt(0)
        const rest = block.text.slice(1)
        return (
          <p
            className="blog-lead-para"
            style={{
              fontFamily: 'var(--font-dm-sans)',
              fontSize: 19,
              color: 'var(--text-primary)',
              lineHeight: 1.72,
              marginBottom: 28,
            }}
          >
            <span
              style={{
                float: 'left',
                fontFamily: 'var(--font-dm-sans)',
                fontWeight: 700,
                fontSize: 82,
                lineHeight: 0.88,
                color: 'var(--accent-text)',
                paddingRight: 12,
                paddingTop: 6,
                fontStyle: 'normal',
              }}
            >
              {first}
            </span>
            {withLinks(rest)}
          </p>
        )
      }
      return (
        <p
          style={{
            fontFamily: 'var(--font-dm-sans)',
            fontWeight: 400,
            fontSize: 18,
            color: 'var(--text-primary)',
            lineHeight: 1.78,
            marginBottom: 26,
          }}
        >
          {withLinks(block.text)}
        </p>
      )
    case 'quote':
      return (
        <blockquote
          style={{
            margin: '48px auto',
            maxWidth: 580,
            textAlign: 'center',
            padding: '0 20px',
          }}
        >
          <span
            aria-hidden
            style={{
              display: 'block',
              fontFamily: 'var(--font-dm-sans)',
              fontSize: 64,
              color: 'var(--accent-text)',
              lineHeight: 0.5,
              marginBottom: 20,
              fontWeight: 700,
            }}
          >
            “
          </span>
          <p
            style={{
              fontFamily: 'var(--font-dm-sans)',
              fontStyle: 'italic',
              fontWeight: 500,
              fontSize: 'clamp(1.25rem, 2.2vw, 1.6rem)',
              color: 'var(--text-primary)',
              lineHeight: 1.42,
              letterSpacing: '-0.01em',
              marginBottom: 20,
            }}
          >
            {block.text}
          </p>
          {block.attribution && (
            <cite
              style={{
                fontFamily: 'var(--font-dm-sans)',
                fontSize: 12,
                fontStyle: 'normal',
                fontWeight: 600,
                color: 'var(--text-tertiary)',
                textTransform: 'uppercase',
                letterSpacing: '0.22em',
              }}
            >
             , {block.attribution}
            </cite>
          )}
        </blockquote>
      )
    case 'image':
      return (
        <figure style={{ margin: '48px -20px' }} className="blog-figure">
          <div
            style={{
              position: 'relative',
              width: '100%',
              aspectRatio: '16 / 9',
              overflow: 'hidden',
              background: 'var(--surface)',
            }}
          >
            <Image
              src={block.src}
              alt={block.caption ?? ''}
              fill sizes="(max-width:900px) 100vw, 780px"
              style={{ objectFit: 'cover' }}
            />
          </div>
          {block.caption && (
            <figcaption
              style={{
                fontFamily: 'var(--font-dm-sans)',
                fontStyle: 'italic',
                fontSize: 13,
                color: 'var(--text-tertiary)',
                marginTop: 14,
                textAlign: 'center',
                padding: '0 20px',
              }}
            >
              {block.caption}
            </figcaption>
          )}
        </figure>
      )
    case 'faq':
      return (
        <section aria-labelledby="blog-questions" className="blog-faq" style={{ margin: '56px 0 36px' }}>
          <h2 id="blog-questions" style={{ fontFamily: 'var(--font-dm-sans)', fontWeight: 700, fontSize: 'var(--fs-h3)', color: 'var(--text-primary)', letterSpacing: '-0.015em', margin: '0 0 12px' }}>Questions people ask</h2>
          {block.items.map((item, i) => (
            <details
              key={i}
              open={i === 0}
              style={{
                borderTop: '1px solid var(--border)',
                padding: '4px 0',
              }}
            >
              <summary
                style={{
                  cursor: 'pointer',
                  listStyle: 'none',
                  minHeight: 44,
                  padding: '8px 0',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 16,
                  fontFamily: 'var(--font-dm-sans)',
                  fontWeight: 600,
                  fontSize: 17,
                  color: 'var(--text-primary)',
                  lineHeight: 1.4,
                }}
              >
                {item.q}
                <span aria-hidden className="blog-faq__mark" />
              </summary>
              <p
                style={{
                  margin: '0 0 14px',
                  fontFamily: 'var(--font-dm-sans)',
                  fontSize: 17,
                  color: 'var(--text-secondary)',
                  lineHeight: 1.65,
                }}
              >
                {withLinks(item.a)}
              </p>
            </details>
          ))}
        </section>
      )
    case 'list':
      return (
        <ul
          style={{
            listStyle: 'none',
            margin: '20px 0 32px',
            padding: 0,
          }}
        >
          {block.items.map((item, i) => (
            <li
              key={i}
              style={{
                position: 'relative',
                paddingLeft: 40,
                marginBottom: 18,
                fontFamily: 'var(--font-dm-sans)',
                fontSize: 17,
                color: 'var(--text-primary)',
                lineHeight: 1.65,
              }}
            >
              <span
                style={{
                  position: 'absolute',
                  left: 0,
                  top: 0,
                  width: 24,
                  fontFamily: 'var(--font-dm-sans)',
                  fontWeight: 700,
                  fontStyle: 'italic',
                  color: 'var(--gold-text)',
                  fontSize: 15,
                }}
              >
                {String(i + 1).padStart(2, '0')}
              </span>
              {withLinks(item)}
            </li>
          ))}
        </ul>
      )
    case 'table': {
      // A real table, for fares, hours and drive times: a caption, column headers and a header cell per row, so a screen
      // reader names every figure and a search or AI answer can quote a row exactly. On a narrow screen the table
      // scrolls inside its own region, which takes keyboard focus so it can be scrolled without a pointer.
      const worded = block.head.map((_, c) => c > 0 && isWorded(block.rows, c))
      return (
        <figure style={{ margin: '24px 0 36px' }}>
          <div className="blog-table-wrap" role="region" aria-label={block.caption} tabIndex={0} style={{ overflowX: 'auto', border: '1px solid var(--border-strong)', borderRadius: 'var(--r-md)', background: 'var(--surface)' }}>
            <table className="blog-table" style={{ width: '100%', borderCollapse: 'collapse', fontFamily: 'var(--font-dm-sans)', fontSize: 15, lineHeight: 1.5, color: 'var(--text-primary)' }}>
              <caption style={{ captionSide: 'top', textAlign: 'left', padding: '14px 16px 10px', fontSize: 14, fontWeight: 700, color: 'var(--text-secondary)' }}>{block.caption}</caption>
              <thead>
                <tr>
                  {block.head.map((h, i) => (
                    <th key={i} scope="col" style={{ textAlign: i === 0 || worded[i] ? 'left' : 'right', verticalAlign: 'bottom', whiteSpace: h.length <= 6 ? 'nowrap' : undefined, padding: '10px 16px', fontSize: 13, fontWeight: 700, color: 'var(--text-secondary)', borderBottom: '1px solid var(--border-strong)', background: 'var(--bg-warm)' }}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, c) => c === 0 ? (
                      <th key={c} scope="row" style={{ textAlign: 'left', verticalAlign: 'top', padding: '10px 16px', fontWeight: 600, borderTop: r ? '1px solid var(--border)' : undefined }}>{withLinks(cell)}</th>
                    ) : (
                      <td key={c} className={worded[c] ? 'blog-table__words' : undefined} style={{ textAlign: worded[c] ? 'left' : 'right', verticalAlign: 'top', padding: '10px 16px', whiteSpace: worded[c] ? 'normal' : 'nowrap', fontVariantNumeric: 'tabular-nums', borderTop: r ? '1px solid var(--border)' : undefined }}>{withLinks(cell)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </figure>
      )
    }
    case 'sources':
      // Where a guide's outside facts come from: official pages, linked out. Only https addresses render as links
      // (any other is printed as text, so a mistake shows instead of hiding in the markup).
      return (
        <section aria-labelledby="blog-sources" style={{ margin: '56px 0 0', paddingTop: 20, borderTop: '1px solid var(--border)' }}>
          <h2 id="blog-sources" style={{ fontFamily: 'var(--font-dm-sans)', fontSize: 15, fontWeight: 700, color: 'var(--text-secondary)', margin: '0 0 10px' }}>Sources</h2>
          <ul style={{ margin: 0, paddingLeft: 18, fontFamily: 'var(--font-dm-sans)', fontSize: 14, lineHeight: 1.6, color: 'var(--text-secondary)' }}>
            {block.items.map((x, i) => (
              <li key={i} style={{ marginBottom: 6 }}>
                {/^https:\/\//.test(x.url)
                  ? <a href={x.url} target="_blank" rel="noopener noreferrer" style={{ color: 'var(--gold-text)', textDecoration: 'underline', textUnderlineOffset: 3 }}>{x.label}<span className="visually-hidden"> (opens in a new tab)</span></a>
                  : `${x.label} (${x.url})`}
              </li>
            ))}
          </ul>
        </section>
      )
  }
}

/* ─── Related card ─── */

function RelatedCard({ post }: { post: BlogPost }) {
  return (
    <Link href={`/blog/${post.slug}`} style={{ display: 'block' }}>
      <div
        className="photo-card photo-card--wide"
        style={{
          position: 'relative',
          aspectRatio: '4 / 3',
          overflow: 'hidden',
          marginBottom: 16,
          background: 'var(--surface)',
        }}
      >
        <Image
          src={post.image}
          alt={post.imageAlt ?? ''}
          // The width the photo is drawn at: a 16:9 photo in a 4:3 frame is a third wider than the frame.
          fill sizes="(max-width:700px) 134vw, (max-width:900px) 42vw, 440px"
          style={{ objectFit: 'cover', objectPosition: post.imagePosition }}
        />
      </div>
      <div style={{ marginBottom: 10 }}>
        <Kicker color="var(--gold-text)">
          {post.category}
        </Kicker>
      </div>
      <h3
        style={{
          fontFamily: 'var(--font-dm-sans)',
          fontWeight: 700,
          fontSize: 19,
          lineHeight: 1.22,
          letterSpacing: '-0.015em',
          color: 'var(--text-primary)',
          marginBottom: 10,
        }}
      >
        {post.title}
      </h3>
      <div
        style={{
          fontFamily: 'var(--font-dm-sans)',
          fontSize: 12,
          fontWeight: 600,
          textTransform: 'uppercase',
          letterSpacing: '0.18em',
          color: 'var(--text-tertiary)',
        }}
      >
        By {post.author.name}
      </div>
    </Link>
  )
}

/* ─── The booking card ─── */

/** Whether a guide ends on a card of its own (lib/blog BLOG_ROUTE_CARDS, BLOG_TOUR_CARDS): then that is its one button. */
const hasCard = (slug: string) => slug in BLOG_ROUTE_CARDS || slug in BLOG_TOUR_CARDS

/**
 * The end of a guide about one ride or one tour: what it costs, what that covers, and its own page, where the same
 * price is waiting. Everything is read from the fare card and the catalogue, and the cancellation terms stand under
 * the button, before anyone has to ask.
 */
function BookingCard({ slug }: { slug: string }) {
  const card = rideCard(slug) ?? tourCard(slug)
  if (!card) return null
  return (
    <section
      aria-label={card.label}
      className="blog-card"
      style={{
        marginTop: 44, padding: '24px 26px', borderRadius: 'var(--r-lg)',
        border: '1px solid var(--border-strong)', background: 'var(--bg-warm)',
        fontFamily: 'var(--font-dm-sans)', fontSize: 15, lineHeight: 1.6, color: 'var(--text-secondary)',
      }}
    >
      <p style={{ fontSize: 12, fontWeight: 700, letterSpacing: '0.18em', textTransform: 'uppercase', margin: 0 }}>{card.kicker}</p>
      <h2 style={{ fontSize: 'var(--fs-h3)', fontWeight: 700, letterSpacing: '-0.015em', lineHeight: 1.25, color: 'var(--text-primary)', margin: '10px 0 6px' }}>{card.title}</h2>
      <p style={{ fontSize: 17, color: 'var(--text-primary)', margin: '0 0 8px' }}>{card.price}</p>
      {card.lines.map((l) => <p key={l} style={{ margin: '0 0 8px' }}>{l}</p>)}
      <Link
        href={card.href}
        className="blog-cta"
        style={{
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          minHeight: 48, padding: '0 28px', borderRadius: 9999, marginTop: 8,
          fontSize: 15, fontWeight: 700, textDecoration: 'none',
        }}
      >
        {card.action}<Arrow />
      </Link>
      <p style={{ fontSize: 13, margin: '10px 0 0' }}>{CANCELLATION_SUMMARY.short}.</p>
    </section>
  )
}

interface Card { label: string; kicker: string; title: string; price: React.ReactNode; lines: string[]; href: string; action: string }

/** A guide to one route: the hotel (or the pier) its card is for, at that ride's own fare. */
function rideCard(slug: string): Card | null {
  const dest = BLOG_ROUTE_CARDS[slug] ? getDestination(BLOG_ROUTE_CARDS[slug]) : undefined
  const oneWay = dest ? getTransferPrice(dest.id, 'one_way') : null
  const roundTrip = dest ? getTransferPrice(dest.id, 'round_trip') : null
  if (!dest || oneWay == null || roundTrip == null) return null
  const from = AIRPORTS[dest.airport].short
  return {
    label: `Private ride from ${from} to ${dest.name}`,
    kicker: `Your ride from ${from}`,
    title: `${from} to ${dest.name}`,
    price: <><strong>${oneWay} one way</strong> or <strong>${roundTrip} round trip</strong>, for {INCLUDED_WORDS}{sameFareThere(dest.area)}</>,
    lines: [
      `${extraGuestLine()} The drive is ${minutes(dest.area)}.`,
      'A private car or van for your party alone. Your driver waits at arrivals with your name and follows your flight.',
    ],
    href: `/transfers/${dest.id}`,
    action: 'Book this ride',
  }
}

/** A guide to a day out: its tour, with what the price covers in the catalogue's own words. */
function tourCard(slug: string): Card | null {
  const exp = experiences.find((e) => e.id === BLOG_TOUR_CARDS[slug])
  if (!exp) return null
  return {
    label: `Book the ${exp.title}`,
    kicker: `A private tour in ${HOME_CITY}`,
    title: exp.title,
    price: <><strong>{tourPriceFacts(exp).short}</strong>, {hoursWords(exp)}</>,
    lines: [
      // What the price covers, then what each guest after that adds (lib/tour-facts: the figure, never "a little").
      ...priceRuleLines(exp),
      ...(extraTourGuestSentence(exp) ? [extraTourGuestSentence(exp)!] : []),
      // The pickup the tour really has: the ride to the dolphins starts at a hotel or villa only.
      picksUpAtPort(exp)
        ? `Private: just your group, with your own driver. Pickup at your hotel, ${AIRPORTS.NAS.short} or the cruise port, and back.`
        : 'Private: just your group, with your own driver. Pickup at your hotel or villa, and back.',
    ],
    href: tourPath(exp),
    action: 'See the tour and book',
  }
}

/**
 * The page's own rules. Set as HTML, never as a child of <style>: React writes a quote in a child as &#x27; on the
 * server, the browser does not read entities inside <style>, and the page then fails to hydrate. Nothing from a guest
 * is ever in it (tests/unit/blog-guides.spec.tsx holds every <style> in the journal to this).
 */
const POST_CSS = `
  .blog-cta { background: var(--cta); color: var(--cta-ink); transition: background var(--dur-fast) var(--ease-out); }
  @media (hover: hover) { .blog-cta:hover { background: var(--cta-hover); } }
  .blog-table__words { min-width: 150px; }
  .blog-faq summary::-webkit-details-marker { display: none; }
  .blog-faq__mark { position: relative; flex: none; width: 14px; height: 14px; }
  .blog-faq__mark::before, .blog-faq__mark::after { content: ''; position: absolute; inset: 6px 0; background: var(--accent-text); transition: transform var(--dur-fast) var(--ease-out); }
  .blog-faq__mark::after { transform: rotate(90deg); }
  .blog-faq details[open] .blog-faq__mark::after { transform: rotate(0deg); }
  @media (prefers-reduced-motion: reduce) { .blog-cta, .blog-faq__mark::before, .blog-faq__mark::after { transition: none; } }
  @media (max-width: 700px) {
    .blog-figure { margin-left: 0 !important; margin-right: 0 !important; }
  }
  @media (max-width: 480px) {
    .blog-card { padding: 20px 18px !important; }
    .blog-table__words { min-width: 118px; }
  }
  /* Three across down to a tablet, then one: two would leave the third alone on its row. */
  @media (max-width: 900px) {
    .blog-related-grid { gap: 24px !important; }
  }
  @media (max-width: 700px) {
    .blog-related-grid { grid-template-columns: minmax(0, 1fr) !important; gap: 36px !important; }
  }
`

/* ─── Page ─── */

export default function BlogPostPage({
  params,
}: {
  params: { slug: string }
}) {
  const post = getPostBySlug(params.slug)
  if (!post) notFound()

  const related = getRelatedPosts(post, 3)

  return (
    <article style={{ minHeight: '100vh', paddingTop: 'var(--nav-h)', background: 'var(--bg)' }}>
      <ArticleJsonLd post={post} />
      {/* Editorial banner */}
      <header
        style={{
          borderBottom: '1px solid var(--border-strong)',
          paddingTop: 'var(--nav-h)',
          paddingBottom: 24,
        }}
      >
        <div className="container" style={{ maxWidth: 1120 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              paddingBottom: 18,
              borderBottom: '1px solid var(--border-strong)',
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            {/* A 44px tap area round 18px of text; the negative margin keeps the row's height. */}
            <Link
              href="/blog"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                minHeight: 44,
                margin: '-13px 0',
                fontFamily: 'var(--font-dm-sans)',
                fontSize: 12,
                fontWeight: 600,
                textTransform: 'uppercase',
                letterSpacing: '0.22em',
                color: 'var(--text-primary)',
              }}
            >
              <Arrow dir="left" place="before" />{BLOG_NAME}
            </Link>
            <Kicker>
              {post.category} · {formatPostDate(post.publishedAt)}
            </Kicker>
          </div>
        </div>
      </header>

      {/* Title block, centered, typographic */}
      <div className="container" style={{ maxWidth: 820, textAlign: 'center', padding: '72px 16px 48px' }}>
        <div style={{ marginBottom: 20 }}>
          <Kicker color="var(--gold-text)" size={12}>
            {post.readTime} minute read
          </Kicker>
        </div>
        <h1
          style={{
            fontFamily: 'var(--font-dm-sans)',
            fontWeight: 700,
            fontSize: 'clamp(2rem, 5vw, 3.5rem)',
            lineHeight: 1.08,
            letterSpacing: '-0.028em',
            color: 'var(--text-primary)',
            marginBottom: 24,
          }}
        >
          {post.title}
        </h1>
        <p
          style={{
            fontFamily: 'var(--font-dm-sans)',
            fontStyle: 'italic',
            fontWeight: 400,
            fontSize: 'clamp(1.1rem, 1.9vw, 1.35rem)',
            lineHeight: 1.5,
            color: 'var(--text-secondary)',
            maxWidth: 640,
            margin: '0 auto 36px',
          }}
        >
          {post.excerpt}
        </p>

        {/* Byline */}
        <div
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 14,
            padding: '16px 24px',
            borderTop: '1px solid var(--border-strong)',
            borderBottom: '1px solid var(--border-strong)',
          }}
        >
          <AuthorMonogram initials={post.author.initials} size={40} />
          <div style={{ textAlign: 'left' }}>
            <div
              style={{
                fontFamily: 'var(--font-dm-sans)',
                fontSize: 12,
                fontWeight: 600,
                textTransform: 'uppercase',
                letterSpacing: '0.22em',
                color: 'var(--text-tertiary)',
                marginBottom: 3,
              }}
            >
              Written by
            </div>
            <div
              className="dot-row"
              style={{
                fontFamily: 'var(--font-dm-sans)',
                fontWeight: 700,
                fontSize: 15,
                color: 'var(--text-primary)',
              }}
            >
              <span>{post.author.name}</span>
              <span
                style={{
                  fontStyle: 'italic',
                  fontWeight: 400,
                  color: 'var(--text-tertiary)',
                  fontSize: 13,
                }}
              >
                {post.author.role}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Hero image, framed, not full-bleed */}
      <div className="container" style={{ maxWidth: 1000, paddingBottom: 64 }}>
        <div
          style={{
            position: 'relative',
            aspectRatio: '16 / 9',
            overflow: 'hidden',
            background: 'var(--surface)',
          }}
        >
          <Image
            src={post.image}
            alt={post.imageAlt ?? post.title}
            fill sizes="(max-width:900px) 100vw, 1000px"
            priority
            style={{ objectFit: 'cover', objectPosition: post.imagePosition }}
          />
        </div>
        <p
          style={{
            fontFamily: 'var(--font-dm-sans)',
            fontStyle: 'italic',
            fontSize: 13,
            color: 'var(--text-tertiary)',
            marginTop: 14,
            textAlign: 'center',
          }}
        >
          {post.imageAlt ?? post.title}
        </p>
      </div>

      {/* Body */}
      <div
        className="container blog-body"
        style={{
          maxWidth: 680,
          paddingBottom: 80,
        }}
      >
        {post.body.map((block, i) => (block.type === 'sources' ? null : <Block key={i} block={block} isFirst={i === 0} />))}

        {/* The one button, as soon as the guide has answered: before the sources and the small print, not after them. */}
        <BookingCard slug={post.slug} />

        {/* A guide without a card of its own ends on the one thing every reader flying in needs: the fare to their hotel. */}
        {!hasCard(post.slug) && (
          <div style={{ textAlign: 'center', marginTop: 48 }}>
            <p style={{ fontFamily: 'var(--font-dm-sans)', fontSize: 16, color: 'var(--text-secondary)', margin: '0 0 14px' }}>
              Flying into {HOME_CITY}? See the fare to your hotel before you fly.
            </p>
            <Link
              href="/transfers"
              className="blog-cta"
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                minHeight: 48,
                padding: '0 28px',
                borderRadius: 9999,
                fontFamily: 'var(--font-dm-sans)',
                fontSize: 15,
                fontWeight: 700,
                textDecoration: 'none',
              }}
            >
              See airport ride fares<Arrow />
            </Link>
          </div>
        )}

        {post.body.map((block, i) => (block.type === 'sources' ? <Block key={i} block={block} isFirst={false} /> : null))}

        {/* Said beside the figures, not in the footer, so an out-of-date hour or price never reads as our promise. It also
            says which prices are ours: the guides write those "$61", and everyone else's "US$46" (lib/blog-prices). */}
        <div
          role="note"
          style={{
            marginTop: 56,
            padding: '18px 20px',
            borderLeft: '3px solid var(--accent)',
            background: 'var(--bg-warm)',
            borderRadius: '0 var(--r-md) var(--r-md) 0',
          }}
        >
          <p style={{
            fontFamily: 'var(--font-dm-sans)', fontSize: 14,
            lineHeight: 1.65, color: 'var(--text-secondary)', margin: 0,
          }}>
            <strong style={{ color: 'var(--text-primary)' }}>A note on prices and hours.</strong>{' '}
            Prices written with a plain $ are ours, and match what you see when you book. Prices written US$ belong to
            other people. Those, and every opening time, are what we read on the day this guide is dated, and they
            change. The places named here are independent of {BRAND}, so check anything you are relying on before you
            travel, and follow official advice on weather, roads and safety.
          </p>
        </div>

        {/* Who writes them, and from what */}
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 20,
            padding: '28px 0',
            marginTop: 24,
            borderTop: '1px solid var(--border-strong)',
            borderBottom: '1px solid var(--border-strong)',
          }}
        >
          <AuthorMonogram initials={post.author.initials} size={56} />
          <div>
            <Kicker>About these guides</Kicker>
            <div
              style={{
                fontFamily: 'var(--font-dm-sans)',
                fontWeight: 700,
                fontSize: 18,
                color: 'var(--text-primary)',
                margin: '8px 0 4px',
              }}
            >
              {post.author.name}
            </div>
            <div
              style={{
                fontFamily: 'var(--font-dm-sans)',
                fontStyle: 'italic',
                fontSize: 14,
                color: 'var(--text-secondary)',
                lineHeight: 1.6,
              }}
            >
              {post.author.name === BRAND
                ? `We sell private airport rides and tours in ${HOME_CITY}, driven by a licensed local partner. These guides are written from official pages, read on the day each one is dated, and from our own fares.`
                : `${post.author.role} at ${BRAND}. Writes about the parts of ${COUNTRY} that don\u2019t fit on a postcard.`}
            </div>
          </div>
        </div>
      </div>

      {/* Related */}
      {related.length > 0 && (
        <section
          style={{
            background: 'var(--bg-warm)',
            borderTop: '1px solid var(--border-strong)',
            padding: '72px 16px',
          }}
        >
          <div className="container" style={{ maxWidth: 1120 }}>
            <div
              style={{
                textAlign: 'center',
                marginBottom: 48,
              }}
            >
              <Kicker color="var(--gold-text)" size={12}>Further reading</Kicker>
              <h3
                style={{
                  fontFamily: 'var(--font-dm-sans)',
                  fontWeight: 700,
                  fontSize: 'clamp(1.6rem, 3vw, 2.25rem)',
                  color: 'var(--text-primary)',
                  marginTop: 12,
                  letterSpacing: '-0.02em',
                }}
              >
                <span style={{ fontStyle: 'italic', fontWeight: 500 }}>Plan</span> the rest.
              </h3>
            </div>
            <div
              className="blog-related-grid"
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                gap: 40,
              }}
            >
              {related.map((p) => (
                <RelatedCard key={p.slug} post={p} />
              ))}
            </div>
          </div>
        </section>
      )}

      <Footer />

      <style dangerouslySetInnerHTML={{ __html: POST_CSS }} />
    </article>
  )
}
