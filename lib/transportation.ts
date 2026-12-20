/**
 * Named places for the day planner's drive times: the towns our tours pick up around, one per tour region.
 * lib/day-route resolves a place name here (locationKey, exact then by substring) and reads the drive between two
 * points from lib/drive-times.json, which scripts/build-drive-times.mts builds from these coordinates over
 * OpenStreetMap roads: moving or adding one means building the table again (tests/unit/drive-times.spec.ts fails
 * otherwise).
 */
export const LOCATIONS: Record<string, { lat: number; lng: number }> = {
  // The town our tours pick up around, at a point on a road (the drive-time build refuses one more than 600 m off).
  Nassau: { lat: 25.07779, lng: -77.34048 }, // nassau
}

/** Great-circle km, no road correction (drive times come from the routed table, lib/drive-times). */
export function straightLineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371
  const dLat = (b.lat - a.lat) * Math.PI / 180
  const dLng = (b.lng - a.lng) * Math.PI / 180
  const x = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) *
    Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x))
}

/**
 * The LOCATIONS name a place resolves to: itself when it is one, otherwise
 * the first name it contains or is contained in ("Downtown Nassau"
 * is Nassau). Null when nothing matches.
 */
export function locationKey(location: string): string | null {
  if (LOCATIONS[location]) return location
  const key = Object.keys(LOCATIONS).find(k =>
    location.toLowerCase().includes(k.toLowerCase()) ||
    k.toLowerCase().includes(location.toLowerCase())
  )
  return key ?? null
}

export function getCoords(location: string): { lat: number; lng: number } | null {
  const key = locationKey(location)
  return key ? LOCATIONS[key] : null
}
