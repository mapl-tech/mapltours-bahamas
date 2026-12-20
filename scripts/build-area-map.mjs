/**
 * Draws the ride area pages' map (lib/nassau-map.ts) from real data, never by hand: New Providence, Paradise Island and
 * the cays between them from OpenStreetMap's coastline, and the road from the airport to each ride area from OSRM over
 * the extract the fare card was timed on.
 *
 *   curl -s -A 'map-build/1.0' --data-urlencode 'data=[out:json][timeout:90];way["natural"="coastline"](24.93,-77.62,25.14,-77.18);out geom;' \
 *     https://overpass-api.de/api/interpreter -o /tmp/coast.json
 *   OSRM_MODULE=~/osrm-bs/node_modules/@project-osrm/osrm/lib/index.js OSRM_DATA=~/osrm-bs/bahamas-latest.osrm \
 *   COAST_JSON=/tmp/coast.json node scripts/build-area-map.mjs
 *
 * Data © OpenStreetMap contributors (ODbL).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const BOX = { WEST: -77.575, EAST: -77.24, NORTH: 25.115, SOUTH: 24.965 }
const MIN_KM2 = 0.02
const THIN_COAST_M = 25
const THIN_ROAD_M = 30

const hotels = JSON.parse(readFileSync(new URL('../docs/partners/nassau-hotels.json', import.meta.url), 'utf8'))
const ways = JSON.parse(readFileSync(process.env.COAST_JSON, 'utf8')).elements.map((e) => e.geometry.map((p) => [p.lon, p.lat]))
const cos = Math.cos((((BOX.NORTH + BOX.SOUTH) / 2) * Math.PI) / 180)
const M = 111_320
const metres = ([x, y]) => [x * M * cos, y * M]

// Join the coastline's ways end to end into rings.
const rings = []
while (ways.length) {
  let r = ways.pop()
  for (let grew = true; grew && !same(r[0], r.at(-1));) {
    grew = false
    for (let i = 0; i < ways.length; i++) {
      const w = ways[i]
      if (same(w[0], r.at(-1))) { r = [...r, ...w.slice(1)]; ways.splice(i, 1); grew = true; break }
      if (same(w.at(-1), r[0])) { r = [...w.slice(0, -1), ...r]; ways.splice(i, 1); grew = true; break }
    }
  }
  if (same(r[0], r.at(-1))) rings.push(r.slice(0, -1))
}
function same(a, b) { return a[0] === b[0] && a[1] === b[1] }
const km2 = (r) => { let s = 0; for (let i = 0; i < r.length; i++) { const [ax, ay] = metres(r[i]), [bx, by] = metres(r[(i + 1) % r.length]); s += ax * by - bx * ay } return Math.abs(s) / 2e6 }
const inBox = ([x, y]) => x > BOX.WEST && x < BOX.EAST && y > BOX.SOUTH && y < BOX.NORTH

/** Douglas-Peucker, in metres. */
function thin(points, tolerance) {
  if (points.length < 3) return points
  const keep = new Uint8Array(points.length); keep[0] = keep[points.length - 1] = 1
  const pts = points.map(metres), stack = [[0, points.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop(); let far = 0, at = -1
    const [ax, ay] = pts[a], [bx, by] = pts[b], len = Math.hypot(bx - ax, by - ay)
    for (let i = a + 1; i < b; i++) {
      const [x, y] = pts[i]
      const d = len ? Math.abs((by - ay) * x - (bx - ax) * y + bx * ay - by * ax) / len : Math.hypot(x - ax, y - ay)
      if (d > far) { far = d; at = i }
    }
    if (far > tolerance) { keep[at] = 1; stack.push([a, at], [at, b]) }
  }
  return points.filter((_, i) => keep[i])
}
/** A ring thinned in two halves, so it stays closed. */
const thinRing = (r) => { const h = r.length >> 1; return [...thin(r.slice(0, h + 1), THIN_COAST_M).slice(0, -1), ...thin([...r.slice(h), r[0]], THIN_COAST_M).slice(0, -1)] }
const land = rings.filter((r) => km2(r) >= MIN_KM2 && r.every(inBox)).sort((a, b) => km2(b) - km2(a)).map(thinRing).filter((r) => r.length > 3)

const OSRM = (await import(pathToFileURL(process.env.OSRM_MODULE).href)).default
const osrm = new OSRM({ path: process.env.OSRM_DATA, algorithm: 'CH' })
const air = [hotels.airport.lon, hotels.airport.lat]
const routes = {}
for (const a of hotels.areaPoints) {
  const r = await new Promise((ok, no) => osrm.route({ coordinates: [air, [a.lon, a.lat]], overview: 'full', geometries: 'geojson' }, (e, x) => (e ? no(e) : ok(x))))
  routes[a.key] = thin(r.routes[0].geometry.coordinates, THIN_ROAD_M)
}

const n = (v) => v.toFixed(5)
const list = (pts, pad) => { const rows = []; for (let i = 0; i < pts.length; i += 6) rows.push(pad + pts.slice(i, i + 6).map((p) => `[${n(p[0])}, ${n(p[1])}]`).join(', ') + ','); return rows.join('\n') }
writeFileSync(new URL('../lib/nassau-map.ts', import.meta.url), `/**
 * A drawn map of Nassau for the ride area pages (components/transfers/AreaMap): New Providence, Paradise Island and the
 * cays beside them, Nassau's airport (NAS), the seven ride areas and the road from the airport to each.
 *
 * Built by scripts/build-area-map.mjs from real data, never drawn by hand: the land is OpenStreetMap's coastline,
 * thinned to about ${THIN_COAST_M} m, and each road is OSRM's car route over the extract the fare card was timed on, thinned to
 * about ${THIN_ROAD_M} m. The projection is equirectangular with the longitude scaled by the cosine of the map's middle latitude,
 * so the island keeps its shape. tests/unit/area-map.spec.ts holds every point inside the box and every area on land.
 * Data © OpenStreetMap contributors, ODbL 1.0.
 */

export type LngLat = readonly [lng: number, lat: number]

/** The box the map shows, in degrees. */
export const WEST = ${BOX.WEST}
export const EAST = ${BOX.EAST}
export const NORTH = ${BOX.NORTH}
export const SOUTH = ${BOX.SOUTH}
const COS_LAT = Math.cos((((NORTH + SOUTH) / 2) * Math.PI) / 180)

/** The SVG's viewBox: 1000 wide, the height the island's shape gives. */
export const MAP_W = 1000
export const MAP_H = Math.round(((NORTH - SOUTH) / ((EAST - WEST) * COS_LAT)) * MAP_W)

/** The islands, largest first: New Providence, Paradise Island, then the cays. Each is a closed ring. */
export const LAND: LngLat[][] = [
${land.map((r) => `  [\n${list(r, '    ')}\n  ],`).join('\n')}
]

/** Nassau's airport, at the terminal where flights from abroad arrive (docs/partners/nassau-hotels.json). */
export const AIRPORT_POINT: LngLat = [${air[0]}, ${air[1]}]

/** Each ride area's point: where the fare card measures its drive to when it has no hotel (docs/partners/nassau-hotels.json areaPoints). */
export const AREA_POINTS: Record<string, LngLat> = {
${hotels.areaPoints.map((a) => `  '${a.key}': [${a.lon}, ${a.lat}], // ${a.name}`).join('\n')}
}

/** The road from the airport to each area (OSRM's car route, thinned). */
export const ROUTES: Record<string, LngLat[]> = {
${Object.entries(routes).map(([k, r]) => `  '${k}': [\n${list(r, '    ')}\n  ],`).join('\n')}
}

export function project([lng, lat]: LngLat): [number, number] {
  const x = ((lng - WEST) / (EAST - WEST)) * MAP_W
  const y = ((NORTH - lat) / (NORTH - SOUTH)) * MAP_H
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10]
}

/** A point as a share of the map, for the HTML labels laid over it. */
export function percentOf(p: LngLat): { left: number; top: number } {
  const [x, y] = project(p)
  return { left: Math.round((x / MAP_W) * 1000) / 10, top: Math.round((y / MAP_H) * 1000) / 10 }
}

/** A line through points, straight segments (the points are close enough to read as a curve). */
export function linePath(points: LngLat[]): string {
  return points.map((p, i) => \`\${i ? 'L' : 'M'}\${project(p).join(' ')}\`).join(' ')
}

/** Every island as one path. */
export function landPath(): string {
  return LAND.map((ring) => \`\${linePath(ring)} Z\`).join(' ')
}
`)
console.log(`land ${land.length} islands, ${land.map((r) => r.length).join(' ')} points; routes ${Object.entries(routes).map(([k, r]) => `${k} ${r.length}`).join(', ')}`)
process.exit(0)
