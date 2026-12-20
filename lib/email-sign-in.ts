import { createClient } from '@/lib/supabase/client'

/**
 * Signing in by email from a page with its own front door: the office (/admin), the driver portal and the referral
 * page. All three use the site's own sign-in, which comes back to them (lib/safe-redirect allows their paths), and who
 * is let in is decided there, on the server, by the confirmed address and never by how it signed in.
 *
 * While the site has no Google client of its own (lib/region GOOGLE_SIGN_IN_CLIENT_ID is null) this is the only way in.
 */

/** The site's own sign-in, or its sign-up form, coming back to `returnPath`. */
export function emailSignInHref(returnPath: string, mode: 'login' | 'signup' = 'login'): string {
  return `/login?redirect=${encodeURIComponent(returnPath)}${mode === 'signup' ? '&mode=signup' : ''}`
}

/**
 * Go there from a page where somebody may be signed in with the wrong account. /login sends anyone who is already
 * signed in to their profile (lib/supabase/middleware), so the session goes first, or they would never reach the form.
 */
export async function goToEmailSignIn(returnPath: string, mode: 'login' | 'signup' = 'login'): Promise<void> {
  try { await createClient().auth.signOut() } catch { /* the sign-in page shows the state either way */ }
  window.location.assign(emailSignInHref(returnPath, mode))
}
