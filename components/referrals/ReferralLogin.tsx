'use client'

import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { GOOGLE_FAILED_MESSAGE, GOOGLE_OFF_MESSAGE } from '@/lib/google-sign-in'
import GoogleSignInButton from '@/components/GoogleSignInButton'
import EmailSignInLink from '@/components/EmailSignInLink'
import { BRAND, GOOGLE_SIGN_IN_CLIENT_ID } from '@/lib/region'

/**
 * The referral sign-in (/referrals/login). Google first, once the site has a
 * Google client of its own (lib/region GOOGLE_SIGN_IN_CLIENT_ID); until then,
 * and for an invited address that is not a Google account, email through the
 * site's own sign-in, which comes back here. The page itself decides who gets
 * in (lib/referrals/access): this is only the front door, so a refusal arrives
 * as ?error= and is said here in plain words.
 */
export default function ReferralLogin({ message, signedInAs }: { message: string | null; signedInAs: string | null }) {
  const [failed, setFailed] = useState<false | 'failed' | 'off'>(false)

  async function useAnother() {
    try { await createClient().auth.signOut() } catch { /* carry on */ }
    window.location.assign('/referrals/login')
  }

  return (
    <div className="ref-login">
      <div className="ref-login-card">
        <p className="ref-eyebrow">{BRAND} referrals</p>
        <h1 className="ref-h1" style={{ fontSize: 'clamp(1.75rem, 5vw, 2.125rem)' }}>Sign in to your referral page</h1>
        <ul className="ref-login-points">
          <li>Make your own codes for your guests.</li>
          <li>See every booking made with them, and what you earn.</li>
          <li>Get paid on the 1st of each month into your Wise account.</li>
        </ul>
        {message && <p className="ref-alert" role="alert">{message}</p>}
        {failed && <p className="ref-alert" role="alert">{failed === 'off' ? GOOGLE_OFF_MESSAGE : GOOGLE_FAILED_MESSAGE}</p>}
        {GOOGLE_SIGN_IN_CLIENT_ID ? (
          <>
            {/* Google's own button (components/GoogleSignInButton). A different account than the one signed in: that
                session goes first, so the one chosen in Google's window is the one the page checks. */}
            <GoogleSignInButton returnPath="/referrals" signOutFirst={!!signedInAs} onProblem={setFailed} />
            <p className="ref-login-alt">
              Use the address your invitation was sent to. Not a Google account?{' '}
              <EmailSignInLink returnPath="/referrals">Sign in with email</EmailSignInLink>.
            </p>
          </>
        ) : (
          <>
            <EmailSignInLink returnPath="/referrals" className="btn-primary ref-btn" style={{ width: '100%', height: 52 }}>Sign in with email</EmailSignInLink>
            <p className="ref-login-alt">
              Use the address your invitation was sent to. First time here?{' '}
              <EmailSignInLink returnPath="/referrals" mode="signup">Create your account</EmailSignInLink> with it.
            </p>
          </>
        )}
        {signedInAs && (
          <p className="ref-login-alt">
            Signed in as {signedInAs}.{' '}
            <button type="button" className="ref-text-btn" onClick={useAnother}>Use another account</button>
          </p>
        )}
      </div>
    </div>
  )
}
