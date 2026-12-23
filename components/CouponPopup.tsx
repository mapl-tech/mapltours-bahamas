'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { usePathname } from 'next/navigation'
import { getImageProps } from 'next/image'
import Link from 'next/link'
import { Check, Copy, X } from 'lucide-react'
import { useFocusTrap } from '@/lib/use-focus-trap'
import { getStoredAttribution, trackingOptedOut } from '@/lib/attribution'
import { trackLead } from '@/lib/analytics'
import {
  POPUP_CODE,
  POPUP_DELAY_MS,
  consentHoldsPopup,
  POPUP_PERCENT,
  nextPopupStep,
  popupBusy,
  popupPathEligible,
  popupWasUnseen,
  shouldShowPopup,
  isAutomatedVisit,
  useCouponPopupStore,
} from '@/lib/coupon-popup'
import { TIPS_LABEL, TIPS_ON_LINE, TIPS_SIGNUP_OPEN, type TipsDefault } from '@/lib/trip-tips'
import { lockScroll } from '@/lib/scroll-lock'
import { HERO_POSITION, HERO_POSTER } from '@/lib/images'
import { BRAND } from '@/lib/region'

/** The home page's opening picture, cut to the size the card shows it. */
const POPUP_PHOTO = getImageProps({ src: HERO_POSTER, alt: '', width: 1280, height: 720, sizes: '(min-width: 720px) 700px, 100vw' }).props

/**
 * The 5% code popup on the home and explore pages.
 *
 * One ask, one email. The guest types an address, the code arrives by email
 * and appears on screen with a Copy button, and that is the whole exchange:
 * no "no thanks, I like paying more" dismiss. Trip tips (a newsletter) come
 * only with the box under the field, which starts ticked for US visitors
 * alone; lib/trip-tips has the rule and why.
 * The rules for when it may open live in lib/coupon-popup; this component
 * adds the courtesies the rules cannot see: it waits while the tab is
 * hidden, while another dialog is open, while focus is in a field or an open
 * list of options, and for a while after the guest last used a booking form
 * (popupBusy), and tries again a couple of seconds later.
 *
 * A bottom sheet on phones, a two-panel card on wider screens, both portaled
 * to <body> for the same reason the tour sheets are: inside the page's
 * scroll containers a fixed overlay is capped by their stacking context.
 */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const RETRY_MS = 2000
const CLOSE_MS = 180
/** What counts as filling a booking form: any field, any list of options,
 *  and every control inside a region marked data-booking-form (the fare
 *  finder's trip-type and passenger buttons are buttons, not fields). */
const FORM_TARGET = 'input, select, textarea, [contenteditable="true"], [role="combobox"], [role="listbox"], [role="option"], [data-booking-form]'
/** Where focus means the guest is mid-entry. */
const FIELD_FOCUS = 'input, select, textarea, [contenteditable="true"], [role="combobox"], [role="listbox"]'
const FORM_EVENTS = ['pointerdown', 'keydown', 'input', 'change', 'focusin'] as const

type Phase = 'idle' | 'busy' | 'done'
type Place = 'home' | 'explore' | 'transfers'

export default function CouponPopup() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const place: Place = pathname === '/explore' ? 'explore' : pathname === '/transfers' ? 'transfers' : 'home'
  // The address as of the latest render, for the timer's closure to compare.
  const pathnameRef = useRef(pathname)
  pathnameRef.current = pathname
  // What this showing replaced, so a showing nobody saw can be taken back.
  const shown = useRef<{ at: number; before: number | null } | null>(null)
  // The last moment the guest typed, tapped or clicked in a booking form.
  // Listened for on the whole document in the capture phase, once for the
  // life of the layout, so a form that stops an event's propagation still
  // counts, and the popup's own form (portaled into <body>) never does.
  const lastFormActivity = useRef<number | null>(null)
  // The last tap or click anywhere outside the popup: it never opens under a
  // finger (POPUP_TAP_QUIET_MS).
  const lastTap = useRef<number | null>(null)
  useEffect(() => {
    const mark = (e: Event) => {
      const el = e.target
      if (!(el instanceof Element) || el.closest('.cpop-scrim')) return
      if (e.type === 'pointerdown') lastTap.current = Date.now()
      if (el.closest(FORM_TARGET)) lastFormActivity.current = Date.now()
    }
    for (const type of FORM_EVENTS) document.addEventListener(type, mark, true)
    return () => { for (const type of FORM_EVENTS) document.removeEventListener(type, mark, true) }
  }, [])

  useEffect(() => {
    if (!popupPathEligible(pathname)) return
    let cancelled = false
    let timer = 0
    let wasBusy = false
    const attempt = () => {
      if (cancelled) return
      const store = useCouponPopupStore.getState()
      const cameFromBio = getStoredAttribution()?.source === 'bio'
      const automated = isAutomatedVisit(navigator, window.location.search)
      if (!shouldShowPopup({ pathname, memory: store, now: Date.now(), cameFromBio, automated })) return
      const active = document.activeElement
      const focusInField = (active instanceof Element && active.closest(FIELD_FOCUS) !== null)
        // A suggestion list left open (the hotel box) is mid-entry too.
        || document.querySelector('[role="combobox"][aria-expanded="true"]') !== null
      const busy = popupBusy({
        hidden: document.hidden,
        // The cookie question counts as another dialog while it is fresh: one
        // question at a time, but a card nobody answers must not hold the
        // discount back for good (lib/coupon-popup CONSENT_HOLD_MS).
        otherDialog: document.querySelector('[role="dialog"][aria-modal="true"]') !== null
          || consentHoldsPopup(document.querySelector('[data-consent-prompt]')?.getAttribute('data-since'), Date.now()),
        focusInField,
        lastFormActivityAt: lastFormActivity.current,
        lastTapAt: lastTap.current,
        now: Date.now(),
      })
      const step = nextPopupStep({ startedOn: pathname, pathNow: pathnameRef.current, busy, wasBusy })
      wasBusy = busy
      if (step === 'stop') return
      if (step === 'wait') {
        timer = window.setTimeout(attempt, RETRY_MS)
        return
      }
      const now = Date.now()
      shown.current = { at: now, before: store.lastShownAt }
      store.markShown(now)
      setOpen(true)
    }
    timer = window.setTimeout(attempt, POPUP_DELAY_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [pathname])

  // The popup belongs to the page that asked for it. If the address moves to
  // a page it may not appear on (a Book tap that landed as it opened, or
  // Back), it closes at once rather than sit over checkout, and a showing
  // that lasted only a moment does not start the seven-day rest.
  useEffect(() => {
    if (!open || popupPathEligible(pathname)) return
    setOpen(false)
    setClosing(false)
    const s = shown.current
    if (s && popupWasUnseen(s.at, Date.now())) useCouponPopupStore.setState({ lastShownAt: s.before })
    shown.current = null
  }, [open, pathname])

  const requestClose = useCallback(() => {
    setClosing(true)
    window.setTimeout(() => {
      setOpen(false)
      setClosing(false)
    }, CLOSE_MS)
  }, [])

  if (!open) return null
  return <Sheet place={place} closing={closing} onClose={requestClose} />
}

function Sheet({ place, closing, onClose }: { place: Place; closing: boolean; onClose: () => void }) {
  const titleId = useId()
  const descId = useId()
  const errorId = useId()
  const panelRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // The heading that replaces the form once the code is on its way: focus goes to it, or it would fall out of the
  // dialog with the form that held it, onto the page behind (measured Dec 23 2026).
  const doneTitleRef = useRef<HTMLHeadingElement>(null)
  const scrimPress = useRef(false)
  useFocusTrap(panelRef, onClose)

  const [email, setEmail] = useState('')
  const [website, setWebsite] = useState('')
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [code, setCode] = useState(POPUP_CODE)
  // Once the field has had focus on a phone the card moves to the top of the
  // screen, so the keyboard rising from the bottom never covers it, and it
  // stays there. It must never drop back on blur: the blur fires on the
  // pointerdown of the tap on "Send my code", and a card that moved then
  // pulled the button out from under the finger before the click landed, so
  // the first tap did nothing (measured on a 390px touch profile). The lift
  // itself waits a tick for the same reason: the tap that focused the field
  // resolves before anything moves.
  const [lifted, setLifted] = useState(false)
  // The trip-tips box starts unticked for everyone (lib/trip-tips.ts) and
  // only the guest ticks it. `tipsDefault` is what it showed before they
  // touched it, sent with the submit so the bio can tell a pre-tick from a tick.
  const [optIn, setOptIn] = useState(false)
  const tipsDefault: TipsDefault = 'unchecked'
  const [tipsOn, setTipsOn] = useState(false)

  // A counted lock (lib/scroll-lock): safe whatever else holds the page still.
  useEffect(() => lockScroll(), [])

  useEffect(() => {
    if (phase === 'done') doneTitleRef.current?.focus({ preventScroll: true })
  }, [phase])

  // On a desktop pointer the field takes focus at once, one click saved. On
  // phones it must not: the keyboard would rise over the sheet before the
  // guest has read the offer.
  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 720px) and (pointer: fine)').matches
    if (desktop) inputRef.current?.focus({ preventScroll: true })
  }, [])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (phase === 'busy') return
    const value = email.trim().toLowerCase()
    if (!EMAIL.test(value)) {
      setError('That does not look like an email address. Check it and try again.')
      inputRef.current?.focus()
      return
    }
    setError(null)
    setPhase('busy')
    const eventId = trackingOptedOut() ? undefined : safeUuid()
    try {
      const r = await fetch('/api/lead', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: value, website, place, page: window.location.href, eventId, optIn: TIPS_SIGNUP_OPEN && optIn, optInDefault: tipsDefault }),
      })
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; code?: string; error?: string; tips?: boolean }
      if (!r.ok || !j.ok) {
        setError(j.error || 'We could not send it just now. Try again in a moment.')
        setPhase('idle')
        return
      }
      if (j.code) setCode(j.code)
      setTipsOn(j.tips === true)
      useCouponPopupStore.getState().markDone(Date.now())
      trackLead(place === 'home' ? 'popup_home' : place === 'explore' ? 'popup_explore' : 'popup_transfers', eventId)
      setPhase('done')
    } catch {
      setError('We could not send it just now. Try again in a moment.')
      setPhase('idle')
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code)
    } catch {
      const el = document.createElement('textarea')
      el.value = code
      el.setAttribute('readonly', '')
      el.style.position = 'absolute'
      el.style.left = '-9999px'
      document.body.appendChild(el)
      el.select()
      try { document.execCommand('copy') } catch { /* nothing to do */ }
      document.body.removeChild(el)
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  return createPortal(
    <div
      className={`cpop-scrim${closing ? ' closing' : ''}${lifted ? ' cpop-scrim--lifted' : ''}`}
      onPointerDown={(e) => { scrimPress.current = e.target === e.currentTarget }}
      onClick={(e) => {
        if (scrimPress.current && e.target === e.currentTarget) onClose()
        scrimPress.current = false
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        tabIndex={-1}
        className="cpop-panel"
        data-phase={phase}
      >
        {/* The home page's own opening picture (lib/images HERO_POSTER), at the size the card draws it: a band on
            a phone, a panel beside the words on a desktop. The offer sits on it in display type. It is fetched when
            the card mounts, so it asks for high priority rather than queue behind the home page's video, and it
            fades in when it lands instead of snapping in over the placeholder. */}
        <div className="cpop-photo" aria-hidden="true">
          <picture>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              {...POPUP_PHOTO}
              alt=""
              decoding="async"
              loading="eager"
              fetchPriority="high"
              style={{ objectPosition: HERO_POSITION }}
              onLoad={(e) => { e.currentTarget.dataset.loaded = 'true' }}
            />
          </picture>
          <span className="cpop-offer"><b>{POPUP_PERCENT}%</b><span>off</span></span>
        </div>
        <button type="button" className="cpop-close" onClick={onClose} aria-label="Close">
          <X size={18} aria-hidden />
        </button>

        <div className="cpop-body">
          {phase !== 'done' ? (
            <>
              <p className="cpop-kicker">{BRAND}</p>
              <h2 id={titleId} className="cpop-title">{POPUP_PERCENT}% off your first ride or tour.</h2>
              {/* This line is the dialog's description, read out on open, and it
                  sits over a box that starts ticked in the US: it has to be
                  true with the box either way. */}
              <p id={descId} className="cpop-sub">Your code comes by email in a minute.</p>
              <form onSubmit={submit} noValidate className="cpop-form">
                {/* A floating label: visible at rest and while typing (a placeholder
                    alone vanishes on the first keystroke), and it needs no extra row,
                    so the short-phone fit of the card is unchanged. */}
                <div className="cpop-field">
                <input
                  ref={inputRef}
                  id={`${titleId}-email`}
                  className="field-input cpop-input"
                  type="email"
                  name="email"
                  inputMode="email"
                  enterKeyHint="send"
                  autoComplete="email"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder=" "
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); if (error) setError(null) }}
                  onFocus={() => { if (!lifted) window.setTimeout(() => setLifted(true), 0) }}
                  aria-invalid={error ? true : undefined}
                  aria-describedby={error ? errorId : undefined}
                  disabled={phase === 'busy'}
                />
                <label htmlFor={`${titleId}-email`} className="cpop-field-label">Email address</label>
                </div>
                {/* Honeypot: bots fill every field. Off screen, off the tab order, off the reader. */}
                <input
                  type="text"
                  name="mapl_hp_field"
                  tabIndex={-1}
                  autoComplete="off"
                  data-1p-ignore="true"
                  data-lpignore="true"
                  data-form-type="other"
                  aria-hidden="true"
                  className="cpop-hp"
                  // display:none, not off-screen: an off-screen field was autofilled with the visitor's email (Oct 26 2026)
                  hidden
                  value={website}
                  onChange={(e) => setWebsite(e.target.value)}
                />
                {error && (
                  <p id={errorId} role="alert" className="cpop-error">{error}</p>
                )}
                {/* A real checkbox wrapped in its label, so the whole row is the target. Only while the tips can be
                    recorded and sent (lib/trip-tips TIPS_SIGNUP_OPEN): a box for mail that never comes is a false promise. */}
                {TIPS_SIGNUP_OPEN && (
                  <label className="cpop-tips">
                    <input
                      type="checkbox"
                      name="tips"
                      value="yes"
                      checked={optIn}
                      onChange={(e) => setOptIn(e.target.checked)}
                      disabled={phase === 'busy'}
                    />
                    <span>{TIPS_LABEL}</span>
                  </label>
                )}
                <button type="submit" className="cpop-cta" disabled={phase === 'busy'} aria-busy={phase === 'busy'}>
                  {phase === 'busy' ? 'Sending your code…' : 'Send my code'}
                </button>
              </form>
              <p className="cpop-trust">Applied at checkout. Once per email, no expiry.</p>
              <button type="button" className="cpop-later" onClick={onClose}>Not now</button>
            </>
          ) : (
            <div aria-live="polite">
              <p className="cpop-kicker">Your code</p>
              <h2 ref={doneTitleRef} tabIndex={-1} id={titleId} className="cpop-title">It is on its way to {email.trim().toLowerCase()}.</h2>
              <p id={descId} className="cpop-sub">Type it in the code box at checkout. It takes {POPUP_PERCENT}% off a tour or an airport ride.</p>
              <div className="cpop-codebox">
                <span className="cpop-code">{code}</span>
                <button type="button" className="cpop-copy" onClick={copy}>
                  {copied ? <><Check size={16} aria-hidden /> Copied</> : <><Copy size={16} aria-hidden /> Copy</>}
                </button>
              </div>
              <span className="visually-hidden" aria-live="polite">{copied ? `${code} copied to the clipboard` : ''}</span>
              {tipsOn && (
                <p className="cpop-tips-on"><Check size={16} aria-hidden />{TIPS_ON_LINE}</p>
              )}
              {place === 'home' ? (
                <Link href="/explore" className="cpop-cta" onClick={onClose}>Choose a tour</Link>
              ) : (
                <button type="button" className="cpop-cta" onClick={onClose}>Keep browsing</button>
              )}
              <p className="cpop-trust">Not in your inbox in a minute? Check the promotions or spam folder.</p>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

function safeUuid(): string | undefined {
  try {
    return crypto.randomUUID()
  } catch {
    return `lead-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  }
}
