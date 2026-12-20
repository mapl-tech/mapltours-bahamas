import { describe, expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AIRPORT_POINT, AREA_POINTS, EAST, LAND, MAP_H, MAP_W, NORTH, ROUTES, SOUTH, WEST, landPath, linePath, percentOf, project, type LngLat } from '@/lib/nassau-map'
import { TRANSFER_AREAS } from '@/lib/transfer-areas'

/**
 * The area pages' map (lib/nassau-map): OpenStreetMap's shores, OSRM's roads and the ride card's own area points.
 * Every point inside the box, the airport and every area on land, every road from the airport to its area and over
 * land all the way, but for the two bridges to Paradise Island.
 */
const hotels = JSON.parse(readFileSync(join(process.cwd(), 'docs/partners/nassau-hotels.json'), 'utf8')) as {
  airport: { code: string; lat: number; lon: number }
  areaPoints: { key: string; lat: number; lon: number }[]
}
const inBox = ([lng, lat]: LngLat) => lng >= WEST && lng <= EAST && lat >= SOUTH && lat <= NORTH
const KM_PER_DEG_LAT = 111.195
const km = (a: LngLat, b: LngLat) => {
  const cos = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180)
  return Math.hypot((a[0] - b[0]) * KM_PER_DEG_LAT * cos, (a[1] - b[1]) * KM_PER_DEG_LAT)
}
function insideRing([x, y]: LngLat, ring: LngLat[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
  }
  return inside
}
const onLand = (p: LngLat) => LAND.some((ring) => insideRing(p, ring))
/** Distance from a point to a shore, in km: to its edges, not only its corners, because the outline is thinned. */
const toShore = (p: LngLat) => {
  const cos = Math.cos((p[1] * Math.PI) / 180)
  let best = Infinity
  for (const ring of LAND) for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ax = (ring[j][0] - p[0]) * KM_PER_DEG_LAT * cos, ay = (ring[j][1] - p[1]) * KM_PER_DEG_LAT
    const bx = (ring[i][0] - p[0]) * KM_PER_DEG_LAT * cos, by = (ring[i][1] - p[1]) * KM_PER_DEG_LAT
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy))
  }
  return best
}

describe('the map of Nassau', () => {
  test('the box keeps the island\'s shape and every point is in it', () => {
    expect(MAP_W).toBe(1000)
    // New Providence is about twice as wide as it is tall: 33.7 km by 16.7 in this box.
    expect(MAP_H).toBeGreaterThan(450)
    expect(MAP_H).toBeLessThan(530)
    for (const p of [...LAND.flat(), AIRPORT_POINT, ...Object.values(AREA_POINTS), ...Object.values(ROUTES).flat()]) {
      expect(inBox(p), String(p)).toBe(true)
      const [x, y] = project(p)
      expect(x).toBeGreaterThanOrEqual(0)
      expect(y).toBeGreaterThanOrEqual(0)
      expect(x).toBeLessThanOrEqual(MAP_W)
      expect(y).toBeLessThanOrEqual(MAP_H)
    }
    // One scale both ways: a kilometre east and a kilometre north are the same length on the page.
    const [x0, y0] = project([WEST, SOUTH])
    const [x1, y1] = project([EAST, NORTH])
    const perKmX = (x1 - x0) / km([WEST, (SOUTH + NORTH) / 2], [EAST, (SOUTH + NORTH) / 2])
    const perKmY = (y0 - y1) / km([WEST, SOUTH], [WEST, NORTH])
    expect(perKmX / perKmY).toBeGreaterThan(0.99)
    expect(perKmX / perKmY).toBeLessThan(1.01)
  })

  test('New Providence first, then Paradise Island, then the cays: whole islands, largest first', () => {
    const area = (ring: LngLat[]) => Math.abs(ring.reduce((s, [x, y], i) => { const [px, py] = ring[(i || ring.length) - 1]; return s + (px * y - x * py) }, 0) / 2)
    const sizes = LAND.map(area)
    expect(LAND.length).toBeGreaterThan(3)
    expect(sizes[0]).toBeGreaterThan(sizes[1] * 10)
    for (const s of sizes.slice(2)) expect(s).toBeLessThanOrEqual(sizes[0])
    expect(insideRing(AIRPORT_POINT, LAND[0])).toBe(true)
    expect(insideRing(AREA_POINTS['paradise-island'], LAND[1])).toBe(true)
    expect(insideRing(AREA_POINTS['paradise-island'], LAND[0])).toBe(false)
    expect(LAND[0].length).toBeGreaterThan(200)
  })

  test('the airport and every area are the card\'s own points, on land', () => {
    expect(hotels.airport.code).toBe('NAS')
    expect(AIRPORT_POINT).toEqual([hotels.airport.lon, hotels.airport.lat])
    expect(Object.keys(AREA_POINTS).sort()).toEqual(TRANSFER_AREAS.map((a) => a.slug).sort())
    for (const a of TRANSFER_AREAS) {
      const p = hotels.areaPoints.find((x) => x.key === a.slug)!
      expect(AREA_POINTS[a.slug], a.slug).toEqual([p.lon, p.lat])
    }
    // On land, or on the shore itself (a fort on a point, a wharf).
    for (const [k, p] of [['the airport', AIRPORT_POINT], ...Object.entries(AREA_POINTS)] as [string, LngLat][]) {
      expect(onLand(p) || toShore(p) < 0.15, `${k} at ${p}`).toBe(true)
    }
  })

  test('every road starts at the airport and ends at its area, over land but for the bridge', () => {
    for (const a of TRANSFER_AREAS) {
      const r = ROUTES[a.slug]
      expect(r, a.slug).toBeTruthy()
      // OSRM starts and ends on the nearest road to each point.
      expect(km(r[0], AIRPORT_POINT), `${a.slug} start`).toBeLessThan(1)
      expect(km(r.at(-1)!, AREA_POINTS[a.slug]), `${a.slug} end`).toBeLessThan(1)
      const wet = r.filter((p) => !onLand(p) && toShore(p) > 0.15)
      if (a.slug !== 'paradise-island') expect(wet, a.slug).toEqual([])
      // The bridge crosses half a kilometre of harbour, by Potter's Cay, between 77.31 and 77.33 W.
      for (const [lng, lat] of wet) {
        expect(lng).toBeGreaterThan(-77.33)
        expect(lng).toBeLessThan(-77.31)
        expect(lat).toBeGreaterThan(25.07)
      }
    }
    expect(insideRing(ROUTES['paradise-island'].at(-1)!, LAND[1]) || toShore(ROUTES['paradise-island'].at(-1)!) < 0.15).toBe(true)
  })

  test('the paths are drawn from those points, with nothing unreadable in them', () => {
    expect(landPath().match(/M/g)).toHaveLength(LAND.length)
    for (const d of [landPath(), ...Object.values(ROUTES).map(linePath)]) expect(d).not.toMatch(/NaN|undefined|Infinity/)
    for (const p of Object.values(AREA_POINTS)) {
      const { left, top } = percentOf(p)
      expect(left).toBeGreaterThan(0)
      expect(left).toBeLessThan(100)
      expect(top).toBeGreaterThan(0)
      expect(top).toBeLessThan(100)
    }
  })
})
