'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, MapPin, UtensilsCrossed, ArrowUpRight } from 'lucide-react'
import { RESTAURANTS, LUNCH_TOUR_IDS, directionsHref } from '@/lib/restaurants'
import { experiences, getSlug, type Experience } from '@/lib/experiences'
import { isTourPaused } from '@/lib/tour-pause'
import { useI18n } from '@/lib/i18n'
import InView from './InView'
import Arrow from '@/components/ui/Arrow'

/**
 * "A Taste of Nassau": the restaurants we recommend (lib/restaurants), as the Jamaica site's "A Taste of Jamaica"
 * (owner, Dec 20 2026), without its free food stops: nothing here is booked, and each card's one action is
 * directions in Google Maps, in a new tab. Under the cards, the two tours with time for a meal.
 *
 * On the dark ground between Popular destinations and Private tours, which took the light ground (owner, Dec 21 2026:
 * "place A Taste of Nassau before experiences on the home page and switch the background images"; app/globals.css
 * .taste). A row that scrolls sideways with snap points as Popular destinations does, with that rail's buttons in
 * their colours for the dark, which go where every card already fits. Draws nothing while the list is empty.
 */
export default function TasteOfNassau() {
  // The hooks live in TasteRail, so none is called conditionally.
  if (RESTAURANTS.length === 0) return null
  return <TasteRail />
}

function TasteRail() {
  const { t } = useI18n()
  const trackRef = useRef<HTMLUListElement>(null)
  const [fits, setFits] = useState(false)
  useEffect(() => {
    const el = trackRef.current
    if (!el) return
    const measure = () => setFits(el.scrollWidth <= el.clientWidth + 1)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  /** One card along, or back; at once for a reader who asks for less motion. */
  const step = (dir: -1 | 1) => {
    const el = trackRef.current
    if (!el) return
    const card = el.querySelector('li')
    const gap = parseFloat(getComputedStyle(el).columnGap) || 16
    const by = card ? card.getBoundingClientRect().width + gap : 320
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    el.scrollBy({ left: dir * by, behavior: still ? 'auto' : 'smooth' })
  }
  const lunchTours = LUNCH_TOUR_IDS
    .map((id) => experiences.find((e) => e.id === id))
    .filter((e): e is Experience => !!e && !isTourPaused(e.id))

  return (
    <section className="section-y taste reveal" aria-labelledby="taste-title">
      <div className="container taste__head">
        <div>
          <p className="taste__eyebrow"><UtensilsCrossed size={15} aria-hidden="true" />{t('Food & Culture')}</p>
          <h2 id="taste-title" className="taste__title">{t('A Taste of Nassau')}</h2>
          <p className="taste__lead">{t('Where Nassau eats: conch salad made in front of you, cracked conch with peas and rice, and guava duff for after.')}</p>
        </div>
        <div className="dest-rail__controls" hidden={fits}>
          <button type="button" className="dest-rail__btn" aria-label={t('Previous restaurant')} onClick={() => step(-1)}>
            <ChevronLeft size={20} aria-hidden="true" />
          </button>
          <button type="button" className="dest-rail__btn dest-rail__btn--next" aria-label={t('Next restaurant')} onClick={() => step(1)}>
            <ChevronRight size={20} aria-hidden="true" />
          </button>
        </div>
      </div>

      <ul ref={trackRef} className="taste__track">
        {RESTAURANTS.map((r) => (
          <li key={r.name} className="taste__item">
            <article className="taste-card">
              <div className="taste-card__photo">
                <InView>
                  <Image src={r.image} alt={r.imageAlt} fill sizes="(max-width: 767px) 82vw, 320px" style={{ objectFit: 'cover' }} />
                </InView>
                <span className="taste-card__area"><MapPin size={13} aria-hidden="true" />{r.area}</span>
              </div>
              <div className="taste-card__body">
                <h3 className="taste-card__name">{r.name}</h3>
                <p className="taste-card__dish">{r.knownFor}</p>
                <p className="taste-card__text">{r.description}</p>
                <a className="taste-card__link" href={directionsHref(r)} target="_blank" rel="noopener noreferrer">
                  {t('Directions')}
                  <span className="visually-hidden">{`: ${r.name}, Google Maps`}</span>
                  <ArrowUpRight size={15} aria-hidden="true" />
                </a>
              </div>
            </article>
          </li>
        ))}
      </ul>

      <div className="container taste__foot">
        <p>
          {t('Meals are paid at the restaurant, never in a tour price.')}
          {lunchTours.length ? ` ${t(lunchTours.length > 1 ? 'These tours have time for lunch:' : 'This tour has time for lunch:')}` : ''}
        </p>
        {lunchTours.map((exp) => (
          <Link key={exp.id} href={`/experience/${getSlug(exp)}`} className="taste__tour">
            {t(exp.title)}<Arrow />
          </Link>
        ))}
      </div>
    </section>
  )
}
