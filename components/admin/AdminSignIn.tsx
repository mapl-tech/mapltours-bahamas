'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { GOOGLE_FAILED_MESSAGE, GOOGLE_OFF_MESSAGE } from '@/lib/google-sign-in'
import { BRAND, GOOGLE_SIGN_IN_CLIENT_ID } from '@/lib/region'
import GoogleSignInButton from '@/components/GoogleSignInButton'
import EmailSignInLink from '@/components/EmailSignInLink'

export type AdminSignInState = 'signed_out' | 'not_admin' | 'unavailable'

/**
 * The sign-in card on /admin (app/admin/page.tsx). Google first, once the site
 * has a Google client of its own (lib/region GOOGLE_SIGN_IN_CLIENT_ID); until
 * then, and for an account that is not Google's, email through the site's own
 * sign-in, which comes back to the same page. The page decides who gets in:
 * this card is only the front door, and says in plain words why a signed-in
 * account was not let through. Styles: the .adm-signin block in app/globals.css.
 */
export default function AdminSignIn({ next, state, email, signedIn }: { next: string; state: AdminSignInState; email: string | null; signedIn: boolean }) {
  const [busy, setBusy] = useState<'switch' | null>(null)
  const [failed, setFailed] = useState<false | 'failed' | 'off'>(false)

  async function useAnother() {
    if (busy) return
    setBusy('switch')
    try { await createClient().auth.signOut() } catch { /* the page shows the state either way */ }
    window.location.assign(window.location.pathname + window.location.search)
  }

  return (
    <div className="adm-card adm-signin-card">
      <h1 className="adm-h1">Sign in to the admin</h1>
      <p className="adm-lead">Bookings, dispatch, drivers, prices and payouts, for {BRAND} admins.</p>
      {state === 'not_admin' && (
        <p className="adm-note adm-note--bad" role="alert">
          {email ? <>You are signed in as <span className="adm-signin-email">{email}</span>, which is not an admin account.</> : 'The account you are signed in with is not an admin account.'}{' '}
          Sign in with an admin account to continue.
        </p>
      )}
      {state === 'unavailable' && (
        <p className="adm-note adm-note--bad" role="alert">The admin check could not be made just now. Wait a minute, then reload this page.</p>
      )}
      {failed && <p className="adm-note adm-note--bad" role="alert">{failed === 'off' ? GOOGLE_OFF_MESSAGE : GOOGLE_FAILED_MESSAGE}</p>}
      {GOOGLE_SIGN_IN_CLIENT_ID ? (
        <>
          {/* Google's own button (components/GoogleSignInButton). Signed in with another account: that session goes
              first, so the one chosen in Google's window is the one the page checks. */}
          <GoogleSignInButton returnPath={next} signOutFirst={signedIn} onProblem={setFailed} />
          <p className="adm-help adm-signin-alt">
            Not a Google account? <EmailSignInLink returnPath={next} className="adm-inline-link">Sign in with email</EmailSignInLink>.
          </p>
        </>
      ) : (
        <EmailSignInLink returnPath={next} className="adm-btn adm-btn--primary" style={{ width: '100%', minHeight: 52, marginTop: 24 }}>Sign in with email</EmailSignInLink>
      )}
      {signedIn && (
        <p className="adm-help adm-signin-alt">
          <button type="button" className="adm-link adm-signin-switch" onClick={useAnother} aria-disabled={busy ? true : undefined}>
            {busy === 'switch' ? 'Signing out' : 'Use another account'}
          </button>
        </p>
      )}
    </div>
  )
}
