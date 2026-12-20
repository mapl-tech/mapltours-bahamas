import { tourPrice, experiences } from './experiences'
import { isTourZone, type TourZone } from './tour-zones'
import { trackAddToCart } from './analytics'
import { bestInsertIndex, bestSlotForStop, canMoveItem, dayTime, dayWithStop, daysOf, fitStopAfter, fitTourToDay, movedOrder, type DayTime } from './day-route'
import { DAILY_HOUR_LIMIT, DAY_LIMIT_MIN } from './day-hours'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { Experience } from './experiences'
import { isTourPaused } from './tour-pause'

export interface CartItem extends Experience {
  travelers: number
  date: string
}

/**
 * A free food stop the guest wants the driver to work into the route. Stops
 * carry NO price and are deliberately invisible to subtotal(), fee() and
 * grandTotal(); at checkout they ride along as note text only, so the
 * money flow cannot be affected by them.
 */
export interface FoodStop {
  name: string
  town: string
  parish: string
  knownFor: string
  image: string
  mapsQuery: string
  /**
   * Where the stop sits: after the cart item with this id, or before the first
   * tour of the day when null. A stop is never free-floating — it hangs off
   * the tour order — which is what keeps a cart of nothing but restaurants
   * from being bookable. See lib/day-route.ts for the rules this field exists
   * to make expressible.
   */
  afterId: number | null
}

// How long a day is lives in lib/day-hours (no imports, so lib/day-route can
// read it without a cycle through this file). Re-exported for the callers that
// have always imported it from here.
export { DAILY_HOUR_LIMIT, STOP_HOURS, parseDurationHours, stopHoursFor } from './day-hours'

/** The day a swap replaced, kept so the guest can undo it. */
export interface DaySnapshot {
  items: CartItem[]
  stops: FoodStop[]
}

interface CartStore {
  items: CartItem[]
  stops: FoodStop[]
  pickup: string
  /**
   * The pickup area the guest chose for a hotel or villa no list knows
   * (lib/tour-zones id, or 'elsewhere'), '' when none was asked for.
   */
  pickupArea: string
  /**
   * The pickup zone tours priced by area are quoted from, resolved from
   * `pickup` and `pickupArea` by lib/tour-zone-of (the checkout and the agent
   * tools keep it in step). Null until known. The cart drawer prices from it;
   * checkout works the zone out again itself, and the server again from the
   * pickup, so a stale value here can only change a drawer figure.
   */
  pickupZone: TourZone | null
  /**
   * Where the guest said they are staying (lib/stay-area): asked once, at the
   * first add of a tour priced by area, or set from /explore, or from the
   * hotel of a ride in the ride cart. Display and order only: pages show this
   * area's price before checkout, and checkout lists its hotels first. What
   * is charged still comes from the pickup chosen at checkout, which moves
   * this to its own area. Kept when the cart is cleared: a booking does not
   * move the guest's hotel.
   */
  stayArea: TourZone | null
  dropoff: string
  /**
   * When the day starts, as 'HH:MM'. Dispatch information only — the refund
   * window deliberately still runs off the local-midnight assumption in
   * lib/booking-window.ts, so capturing a real start time cannot quietly
   * shorten anyone's right to cancel.
   */
  pickupTime: string
  /**
   * `party`: how many the guest said are travelling (lib/party, the header's "Who"), for a trip that has no tour yet.
   * A trip that has one keeps its own party, whatever is passed.
   */
  addItem: (exp: Experience, party?: number | null) => void
  /**
   * Book this tour in place of the day in the cart. For a tour that cannot
   * join the day (more than MAX_TOUR_GAP_MIN from every tour in it, or no
   * room left in its eight hours): the cart is ONE day, so the honest choice
   * is this tour or that day, never a dead button. Keeps the day's date and
   * party size, drops its food stops (named in droppedStops), and returns
   * what it replaced for restoreDay. Null, and nothing changed, when the
   * tour is already in the cart.
   */
  swapDayFor: (exp: Experience) => DaySnapshot | null
  /** Put back exactly the day a swap replaced. */
  restoreDay: (snapshot: DaySnapshot) => void
  conflictsInCart: (exp: Experience) => CartItem[]
  removeItem: (id: number) => void
  addStop: (stop: Omit<FoodStop, 'afterId'> & { afterId?: number | null }) => void
  removeStop: (name: string) => void
  isStopAdded: (name: string) => boolean
  /** Move one tour a single place earlier or later in the day. */
  moveItem: (id: number, direction: -1 | 1) => void
  /** Names of stops dropped because the tour they sat with was removed. */
  droppedStops: string[]
  clearDroppedStops: () => void
  updateTravelers: (id: number, travelers: number) => void
  updateDate: (id: number, date: string) => void
  setPickup: (location: string) => void
  setPickupArea: (area: string) => void
  setPickupZone: (zone: TourZone | null) => void
  /**
   * The guest says they are staying in this area. A pickup already chosen at
   * checkout in another area no longer stands, so it is cleared; one in the
   * same area is kept.
   */
  setStayArea: (zone: TourZone) => void
  setPickupTime: (time: string) => void
  setDropoff: (location: string) => void
  clearCart: () => void
  isInCart: (id: number) => boolean
  subtotal: () => number
  fee: () => number
  grandTotal: () => number
  /**
   * How long each booking date is (lib/day-route dayTime): the tours, the
   * food stops and the driving between them, in whole minutes.
   */
  dayTimesByDate: () => Record<string, DayTime>
  /** The same in hours, e.g. { '2026-05-01': 7.25 }: what the 8-hour gate reads. */
  hoursByDate: () => Record<string, number>
  /** The longest single day in hours, the one that would hit the 8-hour cap. */
  maxDailyHours: () => number
  /** True if any date runs past DAILY_HOUR_LIMIT, driving included. */
  isDayOverLimit: () => boolean
  /** Hours still free on the busiest day that has any items; 8 when the cart is empty. */
  remainingHoursToday: () => number
}

/**
 * Give every stored stop a tour to sit behind, and drop the ones that cannot
 * have one.
 *
 * Stops predate the rule that ties them to a tour, so a cart saved a week ago
 * holds stops with no `afterId` at all; a cart saved this morning can hold one
 * whose tour has since left the catalog. Rehydrating either as-is would
 * restore a day the store itself would refuse to build — one that opens with
 * lunch, or stacks two stops in a row.
 */
function rehomeStops(items: CartItem[], stops: FoodStop[] | undefined): FoodStop[] {
  if (items.length === 0 || !stops?.length) return []
  const kept: FoodStop[] = []
  for (const stop of stops) {
    const ctx = { items, stops: kept }
    const slotExists =
      stop.afterId === null || items.some((i) => i.id === stop.afterId)
    if (slotExists && stop.afterId !== undefined && fitStopAfter(stop, stop.afterId, ctx).allowed) {
      kept.push(stop)
      continue
    }
    const slot = bestSlotForStop(stop, ctx)
    if (slot) kept.push({ ...stop, afterId: slot.afterId })
  }
  return kept
}

function defaultDate(): string {
  const d = new Date()
  d.setDate(d.getDate() + 14)
  return d.toISOString().split('T')[0]
}

// Reported from the store, not from a button, because five surfaces add tours
// (the reel, explore, the detail page, package cards and the day builder) and
// instrumenting each one is five chances to miss one. Called only after the
// line is really in the cart, so a refused add is never counted as an add.
function reportAdd(line: CartItem, zone: TourZone | null): void {
  trackAddToCart({
    value: tourPrice(line.pricing, line.travelers, zone),
    currency: 'USD',
    items: [{
      id: String(line.id),
      name: line.title,
      category: line.kind === 'package' ? 'tour package' : 'tour',
      price: tourPrice(line.pricing, line.travelers, zone),
      quantity: 1,
    }],
  })
}

export const useCartStore = create<CartStore>()(
  persist(
    (set, get) => ({
      items: [],
      stops: [],
      pickup: '',
      pickupArea: '',
      pickupZone: null,
      stayArea: null,
      pickupTime: '',
      dropoff: '',
      /**
       * A food stop rides along a tour day; it is never the day itself. It
       * joins by attaching to one tour — the caller may name it, otherwise
       * the best legal host is chosen — and the attachment is what enforces
       * the shape of a day: it cannot land before the first tour, it cannot
       * land beside another stop (one host, one stop), and it cannot land
       * more than half an hour from what it would sit between. All three are
       * checked here so no caller can route around them; see lib/day-route.
       *
       * Refusal is silent by design — every surface that offers a stop asks
       * fitCandidateStop() first and explains the rule in place, so a refusal
       * here means something got past the UI, not that a guest is ignored.
       */
      addStop: (stop) => set((state) => {
        if (state.stops.some((s) => s.name === stop.name)) return state
        const ctx = { items: state.items, stops: state.stops }
        const slot = stop.afterId !== undefined
          ? { afterId: stop.afterId, fit: fitStopAfter(stop, stop.afterId, ctx) }
          : bestSlotForStop(stop, ctx)
        if (!slot || !slot.fit.allowed) return state
        // And the day has to have room for it, driving included (rule 4).
        if (!dayWithStop(stop, slot.afterId, ctx).fits) return state
        return {
          stops: [...state.stops, { ...stop, afterId: slot.afterId }],
          droppedStops: [],
        }
      }),
      removeStop: (name) => set((state) => ({ stops: state.stops.filter((s) => s.name !== name) })),

      /**
       * Reorder the day by hand, one place at a time.
       *
       * Refused when the new order would strand a food stop — the guest owns
       * the order, but only among orders a driver could actually run. The UI
       * disables the arrow and says which stop would break, so this guard is
       * the floor rather than the explanation.
       */
      moveItem: (id, direction) => set((state) => {
        const ctx = { items: state.items, stops: state.stops }
        if (!canMoveItem(ctx, id, direction).ok) return state
        const next = movedOrder(state.items, id, direction)
        return next ? { items: next } : state
      }),

      droppedStops: [],
      clearDroppedStops: () => set({ droppedStops: [] }),
      isStopAdded: (name) => get().stops.some((s) => s.name === name),

      addItem: (exp: Experience, party?: number | null) => {
        const { items } = get()
        if (items.some((i) => i.id === exp.id)) return
        // Not taking bookings (lib/tour-pause). No surface offers it; this is
        // the floor under them, as the drive rule below is.
        if (isTourPaused(exp.id)) return
        // A ready-made package day and a self-built day are two different
        // ways to buy, and an itinerary is one or the other. Mixing them
        // double-books attractions (every package bundles activities also
        // sold singly) and makes the day impossible to sequence. Adding
        // either kind therefore clears the other kind.
        //
        // Two PACKAGES can also collide with each other, which the kind test
        // alone never caught: five pairs in the current catalogue bundle the
        // same activity (Zipline + ATV and Triple Pack share both the zipline
        // and the ATV). Holding both charged the guest twice for one ride and
        // sent the operator a day with the same attraction on it twice, so an
        // incoming item also evicts anything it overlaps with.
        //
        // And a package is a day on its own: it counts "Full day" against the
        // 8-hour cap, so no two fit in the one day a checkout books. Two that
        // shared nothing used to sit side by side and fail only at Pay. (None
        // is sold here: every tour is a single.)
        const incoming = new Set<number>([exp.id, ...(exp.includes ?? [])])
        const kept = exp.kind === 'package' ? [] : items.filter(
          (i) =>
            i.kind === exp.kind &&
            ![i.id, ...(i.includes ?? [])].some((id) => incoming.has(id)),
        )
        // Join the day that already exists rather than resetting it.
        //
        // A checkout is ONE day with ONE party size, and the review step
        // enforces that by collapsing every line onto items[0]. Seeding a new
        // line from constants therefore did not just give that line the
        // defaults, it imposed them on the whole cart: bestInsertIndex often
        // places the new tour first, so a guest who set four travelers on
        // 1 October and then added a second tour had their cart silently
        // rewritten to one traveler on the default date, and was quoted and
        // dispatched for one person.
        const line = {
          ...exp,
          travelers: kept[0]?.travelers ?? Math.max(1, Math.min(12, Math.floor(party || 1))),
          date: kept[0]?.date || defaultDate(),
        }
        // A day's tours have to be drivable between (MAX_TOUR_GAP_MIN), and
        // the day, driving included, has to fit in eight hours. Every surface
        // that offers a tour asks fitTourToDay() first and says so on the
        // button, and this is the floor under that.
        if (!fitTourToDay(line, { items: kept, stops: get().stops }).allowed) return
        // Slot it where it adds the least driving rather than at the end. Tap
        // order has nothing to do with geography, and the day is read top to
        // bottom as a route; the guest can still move it at checkout.
        const at = bestInsertIndex(kept, line)
        const next = [...kept]
        next.splice(at, 0, line)
        set({ items: next, droppedStops: [] })
        reportAdd(line, get().pickupZone ?? get().stayArea)
      },

      swapDayFor: (exp: Experience) => {
        const { items, stops } = get()
        if (items.some((i) => i.id === exp.id)) return null
        if (isTourPaused(exp.id)) return null
        const snapshot: DaySnapshot = { items, stops }
        // The day keeps the date and party the guest already set; only what
        // happens on it changes. Stops ride along a tour of the old day, so
        // they leave with it and are named for the checkout to mention.
        const line: CartItem = {
          ...exp,
          travelers: items[0]?.travelers ?? 1,
          date: items[0]?.date || defaultDate(),
        }
        set({ items: [line], stops: [], droppedStops: stops.map((s) => s.name) })
        reportAdd(line, get().pickupZone ?? get().stayArea)
        return snapshot
      },

      restoreDay: (snapshot: DaySnapshot) =>
        set({ items: snapshot.items, stops: snapshot.stops, droppedStops: [] }),

      /**
       * Cart items this experience would replace if added now.
       *
       * Must agree with addItem's own filter, or the confirmation dialog
       * promises to keep a package that addItem is about to drop.
       */
      conflictsInCart: (exp: Experience) => {
        const incoming = new Set<number>([exp.id, ...(exp.includes ?? [])])
        return get().items.filter(
          (i) =>
            i.id !== exp.id &&
            (i.kind !== exp.kind ||
              exp.kind === 'package' ||
              [i.id, ...(i.includes ?? [])].some((id) => incoming.has(id))),
        )
      },

      removeItem: (id: number) => {
        const state = get()
        const items = state.items.filter((i) => i.id !== id)

        // Losing the last tour dissolves the day, and free food stops cannot
        // outlive it: nothing is sold, nothing is charged, and no driver is
        // dispatched for lunch alone.
        if (items.length === 0) {
          set({ items, stops: [], droppedStops: state.stops.map((s) => s.name) })
          return
        }

        // A stop whose host tour just left needs a new one. Re-home it to the
        // best tour that can legally take it; if no tour can, the stop goes,
        // because the alternative is an itinerary that breaks its own rules.
        // Either way the names are recorded so the UI can say what happened
        // rather than letting a chosen stop quietly disappear.
        const dropped: string[] = []
        const stops: FoodStop[] = []
        for (const stop of state.stops) {
          if (stop.afterId !== id) {
            stops.push(stop)
            continue
          }
          const slot = bestSlotForStop(stop, { items, stops })
          if (slot) stops.push({ ...stop, afterId: slot.afterId })
          else dropped.push(stop.name)
        }
        set({ items, stops, droppedStops: dropped })
      },

      updateTravelers: (id: number, travelers: number) => {
        set({
          items: get().items.map((i) =>
            i.id === id ? { ...i, travelers: Math.max(1, Math.min(12, travelers)) } : i
          ),
        })
      },

      updateDate: (id: number, date: string) => {
        set({
          items: get().items.map((i) => (i.id === id ? { ...i, date } : i)),
        })
      },

      setPickup: (location: string) => set({ pickup: location }),
      setPickupArea: (area: string) => set({ pickupArea: area }),
      setPickupZone: (zone: TourZone | null) => set({ pickupZone: zone }),
      setStayArea: (zone: TourZone) => {
        const { pickup, pickupZone } = get()
        // A pickup chosen at checkout that is not in this area: the guest has
        // just said they are staying somewhere else, so it goes, and checkout
        // asks again with this area's hotels first.
        if (pickup && pickupZone !== zone) {
          set({ stayArea: zone, pickup: '', pickupArea: '', pickupZone: null, dropoff: '' })
          return
        }
        set({ stayArea: zone })
      },
      setPickupTime: (time: string) => set({ pickupTime: time }),
      setDropoff: (location: string) => set({ dropoff: location }),

      // `stayArea` stays: booking a trip does not move the guest's hotel.
      clearCart: () => set({ items: [], stops: [], pickup: '', pickupArea: '', pickupZone: null, dropoff: '', pickupTime: '', droppedStops: [] }),

      isInCart: (id: number) => get().items.some((i) => i.id === id),

      // Tours are quoted ALL-IN from the operator's group-tier rate card:
      // the price already covers MAPL's margin and card processing, and a
      // group tour charges one price for the whole party (1..tierMax).
      // A tour priced by pickup area is quoted from the pickup's zone, else
      // the area the guest said they are staying in, and from its cheapest
      // zone ("from") until either is known. Display only: checkout and the
      // server price from the pickup.
      subtotal: () =>
        get().items.reduce(
          (sum, i) => sum + tourPrice(i.pricing, i.travelers, get().pickupZone ?? get().stayArea),
          0,
        ),

      // Flat 20% service fee on subtotal, covers platform costs, support,
      // and the tour-guide rate bundled into the per-experience price.
      fee: () => 0,

      grandTotal: () => get().subtotal(),

      dayTimesByDate: () => {
        const { items, stops } = get()
        const out: Record<string, DayTime> = {}
        daysOf(items, stops).forEach((day, date) => { out[date] = dayTime(day.items, day.stops) })
        return out
      },

      hoursByDate: () => {
        const out: Record<string, number> = {}
        for (const [date, t] of Object.entries(get().dayTimesByDate())) out[date] = t.total / 60
        return out
      },

      maxDailyHours: () => {
        const values = Object.values(get().dayTimesByDate()).map((t) => t.total)
        return values.length ? Math.max(...values) / 60 : 0
      },

      isDayOverLimit: () => Object.values(get().dayTimesByDate()).some((t) => t.total > DAY_LIMIT_MIN),

      remainingHoursToday: () => {
        const values = Object.values(get().dayTimesByDate()).map((t) => t.total)
        if (values.length === 0) return DAILY_HOUR_LIMIT
        // The busiest day is the one that will overflow next. Clamp at 0 when
        // the cap is already met or exceeded.
        return Math.max(0, DAY_LIMIT_MIN - Math.max(...values)) / 60
      },
    }),
    {
      name: 'mapl-cart',
      // Don't read localStorage during render. SSR and the first client
      // render both start empty (identical HTML → no hydration mismatch);
      // LayoutShell calls .persist.rehydrate() after mount to load the cart.
      skipHydration: true,
      // v1: the catalog was replaced and Experience gained `pricing`. A cart
      // saved before that holds items with no `pricing` (and ids that now map
      // to different tours), which would throw inside tourPrice() during
      // render of the cart drawer, i.e. on every page. Re-hydrate each line
      // from the live catalog and drop anything that no longer exists.
      version: 3,
      migrate: (persisted, version) => {
        const state = persisted as { items?: CartItem[]; stops?: FoodStop[] } | undefined
        if (!state) return persisted as CartStore
        // Same care as merge below: an old cart can hold anything.
        const items = (Array.isArray(state.items) ? state.items : []).flatMap((i) => {
          if (!i || typeof i !== 'object') return []
          const current = experiences.find((e: Experience) => e.id === i.id)
          if (!current) return []
          return [{ ...current, travelers: i.travelers ?? 1, date: i.date ?? '' }]
        })
        void version
        // v2: food stops joined the cart; older persisted carts have none.
        // v3: a stop now names the tour it follows.
        return { ...state, items, stops: rehomeStops(items, state.stops) } as CartStore
      },
      // A cart line is a REFERENCE to a tour, not a copy of it. addItem spreads
      // the whole Experience into the cart, so the saved line is a snapshot of
      // the catalog as it stood the day it was added — an edit to a price, a
      // description or the what-to-bring list never reached anyone holding a
      // cart, because migrate only re-runs on a version bump. Rebuilding every
      // line from the live catalog on each rehydration means the only thing
      // localStorage genuinely owns is what the GUEST chose: which tour, how
      // many travelers, which date. Tours pulled from the catalog drop out.
      merge: (persisted, current) => {
        const state = (persisted ?? {}) as Partial<CartStore>
        // A stored cart is whatever an older build, or a cut-short write,
        // left there: anything that is not a list of lines is no cart, and a
        // line that is not an object is skipped. Throwing here abandons the
        // load, and checkout then waits on it for good.
        const stored = Array.isArray(state.items) ? state.items : []
        const items = stored.flatMap((i) => {
          if (!i || typeof i !== 'object') return []
          const live = experiences.find((e: Experience) => e.id === i.id)
          if (!live) return []
          return [{ ...live, travelers: i.travelers ?? 1, date: i.date ?? '' }]
        })
        const stops = rehomeStops(items, state.stops)
        // Only an area the site knows: anything else is no answer, and the
        // guest is asked again rather than priced from a stray value.
        const stayArea = isTourZone(state.stayArea) ? state.stayArea : null
        return { ...current, ...state, items, stops, stayArea, droppedStops: [] }
      },
    }
  )
)
