import { zoneLine } from '../airport-transfers'

/**
 * A ride's area and its airport in one line, said the way the ride runs: "Cable Beach & Baha Mar, from Nassau
 * airport", or "..., to Nassau airport" for a ride that only goes there. zoneLine names the pair for any ride, so it
 * always says "from", which told a guest on their way home that they were being driven from the airport.
 */
export function rideLine(zone: unknown, leg: { arrivalAt?: string | null; departureAt?: string | null }): string {
  const line = zoneLine(zone)
  return leg.departureAt && !leg.arrivalAt ? line.replace(', from ', ', to ') : line
}
