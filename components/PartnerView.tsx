'use client'

import { useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { SITE_IMAGES, SITE_IMAGE_ALT, SITE_IMAGE_POSITION } from '@/lib/images'
import { BRAND, CONTACT_EMAIL, COUNTRY, HOME_CITY, SITE_HOST } from '@/lib/region'
import Arrow from '@/components/ui/Arrow'
import Footer from './Footer'

/**
 * A count as the page writes its numbers, in words ("Twenty", "Forty-four").
 * The counts come from the catalogue, so the sentence cannot drift from what is
 * on the site: it once said twenty-two experiences while the catalogue held twenty.
 */
const ONES = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
function spell(n: number): string {
  if (!Number.isInteger(n) || n < 0 || n > 99) return String(n)
  if (n < 20) return ONES[n]
  const ones = n % 10
  return ones ? `${TENS[Math.floor(n / 10)]}-${ONES[ones].toLowerCase()}` : TENS[Math.floor(n / 10)]
}

/**
 * Partner with us.
 *
 * Written for two audiences at once — an individual creator with one great
 * experience, and an established tour company with a fleet — so the page keeps
 * naming both rather than pretending they want the same thing.
 *
 * Commercial terms for a listed experience are deliberately left to a
 * conversation. Every rate we would print for one (commission, payout
 * timing) varies by what someone runs, and a number on a public page becomes
 * a promise.
 *
 * The referral program is the exception (owner, Nov 29 2026: "Add the
 * referrals program to the partnership page"). It pays everyone the same, so
 * its section prints its terms, and every figure arrives as a prop read from
 * lib/referrals/rules: the page can only promise what the program pays. Its
 * one ask carries the referral choice into the enquiry form below, which
 * still goes to /api/contact; joining stays by invitation, from
 * /admin/referrals.
 */

const INK = '#171614'
/** Where the photo beside the four steps was taken, on its label. */
const STORY_PLACE = 'Government House · Nassau'

/** The referral program's terms as this page prints them (read on the server from lib/referrals/rules). */
export interface PartnerReferralTerms {
  /** The standard commission, as people read it: "3%". */
  rate: string
  /** What a partner's code takes off a booking: "5%". */
  discount: string
  /** How many codes a partner may hold at once. */
  maxCodes: number
  /** The day of the month payouts go. */
  payoutDay: number
  /** The free-cancellation window, in hours after booking, that must close before a booking counts. */
  windowHours: number
}

/** 1 -> "1st", 22 -> "22nd": the payout day as people say it. */
function ordinal(n: number): string {
  const teen = n % 100 >= 11 && n % 100 <= 13
  const suffix = teen ? 'th' : n % 10 === 1 ? 'st' : n % 10 === 2 ? 'nd' : n % 10 === 3 ? 'rd' : 'th'
  return `${n}${suffix}`
}

/** The enquiry form's answer for a referral partner; it also goes into the email's subject line. Short enough for a phone's select box. */
const REFERRAL_KIND = 'Referrals: hotel, host or creator'

const WHO = [
  {
    kicker: '01',
    title: 'Guides and creators',
    body: 'You run something worth traveling for: a boat trip, a conch salad lesson, a straw-weaving workshop, a walk you know better than anyone. You want guests without living inside a booking inbox.',
  },
  {
    kicker: '02',
    title: 'Tour companies',
    body: 'You already operate at volume and want another channel that fills seats without discounting your product or handing your guests to a reseller who renames it.',
  },
  {
    kicker: '03',
    title: 'Drivers and transport operators',
    body: 'You run licensed, insured vehicles and want steady tours and airport runs rather than chasing fares at the terminal.',
  },
  {
    kicker: '04',
    title: 'Restaurants and attractions',
    body: 'You want to be on the itinerary before guests arrive. Listings are free, guests pay you directly at your own price, and we take nothing.',
  },
]

const STEPS = [
  {
    n: '1',
    title: 'Tell us what you run',
    body: 'The form below, or an email. What the experience is, where it happens, how many guests you can take, and what you charge.',
  },
  {
    n: '2',
    title: 'We look closely',
    body: 'We go through the day with you, your licenses and insurance, and what a guest needs to know before they book. We want to understand the day a traveler would actually get.',
  },
  {
    n: '3',
    title: 'We build the listing',
    body: 'Photography, the write-up, pricing and the booking flow are ours to build. You approve it before it goes live, and it stays yours: your name on it, not a white label.',
  },
  {
    n: '4',
    title: 'Guests arrive',
    body: 'Bookings land with the details you need: names, numbers, dates, dietary notes, pickup point. You deliver the experience. We handle everything around it.',
  },
]

const WE_HANDLE = [
  'Listing, photography and the write-up',
  'Payments, receipts and refunds through Stripe',
  'Marketing across the site, search and social',
  'Guest questions before and after the day',
  'Confirmations and trip details for every guest',
  'Cancellations and reschedules',
]

const YOU_HANDLE = [
  'Delivering the experience as listed',
  'Your own licensing, permits and insurance',
  'Safety briefings and appropriate equipment',
  'Telling us early when something changes',
]

const STANDARDS = [
  {
    title: 'It has to be real',
    body: 'Something you would take your own family to, and that a traveler remembers. Travelers can tell the difference before they book.',
  },
  {
    title: 'It has to be safe',
    body: 'Current licensing and insurance for what you run, equipment that is maintained, and a briefing guests actually understand. We will ask, and we will ask again.',
  },
  {
    title: 'It has to be local',
    body: `Owned and run by people who live here. The whole point of ${BRAND} is that the country is not a backdrop, it is the people who know it.`,
  },
  {
    title: 'It has to be dependable',
    body: 'If you say ten o\u2019clock, it is ten o\u2019clock. One missed pickup undoes a guest\u2019s whole trip, and it is our name on the confirmation too.',
  },
]

export default function PartnerView({ experienceCount, referral }: {
  experienceCount: number
  referral: PartnerReferralTerms
}) {
  const [sent, setSent] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [form, setForm] = useState({
    name: '', email: '', business: '', parish: '', kind: '', message: '',
  })
  // Honeypot, same as the contact form. Real people never fill this in.
  const [website, setWebsite] = useState('')
  // True while the referral answer is the one the referral section's ask chose, so the form can say so.
  const [kindFromAsk, setKindFromAsk] = useState(false)
  // Each use of the ask, so the effect below runs after the form shows the referral wording.
  const [asked, setAsked] = useState(0)
  const applyHeading = useRef<HTMLHeadingElement>(null)
  const referralAsk = form.kind === REFERRAL_KIND

  // The referral section's ask: choose the referral answer in the form, then
  // (below, once the form shows it) bring the form into view and put focus on
  // its heading, not a field, so a phone's keyboard does not open over the
  // form before it is read. A plain link to #apply without JavaScript.
  function askForInvitation(e: React.MouseEvent<HTMLAnchorElement>) {
    e.preventDefault()
    setForm((f) => ({ ...f, kind: REFERRAL_KIND }))
    setKindFromAsk(true)
    setAsked((n) => n + 1)
  }

  useEffect(() => {
    if (!asked) return
    const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    // Focus first, after the heading already reads "Ask for your invitation.", so that is what a screen reader hears.
    applyHeading.current?.focus({ preventScroll: true })
    document.getElementById('apply')?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' })
  }, [asked])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (submitting) return
    setError(null)
    setSubmitting(true)
    try {
      // Reuses /api/contact rather than adding another inbox: it already has
      // the honeypot, the rate limit and the auto-reply. The subject line is
      // what routes it to the right person.
      const res = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name,
          email: form.email,
          subject: `Partner inquiry · ${form.kind || 'General'}${form.business ? ` · ${form.business}` : ''}`,
          message:
            `Business / operation: ${form.business || '(not given)'}\n` +
            // The team's copy keeps the "Parish or area" key: lib/contact-spam strips exactly this wording
            // before it judges what was typed.
            `Parish or area: ${form.parish || '(not given)'}\n` +
            `Type: ${form.kind || '(not given)'}\n\n` +
            form.message,
          website,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || `We could not send that. Please try again, or email ${CONTACT_EMAIL}.`)
        return
      }
      setSent(true)
    } catch {
      setError('Network error. Please check your connection and try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div style={{ minHeight: '100vh', paddingTop: 'var(--nav-h)', background: 'var(--bg)', color: INK }}>

      {/* ═══════════════════════════════════
         HERO
         ═══════════════════════════════════ */}
      <section style={{
        position: 'relative',
        height: 'min(72vh, 700px)',
        minHeight: 480,
        width: '100%',
        overflow: 'hidden',
        background: INK,
      }}>
        <Image
          src={SITE_IMAGES.partner}
          alt={SITE_IMAGE_ALT.partner}
          fill priority sizes="100vw"
          style={{ objectFit: 'cover', objectPosition: SITE_IMAGE_POSITION.partner }}
        />
        <div style={{
          position: 'absolute', inset: 0,
          background: 'linear-gradient(0deg, rgba(23,22,20,0.88) 0%, rgba(23,22,20,0.45) 55%, rgba(23,22,20,0.30) 100%)',
        }} />
        <div style={{
          position: 'absolute', top: 0, left: 0, right: 0, height: 1,
          background: 'rgba(255,255,255,0.14)',
        }} />

        <div style={{
          position: 'absolute', inset: 0,
          display: 'flex', flexDirection: 'column', justifyContent: 'flex-end',
          maxWidth: 1260, margin: '0 auto',
          padding: '0 6vw clamp(48px, 7vh, 88px)',
        }}>
          <p className="photo-eyebrow" style={{ marginBottom: 20 }}>
            Partner with us
          </p>
          <h1 style={{
            fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
            fontSize: 'clamp(2rem, 5vw, 3.75rem)',
            lineHeight: 1.05, letterSpacing: '-0.028em',
            color: 'white', marginBottom: 22, maxWidth: 900, textWrap: 'balance',
          }}>
            We book tours and rides in {HOME_CITY}.<br />We want all of {COUNTRY} on the itinerary.
          </h1>
          <p style={{
            fontFamily: 'var(--font-dm-sans)', fontSize: 'clamp(15px, 1.5vw, 18px)',
            lineHeight: 1.7, color: 'rgba(255,255,255,0.78)', maxWidth: 620,
          }}>
            {BRAND} sells private airport rides and private tours in Nassau and on Paradise Island,
            run by a licensed local partner. We want to work with more guides, captains, tour
            companies, drivers, restaurants and attractions, on every island, under their own
            names, in front of travelers who came here for exactly that.
          </p>
        </div>
      </section>

      {/* ═══════════════════════════════════
         OPENING
         ═══════════════════════════════════ */}
      <section style={{
        maxWidth: 1260, margin: '0 auto',
        padding: 'clamp(56px, 8vh, 104px) 6vw clamp(40px, 6vh, 72px)',
      }}>
        <div style={{ maxWidth: 780 }}>
          <h2 style={{
            fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
            fontSize: 'clamp(1.4rem, 2.6vw, 2.125rem)',
            lineHeight: 1.18, letterSpacing: '-0.018em',
            color: INK, marginBottom: 24, textWrap: 'balance',
          }}>
            We know what a good day out takes.
          </h2>
          <p style={{
            fontFamily: 'var(--font-dm-sans)', fontSize: 16.5,
            lineHeight: 1.8, color: 'var(--text-secondary)', marginBottom: 18,
          }}>
            {BRAND} is the sister of MAPL Tours Jamaica and MAPL Tours Dominican
            Republic. {spell(experienceCount)} tours sit on the site today, beside private airport
            rides, all run by one licensed local operator in Nassau. On every booking, our name is on the
            confirmation, and the guest&rsquo;s questions come to us before and after the day.
          </p>
          <p style={{
            fontFamily: 'var(--font-dm-sans)', fontSize: 16.5,
            lineHeight: 1.8, color: 'var(--text-secondary)',
          }}>
            We know the early start, the party that books for four and turns up with six,
            and the rain that moves everything an hour to the left. We would rather put your
            day on the site than invent our own version of it, and there is far more worth
            doing in {COUNTRY} than any one operator runs.
          </p>
        </div>
      </section>

      {/* ═══════════════════════════════════
         WHO WE WORK WITH
         ═══════════════════════════════════ */}
      <section style={{ background: '#FAF9F7' }}>
        <div style={{
          maxWidth: 1260, margin: '0 auto',
          padding: 'clamp(56px, 8vh, 100px) 6vw',
        }}>
          <p style={{
            fontFamily: 'var(--font-dm-sans)', fontSize: 11,
            fontWeight: 600, textTransform: 'uppercase',
            letterSpacing: '0.24em', color: 'var(--gold-text)', marginBottom: 32,
          }}>
            Who we work with
          </p>

          <div className="partner-grid">
            {WHO.map((w) => (
              <div key={w.title} style={{ borderTop: '1px solid rgba(23,22,20,0.14)', paddingTop: 22 }}>
                <p style={{
                  fontFamily: 'var(--font-dm-sans)', fontSize: 12,
                  fontWeight: 700, color: 'var(--gold-text)',
                  letterSpacing: '0.1em', marginBottom: 12,
                }}>
                  {w.kicker}
                </p>
                <h3 style={{
                  fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                  fontSize: 19, color: INK, marginBottom: 10, letterSpacing: '-0.01em',
                }}>
                  {w.title}
                </h3>
                <p style={{
                  fontFamily: 'var(--font-dm-sans)', fontSize: 15,
                  lineHeight: 1.72, color: 'var(--text-secondary)',
                }}>
                  {w.body}
                </p>
              </div>
            ))}
            {/* The fifth kind of partner sends guests rather than running a day, so its row points to the referral program further down. */}
            <div className="partner-who-wide" style={{ borderTop: '1px solid rgba(23,22,20,0.14)', paddingTop: 22 }}>
              <p style={{
                fontFamily: 'var(--font-dm-sans)', fontSize: 12,
                fontWeight: 700, color: 'var(--gold-text)',
                letterSpacing: '0.1em', marginBottom: 12,
              }}>
                05
              </p>
              <h3 style={{
                fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                fontSize: 19, color: INK, marginBottom: 10, letterSpacing: '-0.01em',
              }}>
                Hotels, villa hosts and creators
              </h3>
              <p style={{
                fontFamily: 'var(--font-dm-sans)', fontSize: 15,
                lineHeight: 1.72, color: 'var(--text-secondary)', maxWidth: 680,
              }}>
                Visitors ask you how to get from the airport and what to do. Your own code
                gives them {referral.discount} off our rides and tours, and you earn {referral.rate} of
                what they pay.{' '}
                <a href="#referrals" className="partner-inline-link">
                  See the referral program<Arrow />
                </a>
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════
         HOW IT WORKS
         ═══════════════════════════════════ */}
      <section style={{
        maxWidth: 1260, margin: '0 auto',
        padding: 'clamp(56px, 8vh, 100px) 6vw',
      }}>
        <div className="about-split">
          <div className="about-split-img">
            <Image
              src={SITE_IMAGES.partnerStory}
              alt={SITE_IMAGE_ALT.partnerStory}
              fill sizes="(max-width: 768px) 100vw, 45vw"
              style={{ objectFit: 'cover' }}
            />
            <div style={{
              position: 'absolute', left: 20, bottom: 20,
              padding: '7px 12px', borderRadius: 9999,
              background: 'rgba(23,22,20,0.72)',
              backdropFilter: 'blur(10px)',
              WebkitBackdropFilter: 'blur(10px)',
              color: 'rgba(255,255,255,0.92)',
              fontFamily: 'var(--font-dm-sans)', fontSize: 11,
              fontWeight: 600, letterSpacing: '0.2em', textTransform: 'uppercase',
            }}>
              {STORY_PLACE}
            </div>
          </div>

          <div className="about-split-copy">
            <p style={{
              fontFamily: 'var(--font-dm-sans)', fontSize: 11,
              fontWeight: 600, textTransform: 'uppercase',
              letterSpacing: '0.24em', color: 'var(--gold-text)', marginBottom: 18,
            }}>
              How it works
            </p>
            <h2 style={{
              fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
              fontSize: 'clamp(1.5rem, 2.6vw, 2.125rem)',
              lineHeight: 1.14, letterSpacing: '-0.018em',
              color: INK, marginBottom: 28, textWrap: 'balance',
            }}>
              Four steps, and no cost to find out.
            </h2>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
              {STEPS.map((s) => (
                <div key={s.n} style={{ display: 'flex', gap: 16 }}>
                  <div style={{
                    flexShrink: 0, width: 30, height: 30, borderRadius: '50%',
                    background: 'var(--gold-dim)',
                    border: '1px solid rgba(0, 119, 139, 0.25)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                    fontSize: 13, color: 'var(--gold-text)',
                  }}>
                    {s.n}
                  </div>
                  <div>
                    <h3 style={{
                      fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                      fontSize: 16.5, color: INK, marginBottom: 5,
                    }}>
                      {s.title}
                    </h3>
                    <p style={{
                      fontFamily: 'var(--font-dm-sans)', fontSize: 14.5,
                      lineHeight: 1.7, color: 'var(--text-secondary)',
                    }}>
                      {s.body}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════
         SPLIT OF WORK
         ═══════════════════════════════════ */}
      {/* The site's dark ground, the one every dark section stands on. */}
      <section style={{ background: 'var(--bg-dark)', color: 'white' }}>
        <div style={{
          maxWidth: 1260, margin: '0 auto',
          padding: 'clamp(56px, 8vh, 100px) 6vw',
        }}>
          <p style={{
            fontFamily: 'var(--font-dm-sans)', fontSize: 11,
            fontWeight: 600, textTransform: 'uppercase',
            letterSpacing: '0.24em', color: 'var(--gold-warm)', marginBottom: 16,
          }}>
            Who does what
          </p>
          <h2 style={{
            fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
            fontSize: 'clamp(1.5rem, 2.6vw, 2.125rem)',
            lineHeight: 1.14, letterSpacing: '-0.018em',
            color: 'white', marginBottom: 40, maxWidth: 620, textWrap: 'balance',
          }}>
            No good day belongs to one operator.
          </h2>

          <p style={{
            fontFamily: 'var(--font-dm-sans)', fontSize: 16,
            lineHeight: 1.75, color: 'rgba(255,255,255,0.72)',
            maxWidth: 680, marginTop: -22, marginBottom: 40,
          }}>
            You run your experience. We handle everything around it, from the listing to
            the guest&rsquo;s questions, and your name is on the listing.
          </p>

          <div className="partner-split">
            <div>
              <p style={{
                fontFamily: 'var(--font-dm-sans)', fontSize: 12.5, fontWeight: 700,
                textTransform: 'uppercase', letterSpacing: '0.14em',
                color: 'var(--gold-warm)', marginBottom: 18,
              }}>
                {BRAND} handles
              </p>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
                {WE_HANDLE.map((item) => (
                  <li key={item} style={{
                    fontFamily: 'var(--font-dm-sans)', fontSize: 15,
                    lineHeight: 1.6, color: 'rgba(255,255,255,0.80)',
                    paddingLeft: 20, position: 'relative',
                  }}>
                    <span aria-hidden style={{
                      position: 'absolute', left: 0, top: 8,
                      width: 6, height: 6, borderRadius: '50%',
                      background: 'var(--gold-warm)',
                    }} />
                    {item}
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <p style={{
                fontFamily: 'var(--font-dm-sans)', fontSize: 12.5, fontWeight: 700,
                textTransform: 'uppercase', letterSpacing: '0.14em',
                color: 'rgba(255,255,255,0.55)', marginBottom: 18,
              }}>
                You handle
              </p>
              <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
                {YOU_HANDLE.map((item) => (
                  <li key={item} style={{
                    fontFamily: 'var(--font-dm-sans)', fontSize: 15,
                    lineHeight: 1.6, color: 'rgba(255,255,255,0.80)',
                    paddingLeft: 20, position: 'relative',
                  }}>
                    <span aria-hidden style={{
                      position: 'absolute', left: 0, top: 8,
                      width: 6, height: 6, borderRadius: '50%',
                      background: 'rgba(255,255,255,0.35)',
                    }} />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <p style={{
            marginTop: 40, paddingTop: 24,
            borderTop: '1px solid rgba(255,255,255,0.14)',
            fontFamily: 'var(--font-dm-sans)', fontSize: 14.5,
            lineHeight: 1.75, color: 'rgba(255,255,255,0.62)', maxWidth: 720,
          }}>
            For experiences you list with us, commission and payout terms depend on
            what you run and how often, so we agree them with you directly rather than
            printing a number that would not fit your operation. Nothing is exclusive:
            keep selling your experience anywhere else you already do.
          </p>
        </div>
      </section>

      {/* ═══════════════════════════════════
         STANDARDS
         ═══════════════════════════════════ */}
      <section style={{
        maxWidth: 1260, margin: '0 auto',
        padding: 'clamp(56px, 8vh, 100px) 6vw',
      }}>
        <p style={{
          fontFamily: 'var(--font-dm-sans)', fontSize: 11,
          fontWeight: 600, textTransform: 'uppercase',
          letterSpacing: '0.24em', color: 'var(--gold-text)', marginBottom: 16,
        }}>
          What we look for
        </p>
        <h2 style={{
          fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
          fontSize: 'clamp(1.5rem, 2.6vw, 2.125rem)',
          lineHeight: 1.14, letterSpacing: '-0.018em',
          color: INK, marginBottom: 36, maxWidth: 640, textWrap: 'balance',
        }}>
          We say no more than we say yes, and that is the point.
        </h2>

        <div className="partner-grid">
          {STANDARDS.map((s) => (
            <div key={s.title} style={{
              padding: '26px 26px 28px',
              borderRadius: 'var(--r-xl)',
              border: '1px solid var(--border)',
              background: 'var(--bg-warm)',
            }}>
              <h3 style={{
                fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                fontSize: 17, color: INK, marginBottom: 10,
              }}>
                {s.title}
              </h3>
              <p style={{
                fontFamily: 'var(--font-dm-sans)', fontSize: 14.5,
                lineHeight: 1.72, color: 'var(--text-secondary)',
              }}>
                {s.body}
              </p>
            </div>
          ))}
        </div>
      </section>

      {/* ═══════════════════════════════════
         REFERRAL PROGRAM
         ═══════════════════════════════════ */}
      <section
        id="referrals"
        aria-labelledby="referrals-title"
        style={{ background: 'var(--surface)', scrollMarginTop: 'var(--nav-h)' }}
      >
        <div style={{
          maxWidth: 1260, margin: '0 auto',
          padding: 'clamp(56px, 8vh, 100px) 6vw',
        }}>
          {/* Phones read the heading, then the terms card, then how to join; from 1024px the card sits beside both. */}
          <div className="partner-ref">
            <div className="partner-ref-head">
              <p style={{
                fontFamily: 'var(--font-dm-sans)', fontSize: 11,
                fontWeight: 600, textTransform: 'uppercase',
                letterSpacing: '0.24em', color: 'var(--gold-text)', marginBottom: 16,
              }}>
                Referral program
              </p>
              <h2 id="referrals-title" style={{
                fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                fontSize: 'clamp(1.5rem, 2.6vw, 2.125rem)',
                lineHeight: 1.14, letterSpacing: '-0.018em',
                color: INK, marginBottom: 20, textWrap: 'balance',
              }}>
                {/* One sentence a line, and the discount never split from its "off". */}
                Your guests get {referral.discount}&nbsp;off.<br />You earn {referral.rate}.
              </h2>
              <p style={{
                fontFamily: 'var(--font-dm-sans)', fontSize: 16.5,
                lineHeight: 1.75, color: 'var(--text-secondary)', maxWidth: 600,
              }}>
                For hotels, guesthouses, villa hosts and creators: the people visitors ask
                how to get from the airport, and what to do once they land. Share your own
                code, and {BRAND} takes care of the ride and the day.
              </p>
            </div>

            <div className="partner-ref-card">
              <h3 className="partner-ref-eyebrow">At a glance</h3>
              <dl className="partner-ref-terms">
                <div>
                  <dt>{referral.discount} off</dt>
                  <dd>for your guests, on our airport rides and tours</dd>
                </div>
                <div>
                  <dt>{referral.rate}</dt>
                  <dd>of what they pay comes to you, on every booking made with your codes</dd>
                </div>
                <div>
                  <dt>The {ordinal(referral.payoutDay)}</dt>
                  {/* Wise only (owner, Nov 29 2026). */}
                  <dd>of each month, we pay you in US dollars into your own Wise account.</dd>
                </div>
              </dl>
              <p className="partner-ref-foot">
                A booking counts once the trip has happened and the {referral.windowHours}-hour
                cancellation window has closed. Cancelled or refunded bookings earn nothing.
                You see what each booking earned, never your guests&rsquo; names or contact
                details.
              </p>
              {/* The section's one ask, beside the deal and the conditions it depends on: on
                  phones it follows them directly, not three steps later. */}
              <a href="#apply" onClick={askForInvitation} className="partner-ref-ask">
                Ask for my invitation<Arrow />
              </a>
              <p className="partner-ref-trust">
                Free to join. Guests book and pay online, so there is nothing for you to arrange.
              </p>
            </div>

            <div className="partner-ref-join">
              <h3 style={{
                fontFamily: 'var(--font-dm-sans)', fontSize: 12.5, fontWeight: 700,
                textTransform: 'uppercase', letterSpacing: '0.14em',
                color: 'var(--gold-text)', marginBottom: 16,
              }}>
                How to join
              </h3>
              {/* role=list: Safari drops a list's semantics when its markers are hidden. */}
              <ol className="partner-ref-steps" role="list">
                {[
                  {
                    title: 'Ask for an invitation',
                    body: 'Use the form below and tell us where your guests or followers come from. We reply within two working days.',
                  },
                  {
                    title: 'Sign in and make your codes',
                    body: `Your invitation opens your own dashboard at ${SITE_HOST}/referrals. Make up to ${spell(referral.maxCodes).toLowerCase()} codes, one for each place you share them.`,
                  },
                  {
                    title: 'Add your Wise account, then share',
                    body: 'Add the Wise US-dollar account we pay into, then share your code in welcome messages, booking confirmations or posts. In a post, say that you earn a commission.',
                  },
                ].map((s, i) => (
                  <li key={s.title} style={{ display: 'flex', gap: 16 }}>
                    <span aria-hidden style={{
                      flexShrink: 0, width: 30, height: 30, borderRadius: '50%',
                      background: 'var(--gold-dim)',
                      border: '1px solid rgba(0, 119, 139, 0.25)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                      fontSize: 13, color: 'var(--gold-text)',
                    }}>
                      {i + 1}
                    </span>
                    <div>
                      <p style={{
                        fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                        fontSize: 16.5, color: INK, marginBottom: 4,
                      }}>
                        {s.title}
                      </p>
                      <p style={{
                        fontFamily: 'var(--font-dm-sans)', fontSize: 16,
                        lineHeight: 1.65, color: 'var(--text-secondary)',
                      }}>
                        {s.body}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>

              <div className="partner-ref-signin">
                <Link href="/referrals/login" className="partner-text-link">
                  Already a partner? Sign in
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ═══════════════════════════════════
         APPLY
         ═══════════════════════════════════ */}
      <section id="apply" style={{ background: '#FAF9F7', scrollMarginTop: 'var(--nav-h)' }}>
        <div style={{
          maxWidth: 1260, margin: '0 auto',
          padding: 'clamp(56px, 8vh, 100px) 6vw',
        }}>
          <div className="partner-apply">
            <div>
              <p style={{
                fontFamily: 'var(--font-dm-sans)', fontSize: 11,
                fontWeight: 600, textTransform: 'uppercase',
                letterSpacing: '0.24em', color: 'var(--gold-text)', marginBottom: 16,
              }}>
                Get in touch
              </p>
              {/* Focusable (not in the Tab order) so the referral ask can bring focus here. */}
              <h2 ref={applyHeading} tabIndex={-1} style={{
                fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                fontSize: 'clamp(1.5rem, 2.6vw, 2.125rem)',
                lineHeight: 1.14, letterSpacing: '-0.018em',
                color: INK, marginBottom: 20, textWrap: 'balance',
              }}>
                {referralAsk ? 'Ask for your invitation.' : 'Tell us what you run.'}
              </h2>
              <p style={{
                fontFamily: 'var(--font-dm-sans)', fontSize: 15.5,
                lineHeight: 1.75, color: 'var(--text-secondary)', marginBottom: 16,
              }}>
                {referralAsk
                  ? 'Tell us who you are and where your guests or followers come from. We reply within two working days, and if it is a fit, your invitation goes to the email you give us.'
                  : 'A few lines is plenty. We read every one and reply within two working days.'}
              </p>
              <p style={{
                fontFamily: 'var(--font-dm-sans)', fontSize: 15.5,
                lineHeight: 1.75, color: 'var(--text-secondary)',
              }}>
                Prefer email? Write to{' '}
                <a
                  href={`mailto:${CONTACT_EMAIL}?subject=Partner%20inquiry`}
                  style={{ color: INK, fontWeight: 600, textDecoration: 'underline' }}
                >
                  {CONTACT_EMAIL}
                </a>
                .
              </p>
            </div>

            <div style={{
              background: 'var(--card-bg)',
              borderRadius: 'var(--r-xl)',
              border: '1px solid var(--border)',
              padding: 'clamp(24px, 3vw, 34px)',
            }}>
              {sent ? (
                <div style={{ textAlign: 'center', padding: '24px 8px' }}>
                  <p style={{ fontSize: 34, marginBottom: 12 }} aria-hidden>🇧🇸</p>
                  <h3 style={{
                    fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                    fontSize: 20, color: INK, marginBottom: 10,
                  }}>
                    Got it. Thank you.
                  </h3>
                  <p style={{
                    fontFamily: 'var(--font-dm-sans)', fontSize: 14.5,
                    lineHeight: 1.7, color: 'var(--text-secondary)', marginBottom: 22,
                  }}>
                    {referralAsk ? (
                      <>
                        We&rsquo;ll read it properly and come back to you within two working
                        days. If it is a fit, your invitation comes to {form.email}.
                      </>
                    ) : (
                      <>
                        We&rsquo;ll read it properly and come back to you within two working
                        days. If it looks like a fit, the next step is going through the day together.
                      </>
                    )}
                  </p>
                  <Link
                    href="/explore"
                    className="btn-outline"
                    style={{
                      display: 'inline-flex', alignItems: 'center', height: 42,
                      padding: '0 24px', fontSize: 14, fontWeight: 600,
                      borderRadius: 'var(--r-sm)',
                    }}
                  >
                    See the tours on the site
                  </Link>
                </div>
              ) : (
                <form onSubmit={handleSubmit}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div className="partner-fields">
                      <div>
                        <Label htmlFor="partner-name">Your name</Label>
                        <input
                          id="partner-name" className="field-input" required
                          autoComplete="name"
                          placeholder="Your name"
                          value={form.name}
                          onChange={(e) => setForm({ ...form, name: e.target.value })}
                        />
                      </div>
                      <div>
                        <Label htmlFor="partner-email">Email</Label>
                        <input
                          id="partner-email" className="field-input" type="email" required
                          autoComplete="email"
                          placeholder="you@email.com"
                          value={form.email}
                          onChange={(e) => setForm({ ...form, email: e.target.value })}
                        />
                      </div>
                    </div>

                    <div className="partner-fields">
                      <div>
                        <Label htmlFor="partner-business">Business or operation</Label>
                        <input
                          id="partner-business" className="field-input"
                          // WCAG 1.3.5: name, email and organization say what they are, so browsers can fill them. Not the island: a browser would offer the visitor's own home region.
                          autoComplete="organization"
                          placeholder={referralAsk ? 'Hotel, villa or channel name' : 'Business, or your own name'}
                          value={form.business}
                          onChange={(e) => setForm({ ...form, business: e.target.value })}
                        />
                      </div>
                      <div>
                        <Label htmlFor="partner-parish">Island or area</Label>
                        <input
                          id="partner-parish" className="field-input"
                          placeholder="e.g. Cable Beach"
                          value={form.parish}
                          onChange={(e) => setForm({ ...form, parish: e.target.value })}
                        />
                      </div>
                    </div>

                    <div>
                      <Label htmlFor="partner-kind">What do you run?</Label>
                      <select
                        id="partner-kind" className="field-input field-select"
                        value={form.kind}
                        onChange={(e) => {
                          setForm({ ...form, kind: e.target.value })
                          setKindFromAsk(false)
                        }}
                        aria-describedby={referralAsk && kindFromAsk ? 'partner-kind-note' : undefined}
                        // An aqua edge while it holds the answer the referral ask picked, so the eye finds the change.
                        data-picked={referralAsk && kindFromAsk ? '' : undefined}
                      >
                        <option value="">Choose one</option>
                        <option>Guided experience or tour</option>
                        <option>Tour company</option>
                        <option>Driver or transport</option>
                        <option>Restaurant or food spot</option>
                        <option>Attraction or heritage site</option>
                        <option>{REFERRAL_KIND}</option>
                        <option>Something else</option>
                      </select>
                      {referralAsk && kindFromAsk && (
                        <p id="partner-kind-note" className="partner-kind-note" style={{
                          marginTop: 6, fontFamily: 'var(--font-dm-sans)', fontSize: 13,
                          lineHeight: 1.5, color: 'var(--text-tertiary)',
                        }}>
                          Picked from the referral program above. You can change it.
                        </p>
                      )}
                    </div>

                    <div>
                      <Label htmlFor="partner-message">Tell us about it</Label>
                      <textarea
                        id="partner-message" className="field-input" required rows={5}
                        placeholder={referralAsk
                          ? 'Where your guests or followers come from, and where you would share your code: welcome messages, booking confirmations, posts.'
                          : 'What happens on the day, how long it takes, how many guests you can take, and what you charge.'}
                        value={form.message}
                        onChange={(e) => setForm({ ...form, message: e.target.value })}
                      />
                    </div>

                    {/* Honeypot: hidden from people, irresistible to bots. */}
                    <input
                      type="text" name="mapl_hp_field" tabIndex={-1} autoComplete="off"
                      data-1p-ignore="true" data-lpignore="true" data-form-type="other"
                      value={website} onChange={(e) => setWebsite(e.target.value)}
                      aria-hidden="true"
                      // display:none, not off-screen: an off-screen field was autofilled with the visitor's email (Oct 26 2026)
                      hidden
                      style={{ display: 'none' }}
                    />

                    {error && (
                      <p role="alert" style={{
                        fontFamily: 'var(--font-dm-sans)', fontSize: 13.5,
                        color: '#c00', lineHeight: 1.55,
                      }}>
                        {error}
                      </p>
                    )}

                    <button
                      type="submit"
                      className="btn-primary"
                      disabled={submitting}
                      style={{
                        width: '100%', height: 48, marginTop: 4,
                        fontSize: 15, fontWeight: 700,
                        opacity: submitting ? 0.6 : 1,
                        cursor: submitting ? 'wait' : 'pointer',
                      }}
                    >
                      {/* Echoes the referral ask that brought them here, without repeating its name on a different control. */}
                      {submitting ? 'Sending…' : referralAsk ? 'Request my invitation' : 'Send inquiry'}
                    </button>

                    <p style={{
                      fontFamily: 'var(--font-dm-sans)', fontSize: 12.5,
                      color: 'var(--text-tertiary)', lineHeight: 1.6, textAlign: 'center',
                    }}>
                      No cost, and no commitment.
                    </p>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      </section>

      <Footer />
    </div>
  )
}

function Label({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) {
  return (
    <label
      htmlFor={htmlFor}
      style={{
        display: 'block', fontFamily: 'var(--font-dm-sans)',
        fontSize: 12, fontWeight: 600, color: 'var(--text-tertiary)',
        textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 6,
      }}
    >
      {children}
    </label>
  )
}
