'use client'
import { BRAND, CONTACT_EMAIL, HOME_CITY, TIME_ZONE } from '@/lib/region'

import { useEffect, useMemo, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
// From lib/blog-types, never lib/blog: this is a client component, and lib/blog holds every article.
import { BLOG_CATEGORIES, type BlogCard, formatPostDate } from '@/lib/blog-types'
import Footer from './Footer'
import Arrow from '@/components/ui/Arrow'

/* ─── Small primitives ─── */

function Rule({ weight = 1, color = 'var(--text-primary)' }: { weight?: number; color?: string }) {
  return <div style={{ height: weight, background: color, width: '100%' }} />
}

function Ornament() {
  return (
    <div
      aria-hidden
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 14,
        color: 'var(--gold-text)',
        fontFamily: 'var(--font-dm-sans)',
        fontSize: 14,
        letterSpacing: '0.2em',
      }}
    >
      <span style={{ flex: 1, height: 1, background: 'var(--border-strong)', maxWidth: 120 }} />
      <span>✦</span>
      <span style={{ flex: 1, height: 1, background: 'var(--border-strong)', maxWidth: 120 }} />
    </div>
  )
}

function Kicker({
  children,
  color = 'var(--text-tertiary)',
  size = 11,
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

function romanize(n: number): string {
  const map: [number, string][] = [
    [1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'],
    [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'],
    [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I'],
  ]
  let out = ''
  let rem = n
  for (const [v, r] of map) {
    while (rem >= v) {
      out += r
      rem -= v
    }
  }
  return out
}

/* ─── Masthead (nameplate) ─── */

// The journal is dated in Nassau, wherever it is read.
const JOURNAL_TZ = TIME_ZONE

function Masthead({ renderedAt, subject }: { renderedAt: string; subject?: string }) {
  // The server HTML carries the real dateline, from the moment the page was
  // rendered (the deploy, for this static page), and the first client render
  // uses that same moment, so hydration matches. The effect then moves it to
  // today, which only changes anything when the deploy was on an earlier day.
  // Rendered empty and filled in after mount, the strip wraps to a second line
  // on a phone and pushes the page down.
  const [now, setNow] = useState(() => new Date(renderedAt))
  useEffect(() => { setNow(new Date()) }, [])
  const dateline = now.toLocaleDateString('en-US', {
    timeZone: JOURNAL_TZ,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  })
  const ym = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: JOURNAL_TZ, year: 'numeric', month: 'numeric' })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  )
  // Volume I is 2026, the journal's first year on this site.
  const vol = romanize(Number(ym.year) - 2025)
  const issue = romanize(Number(ym.month))

  return (
    <header
      style={{
        paddingTop: 72,
        paddingBottom: 40,
        background: 'var(--bg)',
      }}
    >
      <div className="container" style={{ maxWidth: 1120 }}>
        {/* Top dateline strip. Its date is the build's day, not news: IndexNow's fingerprint skips it
            (lib/indexnow INDEX_IGNORE_ATTR), or every deploy on a new day would send the journal again. */}
        <div
          data-index-ignore="dateline"
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 28,
            flexWrap: 'wrap',
            gap: 8,
          }}
        >
          <Kicker size={12}>Vol. {vol} · No. {issue}</Kicker>
          <Kicker size={12}>{dateline}</Kicker>
          {/* The places the journal is about. */}
          <Kicker size={12}>Nassau · Cable Beach · Paradise Island</Kicker>
        </div>

        <Rule weight={2} />

        {/* Nameplate. The masthead is the page's heading, so it is the h1. */}
        <div style={{ textAlign: 'center', padding: '32px 8px 24px' }}>
          <h1
            style={{
              fontFamily: 'var(--font-dm-sans)',
              fontWeight: 700,
              fontSize: 'clamp(2.75rem, 7vw, 5rem)',
              letterSpacing: '-0.03em',
              lineHeight: 1,
              color: 'var(--text-primary)',
              marginBottom: 12,
            }}
          >
            {/* The brand in full (lib/seo-copy BLOG_NAME): the sister site's journal is "The MAPL Tours Journal". */}
            <span style={{ fontStyle: 'italic', fontWeight: 500 }}>The</span>{' '}
            MAPL Tours Bahamas{' '}
            <span style={{ fontStyle: 'italic', fontWeight: 500 }}>Journal</span>
          </h1>
          {/* What the journal is about, in the words of the page's title (app/blog/page.tsx, lib/seo-copy BLOG_SUBJECT). */}
          <Kicker color="var(--gold-text)" size={12}>
            {subject ?? `Guides to ${HOME_CITY}, beyond the resort`}
          </Kicker>
        </div>

        <Rule weight={1} color="var(--border-strong)" />

        {/* Mission line */}
        <p
          style={{
            textAlign: 'center',
            fontFamily: 'var(--font-dm-sans)',
            fontStyle: 'italic',
            fontWeight: 400,
            fontSize: 'clamp(1.05rem, 1.6vw, 1.3rem)',
            lineHeight: 1.5,
            color: 'var(--text-secondary)',
            maxWidth: 620,
            margin: '24px auto 0',
          }}
        >
          How to get there, where to stay, what it costs and what is open, written by {BRAND}.
        </p>
      </div>
    </header>
  )
}

/* ─── Category nav (editorial, not pills) ─── */

function CategoryNav({
  categories,
  active,
  onSelect,
}: {
  /** Only the categories that hold a post below the lead, so none opens on an empty page. */
  categories: (typeof BLOG_CATEGORIES)[number][]
  active: (typeof BLOG_CATEGORIES)[number]
  onSelect: (c: (typeof BLOG_CATEGORIES)[number]) => void
}) {
  return (
    <nav
      aria-label="Guides by subject"
      className="container"
      style={{
        maxWidth: 1120,
        background: 'var(--bg)',
        paddingTop: 18,
        paddingBottom: 18,
        borderTop: '1px solid var(--border-strong)',
        borderBottom: '1px solid var(--border-strong)',
      }}
    >
      {/* Centred by the first and last pills' auto margins, not by
          justify-content: a centred row wider than a phone spilled "All" and
          "Stories" off the left edge, where no scroll could reach them. Auto
          margins centre the row when it fits and fall to zero when it does
          not, so it then starts at the edge and scrolls. */}
      <div
        className="no-scrollbar"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 36,
          overflowX: 'auto',
        }}
      >
        {categories.map((cat, i) => {
          const isActive = cat === active
          return (
            <button
              key={cat}
              type="button"
              aria-pressed={isActive}
              onClick={() => onSelect(cat)}
              style={{
                marginLeft: i === 0 ? 'auto' : undefined,
                marginRight: i === categories.length - 1 ? 'auto' : undefined,
                background: 'transparent',
                border: 'none',
                padding: '4px 6px',
                minHeight: 44, minWidth: 44, justifyContent: 'center',
                display: 'inline-flex',
                alignItems: 'center',
                cursor: 'pointer',
                fontFamily: 'var(--font-dm-sans)',
                fontWeight: isActive ? 700 : 500,
                fontSize: 12,
                color: isActive ? 'var(--text-primary)' : 'var(--text-tertiary)',
                textTransform: 'uppercase',
                letterSpacing: '0.18em',
                borderBottom: isActive ? '2px solid var(--accent)' : '2px solid transparent',
                paddingBottom: 6,
                whiteSpace: 'nowrap',
                transition: 'all 0.2s ease',
                flexShrink: 0,
              }}
            >
              {cat}
            </button>
          )
        })}
      </div>
    </nav>
  )
}

/* ─── Featured (lead) ─── */

function FeaturedLead({ post }: { post: BlogCard }) {
  return (
    <article
      className="blog-featured"
      style={{
        display: 'grid',
        gridTemplateColumns: 'minmax(0, 1.25fr) minmax(0, 1fr)',
        gap: 56,
        alignItems: 'center',
      }}
    >
      {/* Image */}
      <Link
        href={`/blog/${post.slug}`}
        style={{
          position: 'relative',
          aspectRatio: '4 / 3',
          overflow: 'hidden',
          display: 'block',
          background: 'var(--surface)',
        }}
        className="photo-card photo-card--wide"
      >
        <Image
          src={post.image}
          alt={post.imageAlt ?? post.title}
          // The width the photo is drawn at: a 16:9 photo in a 4:3 frame is a third wider than the frame.
          fill sizes="(max-width:900px) 134vw, 760px"
          priority
          style={{ objectFit: 'cover', objectPosition: post.imagePosition }}
        />
      </Link>

      {/* Copy */}
      <div>
        <div style={{ marginBottom: 16 }}>
          <Kicker color="var(--gold-text)" size={12}>
            The Lead · {post.category}
          </Kicker>
        </div>
        <Link href={`/blog/${post.slug}`}>
          <h2
            style={{
              fontFamily: 'var(--font-dm-sans)',
              fontWeight: 700,
              fontSize: 'var(--fs-h2)',
              lineHeight: 1.08,
              letterSpacing: '-0.025em',
              color: 'var(--text-primary)',
              marginBottom: 22,
            }}
          >
            {post.title}
          </h2>
        </Link>
        <p
          style={{
            fontFamily: 'var(--font-dm-sans)',
            fontStyle: 'italic',
            fontWeight: 400,
            fontSize: 17,
            lineHeight: 1.55,
            color: 'var(--text-secondary)',
            marginBottom: 28,
            maxWidth: 520,
          }}
        >
          {post.excerpt}
        </p>
        {/* Wraps as a whole rather than squeezing: on a narrow phone the byline and the link cannot share a row, so the
            link drops to its own line with its arrow. */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 14,
            paddingTop: 20,
            borderTop: '1px solid var(--border-strong)',
          }}
        >
          <div>
            <div
              style={{
                fontFamily: 'var(--font-dm-sans)',
                fontSize: 12,
                fontWeight: 600,
                textTransform: 'uppercase',
                letterSpacing: '0.18em',
                color: 'var(--text-tertiary)',
                marginBottom: 4,
              }}
            >
              By {post.author.name}
            </div>
            <div
              style={{
                fontFamily: 'var(--font-dm-sans)',
                fontSize: 12,
                color: 'var(--text-tertiary)',
              }}
            >
              {formatPostDate(post.publishedAt)} · {post.readTime} min read
            </div>
          </div>
          <Link
            href={`/blog/${post.slug}`}
            style={{
              marginLeft: 'auto',
              whiteSpace: 'nowrap',
              fontFamily: 'var(--font-dm-sans)',
              fontSize: 12,
              fontWeight: 600,
              textTransform: 'uppercase',
              letterSpacing: '0.18em',
              color: 'var(--text-primary)',
              // Underline via box-shadow, so the link can carry vertical
              // padding for a 44px touch target without the rule drifting away
              // from the text.
              boxShadow: 'inset 0 -1px 0 0 var(--text-primary)',
              minHeight: 44,
              display: 'inline-flex',
              alignItems: 'center',
              paddingTop: 12,
              paddingBottom: 10,
            }}
          >
            Read the guide<Arrow />
          </Link>
        </div>
      </div>
    </article>
  )
}

/* ─── Post card (editorial) ─── */

function PostCard({ post, size = 'md', across = 2 }: { post: BlogCard; size?: 'md' | 'lg'; across?: 2 | 3 }) {
  const isLg = size === 'lg'
  return (
    <article>
      <Link href={`/blog/${post.slug}`} style={{ display: 'block' }}>
        <div
          className="photo-card photo-card--wide"
          style={{
            position: 'relative',
            aspectRatio: isLg ? '4 / 5' : '4 / 3',
            overflow: 'hidden',
            marginBottom: 18,
            background: 'var(--surface)',
          }}
        >
          <Image
            src={post.image}
            alt={post.imageAlt ?? ''}
            fill
            // As drawn (above): 134% of a 4:3 frame's width, and 222% of the tall 4:5 one's on a wide screen.
            sizes={isLg ? `(max-width:700px) 134vw, (max-width:900px) ${across === 3 ? '62vw, 750px' : '96vw, 1112px'}` : '(max-width:600px) 134vw, (max-width:900px) 64vw, 430px'}
            style={{ objectFit: 'cover', objectPosition: post.imagePosition }}
          />
        </div>
        <div style={{ marginBottom: 10 }}>
          <Kicker color="var(--gold-text)" size={12}>
            {post.category}
          </Kicker>
        </div>
        <h3
          style={{
            fontFamily: 'var(--font-dm-sans)',
            fontWeight: 700,
            fontSize: isLg ? 'clamp(1.25rem, 2vw, 1.85rem)' : 20,
            lineHeight: 1.18,
            letterSpacing: '-0.015em',
            color: 'var(--text-primary)',
            marginBottom: 12,
          }}
        >
          {post.title}
        </h3>
        <p
          style={{
            fontFamily: 'var(--font-dm-sans)',
            fontStyle: 'italic',
            fontWeight: 400,
            fontSize: isLg ? 16 : 14.5,
            lineHeight: 1.55,
            color: 'var(--text-secondary)',
            marginBottom: 18,
          }}
        >
          {/* Whole, never cut to a number of lines: an excerpt is 159 characters at most (tests/unit/blog-guides.spec.tsx). */}
          {post.excerpt}
        </p>
        <div
          style={{
            fontFamily: 'var(--font-dm-sans)',
            fontSize: 12,
            fontWeight: 600,
            textTransform: 'uppercase',
            letterSpacing: '0.18em',
            color: 'var(--text-tertiary)',
          }}
          className="dot-row"
        >
          <span>By {post.author.name}</span>
          <span style={{ whiteSpace: 'nowrap' }}>{`${post.readTime} min`}</span>
        </div>
      </Link>
    </article>
  )
}

/* ─── Hearing about new guides ─── */

function Colophon() {
  return (
    <section
      style={{
        background: 'var(--bg-warm)',
        borderTop: '1px solid var(--border-strong)',
        borderBottom: '1px solid var(--border-strong)',
        padding: '96px 16px',
        textAlign: 'center',
      }}
    >
      <div style={{ maxWidth: 560, margin: '0 auto' }}>
        <div style={{ marginBottom: 20 }}>
          <Ornament />
        </div>
        <Kicker color="var(--gold-text)" size={12}>
          By email
        </Kicker>
        <h2
          style={{
            fontFamily: 'var(--font-dm-sans)',
            fontWeight: 700,
            fontSize: 'clamp(1.65rem, 3.2vw, 2.4rem)',
            lineHeight: 1.15,
            letterSpacing: '-0.02em',
            margin: '14px auto 16px',
            color: 'var(--text-primary)',
          }}
        >
          <span style={{ fontStyle: 'italic', fontWeight: 500 }}>Hear about</span> the next guide.
        </h2>
        <p
          style={{
            fontFamily: 'var(--font-dm-sans)',
            fontStyle: 'italic',
            fontSize: 17,
            color: 'var(--text-secondary)',
            lineHeight: 1.65,
            marginBottom: 32,
          }}
        >
          New guides land here first. To hear when they do, write to{' '}
          <a href={`mailto:${CONTACT_EMAIL}?subject=Journal`} style={{ color: 'var(--accent-text)', textDecoration: 'underline', textUnderlineOffset: 3, overflowWrap: 'anywhere' }}>{CONTACT_EMAIL}</a>{' '}
          with the subject &ldquo;Journal&rdquo;.
        </p>
      </div>
    </section>
  )
}

/* ─── Main ─── */

export default function BlogIndex({ posts, renderedAt, subject }: { posts: BlogCard[]; renderedAt: string; subject?: string }) {
  const [active, setActive] = useState<(typeof BLOG_CATEGORIES)[number]>('All')

  const lead = useMemo(() => posts.find((p) => p.featured) ?? posts[0], [posts])
  const rest = useMemo(() => (lead ? posts.filter((p) => p.slug !== lead.slug) : []), [posts, lead])

  const filtered = useMemo(() => {
    if (active === 'All') return rest
    return rest.filter((p) => p.category === active)
  }, [rest, active])

  // A category is offered only while a post below the lead is in it, so no tab opens on an empty page.
  const categories = useMemo(
    () => BLOG_CATEGORIES.filter((c) => c === 'All' || rest.some((p) => p.category === c)),
    [rest],
  )

  // The first cards are large, and as many of them as leave the rows of three below them full: 9 guides are 3 and 6,
  // 8 are 2 and 6, 7 are 4 and 3. A last card alone on its row reads as something missing.
  const large = filtered.length < 4 ? Math.min(filtered.length, 3) : filtered.length % 3 === 0 ? 3 : filtered.length % 3 === 1 ? 4 : 2
  const across = large === 3 ? 3 : 2
  const spread = filtered.slice(0, large)
  const tail = filtered.slice(large)

  // No posts yet (a new site): say so plainly rather than render an empty magazine.
  if (!lead) {
    return (
      <div style={{ minHeight: '100vh', paddingTop: 'var(--nav-h)', background: 'var(--bg)' }}>
        <Masthead renderedAt={renderedAt} subject={subject} />
        <section className="container" style={{ maxWidth: 720, paddingTop: 64, paddingBottom: 96, textAlign: 'center' }}>
          <h2 style={{ fontFamily: 'var(--font-syne)', fontWeight: 700, fontSize: 'var(--fs-h3, 24px)', margin: '12px 0 8px' }}>The first guides are on their way.</h2>
          <p style={{ color: 'var(--text-secondary)', margin: 0 }}>Guides to {HOME_CITY}: the airport, the beaches and the days out.</p>
        </section>
      </div>
    )
  }

  return (
    <div style={{ minHeight: '100vh', paddingTop: 'var(--nav-h)', background: 'var(--bg)' }}>
      <Masthead renderedAt={renderedAt} subject={subject} />

      <CategoryNav categories={categories} active={active} onSelect={setActive} />

      {/* Lead */}
      {active === 'All' && (
        <section
          className="container"
          style={{ maxWidth: 1120, paddingTop: 80, paddingBottom: 80 }}
        >
          <FeaturedLead post={lead} />
        </section>
      )}

      {/* Divider ornament */}
      {active === 'All' && (
        <div style={{ padding: '16px 0 40px' }}>
          <Ornament />
        </div>
      )}

      {/* Main content */}
      <section
        className="container"
        style={{ maxWidth: 1120, paddingTop: active === 'All' ? 0 : 56, paddingBottom: 88 }}
      >
        {filtered.length === 0 ? (
          <div
            style={{
              textAlign: 'center',
              padding: '80px 20px',
              color: 'var(--text-tertiary)',
              fontFamily: 'var(--font-dm-sans)',
              fontStyle: 'italic',
              fontSize: 18,
            }}
          >
            No guides on this subject yet.
          </div>
        ) : (
          <>
            {/* Section header */}
            <div
              style={{
                display: 'flex',
                alignItems: 'baseline',
                gap: 20,
                marginBottom: 48,
                paddingBottom: 20,
                borderBottom: '2px solid var(--text-primary)',
              }}
            >
              <h2
                style={{
                  fontFamily: 'var(--font-dm-sans)',
                  fontWeight: 700,
                  fontSize: 'var(--fs-h2)',
                  letterSpacing: '-0.01em',
                  color: 'var(--text-primary)',
                }}
              >
                {active === 'All' ? 'More guides' : active}
              </h2>
              <Kicker size={12}>
                {filtered.length} {filtered.length === 1 ? 'guide' : 'guides'}
              </Kicker>
            </div>

            {/* The large cards */}
            {spread.length > 0 && (
              <div
                className="blog-spread"
                style={{
                  display: 'grid',
                  gridTemplateColumns: `repeat(${across}, minmax(0, 1fr))`,
                  gap: across === 3 ? 48 : 56,
                  marginBottom: tail.length > 0 ? 72 : 0,
                  paddingBottom: tail.length > 0 ? 56 : 0,
                  borderBottom: tail.length > 0 ? '1px solid var(--border-strong)' : 'none',
                }}
              >
                {spread.map((p) => <PostCard key={p.slug} post={p} size="lg" across={across} />)}
              </div>
            )}

            {/* Tail grid */}
            {tail.length > 0 && (
              <div
                className="blog-tail"
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
                  gap: 48,
                }}
              >
                {tail.map((p) => (
                  <PostCard key={p.slug} post={p} />
                ))}
              </div>
            )}
          </>
        )}
      </section>

      <Colophon />
      <Footer />

      <style jsx>{`
        @media (max-width: 900px) {
          :global(.blog-featured) {
            grid-template-columns: minmax(0, 1fr) !important;
            gap: 32px !important;
          }
          :global(.blog-spread) {
            gap: 28px !important;
          }
          :global(.blog-tail) {
            grid-template-columns: repeat(2, minmax(0, 1fr)) !important;
            gap: 36px !important;
          }
        }
        @media (max-width: 700px) {
          :global(.blog-spread) {
            grid-template-columns: minmax(0, 1fr) !important;
            gap: 48px !important;
          }
        }
        @media (max-width: 600px) {
          :global(.blog-tail) {
            grid-template-columns: minmax(0, 1fr) !important;
          }
        }
      `}</style>
    </div>
  )
}
