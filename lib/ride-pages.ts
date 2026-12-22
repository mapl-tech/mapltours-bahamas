/**
 * The hotel ride pages (/transfers/<id>, app/transfers/[resort]): which are in search results, and their titles and
 * descriptions, from the fare card itself.
 *
 * In search results: every named hotel and the cruise port. Out of them (noindex, follow; still linked and
 * reachable): each area's "Other hotel or villa" row, whose area page answers the same search better. The sitemap
 * lists only the indexed ones (app/sitemap.ts).
 */
import { AIRPORTS, HOME_AIRPORT } from './airports'
import { INCLUDED_WORDS, ZONES, getTransferPrice, type TransferDestination } from './airport-transfers'
import { areaName, areaOf, driveShort, isOtherRow, type TransferArea } from './transfer-areas'

/**
 * Hotel names on the card found out of date, by hotel id: their pages stay up for anyone who books by the old name, out
 * of search results, until the list is fixed. None now.
 */
export const OUTDATED_HOTEL_IDS: ReadonlySet<string> = new Set<string>()

/** Whether a hotel ride page belongs in search results and the sitemap. */
export function isIndexedRidePage(d: Pick<TransferDestination, 'id' | 'airport' | 'hotelId'>): boolean {
  return d.airport === HOME_AIRPORT && !isOtherRow(d) && !(d.hotelId && OUTDATED_HOTEL_IDS.has(d.hotelId))
}

/** The page's place: the hotel's name, or "Any Hotel or Villa in Cable Beach" for an area's catch-all row ("on Paradise Island"). */
export function ridePageName(d: Pick<TransferDestination, 'id' | 'name' | 'zone'>): string {
  if (!isOtherRow(d)) return d.name
  const place = areaOf(d)?.mapName ?? ZONES[d.zone]?.label ?? 'the Area'
  return `Any Hotel or Villa ${/ Island$/.test(place) ? 'on' : 'in'} ${place}`
}

/**
 * The name a title has room for: without a bracketed note or a second place after a slash ("Nassau Cruise Port",
 * "Courtyard by Marriott Nassau Downtown"). The page's heading and its description keep the whole name.
 */
export const titleName = (name: string) => name.replace(/\s*\([^)]*\)\s*$/, '').replace(/\/.*$/, '').trim()

/**
 * The area as a description names it: the short name a guest knows ("Cable Beach"), except the island's west end,
 * which is two places six kilometres apart: Compass Point is on Love Beach, not in Lyford Cay.
 */
export const areaInDescription = (area: TransferArea) => (area.slug === 'lyford-cay' ? areaName(area) : area.linkName ?? area.mapName)

/** A results page shows about 60 characters of a title before the layout's " | MAPL Tours Bahamas". */
export const RIDE_TITLE_MAX = 60

/**
 * "Comfort Suites Paradise Island Airport Transfer: $61": the place first, then the one-way fare
 * (getTransferPrice, the checkout's own). Shorter forms when a long name would pass RIDE_TITLE_MAX.
 */
export function ridePageTitle(d: TransferDestination): string {
  const ow = getTransferPrice(d.id, 'one_way')
  const fare = ow != null ? `$${ow}` : null
  const name = titleName(ridePageName(d))
  const code = d.airport
  // Whom the fare covers, where it fits ("$43 for Two", as /transfers' title says it): a bare "$43" reads as a price per
  // person to a reader or an answer engine. The shorter forms keep the place and the fare.
  const forTwo = fare ? `${fare} for Two` : null
  const forms = isOtherRow(d)
    ? [
        ...(forTwo ? [`${name}: Nassau Airport Transfer, ${forTwo}`, `${name}: Transfer from ${code}, ${forTwo}`] : []),
        `${name}: Nassau Airport Transfer${fare ? `, ${fare}` : ''}`,
        `${name}: Transfer from ${code}${fare ? `, ${fare}` : ''}`,
        `${name} from ${code}${fare ? `, ${fare}` : ''}`,
      ]
    : [
        ...(forTwo ? [`Nassau Airport to ${name}: Private Transfer, ${forTwo}`, `Nassau Airport to ${name}: Private, ${forTwo}`, `Nassau Airport to ${name}: ${forTwo}`] : []),
        `Nassau Airport to ${name}: Private Transfer${fare ? `, ${fare}` : ''}`,
        `Nassau Airport to ${name}${fare ? `: ${fare}` : ''}`,
        ...(forTwo ? [`${name} Airport Transfer: ${forTwo}`] : []),
        `${name} Airport Transfer${fare ? `: ${fare}` : ''}`,
        `${name} from ${code}${fare ? `: ${fare}` : ''}`,
      ]
  return forms.find((f) => f.length <= RIDE_TITLE_MAX) ?? forms[forms.length - 1]
}

/** A results page shows about 160 characters of a description. */
export const RIDE_DESCRIPTION_MAX = 160

/** The drive as a sentence writes it, with "to" for a range: "10 to 20 min", "about 25 min". */
export function driveInWords(d: Pick<TransferDestination, 'zone'>): string | null {
  const z = ZONES[d.zone]
  return z ? driveShort(z).replace(/\s*[–-]\s*/g, ' to ') : null
}

/**
 * "Private ride from Nassau airport (NAS) to Grand Hyatt Baha Mar, Cable Beach (10 to 20 min): $27 one way, $53 round
 * trip for 1 or 2 guests." The area goes when the sentence would pass RIDE_DESCRIPTION_MAX, then the drive. Fares from getTransferPrice.
 */
export function ridePageDescription(d: TransferDestination): string {
  const from = AIRPORTS[d.airport]
  const ow = getTransferPrice(d.id, 'one_way')
  const rt = getTransferPrice(d.id, 'round_trip')
  const area = areaOf(d)
  const where = isOtherRow(d) ? ridePageName(d).replace(/^Any Hotel or Villa/, 'any hotel or villa') : d.name
  const areaClause = area && !isOtherRow(d) && !d.name.includes(area.mapName) ? `, ${areaInDescription(area)}` : ''
  const drive = driveInWords(d)
  const fares = ow != null && rt != null ? `: $${ow} one way, $${rt} round trip for ${INCLUDED_WORDS}.` : '.'
  const head = `Private ride from ${from.short} (${d.airport}) to ${where}`
  // After a name that ends in a bracket ("Nassau Cruise Port (Prince George Wharf)") the drive follows a comma.
  const away = !drive ? '' : where.endsWith(')') ? `, ${drive} away` : ` (${drive})`
  const forms = [
    `${head}${areaClause}${areaClause && drive ? ` (${drive})` : away}${fares}`,
    `${head}${away}${fares}`,
    `${head}${fares}`,
  ]
  return forms.find((f) => f.length <= RIDE_DESCRIPTION_MAX) ?? forms[forms.length - 1]
}
