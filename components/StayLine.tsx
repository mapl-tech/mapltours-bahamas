'use client'

import { isZonePriced, tourPrice, zonesSold, type Experience } from '@/lib/experiences'
import { AREA_TOWN, elsewhereHref, onlyZone, stayingLine, useAreaAsk } from '@/lib/stay-area'
import { TOUR_ZONE_LABEL } from '@/lib/tour-zones'
import { useStayZone } from '@/lib/use-stay-zone'
import { useI18n } from '@/lib/i18n'
import { CONTACT_EMAIL } from '@/lib/region'

/**
 * Under the price of a tour priced by where we pick the guest up: which area
 * the price is for, with Change, or, before the guest has said, a way to see
 * their own price. Both open the "Where are you staying?" sheet without
 * adding anything. Nothing for a tour with one price everywhere.
 *
 * While one area sells every tour (lib/stay-area onlyZone) there is nothing to
 * change: the line says where we pick up, and "Staying elsewhere?" writes to
 * us for a price, the one thing the sheet offered such a guest.
 */
export default function StayLine({ exp, tone }: { exp: Experience; tone: 'dark' | 'light' }) {
  const zone = useStayZone()
  const open = useAreaAsk((s) => s.open)
  const { t, formatPrice } = useI18n()
  if (!isZonePriced(exp.pricing)) return null
  // Before the guest has said: the honest range, both ends (the headline's
  // "From" is the cheapest area), each the price for the party the unit names.
  const prices = zonesSold(exp.pricing).map((z) => tourPrice(exp.pricing, 1, z))
  const low = Math.min(...prices)
  const high = Math.max(...prices)
  // Sold from one region only: where it picks up, and a way for a guest staying elsewhere to check.
  const only = zonesSold(exp.pricing).length === 1 ? zonesSold(exp.pricing)[0] : null
  // Kept from the reel under it, as its other buttons are.
  const ask = (e: React.MouseEvent) => { e.stopPropagation(); open({ exp, from: 'change', then: null }) }
  const one = onlyZone()
  if (one && only === one) {
    return (
      <p className="stay-line dot-row" style={{ color: tone === 'dark' ? 'rgba(255,255,255,0.88)' : 'var(--text-secondary)' }}>
        <span>{t('Hotel pickup in {area}').replace('{area}', TOUR_ZONE_LABEL[one])}</span>
        <a
          className="stay-line-btn"
          href={elsewhereHref(exp.title, one)}
          onClick={(e) => e.stopPropagation()}
          aria-label={`${t('Staying elsewhere? Email')} ${CONTACT_EMAIL} ${t('for a price.')}`}
        >
          {t('Staying elsewhere?')}
        </a>
      </p>
    )
  }
  return (
    <p className="stay-line dot-row" style={{ color: tone === 'dark' ? 'rgba(255,255,255,0.88)' : 'var(--text-secondary)' }}>
      {zone ? (
        <>
          <span>{t(stayingLine(zone))}</span>
          <button type="button" className="stay-line-btn" onClick={ask} aria-label={`${t('Change')} ${t('where you are staying')} (${AREA_TOWN[zone]})`}>
            {t('Change')}
          </button>
        </>
      ) : only ? (
        <>
          <span>{t('Hotel pickup in {area}').replace('{area}', TOUR_ZONE_LABEL[only])}</span>
          <button type="button" className="stay-line-btn" onClick={ask} aria-label={`${t('Staying elsewhere?')}: ${t('choose where you are staying')}`}>
            {t('Staying elsewhere?')}
          </button>
        </>
      ) : (
        <>
          <span>{high > low ? `${formatPrice(low)} ${t('to')} ${formatPrice(high)} ${t('by where you stay')}` : t('Price by where you stay')}</span>
          <button type="button" className="stay-line-btn" onClick={ask} aria-label={`${t('See your price')}: ${t('choose where you are staying')}`}>
            {t('See your price')}
          </button>
        </>
      )}
    </p>
  )
}
