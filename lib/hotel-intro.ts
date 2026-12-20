import { AIRPORTS } from './airports'
import { ZONES, getTransferPrice, reopensAhead, type TransferDestination } from './airport-transfers'
import type { HotelIntro } from '../components/transfers/HotelIntro'
import { areaOf, areaPath, driveWords, inArea, isOnePlace } from './transfer-areas'

/** What a hotel page says at its top and under its quote card (components/transfers/HotelIntro), from the rate card. */
export function hotelIntroFor(dest: TransferDestination): HotelIntro {
  const zone = ZONES[dest.zone]
  const from = AIRPORTS[dest.airport]
  const area = areaOf(dest)
  return {
    name: dest.name,
    parish: dest.parish,
    heading: `${from.city} Airport (${dest.airport}) to ${dest.name}`,
    fromLabel: `${from.name} (${dest.airport})`,
    // "on Paradise Island, about 25 to 45 minutes from the airport": where it stands and the drive, said once.
    whereLine: area && zone ? `${inArea(area)}, ${driveWords(zone)} from the airport` : `in ${from.city}`,
    oneWayUsd: getTransferPrice(dest.id, 'one_way') ?? null,
    roundTripUsd: getTransferPrice(dest.id, 'round_trip') ?? null,
    reopens: reopensAhead(dest.reopens) ?? null,
    // The area page that lists this hotel beside its neighbours (lib/transfer-areas); the cruise port has none.
    area: area && !isOnePlace(area) ? { where: inArea(area), href: areaPath(area) } : null,
  }
}
