'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useI18n } from '@/lib/i18n'

/** A part of the island we drive to: its page, its photo and its lowest one-way fare (app/page.tsx). */
export interface RailPlace {
  name: string
  href: string
  image: string
  imagePosition: string
  fromUsd: number
}

/** The photo's width at each layout (globals.css .dest-rail): the carousel's tile, then its share of a row of up to four. */
const sizesFor = (n: number) => `(min-width: 1024px) ${Math.round(100 / Math.min(4, Math.max(1, n))) + 1}vw, (min-width: 768px) 380px, 360px`

/**
 * The home page's Popular destinations: the parts of the island we drive to, most asked for first
 * (lib/transfer-area-list), each with a photo taken there, its airport fare and its own page.
 *
 * Each place is one tile, once (owner, of the sister site: "only make it in to a carousel on tablet and mobile"):
 *   - below 1024px a carousel the guest swipes (native scrolling with snap points, so a finger, a trackpad, the
 *     keyboard and a screen reader all move it the usual way), with Previous and Next buttons that move one tile and
 *     are disabled at each end (and hidden where every tile already fits);
 *   - from 1024px the tiles stand in rows of up to four, with no buttons.
 * Nothing moves on its own, so there is nothing to pause.
 */
export default function DestinationRail({ places }: { places: RailPlace[] }) {
  const { t, formatPrice } = useI18n()
  const titleId = useId()
  const listRef = useRef<HTMLUListElement>(null)
  const [atStart, setAtStart] = useState(true)
  const [atEnd, setAtEnd] = useState(false)

  const update = useCallback(() => {
    const el = listRef.current
    if (!el) return
    const max = el.scrollWidth - el.clientWidth
    setAtStart(el.scrollLeft <= 1)
    setAtEnd(max <= 1 || el.scrollLeft >= max - 1)
  }, [])

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    update()
    el.addEventListener('scroll', update, { passive: true })
    const resized = new ResizeObserver(update)
    resized.observe(el)
    return () => {
      el.removeEventListener('scroll', update)
      resized.disconnect()
    }
  }, [update])

  if (!places.length) return null

  const step = (dir: 1 | -1) => {
    const el = listRef.current
    const first = el?.firstElementChild as HTMLElement | null
    if (!el || !first) return
    const gap = parseFloat(getComputedStyle(el).columnGap) || 0
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollBy({ left: dir * (first.offsetWidth + gap), behavior: reduce ? 'auto' : 'smooth' })
  }

  return (
    <section className="section-y dest-rail reveal" aria-labelledby={titleId} data-count={places.length} style={{ '--dest-n': Math.min(4, places.length) } as CSSProperties}>
      <div className="container dest-rail__head">
        <h2 id={titleId} className="text-label dest-rail__title">{t('Popular destinations')}</h2>
        <div className="dest-rail__controls" hidden={atStart && atEnd}>
          <button type="button" className="dest-rail__btn" aria-label={t('Previous destination')} disabled={atStart} onClick={() => step(-1)}>
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
          <button type="button" className="dest-rail__btn dest-rail__btn--next" aria-label={t('Next destination')} disabled={atEnd} onClick={() => step(1)}>
            <ChevronRight size={20} aria-hidden="true" />
          </button>
        </div>
      </div>
      <ul ref={listRef} className="dest-rail__list">
        {places.map((c) => (
          <li key={c.name} className="dest-rail__item">
            <Link href={c.href} prefetch={false} className="dest-card">
              <Image src={c.image} alt="" fill sizes={sizesFor(places.length)} style={{ objectFit: 'cover', objectPosition: c.imagePosition }} />
              <span className="dest-card__text">
                <span className="dest-card__name">{c.name}</span>
                <span className="dest-card__count">{t('Airport ride from {price}').replace('{price}', formatPrice(c.fromUsd))}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}
