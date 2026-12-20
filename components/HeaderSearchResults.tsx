'use client'

import { Car, Compass, MapPin } from 'lucide-react'
import { placeLabel, slugify } from '@/lib/experiences'
import { ZONES } from '@/lib/airport-transfers'
import { areaPath } from '@/lib/transfer-area-list'
import { areaLabel, type HeaderHits } from '@/lib/header-search'
import { useI18n } from '@/lib/i18n'

/**
 * The header search's list, one for the desktop's "Where" and the phone's search sheet (lib/header-search holds what
 * it finds). Before anything is typed, the ride areas; then tours, then rides: the area and its hotels. When nothing is
 * found it says so once and offers the two pages that hold everything, never a dead end. Every row goes to a page.
 */
export default function HeaderSearchResults({ hits, sheet = false, onGo }: {
  hits: HeaderHits
  /** The phone's full-screen list: bigger rows. */
  sheet?: boolean
  onGo: (href: string, typed?: string) => void
}) {
  const { t } = useI18n()
  const rides = !!hits.area || hits.hotels.length > 0 || hits.rides
  return (
    <div className={sheet ? 'hs hs--sheet' : 'hs'}>
      {hits.areas.length > 0 && (
        <>
          <p className="hs-title">{t('Where are you staying?')}</p>
          {hits.areas.map((a) => (
            <button key={a.slug} type="button" className="hs-row" onClick={() => onGo(areaPath(a), areaLabel(a))}>
              <span className="hs-tile" aria-hidden="true"><MapPin size={sheet ? 16 : 15} /></span>
              <span className="hs-text">
                <span className="hs-name">{areaLabel(a)}</span>
                <span className="hs-sub">{t('Airport rides and fares')}</span>
              </span>
            </button>
          ))}
        </>
      )}
      {hits.tours.length > 0 && (
        <>
          <p className="hs-title">{t('Tours')}</p>
          {hits.tours.map((exp) => (
            <button key={exp.id} type="button" className="hs-row" onClick={() => onGo(`/experience/${slugify(exp.title)}`)}>
              <span className="hs-tile" aria-hidden="true"><Compass size={sheet ? 16 : 15} /></span>
              <span className="hs-text">
                <span className="hs-name">{t(exp.title)}</span>
                <span className="hs-sub">{t('Tour')} · {placeLabel(exp)}</span>
              </span>
            </button>
          ))}
        </>
      )}
      {rides && (
        <>
          <p className="hs-title">{t('Resorts · airport transfers')}</p>
          {hits.area && (
            <button type="button" className="hs-row" onClick={() => onGo(areaPath(hits.area!), areaLabel(hits.area!))}>
              <span className="hs-tile hs-tile--ride" aria-hidden="true"><Car size={sheet ? 16 : 15} /></span>
              <span className="hs-text">
                <span className="hs-name">{areaLabel(hits.area)}</span>
                <span className="hs-sub">{t('Every hotel and its fare')}</span>
              </span>
            </button>
          )}
          {hits.hotels.map((d) => (
            <button key={d.id} type="button" className="hs-row" onClick={() => onGo(`/transfers?to=${d.id}`, d.name)}>
              <span className="hs-tile hs-tile--ride" aria-hidden="true"><Car size={sheet ? 16 : 15} /></span>
              <span className="hs-text">
                <span className="hs-name">{d.name}</span>
                <span className="hs-sub">{t('From Nassau airport')} · {ZONES[d.zone].label}</span>
              </span>
            </button>
          ))}
          {hits.rides && !hits.area && !hits.hotels.length && (
            <button type="button" className="hs-row" onClick={() => onGo('/transfers')}>
              <span className="hs-tile hs-tile--ride" aria-hidden="true"><Car size={sheet ? 16 : 15} /></span>
              <span className="hs-text">
                <span className="hs-name">{t('Airport transfers')}</span>
                <span className="hs-sub">{t('Private rides from Nassau airport')}</span>
              </span>
            </button>
          )}
        </>
      )}
      {hits.none && (
        <>
          <p className="hs-none">{t('No destinations found')}</p>
          <button type="button" className="hs-row" onClick={() => onGo('/explore', '')}>
            <span className="hs-tile" aria-hidden="true"><Compass size={sheet ? 16 : 15} /></span>
            <span className="hs-text"><span className="hs-name">{t('All experiences')}</span></span>
          </button>
          <button type="button" className="hs-row" onClick={() => onGo('/transfers', '')}>
            <span className="hs-tile hs-tile--ride" aria-hidden="true"><Car size={sheet ? 16 : 15} /></span>
            <span className="hs-text">
              <span className="hs-name">{t('Airport transfers')}</span>
              <span className="hs-sub">{t('Private rides from Nassau airport')}</span>
            </span>
          </button>
        </>
      )}
    </div>
  )
}
