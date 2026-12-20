/**
 * Builds the airport-ride fare card (lib/ride-card.json), its hotel points (lib/transfer-points.json) and its
 * provenance (lib/ride-card.meta.json) from:
 *
 *  - docs/partners/nassau-fares.json: the seven areas on Jermaine's own fare chart and what he is paid to each, from
 *    his page where he quotes a fare today and from the government's 2024 zone fares where he shows only the old table;
 *  - docs/partners/nassau-hotels.json: the hotels in those areas, each located on OpenStreetMap where it could be;
 *  - OSRM over Geofabrik's Bahamas extract, for the drive from the airport to each hotel.
 *
 * A ZONE is an airport and an area ("NAS:cable-beach") and a DESTINATION a hotel in it, or the area's own "Other
 * hotel or villa". Everything downstream (cart, checkout, the server's price, the stored subtotal, the payout) works
 * from one destination id. A fare is for the first two passengers, and each one after adds the same amount: that is
 * how Jermaine charges, so it is how the card is written, the Paradise Island bridge toll inside the fare.
 *
 * lib/partner-status.json records whether the rates are agreed with him; scripts/check-partner-media.mjs refuses a
 * deploy until they are.
 *
 * Run (the tools are the sister site's, with the Bahamas extract):
 *
 *   mkdir -p ~/osrm-bs && cd ~/osrm-bs
 *   npm init -y >/dev/null && npm install @project-osrm/osrm@26.10.0
 *   curl -fLO https://download.geofabrik.de/central-america/bahamas-latest.osm.pbf
 *   curl -fLO https://download.geofabrik.de/central-america/bahamas-latest.osm.pbf.md5
 *   md5 -q bahamas-latest.osm.pbf; cat bahamas-latest.osm.pbf.md5   # must match
 *   B=node_modules/@project-osrm/osrm/lib/binding_napi_v8
 *   $B/osrm-extract -p node_modules/@project-osrm/osrm/profiles/car.lua bahamas-latest.osm.pbf
 *   $B/osrm-contract bahamas-latest.osrm
 *
 * then, from the repo:
 *
 *   OSRM_MODULE=~/osrm-bs/node_modules/@project-osrm/osrm/lib/index.js OSRM_DATA=~/osrm-bs/bahamas-latest.osrm \
 *   OSM_EXTRACT_MD5=<the md5 above> OSM_EXTRACT_DATE=<YYYY-MM-DD> npx tsx scripts/build-ride-card.mts
 *
 * Drive times are OSRM's car profile with no traffic, the mean of both directions, and the range printed adds
 * TRAFFIC at its long end: Bay Street and the bridges are slow at any hour a guest would travel.
 * Data © OpenStreetMap contributors (ODbL).
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const MAX_SNAP_M = 600
/** The long end of a printed drive over the free-flowing one. */
const TRAFFIC = 1.4

function need(name: string): string {
  const v = process.env[name]
  if (!v) { console.error(`${name} is not set. See the header of scripts/build-ride-card.mts.`); process.exit(1) }
  return v
}
const moduleUrl = pathToFileURL(need('OSRM_MODULE')).href
const dataPath = need('OSRM_DATA')
const md5 = need('OSM_EXTRACT_MD5')
const downloaded = need('OSM_EXTRACT_DATE')
if (!/^[0-9a-f]{32}$/.test(md5)) throw new Error('OSM_EXTRACT_MD5 is not an md5')
if (!/^\d{4}-\d{2}-\d{2}$/.test(downloaded)) throw new Error('OSM_EXTRACT_DATE is not YYYY-MM-DD')

interface AreaDef { key: string; label: string; firstTwo: number; bridgeToll: number; eachExtra: number; basis: 'jermaine' | 'law'; lawFirstTwo: number }
interface Hotel { id: string; name: string; area: string; lat: number | null; lon: number | null; src: string | null }
interface Pt { key: string; lat: number; lon: number }

const read = (p: string) => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'))
const fares = read('docs/partners/nassau-fares.json')
const hotelsFile = read('docs/partners/nassau-hotels.json')
const AREAS: AreaDef[] = fares.areas
const HOTELS: Hotel[] = hotelsFile.hotels
const AIRPORT: string = fares.airport.code
const airportPt: Pt = { key: `airport:${AIRPORT}`, lat: hotelsFile.airport.lat, lon: hotelsFile.airport.lon }
const AREA_PTS: Record<string, Pt> = Object.fromEntries(hotelsFile.areaPoints.map((a: { key: string; lat: number; lon: number }) => [a.key, { key: `area:${a.key}`, lat: a.lat, lon: a.lon }]))

for (const a of AREAS) {
  if (!AREA_PTS[a.key]) throw new Error(`no point for area ${a.key}`)
  if (!(a.firstTwo > 0) || !(a.eachExtra > 0) || !(a.bridgeToll >= 0)) throw new Error(`${a.key}: no fare`)
  if (!/^[a-z]+(-[a-z]+)*$/.test(a.key)) throw new Error(`${a.key}: not a plain kebab-case key`)
}
const ids = new Set<string>()
for (const h of HOTELS) {
  if (!AREAS.some((a) => a.key === h.area)) throw new Error(`${h.id}: unknown area ${h.area}`)
  if (ids.has(h.id)) throw new Error(`two hotels share the id ${h.id}`)
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(h.id) || h.id.endsWith('-other')) throw new Error(`${h.id}: not a plain kebab-case id`)
  ids.add(h.id)
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const OSRM = (await import(moduleUrl)).default as any
const osrm = new OSRM({ path: dataPath, algorithm: 'CH' })
const call = <T,>(method: string, options: object) =>
  new Promise<T>((resolve, reject) => osrm[method](options, (err: Error | null, res: T) => (err ? reject(err) : resolve(res))))

const hotelPts: Pt[] = []
const setAside: string[] = []
for (const h of HOTELS) {
  if (h.lat == null || h.lon == null) continue
  const r = await call<{ waypoints: { distance: number }[] }>('nearest', { coordinates: [[h.lon, h.lat]], number: 1 })
  if (r.waypoints[0].distance > MAX_SNAP_M) { setAside.push(`${h.id} (${Math.round(r.waypoints[0].distance)} m from a road)`); continue }
  hotelPts.push({ key: `hotel:${h.id}`, lat: h.lat, lon: h.lon })
}
for (const p of [airportPt, ...Object.values(AREA_PTS)]) {
  const r = await call<{ waypoints: { distance: number; name: string }[] }>('nearest', { coordinates: [[p.lon, p.lat]], number: 1 })
  if (r.waypoints[0].distance > MAX_SNAP_M) throw new Error(`${p.key} is ${Math.round(r.waypoints[0].distance)} m from any road`)
}

const targets = [...Object.values(AREA_PTS), ...hotelPts]
const coords = [airportPt, ...targets].map((p) => [p.lon, p.lat])
const there = await call<{ durations: (number | null)[][] }>('table', { coordinates: coords, sources: [0], destinations: targets.map((_, j) => j + 1), annotations: ['duration'] })
const back = await call<{ durations: (number | null)[][] }>('table', { coordinates: coords, sources: targets.map((_, j) => j + 1), destinations: [0], annotations: ['duration'] })
const minutes = new Map<string, number>()
targets.forEach((t, j) => {
  const a = there.durations[0][j], b = back.durations[j][0]
  if (a != null && b != null) minutes.set(t.key, (a + b) / 120)
})

/** The short end: the quickest free-flowing drive, to the nearest five minutes. */
const near5 = (m: number) => Math.round(m / 5) * 5
const ceil5 = (m: number) => Math.ceil(m / 5) * 5
function drive(lo: number, hi: number): { duration: string; driveMaxMin: number } {
  const a = Math.max(5, near5(lo)), b = Math.max(a + 5, ceil5(hi * TRAFFIC))
  return { duration: `${a}–${b} min from ${AIRPORT}`, driveMaxMin: b }
}
const median = (xs: number[]) => { const s = [...xs].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

const zones = []
/** Where each area's fare comes from, and how many of its hotels were timed: kept in the meta file, because the card itself ships to the browser. */
const zoneNotes: Record<string, { basis: string; measuredHotels: number }> = {}
const destinations = []
const points: Record<string, [number, number]> = {}
const pointOf = new Map(hotelPts.map((p) => [p.key.slice(6), p]))
for (const area of AREAS) {
  const inArea = HOTELS.filter((h) => h.area === area.key).sort((a, b) => a.name.localeCompare(b.name, 'en'))
  const located = inArea.map((h) => minutes.get(`hotel:${h.id}`)).filter((m): m is number => m != null)
  const times = located.length ? located : [minutes.get(`area:${area.key}`)].filter((m): m is number => m != null)
  if (!times.length) throw new Error(`no road to ${area.key}`)
  const { duration, driveMaxMin } = drive(Math.min(...times), Math.max(...times))
  const code = `${AIRPORT}:${area.key}`
  const island = area.key === 'paradise-island' ? 'Paradise Island' : 'Nassau'
  zones.push({
    code, airport: AIRPORT, area: area.key, label: area.label, province: island, home: true, duration, driveMin: Math.round(median(times)), driveMaxMin,
    baseRate: area.firstTwo + area.bridgeToll, extraPerPerson: area.eachExtra,
  })
  zoneNotes[code] = { basis: area.basis, measuredHotels: located.length }
  for (const h of inArea) {
    destinations.push({ id: h.id, hotelId: h.id, name: h.name, parish: island, zone: code })
    const p = pointOf.get(h.id)
    if (p) points[h.id] = [Number(p.lat.toFixed(5)), Number(p.lon.toFixed(5))]
  }
  // The area's own row, for a villa, a rental or a hotel not listed. The cruise port is one place, so it has none.
  if (area.key !== 'cruise-port') destinations.push({ id: `${area.key}-other`, hotelId: null, name: `Other hotel or villa, ${area.label}`, parish: island, zone: code })
}

const ridesAgreed = JSON.parse(readFileSync(new URL('../lib/partner-status.json', import.meta.url), 'utf8')).rates.rides.state === 'agreed'
const write = (p: string, text: string) => writeFileSync(new URL(`../${p}`, import.meta.url), text + '\n')
write('lib/ride-card.json', JSON.stringify({
  about: `Built by scripts/build-ride-card.mts; do not edit by hand. Rates: docs/partners/nassau-fares.json, ${ridesAgreed ? 'agreed with the partner' : 'SAMPLES until the partner confirms them'} (lib/partner-status.json).`,
  sample: !ridesAgreed, includedPassengers: fares.includedPassengers, zones, destinations,
}, null, 1))
write('lib/transfer-points.json', JSON.stringify({ points }, null, 2).replace(/\[\n\s+(-?[\d.]+),\n\s+(-?[\d.]+)\n\s+\]/g, '[$1, $2]'))
write('lib/ride-card.meta.json', JSON.stringify({
  about: 'Where lib/ride-card.json and lib/transfer-points.json came from. Areas and fares: docs/partners/nassau-fares.json. Hotels and points: docs/partners/nassau-hotels.json. Drive times: OSRM car profile, no traffic, mean of both directions; a printed range ends at the longest times ' + TRAFFIC + '. Data © OpenStreetMap contributors, ODbL 1.0.',
  source: { extract: 'https://download.geofabrik.de/central-america/bahamas-latest.osm.pbf', md5, downloaded, engine: `OSRM ${OSRM.version}`, profile: 'car.lua as shipped' },
  zones: zoneNotes,
  minutes: Object.fromEntries([...minutes].map(([k, m]) => [k, Math.round(m * 10) / 10])),
  setAside,
}, null, 1))
const pointSources: Record<string, { src: string; name: string }> = {}
const unplaced: Record<string, string> = {}
for (const h of HOTELS) {
  if (points[h.id]) pointSources[h.id] = { src: h.src as string, name: h.name }
  else unplaced[h.id] = h.lat == null ? 'No point: not on OpenStreetMap under this name, nor on its official page (docs/partners/nassau-hotels.json).' : `Set aside: more than ${MAX_SNAP_M} m from any road.`
}
write('lib/transfer-points.meta.json', JSON.stringify({
  about: 'Where each hotel row of the fare card stands, for pricing a place that is not on it as the nearest hotel that is (lib/unlisted-place-server). Built by scripts/build-ride-card.mts from docs/partners/nassau-hotels.json; the site loads lib/transfer-points.json only, never this file.',
  credit: '© OpenStreetMap contributors, ODbL 1.0 (openstreetmap.org/copyright).',
  sources: 'Hotel points: OpenStreetMap features found by name and read by hand, or the hotel\'s own page on bahamas.com where the map has none (docs/partners/nassau-hotels.json, Dec 20 2026).',
  points: pointSources, unplaced,
}, null, 1))
console.log(`zones ${zones.length}, destinations ${destinations.length}, hotel points ${Object.keys(points).length}, set aside ${setAside.length}`)
for (const z of zones) console.log(`${z.code.padEnd(22)} ${z.duration.padEnd(20)} median ${String(z.driveMin).padStart(3)} min  US$${z.baseRate} for two, +$${z.extraPerPerson}  (${zoneNotes[z.code].basis}; ${zoneNotes[z.code].measuredHotels} hotels measured)`)
process.exit(0)
