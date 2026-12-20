import type { Experience } from '@/lib/experiences'
import { experiences } from '@/lib/experiences'
import { getPostBySlug } from '@/lib/blog'
import { pauseNotice } from '@/lib/tour-pause'
import { relatedTours, tourGuideSlug, tourPath, tourPriceFacts } from '@/lib/tour-facts'
import TourFacts from './TourFacts'
import styles from './TourAboutSection.module.css'
import { HOME_CITY } from '@/lib/region'

/** Where the "Tours" crumb and "All tours" go: the catalogue. */
export const TOURS_PATH = '/explore'

/**
 * The tour page's "About this tour" (id="details"), in the page's own HTML (Dec 12 2026). Until then every fact
 * past the one-line summary (the long description, ages, fitness, what to bring) lived only in a dialog drawn in the
 * browser, so a reader that does not run scripts (ChatGPT's fetcher, Perplexity, a search engine's first pass) saw a
 * title, a length, a price and five inclusions.
 *
 * Server-rendered, and handed to the reel (components/ExperienceDetail), which puts it in a closed <details> on the
 * tour's own card, behind the card's "What's included" line: the reel keeps its look, and once the page's script
 * runs that line opens the details dialog, which shows the same facts (components/TourFacts in both). Holds the
 * breadcrumb, the facts and questions, and the ways on: other tours, all tours, the journal's guide.
 */
export default function TourAboutSection({ exp, rideFrom }: { exp: Experience; rideFrom?: number }) {
  const paused = pauseNotice(exp.id)
  const instead = paused ? experiences.find((e) => e.id === paused.instead) : undefined
  const guide = getPostBySlug(tourGuideSlug(exp))
  const related = relatedTours(exp)
  return (
    <section id="details" aria-labelledby="tour-about-h" className={styles.section}>
      <nav aria-label="Breadcrumb" className={styles.crumbs}>
        <ol>
          <li><a href="/">Home</a></li>
          <li><a href={TOURS_PATH}>Tours</a></li>
          <li><span aria-current="page">{exp.title}</span></li>
        </ol>
      </nav>

      <h2 id="tour-about-h" className={styles.h2}>About this tour</h2>

      {paused ? (
        <p className={styles.paused}>
          {`Not on sale: ${paused.reason} `}
          {instead ? <a href={tourPath(instead)}>{`See ${instead.title} instead`}</a> : null}
          {instead && guide ? ', or read ' : null}
          {guide ? <a href={`/blog/${guide.slug}`}>{guide.title}</a> : null}
          .
        </p>
      ) : null}

      <TourFacts exp={exp} tone="dark" rideFrom={rideFrom} />

      <h3 className={styles.h3}>More private tours in {HOME_CITY}</h3>
      <ul className={styles.more}>
        {related.map((e) => (
          <li key={e.id}>
            <a href={tourPath(e)}>{e.title}</a>
            <span className={styles.meta}>{`${tourPriceFacts(e).short}, ${e.duration}`}</span>
          </li>
        ))}
      </ul>
      <p className={styles.ways}>
        <a href={TOURS_PATH}>All tours</a>
        {guide && !paused ? <> · <a href={`/blog/${guide.slug}`}>{guide.title}</a></> : null}
        {' · '}<a href="/blog">{HOME_CITY} travel guides</a>
      </p>
    </section>
  )
}
