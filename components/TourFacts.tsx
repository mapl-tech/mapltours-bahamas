import { Backpack, BadgeDollarSign, CalendarX, Check, HelpCircle, Info, MapPin, Users, X } from 'lucide-react'
import type { Experience } from '@/lib/experiences'
import { CANCELLATION_SUMMARY } from '@/lib/refund-pricing'
import { pauseNotice } from '@/lib/tour-pause'
import { INCLUDED_WORDS } from '@/lib/airport-transfers'
import { cruiseLine, goodToKnowLines, minGuestsLine, priceRuleLines, tourFaqs, tourPriceFacts } from '@/lib/tour-facts'
import styles from './TourFacts.module.css'

/**
 * Everything a guest needs before booking a tour, from the catalogue alone (lib/tour-facts): what happens, what the
 * price covers and what it does not, who it suits, what to bring, where we pick you up, the price, the cancellation
 * terms, and the five questions travellers ask.
 *
 * One component in two places, so they can never say different things: the tour page's "About this tour" section,
 * rendered on the server into the page's HTML (components/TourAboutSection), and the details dialog the reel opens
 * (components/TourDetailsSheet), which passes its translation and currency. No hooks: it renders the same on the
 * server and in the browser.
 */
export default function TourFacts({
  exp,
  tone = 'light',
  t = (s: string) => s,
  formatPrice = (usd: number) => `$${usd}`,
  rideFrom,
}: {
  exp: Experience
  /** 'dark' over the reel (its no-script view), 'light' in the dialog. */
  tone?: 'light' | 'dark'
  t?: (s: string) => string
  /** Indicative prices in the guest's currency (the dialog); USD otherwise. */
  formatPrice?: (usd: number) => string
  /** The lowest one-way airport ride, for the "Getting here" line; the server passes it (the ride card stays out of the reel's bundle). */
  rideFrom?: number
}) {
  const paused = pauseNotice(exp.id)
  const price = tourPriceFacts(exp)
  const cruise = cruiseLine(exp)
  const rules = priceRuleLines(exp)
  const notes = goodToKnowLines(exp)
  const faqs = tourFaqs(exp)
  const min = minGuestsLine(exp)
  const amount = `${price.areas.length > 1 ? `${t('From')} ` : ''}${formatPrice(price.amount)}`

  return (
    <div className={`${styles.facts} ${tone === 'dark' ? styles.dark : ''}`}>
      <p className={styles.lead}>{exp.about ?? exp.description}</p>

      {exp.included?.length ? (
        <div className={styles.block}>
          <h3 className={styles.h}><Check size={16} aria-hidden className={styles.hIcon} />{t('What is included')}</h3>
          <ul className={styles.list}>
            {exp.included.map((x) => (
              <li key={x}><Check size={15} strokeWidth={2.5} aria-hidden className={styles.yes} />{x}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {exp.notIncluded?.length ? (
        <div className={styles.block}>
          <h3 className={styles.h}><X size={16} aria-hidden className={styles.hIcon} />{t('Not included')}</h3>
          <ul className={styles.list}>
            {exp.notIncluded.map((x) => (
              <li key={x}><X size={15} strokeWidth={2.5} aria-hidden className={styles.no} />{x}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {exp.ages || exp.fitness ? (
        <div className={styles.block}>
          <h3 className={styles.h}><Users size={16} aria-hidden className={styles.hIcon} />{t('Ages and fitness')}</h3>
          {exp.ages ? <p className={styles.p}>{`Ages ${exp.ages}.`}</p> : null}
          {exp.fitness ? <p className={styles.p}>{exp.fitness}</p> : null}
        </div>
      ) : null}

      {exp.bring?.length ? (
        <div className={styles.block}>
          <h3 className={styles.h}><Backpack size={16} aria-hidden className={styles.hIcon} />{t('What to bring')}</h3>
          <ul className={styles.list}>
            {exp.bring.map((x) => (
              <li key={x}><span aria-hidden className={styles.dot} />{x}</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className={styles.block}>
        <h3 className={styles.h}><MapPin size={16} aria-hidden className={styles.hIcon} />{t('Pickup')}</h3>
        {exp.fromHotel ? <p className={styles.p}>{exp.fromHotel}</p> : null}
        {cruise ? <p className={styles.p}>{cruise}</p> : null}
        <p className={styles.p}>
          <a href="/transfers" className={styles.link}>
            {rideFrom ? `Getting here: private airport transfers from $${rideFrom} for ${INCLUDED_WORDS}` : 'Getting here: private airport transfers to your hotel'}
          </a>
        </p>
      </div>

      {!paused ? (
        <div className={styles.block}>
          <h3 className={styles.h}><BadgeDollarSign size={16} aria-hidden className={styles.hIcon} />{t('Price')}</h3>
          <p className={styles.p}>
            <strong className={styles.price}>{amount}</strong>{` ${price.unit}`}
            {price.areas.length === 1 ? `, with pickup anywhere in ${price.areas[0].label}.` : '.'}
            {min ? ` ${min}` : ''}
          </p>
          {price.areas.length > 1 ? (
            <ul className={styles.list}>
              {price.areas.map((a) => (
                <li key={a.label}><MapPin size={15} aria-hidden className={styles.no} />{`${a.label}: ${formatPrice(a.price)}`}</li>
              ))}
            </ul>
          ) : null}
          {rules.map((r) => <p key={r} className={styles.p}>{r}</p>)}
        </div>
      ) : null}

      <div className={styles.block}>
        <h3 className={styles.h}><CalendarX size={16} aria-hidden className={styles.hIcon} />{t('Cancellation')}</h3>
        <p className={styles.p}>
          {`${CANCELLATION_SUMMARY.lead} ${CANCELLATION_SUMMARY.detail} `}
          <a href="/terms" className={styles.link}>{t('Full policy')}</a>
        </p>
      </div>

      {notes.length ? (
        <div className={styles.block}>
          <h3 className={styles.h}><Info size={16} aria-hidden className={styles.hIcon} />{t('Good to know')}</h3>
          <ul className={styles.list}>
            {notes.map((x) => (
              <li key={x}><span aria-hidden className={styles.dot} />{x}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {faqs.length ? (
        <div className={styles.block}>
          <h3 className={styles.h}><HelpCircle size={16} aria-hidden className={styles.hIcon} />{`Questions about ${exp.title}`}</h3>
          <div className={styles.faq}>
            {faqs.map((f) => (
              <details key={f.q} className={styles.faqItem}>
                <summary className={styles.faqQ}><h4 className={styles.faqH}>{f.q}</h4></summary>
                <p className={styles.faqA}>{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}
