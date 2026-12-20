import { getTransferPrice, getDestination, ZONES, MAX_TRANSFER_PASSENGERS } from '@/lib/airport-transfers'
import { isPlaceOnRide, type PlaceOnRide } from '@/lib/unlisted-place'
import { trackAddToCart } from './analytics'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { TransferQuote, TransferTripType } from './airport-transfers'

/**
 * Transfers cart, separate from the tour cart (`mapl-cart`) so the two
 * flows never step on each other's state. The checkout screens and the
 * pay-button wiring at `/transfers/checkout` only read from this store.
 */

export interface TransferCartItem {
  /** Stable id built from destination + trip type, makes addItem idempotent. */
  id: string
  destinationId: string
  destinationName: string
  parish: string
  zone: string
  zoneLabel: string
  zoneDuration: string
  tripType: TransferTripType
  passengers: number
  priceUsd: number
  /**
   * True when the ride starts at the airport. Optional so carts persisted before
   * the direction was asked for still load; the server falls back to the old
   * inference when it is absent.
   */
  fromAirport?: boolean
  /** ISO "YYYY-MM-DDTHH:MM" (datetime-local input format). */
  arrivalAt?: string
  arrivalFlight?: string
  departureAt?: string
  departureFlight?: string
  /**
   * When the flight home departs, "YYYY-MM-DDTHH:MM" Nassau wall clock, as
   * the guest typed it on the checkout page or their agent gave it. Only a
   * time somebody stated: a flight time the page works back from a pickup is
   * never stored here. Informational (lib/ride-times): the checkout sends it
   * beside the ride for the booking's record, never as part of the order, so
   * it changes no price, cart hash or PaymentIntent.
   */
  departureFlightAt?: string
  /**
   * True once the guest set the hotel pickup themselves (Adjust on the
   * checkout page), so it is never moved to the hotel's own lead
   * (lib/checkout-form rederivedPickup). Typing a new flight time sets the
   * pickup from it again and clears this. It stays in this browser and is
   * never sent.
   */
  pickupChosen?: boolean
  /**
   * The guest's own place when it is not on the rate card, priced as the
   * hotel this line names (lib/unlisted-place). The fare is that hotel's;
   * the place is where the driver goes. Its signature is checked by the
   * checkout route, which books nothing when it does not hold.
   */
  place?: PlaceOnRide
}

/**
 * Direction is part of a one-way's identity. Without it, an airport-to-hotel
 * ride and the hotel-to-airport ride home share an id, so adding the second
 * silently overwrites the first and the guest pays for one leg believing they
 * bought two. A round-trip always starts at the airport, so it needs no suffix.
 */
function makeId(destinationId: string, tripType: TransferTripType, fromAirport = true): string {
  const base = `xfer-${destinationId}-${tripType}`
  return tripType === 'one_way' && !fromAirport ? `${base}-to-airport` : base
}

interface TransfersCartStore {
  items: TransferCartItem[]
  /** `place`: the guest's own place, priced as the quote's hotel (it must name that hotel). */
  addQuote: (quote: TransferQuote, opts?: { fromAirport?: boolean; place?: PlaceOnRide }) => void
  removeItem: (id: string) => void
  updateItem: (id: string, patch: Partial<TransferCartItem>) => void
  /**
   * Change the route, direction or party size of an existing line.
   *
   * Separate from updateItem because all three inputs change the FARE and two
   * of them change the item's id. A plain patch would leave a stale price on
   * the line, which the server recomputes and rejects as a total mismatch —
   * the guest would see a correct-looking cart that cannot be paid for.
   * Flight details already entered are carried across untouched.
   */
  reviseItem: (
    id: string,
    next: {
      destinationId?: string
      fromAirport?: boolean
      passengers?: number
      tripType?: TransferTripType
    },
  ) => void
  clearCart: () => void
  subtotal: () => number
  fee: () => number
  grandTotal: () => number
}

export const useTransfersCart = create<TransfersCartStore>()(
  persist(
    (set, get) => ({
      items: [],

      /**
       * One transfer at a time. Adding a quote REPLACES whatever was there.
       *
       * A transfer books a specific vehicle and driver against a specific
       * flight. Letting several sit in one cart invited a guest to buy two
       * rides for the same arrival — and because a round-trip is already a
       * single line covering both legs, a second line is nearly always a
       * duplicate rather than a genuine second journey. Someone who truly
       * needs another ride books it separately, which is also what dispatch
       * needs: one booking, one vehicle, one driver.
       */
      addQuote: (quote, opts) => {
        // A place that is not priced as THIS hotel is refused outright, never
        // dropped: adding the line without it would book the hotel itself
        // while the guest believes they booked their villa.
        if (opts?.place !== undefined && !isPlaceOnRide(opts.place, quote.destinationId)) return
        const id = makeId(quote.destinationId, quote.tripType, opts?.fromAirport ?? true)
        const item: TransferCartItem = {
          id,
          destinationId: quote.destinationId,
          destinationName: quote.destinationName,
          parish: quote.parish,
          zone: quote.zone,
          zoneLabel: quote.zoneLabel,
          zoneDuration: quote.zoneDuration,
          tripType: quote.tripType,
          passengers: quote.passengers,
          priceUsd: quote.priceUsd,
          // A round-trip always begins at the airport; only a one-way can run
          // the other way, so default rather than leaving it undefined.
          fromAirport: opts?.fromAirport ?? true,
          ...(opts?.place ? { place: opts.place } : {}),
        }
        set({ items: [item] })
        trackAddToCart({
          value: item.priceUsd,
          currency: 'USD',
          items: [{
            id: item.destinationId,
            name: `Airport transfer, ${item.destinationName}`,
            category: item.tripType === 'round_trip' ? 'transfer round trip' : 'transfer one way',
            price: item.priceUsd,
            quantity: 1,
          }],
        })
      },

      reviseItem: (id, next) => {
        const { items } = get()
        const current = items.find((i) => i.id === id)
        if (!current) return

        const destinationId = next.destinationId ?? current.destinationId
        const tripType = next.tripType ?? current.tripType
        // A round-trip always begins at the airport, so switching to one
        // settles the direction too.
        const fromAirport =
          tripType === 'round_trip' ? true : next.fromAirport ?? current.fromAirport ?? true
        const passengers = Math.max(1, Math.min(MAX_TRANSFER_PASSENGERS, next.passengers ?? current.passengers))

        const dest = getDestination(destinationId)
        const priceUsd = getTransferPrice(destinationId, tripType, passengers)
        // An unknown destination or a retired fare must not silently blank the
        // price; leave the line exactly as it was and let the guest retry.
        if (!dest || priceUsd === null) return

        const zone = ZONES[dest.zone]
        // A guest's own place is priced as ONE hotel; choosing another hotel
        // means they are going there instead, so the place goes.
        const keepPlace = destinationId === current.destinationId
        set({
          items: items.map((i) =>
            i.id === id
              ? {
                  ...i,
                  ...(keepPlace ? {} : { place: undefined }),
                  id: makeId(destinationId, tripType, fromAirport),
                  tripType,
                  // Drop the leg that no longer exists. Leaving a stale
                  // departure time on a one-way out of the airport would fail
                  // the server's flight-number check on a leg the guest is not
                  // actually taking.
                  ...(tripType === 'one_way' && fromAirport
                    ? { departureAt: undefined, departureFlight: undefined, departureFlightAt: undefined }
                    : {}),
                  ...(tripType === 'one_way' && !fromAirport
                    ? { arrivalAt: undefined, arrivalFlight: undefined }
                    : {}),
                  destinationId,
                  destinationName: dest.name,
                  parish: dest.parish,
                  zone: dest.zone,
                  zoneLabel: zone?.label ?? i.zoneLabel,
                  zoneDuration: zone?.duration ?? i.zoneDuration,
                  fromAirport,
                  passengers,
                  priceUsd,
                }
              : i,
          ),
        })
      },

      removeItem: (id) => set({ items: get().items.filter((i) => i.id !== id) }),

      updateItem: (id, patch) => {
        set({
          items: get().items.map((i) => (i.id === id ? { ...i, ...patch } : i)),
        })
      },

      clearCart: () => set({ items: [] }),

      // Prices from lib/airport-transfers are ALL-IN: the driver's rate, MAPL's
      // margin and card processing are already inside the number quoted to the
      // customer, so there is no separate fee line at checkout. The server
      // still records the driver-cost / margin split on the booking.
      subtotal: () => get().items.reduce((sum, i) => sum + i.priceUsd, 0),

      fee: () => 0,

      grandTotal: () => get().subtotal(),
    }),
    {
      name: 'mapl-transfers-cart',
      // The version is the family's, carried over: this site has never saved a
      // cart under an older one. What a bump does: every line is worked out
      // again from the live rate table and a destination that no longer exists
      // is dropped, because a retired fare is one the server rejects as a total
      // mismatch and a reload alone can never clear.
      // v7: one transfer per cart. Carts saved under v6 may hold several, and
      // those are exactly the double-bookings this is meant to prevent, so the
      // migration keeps the most recently added and drops the rest.
      version: 7,
      migrate: (persisted, version) => {
        const state = persisted as { items?: TransferCartItem[] } | undefined
        if (!state || version >= 7) return state as TransfersCartStore
        const repriced = (state.items ?? []).flatMap((i) => {
          const priceUsd = getTransferPrice(i.destinationId, i.tripType)
          return priceUsd === null ? [] : [{ ...i, priceUsd }]
        })
        // Keep the last one added; it is the one the guest was most recently
        // looking at, and silently keeping the FIRST would drop the choice
        // they just made.
        const items = repriced.slice(-1)
        return { ...state, items } as TransfersCartStore
      },
      // A saved line is the guest's choice (where, which way, how many, when),
      // not a frozen fare: every load re-reads the fare, the name and the zone
      // from the live rate table, for the party size, as lib/cart.ts does for
      // tours. Only a version bump used to reprice (and then for one guest),
      // so any fare change stranded saved carts: the page sent the old total,
      // the server priced afresh, and "Cart total mismatch, please reload"
      // came back on every reload. A hotel no longer listed drops out.
      merge: (persisted, current) => {
        const state = (persisted ?? {}) as Partial<TransfersCartStore>
        const items = (state.items ?? []).flatMap((i) => {
          const dest = getDestination(i.destinationId)
          const priceUsd = dest ? getTransferPrice(i.destinationId, i.tripType, i.passengers ?? 1) : null
          if (!dest || priceUsd === null) return []
          // A saved place that is not well formed, or not priced as this
          // line's hotel, drops the whole line: kept without it, the line
          // would book the hotel itself and the driver would go there.
          if (i.place !== undefined && !isPlaceOnRide(i.place, i.destinationId)) return []
          const zone = ZONES[dest.zone]
          return [{
            ...i,
            destinationName: dest.name,
            parish: dest.parish,
            zone: dest.zone,
            zoneLabel: zone?.label ?? i.zoneLabel,
            zoneDuration: zone?.duration ?? i.zoneDuration,
            priceUsd,
          }]
        })
        return { ...current, ...state, items }
      },
    },
  ),
)
