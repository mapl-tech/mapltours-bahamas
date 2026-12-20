/**
 * The seven ride areas, most asked for first, with no data behind them: what a page needs to name and link an area
 * without loading the fare card. The footer, on every page and in the browser, reads this; lib/transfer-areas
 * re-exports it and adds the fares, hotels and drives. tests/unit/transfer-areas.spec.ts holds the list to the card's
 * areas.
 */
export interface TransferArea {
  /** The path segment, /transfers/to/<slug>, and the ride area's own key ("cable-beach", "paradise-island"). */
  slug: string
  /** The page title before " | MAPL Tours Bahamas". */
  title: string
  /** The area's short name, on the map and in its caption ("Cable Beach" for Cable Beach & Baha Mar). */
  mapName: string
  /** The name in a list of links, where the short name would say something else. Else the short name. */
  linkName?: string
}

/** Most asked for first: the two resort areas, the old town and the port, then the island's two ends. */
export const TRANSFER_AREAS: TransferArea[] = [
  { slug: 'paradise-island', title: 'Nassau Airport to Paradise Island Transfers', mapName: 'Paradise Island' },
  { slug: 'cable-beach', title: 'Nassau Airport to Cable Beach & Baha Mar Transfers', mapName: 'Cable Beach' },
  { slug: 'downtown', title: 'Nassau Airport to Downtown Nassau Transfers', mapName: 'Downtown Nassau' },
  { slug: 'cruise-port', title: 'Nassau Airport to Nassau Cruise Port Transfers', mapName: 'Nassau Cruise Port' },
  { slug: 'lyford-cay', title: 'Nassau Airport to Lyford Cay & Love Beach Transfers', mapName: 'Lyford Cay' },
  { slug: 'south-ocean', title: 'Nassau Airport to South Ocean & Albany Transfers', mapName: 'South Ocean' },
  { slug: 'montagu', title: 'Nassau Airport to Montagu & Eastern Road Transfers', mapName: 'Montagu' },
]

export const areaPath = (area: Pick<TransferArea, 'slug'>) => `/transfers/to/${area.slug}`
