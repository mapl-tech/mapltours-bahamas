/**
 * Where the guest is staying, for the tours whose price depends on where we
 * pick them up (lib/tour-zones).
 *
 * Nassau is one pickup region, so no price here depends on it and nothing asks
 * (onlyZone below). The machinery is the family's, for the day a tour is
 * priced by area: the owner's words for it were "Set it based on location" and
 * "I do not want it to be annoying", so the site asks once, at the moment it
 * matters (the first Add to Trip on a tour whose price depends on it), never
 * when a page opens and never with the phone's location prompt, and remembers
 * the answer in the cart (`stayArea`). From then on every page shows that
 * area's own price, and /explore lists the nearest tours first.
 *
 * Display and order only: checkout still prices from the pickup the guest
 * chooses there, and so does the server (lib/tour-zone-of zoneOfPickup).
 */
import { create } from 'zustand'
import { zonesSold, isZonePriced, tourPrice, zoneSells, ZONE_TOWN, type Experience } from './experiences'
import { minutesBetween, placePoint, tourPoint } from './drive-times'
import { CONTACT_EMAIL } from './region'
import { TOUR_ZONES, TOUR_ZONE_LABEL, type TourZone } from './tour-zones'
import { ZONE_POINT } from './drive-points'

/** The town a guest knows each area by: "Nassau". */
export const AREA_TOWN = ZONE_TOWN

/**
 * The headline price a page shows for a tour.
 *  - `exact`: the area is known and sells the tour, so `amount` is that
 *    area's own price (for the party the unit label names) and no "From".
 *  - `notSold`: the area is known and the tour is not booked online from it.
 *  - otherwise the catalogue's figure, as every page printed it before.
 */
export interface ShownPrice {
  amount: number
  exact: boolean
  notSold: boolean
}

export function shownPrice(exp: Pick<Experience, 'price' | 'pricing'>, zone: TourZone | null | undefined): ShownPrice {
  if (!isZonePriced(exp.pricing)) return { amount: exp.price, exact: false, notSold: false }
  if (!zone) {
    // Sold from one region only (every tour on this site): its price is THE price, not a "From". The line under it
    // (components/StayLine) says where it picks up; a guest staying elsewhere learns it is not booked from there.
    const only = zonesSold(exp.pricing)
    return only.length === 1
      ? { amount: tourPrice(exp.pricing, 1, only[0]), exact: true, notSold: false }
      : { amount: exp.price, exact: false, notSold: false }
  }
  if (!zoneSells(exp.pricing, zone)) return { amount: exp.price, exact: false, notSold: true }
  return { amount: tourPrice(exp.pricing, 1, zone), exact: true, notSold: false }
}

/** Whether to ask where the guest is staying before an add: only when the price depends on it and it is not known. */
export function needsAreaFirst(exp: Pick<Experience, 'pricing'>, zone: TourZone | null | undefined): boolean {
  return isZonePriced(exp.pricing) && !zone
}

/**
 * The one area every tour is sold from while there is only one (Nassau & Paradise Island), else null. Then there is
 * nothing to ask: Add to Trip adds at once and records that area, and no "Change" is offered; the guest names their
 * hotel at checkout. A question with one answer read as broken on the sister site (its owner, Dec 12 2026: "I can't
 * change my location"). Read at each call, never
 * kept: the tests switch made-up regions on beside the real one.
 */
export function onlyZone(): TourZone | null {
  return TOUR_ZONES.length === 1 ? TOUR_ZONES[0] : null
}

/**
 * Where the shown price of a tour already includes pickup, a line each, in the words the "Staying elsewhere?" sheet and
 * its translations use. First thing the sheet says, because many who open it are covered: a cruise guest is in no hotel,
 * and the line under the price names only hotels. Held to the checkout's own pickup list by elsewhere-sheet.spec.
 */
export const PICKUP_COVERED: Readonly<Record<TourZone, readonly string[]>> = {
  nassau: [
    'Hotels and villas in Nassau, Cable Beach, Paradise Island, Lyford Cay, South Ocean, Albany and Montagu',
    'Nassau Cruise Port, at Prince George Wharf',
    'Nassau airport (NAS)',
  ],
}

/** The covered places of every area this tour is sold from. */
export function pickupCovered(exp: Pick<Experience, 'pricing'>): string[] {
  return zonesSold(exp.pricing).flatMap((z) => [...(PICKUP_COVERED[z] ?? [TOUR_ZONE_LABEL[z]])])
}

/** Whole minutes of driving from the area's town to where the tour happens (lib/drive-times), or null. */
export function minutesFromArea(zone: TourZone, exp: Pick<Experience, 'id' | 'destination'>): number | null {
  return minutesBetween(placePoint(ZONE_POINT[zone]), tourPoint(exp))
}

/**
 * Tours in the order a guest staying in this area wants them: the ones they
 * can book online first, nearest first, then the rest in the same order.
 * Ties and tours with no drive time keep the list's own order. No area: the
 * list as it is.
 */
export function orderForArea<T extends Pick<Experience, 'id' | 'destination' | 'pricing'>>(list: T[], zone: TourZone | null | undefined): T[] {
  if (!zone) return list
  return list
    .map((e, i) => ({ e, i, sold: zoneSells(e.pricing, zone), minutes: minutesFromArea(zone, e) }))
    .sort((a, b) => {
      if (a.sold !== b.sold) return a.sold ? -1 : 1
      if (a.minutes !== b.minutes) {
        if (a.minutes === null) return 1
        if (b.minutes === null) return -1
        return a.minutes - b.minutes
      }
      return a.i - b.i
    })
    .map((x) => x.e)
}

/**
 * The zone the tour checkout SHOWS its prices from. With a pickup chosen it
 * is that pickup's zone, exactly what the checkout server prices from; only
 * while no pickup is chosen is it the area the guest said they are staying
 * in. Nothing is sent to the server without a pickup (the quiet save and Pay
 * both need one), so no request body ever carries a price from `stayArea`.
 */
export function shownCheckoutZone(pickupZone: TourZone | null, pickup: string, stayArea: TourZone | null): TourZone | null {
  return pickup ? pickupZone : (pickupZone ?? stayArea)
}

/** The line under a price that says whose it is: "Staying in Nassau", the guest's own answer. */
export function stayingLine(zone: TourZone): string {
  return `Staying in ${AREA_TOWN[zone]}`
}

/** The sentence for a tour not booked online from the guest's area, and what to do instead. */
export function notSoldFromLine(title: string, zone: TourZone): string {
  return `${title} isn't booked online from ${AREA_TOWN[zone]}. Write to ${CONTACT_EMAIL} and we will send you a price.`
}

/**
 * The open "Where are you staying?" sheet (components/AreaSheet), if any:
 * the tour it prices, and what to do once an area is chosen (finish the add
 * the guest tapped). One sheet in the layout serves every surface.
 */
export interface AreaAsk {
  exp: Experience
  then: ((zone: TourZone) => void) | null
  /** Where the sheet was opened from, for the analytics event. */
  from: 'add' | 'change'
}

interface AreaAskStore {
  ask: AreaAsk | null
  open: (ask: AreaAsk) => void
  close: () => void
}

export const useAreaAsk = create<AreaAskStore>()((set) => ({
  ask: null,
  open: (ask) => set({ ask }),
  close: () => set({ ask: null }),
}))

/**
 * The open "Staying elsewhere?" sheet (components/ElsewhereSheet), if any: the tour whose price it asks for. Opened by
 * the line under a price and by "Get a price" on a tour not booked online from the guest's area. A sheet, not a mail
 * link: on a computer with no mail app a mail link does nothing at all when clicked.
 */
interface ElsewhereStore {
  exp: Experience | null
  open: (exp: Experience) => void
  close: () => void
}

export const useElsewhereAsk = create<ElsewhereStore>()((set) => ({
  exp: null,
  open: (exp) => set({ exp }),
  close: () => set({ exp: null }),
}))
