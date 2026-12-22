import { AIRPORT_POINT, AREA_POINTS, MAP_H, MAP_W, ROUTES, landPath, linePath, percentOf, project, type LngLat } from '@/lib/nassau-map'
import { HOME_AIRPORT, airportLabel } from '@/lib/airports'
import { TRANSFER_AREAS, type TransferArea } from '@/lib/transfer-areas'

/**
 * The area page's map (app/transfers/to/[area]): New Providence and Paradise Island, Nassau's airport, every area we
 * drive to as a dot, and the road from the airport to this one, drawn once as the page opens (still under reduced
 * motion). Under it, one line: the route and its drive. Geometry: lib/nassau-map (OpenStreetMap's coast, OSRM's
 * roads). Styles: the .tm block in app/globals.css.
 *
 * It is a picture, so a screen reader hears one image, named by what it shows; the area links further down are the way
 * to the other areas. Only the airport and this area are named on it, in HTML laid over the SVG, so the two names stay
 * sharp and never meet at any width.
 */

/** Every area's name stands above its dot, clear of the road, which comes from the island's middle. The airport's stands
 *  below its own, except on the one road that leaves it going south. */
const AIRPORT_ABOVE = new Set(['south-ocean'])

/** The open sea's name, in the water north of the island. A phone's map leaves it out: the area's tag stood over it
 *  (app/globals.css .tm-sea). */
const SEA: LngLat = [-77.47, 25.099]

export default function AreaMap({ area, drive }: { area: TransferArea; drive: string }) {
  const route = ROUTES[area.slug]
  const here = AREA_POINTS[area.slug]
  if (!route || !here) return null
  const [hx, hy] = project(here)
  const [ax, ay] = project(AIRPORT_POINT)
  const at = percentOf(here)
  const air = percentOf(AIRPORT_POINT)
  const sea = percentOf(SEA)
  const road = linePath(route)

  return (
    <figure className="tm" role="img" aria-label={`Map of Nassau: the drive from ${airportLabel(HOME_AIRPORT)} to ${area.mapName}, ${drive}.`}>
      <div className="tm-map">
        <svg className="tm-svg" viewBox={`0 0 ${MAP_W} ${MAP_H}`} aria-hidden="true" focusable="false">
          <path className="tm-land" d={landPath()} />
          {TRANSFER_AREAS.filter((a) => a.slug !== area.slug).map((a) => {
            const [x, y] = project(AREA_POINTS[a.slug])
            return <circle key={a.slug} className="tm-dot" cx={x} cy={y} r={7} />
          })}
          <path className="tm-road-under" d={road} />
          <path className="tm-road" d={road} pathLength={1} />
          <circle className="tm-airport" cx={ax} cy={ay} r={12} />
          <circle className="tm-here-halo" cx={hx} cy={hy} r={22} />
          <circle className="tm-here" cx={hx} cy={hy} r={12} />
        </svg>
        <span className="tm-sea" style={{ left: `${sea.left}%`, top: `${sea.top}%` }} aria-hidden="true">Atlantic Ocean</span>
        <span className={`tm-label tm-label--pop ${AIRPORT_ABOVE.has(area.slug) ? 'tm-n' : 'tm-s'}`} style={{ left: `${air.left}%`, top: `${air.top}%` }} aria-hidden="true">
          <svg className="tm-plane" viewBox="0 0 24 24" width="14" height="14" aria-hidden="true" focusable="false">
            <path d="M12 2c.8 0 1.4.7 1.4 1.5V9l7.6 4.4v2l-7.6-2.2v4.9l2.2 1.6V21L12 20.2 8.4 21v-1.3l2.2-1.6v-4.9L3 15.4v-2L10.6 9V3.5C10.6 2.7 11.2 2 12 2z" />
          </svg>
          {HOME_AIRPORT}
        </span>
        <span className={`tm-label tm-label--here tm-n${area.slug === 'lyford-cay' ? ' tm-west' : ''}`} style={{ left: `${at.left}%`, top: `${at.top}%` }} aria-hidden="true">
          {area.mapName}
        </span>
      </div>
      <div className="tm-caption" aria-hidden="true">
        <span className="tm-route">{HOME_AIRPORT} to {area.mapName}</span>
        <span className="tm-drive">{drive}</span>
      </div>
    </figure>
  )
}
