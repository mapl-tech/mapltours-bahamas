/**
 * The admin section's front door (owner, Nov 28 2026: "Can we make the admin
 * page just /admin not /admin/login"). /admin signs an admin in and sends them
 * on (app/admin/page.tsx). Every admin page sends a visitor who is signed out,
 * or signed in with an account that is not an admin, to /admin with the page
 * they asked for as `next`, so signing in lands them back on it.
 */

/** Where an admin lands when they asked for no page in particular. */
export const ADMIN_HOME = '/admin/bookings'

// An admin page's own path: /admin, then segments of letters, digits and
// hyphens (a dispatch id is a uuid). No dot, no query, no hash, no encoded
// character and no empty segment, so `next` can only ever name a page in
// this section.
const ADMIN_PAGE = /^\/admin(?:\/[A-Za-z0-9-]+)+$/

/** The page to send a signed-in admin on to: `raw` when it is an admin page, else ADMIN_HOME. */
export function adminNext(raw: unknown): string {
  if (typeof raw !== 'string' || raw.length > 200) return ADMIN_HOME
  return ADMIN_PAGE.test(raw) ? raw : ADMIN_HOME
}

/** The sign-in address for an admin page: /admin, naming the page unless it is the home page. */
export function adminEntryHref(page: string): string {
  const next = adminNext(page)
  return next === ADMIN_HOME ? '/admin' : `/admin?next=${encodeURIComponent(next)}`
}
