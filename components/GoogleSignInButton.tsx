'use client'

import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { GOOGLE_SIGN_IN_CLIENT_ID } from '@/lib/region'
import { credentialProblem, googleSignInIsOn, loadGoogleIdentity, makeNonce, type GoogleSignInProblem } from '@/lib/google-sign-in'

/**
 * Google's own "Continue with Google" button (Google Identity Services), for every Google sign-in on the site
 * (lib/google-sign-in says why it is Google's and not ours). Google draws it in its own frame, in the browser's
 * language; the ID token it returns goes to Supabase with the nonce (signInWithIdToken), and the page then goes on to
 * `returnPath`, a path on this site that the caller has already checked.
 *
 * `signOutFirst`: drop the session already here before taking the new one (the admin and referral pages, where the
 * guest has said the account signed in is the wrong one). While Supabase says Google is off, or Google's script cannot
 * load, nothing is drawn and the page hears why (`onProblem`). While the site has no Google client at all
 * (lib/region GOOGLE_SIGN_IN_CLIENT_ID is null) nothing is drawn, asked or reported: the pages leave the button and its
 * divider out, and sign-in is by email.
 */
export default function GoogleSignInButton({ returnPath, onProblem, theme = 'outline', signOutFirst = false }: {
  returnPath: string
  onProblem: (problem: GoogleSignInProblem) => void
  theme?: 'outline' | 'filled_black'
  signOutFirst?: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const [busy, setBusy] = useState(false)
  // The callback Google keeps outlives renders: it reads the props through this.
  const latest = useRef({ returnPath, onProblem, signOutFirst })
  latest.current = { returnPath, onProblem, signOutFirst }

  useEffect(() => {
    if (!GOOGLE_SIGN_IN_CLIENT_ID) return
    let gone = false
    ;(async () => {
      if (!(await googleSignInIsOn())) { if (!gone) latest.current.onProblem('off'); return }
      let google
      try { google = await loadGoogleIdentity() } catch { if (!gone) latest.current.onProblem('failed'); return }
      const nonce = await makeNonce()
      const el = box.current
      if (gone || !el) return
      google.accounts.id.initialize({
        client_id: GOOGLE_SIGN_IN_CLIENT_ID,
        nonce: nonce.hashed,
        ux_mode: 'popup',
        auto_select: false,
        context: 'signin',
        callback: async ({ credential }: { credential?: string }) => {
          if (!credential) { latest.current.onProblem('failed'); return }
          setBusy(true)
          const supabase = createClient()
          if (latest.current.signOutFirst) { try { await supabase.auth.signOut() } catch { /* carry on */ } }
          const { error } = await supabase.auth.signInWithIdToken({ provider: 'google', token: credential, nonce: nonce.raw })
          if (error) { setBusy(false); latest.current.onProblem(credentialProblem(error.message)); return }
          window.location.assign(latest.current.returnPath)
        },
      })
      // Google draws 200 to 400px wide; the card's own width, within that.
      const width = Math.round(Math.min(400, Math.max(200, el.getBoundingClientRect().width || 320)))
      google.accounts.id.renderButton(el, { type: 'standard', theme, size: 'large', text: 'continue_with', shape: 'pill', logo_alignment: 'center', width })
    })()
    return () => { gone = true }
  }, [theme])

  if (!GOOGLE_SIGN_IN_CLIENT_ID) return null
  return (
    <div className="g-signin">
      <div ref={box} className="g-signin-button" />
      {busy && <p className="g-signin-status" role="status">Signing you in</p>}
    </div>
  )
}
