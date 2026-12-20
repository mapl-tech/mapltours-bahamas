import { useCartStore, type DaySnapshot } from './cart'
import { useTripNotice } from './trip-notice'
import { usePartyStore } from './party'
import { tripDayLabel } from './reel-feed'
import { isZonePriced, zoneSells, type Experience } from './experiences'
import type { TourFit } from './day-route'
import { isTourPaused } from './tour-pause'
import { needsAreaFirst, notSoldFromLine, onlyZone, useAreaAsk } from './stay-area'
import type { TourZone } from './tour-zones'

/**
 * 'asking': the price depends on where the guest is staying and the site does
 * not know it yet, so the "Where are you staying?" sheet is open and the add
 * finishes when an area is chosen (its result goes to `onLater`).
 */
export type AddResult = 'added' | 'swapped' | 'blocked' | 'already' | 'asking'

type AddOpts = {
  placement: 'reel' | 'page'
  checkout: boolean
  replayed?: boolean
  onUndo?: () => void
  /** The result of an add finished after the guest chose their area. */
  onLater?: (result: AddResult) => void
}

/** What the notice says of a tour that was just added: the day it landed on, and the party when it is more than one, since the header's "Who" or the trip itself set it and a number nobody is told of is how one is booked wrong. */
function addedLine(day: string | null, travelers: number): string {
  if (!day) return 'Added to your trip.'
  return travelers > 1
    ? `Added for ${travelers} guests on ${day}. You can change both at checkout.`
    : `Added for ${day}. You can change the day at checkout.`
}

/** The area tours are priced from before checkout: the pickup's, else where the guest said they are staying. */
function knownZone(): TourZone | null {
  const s = useCartStore.getState()
  return s.pickupZone ?? s.stayArea
}

/**
 * Before any add of a tour whose price depends on where the guest is staying
 * (lib/stay-area): unknown, the sheet asks once and the add resumes after;
 * known and not booked online from there, the notice says so and nothing is
 * added (checkout would only refuse it). Null: go ahead.
 */
function areaGate(exp: Experience, resume: () => AddResult, opts: AddOpts): AddResult | null {
  let zone = knownZone()
  // One area sells every tour (lib/stay-area onlyZone): nothing to ask. Recorded as the sheet's one row recorded
  // it, but straight into the store: the setter drops a pickup typed at checkout whose area it has not placed (an
  // unknown villa), and with one area there is no other area for that pickup to be in.
  const only = onlyZone()
  if (!zone && only && isZonePriced(exp.pricing)) {
    useCartStore.setState({ stayArea: only })
    zone = only
  }
  if (needsAreaFirst(exp, zone)) {
    useAreaAsk.getState().open({
      exp,
      from: 'add',
      // The add runs first and the caller hears after. Written as onLater?.(resume()) the optional call never
      // evaluated its argument for a caller with no onLater (the tour cards and the phone reel cards), so the
      // guest chose an area and nothing was added (found Dec 6 2026).
      then: () => {
        const result = resume()
        opts.onLater?.(result)
      },
    })
    return 'asking'
  }
  if (zone && isZonePriced(exp.pricing) && !zoneSells(exp.pricing, zone)) {
    useTripNotice.getState().show({ text: notSoldFromLine(exp.title, zone), checkout: false, placement: opts.placement })
    return 'blocked'
  }
  return null
}

/**
 * Add a tour the same way from every surface (the reel, the home rail, a tour
 * card), so a guest learns one behaviour:
 *
 *   - it fits the day in the cart: it joins the day;
 *   - it cannot (more than an hour's drive from every tour in it): it is
 *     booked in that day's place, keeping the date and party (cart
 *     swapDayFor), never a dead button;
 *   - either way a notice says what happened, names the day it landed on (the
 *     cart dates a first tour two weeks out until the guest picks, and that
 *     should never be silent), and offers Undo.
 *
 * A replayed tap (one made before the page knew the cart) pressed "Add", not
 * "Book this instead", so a replay never replaces anyone's day.
 */
export function addTourToTrip(
  exp: Experience,
  fit: Pick<TourFit, 'allowed'>,
  opts: AddOpts,
): AddResult {
  const store = useCartStore.getState()
  if (store.isInCart(exp.id)) return 'already'
  // Not taking bookings (lib/tour-pause): never added, never swapped in.
  if (isTourPaused(exp.id)) return 'blocked'
  const gate = areaGate(exp, () => addTourToTrip(exp, fit, opts), opts)
  if (gate) return gate
  const notify = useTripNotice.getState().show

  if (fit.allowed) {
    store.addItem(exp, usePartyStore.getState().size)
    const line = useCartStore.getState().items.find((i) => i.id === exp.id)
    if (!line) return 'blocked'
    const day = tripDayLabel(line.date)
    notify({
      text: addedLine(day, line.travelers),
      undo: () => {
        useCartStore.getState().removeItem(exp.id)
        opts.onUndo?.()
      },
      checkout: opts.checkout,
      placement: opts.placement,
    })
    return 'added'
  }

  if (opts.replayed) return 'blocked'
  const snapshot = store.swapDayFor(exp)
  if (!snapshot) return 'already'
  const replaced = snapshot.items.length === 1 ? snapshot.items[0].title : `your ${snapshot.items.length} tours`
  notify({
    text: `Booked in place of ${replaced}.`,
    undo: () => {
      useCartStore.getState().restoreDay(snapshot)
      opts.onUndo?.()
    },
    checkout: opts.checkout,
    placement: opts.placement,
  })
  return 'swapped'
}

/**
 * Add a ready-made day (a package). The cart holds one kind of day, so a
 * package replaces the single tours in it, and any package it shares an
 * activity with (cart addItem). That used to happen without a word: the
 * notice now says what it replaced, and Undo puts the day back exactly as it
 * was, as it does for a tour booked in a day's place.
 */
export function addPackageToTrip(
  pkg: Experience,
  opts: Omit<AddOpts, 'replayed'>,
): AddResult {
  const store = useCartStore.getState()
  if (store.isInCart(pkg.id)) return 'already'
  if (isTourPaused(pkg.id)) return 'blocked'
  const gate = areaGate(pkg, () => addPackageToTrip(pkg, opts), opts)
  if (gate) return gate
  const snapshot: DaySnapshot = { items: store.items, stops: store.stops }
  store.addItem(pkg, usePartyStore.getState().size)
  const after = useCartStore.getState().items
  const line = after.find((i) => i.id === pkg.id)
  if (!line) return 'blocked'
  const replaced = snapshot.items.filter((i) => !after.some((a) => a.id === i.id))
  const day = tripDayLabel(line.date)
  useTripNotice.getState().show({
    text: replaced.length === 0
      ? addedLine(day, line.travelers)
      : `Booked in place of ${replaced.length === 1 ? replaced[0].title : `your ${replaced.length} tours`}.`,
    undo: () => {
      useCartStore.getState().restoreDay(snapshot)
      opts.onUndo?.()
    },
    checkout: opts.checkout,
    placement: opts.placement,
  })
  return replaced.length > 0 ? 'swapped' : 'added'
}
