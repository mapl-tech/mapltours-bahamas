'use client'

import Link from 'next/link'
import { useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { BRAND } from '@/lib/region'

/**
 * The referral pages' chrome, full page like the driver portal: its dark band
 * with the hairline under it, the brand and a "Referrals" tag, who is signed in and Sign out; then the
 * page itself on the portal's warm paper, the full width of the window. The
 * shop's navigation is hidden on /referrals (components/LayoutShell). Signing
 * out goes back to the sign-in with a full page load, so nothing of the
 * session stays on screen. Styles: the .ref block in app/globals.css.
 */
export default function ReferralShell({ email, children }: { email?: string | null; children: React.ReactNode }) {
  const [busy, setBusy] = useState(false)
  async function signOut() {
    if (busy) return
    setBusy(true)
    try { await createClient().auth.signOut() } catch { /* the sign-in page shows the state either way */ }
    window.location.assign('/referrals/login')
  }
  return (
    <div className="ref-page">
      <header className="ref-top">
        <div className="ref-top-in">
          <Link href="/" className="ref-brand" aria-label={`${BRAND} home`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="logo-on-dark" src="/mapl-logo-dark.svg" alt="" width={99} height={46} />
          </Link>
          <span className="ref-tag">Referrals</span>
          {email && (
            <div className="ref-top-end">
              <span className="ref-who" title={email}>{email}</span>
              <button type="button" className="ref-out" onClick={signOut} aria-disabled={busy || undefined}>
                {busy ? 'Signing out' : 'Sign out'}
              </button>
            </div>
          )}
        </div>
      </header>
      <div className="ref-body">{children}</div>
    </div>
  )
}
