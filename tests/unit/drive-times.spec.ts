import { describe, test, expect, vi } from 'vitest'
import table from '../../lib/drive-times.json'
import meta from '../../lib/drive-times.meta.json'
import rideCard from '../../lib/ride-card.meta.json'
import { LOCATIONS } from '../../lib/transportation'
import { TOUR_SITES, STOP_VENUES, ZONE_POINT, placeKey, siteKey, venueKey } from '../../lib/drive-points'
import { minutesBetween, placePoint, stopPoint, tourPlaceName, tourPoint } from '../../lib/drive-times'
import { experiences, zonesSold } from '../../lib/experiences'
import { EATS } from '../../lib/eats'
import type { TourZone } from '../../lib/tour-zones'

/**
 * lib/drive-times.json is built from the points in lib/transportation and
 * lib/drive-points by scripts/build-drive-times.mts (OSRM over OpenStreetMap,
 * the Bahamas' roads). It ships with the site, so nothing here may go stale
 * quietly: a point moved or added without building the table again fails here,
 * before the planner times a day from a place the table never saw.
 */

const registry: [string, number, number][] = [
  ...Object.entries(LOCATIONS).map(([name, p]) => [placeKey(name), p.lat, p.lng] as [string, number, number]),
  ...Object.entries(TOUR_SITES).map(([id, p]) => [siteKey(Number(id)), p.lat, p.lng] as [string, number, number]),
  ...Object.entries(STOP_VENUES).map(([name, p]) => [venueKey(name), p.lat, p.lng] as [string, number, number]),
]

describe('the drive-time table', () => {
  test('holds every point, where the registry puts it, and nothing else', () => {
    expect(table.keys).toEqual(registry.map(([key]) => key))
    expect(meta.keys).toEqual(table.keys)
    expect(meta.points).toEqual(registry.map(([, lat, lng]) => [lat, lng]))
  })

  test('ships only what the site reads', () => {
    expect(Object.keys(table).sort()).toEqual(['keys', 'minutes'])
  })

  test('has one whole, plausible time for every pair', () => {
    const n = table.keys.length
    expect(table.minutes).toHaveLength((n * (n - 1)) / 2)
    for (const m of table.minutes) {
      expect(Number.isInteger(m)).toBe(true)
      expect(m).toBeGreaterThanOrEqual(0)
      // Every point is in Nassau today, so every time is 0. New Providence is 34 km long and Paradise Island a bridge
      // away, so no two places on them are an hour and a half apart by road.
      expect(m).toBeLessThan(90)
    }
  })

  test('says where it comes from and credits OpenStreetMap', () => {
    expect(meta.about).toContain('© OpenStreetMap contributors')
    expect(meta.about).toContain('Open Database License')
    expect(meta.source.md5).toMatch(/^[0-9a-f]{32}$/)
    expect(meta.source.downloaded).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    // Routed over the Bahamas' roads (Geofabrik's extract), the same one the ride card is built from, never a sister site's island.
    expect(meta.source.extract).toBe('https://download.geofabrik.de/central-america/bahamas-latest.osm.pbf')
    expect(meta.source.extract).toBe(rideCard.source.extract)
  })

  test('reads the same either way, and nothing between a point and itself', () => {
    for (const a of table.keys.slice(0, 12)) {
      expect(minutesBetween(a, a)).toBe(0)
      for (const b of table.keys) expect(minutesBetween(a, b)).toBe(minutesBetween(b, a))
    }
  })

  test('keeps the road roughly honest: no leg beats driving a straight line at 130 km/h', () => {
    // A guard against a point snapped to the wrong road: the table may be
    // slow, but it can never be faster than the crow at highway speed.
    const R = 6371
    const crowKm = (a: [number, number], b: [number, number]) => {
      const dLat = ((b[0] - a[0]) * Math.PI) / 180
      const dLng = ((b[1] - a[1]) * Math.PI) / 180
      const x = Math.sin(dLat / 2) ** 2 + Math.cos((a[0] * Math.PI) / 180) * Math.cos((b[0] * Math.PI) / 180) * Math.sin(dLng / 2) ** 2
      return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x))
    }
    const pts = meta.points as [number, number][]
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const minutes = minutesBetween(table.keys[i], table.keys[j])!
        expect(minutes + 2, `${table.keys[i]} to ${table.keys[j]}`).toBeGreaterThanOrEqual((crowKm(pts[i], pts[j]) / 130) * 60)
      }
    }
  })
})

describe('every tour and every food stop is on the map', () => {
  test('each tour resolves to a point in the table', () => {
    for (const e of experiences) {
      const point = tourPoint(e)
      expect(point, e.title).not.toBeNull()
      expect(table.keys, e.title).toContain(point)
    }
  })

  test('a named site belongs to the tour it is filed under', () => {
    for (const [id, site] of Object.entries(TOUR_SITES)) {
      const e = experiences.find((x) => x.id === Number(id))
      expect(e, `site ${id}`).toBeTruthy()
      expect(site.destination, e!.title).toBe(e!.destination)
      expect(tourPoint(e!)).toBe(siteKey(Number(id)))
      expect(tourPlaceName(e!)).toBe(site.name)
    }
  })

  test('each food stop is timed from its own door', () => {
    for (const eat of EATS) {
      const venue = STOP_VENUES[eat.name]
      expect(venue, eat.name).toBeTruthy()
      expect(venue.town, eat.name).toBe(eat.town)
      expect(stopPoint(eat)).toBe(venueKey(eat.name))
    }
    expect(Object.keys(STOP_VENUES).sort()).toEqual(EATS.map((e) => e.name).sort())
  })

  test('the site has no food stops yet, and so no doors', () => {
    expect(EATS).toEqual([])
    expect(STOP_VENUES).toEqual({})
  })

  test('a stop is timed from its own door, and from its town when the door is not its own', async () => {
    // A made-up stop with its door at Arawak Cay: the list has none yet, and
    // the rule has to hold the day the first one is added. The planner's one
    // town is Nassau (lib/transportation), so that is the town a stop filed
    // elsewhere, or with no door of its own, is timed from.
    vi.resetModules()
    vi.doMock('@/lib/drive-points', async (orig) => ({
      ...(await orig<typeof import('@/lib/drive-points')>()),
      STOP_VENUES: { 'Conch Stand': { town: 'Arawak Cay', lat: 25.0786, lng: -77.3636, source: 'made up for this test' } },
    }))
    try {
      const { stopPoint: pointOf } = await import('../../lib/drive-times')
      expect(pointOf({ name: 'Conch Stand', town: 'Arawak Cay' })).toBe(venueKey('Conch Stand'))
      // Filed under another town (a renamed stop): never the old door, the town it names.
      expect(pointOf({ name: 'Conch Stand', town: 'Nassau' })).toBe(placeKey('Nassau'))
      // No door of its own: its town, or nothing.
      expect(pointOf({ name: 'Harbour Bakery', town: 'Nassau' })).toBe(placeKey('Nassau'))
      expect(pointOf({ name: 'Harbour Bakery', town: 'Nowhere In Particular' })).toBeNull()
    } finally {
      vi.doUnmock('@/lib/drive-points')
      vi.resetModules()
    }
  })

  test('a tour id that no longer matches its site falls back to its town, never to the wrong site', () => {
    // Site 201 is filed under Nassau, the sightseeing tour's destination. A
    // line with that id and another destination (a stale cart line, an id
    // reused) is timed from the town it names, never from site 201.
    expect(tourPoint({ id: 201, destination: 'Nassau' })).toBe(siteKey(201))
    expect(tourPoint({ id: 201, destination: 'Downtown Nassau' })).toBe(placePoint('Nassau'))
    expect(tourPoint({ id: 201, destination: 'Downtown Nassau' })).not.toBe(siteKey(201))
    expect(placePoint('Nassau')).not.toBeNull()
    // Every site is named for the Nassau town, so a destination of its own
    // shows the line is named by what it names, not by the site.
    expect(tourPlaceName({ id: 201, destination: 'Downtown Nassau' })).toBe('Downtown Nassau')
    expect(tourPlaceName({ id: 201, destination: 'Harbour Island' })).toBe('Harbour Island')
    // And a place the map has no town for is not timed at all, rather than from the wrong site.
    expect(tourPoint({ id: 201, destination: 'Harbour Island' })).toBeNull()
  })

  test('every tour is timed from the town of the region it picks up in', () => {
    // Our tour partner collects guests at their hotel (or at the airport or
    // the cruise port) and runs every tour from Nassau, its one region, so two
    // tours are as far apart as their towns: no drive at all.
    const town: Record<TourZone, string> = { nassau: 'Nassau' }
    expect(ZONE_POINT).toEqual(town)
    for (const e of experiences) {
      const zones = zonesSold(e.pricing)
      expect(zones, e.title).toHaveLength(1)
      expect(minutesBetween(tourPoint(e), placePoint(town[zones[0]])), e.title).toBe(0)
    }
    // The sightseeing tour and the flamingos with the Fish Fry: two days out, one region.
    expect(minutesBetween(siteKey(201), siteKey(202))).toBe(0)
    for (const a of experiences) {
      for (const b of experiences) {
        const [za, zb] = [zonesSold(a.pricing)[0], zonesSold(b.pricing)[0]]
        expect(minutesBetween(tourPoint(a), tourPoint(b)), `${a.title} to ${b.title}`).toBe(minutesBetween(placePoint(town[za]), placePoint(town[zb])))
      }
    }
  })
})
