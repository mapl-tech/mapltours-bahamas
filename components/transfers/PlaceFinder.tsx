'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { MapPin, Search } from 'lucide-react'
import { PLACE_MAX_DISTANCE_TEXT, distanceText, withoutCountry, type PlaceOnRide } from '@/lib/unlisted-place'
import { COUNTRY } from '@/lib/region'
import { useMovedPointer } from '@/lib/use-moved-pointer'

/**
 * "Find where you're staying": for the guest whose hotel is not on the rate
 * card. They search Google for their villa, guesthouse or address, pick it,
 * and the place is priced as the nearest hotel we price when one is within
 * 3 km (lib/unlisted-place, /api/places/quote). Otherwise, or when Google
 * cannot be reached, they are handed to the hand-priced request with what
 * they picked already filled in. Nothing here books or prices for payment:
 * the parent puts the ride in the quote card, and the checkout checks the
 * place again.
 *
 * The same combobox as the hotel boxes (PlacePicker's pp-* classes): the
 * input keeps the keyboard, arrows move the highlight, Enter picks, Escape
 * closes. Google's suggestions carry the "Google Maps" credit Google asks
 * for when there is no map on the page.
 */

type Suggestion = { placeId: string; main: string; secondary: string }

type Status =
  | { kind: 'idle' }
  | { kind: 'checking'; label: string }
  | { kind: 'too_far'; label: string; nearest: { name: string; distanceM: number } | null }
  | { kind: 'outside' }
  | { kind: 'failed'; label: string }

/** A new billing session per search: Google bills typing plus the one place picked as one. */
function newSession(): string {
  const id = globalThis.crypto?.randomUUID?.()
  return (id ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`).replace(/-/g, '').slice(0, 32)
}

export default function PlaceFinder({
  initialQuery = '',
  onPriced,
  onAskByHand,
  airport,
}: {
  /** The airport the guest flies into: the place is priced as the nearest hotel served from it. */
  airport: string
  initialQuery?: string
  /** The place priced: the parent puts the ride in the quote card. */
  onPriced: (place: PlaceOnRide) => void
  /** Price it by hand instead: the parent opens the request with this text. */
  onAskByHand: (text: string) => void
}) {
  const inputId = useId()
  const listId = useId()
  const hintId = useId()
  const [query, setQuery] = useState(initialQuery)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(0)
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const [searching, setSearching] = useState(false)
  const [searchDown, setSearchDown] = useState(false)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const session = useRef(newSession())
  const latest = useRef('')
  const wrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  // Only a mouse that moved takes the highlight: the list scrolls rows under a still one (lib/use-moved-pointer).
  const pointer = useMovedPointer()

  useEffect(() => { inputRef.current?.focus({ preventScroll: true }) }, [])

  // Suggestions for what is typed, a quarter second after the typing stops.
  // Only the answer for the text still in the box is shown.
  useEffect(() => {
    const q = query.replace(/\s+/g, ' ').trim()
    latest.current = q
    if (q.length < 2) { setSuggestions([]); setSearching(false); return }
    setSearching(true)
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch('/api/places/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q, session: session.current }),
        })
        const data = (await res.json().catch(() => ({}))) as { suggestions?: Suggestion[] }
        if (latest.current !== q) return
        if (!res.ok) { setSearchDown(true); setSuggestions([]); return }
        setSearchDown(false)
        setSuggestions(Array.isArray(data.suggestions) ? data.suggestions : [])
        setActive(0)
      } catch {
        if (latest.current === q) { setSearchDown(true); setSuggestions([]) }
      } finally {
        if (latest.current === q) setSearching(false)
      }
    }, 250)
    return () => window.clearTimeout(timer)
  }, [query])

  const pick = async (s: Suggestion) => {
    const label = s.secondary ? `${s.main}, ${withoutCountry(s.secondary)}` : s.main
    setOpen(false)
    setQuery(s.main)
    setStatus({ kind: 'checking', label })
    const sessionToken = session.current
    // The pick closes this billing session; a new search starts the next.
    session.current = newSession()
    try {
      const res = await fetch('/api/places/quote', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ placeId: s.placeId, session: sessionToken, airport }),
      })
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
      if (!res.ok) { setStatus({ kind: 'failed', label }); return }
      if (data.kind === 'priced') {
        const place = data.place as { id: string; name: string; address: string; label: string }
        const hotel = data.hotel as { id: string; name: string }
        onPriced({
          id: place.id, name: place.name, address: place.address, label: place.label,
          hotelId: hotel.id, hotelName: hotel.name, distanceM: Number(data.distanceM), token: String(data.token),
        })
        setStatus({ kind: 'idle' })
        return
      }
      if (data.kind === 'too_far') {
        const p = data.place as { label?: string } | undefined
        setStatus({ kind: 'too_far', label: p?.label || label, nearest: (data.nearest as { name: string; distanceM: number } | null) ?? null })
        return
      }
      if (data.kind === 'outside') { setStatus({ kind: 'outside' }); return }
      setStatus({ kind: 'failed', label })
    } catch {
      setStatus({ kind: 'failed', label })
    }
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (!open) { setOpen(true); return }
      setActive((i) => Math.max(0, Math.min(suggestions.length - 1, e.key === 'ArrowDown' ? i + 1 : i - 1)))
      return
    }
    if (e.key === 'Enter' && open && suggestions[active]) {
      e.preventDefault()
      void pick(suggestions[active])
      return
    }
    if (e.key === 'Escape') setOpen(false)
  }

  const typed = query.replace(/\s+/g, ' ').trim()
  // The list opens only for places to pick (or while they load). "Nothing
  // found" and "the map is down" are said in the panel, above the button that
  // answers them: as a list they lay over that button on a phone.
  const showList = open && typed.length >= 2 && !searchDown && (searching || suggestions.length > 0)
  const nothingFound = typed.length >= 2 && !searching && !searchDown && suggestions.length === 0 && status.kind === 'idle'
  const askText = status.kind === 'too_far' || status.kind === 'failed' ? status.label : typed

  // As in PlacePicker: on a phone the box sits low and the keyboard covers the
  // lower half, so the list (and Google's credit under it) opened below the
  // visible area. Scroll just enough to bring its bottom into view, again as
  // it grows and as the keyboard changes the visible area, but never so far
  // that the box slides under the site header.
  const popRef = useRef<HTMLDivElement>(null)
  const rowCount = suggestions.length
  useEffect(() => {
    if (!showList) return
    const fit = () => {
      const pop = popRef.current
      const wrap = wrapRef.current
      if (!pop || !wrap) return
      const vv = window.visualViewport
      const visibleBottom = vv ? vv.offsetTop + vv.height : window.innerHeight
      const header = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--nav-h')) || 56
      const visibleTop = Math.max(header, vv?.offsetTop ?? 0) + 8
      const overflow = pop.getBoundingClientRect().bottom + 8 - visibleBottom
      const room = wrap.getBoundingClientRect().top - visibleTop
      const by = Math.min(overflow, room)
      if (by <= 1) return
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      window.scrollBy({ top: by, behavior: reduce ? 'auto' : 'smooth' })
    }
    const raf = requestAnimationFrame(fit)
    window.visualViewport?.addEventListener('resize', fit)
    return () => {
      cancelAnimationFrame(raf)
      window.visualViewport?.removeEventListener('resize', fit)
    }
  }, [showList, rowCount, searching])

  return (
    <div className="animate-fade-up xfer-unlisted-panel pf-panel">
      <p className="pf-title">Find where you&rsquo;re staying</p>
      <p className="pf-sub" id={hintId}>
        Search for your villa, guesthouse or address. We price it as the nearest hotel on our list,
        when one is within {PLACE_MAX_DISTANCE_TEXT}.
      </p>

      <label htmlFor={inputId} className="pf-label">Villa, guesthouse or address</label>
      <div
        ref={wrapRef}
        className="pp-wrap"
        style={{ position: 'relative' }}
        onBlur={(e) => { if (!wrapRef.current?.contains(e.relatedTarget as Node | null)) setOpen(false) }}
        {...pointer.boxProps}
      >
        <div style={{ position: 'relative' }}>
          <Search size={17} aria-hidden className="pp-lead pp-lead-search" />
          <input
            ref={inputRef}
            id={inputId}
            className="field-input pp-input"
            role="combobox"
            aria-expanded={showList}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-describedby={hintId}
            aria-activedescendant={showList && suggestions[active] ? `${listId}-opt-${active}` : undefined}
            autoComplete="off"
            enterKeyHint="search"
            value={query}
            placeholder="e.g. Villa Serena, Love Beach"
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            onChange={(e) => { setQuery(e.target.value); setOpen(true); setStatus({ kind: 'idle' }) }}
            onKeyDown={onKeyDown}
          />
        </div>
        {showList && (
          <div className="pp-pop" ref={popRef}>
            <ul id={listId} role="listbox" aria-label={`Places in ${COUNTRY}`} className="pp-list" tabIndex={-1}>
              {suggestions.length === 0 && (
                <li role="presentation" className="pp-empty">Searching…</li>
              )}
              {suggestions.map((s, i) => (
                <li
                  key={s.placeId}
                  id={`${listId}-opt-${i}`}
                  role="option"
                  aria-selected={i === active}
                  // A mousemove, never mouseenter: the list scrolls the page as it appears (fit() above), and a
                  // row sliding under a still mouse counts as entered, which took the highlight from the first.
                  onMouseMove={(e) => { if (pointer.moved(e) && i !== active) setActive(i) }}
                  onMouseDown={(e) => { e.preventDefault(); void pick(s) }}
                  className={`pp-option${i === active ? ' is-active' : ''}`}
                >
                  <span className="pp-option-icon" aria-hidden><MapPin size={15} /></span>
                  <span className="pp-option-text">
                    <span className="pp-option-name">{s.main}</span>
                    {s.secondary && <span className="pp-option-hint">{s.secondary}</span>}
                  </span>
                </li>
              ))}
            </ul>
            {suggestions.length > 0 && (
              <p className="pf-attr-row"><span className="gmp-attr" translate="no">Google Maps</span></p>
            )}
          </div>
        )}
      </div>

      <div role="status" aria-live="polite" className="pf-status">
        {searchDown && status.kind === 'idle' && <p>We cannot search the map just now. Ask us for a price and we will email you a fare.</p>}
        {nothingFound && <p>Nothing found for “{typed}”. Try the street or the area, or ask us for a price.</p>}
        {status.kind === 'checking' && <p>Checking where {status.label} is…</p>}
        {status.kind === 'too_far' && (
          <p>
            {status.nearest
              ? `${status.label} is ${distanceText(status.nearest.distanceM)} from the nearest hotel we price, so we price it by hand.`
              : `We price ${status.label} by hand.`}
          </p>
        )}
        {status.kind === 'outside' && <p>That place is outside {COUNTRY}. Search for where you are staying in Nassau or on Paradise Island.</p>}
        {status.kind === 'failed' && <p>We could not check that place just now. Ask us for a price and we will email you a fare.</p>}
      </div>

      <button
        type="button"
        className={status.kind === 'too_far' || status.kind === 'failed' || searchDown ? 'btn-primary pf-ask pf-ask-primary' : 'pf-ask pf-ask-link'}
        onClick={() => onAskByHand(askText)}
      >
        {status.kind === 'too_far' || status.kind === 'failed' || searchDown ? 'Ask for a price' : 'Rather we price it by hand? Ask for a price'}
      </button>
    </div>
  )
}
