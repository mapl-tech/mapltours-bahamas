'use client'

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import Arrow from '@/components/ui/Arrow'
import { PARTNER_LISTING, PARTNER_RATING, PARTNER_REVIEWS, type PartnerReview } from '@/lib/partner-reviews'

/**
 * Our local team's reviews, on /transfers and every hotel page under the quote card and its trust strip, and on
 * the area pages under their hotels: proof beside the decision, not at the foot of the page.
 *
 * A dark band in the site's own colours (the owner's wish for the sister site, Dec 12 2026, sending a dark
 * testimonials carousel: "We can do something similar to this big branded for site"). Not drawn here until the
 * local team has reviews to show (lib/partner-reviews). Built from Sentinel's notes on that kind of carousel and on reviews beside a booking:
 *   - the rating is the headline's proof, a 5.0 between laurels, said in words to a screen reader, with the listing's
 *     count of reviews where it has been read; with no score (PARTNER_RATING null), the line says only whose reviews
 *     these are, with no number;
 *   - the phrase a skimmer should catch is set heavier, the words unchanged (`highlight` in lib/partner-reviews);
 *   - a review runs to five lines, so the cards share the height of a typical review rather than the longest; where
 *     the browser finds more (measured, never guessed from its length), "Read more" opens it in place, and only that
 *     card grows (owner, Dec 12 2026: "When you click read more, I want that one card to get taller not every
 *     card"); it closes again once it is scrolled out of view;
 *   - the cards ask for nothing, so the band ends on the page's own booking action (`action`), except where a sticky
 *     booking bar already offers it (CSS, by page: .rv--xfer, .rv--area);
 *   - nothing moves on its own; arrows (side by side with the cards on a desktop, under them on a phone or tablet,
 *     never hidden) move one card and wrap from the last to the first, a swipe or the keyboard scrolls, a line shows
 *     how far through the guest is, and the count is spoken politely after a move;
 *   - no card holds a control, so no hidden or half-seen card can take focus.
 *
 * Words: lib/partner-reviews (each quote word for word from the listing; the rating said as the team's, not the
 * site's). Styles: the .rv block in app/globals.css.
 */

/** What the band's own button does: books the fare on the card, or goes back up to where the fare is. */
export interface ReviewAction {
  label: string
  /** One line under the button: what it books, or the cancellation terms. */
  note?: string
  href?: string
  onClick?: () => void
  /** Up the page to the fare, or on to the booking. */
  arrow?: 'up' | 'right'
}

const Star = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false">
    <path fill="currentColor" d="M12 2.6l2.8 6 6.5.7-4.9 4.4 1.4 6.5L12 16.9l-5.8 3.3 1.4-6.5-4.9-4.4 6.5-.7z" />
  </svg>
)

/* A laurel branch, drawn for this band: a stem curving up and out, leaves in pairs along it, each turned from the
   stem's own tangent (length, half-width, x, y, turn), the outer leaf the longer. The right branch is its mirror. */
const LEAVES: [number, number, number, number, number][] = [
  [17, 3.5, 30.1, 84.66, -89.83], [13, 2.9, 30.1, 84.66, 4.17],
  [15.98, 3.29, 23.52, 73.91, -80.94], [12.22, 2.73, 23.52, 73.91, 13.06],
  [14.96, 3.08, 18.9, 62.62, -71.46], [11.44, 2.55, 18.9, 62.62, 22.54],
  [13.94, 2.87, 16.24, 50.77, -61.89], [10.66, 2.38, 16.24, 50.77, 32.11],
  [12.92, 2.66, 15.54, 38.38, -52.73], [9.88, 2.2, 15.54, 38.38, 41.27],
  [11.9, 2.45, 16.8, 25.44, -44.38], [9.1, 2.03, 16.8, 25.44, 49.62],
  [14, 3.2, 22, 10, 19.8],
]
const n2 = (v: number) => Math.round(v * 100) / 100
const leaf = (l: number, w: number) =>
  `M0 0C${w} ${n2(-l * 0.3)} ${w} ${n2(-l * 0.75)} 0 ${-l}C${-w} ${n2(-l * 0.75)} ${-w} ${n2(-l * 0.3)} 0 0Z`

function Laurel({ side }: { side: 'left' | 'right' }) {
  return (
    <svg className={`rv-laurel rv-laurel--${side}`} viewBox="0 0 44 96" aria-hidden="true" focusable="false">
      <path d="M36 92Q4 56 22 6" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
      <g fill="currentColor">
        {LEAVES.map(([l, w, x, y, turn]) => (
          <path key={`${x} ${y} ${turn}`} d={leaf(l, w)} transform={`translate(${x} ${y}) rotate(${turn})`} />
        ))}
      </g>
    </svg>
  )
}

const QuoteMark = () => (
  <svg className="rv-mark" viewBox="0 0 40 30" aria-hidden="true" focusable="false">
    <path
      fill="currentColor"
      d="M0 30V18.5C0 8.6 5.2 2.4 15.2 0l1.7 4.4C11.7 6.1 9 9.3 8.6 14H17v16H0zm23 0V18.5C23 8.6 28.2 2.4 38.2 0l1.7 4.4c-5.2 1.7-7.9 4.9-8.3 9.6H40v16H23z"
    />
  </svg>
)

const Chevron = ({ dir }: { dir: 'left' | 'right' }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={dir === 'left' ? 'm14.5 6-6 6 6 6' : 'm9.5 6 6 6-6 6'} />
  </svg>
)

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

// Before paint in the browser, a plain effect on the server (where there is nothing to measure).
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

/** The review's own words, with the phrase that sells set heavier: only the weight changes. */
function Words({ r }: { r: PartnerReview }) {
  const at = r.highlight ? r.quote.indexOf(r.highlight) : -1
  if (!r.highlight || at < 0) return <>{r.quote}</>
  return (
    <>
      {r.quote.slice(0, at)}
      <strong>{r.highlight}</strong>
      {r.quote.slice(at + r.highlight.length)}
    </>
  )
}

function Card({ r, id, cut, open, inView, onToggle }: {
  r: PartnerReview
  id: string
  cut: boolean
  open: boolean
  /** On screen: only then is its "Read more" a Tab stop, so Tab goes from the cards in view on to the Next arrow. */
  inView: boolean
  onToggle: () => void
}) {
  const liRef = useRef<HTMLLIElement>(null)
  const fromHeight = useRef<number | null>(null)
  // Opened or closed by the guest: the card grows (or shrinks) over 220ms from the height it had, so the change reads
  // as a reveal, not a jump. Instant under reduced motion, and when it closes by itself out of view.
  useBeforePaint(() => {
    const li = liRef.current
    const from = fromHeight.current
    fromHeight.current = null
    if (!li || from == null || reducedMotion()) return
    const to = li.offsetHeight
    if (from !== to) li.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 220, easing: 'cubic-bezier(0.2, 0, 0, 1)' })
  }, [open])
  const toggle = () => {
    fromHeight.current = liRef.current?.offsetHeight ?? null
    onToggle()
  }
  return (
    <li ref={liRef} className="rv-card" data-open={open ? 'true' : undefined}>
      <figure className="rv-figure">
        <QuoteMark />
        <div className="rv-body">
          <blockquote className="rv-quote">
            <p id={id}><Words r={r} /></p>
          </blockquote>
          {cut || open ? (
            <button type="button" className="rv-more" aria-expanded={open} aria-controls={id} tabIndex={inView ? undefined : -1} onClick={toggle}>
              {open ? 'Show less' : 'Read more'}
              <span className="visually-hidden"> of {r.name}&rsquo;s review</span>
            </button>
          ) : null}
        </div>
        <figcaption className="rv-who">
          <span className="rv-avatar" aria-hidden="true">{r.name.charAt(0)}</span>
          <span className="rv-id">
            <span className="rv-name">{r.name}</span>
            <span className="rv-src">{r.translated ? `${PARTNER_LISTING?.site} review, translated from ${r.translated}` : `${PARTNER_LISTING?.site} review`}</span>
          </span>
        </figcaption>
      </figure>
    </li>
  )
}


const N = PARTNER_REVIEWS.length

/** One card's width and the gap after it, read from the page: the rail's widths are CSS's, never typed here. */
function geometry(el: HTMLUListElement) {
  const card = el.firstElementChild as HTMLElement | null
  const cs = getComputedStyle(el)
  const gap = parseFloat(cs.columnGap) || 0
  const room = el.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0)
  const step = card ? card.offsetWidth + gap : 1
  return { step, shown: Math.max(1, Math.min(N, Math.floor((room + gap + 1) / step))), max: el.scrollWidth - el.clientWidth }
}

interface BandProps {
  headingId?: string
  className?: string
  action?: ReviewAction
}

/** The band, or nothing while there are no reviews to show, or no listing to say they are from (lib/partner-reviews). */
export default function ReviewCarousel(props: BandProps) {
  return PARTNER_REVIEWS.length && PARTNER_LISTING ? <ReviewBand {...props} listing={PARTNER_LISTING} rating={PARTNER_RATING} /> : null
}

function ReviewBand({ headingId = 'rv-h', className = '', action, listing, rating }: BandProps & { listing: NonNullable<typeof PARTNER_LISTING>; rating: typeof PARTNER_RATING }) {
  const railId = useId()
  const railRef = useRef<HTMLUListElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLSpanElement>(null)
  const settle = useRef<number | undefined>(undefined)
  const frame = useRef<number | undefined>(undefined)
  // Which cards are in view: the first, and how many fit. Until measured, the first card alone.
  const [view, setView] = useState({ first: 0, shown: 1 })
  const [spoken, setSpoken] = useState('')
  // Which reviews run past their five lines at this width (measured), and which the guest has opened.
  const [cut, setCut] = useState<boolean[]>([])
  const [open, setOpen] = useState<boolean[]>([])

  const paintThumb = useCallback(() => {
    const el = railRef.current
    const thumb = thumbRef.current
    if (!el || !thumb) return
    thumb.style.width = `${Math.min(1, el.clientWidth / el.scrollWidth) * 100}%`
    thumb.style.transform = `translateX(${(el.scrollLeft / el.clientWidth) * 100}%)`
  }, [])

  /**
   * Every closed card takes the height of the tallest closed one, and an open card grows on its own. Until this runs
   * the row stretches, which gives the closed cards the same height, so nothing moves when it does. On a desktop the
   * arrows stay level with the middle of the closed cards when one opens.
   */
  const sizeRow = useCallback(() => {
    const stage = stageRef.current
    const el = railRef.current
    if (!stage || !el) return
    // Measured as if every card were closed (an open one is closed for the reading and opened again at once, before
    // anything paints), so opening a review never moves the others, even when it was the tallest closed card.
    const opened = Array.from(el.querySelectorAll<HTMLElement>('.rv-card[data-open]'))
    opened.forEach((card) => card.removeAttribute('data-open'))
    stage.style.setProperty('--rv-row', 'auto')
    stage.dataset.sized = 'true'
    let row = 0
    for (const card of Array.from(el.children) as HTMLElement[]) row = Math.max(row, card.offsetHeight)
    opened.forEach((card) => card.setAttribute('data-open', 'true'))
    stage.style.setProperty('--rv-row', `${row}px`)
    const arrow = stage.querySelector<HTMLElement>('.rv-arrow')
    const top = parseFloat(getComputedStyle(el).paddingTop) || 0
    if (arrow) stage.style.setProperty('--rv-arrow-top', `${Math.round(top + row / 2 - arrow.offsetHeight / 2)}px`)
  }, [])

  const measure = useCallback((speak: boolean) => {
    const el = railRef.current
    if (!el) return
    const { step, shown, max } = geometry(el)
    const first = el.scrollLeft >= max - 2 ? N - shown : Math.max(0, Math.min(N - shown, Math.round(el.scrollLeft / step)))
    setView((v) => (v.first === first && v.shown === shown ? v : { first, shown }))
    if (speak) {
      setSpoken(shown === 1 ? `Review ${first + 1} of ${N}` : `Reviews ${first + 1} to ${first + shown} of ${N}`)
      // A review opened and then scrolled out of view closes, so the row is back to one height.
      setOpen((o) => (o.some((v, i) => v && (i < first || i >= first + shown)) ? o.map((v, i) => v && i >= first && i < first + shown) : o))
    }
    // A closed review is cut where its words run past the clamp; an open one keeps its button.
    const quotes = Array.from(el.querySelectorAll<HTMLParagraphElement>('.rv-quote p'))
    setCut((was) => {
      const now = quotes.map((q, i) => (q.closest('[data-open]') ? (was[i] ?? true) : q.scrollHeight > q.clientHeight + 1))
      return now.length === was.length && now.every((v, i) => v === was[i]) ? was : now
    })
    paintThumb()
  }, [paintThumb])

  useEffect(() => {
    const el = railRef.current
    if (!el) return
    measure(false)
    sizeRow()
    // The line count depends on the font as well as the width: measure again once the webfont is in.
    document.fonts?.ready.then(() => {
      measure(false)
      sizeRow()
    })
    // A change of width re-sizes the row; a change of height alone is a card opening or closing, which never moves
    // the closed cards' height (and must not be read mid-animation).
    let width = el.clientWidth
    const ro = new ResizeObserver(() => {
      measure(false)
      if (el.clientWidth !== width) {
        width = el.clientWidth
        sizeRow()
      }
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
      window.clearTimeout(settle.current)
      if (frame.current) cancelAnimationFrame(frame.current)
    }
  }, [measure, sizeRow])

  // A card that gains or loses its "Read more" changes the closed height: size the row again before it paints.
  useBeforePaint(() => {
    sizeRow()
  }, [cut, sizeRow])

  // The line follows the rail as it moves; the count, and what a screen reader hears, once it comes to rest.
  const onScroll = () => {
    if (frame.current) cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(paintThumb)
    window.clearTimeout(settle.current)
    settle.current = window.setTimeout(() => measure(true), 140)
  }

  /** One card on or back; from the last card on to the first, and back again, so the reviews never run out. */
  const go = (dir: 1 | -1) => {
    const el = railRef.current
    if (!el) return
    const { step, max } = geometry(el)
    const wrap = dir > 0 ? el.scrollLeft >= max - 2 : el.scrollLeft <= 2
    if (wrap) {
      const to = dir > 0 ? 0 : max
      if (reducedMotion()) {
        el.scrollTo({ left: to })
        return
      }
      // A fade across the jump, not a sprint back past every card.
      el.dataset.wrap = 'true'
      window.setTimeout(() => {
        el.scrollTo({ left: to })
        delete el.dataset.wrap
      }, 170)
      return
    }
    const index = Math.round(el.scrollLeft / step) + dir
    el.scrollTo({ left: Math.max(0, Math.min(max, index * step)), behavior: reducedMotion() ? 'auto' : 'smooth' })
  }

  const { first, shown } = view
  const count = shown === 1 ? `${first + 1} / ${N}` : `${first + 1}–${first + shown} / ${N}`

  return (
    <section className={`rv ${className}`.trim()} aria-labelledby={headingId}>
      <div className="container rv-in">
        <div className="rv-head">
          <p className="rv-eyebrow">Guest reviews</p>
          <h2 id={headingId} className="rv-title">
            Travelers highly <span className="rv-accent">recommend</span>{'\u00A0'}our local team.
          </h2>
          {rating ? (
            <p className="rv-rating">
              {/* The score between its laurels, in a box of its own so the line under it never pushes them apart. */}
              <span className="rv-seal">
                <Laurel side="left" />
                <span className="rv-score">
                  {rating.score}
                  <span className="visually-hidden"> out of 5</span>
                </span>
                <span className="rv-stars" aria-hidden="true"><Star /><Star /><Star /><Star /><Star /></span>
                <Laurel side="right" />
              </span>{' '}
              <span className="rv-rating-text">
                {rating.count ? `on ${listing.site}, ${rating.count} reviews of the team that drives you` : `${listing.site} rating of the team that drives you`}
              </span>
            </p>
          ) : (
            // No score read from the listing: whose reviews these are, and no number.
            <p className="rv-rating rv-rating--plain">
              <span className="rv-rating-text">Reviews on {listing.site} of the team that drives you, quoted word for word</span>
            </p>
          )}
        </div>

        <div className="rv-stage" ref={stageRef}>
          <button type="button" className="rv-arrow rv-arrow--prev" aria-label="Previous reviews" aria-controls={railId} onClick={() => go(-1)}>
            <Chevron dir="left" />
          </button>
          {/* Focusable and named, so the keyboard can scroll it as a swipe does. */}
          <ul id={railId} ref={railRef} className="rv-rail" tabIndex={0} aria-label={`${listing.site} reviews of our local team`} onScroll={onScroll}>
            {PARTNER_REVIEWS.map((r, i) => (
              <Card
                key={r.reviewer}
                r={r}
                id={`${railId}-${i}`}
                cut={Boolean(cut[i])}
                open={Boolean(open[i])}
                inView={i >= first && i < first + shown}
                onToggle={() => setOpen((o) => { const next = [...o]; next[i] = !o[i]; return next })}
              />
            ))}
          </ul>
          <button type="button" className="rv-arrow rv-arrow--next" aria-label="Next reviews" aria-controls={railId} onClick={() => go(1)}>
            <Chevron dir="right" />
          </button>
          <div className="rv-ctrl">
            <span className="rv-track" aria-hidden="true"><span ref={thumbRef} className="rv-thumb" /></span>
            <p className="rv-count" aria-hidden="true">{count}</p>
          </div>
        </div>
        {/* What a screen reader hears after a move: empty until the guest moves the reviews. */}
        <p className="visually-hidden" aria-live="polite" aria-atomic="true">{spoken}</p>

        {action ? (
          <div className="rv-act">
            {action.href ? (
              <a className="rv-cta" href={action.href}>
                {action.label}
                <Arrow dir={action.arrow ?? 'right'} />
              </a>
            ) : (
              <button type="button" className="rv-cta" onClick={action.onClick}>
                {action.label}
                <Arrow dir={action.arrow ?? 'right'} />
              </button>
            )}
            {action.note ? <p className="rv-act-note">{action.note}</p> : null}
          </div>
        ) : null}
      </div>
    </section>
  )
}
