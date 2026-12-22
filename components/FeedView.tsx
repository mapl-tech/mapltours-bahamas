'use client'

import Image from 'next/image'
import Link from 'next/link'
import { experiences, singleExperiences, packageExperiences, slugify, type Experience } from '@/lib/experiences'
import { ADMIN_CHARGE_PERCENT } from '@/lib/refund-pricing'
import { EATS } from '@/lib/eats'
import { priceUnitLabel, isZonePriced, HEVC_SOURCE_TYPE } from '@/lib/experiences'
import { shownPrice, AREA_TOWN } from '@/lib/stay-area'
import { useStayZone } from '@/lib/use-stay-zone'
import { useCartStore } from '@/lib/cart'
import { addPackageToTrip, type AddResult } from '@/lib/add-to-trip'
import { isKeyOrReaderClick } from '@/lib/press'
import { fitCandidateStop, MAX_STOP_GAP_MIN } from '@/lib/day-route'
import { DAILY_HOUR_LIMIT } from '@/lib/day-hours'
import { useHydrated } from '@/lib/use-hydrated'
import { CULTURE_IMAGE, CULTURE_IMAGE_ALT, CULTURE_IMAGE_POSITION, HERO_POSITION, HERO_VIDEO_540, HERO_VIDEO_720, HERO_VIDEO_1080, HERO_VIDEO_PHONE, HERO_VIDEO_PHONE_HEVC, HERO_POSTER_PHONE, HERO_POSTER } from '@/lib/images'
import ExpCard from './ExpCard'
import MobileShort from './MobileShort'
import ReelStories from './ReelStories'
import InView from './InView'
import DestinationRail, { type RailPlace } from './DestinationRail'
import TasteOfNassau from './TasteOfNassau'
import Footer from './Footer'
import { useI18n } from '@/lib/i18n'
import { useRef, useState, useEffect, type MouseEvent } from 'react'
import { Award, Users, Headphones, ShieldCheck, Star, Heart, UtensilsCrossed, Compass, ChevronLeft, ChevronRight, MapPin, PlaneLanding, Route } from 'lucide-react'
import Arrow, { RouteText } from '@/components/ui/Arrow'
import { BRAND } from '@/lib/region'
import { INCLUDED_WORDS } from '@/lib/airport-transfers'

/** A phone's hero still through the optimiser, at the widths its tall box needs (sizes 112vw). */
const phonePosterSrcSet = (src: string) => [828, 1200].map((w) => `/_next/image?url=${encodeURIComponent(src)}&w=${w}&q=75 ${w}w`).join(', ')


/* Hero video, lazy loads on fast connections, shows poster on slow/mobile data */
function HeroVideo({ poster }: { poster: string }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [src, setSrc] = useState<string | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)

  useEffect(() => {
    // The video autoplays for everyone, reduced motion included (owner, Oct 4
    // 2026). Only data constraints keep the still: Data Saver and 2g. 3g
    // (Chrome's label for a 270 ms+ round trip, common on real phone
    // networks) gets the loop, only later, once the page has settled.
    const nav = navigator as Navigator & { connection?: { effectiveType?: string; saveData?: boolean } }
    const conn = nav.connection
    if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') return
    const slow = conn?.effectiveType === '3g'

    // One file per screen size. A phone shows a cover-cropped slice of the
    // frame, so the bio page's 720x540 cut looks like 1080p did there while
    // costing a fraction of it.
    const phone = window.matchMedia('(max-width: 767px)').matches
    const w = window.innerWidth * Math.min(window.devicePixelRatio || 1, 2)
    // A phone that plays HEVC takes its twin, about two thirds of the bytes on a cellular link (lib/images): the
    // same test the reels' <source> type makes (lib/experiences HEVC_SOURCE_TYPE), with the H.264 file otherwise.
    const hevc = phone && !!HERO_VIDEO_PHONE_HEVC && document.createElement('video').canPlayType(HEVC_SOURCE_TYPE) === 'probably'
    const file = phone ? (hevc ? HERO_VIDEO_PHONE_HEVC : HERO_VIDEO_PHONE) : w <= 900 ? HERO_VIDEO_540 : w <= 1600 ? HERO_VIDEO_720 : HERO_VIDEO_1080
    // No film yet (lib/images): the hero stays on its still.
    if (!file) return

    // Start a beat after the load event (fonts, poster, scripts are in), so
    // the loop never competes with the poster for LCP. The wait is capped:
    // on a phone a hanging tracker or a slow third-party script can hold the
    // load event for many seconds, and the hero used to sit on its still for
    // that whole time. The cap is measured from hydration, which on a slow
    // network is already well past the poster's paint.
    let started = false
    const go = () => { if (!started) { started = true; setSrc(file) } }
    let afterLoadTimer: ReturnType<typeof setTimeout> | undefined
    const afterLoad = () => { afterLoadTimer = setTimeout(go, slow ? 2500 : 800) }
    if (document.readyState === 'complete') afterLoad()
    else window.addEventListener('load', afterLoad, { once: true })
    const cap = setTimeout(go, slow ? 8000 : 4000)
    return () => { window.removeEventListener('load', afterLoad); if (afterLoadTimer) clearTimeout(afterLoadTimer); clearTimeout(cap) }
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (!src || !video) return

    // The poster fades only once frames are actually moving. 'playing' is
    // the signal; the first 'timeupdate' is the belt for engines that start
    // without announcing it.
    const onPlaying = () => setIsPlaying(true)
    video.addEventListener('playing', onPlaying)
    video.addEventListener('timeupdate', onPlaying, { once: true })

    const tryPlay = () => { const p = video.play(); if (p && typeof p.catch === 'function') p.catch(() => {}) }
    tryPlay()

    // Measured in WebKit (Sept 2026): with a <source> child, preload="none"
    // and play() in the same tick, Safari flipped paused to false and then
    // never fetched the file: readyState stayed 0 with the network idle for
    // as long as we watched, and the hero sat on its poster. The src
    // attribute plus preload="auto" avoids it; this watchdog is the belt: if
    // nothing has arrived after a few seconds, ask for the file again.
    // Safari has no navigator.connection, so on a slow link metadata can
    // legitimately still be in flight at 3 s: only re-ask when nothing is
    // loading either (the stuck state is idle, not loading).
    const watchdog = setTimeout(() => {
      if (video.readyState === 0 && !video.error && video.networkState !== HTMLMediaElement.NETWORK_LOADING) { video.load(); tryPlay() }
    }, 3000)

    // A muted inline loop may still be refused without a gesture (iOS Low
    // Power Mode, some Android data settings). The first tap, click or key
    // anywhere on the page is the gesture; the loop starts on it. When the
    // tab comes back from the background, start it again.
    const onGesture = () => { if (video.paused) tryPlay() }
    const gestures: Array<keyof WindowEventMap> = ['touchend', 'pointerup', 'click', 'keydown']
    gestures.forEach((g) => window.addEventListener(g, onGesture, { passive: true }))
    const onVisible = () => { if (document.visibilityState === 'visible' && video.paused) tryPlay() }
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      video.removeEventListener('playing', onPlaying)
      video.removeEventListener('timeupdate', onPlaying)
      gestures.forEach((g) => window.removeEventListener(g, onGesture))
      document.removeEventListener('visibilitychange', onVisible)
      clearTimeout(watchdog)
    }
  }, [src])

  return (
    <>
      {/* Poster, visible until the loop is actually playing. A <picture> so a
          phone gets its own upright still (lib/images HERO_POSTER_PHONE) and
          desktop the wide one, each through the image optimiser at the width
          its box needs. The <img> sits in the server HTML, so the preload
          scanner finds it before any script runs, and a phone fetches only its
          own. A phone's box is about 2:3 (390 by 580 CSS pixels and up): an
          upright still (3:4) is drawn about 112% of the screen's width to
          cover it, and the 4:3 hero about 200%, so sizes says so, and a phone
          takes a file wide enough not to be stretched (the 1920 for the hero). */}
      <picture>
        {HERO_POSTER_PHONE && (
          <source
            media="(max-width: 767px)"
            srcSet={phonePosterSrcSet(HERO_POSTER_PHONE)}
            sizes="112vw"
          />
        )}
        <img
          src={`/_next/image?url=${encodeURIComponent(poster)}&w=1920&q=75`}
          srcSet={`/_next/image?url=${encodeURIComponent(poster)}&w=1200&q=75 1200w, /_next/image?url=${encodeURIComponent(poster)}&w=1920&q=75 1920w`}
          sizes="(max-width: 767px) 200vw, 100vw"
          alt=""
          fetchPriority="high"
          decoding="async"
          width={1280}
          height={720}
          style={{
            position: 'absolute', inset: 0, width: '100%', height: '100%',
            objectFit: 'cover', objectPosition: HERO_POSITION,
            opacity: isPlaying ? 0 : 1,
            transition: 'opacity 1.2s ease',
            zIndex: 1,
          }}
        />
      </picture>
      {src && (
        <video
          ref={videoRef}
          src={src}
          muted loop playsInline
          preload="auto"
          aria-hidden="true"
          tabIndex={-1}
          style={{
            position: 'absolute', inset: 0,
            width: '100%', height: '100%',
            objectFit: 'cover', objectPosition: HERO_POSITION,
            opacity: isPlaying ? 1 : 0,
            transition: 'opacity 1.2s ease',
          }}
        />
      )}
    </>
  )
}

/**
 * The home page's tours (the story row's circles, Private tours' grid and its rail on a phone), by id, in this order:
 * the flamingos and the Fish Fry first, the day nobody else's island has, then the sights, then a driver for half a
 * day, then the ride to the dolphins. Every tour on sale, and once (owner, Dec 20 2026: "in the Plan your trip put all
 * tours", then "What is the difference between Private tours and Plan your trip on the home page?"): Plan your trip
 * listed the same four again below, and left the page that day (home-photos-once.spec). An id that leaves the catalogue
 * (or is paused) simply drops out, and a tour not named here is listed under "More experiences".
 */
const LEAD_TOUR_IDS = [202, 201, 203, 204]
const leadTours = LEAD_TOUR_IDS
  .map((id) => singleExperiences.find((e) => e.id === id))
  .filter((e): e is Experience => !!e)

function SectionHeader({ label, action }: { label: string; action?: { text: string; href: string } }) {
  const { t } = useI18n()
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 }}>
      {/* A real heading, as the destinations rail's (h2.text-label): the section had no title a screen reader
          could jump to. .text-label sets the size, weight and tracking, so it looks as the span did. */}
      <h2 className="text-label">{t(label)}</h2>
      {action && (
        // A 44px tap area round 21px of text (Dec 12 2026, measured at 360 to 1440); the negative margin keeps the
        // header's height as it was.
        <a href={action.href} style={{ display: 'inline-flex', alignItems: 'center', minHeight: 44, margin: '-12px 0', fontSize: 14, fontFamily: 'var(--font-dm-sans)', fontWeight: 500, color: 'var(--text-tertiary)' }}>
          {t(action.text)}<Arrow />
        </a>
      )}
    </div>
  )
}


// eslint-disable-next-line @typescript-eslint/no-explicit-any
function StepCarousel({ steps, renderCard }: { steps: any[]; renderCard: (s: any, i: number) => any }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const scroll = (dir: 'left' | 'right') => {
    if (!scrollRef.current) return
    scrollRef.current.scrollBy({ left: dir === 'left' ? -292 : 292, behavior: 'smooth' })
  }
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginBottom: 14, paddingRight: 4 }}>
        <button onClick={() => scroll('left')} aria-label="Previous step" style={{
          width: 44, height: 44, borderRadius: '50%', background: 'transparent',
          border: '1px solid rgba(255,255,255,0.15)', cursor: 'pointer',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          color: 'rgba(255,255,255,0.5)', transition: 'all 0.15s ease',
        }}>
          <ChevronLeft size={18} />
        </button>
        <button onClick={() => scroll('right')} aria-label="Next step" style={{
          width: 44, height: 44, borderRadius: '50%', background: 'var(--gold-warm)',
          border: 'none', cursor: 'pointer',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          color: 'var(--bg-dark)', transition: 'all 0.15s ease',
        }}>
          <ChevronRight size={18} />
        </button>
      </div>
      {/* Full-bleed on mobile: the rail sits inside .container (16px gutter),
          so without the negative margins its own padding doubles the inset
          and the last card stops 32px short of the screen edge. */}
      <div ref={scrollRef} className="no-scrollbar" tabIndex={0} role="region" aria-label="Ways to book, scroll options" style={{
        display: 'flex', gap: 12, overflowX: 'auto',
        scrollSnapType: 'x mandatory', WebkitOverflowScrolling: 'touch',
        margin: '0 -16px', paddingLeft: 16, paddingRight: 16,
        scrollPaddingLeft: 16,
      }}>
        {steps.map((s, i) => renderCard(s, i))}
      </div>
    </div>
  )
}

function FoodSection() {
  // No food stops are sold here yet (lib/eats is empty): render nothing. The hooks live in FoodRail, so none is
  // called conditionally (react-hooks/rules-of-hooks fails the build otherwise).
  if (EATS.length === 0) return null
  return <FoodRail />
}

function FoodRail() {
  const scrollRef = useRef<HTMLDivElement>(null)
  const { t } = useI18n()
  const { addStop, removeStop, isStopAdded } = useCartStore()
  const items = useCartStore((s) => s.items)
  const cartStops = useCartStore((s) => s.stops)
  const hydrated = useHydrated()
  // Pre-hydration the cart is empty on both sides of the render, so judge
  // against nothing rather than against a cart we have not loaded yet.
  const tours = hydrated ? items : []
  const ctx = { items: tours, stops: hydrated ? cartStops : [] }

  const scroll = (dir: 'left' | 'right') => {
    if (!scrollRef.current) return
    const amount = 340
    scrollRef.current.scrollBy({ left: dir === 'left' ? -amount : amount, behavior: 'smooth' })
  }

  return (
    <section className="section-y reveal" style={{ background: 'var(--bg-dark)' }}>
      <div className="container">
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', marginBottom: 8 }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <UtensilsCrossed size={15} color="var(--gold-warm)" />
              <span style={{
                fontFamily: 'var(--font-dm-sans)', fontWeight: 600,
                fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.08em',
                color: 'var(--gold-warm)',
              }}>
                {t('Food & Culture')}
              </span>
            </div>
            <h2 style={{
              fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
              fontSize: 'var(--fs-h2)',
              color: 'white', lineHeight: 1.15, letterSpacing: '-0.02em',
            }}>
              {t('A Taste of the Island')}
            </h2>
            <p style={{
              fontSize: 16, color: '#E8E6E1', lineHeight: 1.55,
              fontFamily: 'var(--font-dm-sans)', marginTop: 10,
              maxWidth: 460,
            }}>
              Real spots, no reservations needed: the kitchens locals swear by, worked into your tour day.
            </p>
            {/* Only the empty state gets a line of explanation, because only
                the empty state is inexplicable: every card is unaddable and
                nothing on screen says why. Once there are tours, each card
                carries its own status and the rule explains itself in place —
                repeating it up here was telling people something the buttons
                had already told them. */}
            {tours.length === 0 && (
              <p style={{
                fontSize: 14, color: 'var(--gold-warm)',
                fontFamily: 'var(--font-dm-sans)', marginTop: 10,
                maxWidth: 460, lineHeight: 1.5,
              }}>
                Food stops ride along a tour day. They are free, and your driver
                works them into the route. Add a tour first, then the spots near it
                open up.
              </p>
            )}
          </div>

          {/* Arrows */}
          <div style={{ display: 'flex', gap: 8, flexShrink: 0, marginBottom: 4 }}>
            <button
              onClick={() => scroll('left')}
              aria-label="Previous"
              style={{
                width: 44, height: 44, borderRadius: '50%',
                background: 'transparent',
                border: '1px solid rgba(255,255,255,0.15)',
                cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: 'var(--text-on-dark-2)',
                transition: 'all 0.2s ease',
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(255,255,255,0.08)'; e.currentTarget.style.color = '#fff' }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--text-on-dark-2)' }}
            >
              <ChevronLeft size={20} />
            </button>
            <button
              onClick={() => scroll('right')}
              aria-label="Next"
              style={{
                width: 44, height: 44, borderRadius: '50%',
                background: 'var(--gold-warm)',
                border: 'none',
                cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: 'var(--bg-dark)',
                transition: 'all 0.2s ease',
              }}
              onMouseEnter={(e) => { e.currentTarget.style.background = '#8FE3EC' }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'var(--gold-warm)' }}
            >
              <ChevronRight size={20} />
            </button>
          </div>
        </div>
      </div>

      {/* Scrollable cards */}
      <div
        ref={scrollRef}
        className="no-scrollbar"
        tabIndex={0}
        role="region"
        aria-label="Featured experiences, scroll"
        style={{
          display: 'flex', gap: 16,
          overflowX: 'auto',
          paddingTop: 28,
          paddingLeft: 'max(16px, calc((100vw - 1832px) / 2 + 48px))',
          paddingRight: 16,
        }}
      >
        {EATS.map((r) => {
          const added = hydrated && isStopAdded(r.name)
          const fit = fitCandidateStop(r, ctx)
          return (
          <div
            key={r.name}
            style={{
              flex: '0 0 310px',
              borderRadius: 'var(--r-xl)',
              overflow: 'hidden',
              background: 'var(--bg-dark-warm)',
              border: '1px solid rgba(255,255,255,0.06)',
              transition: 'all 0.3s ease',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.borderColor = 'rgba(255,255,255,0.14)'; e.currentTarget.style.transform = 'translateY(-3px)' }}
            onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'rgba(255,255,255,0.06)'; e.currentTarget.style.transform = '' }}
          >
            {/* Image */}
            <div style={{ position: 'relative', height: 200, overflow: 'hidden' }}>
<InView>              <Image
                src={r.image}
                alt={`${r.knownFor} at ${r.name}`}
                fill sizes="(max-width:768px) 85vw, 310px"
                style={{ objectFit: 'cover', transition: 'transform 0.4s ease' }}
              /></InView>
              <div style={{
                position: 'absolute', inset: 0,
                background: 'linear-gradient(0deg, rgba(0,0,0,0.4) 0%, transparent 50%)',
                pointerEvents: 'none',
              }} />
              {/* Location */}
              <span style={{
                position: 'absolute', bottom: 12, left: 12,
                display: 'flex', alignItems: 'center', gap: 4,
                fontSize: 13, fontWeight: 500, color: 'rgba(255,255,255,0.9)',
                fontFamily: 'var(--font-dm-sans)',
              }}>
                <MapPin size={12} strokeWidth={2} /> {r.town}, {r.parish}
              </span>
              {/* Free-stop pill, sets expectations honestly */}
              <span style={{
                position: 'absolute', top: 12, left: 12,
                padding: '3px 10px', borderRadius: 9999,
                background: 'rgba(0,0,0,0.45)', backdropFilter: 'blur(8px)',
                fontSize: 13, fontWeight: 600, color: '#fff',
                fontFamily: 'var(--font-dm-sans)', letterSpacing: '0.04em',
                textTransform: 'uppercase',
              }}>
                {t('Free stop')}
              </span>
            </div>

            {/* Info */}
            <div style={{ padding: '16px 18px 18px' }}>
              <h3 style={{
                fontFamily: 'var(--font-dm-sans)', fontWeight: 600,
                fontSize: 14, color: 'white', lineHeight: 1.3,
                marginBottom: 4,
              }}>
                {r.name}
              </h3>
              <p style={{
                fontSize: 13, color: 'var(--gold-warm)', fontWeight: 600,
                fontFamily: 'var(--font-dm-sans)', marginBottom: 6,
              }}>
                {r.knownFor}
              </p>
              <p style={{
                fontSize: 13, color: 'var(--text-on-dark-2)',
                fontFamily: 'var(--font-dm-sans)', lineHeight: 1.45,
                marginBottom: 14,
                display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
              }}>
                {r.description}
              </p>
              {/* Where this spot sits relative to the day being built. Kept
                  above the button so the answer arrives before the tap, not
                  after it. */}
              <p style={{
                fontSize: 13, fontFamily: 'var(--font-dm-sans)', marginBottom: 8,
                lineHeight: 1.4, minHeight: 16,
                color: added
                  ? 'var(--emerald)'
                  : fit.allowed ? 'var(--gold-warm)' : 'rgba(255,255,255,0.72)',
              }}>
                {added
                  ? fit.label
                  : fit.verdict === 'no-tours'
                    ? 'Free with any tour day'
                    : fit.verdict === 'stranded'
                      // One line in the 310px card (274px of text at 13px): the longer
                      // "Nothing in your day comes within 30 min of it" left "it" alone on a second line.
                      ? `Over ${MAX_STOP_GAP_MIN} min from everything in your day`
                      : fit.verdict === 'full'
                        ? `No room left in your ${DAILY_HOUR_LIMIT}-hour day`
                        : fit.label}
              </p>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {/* Three states, three different answers. Two of them are
                    about tours rather than about this restaurant — no tours
                    yet, or no tour left without a stop — and both are fixed
                    by booking one, so the control becomes the way to do that
                    instead of a dead button. Only distance is a genuine
                    refusal: adding a spot that far out would quietly lengthen
                    the drive for everything else in the day. */}
                {!added && fit.verdict === 'no-tours' ? (
                  <Link
                    href="/explore"
                    style={{
                      flex: 1, minHeight: 44, borderRadius: 9999,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      background: 'rgba(255,255,255,0.08)',
                      border: '1px solid rgba(255,255,255,0.16)',
                      color: '#fff', textDecoration: 'none',
                      fontSize: 14, fontWeight: 700,
                      fontFamily: 'var(--font-dm-sans)',
                    }}
                  >
                    {t('Choose a tour')}
                  </Link>
                ) : !added && !fit.allowed ? (
                  <button
                    disabled
                    title={fit.reason ?? undefined}
                    style={{
                      flex: 1, minHeight: 44, borderRadius: 9999,
                      background: 'rgba(255,255,255,0.05)',
                      border: '1px solid rgba(255,255,255,0.10)',
                      color: 'rgba(255,255,255,0.42)',
                      cursor: 'not-allowed',
                      fontSize: 14, fontWeight: 700,
                      fontFamily: 'var(--font-dm-sans)',
                    }}
                  >
                    {fit.verdict === 'full' ? t('Day is full') : t('Off your route')}
                  </button>
                ) : (
                <button
                  onClick={() => (added ? removeStop(r.name) : addStop({
                    name: r.name, town: r.town, parish: r.parish,
                    knownFor: r.knownFor, image: r.image, mapsQuery: r.mapsQuery,
                  }))}
                  aria-pressed={added}
                  aria-label={added ? `Remove ${r.name} from your itinerary` : `Add ${r.name} to your itinerary`}
                  style={{
                    flex: 1, minHeight: 44, borderRadius: 9999,
                    background: added ? 'var(--emerald)' : 'var(--gold)',
                    color: added ? '#fff' : 'var(--gold-ink)',
                    border: 'none', cursor: 'pointer',
                    fontSize: 14, fontWeight: 700,
                    fontFamily: 'var(--font-dm-sans)',
                    transition: 'all 0.2s ease',
                  }}
                >
                  {added ? t('\u2713 On your route') : t('+ Add to itinerary')}
                </button>
                )}
                <a
                  href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r.mapsQuery)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Directions to ${r.name} in Google Maps`}
                  style={{
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    width: 44, height: 44, borderRadius: 9999, flexShrink: 0,
                    background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.12)',
                    color: '#e6e6e6', textDecoration: 'none', fontSize: 15,
                    transition: 'all 0.2s ease',
                  }}
                >
                  {'\u2197'}
                </a>
              </div>
            </div>
          </div>
          )
        })}
      </div>

      {/* Honest framing: these are recommendations, not MAPL products. */}
      <div className="container">
        <p style={{
          marginTop: 20, fontSize: 14, color: '#ADADAD',
          fontFamily: 'var(--font-dm-sans)',
        }}>
          Stops you add are free, they ride along with your booking and your driver builds them into your day.
        </p>
      </div>
    </section>
  )
}

/**
 * Ready-made package days. Kept out of the reel feed and the build-your-own
 * grids because each one bundles activities that are also sold singly, so
 * listing them together duplicates the catalog and lets a guest book the
 * same attraction twice. Adding one swaps out any of its components already
 * in the itinerary (see cart.addItem).
 *
 * A horizontal rail of identical cards, on a light band so it still reads
 * apart from the dark food rail above it. The day's running order is the
 * card's main content, because the sequence is what makes a package a
 * package.
 */
function PackagesSection() {
  // None sold here yet (every tour is a single, lib/catalogue): show nothing rather than a heading over
  // an empty rail. Hooks below run in the same order on every render, so the early return comes first of all.
  if (packageExperiences.length === 0) return null
  return <PackagesRail />
}

function PackagesRail() {
  const railRef = useRef<HTMLDivElement>(null)
  const { t, formatPrice } = useI18n()
  // Where the guest is staying (lib/stay-area): each day's price from there.
  const zone = useStayZone()
  const { items, removeItem, isInCart, conflictsInCart } = useCartStore()
  const hydrated = useHydrated()
  // Adding any package clears every single tour (an itinerary is one kind or
  // the other), so this is said once for the whole rail, not on each card.
  const singleTours = hydrated ? items.filter((i) => i.kind !== 'package') : []
  const singles = singleTours.length
  const days = hydrated ? items.filter((i) => i.kind === 'package') : []
  // After an add the card's button becomes its Checkout link: focus goes
  // there, not to the page.
  const addedLinks = useRef(new Map<number, HTMLAnchorElement>())
  // And after Undo, back to the card's Add this day.
  const addButtons = useRef(new Map<number, HTMLButtonElement>())
  // A pointer's second click or tap straight after an add lands on the card
  // again: it must never be the one that removes the day just added. Nor,
  // straight after a Remove, the one that adds it back: emptying the
  // itinerary takes the line above the rail away, and the rail moved Add
  // this day up under the pointer. A key press is always meant (a held key
  // is stopped below, on keydown).
  const addedAt = useRef(new Map<number, number>())
  const removedAt = useRef(new Map<number, number>())
  const justAdded = (pkg: Experience) => Date.now() - (addedAt.current.get(pkg.id) ?? 0) < 700
  const justRemoved = (pkg: Experience) => Date.now() - (removedAt.current.get(pkg.id) ?? 0) < 700
  // The button pressed is replaced by the other one in its place, so focus
  // follows it there, already on screen (no scroll), when the press was made
  // where focus was: a key, a screen reader, a mouse in Chrome. Not after a
  // tap that left focus elsewhere: Safari rings any element script focuses.
  const focusFollows = (e: MouseEvent<HTMLElement>) => document.activeElement === e.currentTarget || isKeyOrReaderClick(e)
  const addDay = (pkg: Experience, e: MouseEvent<HTMLButtonElement>) => {
    if (!isKeyOrReaderClick(e) && justRemoved(pkg)) return
    const follow = focusFollows(e)
    // Also run for an add finished after the guest said where they are
    // staying ('asking', lib/stay-area): only a day that went in counts.
    const done = (result: AddResult) => {
      if (result !== 'added' && result !== 'swapped') return
      addedAt.current.set(pkg.id, Date.now())
      if (follow) requestAnimationFrame(() => addedLinks.current.get(pkg.id)?.focus({ preventScroll: true }))
    }
    done(addPackageToTrip(pkg, {
      placement: 'page',
      checkout: true,
      onUndo: () => requestAnimationFrame(() => addButtons.current.get(pkg.id)?.focus({ preventScroll: true })),
      onLater: done,
    }))
  }
  const removeDay = (pkg: Experience, e: MouseEvent<HTMLButtonElement>) => {
    if (!isKeyOrReaderClick(e) && justAdded(pkg)) return
    const follow = focusFollows(e)
    removedAt.current.set(pkg.id, Date.now())
    removeItem(pkg.id)
    if (follow) requestAnimationFrame(() => addButtons.current.get(pkg.id)?.focus({ preventScroll: true }))
  }
  // A held Enter repeats: never onto the button that takes the pressed one's
  // place. Space presses a button only when let go, and scrolls from a link,
  // so a held Space, like any other held key, carries on as usual.
  const noHeldPress = (e: { repeat: boolean; key: string; preventDefault: () => void }) => {
    if (e.repeat && e.key === 'Enter') e.preventDefault()
  }

  const scroll = (dir: 'left' | 'right') => {
    if (!railRef.current) return
    railRef.current.scrollBy({ left: dir === 'left' ? -336 : 336, behavior: 'smooth' })
  }

  return (
    <section className="pkg-band">
      <div className="container">
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 24 }}>
          <div style={{ maxWidth: 620 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <span aria-hidden style={{ width: 26, height: 2, background: 'var(--gold)', borderRadius: 2 }} />
              <span style={{
                fontFamily: 'var(--font-dm-sans)', fontWeight: 600,
                fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.1em',
                color: 'var(--gold-text)',
              }}>
                {t('Ready-made days')}
              </span>
            </div>
            <h2 style={{
              fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
              fontSize: 'var(--fs-h2)',
              color: 'var(--text-primary)', lineHeight: 1.1, letterSpacing: '-0.025em',
              textWrap: 'balance',
            }}>
              {t('Whole days, already planned')}
            </h2>
            <p style={{
              fontSize: 15, color: 'var(--text-secondary)',
              fontFamily: 'var(--font-dm-sans)', marginTop: 10, lineHeight: 1.5,
            }}>
              {t('Two or three experiences run back to back, in the right order, driven door to door. Book a ready-made day or build your own, you decide.')}
            </p>
            {/* Said while anything is in the itinerary, so adding a day
                swaps this line's words rather than removing it: the rail
                jumped 52 to 71px when it went. */}
            {(singles > 0 || days.length > 0) && (
              <p id="pkg-replaces-note" className="pkg-replaces" style={{
                fontSize: 14, color: 'var(--gold-text)', fontWeight: 600,
                fontFamily: 'var(--font-dm-sans)', marginTop: 10, lineHeight: 1.45,
              }}>
                {singles === 1
                  ? t('Adding a ready-made day replaces {tour} in your itinerary.').replace('{tour}', t(singleTours[0].title))
                  : singles > 1
                    ? t('Adding a ready-made day replaces the {n} tours in your itinerary.').replace('{n}', String(singles))
                    : days.length === 1
                      ? t('Your itinerary is {day}, a ready-made day.').replace('{day}', t(days[0].title))
                      : t('Your itinerary holds {n} ready-made days.').replace('{n}', String(days.length))}
              </p>
            )}
          </div>

          {/* Wider screens only: on a phone they took a third of the width
              from the heading, and the rail swipes, its next card peeking. */}
          <div className="hide-mobile" style={{ display: 'flex', gap: 8, flexShrink: 0, marginBottom: 4 }}>
            <button onClick={() => scroll('left')} aria-label="Previous packages" style={{
              width: 44, height: 44, borderRadius: '50%', background: 'transparent',
              border: '1px solid var(--border-strong)', cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: 'var(--text-secondary)', transition: 'all 0.2s ease',
            }}>
              <ChevronLeft size={20} />
            </button>
            <button onClick={() => scroll('right')} aria-label="Next packages" style={{
              width: 44, height: 44, borderRadius: '50%', background: 'var(--accent)',
              border: 'none', cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: '#fff', transition: 'all 0.2s ease',
            }}>
              <ChevronRight size={20} />
            </button>
          </div>
        </div>
      </div>

      <div
        ref={railRef}
        className="pkg-rail no-scrollbar"
        tabIndex={0}
        role="region"
        aria-label="Package days, scroll"
      >
        {packageExperiences.map((pkg) => {
          const inCart = hydrated && isInCart(pkg.id)
          // Single tours are covered by the line above the rail; a card only
          // speaks for itself when it bundles every one of them (the same
          // day, ready-made: an upgrade, said as one) or shares an activity
          // with a package already in the itinerary, which adding it drops.
          const covers = singles > 0 && singleTours.every((i) => (pkg.includes ?? []).includes(i.id))
          const replaces = hydrated ? conflictsInCart(pkg).filter((i) => i.kind === 'package') : []
          const note = inCart
            ? null
            : covers
              ? singles === 1
                ? t('Includes the tour in your itinerary, as one day.')
                : singles === 2
                  ? t('Includes both tours in your itinerary, as one day.')
                  : t('Includes the {n} tours in your itinerary, as one day.').replace('{n}', String(singles))
              : replaces.length > 0
                ? t('Replaces {tours} in your itinerary.').replace('{tours}', replaces.map((i) => t(i.title)).join(` ${t('and')} `))
                : null
          const noteId = note ? `pkg-note-${pkg.id}` : singles > 0 ? 'pkg-replaces-note' : undefined
          const steps = (pkg.includes ?? [])
            .map((id) => experiences.find((e) => e.id === id)?.title)
            .filter(Boolean) as string[]
          return (
            <article key={pkg.id} className="pkg-card">
              <div className="pkg-photo">
                <Link
                  href={`/experience/${slugify(pkg.title)}`}
                  className="pkg-media"
                  aria-label={`${t(pkg.title)}, ${(pkg.includes ?? []).length} ${t('in one day')}`}
                >
                  <InView>
                    <Image
                      src={pkg.image}
                      alt=""
                      fill
                      sizes="(max-width: 767px) 84vw, 320px"
                      style={{ objectFit: 'cover' }}
                    />
                  </InView>
                  <span style={{
                    position: 'absolute', top: 12, left: 12,
                    padding: '4px 11px', borderRadius: 9999,
                    background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(8px)',
                    fontSize: 13, fontWeight: 600, color: '#fff',
                    fontFamily: 'var(--font-dm-sans)', letterSpacing: '0.04em',
                    textTransform: 'uppercase',
                  }}>
                    {(pkg.includes ?? []).length} {t('in one day')}
                  </span>
                </Link>
                {/* What adding this day would change, over the foot of its
                    photo: in the card's body it made every card in the rail as
                    tall as the longest note, an empty band on all the others
                    (66 to 96px measured). Taps pass through to the photo. */}
                {note && (
                  <p id={`pkg-note-${pkg.id}`} className="pkg-replaces pkg-note">
                    {note}
                  </p>
                )}
              </div>

              <div className="pkg-body">
                <p style={{
                  fontSize: 13, fontWeight: 600, letterSpacing: '0.06em',
                  textTransform: 'uppercase', color: 'var(--text-tertiary)',
                  fontFamily: 'var(--font-dm-sans)', marginBottom: 6,
                }}>
                  {t(pkg.duration)} · {pkg.destination}
                </p>
                <h3 style={{
                  fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                  fontSize: 17, lineHeight: 1.25, letterSpacing: '-0.01em',
                  color: 'var(--text-primary)', marginBottom: 12,
                  minHeight: 42,
                }}>
                  <Link
                    href={`/experience/${slugify(pkg.title)}`}
                    className="tap-target"
                    style={{ color: 'inherit', textDecoration: 'none' }}
                  >
                    {t(pkg.title)}
                  </Link>
                </h3>

                <ol className="pkg-steps">
                  {steps.map((title) => <li key={title}>{t(title)}</li>)}
                </ol>

                <div className="pkg-buy" style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <p style={{ margin: 0, lineHeight: '28px' }}>
                      <span style={{
                        fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
                        fontSize: 20, color: 'var(--text-primary)', letterSpacing: '-0.01em',
                      }}>
                        {(() => {
                          const shown = shownPrice(pkg, zone)
                          if (shown.notSold && zone) return `${t('Not booked online from')} ${AREA_TOWN[zone]}`
                          return `${isZonePriced(pkg.pricing) && !shown.exact ? `${t('From')} ` : ''}${formatPrice(shown.amount)}`
                        })()}
                      </span>{' '}
                      <span style={{ fontSize: 13, color: 'var(--text-tertiary)', fontFamily: 'var(--font-dm-sans)' }}>
                        {priceUnitLabel(pkg.pricing)}
                      </span>
                    </p>
                    {/* Remove sits beside the price, never in the button's
                        place: under the button, it landed exactly where Add
                        this day had been, so a double click added the day and
                        then emptied the itinerary. */}
                    {inCart && (
                      <button
                        className="pkg-remove"
                        onClick={(e) => removeDay(pkg, e)}
                        onKeyDown={noHeldPress}
                        aria-label={`Remove ${pkg.title} from your itinerary`}
                        // A 44px target that the row does not grow for: the
                        // negative margins give its height back.
                        style={{
                          minHeight: 44, margin: '-8px 0', padding: '0 2px', background: 'none', border: 'none', cursor: 'pointer',
                          fontSize: 13, fontWeight: 600, color: 'var(--text-tertiary)', flexShrink: 0,
                          fontFamily: 'var(--font-dm-sans)', textDecoration: 'underline',
                        }}
                      >
                        {t('Remove')}
                      </button>
                    )}
                  </div>
                  {/* Once the day is in the itinerary the button stops being a
                      toggle and becomes the way forward, in the same place:
                      tapping it goes to checkout. Removing is the quiet link
                      above, so the primary action is never "undo what you
                      just did". */}
                  {inCart ? (
                    <>
                      <Link
                        href="/checkout"
                        ref={(el) => { if (el) addedLinks.current.set(pkg.id, el); else addedLinks.current.delete(pkg.id) }}
                        // The second click of a double click lands here, in
                        // the button's place: it stays an add, not a trip
                        // to checkout.
                        onClick={(e) => { if (!isKeyOrReaderClick(e) && justAdded(pkg)) e.preventDefault() }}
                        onKeyDown={noHeldPress}
                        style={{
                          width: '100%', minHeight: 44, borderRadius: 9999,
                          background: 'var(--emerald)', color: '#fff',
                          display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7,
                          textDecoration: 'none',
                          fontSize: 14, fontWeight: 700, fontFamily: 'var(--font-dm-sans)',
                        }}
                        onMouseEnter={(e) => { e.currentTarget.style.filter = 'brightness(1.08)' }}
                        onMouseLeave={(e) => { e.currentTarget.style.filter = '' }}
                      >
                        {t('\u2713 Added')} · {t('Checkout')}<Arrow className="ui-arrow--flush" />
                      </Link>
                    </>
                  ) : (
                    <button
                      ref={(el) => { if (el) addButtons.current.set(pkg.id, el); else addButtons.current.delete(pkg.id) }}
                      onClick={(e) => addDay(pkg, e)}
                      onKeyDown={noHeldPress}
                      aria-label={`${t('Add this day')}: ${t(pkg.title)}`}
                      aria-describedby={noteId}
                      style={{
                        width: '100%', minHeight: 44, borderRadius: 9999,
                        background: 'var(--gold)', color: 'var(--gold-ink)',
                        border: 'none', cursor: 'pointer',
                        fontSize: 14, fontWeight: 700, fontFamily: 'var(--font-dm-sans)',
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.filter = 'brightness(1.08)' }}
                      onMouseLeave={(e) => { e.currentTarget.style.filter = '' }}
                    >
                      {t('Add this day')}
                    </button>
                  )}
                </div>
              </div>
            </article>
          )
        })}
      </div>
    </section>
  )
}

/** Gap between trending cards. Shared by the rail and the arrow step so a tap
 *  always lands exactly one card along. */
const TRENDING_GAP = 12

/**
 * The tours on a phone: a rail, which says in one screen what a stack of tall cards took several for, as Popular
 * destinations directly above is one (that one never ends; this one has three tours and stops at each end).
 *
 * Only the snapped card is handed `active`, so only one video element exists at a time: that is the entire reason this
 * tracks scroll position. See the note on MobileShort's `active` prop.
 */
function TourRail({ items }: { items: Experience[] }) {
  const railRef = useRef<HTMLDivElement>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  // Video is opt-in, not opt-out: until we know the connection can carry it,
  // every card stays on its poster. Mirrors the hero's guard above.
  const [videoOk, setVideoOk] = useState(false)

  useEffect(() => {
    // Reduced motion plays too (owner, Oct 4 2026); Data Saver and 2g do not.
    const nav = navigator as Navigator & {
      connection?: { effectiveType?: string; saveData?: boolean }
    }
    const conn = nav.connection
    if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') return
    setVideoOk(true)
  }, [])

  /**
   * Which card is being looked at.
   *
   * A centre band rather than scrollLeft arithmetic. Shrinking the rail's own
   * box to the middle 20% means exactly one card can overlap it at a time, so
   * the active index needs no pitch constant, no tie-break, and no reading of
   * offsetWidth on the scroll path. The four hardcoded scroll pitches
   * elsewhere in this file (128, 180, 495, 703) are each a number that has to
   * be kept in step with a CSS width by hand; this needs none.
   */
  useEffect(() => {
    const rail = railRef.current
    if (!rail) return
    const cards = Array.from(rail.children) as HTMLElement[]
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue
          const i = cards.indexOf(e.target as HTMLElement)
          if (i >= 0) setActiveIndex((prev) => (prev === i ? prev : i))
        }
      },
      { root: rail, rootMargin: '0px -40% 0px -40%', threshold: 0 },
    )
    for (const c of cards) io.observe(c)
    return () => io.disconnect()
  }, [items.length])

  /** One card plus one gap, measured rather than assumed: the card is
   *  min(86vw, 340px), so the number differs between a phone and a tablet and
   *  only the layout knows which one happened. Read on tap, never on scroll. */
  const scroll = (dir: 'left' | 'right') => {
    const rail = railRef.current
    const first = rail?.firstElementChild as HTMLElement | null
    if (!rail || !first) return
    const s = first.offsetWidth + TRENDING_GAP
    rail.scrollBy({ left: dir === 'left' ? -s : s, behavior: 'smooth' })
  }

  const atStart = activeIndex <= 0
  const atEnd = activeIndex >= items.length - 1

  return (
    <>
      <div className="container">
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          gap: 16, marginBottom: 16,
        }}>
          {/* Announced, because position in a rail is information a sighted
              visitor gets for free from the cards sliding and a screen reader
              visitor otherwise never gets at all. The visible text stays terse;
              the announced text is a sentence, because "3 / 5" read aloud is
              not one. */}
          <span
            aria-live="polite"
            aria-atomic="true"
            style={{
              fontFamily: 'var(--font-dm-sans)', fontWeight: 500, fontSize: 14,
              color: 'var(--text-secondary)',
            }}
          >
            <span aria-hidden>{activeIndex + 1} / {items.length}</span>
            <span className="visually-hidden">
              {`Showing ${activeIndex + 1} of ${items.length}, ${items[activeIndex]?.title ?? ''}`}
            </span>
          </span>
          {/* Disabled at the ends rather than silently doing nothing. A tap
              that produces no movement and no explanation reads as a broken
              control, and a screen reader otherwise gets no signal that the
              rail has run out. On the light ground (Dec 21 2026), the colours
              of Popular destinations' buttons (.dest-rail__btn): the deep aqua
              for Next, as navigation is never the booking gold. */}
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button
              onClick={() => scroll('left')}
              disabled={atStart}
              aria-label="Previous"
              style={{
                width: 44, height: 44, borderRadius: '50%',
                background: 'transparent', border: '1px solid var(--border-strong)',
                cursor: atStart ? 'default' : 'pointer', opacity: atStart ? 0.4 : 1,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: 'var(--text-secondary)', transition: 'all 0.2s ease',
              }}
            >
              <ChevronLeft size={18} />
            </button>
            <button
              onClick={() => scroll('right')}
              disabled={atEnd}
              aria-label="Next"
              style={{
                width: 44, height: 44, borderRadius: '50%',
                background: 'var(--accent)', border: 'none',
                cursor: atEnd ? 'default' : 'pointer', opacity: atEnd ? 0.4 : 1,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                color: '#fff', transition: 'all 0.2s ease',
              }}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        </div>
      </div>

      {/* The rail is a SIBLING of .container, not a child, so it is already
          full width and carries its own 16px gutter. That gutter matches
          .container's so the first card lines up under the heading, and
          scrollPaddingLeft keeps it lined up after every snap. The
          paddingBottom/marginBottom pair buys back the room the card shadow
          needs, which overflow-x would otherwise slice: the same trade
          .pkg-rail makes in globals.css. */}
      <div
        ref={railRef}
        className="no-scrollbar"
        tabIndex={0}
        role="region"
        aria-label="Our tours, scroll"
        style={{
          display: 'flex', gap: TRENDING_GAP, overflowX: 'auto',
          scrollSnapType: 'x mandatory', WebkitOverflowScrolling: 'touch',
          paddingLeft: 16, paddingRight: 16, scrollPaddingLeft: 16,
          paddingBottom: 28, marginBottom: -24,
        }}
      >
        {items.map((exp, i) => (
          <div
            key={exp.id}
            /* snap-stop keeps a fling from crossing three cards and leaving
               three aborted media fetches racing each other. */
            style={{
              flex: '0 0 min(86vw, 340px)',
              scrollSnapAlign: 'start',
              scrollSnapStop: 'always',
            }}
          >
            <MobileShort
              exp={exp}
              active={videoOk && i === activeIndex}
              badge={i === 0 ? 'Featured' : undefined}
            />
          </div>
        ))}
      </div>
    </>
  )
}

function MobilePosterCard({ exp }: { exp: Experience }) {
  const { t, formatPrice } = useI18n()
  const shown = shownPrice(exp, useStayZone())
  return (
    <Link
      href={`/experience/${slugify(exp.title)}`}
      style={{
        position: 'relative', display: 'block', aspectRatio: '3 / 4',
        borderRadius: 'var(--r-xl)', overflow: 'hidden', background: 'var(--card-bg)',
        WebkitTapHighlightColor: 'transparent',
      }}
    >
<InView>      <Image
        src={exp.image}
        alt=""
        fill
        sizes="(max-width: 767px) 46vw, 20vw"
        quality={70}
        loading="lazy"
        style={{ objectFit: 'cover', objectPosition: exp.imagePosition }}
      /></InView>
      {/* The title and price sit on their own dark plate (.photo-text): the card-wide fade it replaces left the
          title at 1.5 to 3:1 over bright photos. */}
      <div className="photo-text photo-text--12" style={{ position: 'absolute', left: 12, right: 12, bottom: 12, color: '#fff' }}>
        <p style={{ fontFamily: 'var(--font-syne)', fontWeight: 700, fontSize: 15, lineHeight: 1.25, margin: 0, textShadow: '0 1px 2px rgba(0,0,0,0.5)' }}>
          {t(exp.title)}
        </p>
        <p style={{ fontFamily: 'var(--font-dm-sans)', fontSize: 13, fontWeight: 500, margin: '4px 0 0', color: 'rgba(255,255,255,0.88)' }}>
          {shown.exact ? '' : `${t('From')} `}{formatPrice(shown.amount)}<br />{t(exp.duration)}
        </p>
      </div>
    </Link>
  )
}

function AllExperiencesSection() {
  const { t } = useI18n()
  const [visibleCount, setVisibleCount] = useState(15)
  // The tours the section above does not show: a tour, and its picture, appears once on the page (owner: "Try not to
  // use the same images twice for tours"). Every tour is one tap away on Explore.
  const rest = singleExperiences.filter((e) => !leadTours.some((v) => v.id === e.id))
  const visible = rest.slice(0, visibleCount)
  const hasMore = visibleCount < rest.length
  const remaining = rest.length - visibleCount
  // Every tour on sale is already above: no heading over an empty grid.
  if (rest.length === 0) return null

  return (
    <section className="container section-y reveal">
      <SectionHeader label="More experiences" action={{ text: 'See all experiences', href: '/explore' }} />
      {/* Desktop: cards, four across while they fill rows of four, three across when they fill rows of three, so the
          grid never ends on empty slots. ExpCard's image is sized for a third of the row. */}
      <div className="hide-mobile" style={{ display: 'grid', gridTemplateColumns: `repeat(${visible.length % 4 !== 0 && visible.length % 3 === 0 ? 3 : 4}, 1fr)`, gap: 14 }}>
        {visible.map((e) => <ExpCard key={e.id} exp={e} />)}
      </div>
      {/* Phones: a two-up poster grid. The previous 15 screen-tall video
          cards made this section 9,877px of a 16,898px page, mounted 15
          <video> elements that never let go, and pulled 54 to 114 MB in one
          scroll. The tours above already play their clips; here a tap
          opens the reel. */}
      <div className="hide-desktop mobile-poster-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
        {visible.map((e) => <MobilePosterCard key={e.id} exp={e} />)}
      </div>
      {hasMore && (
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 40 }}>
          <button
            onClick={() => setVisibleCount((prev) => Math.min(prev + 10, experiences.length))}
            style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              height: 48, padding: '0 36px',
              borderRadius: 9999,
              background: 'transparent',
              border: '1.5px solid var(--accent)',
              color: 'var(--text-primary)',
              fontFamily: 'var(--font-dm-sans)',
              fontWeight: 600, fontSize: 14,
              cursor: 'pointer',
              transition: 'all 0.2s ease',
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = 'var(--accent)'
              e.currentTarget.style.color = '#fff'
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = 'transparent'
              e.currentTarget.style.color = 'var(--text-primary)'
            }}
          >
            {t('Load more')} ({remaining > 10 ? 10 : remaining} {t('more')})
          </button>
        </div>
      )}
    </section>
  )
}

/**
 * `rideFrom`: the cheapest ride on the fare card (lib/airport-transfers cheapestFare). `places`: Nassau and the places
 * our tours go, with their photos and how many tours go there (lib/popular-places). Both read by the server page
 * (app/page.tsx).
 */
export default function FeedView({ rideFrom, places }: { rideFrom: number; places: RailPlace[] }) {
  const { t, unit, formatPrice } = useI18n()
  // Where the guest is staying (lib/stay-area): tour prices from there.
  const stayZone = useStayZone()
  return (
    <div>
      {/* ═══ HERO, 16/4 desktop, 1/1 mobile ═══ */}
      <section className="hero-section">
        {/* Video background */}
        <HeroVideo poster={HERO_POSTER} />
        {/* Top scrim for nav readability. Both scrims sit at z 2, above the
            poster (z 1): without it the poster covered them until the loop
            started, and the headline read 2.1:1 over the white sand. 0.6 at
            the top: the header's white menu icon sits on it, and over a
            bright sky it computed 2.84:1 at 0.5. */}
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 140, zIndex: 2, background: 'linear-gradient(180deg, rgba(0,0,0,0.6) 0%, transparent 100%)', pointerEvents: 'none' }} />
        {/* The hero's scrim (globals.css .hero-scrim). On a phone the copy spans the frame, so a bottom-anchored dark
            band carries it; from 1024px the copy sits on the left, so the shade follows it there and the rest of the
            footage keeps its colour (Dec 10 2026: the full-width band left the whole frame murky). */}
        <div className="hero-scrim" aria-hidden="true" />
        {/* hero-copy: the copy's own shade (globals.css), for the montage's
            bright frames. */}
        <div className="container hero-copy" style={{ position: 'relative', zIndex: 3, paddingBottom: 'clamp(40px, 6vw, 72px)' }}>
          <h1 className="animate-fade-up stagger-1 hero-title" style={{
            fontFamily: 'var(--font-dm-sans)',
            fontWeight: 700,
            lineHeight: 0.98,
            letterSpacing: '-0.035em',
            color: 'white',
            textShadow: '0 2px 6px rgba(0,0,0,0.6), 0 4px 24px rgba(0,0,0,0.55)',
            maxWidth: 1080,
          }}>
            {t('Discover')} <span className="flag-text">{t('The Bahamas')}</span><br />{t('beyond the resort.')}
          </h1>
          <p className="animate-fade-up stagger-2" style={{
            fontSize: 17,
            color: '#fff',
            fontFamily: 'var(--font-dm-sans)',
            fontWeight: 500,
            marginTop: 16,
            maxWidth: 480,
            lineHeight: 1.55,
            textShadow: '0 1px 4px rgba(0,0,0,0.6), 0 2px 16px rgba(0,0,0,0.5)',
          }}>
            {t('Private airport rides and tours in Nassau and Paradise Island, run with the people who know them best.')}
          </p>

          {/* The two doors, in selling order: transfers convert today, the
              experiences build the dream. 48px targets, AA on the scrim. */}
          <div className="animate-fade-up stagger-3" style={{ display: 'flex', gap: 12, marginTop: 24, flexWrap: 'wrap' }}>
            <Link
              href="/transfers"
              className="hero-cta-primary"
              style={{
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                minHeight: 50, padding: '0 26px', borderRadius: 9999,
                background: 'var(--gold)', color: 'var(--gold-ink)',
                fontFamily: 'var(--font-dm-sans)', fontSize: 15, fontWeight: 700,
                textDecoration: 'none', boxShadow: '0 4px 24px rgba(0,0,0,0.35)',
                transition: 'filter 0.15s ease, transform 0.15s ease',
              }}
            >
              {t('Book Your Airport Transfer')}
            </Link>
            <Link
              href="/explore"
              className="hero-cta-ghost"
              style={{
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                minHeight: 50, padding: '0 24px', borderRadius: 9999,
                // The outline button's glass further down (0.08): at 0.16 its words fell short over the film's brightest
                // water, 11 seconds in (Dec 21 2026).
                background: 'rgba(255,255,255,0.08)', color: '#fff',
                border: '1px solid rgba(255,255,255,0.5)',
                fontFamily: 'var(--font-dm-sans)', fontSize: 15, fontWeight: 600,
                textDecoration: 'none',
                transition: 'background 0.15s ease, border-color 0.15s ease',
              }}
            >
              {t('Explore Experiences')}
            </Link>
          </div>
          {/* Sentinel top improvement: price anchor + risk reversal at the
              exact moment of decision. Sits in the deepest scrim zone. */}
          <p className="animate-fade-up stagger-4" style={{
            fontFamily: 'var(--font-dm-sans)', fontSize: 14, fontWeight: 500,
            color: '#fff', marginTop: 16, textShadow: '0 1px 6px rgba(0,0,0,0.5)',
          }}>
            {`${t('Airport ride from {price}').replace('{price}', formatPrice(rideFrom))} · ${t('Flexible cancellation')}`}
          </p>
        </div>
      </section>

      {/* ═══ WATCH THE TOURS: the reels, one tap from the first screen ═══ */}
      <ReelStories lead={leadTours} />

      {/* ═══ CONCIERGE PROMISE ═══ */}
      {/* No .reveal here: this section starts at the fold on a phone, and a
          dark block fading in over the cream body read as a grey slab with
          a white seam under the hero. */}
      <section className="section-y" style={{ background: 'var(--bg-dark)' }}>
        <div className="container" style={{ maxWidth: 1100, margin: '0 auto' }}>
          {/* Headline */}
          <div data-reveal style={{ textAlign: 'center', marginBottom: 52 }}>
            <span style={{
              fontSize: 13, fontWeight: 600, fontFamily: 'var(--font-dm-sans)',
              textTransform: 'uppercase', letterSpacing: '0.14em',
              color: 'var(--gold-warm)', marginBottom: 16, display: 'block',
            }}>
              {t('The {brand} Experience').replace('{brand}', BRAND)}
            </span>
            <h2 style={{
              fontFamily: 'var(--font-dm-sans)', fontWeight: 800,
              fontSize: 'var(--fs-h2)',
              letterSpacing: '-0.025em', lineHeight: 1.1,
              marginBottom: 14, color: '#fff',
            }}>
              {t('Two ways to travel with {brand}.').replace('{brand}', BRAND)}
            </h2>
            <p className="concierge-body body-copy" style={{
              fontSize: 15, color: 'var(--text-on-dark-2)',
              fontFamily: 'var(--font-dm-sans)', lineHeight: 1.65,
              maxWidth: 520, margin: '0 auto',
            }}>
              {t('Book a private airport transfer on its own, or add tours with pickup at your hotel included. Take one, or both.')}
            </p>
          </div>

          {(() => {
            // Two INDEPENDENT products, not three sequential steps. A traveler
            // can book a transfer without ever touching a tour, and a tour
            // itinerary already carries its own hotel-to-tour transport, so
            // the airport transfer is never an implied add-on to it.
            const paths = [
              {
                kicker: 'Airport transfer',
                icon: <PlaneLanding size={18} color="var(--gold-warm)" />,
                title: 'Airport to your hotel, and back',
                body: 'Your driver is waiting at arrivals at Nassau airport and takes you straight to your hotel, your villa or the cruise port. Book the arrival on its own, or add the ride back for your flight home.',
                steps: [
                  'Give us your flight number and hotel',
                  'We track the flight and meet you at arrivals',
                  'One way, or round trip for the ride back',
                ],
                cta: { text: 'Book a transfer', href: '/transfers' },
                // The one gold action in the section, as in the hero: rides first, tours the light outline beside it.
                primary: true,
              },
              {
                kicker: 'Private tours',
                icon: <Route size={18} color="var(--gold-warm)" />,
                title: 'See the island with your own driver',
                // What every tour does: the ride to the dolphins starts at a hotel or villa, never the ship, and its driver
                // takes you to the dolphins rather than around the island (lib/tour-facts hotelOnlyTours).
                body: 'Pick a tour and it is yours alone. Your driver picks you up at your hotel or villa in a private vehicle and brings you back.',
                steps: [
                  'Choose the tour you like',
                  'Tell us your hotel, villa or cruise ship',
                  'Your driver picks you up and brings you back',
                ],
                cta: { text: 'Explore Experiences', href: '/explore' },
              },
            ]
            const pathCard = (path: typeof paths[0], idx: number) => (
              <div key={path.title} data-reveal style={{
                padding: '34px 32px 30px',
                borderRadius: 'var(--r-xl)',
                background: 'linear-gradient(180deg, rgba(255,255,255,0.05) 0%, rgba(255,255,255,0.02) 100%)',
                border: '1px solid rgba(255,255,255,0.08)',
                boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.06)',
                textAlign: 'left',
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                flex: '0 0 min(86vw, 340px)',
                scrollSnapAlign: 'start',
                ['--i' as string]: idx,
              } as React.CSSProperties}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 14 }}>
                  {path.icon}
                  <span style={{
                    fontSize: 13, fontWeight: 600, fontFamily: 'var(--font-dm-sans)',
                    letterSpacing: '0.16em', textTransform: 'uppercase',
                    color: 'var(--gold-warm)',
                  }}>
                    {t(path.kicker)}
                  </span>
                </div>
                <h3 style={{
                  fontFamily: 'var(--font-dm-sans)', fontWeight: 600, fontSize: 20,
                  marginBottom: 10, lineHeight: 1.22, letterSpacing: '-0.01em', color: '#fff',
                }}>
                  {t(path.title)}
                </h3>
                <p className="body-copy" style={{
                  fontSize: 14, color: 'rgba(255,255,255,0.72)',
                  fontFamily: 'var(--font-dm-sans)', lineHeight: 1.62,
                  marginBottom: 18,
                }}>
                  {t(path.body)}
                </p>
                <ul style={{
                  listStyle: 'none', padding: 0, margin: '0 0 22px',
                  display: 'flex', flexDirection: 'column', gap: 9,
                }}>
                  {path.steps.map((step, i) => (
                    // body-copy: 16px on phones and tablets like the paragraph above (14px measured on Dec 10 2026).
                    <li key={step} className="body-copy" style={{
                      display: 'flex', alignItems: 'flex-start', gap: 10,
                      fontSize: 14, color: 'rgba(255,255,255,0.82)',
                      fontFamily: 'var(--font-dm-sans)', lineHeight: 1.5,
                    }}>
                      <span aria-hidden style={{
                        flexShrink: 0, width: 20, height: 20, borderRadius: '50%',
                        border: '1px solid rgba(95, 211, 224, 0.45)',
                        color: 'var(--gold-warm)',
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        fontSize: 13, fontWeight: 600, marginTop: 1,
                      }}>
                        {i + 1}
                      </span>
                      <span><RouteText text={t(step)} /></span>
                    </li>
                  ))}
                </ul>
                <a
                  href={path.cta.href}
                  style={{
                    marginTop: 'auto', alignSelf: 'flex-start',
                    display: 'inline-flex', alignItems: 'center', gap: 7,
                    height: 44, padding: '0 20px', borderRadius: 9999,
                    /* Dark ink on the gold (10:1) for the one action the section leads with; the
                       other is the hero's light outline (white on the dark card, 13:1). */
                    background: path.primary ? 'var(--gold)' : 'rgba(255,255,255,0.08)',
                    color: path.primary ? 'var(--gold-ink)' : '#fff',
                    border: path.primary ? 'none' : '1px solid rgba(255,255,255,0.5)',
                    fontFamily: 'var(--font-dm-sans)', fontWeight: 600, fontSize: 14,
                    textDecoration: 'none',
                  }}
                >
                  {t(path.cta.text)}<Arrow className="ui-arrow--flush" />
                </a>
              </div>
            )
            return (
              <>
                {/* Desktop: two equal columns. No connecting rule here, it would
                    read as a sequence and these are alternatives. */}
                <div className="hide-mobile" style={{ marginBottom: 48 }}>
                  <div style={{
                    display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)',
                    gap: 20, maxWidth: 860, margin: '0 auto',
                  }}>
                    {paths.map((p, i) => pathCard(p, i))}
                  </div>
                </div>
                {/* Mobile: carousel with arrows */}
                <div className="hide-desktop" style={{ marginBottom: 0 }}>
                  <StepCarousel steps={paths} renderCard={pathCard} />
                </div>
              </>
            )
          })()}

          {/* Bottom trust line (desktop only) */}
          <div className="hide-mobile" style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 24, flexWrap: 'wrap',
          }}>
            {[
              { icon: <Users size={14} color="var(--gold-warm)" />, text: 'Licensed local drivers' },
              { icon: <MapPin size={14} color="var(--gold-warm)" />, text: 'Hotel pickup on every tour' },
              { icon: <ShieldCheck size={14} color="var(--gold-warm)" />, text: 'Flexible cancellation' },
            ].map((fact) => (
              <span key={fact.text} style={{
                display: 'inline-flex', alignItems: 'center', gap: 7,
                fontSize: 13, fontFamily: 'var(--font-dm-sans)', color: 'rgba(255,255,255,0.7)', fontWeight: 500,
              }}>
                {fact.icon} {t(fact.text)}
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* ═══ DESTINATIONS: Nassau and the places our tours go ═══ */}
      <DestinationRail places={places} />

      {/* ═══ A Taste of Nassau: restaurants we recommend, never booked (lib/restaurants), on the dark ground between
          Popular destinations and Private tours (owner, Dec 21 2026: "place A Taste of Nassau before experiences on
          the home page and switch the background images"), so light and dark still take turns down the page ═══ */}
      <TasteOfNassau />

      {/* ═══ OUR TOURS: on the light ground since A Taste of Nassau took the dark one above it (Dec 21 2026). Deep aqua
          for the label and the link, never gold on white; the cards keep their own dark plates. ═══ */}
      <section className="section-y reveal">
        <div className="container">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
            <Compass size={16} color="var(--accent)" aria-hidden="true" />
            <span style={{
              fontFamily: 'var(--font-dm-sans)', fontWeight: 600,
              fontSize: 13, textTransform: 'uppercase', letterSpacing: '0.08em',
              color: 'var(--accent)',
            }}>
              {t('Private tours')}
            </span>
          </div>
          <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px 24px', marginBottom: 32 }}>
            <h2 style={{
              fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
              fontSize: 'var(--fs-h2)', color: 'var(--text-primary)',
              lineHeight: 1.15, letterSpacing: '-0.02em',
            }}>
              {t('See Nassau with your own driver.')}
              <br />
              <span style={{ color: 'var(--text-secondary)' }}>{t('One price for your whole group.')}</span>
            </h2>
            <Link href="/explore" style={{
              display: 'inline-flex', alignItems: 'center', minHeight: 44,
              fontFamily: 'var(--font-dm-sans)', fontSize: 15, fontWeight: 600, color: 'var(--accent)',
            }}>
              {t('See all experiences')}<Arrow />
            </Link>
          </div>

          {/* The lead tour large, the others beside it: two stacked in one column while there are three tours, a
              two-by-two with five (globals.css .grid-trending). Desktop only: a phone gets the rail below. */}
          <div className="grid-trending hide-mobile" data-count={leadTours.length}>
            {/* The lead tour, large */}
            {leadTours[0] && (
              <a href={`/experience/${slugify(leadTours[0].title)}`} className="photo-card" style={{
                // Four tours stand two by two, the lead one the same 16:10 as the others (globals.css .grid-trending):
                // spanning two rows it left the fourth slot empty.
                ...(leadTours.length === 4
                  ? { width: '100%', minWidth: 0, minHeight: 196, aspectRatio: '16 / 10' }
                  : { gridRow: 'span 2', aspectRatio: 'auto', minHeight: 420 }),
                display: 'flex', alignItems: 'flex-end', padding: 24,
              }}>
                <InView><Image src={leadTours[0].image} alt={leadTours[0].title} fill sizes="(max-width:768px) 100vw, 40vw" style={{ objectFit: 'cover', objectPosition: leadTours[0].imagePosition }} /></InView>
                {/* The words sit on their own dark plate (.photo-text), which holds AA over any photo. */}
                <div className="photo-text photo-text--24" style={{ flex: 1, minWidth: 0 }}>
                  <span style={{
                    display: 'inline-flex', alignItems: 'center', gap: 4,
                    padding: '4px 10px', borderRadius: 9999,
                    // Dark, not frosted (Dec 10 2026): a white 0.12 frost on the plate measured 4.67:1 over a photo
                    // painted white; 0.32 black with a hairline keeps 10:1.
                    background: 'rgba(0,0,0,0.32)', border: '1px solid rgba(255,255,255,0.28)', backdropFilter: 'blur(8px)',
                    fontSize: 13, fontWeight: 600, color: 'white',
                    fontFamily: 'var(--font-dm-sans)', marginBottom: 10,
                  }}>
                    <Star size={12} /> {t('Featured')}
                  </span>
                  <h3 style={{
                    fontFamily: 'var(--font-dm-sans)', fontWeight: 700, fontSize: 22,
                    color: 'white', lineHeight: 1.2, marginBottom: 6,
                  }}>
                    {t(leadTours[0].title)}
                  </h3>
                  <p className="body-copy" style={{
                    fontSize: 14, color: 'var(--text-on-photo-2)', fontFamily: 'var(--font-dm-sans)',
                    lineHeight: 1.45, marginBottom: 10, maxWidth: 360,
                  }}>
                    {t(leadTours[0].description)}
                  </p>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span style={{ fontFamily: 'var(--font-dm-sans)', fontWeight: 700, fontSize: 18, color: 'white' }}>
                      {formatPrice(shownPrice(leadTours[0], stayZone).amount)}
                    </span>
                    <span style={{ fontSize: 13, color: 'var(--text-on-photo-2)', fontFamily: 'var(--font-dm-sans)' }}>
                      {`${unit(priceUnitLabel(leadTours[0].pricing))} · ${t(leadTours[0].duration)}`}
                    </span>
                    <span className="photo-badge">
                      {leadTours[0].reviews > 0 ? <><Star size={12} fill="currentColor" strokeWidth={0} /> {leadTours[0].rating}</> : t('New')}
                    </span>
                  </div>
                </div>
              </a>
            )}

            {/* The others. 16:10 at most (owner: "There should be no cut off faces"): a card's shape grows with its width,
                so a wide screen never shows a photo as a thin band, and every lead tour's crop point keeps its subject
                whole across that range (lib/partner-media.json). */}
            {leadTours.slice(1).map((exp) => (
              <a key={exp.id} href={`/experience/${slugify(exp.title)}`} className="photo-card" style={{
                display: 'flex', alignItems: 'flex-end', padding: 16,
                // The card's width is its column's (a grid item with an aspect ratio no longer stretches, and took
                // 314px from the 196px minimum, spilling over its neighbours at 768px); its height is the wider of
                // the two.
                width: '100%', minWidth: 0, minHeight: 196, aspectRatio: '16 / 10',
              }}>
                <InView><Image src={exp.image} alt={exp.title} fill sizes="(max-width:768px) 100vw, 25vw" style={{ objectFit: 'cover', objectPosition: exp.imagePosition }} /></InView>
                <div className="photo-text" style={{ flex: 1, minWidth: 0 }}>
                  <h3 style={{
                    fontFamily: 'var(--font-dm-sans)', fontWeight: 600, fontSize: 14,
                    color: 'white', lineHeight: 1.25, marginBottom: 5,
                  }}>
                    {t(exp.title)}
                  </h3>
                  {/* Price and rating on one line, the unit and duration on
                      their own. Crammed into a single row, the small cards at
                      768-820px squeezed "up to 3 people · 1.5 hrs" into a
                      71px column that stacked three lines deep into the
                      title. A fixed second line reads the same at every
                      width. */}
                  <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', columnGap: 8, rowGap: 2 }}>
                    <span style={{ fontSize: 14, fontWeight: 700, color: 'white', fontFamily: 'var(--font-dm-sans)' }}>
                      {formatPrice(shownPrice(exp, stayZone).amount)}
                    </span>
                    <span className="photo-badge">
                      {exp.reviews > 0 ? <><Star size={10} fill="currentColor" strokeWidth={0} /> {exp.rating}</> : t('New')}
                    </span>
                    {/* The unit is not decoration: some tours in this section
                        are one price for the party and some are per person, so
                        a bare $459 could be read either way. */}
                    <span style={{ flexBasis: '100%', fontSize: 13, lineHeight: 1.35, color: 'var(--text-on-photo-2)', fontFamily: 'var(--font-dm-sans)' }}>
                      {`${unit(priceUnitLabel(exp.pricing))} · ${t(exp.duration)}`}
                    </span>
                  </div>
                </div>
              </a>
            ))}
          </div>
        </div>

        {/* Mobile: the same tours as a swipeable rail. Outside .container on
            purpose, so the rail can run to both screen edges while its own
            padding keeps the first card under the heading. */}
        <div className="hide-desktop">
          <TourRail items={leadTours} />
        </div>
      </section>

      {/* ═══ PACKAGES, ready-made days ═══ */}
      <PackagesSection />

      {/* ═══ Food stops, dark scrollable section (hidden while lib/eats is empty) ═══ */}
      <FoodSection />

      {/* ═══ ALL EXPERIENCES: the tours not already shown, if any ═══ */}
      <AllExperiencesSection />

      {/* ═══ THE MAPL Tours DIFFERENCE ═══ */}
      <section style={{ background: 'var(--bg-dark)', position: 'relative', overflow: 'hidden' }}>
        <div className="mapl-diff">
          {/* Left: Large image with gradient overlay */}
          <div className="mapl-diff-image">
<InView>            <Image
              src={CULTURE_IMAGE}
              alt={CULTURE_IMAGE_ALT}
              // The photo is wider than its box at every width from a tablet up, so it is drawn wider than the box: the
              // hint is the width drawn, not the box's, or a tablet gets a file a third of the size it shows. Measured
              // with a 3:2 photo, Dec 20 2026: 271vw at 768, 152 at 1024, 100 at 1366, 95 at 1440, 89 at 1536, 71 at 1680.
              fill sizes="(max-width: 767px) 125vw, (max-width: 1023px) 300vw, (max-width: 1439px) 155vw, (max-width: 1599px) 95vw, 75vw"
              style={{ objectFit: 'cover', objectPosition: CULTURE_IMAGE_POSITION }}
            /></InView>
            <div style={{
              position: 'absolute', inset: 0,
              background: 'linear-gradient(to right, transparent 0%, transparent 50%, var(--bg-dark) 100%)',
              pointerEvents: 'none',
            }} />
            <div style={{
              position: 'absolute', inset: 0,
              background: 'linear-gradient(0deg, var(--bg-dark) 0%, transparent 30%)',
              pointerEvents: 'none',
            }} />
          </div>

          {/* Right: Content */}
          <div className="mapl-diff-content" style={{ flex: 1, padding: '80px 64px 80px 32px' }}>
            <h2 style={{
              fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
              fontSize: 'var(--fs-h2)',
              color: 'white', lineHeight: 1.12, letterSpacing: '-0.02em',
              marginBottom: 4,
            }}>
              {t('The authenticity of local culture.')}
            </h2>
            <p style={{
              fontFamily: 'var(--font-dm-sans)', fontWeight: 700,
              fontSize: 'var(--fs-h2)',
              color: 'var(--text-on-dark-3)', lineHeight: 1.12, letterSpacing: '-0.02em',
              marginBottom: 48,
            }}>
              {t('Booked in minutes, run by a local partner.')}
            </p>

            <div className="grid-features">
              {[
                { icon: <Award size={18} />, title: 'Private airport rides', desc: 'Your party, your driver, your vehicle, from the airport to your door. Nobody else in the car, and no meeting point to find.' },
                { icon: <Users size={18} />, title: 'Licensed local drivers', desc: "Our partner is a Nassau taxi and tour company that knows every road on the island. Before an airport ride you get your driver's name, the vehicle and how to reach them." },
                { icon: <Headphones size={18} />, title: 'A person on email', desc: 'Write to us any time and a person replies within 24 hours. On the day of an airport ride, your driver is a message away.' },
                { icon: <ShieldCheck size={18} />, title: 'Flexible cancellation', desc: 'Change of plans? Cancel within 48 hours of booking for a refund, less a {charge} administration charge. No stress.' },
                { icon: <Star size={18} />, title: 'Fixed prices', desc: 'An airport ride has one fare for {guests} and a tour one price for your whole group. A bigger party adds a little for each guest, and nothing is added at checkout.' },
                { icon: <Heart size={18} />, title: 'Paid to the people who drive you', desc: 'Every trip you book is driven by people who live here, and they are paid for every one.' },
              ].map((item) => (
                <div key={item.title}>
                  <div style={{
                    width: 40, height: 40, borderRadius: 'var(--r-md)',
                    background: 'rgba(255,255,255,0.06)',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    marginBottom: 14, color: 'var(--text-on-dark-2)',
                  }}>
                    {item.icon}
                  </div>
                  <h3 className="body-copy" style={{
                    fontFamily: 'var(--font-dm-sans)', fontWeight: 600,
                    fontSize: 14, color: 'white', marginBottom: 6,
                  }}>
                    {t(item.title)}
                  </h3>
                  <p className="body-copy" style={{
                    fontSize: 14, color: 'var(--text-on-dark-2)',
                    fontFamily: 'var(--font-dm-sans)', lineHeight: 1.55,
                  }}>
                    {t(item.desc).replace('{charge}', ADMIN_CHARGE_PERCENT).replace('{guests}', t(INCLUDED_WORDS))}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ═══ FOOTER ═══ */}
      <Footer />
    </div>
  )
}
