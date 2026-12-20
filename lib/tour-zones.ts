/**
 * Pickup zones for tours, one per region our tour partner runs from. Jermaine's Taxi & Tours works New Providence and
 * Paradise Island and picks guests up anywhere on them: at their hotel or villa, at the airport and at the cruise
 * port. That is one region, so each tour's rate card lists one zone (a card priced by area, lib/tour-rates kindOf
 * 'area'), nothing on the site asks a guest to choose one (lib/stay-area onlyZone), and a guest staying on another
 * island is told where the tour runs and offered a price by email.
 *
 * The code keeps zones because the family's other sites sell tours from several.
 */
export const TOUR_ZONES = ['nassau'] as const

export type TourZone = (typeof TOUR_ZONES)[number]

/** How guests read each zone. "&" as the ride areas write it. */
export const TOUR_ZONE_LABEL: Record<TourZone, string> = {
  nassau: 'Nassau & Paradise Island',
}

export function isTourZone(v: unknown): v is TourZone {
  return typeof v === 'string' && (TOUR_ZONES as readonly string[]).includes(v)
}

/**
 * The tour zone of each ride area (docs/partners/nassau-fares.json): all seven are on the two islands the tours run
 * on. An area left out is in no zone.
 */
export const TOUR_ZONE_OF_AREA: Readonly<Record<string, TourZone>> = {
  'paradise-island': 'nassau',
  'cable-beach': 'nassau',
  downtown: 'nassau',
  'cruise-port': 'nassau',
  'lyford-cay': 'nassau',
  'south-ocean': 'nassau',
  montagu: 'nassau',
}
