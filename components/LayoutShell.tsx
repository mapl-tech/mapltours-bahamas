'use client'

import { useState, useEffect } from 'react'
import dynamic from 'next/dynamic'
import { usePathname } from 'next/navigation'
import { toolsHiddenOn, toolsOrNothing } from '@/lib/webmcp-ready'
import TopNav from './TopNav'
import ItineraryPanel from './ItineraryPanel'
import TripNotice from './TripNotice'
import PageTransition from './PageTransition'
// The WebMCP tool registrations pull the whole rate card and catalogue into
// the layout chunk (about 105 KB before gzip) for a feature only browsers
// with document.modelContext can use: since the origin trial
// (next.config.mjs), every Chrome from 149 to 166. Split off, mounted after
// load and only in those browsers, and a download that fails draws nothing
// rather than the error screen (toolsOrNothing).
const WebMcpTools = dynamic(() => toolsOrNothing(() => import('./WebMcpTools')), { ssr: false })
import ScrollReveal from './ScrollReveal'
// The 5% code popup only opens on / and /explore (lib/coupon-popup) and only
// on the client, ten seconds in; loading it lazily keeps it out of the
// first paint's JavaScript on every page.
const CouponPopup = dynamic(() => import('./CouponPopup'), { ssr: false })
// "Where are you staying?" (lib/stay-area) opens only when a guest adds a
// tour priced by area without having said; it need not be in the first paint.
const AreaSheet = dynamic(() => import('./AreaSheet'), { ssr: false })
// "Staying elsewhere?" (lib/stay-area useElsewhereAsk): where a tour's price already covers pickup, and a price by email
// from anywhere else. Opened by a tap; one that lands before it has loaded opens it as it arrives.
const ElsewhereSheet = dynamic(() => import('./ElsewhereSheet'), { ssr: false })
import { AuthProvider } from '@/lib/supabase/auth-context'
import { SavedProvider } from '@/lib/supabase/saved'
import { useCartStore } from '@/lib/cart'
import { useI18nStore } from '@/lib/i18n'
import { usePlacesCart } from '@/lib/places-cart'
import { useSeenReels } from '@/lib/seen-reels'
import { usePartyStore } from '@/lib/party'
import { captureAttribution } from '@/lib/attribution'
import { FEATURES } from '@/lib/region'

export default function LayoutShell({ children }: { children: React.ReactNode }) {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [agentBrowser, setAgentBrowser] = useState(false)
  useEffect(() => {
    if (!('modelContext' in document)) return
    let t: ReturnType<typeof setTimeout> | undefined
    const arm = () => { t = setTimeout(() => setAgentBrowser(true), 1000) }
    if (document.readyState === 'complete') arm()
    else window.addEventListener('load', arm, { once: true })
    return () => { window.removeEventListener('load', arm); if (t) clearTimeout(t) }
  }, [])
  const pathname = usePathname()
  // Hide the consumer nav + cart on the login screen, the whole admin area,
  // and the driver portal. These are internal tools, not shopping surfaces.
  // /experience is the fullscreen reel: with TopNav mounted above its
  // 100dvh feed the DOCUMENT gained 72px of scroll range, and mobile
  // Safari would sometimes settle mid-scroll: chrome pushed off the top,
  // a black void under the reel. The route closes back to /explore, so
  // the nav was never reachable there anyway.
  // /referrals is a partner's tool with its own bar (components/referrals), not a shop.
  const hideNav = pathname === '/login' || pathname.startsWith('/admin') || pathname.startsWith('/driver') || pathname.startsWith('/experience') || pathname.startsWith('/referrals')
  // WebMCP tools exist only where a traveller can shop: not on the login
  // screen, the admin area or the driver portal. The /experience reel is a shop.
  // One rule with the <head> script that asks agents to wait for the tools
  // (lib/webmcp-ready), so it never makes them wait on a page without any.
  const hideTools = toolsHiddenOn(pathname)

  // Both stores use skipHydration so SSR and the first client paint render
  // identical (empty cart / USD) HTML. Load the persisted state once, after
  // mount.
  //
  // Safe to rehydrate inline: useI18n() gates translation per component
  // until that component mounts, so a lazily-hydrating Suspense boundary
  // still renders the server's English on its first pass.
  useEffect(() => {
    // Where the browser refuses localStorage (all site data blocked, some
    // in-app browsers), zustand attaches no `persist` at all, and calling
    // `.persist.rehydrate()` threw inside this root effect: every page was
    // replaced by the error screen. Those visitors simply get stores that
    // start empty and are not saved.
    for (const store of [useCartStore, useI18nStore, usePlacesCart, useSeenReels, usePartyStore]) {
      try { void (store as { persist?: { rehydrate: () => unknown } }).persist?.rehydrate() } catch { /* stays at its defaults */ }
    }
    // Record where this visit came from (referrer/UTM); never throws.
    captureAttribution()
  }, [])

  // The language the guest picked is the page's language to a screen reader and a browser's own translator as well
  // (WCAG 3.1.1): it stayed "en" while the page read in Spanish. The pages that are written in English only, the rides
  // and the checkouts among them, say so on <main> below, under a header and a footer that are translated.
  const langCode = useI18nStore((s) => s.lang.code)
  useEffect(() => { document.documentElement.lang = langCode === 'en-gb' ? 'en-GB' : langCode }, [langCode])
  const translatedPage = pathname === '/' || pathname.startsWith('/explore') || pathname.startsWith('/experience')

  // A guest with a ride in the ride cart has told us their hotel, so tours
  // are priced from its area without asking (lib/stay-area). Only while they
  // have not said otherwise and chosen no tour pickup. The ride cart loads
  // after the page, out of the first paint (it is not otherwise on every page).
  useEffect(() => {
    let alive = true
    let unsubscribe: (() => void) | undefined
    Promise.all([import('@/lib/transfers-cart'), import('@/lib/airport-transfers'), import('@/lib/tour-zone-of')])
      .then(([{ useTransfersCart }, { getDestination }, { zoneOfDestination }]) => {
        if (!alive) return
        const sync = () => {
          const tours = useCartStore.getState()
          if (tours.stayArea || tours.pickup) return
          const ride = useTransfersCart.getState().items.find((i) => i.destinationId)
          const hotel = ride ? getDestination(ride.destinationId) : undefined
          const zone = hotel ? zoneOfDestination(hotel) : null
          if (zone) tours.setStayArea(zone)
        }
        sync()
        unsubscribe = useTransfersCart.subscribe(sync)
      })
      .catch(() => { /* prices stay "from" until the guest says */ })
    return () => { alive = false; unsubscribe?.() }
  }, [])

  return (
    <AuthProvider>
      <SavedProvider>
        <a href="#main-content" className="skip-link">Skip to main content</a>
        <ScrollReveal />
        {!hideTools && agentBrowser && <WebMcpTools />}
        {!hideTools && FEATURES.couponPopup && <CouponPopup />}
        {!hideNav && <TopNav onCartClick={() => setDrawerOpen(true)} />}
        <main id="main-content" lang={langCode.startsWith('en') || translatedPage ? undefined : 'en'}>
          <PageTransition>{children}</PageTransition>
        </main>
        {!hideNav && <ItineraryPanel open={drawerOpen} onClose={() => setDrawerOpen(false)} />}
        {!hideTools && <TripNotice />}
        {!hideTools && <AreaSheet />}
        {!hideTools && <ElsewhereSheet />}
        <style jsx>{`
          .skip-link {
            position: absolute;
            left: -9999px;
            top: 0;
            z-index: 1000;
            padding: 12px 20px;
            background: #fff;
            color: #000;
            font-family: var(--font-dm-sans);
            font-weight: 600;
            font-size: 14px;
            border-radius: 0 0 8px 0;
            text-decoration: none;
          }
          .skip-link:focus {
            left: 0;
            outline: 2px solid var(--focus-ring);
            outline-offset: 2px;
          }
        `}</style>
      </SavedProvider>
    </AuthProvider>
  )
}
