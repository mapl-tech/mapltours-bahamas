/**
 * The payment this tab is waiting to hear about (Dec 17 2026).
 *
 * Pay makes the booking, then Stripe charges the card. A phone that drops its connection in between never learns how it
 * ended, and Stripe's own words for that are "You have not been charged, please try again". Tapping Pay again is safe:
 * the page still holds the booking, names it, and the server answers with its confirmation when it was paid
 * (lib/already-paid). A RELOADED page held nothing, so it booked and charged the same trip a second time.
 *
 * So the booking's id is kept in this tab from the Pay tap until the tab hears the end of it (the confirmation page, or
 * the server saying it is already paid), and the checkout's next page load names it on its first request. Nothing is
 * kept by the quiet save: a guest who never tapped Pay is served exactly as before.
 *
 * sessionStorage, so it is this tab's alone and goes with it. An id, never a secret: the server acts on it only for the
 * guest whose booking it is. A day at most. Where storage is refused nothing is kept, which is the page as it was.
 */

export type CheckoutKind = 'tour' | 'transfer'

const KEY = (kind: CheckoutKind) => `mapl-unsettled:${kind}`
const MAX_AGE_MS = 24 * 3_600_000
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Pay was tapped for this booking. */
export function awaitPayment(kind: CheckoutKind, bookingId: string, now: number = Date.now()): void {
  if (!ID.test(bookingId)) return
  try { window.sessionStorage.setItem(KEY(kind), JSON.stringify({ id: bookingId, at: now })) } catch { /* not kept */ }
}

/** The booking this tab tried to pay for and has not heard back about, or null. */
export function awaitedPayment(kind: CheckoutKind, now: number = Date.now()): string | null {
  try {
    const v = JSON.parse(window.sessionStorage.getItem(KEY(kind)) ?? 'null') as { id?: unknown; at?: unknown } | null
    if (!v || typeof v.id !== 'string' || !ID.test(v.id) || typeof v.at !== 'number') return null
    return now - v.at >= 0 && now - v.at <= MAX_AGE_MS ? v.id : null
  } catch {
    return null // rendered on the server, or storage refused
  }
}

/** A request to a checkout that had no good answer: the name the page gave it, and when it went. */
export interface Unheard { id: string; at: number }
export interface UnheardStore { read(): Unheard[]; write(list: Unheard[]): void }

/** More than anybody taps in a day; the server reads as many (lib/already-paid unheardBookings). */
const MOST = 50

/**
 * The names of the tab's unanswered requests, kept for its next page load (Dec 21 2026).
 *
 * The page names each request before it goes and names the unanswered ones on the next, so an order that went through is
 * never sold again beside another (components/checkout/one-page/intent-session). In memory alone, a reload forgot them:
 * a trip a gift card had paid for was sold a second time. Names and times only, never the order or the gift card's code.
 * A day at most, this tab's alone, and where storage is refused the page keeps them for as long as it is open.
 */
export function unheardOrders(kind: CheckoutKind, now: () => number = () => Date.now()): UnheardStore {
  const key = `mapl-unheard:${kind}`
  return {
    read() {
      try {
        const list = JSON.parse(window.sessionStorage.getItem(key) ?? '[]') as unknown
        if (!Array.isArray(list)) return []
        return list
          .filter((u): u is Unheard => !!u && typeof u.id === 'string' && ID.test(u.id) && typeof u.at === 'number' && now() - u.at >= 0 && now() - u.at <= MAX_AGE_MS)
          .map((u) => ({ id: u.id, at: u.at }))
          .slice(-MOST)
      } catch {
        return [] // rendered on the server, or storage refused
      }
    },
    write(list) {
      try {
        if (list.length) window.sessionStorage.setItem(key, JSON.stringify(list.slice(-MOST)))
        else window.sessionStorage.removeItem(key)
      } catch { /* not kept */ }
    },
  }
}

/**
 * The tab has heard. With a booking reference ("MAPL-1A2B3C4D", a confirmation page's own) only that booking is let go:
 * a guest who steps back to an earlier trip's confirmation keeps the one still unheard.
 */
export function paymentHeard(kind: CheckoutKind, bookingRef?: string | null): void {
  try {
    if (bookingRef) {
      const id = awaitedPayment(kind)
      if (id && `MAPL-${id.slice(0, 8).toUpperCase()}` !== bookingRef) return
    }
    window.sessionStorage.removeItem(KEY(kind))
  } catch { /* nothing was kept */ }
}
