'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import Script from 'next/script'
import { isTrackedHost, trackersAllowedOn } from '@/lib/tracker-gate'
import { applyInternalMarkFromAddress, isInternalBrowser } from '@/lib/internal-traffic'
import { META_PIXEL_ID } from '@/lib/meta-match'
import { ANALYTICS } from '@/lib/region'
import { isPaymentInFlight } from '@/lib/payment-lock'
import {
  consentPromptAllowedOn, onConsentPromptRequest, setConsent, watchConsent,
  type ConsentAnswer, type ConsentDecision,
} from '@/lib/consent'
import ConsentPrompt, { type ConsentPromptMode } from './ConsentPrompt'

/**
 * Analytics loaders (GA4 + Google Ads tag + Google Tag Manager + Meta Pixel +
 * Hotjar), gated on the visitor's privacy signals.
 *
 * The privacy policy tells visitors they can opt out of analytics via their
 * browser's privacy settings — this is the code that makes that sentence
 * true. A visitor sending Do Not Track or Global Privacy Control gets NO
 * trackers at all: no GA, no Ads tag, no Meta Pixel, and (the sharpest edge)
 * no Hotjar session recording. Everyone else gets exactly the tags layout.tsx
 * used to inline, same ids, same lazyOnload timing.
 *
 * Since Nov 14 2026 a visitor in the UK, the EU or the EEA also gets no
 * trackers until they say yes to the cookie question (lib/consent, which
 * holds the rule; ConsentPrompt, which asks it). This component waits for
 * that answer, shows the question, and is where a yes turns the tags on and
 * a later no switches them off and loads the page again without them.
 *
 * The Meta Pixel id is public by nature (it ships in the browser and appears
 * in every ad account), so it is inlined here the same way the GA and Ads ids
 * are; the SECRET half of Meta tracking is the Conversions API token, which
 * lives only on the server (lib/meta-capi). Purchase and checkout events are
 * NOT fired here: lib/analytics fires them next to the GA events so the two
 * stay in lockstep and the pixel Purchase carries the eventID the server
 * dedupes against.
 *
 * Decided after mount because the signals live on `navigator`/`window`: the
 * server render ships no trackers, and the client adds them only once the
 * visitor is confirmed not to have opted out. lazyOnload made them
 * post-hydration anyway, so this costs nothing.
 */


declare global {
  interface Window {
    globalPrivacyControl?: boolean
  }
}

function optedOut(): boolean {
  if (typeof window === 'undefined') return true
  const dnt =
    navigator.doNotTrack === '1' ||
    // Old Safari/IE spellings still in the wild.
    (navigator as unknown as { msDoNotTrack?: string }).msDoNotTrack === '1' ||
    (window as unknown as { doNotTrack?: string }).doNotTrack === '1'
  const gpc =
    window.globalPrivacyControl === true ||
    (navigator as unknown as { globalPrivacyControl?: boolean }).globalPrivacyControl === true
  return dnt || gpc
}

/** GA4's measurement id (lib/region): the site's own events name it, and Google's off switch below is keyed by it. */
const GA4_ID = ANALYTICS.ga4
/**
 * GA4 when this site configures it itself, and none when the Tag Manager container does (lib/region ga4InContainer):
 * two configs would count every page view twice.
 */
const SITE_GA4 = ANALYTICS.ga4InContainer ? null : GA4_ID
/** The id gtag.js is loaded with, when this site configures a Google tag of its own (GA4 or Google Ads). */
const GTAG_ID = SITE_GA4 ?? ANALYTICS.googleAds
/**
 * The Google Tag Manager container (lib/region), loaded as Google's own snippet loads it (gtm.js and
 * gtag('js')), on the same dataLayer and after the one consent line, so every Google tag the container fires
 * (GA4 among them since Dec 13 2026, lib/region ga4InContainer) reads the visitor's answer, and a later no reaches
 * them through setTagsRunning.
 */
const GTM_ID = ANALYTICS.gtm

/**
 * Switch off, or back on, what can be switched on a page that already has
 * the tags, without loading it again: Google's documented off switch for a
 * measurement id (the tag sends nothing more for it) with its consent
 * signal, and Meta's (the pixel holds everything until consent is granted
 * again). Our own events stop by themselves: lib/analytics asks
 * trackingOptedOut before every one. Hotjar has no such switch, which is why
 * a no also loads the page again wherever that is safe.
 */
function setTagsRunning(on: boolean): void {
  try {
    const w = window as unknown as Record<string, unknown> & { gtag?: (...a: unknown[]) => void; fbq?: (...a: unknown[]) => void }
    if (GA4_ID) w[`ga-disable-${GA4_ID}`] = !on
    const state = on ? 'granted' : 'denied'
    w.gtag?.('consent', 'update', { ad_storage: state, ad_user_data: state, ad_personalization: state, analytics_storage: state })
    w.fbq?.('consent', on ? 'grant' : 'revoke')
  } catch {
    // Nothing there to switch.
  }
}

export default function Trackers() {
  // 'wait' until the visitor has been placed: the server render and the first
  // client render agree on it, and nothing loads while it stands.
  const [decision, setDecision] = useState<ConsentDecision>('wait')
  const [tracked, setTracked] = useState(false)
  // One of the team's own browsers (lib/internal-traffic): no tags at all.
  const [internal, setInternal] = useState(false)
  // Opened by the guest from "Cookie Preferences": 0 when it was not, and one
  // more each time it is, so a second press brings the keyboard to it again.
  const [request, setRequest] = useState(0)
  // The button that opened it, so the keyboard goes back there when the card is put away.
  const opener = useRef<HTMLElement | null>(null)
  const watcher = useRef<{ read: () => void; stop: () => void } | null>(null)
  // Whether this page load has put the tags on the page, and whether it has since switched them off.
  const tagsMounted = useRef(false)
  const tagsStopped = useRef(false)
  const pathname = usePathname()
  const firstPath = useRef(true)

  useEffect(() => {
    // Only the live site feeds the live pixel and GA (lib/tracker-gate). The
    // question itself is worked out wherever the page runs, so it can be seen
    // on a dev server, where an answer turns nothing on.
    setTracked(isTrackedHost(window.location.hostname))
    // ?mapl_internal=1 marks this browser as the team's, =0 unmarks it, before anything can load.
    applyInternalMarkFromAddress()
    setInternal(isInternalBrowser())
    // lib/consent keeps the decision current: at load, on an answer, when the
    // tab is looked at again, and it is the one that looks the country up.
    const watch = watchConsent(setDecision, optedOut)
    watcher.current = watch
    const offOpen = onConsentPromptRequest((from) => {
      opener.current = from
      setRequest((n) => n + 1)
    })
    return () => { watch.stop(); offOpen(); watcher.current = null }
  }, [])

  // On every page of the visit: the answer is a cookie, and another tab can
  // change it. A card the guest opened does not follow them to the next page.
  useEffect(() => {
    watcher.current?.read()
    applyInternalMarkFromAddress()
    setInternal(isInternalBrowser())
    setRequest(0)
    opener.current = null
  }, [pathname])

  // Never on a page that carries no tags at all (lib/tracker-gate: where referrers type bank details),
  // and never in one of the team's own browsers (lib/internal-traffic).
  const allowed = tracked && decision === 'allow' && !internal && trackersAllowedOn(pathname)

  // A tag cannot be taken off a page that has it. When the answer stops being
  // yes (here, in another tab, on the bio page, or because it lapsed), switch
  // off what can be switched off at once, and load the page again without the
  // tags as soon as that cannot cost the guest anything: never on a page
  // where they pay or sign in, and never while a payment is going through.
  // Leaving such a page for another one is that moment, which is why the
  // page's address is watched too.
  useEffect(() => {
    if (allowed) {
      tagsMounted.current = true
      if (tagsStopped.current) { tagsStopped.current = false; setTagsRunning(true) }
      return
    }
    if (!tagsMounted.current || decision === 'wait') return
    tagsStopped.current = true
    setTagsRunning(false)
    if ((consentPromptAllowedOn(pathname) || !trackersAllowedOn(pathname)) && !isPaymentInFlight()) window.location.reload()
  }, [allowed, decision, pathname])

  // The Meta Pixel's base code fires PageView once on load. In an SPA the
  // route changes without a reload, so fire PageView again on each subsequent
  // navigation (skipping the first, which the base code already counted) to
  // keep view-content audiences and reach accurate.
  useEffect(() => {
    if (!allowed) return
    if (firstPath.current) { firstPath.current = false; return }
    const fbq = (window as unknown as { fbq?: (...a: unknown[]) => void }).fbq
    if (typeof fbq === 'function') fbq('track', 'PageView')
  }, [allowed, pathname])

  /** Put away a card the guest opened, and give the keyboard back to the button that opened it, without moving the page. */
  const close = () => {
    setRequest(0)
    const back = opener.current
    opener.current = null
    if (back && document.contains(back)) back.focus({ preventScroll: true })
  }

  const answer = (a: ConsentAnswer) => {
    // Before the answer is recorded, because recording a no clears the tags'
    // cookies: a tag still running would write them straight back as the page goes.
    if (a === 'no' && tagsMounted.current) { tagsStopped.current = true; setTagsRunning(false) }
    setConsent(a)
    close()
  }

  const asked = request > 0
  const path = pathname ?? ''
  const mode: ConsentPromptMode | null = asked
    ? (optedOut() ? 'browser' : decision === 'allow' ? 'on' : decision === 'deny' ? 'off' : 'ask')
    : decision === 'ask' && consentPromptAllowedOn(path) ? 'ask' : null

  return (
    <>
      {mode && <ConsentPrompt mode={mode} bare={path.startsWith('/experience')} requested={request} onAnswer={answer} onClose={close} />}
      {allowed && <>
      {/* Google's consent signal comes first, before anything is configured.
          This block only exists once the visitor may be measured: outside the
          UK, the EU and the EEA with no opt-out, or after a yes to the cookie
          question, whose sentence covers the four things Google asks about
          (analytics cookies, advertising cookies, visit data used for ads,
          and ads shown because of a visit). Google does not count ad
          conversions or build audiences from a visitor in that region unless
          it is told they agreed, so without this line their yes would turn
          the tags on and Google would still set their visit aside. If the
          question ever stops covering one of the four, that key must stop
          saying granted. */}
      {/* The team's own browsers never reach this block (lib/internal-traffic says why GA4's traffic_type could not do it). */}
      {(GTAG_ID || GTM_ID) && <>
      {GTAG_ID && <Script src={`https://www.googletagmanager.com/gtag/js?id=${GTAG_ID}`} strategy="afterInteractive" />}
      <Script id="gtag-init" strategy="afterInteractive">
        {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('consent', 'default', { ad_storage: 'granted', ad_user_data: 'granted', ad_personalization: 'granted', analytics_storage: 'granted' });
gtag('js', new Date());${SITE_GA4 ? `
gtag('config', '${SITE_GA4}');` : ''}${ANALYTICS.googleAds ? `
gtag('config', '${ANALYTICS.googleAds}');` : ''}`}
      </Script>
      {/* After the init above, so the consent line is on the dataLayer before the container reads it. */}
      {GTM_ID && <Script src={`https://www.googletagmanager.com/gtm.js?id=${GTM_ID}`} strategy="afterInteractive" />}
      </>}
      {META_PIXEL_ID && <Script id="meta-pixel" strategy="afterInteractive">
        {`!function(f,b,e,v,n,t,s)
{if(f.fbq)return;n=f.fbq=function(){n.callMethod?
n.callMethod.apply(n,arguments):n.queue.push(arguments)};
if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
n.queue=[];t=b.createElement(e);t.async=!0;
t.src=v;s=b.getElementsByTagName(e)[0];
s.parentNode.insertBefore(t,s)}(window, document,'script',
'https://connect.facebook.net/en_US/fbevents.js');
fbq('init', '${META_PIXEL_ID}');
fbq('track', 'PageView');`}
      </Script>}
      {ANALYTICS.hotjar && <Script id="hotjar" strategy="lazyOnload">
        {`(function(h,o,t,j,a,r){
h.hj=h.hj||function(){(h.hj.q=h.hj.q||[]).push(arguments)};
h._hjSettings={hjid:${ANALYTICS.hotjar},hjsv:6};
a=o.getElementsByTagName('head')[0];
r=o.createElement('script');r.async=1;
r.src=t+h._hjSettings.hjid+j+h._hjSettings.hjsv;
a.appendChild(r);
})(window,document,'https://static.hotjar.com/c/hotjar-','.js?sv=');`}
      </Script>}
      </>}
    </>
  )
}
