import Link from 'next/link'
import type { AreaLink } from '@/lib/transfer-areas'
import { groupDestinationsByZone, isHotelRow } from '@/lib/airport-transfers'
import { airportLabel, HOME_AIRPORT } from '@/lib/airports'

/**
 * Every hotel ride page on /transfers, by area, as plain links: the links a
 * crawler needs (the fare card's hotel names are buttons that fill the quote
 * card) and a directory for a guest who reads down a list.
 *
 * All of it is one closed <details>: a closed one is still in the HTML, so
 * crawlers read every link, and the page stays short. The markup stays bare
 * (classes on the containers only, no per-link styles), and prefetch is off
 * because opening it shows forty links at once.
 *
 * Names and areas come from the catalogue, the same as the fare card. The
 * count is of hotels: each area's "Other hotel or villa" page closes the area
 * and is not counted as one, nor is the cruise port.
 */
export default function HotelDirectory({ areas = [] }: {
  /** The area pages (/transfers/to/<area>), worked out on the server (lib/transfer-areas areaLinks). */
  areas?: AreaLink[]
}) {
  const groups = groupDestinationsByZone().map(({ zone, items }) => ({
    zone,
    items: [...items].sort((a, b) => {
      const otherA = a.id.endsWith('-other') ? 1 : 0
      const otherB = b.id.endsWith('-other') ? 1 : 0
      return otherA - otherB || a.name.localeCompare(b.name, 'en')
    }),
  }))
  return (
    <section className="xfer-hotels" aria-labelledby="hotel-pages">
      <div className="container" style={{ maxWidth: 1180 }}>
        <p className="xfer-hotels-kicker">Hotel pages</p>
        <h2 id="hotel-pages" className="xfer-section-h2">
          Every hotel we drive to.
        </h2>
        <p className="xfer-hotels-intro">
          Each one has its own page with its fare. Pick your area, or your hotel.
        </p>
        {areas.length ? (
          <nav className="xfer-towns" aria-labelledby="hotel-areas">
            <h3 id="hotel-areas" className="xfer-towns-h">By area</h3>
            <ul className="xfer-towns-list">
              {areas.map((a) => (
                <li key={a.href}>
                  <Link href={a.href} prefetch={false}>
                    <span className="xfer-towns-name">{a.name}</span>{' '}
                    <span className="xfer-towns-from">{`from $${a.fromUsd}, ${a.drive}`}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ) : null}
        <div className="xfer-hotels-groups">
          <details className="xfer-hotels-group">
            <summary>
              {/* The space keeps the spoken name "Every hotel, A to Z 39 hotels", not "A to Z39"; the count is one string,
                  so its own space is never a text node the spoken name leaves out. */}
              <span className="xfer-hotels-head">
                <h3 className="xfer-hotels-area">{`Every hotel from ${airportLabel(HOME_AIRPORT)}`}</h3>{' '}
                <span className="xfer-hotels-count">{`${groups.reduce((n, { items }) => n + items.filter(isHotelRow).length, 0)} hotels`}</span>
              </span>
            </summary>
            <div className="xfer-hotels-areas">
              {groups.map(({ zone, items }) => (
                <div key={zone.code} className="xfer-hotels-areablock">
                  <h4 className="xfer-hotels-areaname">{zone.label}</h4>
                  <ul className="xfer-hotels-list">
                    {items.map((d) => (
                      <li key={d.id}>
                        <Link href={`/transfers/${d.id}`} prefetch={false}>
                          {d.name}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </details>
        </div>
      </div>
    </section>
  )
}
