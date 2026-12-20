/**
 * "Continue with Google" for every sign-in on the site: the guest login, the admin, the driver portal, the referral
 * page and the referral payout re-check (components/GoogleSignInButton renders it).
 *
 * The button is Google's own: Google hands the page a signed ID token and the page hands it to Supabase
 * (signInWithIdToken). The browser never leaves for Supabase's address, so Google's window names this site, and once
 * Google has verified the brand, MAPL Tours Bahamas. (A redirect sign-in names the Supabase address it returns to, and
 * that address in the client blocks the brand verification for good.) Until this site has a client of its own
 * (lib/region GOOGLE_SIGN_IN_CLIENT_ID) no page draws the button.
 *
 * A nonce ties each token to this page: Google gets its SHA-256 (hex), Supabase the raw value, and Supabase refuses a
 * token whose nonce does not hash to it.
 */

/** What a sign-in button says while Google is off in Supabase. */
export const GOOGLE_OFF_MESSAGE = 'Google sign-in is not available yet. Please try again later.'

/** What it says when Google answered but the sign-in did not complete. */
export const GOOGLE_FAILED_MESSAGE = 'Google sign-in did not finish. Try again in a moment.'

/**
 * True unless the project says plainly that Google is off. Supabase refuses a provider it has switched off with a bare
 * JSON page or error (the owner met {"code":400,"error_code":"validation_failed","msg":"Unsupported provider: provider
 * is not enabled"} on Dec 12 2026), so the button asks the public settings first and says so on the page instead.
 */
export async function googleSignInIsOn(fetcher: typeof fetch = fetch): Promise<boolean> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !key) return true
  try {
    const r = await fetcher(`${url.replace(/\/$/, '')}/auth/v1/settings`, { headers: { apikey: key }, cache: 'no-store' })
    if (!r.ok) return true
    const settings = (await r.json()) as { external?: { google?: boolean } }
    return settings?.external?.google !== false
  } catch {
    return true
  }
}

export type GoogleSignInProblem = 'off' | 'failed'

/** Supabase's refusal, in the two kinds the pages word: Google switched off, or anything else. */
export function credentialProblem(message: string | null | undefined): GoogleSignInProblem {
  return /provider is not enabled|unsupported provider/i.test(String(message ?? '')) ? 'off' : 'failed'
}

/** A fresh nonce: `raw` for Supabase, `hashed` (SHA-256, hex) for Google. */
export async function makeNonce(): Promise<{ raw: string; hashed: string }> {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  const raw = btoa(String.fromCharCode(...Array.from(bytes)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw))
  const hashed = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  return { raw, hashed }
}

/** The part of Google Identity Services the button uses. */
export type GoogleIdentity = {
  accounts: {
    id: {
      initialize: (config: Record<string, unknown>) => void
      renderButton: (parent: HTMLElement, options: Record<string, unknown>) => void
      disableAutoSelect: () => void
    }
  }
}

export const GOOGLE_IDENTITY_SRC = 'https://accounts.google.com/gsi/client'

let loading: Promise<GoogleIdentity> | null = null

/** Google's script, loaded once per page, on the first button that needs it. */
export function loadGoogleIdentity(): Promise<GoogleIdentity> {
  const w = window as unknown as { google?: GoogleIdentity }
  if (w.google?.accounts?.id) return Promise.resolve(w.google)
  if (loading) return loading
  loading = new Promise<GoogleIdentity>((resolve, reject) => {
    const s = document.createElement('script')
    s.src = GOOGLE_IDENTITY_SRC
    s.async = true
    s.onload = () => (w.google?.accounts?.id ? resolve(w.google) : reject(new Error('Google sign-in script loaded without its API')))
    s.onerror = () => { loading = null; reject(new Error('Google sign-in script did not load')) }
    document.head.appendChild(s)
  })
  return loading
}
