import { describe, test, expect, vi } from 'vitest'
import { DESTINATIONS, getDestination, getTransferPrice, isHotelRow } from '@/lib/airport-transfers'
import { AIRPORTS, AIRPORT_CODES } from '@/lib/airports'
import pointsFile from '@/lib/transfer-points.json'
import meta from '@/lib/transfer-points.meta.json'
import hotelsFile from '@/docs/partners/nassau-hotels.json'
import { roadIslandOf } from '@/lib/road-islands'
import {
  PLACE_MAX_DISTANCE_M, PLACE_STALE_MESSAGE, cleanPlaceText, distanceText, isPlaceOnRide, placeLine, pricedAsLine, withoutCountry,
  type PlaceOnRide,
} from '@/lib/unlisted-place'
import {
  COUNTRY_BOX, NOT_A_PRICE_REFERENCE, PLACE_CLAIM_TTL_S, PRICE_REFERENCES, inCountryBox, metresBetween, nearestReference,
  placeSecret, placeVerdict, quotePlace, readPlaceClaim, signPlaceClaim, verifyPlaceForRide, type PlaceClaim,
} from '@/lib/unlisted-place-server'

/**
 * A ride to a place that is not on the rate card, priced as the nearest hotel
 * that is (the owner's rule on the first of these sites, Nov 28 2026: "Nearest
 * hotel via Google"). Here a place is priced as a hotel on its own side of the
 * harbour, because a car can only get where a road goes: 500 metres of water
 * separate Paradise Island's hotels from East Bay Street's guesthouses, and
 * the cays round them have no road at all (lib/road-islands). The pure rules,
 * the hotel points they stand on, and the signature the checkout trusts.
 */

const POINTS = pointsFile.points as Record<string, number[]>
const SECRET = 'test-place-secret-0123456789'
const NOW = Date.UTC(2026, 10, 28, 15, 0, 0)
const HOUSE = (text: string) => {
  expect(text).not.toMatch(/[–—]/)
  expect(text).not.toMatch(/MAPL Tours(?! Bahamas)/)
  expect(text).not.toMatch(/collect you/i)
}
const pt = (id: string) => ({ lat: POINTS[id][0], lng: POINTS[id][1] })
const round5 = (n: number) => Math.round(n * 1e5) / 1e5
/** A point `metres` due south of another (a degree of latitude is 111,195 m on the mean sphere). */
const south = (p: { lat: number; lng: number }, metres: number) => ({ lat: p.lat - metres / 111_194.93, lng: p.lng })
const claimAt = (lat: number, lng: number, over: Partial<PlaceClaim> = {}): PlaceClaim => ({
  v: 1, p: 'ChIJtestPlaceId0001', la: round5(lat), lo: round5(lng),
  n: 'Villa Serenity', a: 'West Bay Street, Nassau', x: Math.floor(NOW / 1000) + 3600, ...over,
})
/** Coral Harbour, on the south coast: a car can reach it, and no hotel on the card is near. */
const CORAL_HARBOUR = { lat: 24.9817, lng: -77.461 }
/** East Bay Street on New Providence, just before the bridges, 800 metres from Atlantis over the water. */
const EAST_BAY_STREET = { lat: 25.0745, lng: -77.324 }
/** Blue Lagoon Island (Salt Cay): 4 km from Paradise Island's hotels, and nobody drives there. */
const BLUE_LAGOON = { lat: 25.1023, lng: -77.2676 }

describe('the hotel points (lib/transfer-points.json)', () => {
  const rateCard = DESTINATIONS.filter((d) => !d.id.endsWith('-other')).map((d) => d.id)
  const unplaced = meta.unplaced as Record<string, string>

  test('every hotel row on the rate card has a checked point or a written reason, never both, and no area row has one', () => {
    for (const id of rateCard) {
      const placed = id in POINTS
      const reason = unplaced[id]
      expect(placed !== Boolean(reason), id).toBe(true)
      if (reason) expect(reason.length, id).toBeGreaterThan(10)
    }
    for (const id of Object.keys(POINTS)) {
      expect(getDestination(id), id).toBeDefined()
      expect(id.endsWith('-other'), id).toBe(false)
    }
    for (const id of Object.keys(unplaced)) expect(rateCard, id).toContain(id)
    expect(Object.keys(unplaced)).toEqual(['warwick-paradise-island'])
  })

  test('every point is a pair of numbers in the country, and says where it came from', () => {
    const sources = meta.points as Record<string, { src: string; name: string }>
    expect(Object.keys(sources).sort()).toEqual(Object.keys(POINTS).sort())
    for (const [id, p] of Object.entries(POINTS)) {
      expect(p, id).toHaveLength(2)
      expect(inCountryBox(p[0], p[1]), id).toBe(true)
      // OpenStreetMap, or the hotel's own page on the country's tourism site where the map has none.
      expect(sources[id]?.src, id).toMatch(/^(osm:(node|way|relation)\/\d+|bahamas\.com)$/)
      expect(sources[id]?.name, id).toBe(getDestination(id)!.name)
    }
    expect(meta.credit).toMatch(/OpenStreetMap contributors, ODbL/)
  })

  test('each hotel stands on the point docs/partners/nassau-hotels.json found for it', () => {
    const hotels = new Map(hotelsFile.hotels.map((h) => [h.id, h]))
    for (const d of DESTINATIONS) {
      if (!d.hotelId) continue
      const h = hotels.get(d.hotelId)
      expect(h, d.id).toBeDefined()
      if (h!.lat == null || h!.lon == null) {
        expect(d.id in POINTS, d.id).toBe(false)
        continue
      }
      expect(POINTS[d.id], d.id).toEqual([Number(h!.lat.toFixed(5)), Number(h!.lon.toFixed(5))])
      expect((meta.points as Record<string, { src: string }>)[d.id].src, d.id).toBe(h!.src)
    }
  })

  test('each point stands in its own area: no hotel was matched to a namesake in another place', () => {
    // The north coast of New Providence runs west to east, and the areas follow it in order with no overlap: the
    // west end (Lyford Cay to Orange Hill), Cable Beach, downtown, the cruise port, Montagu. So the longest area is
    // held to its place along the coast, where a distance from its middle would let a wrong one through.
    const coast = ['lyford-cay', 'cable-beach', 'downtown', 'cruise-port', 'montagu']
    const span = (area: string) => {
      const lngs = Object.keys(POINTS).filter((id) => getDestination(id)!.area === area).map((id) => pt(id).lng)
      return { west: Math.min(...lngs), east: Math.max(...lngs) }
    }
    for (let i = 1; i < coast.length; i++) expect(span(coast[i]).west, `${coast[i]} starts east of ${coast[i - 1]}`).toBeGreaterThan(span(coast[i - 1]).east)
    // And every hotel is near its area's own point (docs/partners/nassau-hotels.json areaPoints): the west end is the
    // long one, 7 km from Old Fort Bay to Orange Hill.
    const AREA = new Map(hotelsFile.areaPoints.map((a) => [a.key, { lat: a.lat, lng: a.lon }]))
    for (const id of Object.keys(POINTS)) {
      const d = getDestination(id)!
      const km = metresBetween(AREA.get(d.area)!, pt(id)) / 1000
      expect(km <= (d.area === 'lyford-cay' ? 7 : 3.5), `${id} at ${km.toFixed(1)} km from ${d.area}`).toBe(true)
    }
  })

  test('and on the island its area is on: Paradise Island\'s hotels over the bridge, every other on New Providence', () => {
    for (const id of Object.keys(POINTS)) {
      const d = getDestination(id)!
      expect(roadIslandOf(pt(id).lat, pt(id).lng), id).toBe(d.area === 'paradise-island' ? 'paradise-island' : 'new-providence')
    }
  })
})

describe('which hotels a place may be priced as', () => {
  test('only hotels with a point, never an area row, and never the cruise port', () => {
    const ids = PRICE_REFERENCES.map((r) => r.id)
    // 39 hotels, less the one with no point (Warwick): 38.
    expect(ids.length).toBe(38)
    expect(ids.some((id) => id.endsWith('-other'))).toBe(false)
    expect(Object.keys(NOT_A_PRICE_REFERENCE)).toEqual(['nassau-cruise-port'])
    expect([...ids, 'nassau-cruise-port'].sort()).toEqual(Object.keys(POINTS).sort())
    for (const r of PRICE_REFERENCES) {
      expect(isHotelRow(getDestination(r.id)!), r.id).toBe(true)
      expect(getTransferPrice(r.id, 'one_way'), r.id).not.toBeNull()
      expect(r.airport, r.id).toBe(getDestination(r.id)!.airport)
    }
  })

  test('a place at a hotel is priced as that hotel, at no distance', () => {
    for (const id of ['atlantis-the-royal', 'grand-hyatt-baha-mar', 'graycliff-hotel', 'albany-bahamas']) {
      expect(nearestReference(pt(id).lat, pt(id).lng, 'NAS'), id).toEqual({ id, distanceM: 0 })
      expect(placeVerdict(pt(id).lat, pt(id).lng, 'NAS'), id).toEqual({ kind: 'priced', hotelId: id, distanceM: 0 })
      // With no airport named there is still only one to mean.
      expect(placeVerdict(pt(id).lat, pt(id).lng), id).toEqual({ kind: 'priced', hotelId: id, distanceM: 0 })
    }
  })

  test('a place by the cruise port is priced as its neighbours downtown, not as the pier', () => {
    const square = hotelsFile.areaPoints.find((a) => a.key === 'downtown')!
    const v = placeVerdict(square.lat, square.lon, 'NAS')
    if (v.kind !== 'priced') throw new Error('Parliament Square must be priced')
    expect(getDestination(v.hotelId)!.area).toBe('downtown')
    // Parliament Square is nearer the port than any hotel, and still the port is never the answer.
    expect(metresBetween({ lat: square.lat, lng: square.lon }, pt('nassau-cruise-port'))).toBeLessThan(v.distanceM)
  })

  test('two hotels mapped at one spot go to the same answer every time: the dearer fare, then the id', async () => {
    // No two hotels on the card share a point, so one is moved onto another's here: The Reef onto The Cove, at one fare.
    expect(new Set(PRICE_REFERENCES.map((r) => `${r.lat},${r.lng}`)).size).toBe(PRICE_REFERENCES.length)
    vi.resetModules()
    vi.doMock('@/lib/transfer-points.json', async (importOriginal) => {
      const real = (await importOriginal()) as { default: typeof pointsFile }
      return { default: { ...real.default, points: {
        ...real.default.points,
        'atlantis-the-reef': real.default.points['atlantis-the-cove'],
        'british-colonial-nassau': real.default.points['montagu-beach-inn'],
      } } }
    })
    try {
      const m = await import('@/lib/unlisted-place-server')
      const p = pt('atlantis-the-cove')
      const a = m.nearestReference(p.lat, p.lng, 'NAS')!
      expect(a).toEqual(m.nearestReference(p.lat, p.lng, 'NAS')!)
      expect(a).toEqual({ id: 'atlantis-the-cove', distanceM: 0 }) // same fare; 'atlantis-the-c' sorts before 'atlantis-the-r'
      // Montagu's fare is dearer than downtown's, so it wins although 'british-colonial-nassau' sorts first.
      const q = pt('montagu-beach-inn')
      expect(getTransferPrice('montagu-beach-inn', 'one_way')!).toBeGreaterThan(getTransferPrice('british-colonial-nassau', 'one_way')!)
      expect(m.nearestReference(q.lat, q.lng, 'NAS')).toEqual({ id: 'montagu-beach-inn', distanceM: 0 })
    } finally {
      vi.doUnmock('@/lib/transfer-points.json')
      vi.resetModules()
    }
  })

  test('the 3 km line: priced at 2.9 km from the only hotel near, by hand at 3.1 km', () => {
    // Albany, on the south-west coast, 3.3 km from its nearest neighbour; the points run due east of it, on the land.
    const best = 'albany-bahamas'
    const east = (metres: number) => ({ lat: pt(best).lat, lng: pt(best).lng + metres / (111_194.93 * Math.cos((pt(best).lat * Math.PI) / 180)) })
    const near = east(2900)
    const far = east(3100)
    for (const o of PRICE_REFERENCES) {
      if (o.id === best) continue
      expect(metresBetween(o, near), o.id).toBeGreaterThan(3100)
      expect(metresBetween(o, far), o.id).toBeGreaterThan(3100)
    }
    expect(roadIslandOf(near.lat, near.lng)).toBe('new-providence')
    expect(roadIslandOf(far.lat, far.lng)).toBe('new-providence')
    expect(placeVerdict(near.lat, near.lng, 'NAS')).toMatchObject({ kind: 'priced', hotelId: best })
    expect(placeVerdict(far.lat, far.lng, 'NAS')).toMatchObject({ kind: 'too_far', nearestId: best })
    expect(PLACE_MAX_DISTANCE_M).toBe(3000)
  })

  test('a place far from every hotel on the card is priced by hand: Coral Harbour', () => {
    expect(placeVerdict(CORAL_HARBOUR.lat, CORAL_HARBOUR.lng, 'NAS')).toMatchObject({ kind: 'too_far', nearestId: 'albany-bahamas' })
  })
})

describe('only where a road goes', () => {
  test('a place on East Bay Street is priced on its own side, not as the hotels across the harbour', () => {
    // By the bridges: a Paradise Island hotel is the nearest of all as the crow flies.
    const p = EAST_BAY_STREET
    expect(roadIslandOf(p.lat, p.lng)).toBe('new-providence')
    const crow = PRICE_REFERENCES.map((r) => ({ id: r.id, m: metresBetween(r, p) })).sort((a, b) => a.m - b.m)[0]
    expect(getDestination(crow.id)!.area).toBe('paradise-island')
    const v = placeVerdict(p.lat, p.lng, 'NAS')
    if (v.kind !== 'priced') throw new Error('must be priced')
    expect(getDestination(v.hotelId)!.area).toBe('montagu')
    expect(v.distanceM).toBeGreaterThan(crow.m)
  })

  test('and a villa on Paradise Island as Paradise Island, the bridge toll in its fare', () => {
    const v = placeVerdict(25.085, -77.2945, 'NAS') // Ocean Club Estates
    if (v.kind !== 'priced') throw new Error('must be priced')
    expect(getDestination(v.hotelId)!.area).toBe('paradise-island')
  })

  test('a cay with no road is never sold as a ride, however near its hotels are', () => {
    for (const [name, p] of Object.entries({
      'Blue Lagoon Island': BLUE_LAGOON,
      'Balmoral Island': { lat: 25.0925, lng: -77.405 },
      'Rose Island': { lat: 25.0873, lng: -77.2188 },
      'Athol Island': { lat: 25.083, lng: -77.276 },
      'the harbour itself, mid-channel': { lat: 25.077, lng: -77.3125 },
    })) {
      expect(roadIslandOf(p.lat, p.lng), name).toBeNull()
      expect(placeVerdict(p.lat, p.lng, 'NAS'), name).toEqual({ kind: 'too_far', nearestId: null, distanceM: null })
    }
    // Balmoral Island is inside the 3 km line of a hotel we price, so the distance alone would have sold it.
    expect(Math.min(...PRICE_REFERENCES.map((r) => metresBetween(r, { lat: 25.0925, lng: -77.405 })))).toBeLessThan(PLACE_MAX_DISTANCE_M)
  })

  test('another island of The Bahamas is priced by hand, and nothing in Nassau is named as near it', () => {
    for (const [name, lat, lng] of [['Freeport', 26.5333, -78.7], ['George Town, Exuma', 23.5167, -75.7833], ['Dunmore Town, Harbour Island', 25.5006, -76.6364]] as const) {
      expect(inCountryBox(lat, lng), name).toBe(true)
      expect(placeVerdict(lat, lng, 'NAS'), name).toEqual({ kind: 'too_far', nearestId: null, distanceM: null })
    }
  })

  test('not a number is nowhere', () => {
    for (const [lat, lng] of [[NaN, -77.3], [25.07, NaN], [Infinity, -77.3]]) expect(roadIslandOf(lat, lng)).toBeNull()
  })
})

describe('the signature', () => {
  test('a signed claim reads back exactly, and only with our key, unexpired and in the country', () => {
    const c = claimAt(25.06, -77.4)
    const token = signPlaceClaim(c, SECRET)
    expect(readPlaceClaim(token, SECRET, NOW)).toEqual(c)
    expect(readPlaceClaim(token, 'another-secret-0123456789', NOW)).toBeNull()
    expect(readPlaceClaim(token, SECRET, (c.x + 1) * 1000)).toBeNull()
    expect(readPlaceClaim(signPlaceClaim({ ...c, x: Math.floor(NOW / 1000) + PLACE_CLAIM_TTL_S + 3600 }, SECRET), SECRET, NOW)).toBeNull()
    expect(readPlaceClaim(signPlaceClaim({ ...c, la: 29.0 }, SECRET), SECRET, NOW)).toBeNull()
    expect(readPlaceClaim(signPlaceClaim({ ...c, la: 18.4655, lo: -66.1057 }, SECRET), SECRET, NOW)).toBeNull() // San Juan, Puerto Rico
    expect(readPlaceClaim(signPlaceClaim({ ...c, p: 'bad id!' }, SECRET), SECRET, NOW)).toBeNull()
    expect(readPlaceClaim(signPlaceClaim({ ...c, n: '', a: ' ' }, SECRET), SECRET, NOW)).toBeNull()
  })

  test('any change to the payload or the mac, or a malformed token, is refused', () => {
    const token = signPlaceClaim(claimAt(25.06, -77.4), SECRET)
    const [payload, mac] = token.split('.')
    const moved = Buffer.from(JSON.stringify({ ...claimAt(25.06, -77.4), la: 25.07 })).toString('base64url')
    expect(readPlaceClaim(`${moved}.${mac}`, SECRET, NOW)).toBeNull()
    expect(readPlaceClaim(`${payload}.${mac.slice(0, -2)}AA`, SECRET, NOW)).toBeNull()
    for (const bad of [undefined, null, 42, '', 'abc', `${payload}.${mac}.x`, `${payload}`, 'a'.repeat(1201), `${payload}!.${mac}`]) {
      expect(readPlaceClaim(bad, SECRET, NOW)).toBeNull()
    }
  })

  test('the key is the cart reminders key (or the mention or trip-tips key), at least 16 characters', () => {
    expect(placeSecret({ CART_REMINDER_SECRET: 'a'.repeat(16) } as unknown as NodeJS.ProcessEnv)).toBe('a'.repeat(16))
    expect(placeSecret({ MENTIONS_SECRET: 'b'.repeat(20) } as unknown as NodeJS.ProcessEnv)).toBe('b'.repeat(20))
    expect(placeSecret({ TRIP_TIPS_SECRET: 'c'.repeat(32) } as unknown as NodeJS.ProcessEnv)).toBe('c'.repeat(32))
    expect(placeSecret({ CART_REMINDER_SECRET: 'short' } as unknown as NodeJS.ProcessEnv)).toBeNull()
    expect(placeSecret({} as unknown as NodeJS.ProcessEnv)).toBeNull()
  })
})

describe('the quote (what /api/places/quote answers)', () => {
  const villa = (lat: number, lng: number) => ({ id: 'ChIJvillaPlaceId001', name: 'Villa Serenity', address: 'West Bay Street, Nassau, The Bahamas', lat, lng })
  const env = { CART_REMINDER_SECRET: SECRET } as unknown as NodeJS.ProcessEnv

  test('within 3 km: the hotel, the distance, and a token the checkout accepts for that hotel only', () => {
    const at = south(pt('breezes-bahamas'), 330)
    const q = quotePlace(villa(at.lat, at.lng), SECRET, NOW, 'NAS')!
    expect(q.kind).toBe('priced')
    if (q.kind !== 'priced') return
    expect(q.place).toEqual({ id: 'ChIJvillaPlaceId001', name: 'Villa Serenity', address: 'West Bay Street, Nassau', label: 'Villa Serenity, West Bay Street, Nassau' })
    const again = placeVerdict(round5(at.lat), round5(at.lng), 'NAS')
    expect(again).toEqual({ kind: 'priced', hotelId: q.hotel.id, distanceM: q.distanceM })
    expect(getDestination(q.hotel.id)!.area).toBe('cable-beach')
    expect(q.hotel.name).toBe(getDestination(q.hotel.id)!.name)
    expect(verifyPlaceForRide({ token: q.token }, q.hotel.id, NOW, env)).toEqual({
      ok: true,
      place: { id: 'ChIJvillaPlaceId001', name: 'Villa Serenity', address: 'West Bay Street, Nassau', label: 'Villa Serenity, West Bay Street, Nassau', hotelId: q.hotel.id, distanceM: q.distanceM },
    })
    expect(readPlaceClaim(q.token, SECRET, NOW)!.x).toBe(Math.floor(NOW / 1000) + PLACE_CLAIM_TTL_S)
  })

  // Halfway between two hotels, a metre of rounding decides which is nearer; on the 3 km line, whether one is near
  // enough. On the sister sites, until Dec 20 2026, the exact point and the rounded point that is signed were both
  // judged, and where they disagreed the guest was told the place could not be checked.
  test('a place as far from one hotel as from another has an answer, and checkout agrees with every price', () => {
    const failed: string[] = []
    let pairs = 0, priced = 0
    PRICE_REFERENCES.forEach((a, i) => PRICE_REFERENCES.slice(i + 1).forEach((b) => {
      if (a.island !== b.island || metresBetween(a, b) > 2 * PLACE_MAX_DISTANCE_M - 100) return
      pairs++
      for (let dLat = -15; dLat <= 15; dLat++) {
        for (let dLng = -4; dLng <= 4; dLng++) {
          const lat = (a.lat + b.lat) / 2 + dLat * 1.3e-6, lng = (a.lng + b.lng) / 2 + dLng * 1.3e-6
          const q = quotePlace(villa(lat, lng), SECRET, NOW, 'NAS')
          if (q?.kind === 'priced') { priced++; if (!verifyPlaceForRide({ token: q.token }, q.hotel.id, NOW, env).ok) failed.push(`${a.id} / ${b.id}`) }
          // Halfway along a curved shore can be water, which no car reaches: by hand, never no answer.
          else if (q?.kind !== 'too_far' || roadIslandOf(round5(lat), round5(lng)) !== null) failed.push(`${a.id} / ${b.id}`)
        }
      }
    }))
    expect(pairs).toBeGreaterThan(200)
    expect(priced).toBeGreaterThan(pairs * 200)
    expect(Array.from(new Set(failed))).toEqual([])
  })

  test('on the 3 km line of any hotel, and all along the harbour, a place is priced or priced by hand, never left without an answer', () => {
    const kinds = new Set<string | undefined>()
    const judge = (lat: number, lng: number) => {
      const q = quotePlace(villa(lat, lng), SECRET, NOW, 'NAS')
      if (q?.kind === 'priced') expect(verifyPlaceForRide({ token: q.token }, q.hotel.id, NOW, env).ok).toBe(true)
      kinds.add(q?.kind)
    }
    for (const r of PRICE_REFERENCES) {
      for (let bearing = 0; bearing < 360; bearing += 15) {
        const t = (bearing * Math.PI) / 180
        for (let m = 2998; m <= 3002; m += 0.5) {
          judge(r.lat + (m * Math.cos(t)) / 111_194.93, r.lng + (m * Math.sin(t)) / (111_194.93 * Math.cos((r.lat * Math.PI) / 180)))
        }
      }
    }
    // Both shores of Nassau Harbour and the water between them, metre by metre across.
    for (let lng = -77.345; lng <= -77.29; lng += 0.005) for (let lat = 25.07; lat <= 25.09; lat += 0.00009) judge(lat, lng)
    expect(kinds).toEqual(new Set(['priced', 'too_far']))
  })

  test('further than 3 km: no token, and the nearest hotel named for the sentence', () => {
    const q = quotePlace(villa(CORAL_HARBOUR.lat, CORAL_HARBOUR.lng), SECRET, NOW, 'NAS')!
    expect(q.kind).toBe('too_far')
    expect(q).not.toHaveProperty('token')
    if (q.kind === 'too_far') {
      expect(q.nearest!.name).toBe('Albany')
      expect(q.nearest!.distanceM).toBeGreaterThan(3000)
    }
  })

  test('where no car goes: no token, and no hotel named as if it were near', () => {
    for (const p of [BLUE_LAGOON, { lat: 26.5333, lng: -78.7 }]) {
      const q = quotePlace(villa(p.lat, p.lng), SECRET, NOW, 'NAS')!
      expect(q).toMatchObject({ kind: 'too_far', nearest: null })
      expect(q).not.toHaveProperty('token')
    }
  })

  test('outside the country, or with nothing to call it: no quote', () => {
    expect(quotePlace(villa(18.4655, -66.1057), SECRET, NOW, 'NAS')).toBeNull() // San Juan, Puerto Rico
    expect(quotePlace(villa(19.8, -70.7), SECRET, NOW, 'NAS')).toBeNull() // Puerto Plata
    expect(quotePlace({ ...villa(25.06, -77.4), name: ' ', address: '' }, SECRET, NOW, 'NAS')).toBeNull()
    expect(quotePlace({ ...villa(25.06, -77.4), id: 'x' }, SECRET, NOW, 'NAS')).toBeNull()
  })
})

describe("the checkout's check", () => {
  const env = { CART_REMINDER_SECRET: SECRET } as unknown as NodeJS.ProcessEnv
  const near = south(pt('breezes-bahamas'), 330)
  const token = signPlaceClaim(claimAt(near.lat, near.lng), SECRET)
  const hotelId = placeVerdict(round5(near.lat), round5(near.lng), 'NAS')
  if (hotelId.kind !== 'priced') throw new Error('fixture must be priced')

  test('the right token for the hotel it is priced as passes', () => {
    expect(verifyPlaceForRide({ token }, hotelId.hotelId, NOW, env).ok).toBe(true)
  })

  test('any other hotel, an area row, extra keys, no key, or an expired token: refused with the one sentence', () => {
    const refused = [
      verifyPlaceForRide({ token }, 'sandals-bahamas-nassau' === hotelId.hotelId ? 'grand-hyatt-baha-mar' : 'sandals-bahamas-nassau', NOW, env),
      verifyPlaceForRide({ token }, 'atlantis-the-royal', NOW, env),
      verifyPlaceForRide({ token }, 'cable-beach-other', NOW, env),
      verifyPlaceForRide({ token }, 'nassau-cruise-port', NOW, env),
      verifyPlaceForRide({ token, hotelId: hotelId.hotelId }, hotelId.hotelId, NOW, env),
      verifyPlaceForRide({}, hotelId.hotelId, NOW, env),
      verifyPlaceForRide(token, hotelId.hotelId, NOW, env),
      verifyPlaceForRide([token], hotelId.hotelId, NOW, env),
      verifyPlaceForRide(null, hotelId.hotelId, NOW, env),
      verifyPlaceForRide({ token }, hotelId.hotelId, NOW, {} as unknown as NodeJS.ProcessEnv),
      verifyPlaceForRide({ token }, hotelId.hotelId, NOW + 2 * 3600_000, env),
      verifyPlaceForRide({ token }, 'no-such-hotel', NOW, env),
    ]
    for (const r of refused) expect(r).toEqual({ ok: false, message: PLACE_STALE_MESSAGE })
  })

  test('a signed place no car reaches, or far from every hotel, never passes, whatever it names', () => {
    for (const p of [CORAL_HARBOUR, BLUE_LAGOON]) {
      const k = signPlaceClaim(claimAt(p.lat, p.lng), SECRET)
      for (const d of ['albany-bahamas', 'atlantis-the-royal', 'sunrise-beach-club', 'south-ocean-other', 'pop-casa-marina-beach-and-reef']) {
        expect(verifyPlaceForRide({ token: k }, d, NOW, env).ok, d).toBe(false)
      }
    }
  })

  test('a hotel across the harbour never passes for a place on this side, however near', () => {
    const k = signPlaceClaim(claimAt(EAST_BAY_STREET.lat, EAST_BAY_STREET.lng), SECRET)
    for (const r of PRICE_REFERENCES.filter((x) => x.island === 'paradise-island')) expect(verifyPlaceForRide({ token: k }, r.id, NOW, env).ok, r.id).toBe(false)
  })
})

describe('the words', () => {
  test('a place is named once, without the country however Google writes it', () => {
    expect(placeLine('Villa Serenity', 'West Bay Street, Nassau, The Bahamas')).toBe('Villa Serenity, West Bay Street, Nassau')
    expect(placeLine('12 Eastern Road', '12 Eastern Road, Nassau, Bahamas')).toBe('12 Eastern Road, Nassau')
    expect(placeLine('', 'Love Beach, Nassau, New Providence, The Bahamas')).toBe('Love Beach, Nassau, New Providence')
    expect(placeLine('Villa X', '')).toBe('Villa X')
    expect(withoutCountry('Paradise Island, The Bahamas')).toBe('Paradise Island')
    expect(withoutCountry('Paradise Island, BAHAMAS')).toBe('Paradise Island')
    // A name that ends in the word is left whole: only the country after the last comma goes.
    expect(withoutCountry('Breezes Resort & Spa Bahamas')).toBe('Breezes Resort & Spa Bahamas')
  })

  test('control characters and line breaks never reach a booking; length is capped', () => {
    expect(cleanPlaceText('Villa\u0000  Serenity\n\t', 100)).toBe('Villa Serenity')
    expect(cleanPlaceText('a'.repeat(150), 100)).toHaveLength(100)
    expect(cleanPlaceText(42, 100)).toBe('')
  })

  test('distances read as a guest says them', () => {
    expect(distanceText(0)).toBe('10 m')
    expect(distanceText(347)).toBe('350 m')
    expect(distanceText(1000)).toBe('1 km')
    expect(distanceText(1234)).toBe('1.2 km')
    expect(distanceText(2960)).toBe('3 km')
  })

  test('the sentences keep the house rules', () => {
    const line = pricedAsLine({ hotelName: 'Breezes Resort & Spa Bahamas', distanceM: 1234 })
    expect(line).toBe('Priced as Breezes Resort & Spa Bahamas, the nearest hotel on our list (1.2 km away).')
    HOUSE(line)
    HOUSE(PLACE_STALE_MESSAGE)
  })
})

describe('a place on a cart line (shape only; the server checks the signature)', () => {
  const ok: PlaceOnRide = {
    id: 'ChIJvillaPlaceId001', name: 'Villa Serenity', address: 'West Bay Street, Nassau', label: 'Villa Serenity, West Bay Street, Nassau',
    hotelId: 'breezes-bahamas', hotelName: 'Breezes Resort & Spa Bahamas', distanceM: 330, token: 'abc.def',
  }
  test('a well-formed place for this line passes; anything off is not a place', () => {
    expect(isPlaceOnRide(ok, 'breezes-bahamas')).toBe(true)
    expect(isPlaceOnRide(ok, 'sandals-bahamas-nassau')).toBe(false)
    for (const bad of [
      { ...ok, id: 'x' }, { ...ok, label: '' }, { ...ok, distanceM: 3001 }, { ...ok, distanceM: -1 }, { ...ok, distanceM: NaN },
      { ...ok, token: '' }, { ...ok, token: 'a'.repeat(1201) }, { ...ok, name: 'a'.repeat(101) }, null, [], 'place',
    ]) expect(isPlaceOnRide(bad, 'breezes-bahamas')).toBe(false)
  })
  test('every row id on the card is one a cart line can carry', () => {
    for (const d of DESTINATIONS) {
      if (d.id.endsWith('-other')) continue
      expect(isPlaceOnRide({ ...ok, hotelId: d.id, hotelName: d.name }, d.id), d.id).toBe(true)
    }
  })
  test('the box around The Bahamas is the country, with the Florida coast left to Google\'s own answer', () => {
    for (const code of AIRPORT_CODES) expect(inCountryBox(AIRPORTS[code].lat, AIRPORTS[code].lng), code).toBe(true)
    expect(inCountryBox(26.69, -79.0)).toBe(true) // West End, Grand Bahama
    expect(inCountryBox(27.26, -78.4)).toBe(true) // Walker's Cay, the north
    expect(inCountryBox(20.91, -73.67)).toBe(true) // Matthew Town, Inagua, the south
    expect(inCountryBox(22.37, -72.97)).toBe(true) // Mayaguana, the east
    expect(COUNTRY_BOX.minLat).toBeLessThan(20.91)
    expect(inCountryBox(18.4655, -66.1057)).toBe(false) // San Juan, Puerto Rico
    expect(inCountryBox(19.7579, -70.57)).toBe(false) // Puerto Plata's airport
    expect(inCountryBox(18.5037, -77.9134)).toBe(false) // Montego Bay's airport
    expect(inCountryBox(25.76, -80.9)).toBe(false) // the Everglades, west of the box
    expect(inCountryBox(NaN, -77)).toBe(false)
  })
})
