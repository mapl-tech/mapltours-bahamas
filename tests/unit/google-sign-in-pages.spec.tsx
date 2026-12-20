import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ReactElement } from 'react'

/**
 * The office (/admin), the driver portal's sign-in, the referral page's sign-in and the referral page's "sign in again"
 * before bank details change, with and without a Google client of the site's own (lib/region
 * GOOGLE_SIGN_IN_CLIENT_ID).
 *
 * Without one, no page shows a Google button, its divider, "Not a Google account?" or a "not available" message, and
 * each still lets an approved person in by email. With one, the button is back and email stays beside it. Who gets in
 * is the server's to say either way, by the confirmed address (lib/admin-entry, lib/driver-access,
 * lib/referrals/access).
 */

const G = vi.hoisted(() => ({ id: null as string | null, query: '', signOut: vi.fn(async () => ({ error: null })), went: [] as string[] }))
vi.mock('@/lib/region', async (orig) => {
  const real = await orig<typeof import('@/lib/region')>()
  // Read at each render, so a test can turn the client on.
  return { ...real, get GOOGLE_SIGN_IN_CLIENT_ID() { return G.id } }
})
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(G.query), useRouter: () => ({ push: () => {}, refresh: () => {} }) }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ auth: { signOut: G.signOut } }) }))

import AdminSignIn from '@/components/admin/AdminSignIn'
import DriverLoginPage from '@/app/driver/login/page'
import ReferralLogin from '@/components/referrals/ReferralLogin'
import { AccountPanel } from '@/components/referrals/ReferralApp'
import { emptyPayoutValues } from '@/components/referrals/PayoutAccountForm'
import GoogleSignInButton from '@/components/GoogleSignInButton'
import EmailSignInLink from '@/components/EmailSignInLink'
import { emailSignInHref, goToEmailSignIn } from '@/lib/email-sign-in'
import { getSafeRedirect } from '@/lib/safe-redirect'
import type { ReferrerView } from '@/lib/referrals/ledger'

const CLIENT = '123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com'
const html = (el: ReactElement) => renderToStaticMarkup(el)
const words = (h: string) => h.replace(/<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
/** The email sign-in links on a page, as the address each opens. */
const emailLinks = (h: string) => Array.from(h.matchAll(/<a href="(\/login\?[^"]*)"/g)).map((m) => m[1].replace(/&amp;/g, '&'))

beforeEach(() => {
  G.id = null
  G.query = ''
  G.signOut.mockReset()
  G.signOut.mockResolvedValue({ error: null })
  G.went = []
  vi.stubGlobal('window', { location: { assign: (p: string) => { G.went.push(p) }, pathname: '/admin', search: '' } })
})
afterEach(() => { vi.unstubAllGlobals() })

const view = { account: null, totals: { waitingCents: 0 }, me: { name: 'Ann Lee' }, today: '2026-12-03' } as unknown as ReferrerView
/** The account panel, open, with a sign-in too old to change where somebody is paid. */
const oldSignIn = (provider: 'google' | 'email') => (
  <AccountPanel
    view={view} take={() => true} lastSignInAt="2026-01-01T00:00:00Z" provider={provider} note={null} onSaved={() => {}} onOpen={() => {}} open setOpen={() => {}}
    form={[emptyPayoutValues('Ann Lee'), () => {}]}
  />
)

const PAGES: Array<{ name: string; render: () => ReactElement; query?: string; returnPath: string; signUp: boolean }> = [
  { name: 'the office', render: () => <AdminSignIn next="/admin/bookings" state="signed_out" email={null} signedIn={false} />, returnPath: '/admin/bookings', signUp: false },
  { name: 'the office, signed in as somebody who is not an admin', render: () => <AdminSignIn next="/admin/refunds" state="not_admin" email="ann@example.com" signedIn />, returnPath: '/admin/refunds', signUp: false },
  { name: 'the driver portal', render: () => <DriverLoginPage />, returnPath: '/driver', signUp: true },
  { name: 'the driver portal, for an account that is not approved', render: () => <DriverLoginPage />, query: 'error=not_allowed', returnPath: '/driver', signUp: true },
  { name: 'the referral page', render: () => <ReferralLogin message={null} signedInAs={null} />, returnPath: '/referrals', signUp: true },
  { name: 'the referral page, signed in as somebody not invited', render: () => <ReferralLogin message="That address is not invited." signedInAs="ann@example.com" />, returnPath: '/referrals', signUp: true },
]

describe('while the site has no Google client', () => {
  test.each(PAGES)('$name: email is the way in, and Google is not mentioned', ({ render, query, returnPath, signUp }) => {
    G.query = query ?? ''
    const h = html(render())
    expect(h).not.toContain('g-signin')
    expect(words(h)).not.toMatch(/google|not available|\bor\b continue/i)
    expect(emailLinks(h)).toEqual([emailSignInHref(returnPath), ...(signUp ? [emailSignInHref(returnPath, 'signup')] : [])])
    expect(h).toMatch(/<a href="\/login\?[^"]*"[^>]*>Sign in with email<\/a>/)
    // A driver or a partner signing in for the first time has no password yet: the way to make one is beside it.
    if (signUp) expect(words(h)).toContain('First time here? Create your account')
  })

  test('signing in again before bank details change: one button, for a Google account as for an email one', () => {
    for (const provider of ['google', 'email'] as const) {
      const h = html(oldSignIn(provider))
      expect(h, provider).not.toContain('g-signin')
      expect(words(h), provider).toContain('sign in again before you change where you are paid')
      expect(h, provider).toMatch(/<button type="button"[^>]*>Sign in again<\/button>/)
      expect(words(h), provider).not.toMatch(/google/i)
    }
  })

  test('the shared button draws nothing and reports nothing', () => {
    const onProblem = vi.fn()
    expect(html(<GoogleSignInButton returnPath="/admin" onProblem={onProblem} />)).toBe('')
    expect(onProblem).not.toHaveBeenCalled()
  })
})

describe('the day the site has one', () => {
  beforeEach(() => { G.id = CLIENT })

  test.each(PAGES)("$name: Google's own button is back, with email beside it", ({ render, query, returnPath }) => {
    G.query = query ?? ''
    const h = html(render())
    expect(h).toContain('class="g-signin"')
    expect(words(h)).toContain('Not a Google account? Sign in with email')
    expect(emailLinks(h)).toEqual([emailSignInHref(returnPath)])
    expect(words(h)).not.toMatch(/First time here\?|not available/)
  })

  test('signing in again: Google for a Google account, our own sign-in for an email one', () => {
    const google = html(oldSignIn('google'))
    expect(google).toContain('class="g-signin"')
    expect(google).not.toContain('>Sign in again<')
    const email = html(oldSignIn('email'))
    expect(email).not.toContain('g-signin')
    expect(email).toMatch(/<button type="button"[^>]*>Sign in again<\/button>/)
  })
})

describe('the way to the email sign-in and back', () => {
  test("the site's own sign-in, coming back to a path it allows", () => {
    expect(emailSignInHref('/admin/dispatch/abc')).toBe('/login?redirect=%2Fadmin%2Fdispatch%2Fabc')
    expect(emailSignInHref('/driver', 'signup')).toBe('/login?redirect=%2Fdriver&mode=signup')
    for (const path of ['/admin', '/admin/bookings', '/driver', '/referrals']) {
      const back = new URL(emailSignInHref(path), 'https://mapltoursbahamas.com').searchParams.get('redirect')
      expect(getSafeRedirect(back), path).toBe(path)
    }
  })

  test('whoever is signed in is signed out first: /login sends a signed-in visitor to their profile, never to the form', async () => {
    const order: string[] = []
    G.signOut.mockImplementation(async () => { order.push('signed out'); return { error: null } })
    vi.stubGlobal('window', { location: { assign: (p: string) => { order.push(p) } } })
    await goToEmailSignIn('/referrals')
    expect(order).toEqual(['signed out', '/login?redirect=%2Freferrals'])
    // A sign-out that fails still opens the sign-in page, which shows the state either way.
    order.length = 0
    G.signOut.mockRejectedValueOnce(new Error('offline'))
    await goToEmailSignIn('/driver', 'signup')
    expect(order).toEqual(['/login?redirect=%2Fdriver&mode=signup'])
  })

  test('the link does the same on a plain click, and is an ordinary link for a new tab or with no script', async () => {
    const link = EmailSignInLink({ returnPath: '/admin', children: 'Sign in with email' }) as ReactElement<{ href: string; onClick: (e: unknown) => void }>
    expect(link.props.href).toBe('/login?redirect=%2Fadmin')
    const click = (over: Record<string, unknown> = {}) => {
      const e = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, preventDefault: vi.fn(), ...over }
      link.props.onClick(e)
      return e.preventDefault
    }
    for (const over of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }]) expect(click(over)).not.toHaveBeenCalled()
    expect(G.signOut).not.toHaveBeenCalled()
    expect(click()).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(G.went).toEqual(['/login?redirect=%2Fadmin']))
    expect(G.signOut).toHaveBeenCalledTimes(1)
  })
})
