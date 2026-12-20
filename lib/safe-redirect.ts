/**
 * Validates and sanitizes a redirect path to prevent open-redirect and
 * parameter-injection attacks. Only app-relative paths are allowed.
 */

// Exact paths a post-login redirect may land on.
//
// /saved is here because SavedView's signed-out state sends the guest to
// `/login?redirect=%2Fsaved`, and without it that path fell through to the
// /profile fallback: the guest asked to sign in so they could see their
// shortlist and was landed somewhere else, with no way back but the nav.
// /transfers is the same omission one level up, since the '/transfers/'
// PREFIX below was already allowed while the page itself was not.
// /driver is the driver portal: its own login sends `redirect=/driver`, and
// without it the driver signed in and landed on a guest's /profile.
// /referrals is the referral page: its sign-in (and an email sign-in started
// from it) sends `redirect=/referrals`, for the same reason. /admin is the
// admin section's own sign-in (app/admin/page.tsx), which sends a signed-in
// admin on to the page they asked for.
const ALLOWED_EXACT = ['/', '/profile', '/saved', '/explore', '/checkout', '/transfers', '/driver', '/referrals', '/admin']
// Namespaces a redirect may land in. Covers the engagement loop
// (/experience/<slug> after liking/commenting), the post-payment confirm
// pages, and the admin moderation queue, none of which are static and so
// can't be enumerated exactly.
const ALLOWED_PREFIXES = ['/experience/', '/checkout/', '/transfers/', '/admin/']

export function getSafeRedirect(raw: string | null): string {
  const fallback = '/profile'
  if (!raw) return fallback

  // Must start with a single slash (reject protocol-relative "//evil.com"
  // and absolute "https://evil.com").
  if (!raw.startsWith('/') || raw.startsWith('//')) return fallback

  // Strip query string and hash before validating, and never pass raw query
  // params through (guards against redirect=/checkout?x=//evil injection).
  const pathname = raw.split('?')[0].split('#')[0]

  // Reject any backslash or encoded-slash trickery that could smuggle a host.
  if (pathname.includes('\\') || pathname.toLowerCase().includes('%2f')) return fallback

  const allowed =
    ALLOWED_EXACT.includes(pathname) ||
    ALLOWED_PREFIXES.some((p) => pathname.startsWith(p))
  if (!allowed) return fallback

  // One query survives, as a fixed literal rather than anything read from
  // the input: a guest who signs in to post a clip lands back on the tour
  // with the upload sheet open (components/UserTourVideos).
  if (pathname.startsWith('/experience/') && raw.slice(pathname.length).split('#')[0] === `?${CLIPS_POST_QUERY}`) {
    return `${pathname}?${CLIPS_POST_QUERY}`
  }

  return pathname
}

/** `/experience/<slug>?clips=post` opens the guest clips on the upload sheet. */
export const CLIPS_POST_QUERY = 'clips=post'
