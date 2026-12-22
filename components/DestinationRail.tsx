'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useI18n } from '@/lib/i18n'
import { arrowStep, restingPlace, tileAtEdge } from '@/lib/loop-row'

/** A place our tours go: its search on /explore, a photo taken there and how many tours that search finds (lib/popular-places). */
export interface RailPlace {
  name: string
  href: string
  image: string
  imagePosition: string
  tours: number
}

/**
 * The width each photo is drawn at, not the tile's (globals.css .dest-rail --dest-w): a 16:9 photo covering a 3:4 tile
 * is as wide as the tile is tall times 16/9, so 474px across a phone's 200px tile, 664px across the 280px one and 711px
 * across the 300px one.
 */
const SIZES = '(min-width: 1536px) 711px, (min-width: 768px) 664px, 474px'

/** Copies of the list either side of the real one: room for the longest fling between two rests. */
const COPIES = 3

/** How long after the last scroll event the row counts as at rest (ms): then it is moved back by whole lists. */
const REST_MS = 140

/** Before the browser paints, where it has one: the row is placed before anyone sees the copies arrive. */
const useBeforePaint = typeof window === 'undefined' ? useEffect : useLayoutEffect

/**
 * The home page's Popular destinations: Nassau, then the places our tours go (lib/popular-places; owner, Dec 20 2026:
 * "Popular destinations needs to be of tours and only city", then choosing the city and where its tours go), each with
 * a photo taken there and how many tours go there, opening those tours on /explore.
 *
 * A row that never ends, at every width (owner, Dec 20 2026: "Popular destinations can infinite scroll"):
 *   - The server sends the list once, so a reader without script, a search engine and a screen reader meet each place
 *     once. Live in the browser, the same list is drawn three more times either side, hidden from screen readers and
 *     out of the Tab order, and the row opens on the real list, the most asked for at the heading's edge.
 *   - Whole lists look alike, so once the row comes to rest with the real list out of view it is moved back by whole
 *     lists, which changes nothing on screen: a swipe, a trackpad or the arrows go on round in either direction.
 *     Never under a finger, and never while a tile has focus, so nothing a guest is touching or reading is moved.
 *   - Previous and Next move one tile and land it square, never disabled; snap points line a swipe up the same way.
 *   - Nothing moves on its own, so there is nothing to pause (the Jamaica site's looping row loads still too, by the
 *     owner's word). Where every tile fits, the copies and the buttons go away.
 */
export default function DestinationRail({ places }: { places: RailPlace[] }) {
  const { t } = useI18n()
  const countLabel = (n: number) => (n === 1 ? t('1 tour') : t('{n} tours').replace('{n}', String(n)))
  const titleId = useId()
  const sectionRef = useRef<HTMLElement>(null)
  const trackRef = useRef<HTMLDivElement>(null)
  const realRef = useRef<HTMLUListElement>(null)
  /** Where the row shows the real list from its start (scrollLeft), one list with its gap, one tile with its gap. */
  const geo = useRef({ home: 0, width: 0, pitch: 0 })
  /** Where an arrow's scroll is heading, until the row comes to rest. */
  const aim = useRef<number | null>(null)
  /** Where the single list stood when the copies arrived, so the row comes back to it. */
  const startAt = useRef(0)
  /**
   * The tile at the heading's edge when the row last came to rest, or where an arrow sends it: kept so a change of
   * width shows the same tile. Read from the row on a resize it would be wrong, since the browser re-snaps the row to
   * the new widths before the resize is reported, and the old widths would count a different tile.
   */
  const atEdge = useRef(0)
  const touching = useRef(false)
  const focused = useRef(false)
  /** Looks again once a finger lifts or focus leaves: a row held still under a finger fired its last scroll while held. */
  const restLater = useRef<() => void>(() => {})
  const loopingRef = useRef(false)
  const [looping, setLooping] = useState(false)
  const [fits, setFits] = useState(false)
  // Every photo as the row comes near, not one by one as each slides in: the browser does not look ahead inside a
  // sideways row, so a tile arrived blank and filled a moment later (the rides page's area cards, the same way).
  const [near, setNear] = useState(false)

  const measure = useCallback(() => {
    const track = trackRef.current
    const real = realRef.current
    const next = real?.nextElementSibling as HTMLElement | null
    const tiles = real?.children
    if (!track || !real || !next || !tiles || tiles.length === 0) return
    const first = tiles[0] as HTMLElement
    geo.current = {
      home: real.offsetLeft - (parseFloat(getComputedStyle(track).paddingLeft) || 0),
      width: next.offsetLeft - real.offsetLeft,
      pitch: tiles.length > 1 ? (tiles[1] as HTMLElement).offsetLeft - first.offsetLeft : next.offsetLeft - real.offsetLeft,
    }
  }, [])

  // The copies, once the page is live and only where the list does not fit; and on any change of width, the same tile
  // kept at the heading's edge. Only a change of width: a phone resizes the page whenever its address bar slides away.
  useEffect(() => {
    const track = trackRef.current
    const real = realRef.current
    if (!track || !real) return
    let width = -1
    const decide = () => {
      if (track.clientWidth === width) return
      width = track.clientWidth
      const style = getComputedStyle(track)
      const room = track.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0)
      const whole = real.offsetWidth <= room + 1
      setFits(whole)
      if (whole) {
        loopingRef.current = false
        setLooping(false)
        return
      }
      if (!loopingRef.current) {
        startAt.current = track.scrollLeft
        loopingRef.current = true
        setLooping(true)
        return
      }
      measure()
      aim.current = null
      track.scrollLeft = geo.current.home + atEdge.current * geo.current.pitch
    }
    const resized = new ResizeObserver(decide)
    resized.observe(track)
    return () => resized.disconnect()
  }, [measure])

  useBeforePaint(() => {
    const track = trackRef.current
    if (!track || !looping) return
    measure()
    track.scrollLeft = geo.current.home + startAt.current
    atEdge.current = tileAtEdge(track.scrollLeft, geo.current.home, geo.current.pitch, places.length)
  }, [looping, measure, places.length])

  // At rest with the real list out of view, the row is moved back by whole lists: the same picture.
  useEffect(() => {
    const track = trackRef.current
    if (!track || !looping) return
    let timer = 0
    const settle = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        aim.current = null
        if (touching.current || focused.current) return
        const { home, width, pitch } = geo.current
        const x = restingPlace(track.scrollLeft, home, width, track.clientWidth)
        if (x !== track.scrollLeft) track.scrollLeft = x
        atEdge.current = tileAtEdge(x, home, pitch, places.length)
      }, REST_MS)
    }
    restLater.current = settle
    track.addEventListener('scroll', settle, { passive: true })
    return () => {
      window.clearTimeout(timer)
      restLater.current = () => {}
      track.removeEventListener('scroll', settle)
    }
  }, [looping, places.length])

  useEffect(() => {
    const el = sectionRef.current
    if (!el) return
    if (typeof IntersectionObserver === 'undefined') { setNear(true); return }
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setNear(true); io.disconnect() } }, { rootMargin: '600px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  if (!places.length) return null

  const step = (dir: 1 | -1) => {
    const track = trackRef.current
    const { home, width, pitch } = geo.current
    if (!track) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const behavior = reduce ? 'auto' : 'smooth'
    if (!looping || !pitch) {
      const first = realRef.current?.firstElementChild as HTMLElement | null
      const gap = parseFloat(getComputedStyle(realRef.current ?? track).columnGap) || 0
      if (first) track.scrollBy({ left: dir * (first.offsetWidth + gap), behavior })
      return
    }
    const { from, to } = arrowStep(track.scrollLeft, aim.current, home, width, pitch, dir)
    if (from !== track.scrollLeft) track.scrollLeft = from
    aim.current = to
    atEdge.current = tileAtEdge(to, home, pitch, places.length)
    track.scrollTo({ left: to, behavior })
  }

  const tile = (c: RailPlace, copy: boolean) => (
    <li key={c.name} className="dest-rail__item">
      <Link
        href={c.href}
        prefetch={false}
        className="dest-card"
        tabIndex={copy ? -1 : undefined}
        // A click on a copy still opens the place, but never leaves focus in the part screen readers are told to skip.
        onMouseDown={copy ? (e) => e.preventDefault() : undefined}
      >
        {copy && !near ? null : (
          <Image src={c.image} alt="" fill sizes={SIZES} loading={near ? 'eager' : 'lazy'} style={{ objectFit: 'cover', objectPosition: c.imagePosition }} />
        )}
        <span className="dest-card__text">
          <span className="dest-card__name">{c.name}</span>
          <span className="dest-card__count">{countLabel(c.tours)}</span>
        </span>
      </Link>
    </li>
  )
  const copies = (side: string) =>
    looping
      ? Array.from({ length: COPIES }, (_, i) => (
          <ul key={`${side}-${i}`} className="dest-rail__list" aria-hidden="true">
            {places.map((c) => tile(c, true))}
          </ul>
        ))
      : null

  return (
    <section ref={sectionRef} className="section-y dest-rail reveal" aria-labelledby={titleId}>
      <div className="container dest-rail__head">
        <h2 id={titleId} className="text-label dest-rail__title">{t('Popular destinations')}</h2>
        <div className="dest-rail__controls" hidden={fits}>
          <button type="button" className="dest-rail__btn" aria-label={t('Previous destination')} onClick={() => step(-1)}>
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
          <button type="button" className="dest-rail__btn dest-rail__btn--next" aria-label={t('Next destination')} onClick={() => step(1)}>
            <ChevronRight size={20} aria-hidden="true" />
          </button>
        </div>
      </div>
      <div
        ref={trackRef}
        className="dest-rail__track"
        onTouchStart={() => { touching.current = true; aim.current = null }}
        onTouchEnd={() => { touching.current = false; restLater.current() }}
        onTouchCancel={() => { touching.current = false; restLater.current() }}
        // A sideways wheel or trackpad has taken over from the arrows; scrolling the page over the row has not.
        onWheel={(e) => { if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) aim.current = null }}
        onFocus={() => { focused.current = true }}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) { focused.current = false; restLater.current() } }}
      >
        {copies('before')}
        <ul ref={realRef} className="dest-rail__list">
          {places.map((c) => tile(c, false))}
        </ul>
        {copies('after')}
      </div>
    </section>
  )
}
