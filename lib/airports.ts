/**
 * The airport our transport partner meets flights at: Lynden Pindling International (NAS), the one airport Nassau and
 * Paradise Island have. The code keeps a table of airports, as its sister site has four, and every ride carries its
 * own (booking_items.airport, the code), so a second one (Freeport, Exuma) is a row here and on the fare card, never
 * a search for a typed name. Everything that names an airport reads it from this table, and everything that offers a
 * choice of airports offers none while there is one.
 *
 * The name is the airport's own. Pure data: safe in the browser, the server and the emails.
 */
import { COUNTRY } from './region'

export const AIRPORT_CODES = ['NAS'] as const
export type AirportCode = (typeof AIRPORT_CODES)[number]

export interface Airport {
  code: AirportCode
  /** Its full name, as signs and boarding passes print it. */
  name: string
  /** What a guest calls it: "Nassau airport". */
  short: string
  /** The town it serves, for "near Nassau". */
  city: string
  /** The island it is on. */
  province: string
  /** The terminal where flights from the United States and abroad arrive (OpenStreetMap). */
  lat: number
  lng: number
}

export const AIRPORTS: Record<AirportCode, Airport> = {
  NAS: { code: 'NAS', name: 'Lynden Pindling International Airport', short: 'Nassau airport', city: 'Nassau', province: 'New Providence', lat: 25.0499, lng: -77.4674 },
}

/** The airport most rides start from: the only one, while there is one. */
export const HOME_AIRPORT: AirportCode = AIRPORT_CODES[0]

/** Whether a guest has an airport to choose. False here: a page with one airport names it and asks nothing. */
export const MANY_AIRPORTS = (AIRPORT_CODES as readonly string[]).length > 1

export function isAirportCode(v: unknown): v is AirportCode {
  return typeof v === 'string' && (AIRPORT_CODES as readonly string[]).includes(v)
}

/** The airport a stored ride names, or null for anything else (an old row, a typo). */
export function airportOf(code: unknown): Airport | null {
  return isAirportCode(code) ? AIRPORTS[code] : null
}

/** "Lynden Pindling International Airport (NAS)": the form a pickup or drop-off line prints. */
export function airportLabel(code: unknown): string {
  const a = airportOf(code)
  return a ? `${a.name} (${a.code})` : 'the airport'
}

/** "Lynden Pindling International Airport (NAS), Nassau": a pickup or drop-off line in an email or a message. */
export function airportLine(code: unknown): string {
  const a = airportOf(code)
  return a ? `${a.name} (${a.code}), ${a.city}` : 'the airport'
}

/** "Lynden Pindling International Airport (NAS), Nassau, The Bahamas": for a calendar event's location or a map search. */
export function airportPlace(code: unknown): string {
  const a = airportOf(code)
  return a ? `${a.name} (${a.code}), ${a.city}, ${COUNTRY}` : COUNTRY
}

/**
 * The airport of a stored ride: its own `airport` column when that names one, else the zone's prefix
 * ("NAS:cable-beach" is Nassau's), which every ride on this site carries. Null for anything else.
 */
export function rideAirport(airport: unknown, zone?: unknown): AirportCode | null {
  if (isAirportCode(airport)) return airport
  const prefix = typeof zone === 'string' ? zone.split(':')[0] : ''
  return isAirportCode(prefix) ? prefix : null
}
