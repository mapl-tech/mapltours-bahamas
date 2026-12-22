'use client'

import { useState, useMemo, useEffect, useRef, useId } from 'react'
import { Search } from 'lucide-react'
import Link from 'next/link'
import { singleExperiences, packageExperiences, getSlug, isZonePriced, priceUnitLabel } from '@/lib/experiences'
import Arrow from '@/components/ui/Arrow'
import { filterExperiences } from '@/lib/explore-search'
import { headerSearch } from '@/lib/header-search'
import { areaPath, inArea } from '@/lib/transfer-areas'
import { INCLUDED_WORDS, cheapestFare } from '@/lib/airport-transfers'
import { useI18n } from '@/lib/i18n'
import { useCartStore } from '@/lib/cart'
import { useStayZone } from '@/lib/use-stay-zone'
import { onlyZone, orderForArea, shownPrice, AREA_TOWN } from '@/lib/stay-area'
import { TOUR_ZONES, TOUR_ZONE_LABEL, isTourZone } from '@/lib/tour-zones'
import { trackTourArea } from '@/lib/analytics'
import { COUNTRY } from '@/lib/region'
import type { ExperienceCategory } from '@/lib/experiences'
import ExpCard from './ExpCard'
import MobileShort from './MobileShort'
import Footer from './Footer'

// Derived from the live catalog so a filter can never point at a category
// nothing is tagged with, and no tour can be stranded behind a missing chip.
const categories: ('All' | ExperienceCategory)[] = [
  'All',
  ...(Array.from(new Set(singleExperiences.map((e) => e.category))).sort() as ExperienceCategory[]),
]
/** Category filters earn their row once there are more tours than one screen shows at a glance. */
const FILTERS = singleExperiences.length > 6
// With more than one pickup area, the menu beside the search asks where the
// GUEST is staying (lib/stay-area), not where a tour is: every card then shows
// that area's own price, the nearest tours come first, and the answer is
// remembered.

export default function ExploreView({ initialQuery = '' }: { initialQuery?: string }) {
  // Handed down by the server route rather than read with useSearchParams,
  // which bailed this whole page out of prerendering. See app/explore/page.tsx.
  const [search, setSearch] = useState(initialQuery)
  const [activeCat, setActiveCat] = useState<string>('All')
  const zone = useStayZone()
  const setStayArea = useCartStore((s) => s.setStayArea)
  const [navHidden, setNavHidden] = useState(false)
  // TopNav's header is 56px at every width; measured once mounted.
  const [navHeight, setNavHeight] = useState(56)
  const [barHeight, setBarHeight] = useState(0)
  const [focusInBar, setFocusInBar] = useState(false)
  const bar = useRef<HTMLDivElement>(null)
  const results = useRef<HTMLDivElement>(null)
  // Whether the visitor's last move was a key (Tab or an arrow) rather than a
  // tap or a click: only then does focus inside pin the bar. A tapped chip
  // keeps focus in Chrome, and a tapped search box counts as :focus-visible
  // everywhere; either kept the bar over the results with the header gone.
  const lastInputKey = useRef(false)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Tab' || e.key.startsWith('Arrow')) lastInputKey.current = true }
    const onPointer = () => { lastInputKey.current = false }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPointer, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPointer, true)
    }
  }, [])
  const { t, formatPrice } = useI18n()
  const areaId = useId()
  // null until hydration = render both grids exactly like the server did.
  const [isMobileVp, setIsMobileVp] = useState<boolean | null>(null)

  useEffect(() => {
    const mql = window.matchMedia('(max-width: 767px)')
    const update = () => setIsMobileVp(mql.matches)
    update()
    mql.addEventListener('change', update)
    return () => mql.removeEventListener('change', update)
  }, [])

  // Follow the server's query when it changes, e.g. a nav search that pushes
  // /explore?q=flamingos while this component is already mounted.
  useEffect(() => {
    if (initialQuery) setSearch(initialQuery)
  }, [initialQuery])

  // The site header (TopNav) hides on scroll down and comes back on scroll up
  // or when focus enters it. The bar follows the header's real state rather
  // than keeping a scroll rule of its own: the two rules disagreed, and the
  // bar parked at --nav-h (72px on desktop) under a 56px header, so desktop
  // showed a strip of cards between them on the way up and a row of pills
  // left on screen on the way down, and on a phone the header covered the
  // search box (measured on production, Oct 4 2026). Read from the header's
  // own style so TopNav, which checkout shares, stays untouched.
  useEffect(() => {
    const nav = document.querySelector<HTMLElement>('.nav-header')
    if (!nav) return
    const read = () => {
      setNavHidden(nav.style.transform.includes('-100%'))
      setNavHeight(nav.offsetHeight || 56)
    }
    read()
    const observer = new MutationObserver(read)
    observer.observe(nav, { attributes: true, attributeFilter: ['style'] })
    return () => observer.disconnect()
  }, [])

  // The bar's own height (two rows on a phone, one taller on desktop), so it
  // can sit wholly above the screen edge while the header is away.
  useEffect(() => {
    const el = bar.current
    if (!el) return
    const measure = () => setBarHeight(el.offsetHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Under a visible header: right below it. While the header is away the bar
  // goes too, unless keyboard focus is inside, when it takes the top edge.
  // It moves by its sticky line, not a transform: a transform left its place
  // in the page empty, a blank band between the intro and the results on
  // every scroll down (199px on a phone). Moved this way it simply scrolls
  // off with the page.
  const barTop = !navHidden ? navHeight : focusInBar ? 0 : -barHeight

  // lib/explore-search: every word of the search, in any order, so a tour
  // typed in the guest's own words ("flamingos fish fry") is found.
  // Nearest first from where the guest is staying, once they have said; the
  // ones not booked online from there go last (lib/stay-area orderForArea).
  const filtered = useMemo(
    () => orderForArea(filterExperiences(singleExperiences, { search, cat: activeCat }), zone),
    [search, activeCat, zone],
  )

  // The ready-made days are sold from the home page and are not in this
  // list, so a guest who typed one's name here, or just "package",
  //  was told nothing matched, or shown a different tour.
  // A search now also names the packages it matches, as links to their pages.
  const packageHits = useMemo(() => {
    const q = search.trim()
    if (!q) return []
    if (/\b(packages?|combos?|ready[- ]?made)\b/i.test(q)) return packageExperiences
    return filterExperiences(packageExperiences, { search: q })
  }, [search])

  // The words name where the guest is staying, not a tour: an area or a hotel we pick up from (lib/header-search).
  const stay = useMemo(() => {
    const hits = headerSearch(search)
    if (hits.browsing || hits.tours.length) return null
    if (hits.area) return { where: inArea(hits.area), href: areaPath(hits.area) }
    const hotel = hits.hotels.find((d) => !d.id.endsWith('-other'))
    return hotel ? { where: `at ${hotel.name}`, href: `/transfers?to=${hotel.id}` } : null
  }, [search])

  // A filter changed deep in the list: the results start again just below
  // the header and the bar. Tapping "Culture" at the foot of the page left
  // the guest looking at the footer, its first result far above the screen.
  const filterChanges = useRef(0)
  useEffect(() => {
    if (filterChanges.current++ === 0) return
    const el = results.current
    if (!el) return
    const clear = navHeight + (bar.current?.offsetHeight ?? 0)
    const top = el.getBoundingClientRect().top
    if (top >= clear) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    window.scrollTo({ top: window.scrollY + top - clear, behavior: reduce ? 'auto' : 'smooth' })
    // Only the filters move it; the header's height is read as it is then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCat, search])

  // Where the guest is staying orders the list; it filters nothing out.
  const filtering = activeCat !== 'All' || search.trim() !== ''
  const clearAll = () => { setSearch(''); setActiveCat('All') }
  const chooseArea = (value: string) => {
    if (!isTourZone(value)) return
    trackTourArea('explore', value)
    setStayArea(value)
  }

  return (
    <div className="page-top-mobile" style={{ minHeight: '100vh', paddingTop: 'var(--nav-h)' }}>
      {/* Title sits ABOVE the sticky bar, not inside it. Previously the bar
          carried the h1 and two pill rows, so the thing pinned to the top of
          every scroll was ~180px tall and ate a third of the viewport on a
          phone. The bar now holds only controls. */}
      <div className="container explore-head">
        <p style={{
          fontFamily: 'var(--font-dm-sans)', fontSize: 12, fontWeight: 600,
          letterSpacing: '0.14em', textTransform: 'uppercase',
          color: 'var(--gold-text)', marginBottom: 8,
        }}>
          {t(`${COUNTRY}, beyond the resort`)}
        </p>
        <h1 style={{
          fontFamily: 'var(--font-dm-sans)', fontWeight: 500,
          fontSize: 'var(--fs-h1)', letterSpacing: '-0.025em', lineHeight: 1.04,
          textWrap: 'balance',
        }}>
          {t('Nassau tours and day trips')}
        </h1>
        {/* One line of indexable text saying what the catalogue IS. The page
            carried a single word, "Explore", as its only heading, which tells
            a reader arriving from a search nothing and tells a crawler less. */}
        <p style={{
          fontFamily: 'var(--font-dm-sans)', fontSize: 15, lineHeight: 1.6,
          color: 'var(--text-secondary)', marginTop: 10, maxWidth: '52ch',
        }}>
          {/* The filters are named only while the page has them: with a handful of tours there is nothing to filter. The
              pickup is what every tour has, a hotel or villa: the ride to the dolphins never starts at the cruise port
              (lib/tour-facts hotelOnlyTours), and each tour's own card and page say where it does. */}
          {t(FILTERS
            ? 'Every tour we sell, private for your group, with pickup at your hotel or villa included in the price. Filter by what you feel like doing.'
            : 'Every tour we sell, private for your group, with your own driver and pickup at your hotel or villa included in the price.')}
        </p>
      </div>

      {/* Sticky controls */}
      <div
        ref={bar}
        className="explore-sticky-bar"
        onFocus={() => setFocusInBar(lastInputKey.current)}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocusInBar(false)
        }}
        style={{
          position: 'sticky', top: barTop, zIndex: 20,
          // Opaque: the blur never rendered in Chrome (the page wrapper's
          // filled opacity animation defeats backdrop-filter), so the results
          // showed sharp through a 94% bar.
          background: 'var(--bg-warm)',
          borderBottom: '1px solid var(--border)',
          // The header's own curve and length, so the two move as one.
          transition: 'top 0.35s cubic-bezier(0.22,1,0.36,1)',
        }}
      >
        <div className="container" style={{ paddingTop: 14, paddingBottom: 14 }}>
          <div className="explore-controls" style={{ marginBottom: 12 }}>
            <div style={{
              flex: '1 1 320px', maxWidth: 460, position: 'relative',
              display: 'flex', alignItems: 'center',
            }}>
              <Search size={16} strokeWidth={2} style={{
                position: 'absolute', left: 16, pointerEvents: 'none',
                color: 'var(--text-tertiary)',
              }} />
              <input
                type="search"
                // The page draws its own Clear search button; this class hides
                // the browser's, which showed a second × beside it.
                className="explore-search-input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('Search experiences...')}
                aria-label="Search experiences"
                style={{
                  // A 3.49:1 edge: the field must read as a field (WCAG 1.4.11).
                  width: '100%', height: 44, borderRadius: 9999,
                  border: '1px solid #8A857C', background: 'var(--surface)',
                  padding: '0 44px 0 42px', fontSize: 16,
                  fontFamily: 'var(--font-dm-sans)', color: 'var(--text-primary)',
                  outline: 'none',
                }}
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear search"
                  style={{
                    position: 'absolute', right: 0, width: 44, height: 44,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    background: 'none', border: 'none', cursor: 'pointer',
                    color: 'var(--text-secondary)', fontSize: 16, borderRadius: 9999,
                  }}
                >
                  {'✕'}
                </button>
              )}
            </div>

            {/* Six areas is a menu, not a pill row: the native wheel picker
                on iOS and Android. The first line asks; once answered it
                is the guest's area, and the prices below are theirs. */}
            {/* One area sells every tour (lib/stay-area onlyZone): a menu of one is not a choice, and every price
                below is already that area's. */}
            {!onlyZone() && <>
            <label htmlFor={areaId} className="visually-hidden">Where are you staying?</label>
            <select
              id={areaId}
              className="explore-select"
              value={zone ?? ''}
              data-active={zone !== null}
              onChange={(e) => chooseArea(e.target.value)}
            >
              <option value="" disabled>{t('Where are you staying?')}</option>
              {TOUR_ZONES.map((z) => <option key={z} value={z}>{`${t('Staying in')} ${TOUR_ZONE_LABEL[z]}`}</option>)}
            </select>
            </>}
          </div>

          {FILTERS && <div className="explore-chips" role="group" aria-label="Filter by category">
            {categories.map((c) => (
              <button
                key={c}
                type="button"
                className="explore-chip"
                onClick={() => setActiveCat(c)}
                aria-pressed={activeCat === c}
              >
                {c}
              </button>
            ))}
          </div>}
        </div>
      </div>

      <h2 className="visually-hidden">All experiences</h2>

      <div ref={results} className="container" style={{ paddingTop: 20, paddingBottom: 80 }}>
        {/* Result count. Filters that change nothing visible feel broken, and
            a live region means the change is announced rather than only seen. */}
        <div style={{
          display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
          marginBottom: 16, minHeight: 32,
        }}>
          <p aria-live="polite" style={{
            fontFamily: 'var(--font-dm-sans)', fontSize: 13.5,
            color: 'var(--text-tertiary)', margin: 0,
          }}>
            {filtering
              ? `${filtered.length} of ${singleExperiences.length} experiences${packageHits.length ? `, and ${packageHits.length} ready-made day${packageHits.length === 1 ? '' : 's'}` : ''}`
              : `${singleExperiences.length} experiences`}
            {zone && !onlyZone() ? `, nearest to ${AREA_TOWN[zone]} first, priced from there` : ''}
          </p>
          {filtering && (
            <button
              type="button"
              onClick={clearAll}
              style={{
                minHeight: 44, padding: '0 16px', borderRadius: 9999,
                border: '1px solid var(--border)', background: 'transparent',
                cursor: 'pointer', fontFamily: 'var(--font-dm-sans)',
                fontSize: 13, fontWeight: 500, color: 'var(--text-secondary)',
              }}
            >
              {t('Clear filters')}
            </button>
          )}
        </div>

        {packageHits.length > 0 && (
          <section aria-label="Ready-made days that match your search" style={{ marginBottom: 24 }}>
            <h3 style={{ fontFamily: 'var(--font-dm-sans)', fontSize: 15, fontWeight: 700, color: 'var(--text-primary)', margin: '0 0 8px' }}>
              Ready-made days
            </h3>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
              {packageHits.map((p) => (
                <li key={p.id}>
                  <Link
                    href={`/experience/${getSlug(p)}`}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap',
                      minHeight: 48, padding: '10px 16px', borderRadius: 'var(--r-md)',
                      border: '1px solid var(--border-strong)', background: 'var(--card-bg)',
                      fontFamily: 'var(--font-dm-sans)', textDecoration: 'none', color: 'var(--text-primary)',
                    }}
                  >
                    <span style={{ fontSize: 15, fontWeight: 600 }}>{p.title}</span>
                    <span style={{ fontSize: 14, color: 'var(--text-secondary)', whiteSpace: 'nowrap' }}>
                      {(() => {
                        const shown = shownPrice(p, zone)
                        if (shown.notSold && zone) return `${t('Not booked online from')} ${AREA_TOWN[zone]}`
                        return `${isZonePriced(p.pricing) && !shown.exact ? `${t('From')} ` : ''}${formatPrice(shown.amount)} ${priceUnitLabel(p.pricing)}`
                      })()}<Arrow />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {filtered.length === 0 && packageHits.length > 0 ? null : filtered.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '72px 0' }}>
            {/* The name of where a guest is staying ("cable beach", "the cove") finds no tour, yet every tour picks up
                there: "Nothing matches" would read as a place we do not serve. */}
            <p style={{ fontSize: 22, fontFamily: 'var(--font-dm-sans)', fontWeight: 500, letterSpacing: '-0.02em', marginBottom: 8, textWrap: 'balance' }}>
              {stay ? `Every tour picks you up ${stay.where}` : 'Nothing matches that yet'}
            </p>
            <p style={{ fontSize: 15, color: 'var(--text-secondary)', fontFamily: 'var(--font-dm-sans)', marginBottom: 20, textWrap: 'balance' }}>
              {stay
                ? 'No tour goes by that name. Pick what you feel like doing: the ride there and back is in the price.'
                : 'Try another kind of tour, or clear the filters to see them all.'}
            </p>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={clearAll}
                className="btn-primary"
                style={{ height: 46, padding: '0 24px', fontSize: 15, fontWeight: 600 }}
              >
                {stay ? 'See every tour' : t('Clear filters')}
              </button>
              {stay && (
                <Link href={stay.href} className="btn-outline" style={{ height: 46, padding: '0 24px', fontSize: 15 }}>
                  Airport transfer there
                </Link>
              )}
            </div>
          </div>
        ) : (
          <>
            {isMobileVp !== true && (
              <div className="hide-mobile explore-grid" data-few={singleExperiences.length <= 3 ? '' : undefined}>
                {filtered.map((exp) => <ExpCard key={exp.id} exp={exp} />)}
              </div>
            )}
            {isMobileVp !== false && (
              // One full-width reel per row: the 9:16 cards read like a feed
              // and the video actually carries at this size.
              <div className="hide-desktop mobile-shorts-grid" style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 10 }}>
                {filtered.map((exp, i) => <MobileShort key={exp.id} exp={exp} priority={i === 0} />)}
              </div>
            )}
          </>
        )}

        {/* The other thing a guest choosing a tour needs: the ride in from the airport, with its price. */}
        <aside className="explore-ride" aria-labelledby="explore-ride-title">
          <div>
            <h2 id="explore-ride-title" className="explore-ride__title">{t('Landing in Nassau? Book the ride too.')}</h2>
            <p className="explore-ride__text">
              {t('Private airport transfers at a fixed fare, from {price} for {guests}.').replace('{price}', formatPrice(cheapestFare('one_way'))).replace('{guests}', t(INCLUDED_WORDS))}
            </p>
          </div>
          <Link href="/transfers" className="explore-ride__cta">{t('Book Your Airport Transfer')}<Arrow /></Link>
        </aside>
      </div>
      <Footer />
    </div>
  )
}
