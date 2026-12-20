'use client'

import Link from 'next/link'
import Image from 'next/image'
import { usePathname, useRouter } from 'next/navigation'
import { useCartStore } from '@/lib/cart'
import { useState, useEffect, useId, useRef, useMemo } from 'react'
import { Search, Lock, ShoppingBag, Menu, X, Heart } from 'lucide-react'
import { headerSearch, headerSearchHref } from '@/lib/header-search'
import { PARTY_MAX, usePartyStore } from '@/lib/party'
import HeaderSearchResults from './HeaderSearchResults'
import LanguageSwitcher from './LanguageSwitcher'
import { useI18n } from '@/lib/i18n'
import { useSaved } from '@/lib/supabase/saved'
import { useAuth } from '@/lib/supabase/auth-context'
import { useUnreadMentionCount } from '@/lib/supabase/mentions'
import { createClient } from '@/lib/supabase/client'
import { lockScroll } from '@/lib/scroll-lock'
import { BRAND } from '@/lib/region'

// One module-level client, don't recreate on every render.
const supabase = createClient()

export default function TopNav({ onCartClick }: { onCartClick?: () => void }) {
  const pathname = usePathname()
  const router = useRouter()
  const items = useCartStore((s) => s.items)
  const stops = useCartStore((s) => s.stops)
  const [scrolled, setScrolled] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [where, setWhere] = useState('')
  // What the typed words find, for the desktop list and the phone's sheet alike (lib/header-search): before anything is
  // typed, the cities most popular first, as on the home page (owner, Dec 6 2026).
  const hits = useMemo(() => headerSearch(where), [where])
  const [showWhere, setShowWhere] = useState(false)
  // "Who" (lib/party): the trip's own party once it has tours, which changes with it here as at checkout; before that,
  // the number the first tour and the rides page start from.
  const party = usePartyStore((s) => s.size)
  const setParty = usePartyStore((s) => s.setSize)
  const updateTravelers = useCartStore((s) => s.updateTravelers)
  const guests = items[0]?.travelers ?? party ?? 0
  const minGuests = items.length > 0 ? 1 : 0
  const setGuests = (n: number) => {
    const next = Math.max(minGuests, Math.min(PARTY_MAX, n))
    setParty(next)
    for (const i of items) updateTravelers(i.id, next)
  }
  const [showGuests, setShowGuests] = useState(false)
  const guestsId = useId()
  const guestsBtnRef = useRef<HTMLButtonElement>(null)
  const [showSearch, setShowSearch] = useState(false)
  // The phone search sheet covers the whole page: Tab stays inside it, and
  // closing it (Escape or Close) puts focus back on the pill that opened it.
  const searchSheetRef = useRef<HTMLDivElement>(null)
  const searchPillRef = useRef<HTMLButtonElement>(null)
  // Escape from inside the menu sheet unmounts the focused item; focus goes back
  // to the Menu button instead of falling to the page (WCAG 2.4.3).
  const menuBtnRef = useRef<HTMLButtonElement>(null)
  const menuSheetRef = useRef<HTMLElement>(null)
  const lastScrollY = useRef(0)
  const { t } = useI18n()
  const { user } = useAuth()
  const { savedIds } = useSaved()
  // Comments where someone @tagged this guest and they have not looked yet.
  const unreadMentions = useUnreadMentionCount()
  const mentionsWord = `${unreadMentions} new mention${unreadMentions === 1 ? '' : 's'}`
  const badgeText = unreadMentions > 9 ? '9+' : String(unreadMentions)
  const profileHref = unreadMentions > 0 ? '/profile#mentions' : '/profile'
  const [showProfileMenu, setShowProfileMenu] = useState(false)
  const [showMenu, setShowMenu] = useState(false)
  const isHome = pathname === '/'
  const isExperience = pathname.startsWith('/experience')
  const isCheckout = pathname.startsWith('/checkout') || pathname.startsWith('/transfers/checkout')
  const isExplore = pathname.startsWith('/explore')
  const isProfile = pathname.startsWith('/profile')
  const isTransfers = pathname.startsWith('/transfers')
  const isSaved = pathname.startsWith('/saved')

  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY
      setScrolled(y > 10)
      // Hide when scrolling down (content immersion), show when scrolling
      // up (the universal reach-the-chrome gesture).
      if (y < 10) {
        setHidden(false) // Always show at very top
      } else if (y > lastScrollY.current + 5) {
        setHidden(true) // Scrolling down - hide
      } else if (y < lastScrollY.current - 5) {
        setHidden(false) // Scrolling up - show
      }
      lastScrollY.current = y
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  // Close dropdowns on an outside click, and when keyboard focus moves
  // outside them: tabbing on past "Where" left its list open over the page,
  // covering the cards being focused (WCAG 2.4.11). "Outside" is outside that
  // dropdown, not outside every dropdown, so opening one puts the others away:
  // typing in Where and then opening Who left the results under the guests panel.
  useEffect(() => {
    if (!showGuests && !showWhere && !showProfileMenu) return
    const close = (e: Event) => {
      const own = (e.target as HTMLElement).closest?.('[data-dropdown]')?.getAttribute('data-dropdown')
      if (own !== 'who') setShowGuests(false)
      if (own !== 'where') setShowWhere(false)
      if (own !== 'profile') setShowProfileMenu(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('focusin', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('focusin', close)
    }
  }, [showGuests, showWhere, showProfileMenu])

  // Mobile menu / search sheets: close on navigation and Escape, lock the
  // page scroll while either is open so the sheet never scrolls the content
  // behind it.
  useEffect(() => { setShowMenu(false); setShowSearch(false) }, [pathname])
  useEffect(() => {
    if (!showMenu && !showSearch) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showSearch) searchPillRef.current?.focus({ preventScroll: true })
        else if (showMenu) menuBtnRef.current?.focus({ preventScroll: true })
        setShowMenu(false); setShowSearch(false)
        return
      }
      // Focus that walked out of a full-screen sheet landed on page controls
      // hidden behind it (WCAG 2.4.11); cycle it inside instead. The menu's
      // cycle includes the Menu button above it, which closes the sheet.
      const sheet = showSearch ? searchSheetRef.current : showMenu ? menuSheetRef.current : null
      if (e.key !== 'Tab' || !sheet) return
      const inSheet = Array.from(sheet.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled])'))
      const f = showMenu && !showSearch && menuBtnRef.current ? [menuBtnRef.current, ...inSheet] : inSheet
      if (!f.length) return
      const first = f[0]
      const last = f[f.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKey)
    // A counted lock (lib/scroll-lock): safe whatever else holds the page still.
    const unlock = lockScroll()
    return () => {
      document.removeEventListener('keydown', onKey)
      unlock()
    }
  }, [showMenu, showSearch])

  // The sheet is a solid white surface, so the bar above it must not stay
  // transparent over the hero while it is open.
  const dark = isHome && !scrolled && !showMenu
  const linkColor = dark ? 'rgba(255,255,255,0.75)' : 'var(--text-secondary)'
  // One flag for every surface that swaps with the search bar: the desktop
  // Explore link leaves when the bar is on screen, and the mobile bar swaps
  // the Transfers pill for the search pill on the same routes.
  const searchVisible = !isExperience && !isCheckout && !isExplore && !isProfile

  if (isExperience) return null

  // ── Checkout: a deliberately minimal header ──
  // A guest entering card details is the most expensive visitor to lose, so
  // every navigation link is an exit ramp and search is a distraction. What
  // stays: the logo (never trap someone mid-checkout) and a secure-checkout
  // marker where the nav used to be. Fixed at the same 56px the checkout
  // pages already pad for, and it never hides on scroll.
  if (isCheckout) {
    return (
      <header
        style={{
          position: 'fixed', top: 0, left: 0, right: 0, zIndex: 100, height: 56,
          display: 'flex', alignItems: 'center',
          background: 'rgba(255,255,255,0.97)',
          backdropFilter: 'blur(24px) saturate(1.2)',
          WebkitBackdropFilter: 'blur(24px) saturate(1.2)',
          borderBottom: '1px solid var(--border)',
        }}
      >
        {/* .opc-shell is the single source of the checkout's width and
            gutters, shared with the page title bar and the body below, so the
            logo sits on exactly the same left edge as the first card and the
            secure marker on the same right edge as the summary. Using
            .container with its own responsive padding, or any hand-set pad,
            drifts from the body the moment either changes. */}
        <div className="opc-shell" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
          <Link href="/" style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0, minHeight: 44 }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/mapl-logo.svg" alt={BRAND} width={82} height={38} style={{ height: 38, width: 'auto', display: 'block' }} />
          </Link>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontFamily: 'var(--font-dm-sans)', fontSize: 13, fontWeight: 600, color: 'var(--text-secondary)' }}>
            <Lock size={13} strokeWidth={2.5} aria-hidden="true" />
            {t('Secure checkout')}
          </div>
        </div>
      </header>
    )
  }

  return (
    <>
    <header
      className={`nav-header${isCheckout ? ' nav-checkout' : ''}${dark ? ' nav-header--on-media' : ''}`}
      // Hidden on scroll down; a keyboard user tabbing into it must see where
      // focus went, so focus inside brings it back (WCAG 2.4.11).
      onFocus={() => setHidden(false)}
      style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        zIndex: 100,
        height: 56,
        display: 'flex',
        alignItems: 'center',
        transition: 'all 0.35s cubic-bezier(0.22,1,0.36,1)',
        transform: hidden ? 'translateY(-100%)' : 'translateY(0)',
        background: dark ? 'transparent' : 'rgba(255,255,255,0.97)',
        backdropFilter: dark ? 'none' : 'blur(24px) saturate(1.2)',
        WebkitBackdropFilter: dark ? 'none' : 'blur(24px) saturate(1.2)',
        borderBottom: dark ? 'none' : '1px solid var(--border)',
      }}
    >
      {/* Inner container, same max-width as body content. Relative so the
          centered search bar can absolutely position against it. */}
      <div
        className="container"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          width: '100%',
          gap: 16,
          position: 'relative',
        }}
      >
        {/* ── Logo ── */}
        <Link
          href="/"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexShrink: 0,
            minHeight: 44,
            transition: 'all 0.3s ease',
          }}
        >
          {/* Brand lockup, from the rebrand. Two files rather than one
              recoloured by CSS: the mark carries the Bahamian flag's aqua and gold
              and only the wordmark flips, so a filter would wreck the flag
              colours. `dark` is true over the hero video. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className={`nav-logo-img${dark ? ' logo-on-dark' : ''}`}
            src={dark ? '/mapl-logo-dark.svg' : '/mapl-logo.svg'}
            alt={BRAND}
            width={91}
            height={42}
            style={{
              // 42px: 91px wide, from a 978x453 frame. A phone gets 30
              // (globals.css .nav-logo-img) and the checkout 38.
              height: 42,
              width: 'auto',
              display: 'block',
              // Depth on dark ground comes from `.logo-on-dark` (globals.css),
              // a cast shadow rather than the white bloom that used to sit
              // here. Not baked into the SVG — the light header uses the same
              // element, where a shadow that heavy would look grubby.
              transition: 'opacity 0.3s ease, filter 0.3s ease',
            }}
          />
        </Link>

        {/* ── Search Bar (hidden on experience/checkout/explore/profile/mobile) ── */}
        {searchVisible && <div className="hide-mobile nav-search-wrap"
          style={{
            display: 'flex',
            alignItems: 'center',
            height: 48,
            borderRadius: 9999,
            background: '#FFFFFF',
            border: '1px solid rgba(0,0,0,0.08)',
            boxShadow: dark
              ? '0 2px 12px rgba(0,0,0,0.12)'
              : 'var(--shadow-sm)',
            transition: 'box-shadow 0.3s ease',
          }}
        >
          {/* Where. A tap anywhere on the field focuses the input, which on
              its own was a 24px-tall target under the label. */}
          <div
            data-dropdown="where"
            onClick={(e) => {
              if ((e.target as HTMLElement).closest('button, a, input')) return
              e.currentTarget.querySelector('input')?.focus()
            }}
            style={{
              flex: 1.4, padding: '0 18px', cursor: 'text',
              borderRight: '1px solid var(--border)',
              height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'center',
              position: 'relative',
            }}
          >
            <span style={{
              fontSize: 12, fontWeight: 600, textTransform: 'uppercase',
              letterSpacing: '0.08em', color: 'var(--text-tertiary)',
              fontFamily: 'var(--font-dm-sans)', lineHeight: 1, marginBottom: 1,
            }}>
              {t('Where')}
            </span>
            <input
              type="text"
              // nav-where-input: 16px on touch screens (globals.css), so a
              // tablet does not zoom the page when the field takes focus.
              className="nav-where-input"
              aria-label="Where to?"
              value={where}
              onChange={(e) => { setWhere(e.target.value); setShowWhere(true) }}
              onFocus={() => setShowWhere(true)}
              onKeyDown={(e) => {
                // The list opens on focus and covers the page, so Escape has to
                // put it away without moving focus (WCAG 1.4.13); typing opens it again.
                if (e.key === 'Escape') { setShowWhere(false); return }
                if (e.key === 'Enter') {
                  setShowWhere(false)
                  router.push(headerSearchHref(where))
                }
              }}
              placeholder={t('Search destinations')}
              style={{
                width: '100%', background: 'none', border: 'none',
                outline: 'none', padding: 0, fontSize: 13,
                fontFamily: 'var(--font-dm-sans)', fontWeight: 500,
                color: 'var(--text-primary)',
              }}
            />

            {/* What it finds (components/HeaderSearchResults) */}
            {showWhere && (
              <div style={{
                position: 'absolute', top: '100%', left: 0, marginTop: 8,
                background: '#fff', borderRadius: 'var(--r-lg)',
                border: '1px solid var(--border)',
                boxShadow: '0 12px 40px rgba(0,0,0,0.12)',
                padding: '8px 0', minWidth: 320, width: '100%',
                zIndex: 10, maxHeight: 'min(420px, calc(100dvh - 96px))', overflowY: 'auto',
              }}>
                <HeaderSearchResults
                  hits={hits}
                  onGo={(href, typed) => {
                    if (typed !== undefined) setWhere(typed)
                    setShowWhere(false)
                    router.push(href)
                  }}
                />
              </div>
            )}
          </div>

          {/* Who: a button like any other (it was a div only a mouse could open), and what it says now counts (lib/party). */}
          <div
            data-dropdown="who"
            onKeyDown={(e) => {
              if (e.key !== 'Escape' || !showGuests) return
              setShowGuests(false)
              guestsBtnRef.current?.focus()
            }}
            style={{ flex: 0.8, height: '100%', position: 'relative' }}
          >
            <button
              ref={guestsBtnRef}
              type="button"
              onClick={() => setShowGuests(!showGuests)}
              aria-expanded={showGuests}
              aria-controls={guestsId}
              style={{
                width: '100%', height: '100%', padding: '0 14px', cursor: 'pointer',
                display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'flex-start',
                background: 'none', border: 'none', borderRadius: 8, outlineOffset: -4, textAlign: 'left',
              }}
            >
              <span style={{
                fontSize: 12, fontWeight: 600, textTransform: 'uppercase',
                letterSpacing: '0.08em', color: 'var(--text-tertiary)',
                fontFamily: 'var(--font-dm-sans)', lineHeight: 1, marginBottom: 1,
              }}>
                {t('Who')}
              </span>
              <span style={{
                fontSize: 13, fontFamily: 'var(--font-dm-sans)', fontWeight: 500,
                color: guests > 0 ? 'var(--text-primary)' : 'var(--text-tertiary)',
              }}>
                {guests > 0 ? `${guests} ${t(guests === 1 ? 'guest' : 'guests')}` : t('Guests')}
              </span>
            </button>

            {/* Guest dropdown */}
            <div
              id={guestsId}
              role="group"
              aria-label={t('Guests')}
              hidden={!showGuests}
              style={{
                position: 'absolute', top: '100%', right: 0, marginTop: 8,
                background: '#fff', borderRadius: 'var(--r-lg)',
                border: '1px solid var(--border)',
                boxShadow: '0 8px 32px rgba(0,0,0,0.12)',
                padding: '16px 20px', width: 264,
                zIndex: 10,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 15, fontWeight: 600, fontFamily: 'var(--font-dm-sans)', color: 'var(--text-primary)' }}>
                  {t('Guests')}
                </span>
                <div style={{ display: 'flex', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="nav-step"
                    onClick={() => { if (guests > minGuests) setGuests(guests - 1) }}
                    aria-disabled={guests <= minGuests || undefined}
                    aria-label={t('Fewer guests')}
                  >−</button>
                  <span aria-live="polite" style={{
                    width: 36, textAlign: 'center',
                    fontSize: 15, fontWeight: 600, fontFamily: 'var(--font-dm-sans)',
                    fontVariantNumeric: 'tabular-nums',
                  }}>
                    {guests}
                  </span>
                  <button
                    type="button"
                    className="nav-step"
                    onClick={() => { if (guests < PARTY_MAX) setGuests(guests + 1) }}
                    aria-disabled={guests >= PARTY_MAX || undefined}
                    aria-label={t('More guests')}
                  >+</button>
                </div>
              </div>
              <p style={{ margin: '10px 0 0', fontSize: 13, lineHeight: 1.45, color: 'var(--text-tertiary)', fontFamily: 'var(--font-dm-sans)' }}>
                {t('We price your trip for this many.')}
              </p>
            </div>
          </div>

          {/* Search button */}
          <button
            onClick={() => { setShowWhere(false); router.push(headerSearchHref(where)) }}
            aria-label={t('Search')}
            className="nav-search-btn"
            style={{
              width: 44, height: 44, borderRadius: '50%',
              background: 'var(--accent)', color: '#fff',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              border: 'none', cursor: 'pointer', fontSize: 16,
              flexShrink: 0, marginRight: 5,
              transition: 'transform 0.15s ease',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.transform = 'scale(1.06)' }}
            onMouseLeave={(e) => { e.currentTarget.style.transform = '' }}
          >
            <Search size={16} strokeWidth={2.5} />
          </button>
        </div>}

        {/* ── Mobile search pill (Airbnb pattern): opens the full-screen
            search sheet. Shown on the same routes as the desktop bar. ── */}
        {searchVisible && (
          <button
            ref={searchPillRef}
            className="hide-desktop"
            onClick={() => setShowSearch(true)}
            style={{
              flex: 1, minWidth: 0, height: 44, borderRadius: 9999,
              display: 'flex', alignItems: 'center', gap: 8,
              padding: '0 16px', border: '1px solid rgba(0,0,0,0.08)',
              background: '#fff', cursor: 'pointer',
              boxShadow: dark ? '0 2px 12px rgba(0,0,0,0.18)' : 'var(--shadow-sm)',
              fontFamily: 'var(--font-dm-sans)', fontSize: 14, fontWeight: 500,
              color: 'var(--text-secondary)', whiteSpace: 'nowrap', overflow: 'hidden',
            }}
          >
            <Search size={15} strokeWidth={2.5} color="var(--text-primary)" aria-hidden style={{ flexShrink: 0 }} />
            {t('Start your search')}
          </button>
        )}

        {/* ── Right ── */}
        <div className="nav-right" style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {/* Explore steps aside while the search bar is on screen: the bar
              already routes to /explore, so the link would be a duplicate. */}
          {!searchVisible && (
            <Link
              href="/explore"
              className="tap-target hide-mobile"
              aria-current={isExplore ? 'page' : undefined}
              style={{
                padding: '6px 12px', fontSize: 13, fontWeight: isExplore ? 700 : 500,
                fontFamily: 'var(--font-dm-sans)', color: isExplore ? (dark ? '#fff' : 'var(--accent)') : linkColor,
                borderRadius: 9999, transition: 'color 0.15s ease',
              }}
            >
              {t('Explore')}
            </Link>
          )}

          {/* Saved sits with Explore because both are ways back into the
              catalog. A heart rather than the word: it is the same mark as
              the one tapped on every card, so the header says where those
              taps went without spending a word on it. Shown signed out too —
              /saved explains saving and offers a sign-in, which is the whole
              funnel into an account. */}
          <Link
            href="/saved"
            className="tap-target hide-mobile"
            aria-current={isSaved ? 'page' : undefined}
            aria-label={
              savedIds.length > 0
                ? `${t('Saved')}, ${savedIds.length} ${savedIds.length === 1 ? 'tour' : 'tours'}`
                : t('Saved')
            }
            title={t('Saved')}
            style={{
              position: 'relative',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              width: 38, height: 38, borderRadius: 9999,
              background: dark ? 'rgba(0,0,0,0.38)' : 'transparent',
              color: isSaved ? (dark ? '#fff' : 'var(--accent)') : linkColor,
              transition: 'color 0.15s ease',
            }}
          >
            <Heart
              size={19}
              strokeWidth={2}
              // Filled only on the page itself. A permanently filled heart
              // would read as "you have saves" on an empty account.
              fill={isSaved ? 'currentColor' : 'none'}
            />
            {savedIds.length > 0 && (
              <span
                aria-hidden
                style={{
                  position: 'absolute', top: 1, right: 0,
                  minWidth: 16, height: 16, padding: '0 4px',
                  borderRadius: 9999,
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 10, fontWeight: 700, lineHeight: 1,
                  fontFamily: 'var(--font-dm-sans)',
                  background: dark ? '#fff' : 'var(--accent)',
                  color: dark ? 'var(--accent)' : '#fff',
                }}
              >
                {savedIds.length}
              </span>
            )}
          </Link>

          {/* The gold Transfers CTA disappears on the transfers page itself:
              a primary CTA pointing at the page you are on is dead weight. */}
          {!isTransfers && (
            <Link
              href="/transfers"
              className={searchVisible ? 'nav-transfers hide-mobile' : 'nav-transfers'}
              style={{
                display: 'inline-flex', alignItems: 'center',
                minHeight: 38, padding: '0 16px', fontSize: 13, fontWeight: 700,
                // White on the gold is 1.6:1, far under the 4.5:1 floor for
                // 13px text, so the pill takes the deep aqua (white on it is
                // 8.4:1) and keeps the same shape, weight and size.
                fontFamily: 'var(--font-dm-sans)', color: '#fff',
                background: 'var(--gold-text)', borderRadius: 9999,
                transition: 'filter 0.15s ease', whiteSpace: 'nowrap',
                textDecoration: 'none',
              }}
            >
              {t('Transfers')}
            </Link>
          )}

          <div className="hide-mobile"><LanguageSwitcher dark={dark} /></div>

          {(items.length > 0 || stops.length > 0) && (
            <button
              onClick={onCartClick}
              aria-label={`${t('Itinerary')}, ${items.length + stops.length} ${items.length + stops.length === 1 ? 'item' : 'items'}`}
              style={{
                display: 'flex', alignItems: 'center', gap: 5,
                minHeight: 44, padding: '0 14px',
                borderRadius: 9999, fontSize: 12, fontWeight: 600,
                fontFamily: 'var(--font-dm-sans)', cursor: 'pointer',
                background: dark ? 'rgba(0,0,0,0.38)' : 'var(--accent)',
                color: '#fff',
                border: dark ? '1px solid rgba(255,255,255,0.16)' : 'none',
                backdropFilter: dark ? 'blur(16px)' : 'none',
                WebkitBackdropFilter: dark ? 'blur(16px)' : 'none',
                transition: 'all 0.15s ease',
              }}
            >
              <ShoppingBag size={14} />
              <span className="hide-mobile">{t('Itinerary')}</span>
              <span className="hide-desktop">{t('Trip')}</span>
              <span style={{
                minWidth: 17, height: 17, padding: '0 5px',
                borderRadius: 9999, background: 'rgba(255,255,255,0.18)',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 12, fontWeight: 700,
              }}>
                {items.length + stops.length}
              </span>
            </button>
          )}

          {/* Profile icon, always visible on desktop */}
          <div data-dropdown="profile" className="hide-mobile" style={{ position: 'relative' }}>
            {user ? (
              <button
                onClick={() => setShowProfileMenu(!showProfileMenu)}
                aria-label={unreadMentions > 0 ? `Account menu, ${mentionsWord}` : 'Account menu'}
                aria-haspopup="menu"
                aria-expanded={showProfileMenu}
                className="nav-avatar"
                style={{
                  width: 32, height: 32, borderRadius: '50%',
                  overflow: 'hidden', flexShrink: 0,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: user.user_metadata?.avatar_url
                    ? 'transparent'
                    : dark ? 'rgba(0,0,0,0.38)' : 'var(--surface)',
                  border: dark ? '1.5px solid rgba(255,255,255,0.2)' : '1.5px solid var(--border-strong)',
                  cursor: 'pointer', padding: 0,
                  transition: 'all 0.15s ease',
                }}
              >
                {user.user_metadata?.avatar_url ? (
                  <Image src={user.user_metadata.avatar_url} alt="" width={32} height={32} style={{ objectFit: 'cover' }} />
                ) : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={dark ? '#fff' : 'var(--text-secondary)'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                    <circle cx="12" cy="7" r="4" />
                  </svg>
                )}
              </button>
            ) : (
              <Link
                href="/login"
                aria-label="Sign in"
                className="nav-avatar"
                style={{
                  width: 32, height: 32, borderRadius: '50%',
                  overflow: 'hidden', flexShrink: 0,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: dark ? 'rgba(0,0,0,0.38)' : 'var(--surface)',
                  border: dark ? '1.5px solid rgba(255,255,255,0.2)' : '1.5px solid var(--border-strong)',
                  transition: 'all 0.15s ease',
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={dark ? '#fff' : 'var(--text-secondary)'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                  <circle cx="12" cy="7" r="4" />
                </svg>
              </Link>
            )}

            {user && unreadMentions > 0 && (
              <span className={`nav-badge${dark ? ' on-dark' : ''}`} aria-hidden="true">{badgeText}</span>
            )}

            {/* Profile dropdown menu */}
            {showProfileMenu && user && (
              <div style={{
                position: 'absolute', top: '100%', right: 0, marginTop: 8,
                background: '#fff', borderRadius: 'var(--r-lg)',
                border: '1px solid var(--border)',
                boxShadow: '0 8px 32px rgba(0,0,0,0.12)',
                padding: '8px 0', minWidth: 200,
                zIndex: 10,
              }}>
                {/* User info */}
                <div style={{
                  padding: '12px 16px 10px', borderBottom: '1px solid var(--border)',
                }}>
                  <p style={{
                    fontSize: 14, fontWeight: 600, color: 'var(--text-primary)',
                    fontFamily: 'var(--font-dm-sans)',
                  }}>
                    {user.user_metadata?.full_name || user.user_metadata?.name || 'Traveler'}
                  </p>
                  <p style={{
                    fontSize: 12, color: 'var(--text-tertiary)',
                    fontFamily: 'var(--font-dm-sans)', marginTop: 2,
                  }}>
                    {user.email}
                  </p>
                </div>

                {/* Menu items */}
                {[
                  { label: 'Profile', href: profileHref, count: unreadMentions },
                  { label: 'Saved tours', href: '/saved', count: 0 },
                  { label: 'Help Center', href: '/help', count: 0 },
                ].map((item) => (
                  <Link
                    key={item.label}
                    href={item.href}
                    onClick={() => setShowProfileMenu(false)}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
                      padding: '10px 16px',
                      fontSize: 14, color: 'var(--text-primary)',
                      fontFamily: 'var(--font-dm-sans)',
                      transition: 'background 0.1s ease',
                    }}
                    onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--surface)' }}
                    onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent' }}
                  >
                    {t(item.label)}
                    {item.count > 0 && (
                      <>
                        <span className="nav-count" aria-hidden="true">{badgeText}</span>
                        <span className="visually-hidden">, {mentionsWord}</span>
                      </>
                    )}
                  </Link>
                ))}

                <div style={{ height: 1, background: 'var(--border)', margin: '4px 0' }} />

                {/* Sign out */}
                <button
                  onClick={async () => {
                    await supabase.auth.signOut()
                    setShowProfileMenu(false)
                    // Auth context handles state update via onAuthStateChange
                    router.push('/')
                    router.refresh()
                  }}
                  style={{
                    display: 'block', width: '100%', textAlign: 'left',
                    padding: '10px 16px',
                    fontSize: 14, color: 'var(--text-primary)',
                    fontFamily: 'var(--font-dm-sans)',
                    background: 'none', border: 'none', cursor: 'pointer',
                    transition: 'background 0.1s ease',
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--surface)' }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent' }}
                >
                  {t('Sign out')}
                </button>
              </div>
            )}
          </div>

          {/* Menu button, mobile only: opens the sheet holding everything
              that does not fit the 56px bar (Explore, currency, account). */}
          <button
            ref={menuBtnRef}
            className="hide-desktop"
            onClick={() => setShowMenu(!showMenu)}
            aria-label={showMenu ? 'Close menu' : unreadMentions > 0 ? `Menu, ${mentionsWord}` : 'Menu'}
            aria-expanded={showMenu}
            style={{
              width: 44, height: 44, margin: '0 -8px 0 -4px', flexShrink: 0,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'none', border: 'none', cursor: 'pointer', padding: 0,
              color: dark ? '#fff' : 'var(--text-primary)', position: 'relative',
            }}
          >
            {showMenu ? <X size={22} strokeWidth={2} /> : <Menu size={22} strokeWidth={2} />}
            {!showMenu && user && unreadMentions > 0 && (
              <span className={`nav-badge nav-badge-menu${dark ? ' on-dark' : ''}`} aria-hidden="true">{badgeText}</span>
            )}
          </button>
        </div>
      </div>
    </header>

    {/* ── Mobile search sheet ──
        Full-screen so the keyboard and the suggestion list get the whole
        viewport. Same containing-block rule as the menu sheet below. */}
    {showSearch && (
      <div
        ref={searchSheetRef}
        className="hide-desktop nav-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        style={{
          position: 'fixed', inset: 0, zIndex: 120,
          background: '#fff', display: 'flex', flexDirection: 'column',
        }}
      >
        <div style={{
          display: 'flex', alignItems: 'center', gap: 8,
          padding: '10px 12px 10px 16px', borderBottom: '1px solid var(--border)',
        }}>
          {/* A label, so a tap anywhere on the 44px pill focuses the 24px
              input inside it. */}
          <label className="nav-sheet-pill" style={{
            flex: 1, display: 'flex', alignItems: 'center', gap: 10,
            height: 44, borderRadius: 9999, padding: '0 16px', cursor: 'text',
            border: '1px solid var(--border-strong)', background: 'var(--surface)',
          }}>
            <Search size={16} strokeWidth={2.5} color="var(--text-primary)" aria-hidden />
            <input
              type="text"
              autoFocus
              className="nav-sheet-input"
              aria-label="Where to?"
              value={where}
              onChange={(e) => setWhere(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  setShowSearch(false)
                  router.push(headerSearchHref(where))
                }
              }}
              placeholder={t('Where to?')}
              style={{
                flex: 1, minWidth: 0, background: 'none', border: 'none',
                outline: 'none', padding: 0, fontSize: 16,
                fontFamily: 'var(--font-dm-sans)', fontWeight: 500,
                color: 'var(--text-primary)',
              }}
            />
          </label>
          <button
            type="button"
            onClick={() => { searchPillRef.current?.focus({ preventScroll: true }); setShowSearch(false) }}
            aria-label="Close search"
            style={{
              width: 44, height: 44, flexShrink: 0,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'none', border: 'none', cursor: 'pointer', padding: 0,
              color: 'var(--text-primary)',
            }}
          >
            <X size={22} strokeWidth={2} />
          </button>
        </div>

        <div style={{ flex: 1, overflowY: 'auto', padding: '8px 0 16px' }}>
          <HeaderSearchResults
            sheet
            hits={hits}
            onGo={(href, typed) => {
              setShowSearch(false)
              if (typed !== undefined) setWhere(typed)
              router.push(href)
            }}
          />
        </div>

        <div style={{ padding: '12px 16px calc(12px + env(safe-area-inset-bottom))', borderTop: '1px solid var(--border)' }}>
          <button
            onClick={() => {
              setShowSearch(false)
              router.push(headerSearchHref(where))
            }}
            style={{
              width: '100%', height: 48, borderRadius: 9999,
              background: 'var(--gold)', color: 'var(--gold-ink)',
              border: 'none', cursor: 'pointer',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
              fontFamily: 'var(--font-dm-sans)', fontSize: 15, fontWeight: 700,
            }}
          >
            <Search size={16} strokeWidth={2.5} />
            {t('Search')}
          </button>
        </div>
      </div>
    )}

    {/* ── Mobile menu sheet ──
        A sibling of the header, not a child: the header carries a transform
        (hide-on-scroll), which would turn it into the containing block for
        position: fixed and collapse the sheet to the header's 56px box. */}
    {showMenu && (
        <nav
          ref={menuSheetRef}
          className="hide-desktop nav-sheet"
          aria-label="Menu"
          style={{
            position: 'fixed', top: 56, left: 0, right: 0, bottom: 0,
            background: '#fff', borderTop: '1px solid var(--border)',
            padding: '12px 0 24px', overflowY: 'auto', zIndex: 99,
          }}
        >
          {(items.length > 0 || stops.length > 0) && (
            <Link
              href="/checkout"
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                minHeight: 48, padding: '0 20px', fontSize: 16, fontWeight: 700,
                color: 'var(--accent)', fontFamily: 'var(--font-dm-sans)',
              }}
            >
              {t('Your itinerary')}
              <span style={{
                minWidth: 22, height: 22, padding: '0 7px', borderRadius: 9999,
                background: 'var(--accent)', color: '#fff',
                display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 12, fontWeight: 700,
              }}>{items.length + stops.length}</span>
            </Link>
          )}
          {[
            { label: t('Explore'), href: '/explore', current: isExplore },
            {
              label: savedIds.length > 0 ? `${t('Saved')} (${savedIds.length})` : t('Saved'),
              href: '/saved',
              current: isSaved,
            },
            { label: t('Transfers'), href: '/transfers', current: isTransfers },
            { label: t('Help Center'), href: '/help', current: false },
          ].map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item.current ? 'page' : undefined}
              style={{
                display: 'flex', alignItems: 'center', minHeight: 48,
                padding: '0 20px', fontSize: 16,
                fontWeight: item.current ? 700 : 500,
                color: item.current ? 'var(--accent)' : 'var(--text-primary)',
                fontFamily: 'var(--font-dm-sans)',
              }}
            >
              {item.label}
            </Link>
          ))}

          <div style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            minHeight: 48, padding: '0 20px',
            borderTop: '1px solid var(--border)', marginTop: 8, paddingTop: 8,
          }}>
            <span style={{
              fontSize: 16, fontWeight: 500, color: 'var(--text-primary)',
              fontFamily: 'var(--font-dm-sans)',
            }}>
              {t('Language and currency')}
            </span>
            <LanguageSwitcher dark={false} />
          </div>

          <div style={{ borderTop: '1px solid var(--border)', marginTop: 8, paddingTop: 8 }}>
            {user ? (
              <>
                <Link href={profileHref} onClick={() => setShowMenu(false)} style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
                  minHeight: 48, padding: '0 20px',
                  fontSize: 16, fontWeight: 500, color: 'var(--text-primary)',
                  fontFamily: 'var(--font-dm-sans)',
                }}>
                  {t('Profile')}
                  {unreadMentions > 0 && (
                    <>
                      <span className="nav-count" aria-hidden="true">{badgeText}</span>
                      <span className="visually-hidden">, {mentionsWord}</span>
                    </>
                  )}
                </Link>
                <button
                  onClick={async () => {
                    await supabase.auth.signOut()
                    setShowMenu(false)
                    router.push('/')
                    router.refresh()
                  }}
                  style={{
                    display: 'flex', alignItems: 'center', minHeight: 48, padding: '0 20px',
                    width: '100%', textAlign: 'left', fontSize: 16, fontWeight: 500,
                    color: 'var(--text-primary)', fontFamily: 'var(--font-dm-sans)',
                    background: 'none', border: 'none', cursor: 'pointer',
                  }}
                >
                  {t('Sign out')}
                </button>
              </>
            ) : (
              <Link href="/login" style={{
                display: 'flex', alignItems: 'center', minHeight: 48, padding: '0 20px',
                fontSize: 16, fontWeight: 600, color: 'var(--accent)',
                fontFamily: 'var(--font-dm-sans)',
              }}>
                {t('Sign in')}
              </Link>
            )}
          </div>
        </nav>
      )}
    </>
  )
}
