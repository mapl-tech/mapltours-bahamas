/**
 * The team's own browsers (Dec 12 2026). Open any page of the site once with
 * `?mapl_internal=1` and that browser is marked for a year: it loads none of
 * the tags (components/Trackers: GA4, Tag Manager, the Meta pixel, Hotjar),
 * the site's own events skip it (lib/analytics, through lib/attribution
 * `trackingOptedOut`), and a booking made from it carries the opt-out flag,
 * so the server reports it to neither GA4 nor Meta (lib/ga4-server,
 * lib/meta-capi). `?mapl_internal=0` takes the mark off again.
 *
 * Why not GA4's own internal traffic (`traffic_type`): Google's tag, loaded
 * with the measurement id, sends the first page_view of every page load by
 * itself, before it reads anything the page queues for it, even with no
 * config call at all and with send_page_view off. So that page_view never
 * carried `tt=internal`, whether the mark went in through `gtag('set')`, the
 * config call or a set with a key (measured Dec 12 2026 with every request
 * answered locally), and GA4's Internal Traffic filter could only ever have
 * dropped the events after it, leaving each of the team's visits half
 * counted. A browser that loads no tags sends nothing to filter.
 *
 * Pure apart from the two functions that touch the browser, and safe to
 * import from server code (lib/attribution is): on the server nothing is
 * marked.
 */

export const INTERNAL_COOKIE = 'mapl_internal'

/** A year, in seconds. */
const MARK_MAX_AGE_S = 31_536_000

/** 'on' or 'off' when the address asks for one (`?mapl_internal=1` or `=0`), otherwise null. */
export function markInAddress(search: string | null | undefined): 'on' | 'off' | null {
  try {
    const value = new URLSearchParams(String(search ?? '')).get(INTERNAL_COOKIE)
    return value === '1' ? 'on' : value === '0' ? 'off' : null
  } catch {
    return null
  }
}

/** Whether a cookie string carries the mark. */
export function markInCookie(cookie: string | null | undefined): boolean {
  return /(^|;\s*)mapl_internal=1(;|$)/.test(String(cookie ?? ''))
}

/** The cookie that puts the mark on (`true`) or takes it off (`false`). */
export function markCookie(on: boolean): string {
  return on
    ? `${INTERNAL_COOKIE}=1; Max-Age=${MARK_MAX_AGE_S}; Path=/; SameSite=Lax; Secure`
    : `${INTERNAL_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax; Secure`
}

/** Write what the address asks for (`?mapl_internal=1` or `=0`) into this browser's cookie. Never throws. */
export function applyInternalMarkFromAddress(): void {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return
    const asked = markInAddress(window.location.search)
    if (asked) document.cookie = markCookie(asked === 'on')
  } catch {
    // A browser that refuses the cookie is simply not marked.
  }
}

/**
 * Is this one of the team's own browsers? The address is read before the
 * cookie, so the very visit that puts the mark on (or takes it off) already
 * counts as marked (or not). False on the server. Never throws.
 */
export function isInternalBrowser(): boolean {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false
    const asked = markInAddress(window.location?.search)
    if (asked) return asked === 'on'
    return markInCookie(document.cookie)
  } catch {
    return false
  }
}
