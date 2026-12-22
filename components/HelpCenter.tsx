'use client'

import { useId, useState, useMemo, useRef } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { CalendarDays, RotateCcw, Sparkles, CreditCard, UserRound, Mail, Search, Plane, ChevronRight } from 'lucide-react'
import Footer from './Footer'
import { SITE_IMAGES, SITE_IMAGE_POSITION } from '@/lib/images'
import { BRAND, CONTACT_EMAIL } from '@/lib/region'
import { HELP_CATEGORIES } from '@/lib/help-faqs'
import { copyText } from '@/components/connect/copy'

// ── FAQ Data ──
// Exported so app/help/page.tsx can emit the same questions as FAQPage
// structured data; one source, so the schema can never drift from the page.
const ICONS: Record<string, React.ReactNode> = {
  'booking': <CalendarDays size={15} strokeWidth={1.75} />,
  'transfers': <Plane size={15} strokeWidth={1.75} />,
  'cancellations': <RotateCcw size={15} strokeWidth={1.75} />,
  'experience': <Sparkles size={15} strokeWidth={1.75} />,
  'payments': <CreditCard size={15} strokeWidth={1.75} />,
  'account': <UserRound size={15} strokeWidth={1.75} />,
}

const categories = HELP_CATEGORIES.map((c) => ({ ...c, icon: ICONS[c.id] }))

// ── Accordion Item ──
function AccordionItem({ q, a, open, onToggle }: {
  q: string; a: string; open: boolean; onToggle: () => void
}) {
  const panelId = useId()
  return (
    <div style={{
      borderBottom: '1px solid var(--border)',
    }}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={panelId}
        style={{
          width: '100%', padding: '22px 0',
          display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between',
          gap: 16,
          background: 'none', border: 'none', cursor: 'pointer',
          textAlign: 'left',
        }}
      >
        <span style={{
          fontSize: 16, fontWeight: 600, color: 'var(--text-primary)',
          fontFamily: 'var(--font-dm-sans)', lineHeight: 1.4,
        }}>
          {q}
        </span>
        <span aria-hidden style={{
          fontSize: 20, color: 'var(--text-tertiary)',
          flexShrink: 0, lineHeight: 1,
          transition: 'transform 0.25s ease',
          transform: open ? 'rotate(45deg)' : 'none',
        }}>
          +
        </span>
      </button>
      <div id={panelId} aria-hidden={!open} style={{
        // Generous enough for the longest policy answer wrapped on a phone;
        // a fixed number rather than 'none' so the open/close still animates.
        maxHeight: open ? 640 : 0,
        overflow: 'hidden',
        transition: 'max-height 0.3s ease, opacity 0.25s ease',
        opacity: open ? 1 : 0,
      }}>
        <p style={{
          fontSize: 15, color: 'var(--text-secondary)',
          fontFamily: 'var(--font-dm-sans)', lineHeight: 1.7,
          paddingBottom: 22,
        }}>
          {a}
        </p>
      </div>
    </div>
  )
}

export default function HelpCenter() {
  const [activeCategory, setActiveCategory] = useState('booking')
  const [openIndex, setOpenIndex] = useState<number | null>(0)
  const [search, setSearch] = useState('')
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])

  const choose = (id: string) => { setActiveCategory(id); setOpenIndex(0) }
  /** The tabs' own keys (WAI-ARIA tabs): the arrows move along the row and round its ends, Home and End to the first and last. */
  const onTabKey = (e: React.KeyboardEvent<HTMLButtonElement>, i: number) => {
    const last = categories.length - 1
    const to = e.key === 'ArrowRight' ? (i === last ? 0 : i + 1)
      : e.key === 'ArrowLeft' ? (i === 0 ? last : i - 1)
        : e.key === 'Home' ? 0
          : e.key === 'End' ? last
            : null
    if (to === null) return
    e.preventDefault()
    choose(categories[to].id)
    tabRefs.current[to]?.focus()
  }

  // Search across all categories
  const searchResults = useMemo(() => {
    if (!search.trim()) return null
    const q = search.toLowerCase()
    return categories.flatMap((cat) =>
      cat.faqs
        .filter((f) => f.q.toLowerCase().includes(q) || f.a.toLowerCase().includes(q))
        .map((f) => ({ ...f, category: cat.label }))
    )
  }, [search])

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', paddingTop: 'var(--nav-h)' }}>

      {/* ── Hero ── */}
      <div style={{
        position: 'relative', overflow: 'hidden',
        height: 340,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        <Image
          src={SITE_IMAGES.help}
          alt="Help Center"
          fill sizes="100vw"
          style={{ objectFit: 'cover', objectPosition: SITE_IMAGE_POSITION.help }}
          priority
        />
        <div style={{
          position: 'absolute', inset: 0,
          background: 'linear-gradient(180deg, rgba(0,0,0,0.5) 0%, rgba(0,0,0,0.65) 100%)',
        }} />

        <div style={{
          position: 'relative', zIndex: 1, textAlign: 'center',
          maxWidth: 620, padding: '0 24px',
        }}>
          <p className="photo-eyebrow" style={{ marginBottom: 12 }}>
            Support
          </p>
          <h1 style={{
            fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
            fontSize: 'clamp(2rem, 4vw, 3rem)', color: 'white',
            lineHeight: 1.1, letterSpacing: '-0.03em',
            marginBottom: 20,
          }}>
            How can we help?
          </h1>

          {/* Search */}
          <div style={{
            position: 'relative', maxWidth: 480, margin: '0 auto',
          }}>
            <input
              type="text"
              aria-label="Search help articles"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search for answers..."
              className="ph-read"
              style={{
                width: '100%', height: 52,
                borderRadius: 9999,
                border: 'none',
                padding: '0 24px 0 50px',
                fontSize: 15, fontFamily: 'var(--font-dm-sans)',
                color: 'var(--text-primary)',
                background: 'rgba(255,255,255,0.97)',
                boxShadow: '0 8px 32px rgba(0,0,0,0.15)',
                outline: 'none',
                boxSizing: 'border-box',
              }}
            />
            <svg
              width="18" height="18" viewBox="0 0 24 24" fill="none"
              stroke="var(--text-tertiary)" strokeWidth="2.5"
              strokeLinecap="round" strokeLinejoin="round"
              style={{ position: 'absolute', left: 20, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
            >
              <circle cx="11" cy="11" r="8" />
              <path d="m21 21-4.3-4.3" />
            </svg>
          </div>
        </div>
      </div>

      {/* ── Main content ── */}
      <div style={{ maxWidth: 960, margin: '0 auto', padding: '0 24px', paddingBottom: 80 }}>

        {/* Search results */}
        {searchResults ? (
          <div style={{ paddingTop: 40 }}>
            <p style={{
              fontSize: 13, fontWeight: 600, color: 'var(--text-tertiary)',
              fontFamily: 'var(--font-dm-sans)',
              textTransform: 'uppercase', letterSpacing: '0.06em',
              marginBottom: 20,
            }}>
              {searchResults.length} result{searchResults.length !== 1 ? 's' : ''} for &ldquo;{search}&rdquo;
            </p>
            {searchResults.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '48px 0' }}>
                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 12, color: 'var(--text-tertiary)' }}>
                  <Search size={32} />
                </div>
                <p style={{
                  fontSize: 15, fontWeight: 600, color: 'var(--text-primary)',
                  fontFamily: 'var(--font-dm-sans)', marginBottom: 6,
                }}>
                  No results found
                </p>
                <p style={{
                  fontSize: 14, color: 'var(--text-tertiary)',
                  fontFamily: 'var(--font-dm-sans)',
                }}>
                  Try different words, or ask us below. A person replies within 24 hours.
                </p>
              </div>
            ) : (
              searchResults.map((r, i) => (
                <div key={i} style={{ borderBottom: '1px solid var(--border)' }}>
                  <div style={{ padding: '20px 0' }}>
                    <span style={{
                      fontSize: 12, fontWeight: 600, color: 'var(--gold-text)',
                      fontFamily: 'var(--font-dm-sans)',
                      textTransform: 'uppercase', letterSpacing: '0.06em',
                    }}>
                      {r.category}
                    </span>
                    <p style={{
                      fontSize: 16, fontWeight: 600, color: 'var(--text-primary)',
                      fontFamily: 'var(--font-dm-sans)', marginTop: 4, marginBottom: 6,
                    }}>
                      {r.q}
                    </p>
                    <p style={{
                      fontSize: 14, color: 'var(--text-secondary)',
                      fontFamily: 'var(--font-dm-sans)', lineHeight: 1.6,
                    }}>
                      {r.a}
                    </p>
                  </div>
                </div>
              ))
            )}
            <button
              onClick={() => setSearch('')}
              style={{
                marginTop: 24, background: 'none', border: 'none',
                fontSize: 14, fontWeight: 600, color: 'var(--text-primary)',
                fontFamily: 'var(--font-dm-sans)', textDecoration: 'underline',
                cursor: 'pointer',
              }}
            >
              Browse all categories
            </button>
          </div>
        ) : (
          <>
            {/* Category tabs, wrapping onto a second row rather than scrolling: in one scrolling row with no scrollbar
                the last one ("Your Account") was out of reach at 1440 for anyone without a trackpad (Dec 12 2026). */}
            <div role="tablist" aria-label="Help topics" style={{
              display: 'flex', flexWrap: 'wrap', gap: 8,
              paddingTop: 36, paddingBottom: 8,
            }}>
              {categories.map((cat, i) => {
                const active = activeCategory === cat.id
                return (
                  <button
                    key={cat.id}
                    ref={(el) => { tabRefs.current[i] = el }}
                    id={`help-tab-${cat.id}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-controls={`help-panel-${cat.id}`}
                    // One stop in the Tab order, the chosen topic; the arrows move between them.
                    tabIndex={active ? 0 : -1}
                    onClick={() => choose(cat.id)}
                    onKeyDown={(e) => onTabKey(e, i)}
                    style={{
                      display: 'flex', alignItems: 'center', gap: 8,
                      padding: '10px 20px', minHeight: 44,
                      borderRadius: 9999,
                      border: active ? '1px solid var(--accent)' : '1px solid var(--border)',
                      background: active ? 'var(--accent)' : 'var(--card-bg)',
                      color: active ? '#fff' : 'var(--text-secondary)',
                      fontSize: 13, fontWeight: 600,
                      fontFamily: 'var(--font-dm-sans)',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                      transition: 'all 0.2s ease',
                      flexShrink: 0,
                      boxShadow: active ? 'none' : 'var(--shadow-xs)',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center' }}>{cat.icon}</span>
                    {cat.label}
                  </button>
                )
              })}
            </div>

            {/* Every topic's answers, each in its own panel, all of them in the page's HTML and the ones not chosen
                hidden: app/help/page.tsx marks up every answer as FAQPage, and a reader that runs no script (a search
                engine, an AI crawler) saw only the first topic's, never the cancellation, refund or cruise answers
                (Dec 20 2026). */}
            {categories.map((cat) => {
              const active = activeCategory === cat.id
              return (
                <div
                  key={cat.id}
                  id={`help-panel-${cat.id}`}
                  role="tabpanel"
                  aria-labelledby={`help-tab-${cat.id}`}
                  hidden={!active}
                  style={{ paddingTop: 16 }}
                >
                  <div style={{ borderTop: '1px solid var(--border)' }}>
                    {cat.faqs.map((faq, i) => (
                      <AccordionItem
                        key={faq.q}
                        q={faq.q}
                        a={faq.a}
                        open={active && openIndex === i}
                        onToggle={() => setOpenIndex(openIndex === i ? null : i)}
                      />
                    ))}
                  </div>
                </div>
              )
            })}
          </>
        )}

            {/* ── Contact Section ──
                Outside the search switch on purpose: a search that finds
                nothing used to leave the guest with no way to reach us. */}
            <div style={{ marginTop: 64 }}>
              <div style={{ textAlign: 'center', marginBottom: 32 }}>
                <h2 style={{
                  fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
                  fontSize: 24, color: 'var(--text-primary)',
                  letterSpacing: '-0.02em', marginBottom: 8,
                }}>
                  Still need help?
                </h2>
                <p style={{
                  fontSize: 15, color: 'var(--text-tertiary)',
                  fontFamily: 'var(--font-dm-sans)',
                }}>
                  Support is by email, and a person replies within 24 hours.
                </p>
              </div>

              <div style={{
                display: 'grid', gridTemplateColumns: '1fr', gap: 16,
                maxWidth: 440, margin: '0 auto',
              }}>
                {/* Email, the only support channel (no phone line yet). A mailto link
                    alone does nothing on a computer with no mail app set up, which
                    is how the whole card used to fail, so it also offers the contact
                    form and a copy of the address. */}
                <div style={{
                  display: 'flex', flexDirection: 'column', alignItems: 'center',
                  textAlign: 'center', padding: '36px 24px',
                  borderRadius: 'var(--r-xl)',
                  border: '1px solid var(--border)',
                  background: 'var(--card-bg)',
                  boxShadow: 'var(--shadow-sm)',
                }}>
                  <div style={{
                    width: 52, height: 52, borderRadius: '50%',
                    background: 'var(--surface)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    color: 'var(--text-secondary)', marginBottom: 16,
                  }}>
                    <Mail size={22} />
                  </div>
                  <p style={{
                    fontSize: 12, fontWeight: 700, color: 'var(--text-tertiary)',
                    fontFamily: 'var(--font-dm-sans)',
                    textTransform: 'uppercase', letterSpacing: '0.08em',
                    marginBottom: 8,
                  }}>
                    Email us
                  </p>
                  <a href={`mailto:${CONTACT_EMAIL}`} style={{
                    display: 'inline-flex', alignItems: 'center', minHeight: 44, maxWidth: '100%',
                    // One line inside a 320px screen's card.
                    fontSize: 'clamp(13px, 4.1vw, 15px)', fontWeight: 600, color: 'var(--text-primary)',
                    fontFamily: 'var(--font-dm-sans)',
                    textDecoration: 'underline', textUnderlineOffset: 3,
                    padding: '0 4px',
                  }}>
                    {CONTACT_EMAIL}
                  </a>
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 8 }}>
                    <Link href="/contact" className="btn-primary" style={{ height: 44 }}>
                      Send us a message
                    </Link>
                    <button
                      type="button"
                      className="btn-outline"
                      style={{ height: 44 }}
                      onClick={async (e) => {
                        const ok = await copyText(CONTACT_EMAIL, e.currentTarget)
                        setCopyState(ok ? 'copied' : 'failed')
                        window.setTimeout(() => setCopyState('idle'), 2500)
                      }}
                    >
                      {copyState === 'copied' ? 'Copied' : 'Copy address'}
                    </button>
                  </div>
                  <p role="status" style={{
                    fontSize: 12, color: 'var(--text-tertiary)',
                    fontFamily: 'var(--font-dm-sans)', marginTop: 12,
                  }}>
                    {copyState === 'failed'
                      ? 'Copying did not work here. Press and hold the address above to copy it.'
                      : 'Response within 24 hours'}
                  </p>
                </div>
              </div>
            </div>

            {/* ── Quick links ── */}
            <div style={{
              marginTop: 56, padding: '36px 40px',
              borderRadius: 'var(--r-xl)',
              background: 'var(--bg-warm)',
              border: '1px solid var(--border)',
            }}>
              <h3 style={{
                fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                fontSize: 18, color: 'var(--text-primary)',
                marginBottom: 20,
              }}>
                Quick links
              </h3>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px 40px' }}>
                {[
                  { label: 'Explore experiences', href: '/explore' },
                  { label: 'Your profile', href: '/profile' },
                  { label: `About ${BRAND}`, href: '/about' },
                  { label: 'Safety guidelines', href: '/safety' },
                  { label: 'Accessibility', href: '/accessibility' },
                  { label: 'Terms of service', href: '/terms' },
                ].map((link) => (
                  <Link key={link.href} href={link.href} style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                    padding: '10px 0',
                    borderBottom: '1px solid var(--border)',
                    fontSize: 14, fontWeight: 500, color: 'var(--text-primary)',
                    fontFamily: 'var(--font-dm-sans)',
                    transition: 'color 0.15s ease',
                  }}>
                    {link.label}
                    <ChevronRight size={16} strokeWidth={2.25} aria-hidden style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
                  </Link>
                ))}
              </div>
            </div>
      </div>

      <Footer />
    </div>
  )
}
