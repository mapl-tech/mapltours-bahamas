'use client'

import { useCartStore } from './cart'
import { useHydrated } from './use-hydrated'
import type { TourZone } from './tour-zones'

/**
 * The area a page prices tours from (lib/stay-area): the pickup chosen at
 * checkout, else where the guest said they are staying. Null on the server
 * and on the first render in the browser, so the HTML the server sent and
 * the first render agree; the stored answer shows from the next render.
 */
export function useStayZone(): TourZone | null {
  const hydrated = useHydrated()
  const zone = useCartStore((s) => s.pickupZone ?? s.stayArea)
  return hydrated ? zone : null
}
