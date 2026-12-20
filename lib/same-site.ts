import { SITE_ORIGIN } from '@/lib/site-origin'

/**
 * A request must come from this site's own pages: the browser sends Origin
 * on every POST, PATCH and DELETE, and these routes take only JSON (a
 * cross-site form cannot send it without a preflight, which is never
 * allowed). Behind the custom domain the function's own URL is Netlify's
 * per-deploy host, so that origin is accepted too.
 *
 * Moved here from lib/referrals/server.ts (which re-exports it, unchanged)
 * so the place search on /transfers can use the same rule.
 */
export function sameSiteRequest(req: Request): boolean {
  const origin = req.headers.get('origin')
  if (!origin) return false
  const allowed = new Set([SITE_ORIGIN, SITE_ORIGIN.replace('https://', 'https://www.')])
  try { allowed.add(new URL(req.url).origin) } catch { /* no URL: only the site */ }
  const fwd = req.headers.get('x-forwarded-host')
  if (fwd && /^[a-z0-9.-]+(:\d+)?$/i.test(fwd)) allowed.add(`https://${fwd}`)
  const ct = (req.headers.get('content-type') ?? '').toLowerCase()
  return allowed.has(origin) && ct.startsWith('application/json')
}
