/**
 * Prices as the journal quotes them.
 *
 * Ours are worked out from the fare card and the tours' rate cards with the functions checkout charges with, and never
 * typed: a typed price goes stale the day a rate changes, and the prices desk (/admin/tour-rates) changes one with no
 * code at all. A rate published there reaches every post with the deploy that publishes it.
 *
 * The government's taxi fares, which the guides set beside ours, are typed once, here, from the law itself (TAXI,
 * below). A reader can tell the two apart: ours is "$61", anyone else's price is "US$44".
 */
import { experiences, isZonePriced, tourPrice, zoneSells, zonesSold, type TourPricing } from './experiences'
import type { TourZone } from './tour-zones'
import { DESTINATIONS, cheapestFare, extraGuestWords, getTransferPrice, type TransferTripType } from './airport-transfers'
import { HOME_AIRPORT } from './airports'

const tour = (id: number) => {
  const e = experiences.find((x) => x.id === id)
  if (!e) throw new Error(`A blog post quotes tour ${id}, which is not in the catalog`)
  return e
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Our tours                                                                                                           */
/* ------------------------------------------------------------------------------------------------------------------ */

/**
 * "$180": the all-in price for this party. For a tour sold from several pickup areas this is the cheapest area's
 * price, a "from"; a price from one named area goes through blogInArea below, never through here.
 */
export function blogPrice(id: number, party: number): string {
  return `$${blogPriceNumber(id, party)}`
}
/** 180: the same as a number, for setting it beside another. */
export const blogPriceNumber = (id: number, party: number): number => tourPrice(tour(id).pricing, party)

/**
 * A clause that quotes a tour's price from ONE pickup area, with what to say instead if the card stops selling the tour
 * from there.
 *
 * `sold` is handed that area's price for the party ("$180") and one guest's share of it, rounded up ("$36"), and returns
 * the clause: "$180 for up to five people, picked up in Nassau". `otherwise` is printed in its place once the area is
 * not on the card: usually the tour's headline price.
 *
 * Why two wordings and no error: the prices desk can leave an area out of a card. tourPrice then answers with the
 * cheapest area's price, which beside the words "picked up in Nassau" would be a false sentence. Throwing would be
 * worse: it fails the build, the build is what publishes the desk's save, and so a price change saved together with
 * the dropped area would never go live, with nothing on the desk to say why. So the area's name and its price travel
 * together through this one function, and the post keeps a true sentence either way.
 * tests/unit/blog-tour-prices.spec.ts fails when any post is on its `otherwise` wording, the cue to rewrite the passage.
 */
export function areaClause(pricing: TourPricing, party: number, zone: TourZone, sold: (price: string, share: string) => string, otherwise: string): string {
  if (!(isZonePriced(pricing) && zoneSells(pricing, zone))) return otherwise
  const total = tourPrice(pricing, party, zone)
  return sold(`$${total}`, `$${Math.ceil(total / party)}`)
}

/** Every clause a post printed on its `otherwise` wording, since this module loaded. Empty while every quoted area is sold. */
export const BLOG_AREA_FALLBACKS: Array<{ id: number; zone: TourZone }> = []

/** areaClause for a tour in the catalogue: see there. */
export function blogInArea(id: number, party: number, zone: TourZone, sold: (price: string, share: string) => string, otherwise: string): string {
  const pricing = tour(id).pricing
  if (!(isZonePriced(pricing) && zoneSells(pricing, zone))) BLOG_AREA_FALLBACKS.push({ id, zone })
  return areaClause(pricing, party, zone, sold, otherwise)
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']

/**
 * What a tour's headline price buys, as the words after it: "for up to five people" for a group price, "for one person"
 * where every guest adds to it, "per person" otherwise. Read from the card, so a tour that changes how it is priced
 * changes its sentence.
 */
export function blogUnit(id: number): string {
  const p = tour(id).pricing
  if (p.mode !== 'group') return 'per person'
  if (p.perPersonAddon) return 'for one person'
  return `for up to ${WORDS[p.tierMax] ?? String(p.tierMax)} people`
}

/**
 * "$36": what each guest pays when a party of this size splits the tour's price, rounded up to the dollar so a post
 * never says less than the share. One named pickup area's share comes from blogInArea.
 */
export function blogShare(id: number, party: number): string {
  return `$${Math.ceil(tourPrice(tour(id).pricing, party) / party)}`
}

/** True for a tour sold at one price for the party (a flat group rate, with no per-guest add-on). */
export function blogIsGroupPrice(id: number): boolean {
  const p = tour(id).pricing
  return p.mode === 'group' && !p.perPersonAddon
}

/**
 * " rather than per head" after a group price, and nothing after any other: the contrast is only true of a tour priced
 * for the party.
 */
export function blogNotPerHead(id: number): string {
  return blogIsGroupPrice(id) ? ' rather than per head' : ''
}

/**
 * "$180 for up to five people": the headline price and its unit, with a "from" when it depends on the pickup area. A
 * tour sold from one area has one price, so no "from": every tour here picks up in one region (lib/tour-zones).
 */
export function blogFrom(id: number): string {
  const e = tour(id)
  const varies = isZonePriced(e.pricing) && zonesSold(e.pricing).length > 1
  return `${varies ? 'from ' : ''}$${tourPrice(e.pricing, 1)} ${blogUnit(id)}`
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Our rides                                                                                                           */
/* ------------------------------------------------------------------------------------------------------------------ */

/**
 * Every price one ride area's hotels charge from Nassau airport, for a party of this size. The area is its key
 * ("paradise-island"); one that is not on the card fails the build here, rather than print "$0".
 */
function ridePrices(area: string, trip: TransferTripType, party: number): number[] {
  const prices = DESTINATIONS.filter((d) => d.zone === `${HOME_AIRPORT}:${area}`)
    .map((d) => getTransferPrice(d.id, trip, party))
    .filter((p): p is number => p !== null && p > 0)
  if (!prices.length) throw new Error(`A blog post quotes rides to ${area}, and the fare card sells none from ${HOME_AIRPORT}`)
  return prices
}

/**
 * "$61": a private ride from Nassau airport to an area, for a party of this size (1, the default, is the fare for one
 * or two guests). "$61 to $70" when the card prices the area's hotels apart.
 */
export function blogRide(area: string, trip: TransferTripType = 'one_way', party = 1): string {
  const prices = ridePrices(area, trip, party)
  const [min, max] = [Math.min(...prices), Math.max(...prices)]
  return min === max ? `$${min}` : `$${min} to $${max}`
}

/** 61: the lowest fare to an area, as a number, for working out a difference. */
export function blogRideLowest(area: string, trip: TransferTripType = 'one_way', party = 1): number {
  return Math.min(...ridePrices(area, trip, party))
}

/** "$27": the cheapest fare on the whole card, for "from $27 one way". */
export function blogRideCheapest(trip: TransferTripType = 'one_way'): string {
  const n = cheapestFare(trip)
  if (!(n > 0)) throw new Error('A blog post quotes the cheapest ride, and the fare card is empty')
  return `$${n}`
}

/** "$4 to $6": what each guest past the first two adds, one way unless said otherwise (lib/airport-transfers). */
export const blogRideExtra = (trip: TransferTripType = 'one_way') => extraGuestWords(trip)

/* ------------------------------------------------------------------------------------------------------------------ */
/* The government's taxi fares                                                                                         */
/* ------------------------------------------------------------------------------------------------------------------ */

/**
 * The legal taxi fares for New Providence and Paradise Island: the most a driver may charge, for up to two passengers,
 * in US dollars (the Bahamian dollar is worth the same). Both regulations were made on March 18 2024:
 *  - Road Traffic (Taxi-Cab) (New Providence Zone Fares) (Amendment) Regulations, 2024, S.I. No. 14 of 2024: the fares
 *    between zones and each extra passenger;
 *  - Taxi-Cab Maximum Fares (Amendment) Regulations, 2024, S.I. No. 15 of 2024: bags, and hire by the hour.
 * The toll is the Paradise Island bridge's, which taxis add (nassaulpia.com/to-from/taxis).
 *
 * `fromAirport` is keyed by our own ride areas, as docs/partners/nassau-fares.json matches each to its zone, and
 * tests/unit/blog-ride-prices.spec.ts holds these figures to that record. When the fares change, change both.
 */
export const TAXI = {
  fromAirport: {
    'paradise-island': 44, 'cable-beach': 29, downtown: 36, 'cruise-port': 39, 'lyford-cay': 29, 'south-ocean': 35, montagu: 47,
  } as Readonly<Record<string, number>>,
  /** Between the places visitors go most. The law's table gives each pair the same fare both ways. */
  between: {
    'cable-beach': { downtown: 20, 'cruise-port': 20, 'paradise-island': 26 },
    downtown: { 'cruise-port': 12, 'paradise-island': 14 },
    'cruise-port': { 'paradise-island': 14 },
  } as Readonly<Record<string, Readonly<Record<string, number>>>>,
  includedPassengers: 2,
  extraPassenger: 4.4,
  bridgeToll: 2,
  /** Past two pieces each. */
  extraBag: 2.2,
  largeBag: 3.3,
  /** By the hour: a cab for up to five passengers, and any larger one. Then for each further half hour. */
  firstHour: { upToFive: 60.5, larger: 77 },
  halfHour: { upToFive: 29.7, larger: 38.5 },
} as const

/** "US$44", "US$4.40": a price that is not ours. */
export const usd = (n: number): string => `US$${Number.isInteger(n) ? n : n.toFixed(2)}`

const onIsland = (zone: string) => zone === 'paradise-island'
const cents = (n: number) => Math.round(n * 100) / 100
const extras = (party: number) => Math.max(0, party - TAXI.includedPassengers) * TAXI.extraPassenger

/** 54.8: the legal taxi fare from the airport to an area for a party of this size, the bridge toll included where there is one. */
export function taxiFromAirport(area: string, party = 2): number {
  const fare = TAXI.fromAirport[area]
  if (!fare) throw new Error(`A blog post quotes a taxi to ${area}, and the zone fares on record have no such area`)
  return cents(fare + extras(party) + (onIsland(area) ? TAXI.bridgeToll : 0))
}

/** 14: the legal taxi fare between two of the places on record, for two, before any bridge toll. */
export function taxiBetween(a: string, b: string): number {
  if (a === 'airport' || b === 'airport') {
    const fare = TAXI.fromAirport[a === 'airport' ? b : a]
    if (fare) return fare
  }
  const fare = TAXI.between[a]?.[b] ?? TAXI.between[b]?.[a]
  if (!fare) throw new Error(`A blog post quotes a taxi between ${a} and ${b}, which is not on record`)
  return fare
}

/** 238.7: a taxi hired by the hour, for whole hours, at the most the law allows. */
export function taxiByTheHour(hours: number, size: 'upToFive' | 'larger'): number {
  return cents(TAXI.firstHour[size] + (hours - 1) * 2 * TAXI.halfHour[size])
}

/** 15: how many dollars our fare is above the legal taxi fare for a party, toll and all; below it, a minus. */
export function overTaxi(area: string, party = 2): number {
  return cents(blogRideLowest(area, 'one_way', party) - taxiFromAirport(area, party))
}
