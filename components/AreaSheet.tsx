'use client'

import { useEffect, useRef } from 'react'
import { Check } from 'lucide-react'
import { useAreaAsk, shownPrice } from '@/lib/stay-area'
import { useCartStore } from '@/lib/cart'
import { priceUnitLabel, type Experience } from '@/lib/experiences'
import { pickupPhrase } from '@/lib/tour-facts'
import { TOUR_ZONES, TOUR_ZONE_LABEL, type TourZone } from '@/lib/tour-zones'
import { lockScroll } from '@/lib/scroll-lock'
import { trackTourArea } from '@/lib/analytics'
import { useI18n } from '@/lib/i18n'
import { CONTACT_EMAIL } from '@/lib/region'

/**
 * The line under the sheet's title: the tour, what its price covers and where it picks up, as its own pickup line has it
 * (lib/tour-facts pickupPhrase). "Nassau Sightseeing Tour, up to 5 people, with hotel or cruise port pickup and
 * drop-off."; the ride to the dolphins says "hotel or villa pickup", never the cruise port.
 */
export function areaSheetLine(exp: Experience, t: (s: string) => string, unit: (label: string) => string): string {
  return t('{tour}, {unit}, with {pickup} and drop-off.')
    .replace('{tour}', () => t(exp.title))
    .replace('{unit}', () => unit(priceUnitLabel(exp.pricing)))
    .replace('{pickup}', () => t(pickupPhrase(exp)))
}

/**
 * "Where are you staying?" (lib/stay-area): asked once, when a guest adds a
 * tour whose price depends on where we pick them up, or taps Change beside
 * such a price. Six areas, each with this tour's price from there, so the
 * guest picks their own number; one tap remembers the area and finishes the
 * add they started. Nothing asks on arrival and nothing uses the phone's
 * location (owner, Nov 30 2026: "I do not want it to be annoying").
 *
 * A native modal <dialog>, as the referral terms' (components/referrals/
 * TermsDialog): the page behind is inert, Escape is the platform's own, a
 * tap on the shade closes it, the page stays still under it, a sheet from
 * the bottom of a phone and a card from 640px. One instance in the layout
 * serves every surface (components/LayoutShell).
 */
export default function AreaSheet() {
  const ask = useAreaAsk((s) => s.ask)
  const close = useAreaAsk((s) => s.close)
  const current = useCartStore((s) => s.pickupZone ?? s.stayArea)
  const setStayArea = useCartStore((s) => s.setStayArea)
  const { t, unit, formatPrice } = useI18n()
  const ref = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const closeRef = useRef(close)
  closeRef.current = close
  const open = ask !== null

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) {
      opener.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
      d.showModal()
      title.current?.focus()
    } else if (!open && d.open) {
      d.close()
    }
  }, [open])

  useEffect(() => (open ? lockScroll() : undefined), [open])

  useEffect(() => {
    const d = ref.current
    if (!d) return
    const onCancel = (e: Event) => { e.preventDefault(); closeRef.current() }
    const onClosed = () => {
      const el = opener.current
      opener.current = null
      if (el && el.isConnected) el.focus({ preventScroll: true })
    }
    d.addEventListener('cancel', onCancel)
    d.addEventListener('close', onClosed)
    return () => {
      d.removeEventListener('cancel', onCancel)
      d.removeEventListener('close', onClosed)
      if (d.open) d.close()
    }
  }, [])

  const choose = (zone: TourZone) => {
    if (!ask) return
    const then = ask.then
    trackTourArea(ask.from, zone)
    setStayArea(zone)
    // Closed first, so focus is back on the button that was pressed before
    // the add changes it (lib/use-cta-swap moves focus to what replaces it).
    close()
    ref.current?.close()
    then?.(zone)
  }

  const exp = ask?.exp ?? null

  return (
    <dialog
      ref={ref}
      className="area-sheet"
      aria-labelledby="area-sheet-title"
      aria-describedby="area-sheet-sub"
      onClick={(e) => { if (e.target === ref.current) closeRef.current() }}
    >
      {/* The title shares its row with Close; the sentence under it has the
          sheet's full width, so the areas and the reassurance fit a 360x640
          phone without scrolling. */}
      <div className="area-sheet-head">
        <h2 className="area-sheet-title" id="area-sheet-title" ref={title} tabIndex={-1}>{t('Where are you staying?')}</h2>
        <button type="button" className="area-sheet-x" aria-label={t('Close')} onClick={() => closeRef.current()}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </div>
      <p className="area-sheet-sub" id="area-sheet-sub">
        {exp ? areaSheetLine(exp, t, unit) : ''}
        {/* Opened by Add to Trip: say what the tap does. */}
        {exp && ask?.then ? ` ${t('Tap your area to add it at that price.')}` : ''}
      </p>
      <ul className="area-sheet-list">
        {exp && TOUR_ZONES.map((zone) => {
          const p = shownPrice(exp, zone)
          const here = current === zone
          return (
            <li key={zone}>
              <button
                type="button"
                className="area-sheet-area"
                // Each row acts (it adds the tour, or sets the area); none
                // toggles. The guest's own area is the current one.
                aria-current={here ? 'true' : undefined}
                onClick={() => choose(zone)}
              >
                <span className="area-sheet-name">
                  {here && <Check size={16} strokeWidth={3} aria-hidden />}
                  {TOUR_ZONE_LABEL[zone]}
                  {here && <span className="visually-hidden">{` (${t('where you are staying')})`}</span>}
                </span>
                <span className={p.notSold ? 'area-sheet-price area-sheet-price--off' : 'area-sheet-price'}>
                  {p.notSold ? t('Not booked online') : formatPrice(p.amount)}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <div className="area-sheet-foot">
        <p className="area-sheet-sure">{t('Nothing is charged until you pay at checkout.')}</p>
        <p>{t('Staying elsewhere? Email')} <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> {t('for a price.')}</p>
      </div>
    </dialog>
  )
}
