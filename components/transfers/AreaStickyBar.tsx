'use client'

import { useEffect, useState } from 'react'
import Arrow from '@/components/ui/Arrow'

/**
 * Phones only (CSS hides it from 900px): a bar at the foot of the screen that brings the area page's one action back
 * once its button has scrolled away (Sentinel, Dec 12 2026, on a 5,200px phone page with one action at the top). It
 * appears only while the hero's button is off screen and neither the hotel list (where it leads) nor the page's
 * closing links are on screen, so it never doubles an action in view or covers the end of the page: from those links
 * on it stays away. Until Dec 17 2026 it came back once their heading had scrolled past, and sat over the footer's
 * Privacy Policy, Terms and Cookie Preferences, which no phone could then reach. Its arrow points the way the list is.
 * It is not shown until the observers have run, so a guest without JavaScript never meets a bar that cannot react.
 * Styles: .town-bar in app/globals.css.
 */
export default function AreaStickyBar({ label, from, action }: {
  label: string
  from: string
  /** The page's one action: its hotel list, or the ride's own page where the area is one place. */
  action: { label: string; href: string }
}) {
  const inPage = action.href.startsWith('#')
  const [show, setShow] = useState(false)
  const [listAbove, setListAbove] = useState(false)
  useEffect(() => {
    const cta = document.getElementById('town-cta')
    const hotels = document.getElementById('hotels')
    const end = document.getElementById('town-others-h')
    if (!cta || !hotels || !end || typeof IntersectionObserver === 'undefined') return
    const seen = new Map<Element, boolean>([[cta, true], [hotels, false], [end, false]])
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        // On screen or already scrolled past: the end of the page is reached either way.
        seen.set(e.target, e.isIntersecting || (e.target === end && e.boundingClientRect.top < 0))
        if (e.target === hotels) setListAbove(!e.isIntersecting && e.boundingClientRect.top < 0)
      }
      setShow(!seen.get(cta) && !seen.get(hotels) && !seen.get(end))
    })
    io.observe(cta)
    io.observe(hotels)
    io.observe(end)
    return () => io.disconnect()
  }, [])
  return (
    <div className="town-bar" data-show={show ? 'true' : undefined} aria-hidden={show ? undefined : true}>
      <p className="town-bar-text">
        <span className="town-bar-label">{label}</span>{' '}
        <span className="town-bar-from">{from}</span>
      </p>
      <a href={action.href} className="town-bar-cta" tabIndex={show ? undefined : -1}>
        {action.label}
        <Arrow dir={!inPage ? 'right' : listAbove ? 'up' : 'down'} />
      </a>
    </div>
  )
}
