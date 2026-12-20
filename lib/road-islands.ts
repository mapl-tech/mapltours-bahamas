/**
 * Which of the two islands a car can reach a point is on. New Providence and Paradise Island are joined by two bridges
 * and are everywhere our drivers go; the cays round them (Blue Lagoon Island, Rose Island, Balmoral Island) are close
 * enough to look like a short ride and have no road at all.
 *
 * A place that is not on the fare card is priced as the nearest hotel that is (lib/unlisted-place-server). Two things
 * a plain distance gets wrong here, and this settles:
 *   - a cay within 3 km of a hotel would be sold as a ride there, which ends at the water;
 *   - the harbour is 500 metres wide, so a guesthouse on East Bay Street is nearer the hotels across it, on Paradise
 *     Island, than its own neighbours, and would be charged the bridge.
 * The shores are OpenStreetMap's, as the area map draws them (lib/nassau-map). Pure: no hotel list, no secrets.
 */
import { LAND, type LngLat } from './nassau-map'

export type RoadIsland = 'new-providence' | 'paradise-island'

/** The two outlines, by the order lib/nassau-map lists them: largest first. */
const SHORES: ReadonlyArray<[RoadIsland, LngLat[]]> = [
  ['new-providence', LAND[0]],
  ['paradise-island', LAND[1]],
]

/**
 * Metres past the drawn shore that still count as on the island: the outline is thinned to about 25 metres, and a
 * marina, a pier or a villa on a point stands a little past it. Well under half the harbour's width, so the two
 * islands never claim the same spot.
 */
const PAST_THE_SHORE_M = 150

const M_PER_DEG_LAT = 111_195

/** Whether the point is inside the closed ring (even-odd rule). */
function inside(lng: number, lat: number, ring: LngLat[]): boolean {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]
    const [xj, yj] = ring[j]
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

/** Metres from the point to the ring's nearest edge, on a flat map that is true to a metre at this size. */
function metresToShore(lng: number, lat: number, ring: LngLat[]): number {
  const kx = M_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180)
  let best = Infinity
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const ax = (ring[j][0] - lng) * kx, ay = (ring[j][1] - lat) * M_PER_DEG_LAT
    const bx = (ring[i][0] - lng) * kx, by = (ring[i][1] - lat) * M_PER_DEG_LAT
    const dx = bx - ax, dy = by - ay
    const len2 = dx * dx + dy * dy
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy))
  }
  return best
}

/** The island a car can reach this point on, or null: the sea, a cay with no road, another island of The Bahamas. */
export function roadIslandOf(lat: number, lng: number): RoadIsland | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  for (const [name, ring] of SHORES) if (inside(lng, lat, ring)) return name
  let near: { name: RoadIsland; m: number } | null = null
  for (const [name, ring] of SHORES) {
    const m = metresToShore(lng, lat, ring)
    if (m <= PAST_THE_SHORE_M && (!near || m < near.m)) near = { name, m }
  }
  return near?.name ?? null
}
