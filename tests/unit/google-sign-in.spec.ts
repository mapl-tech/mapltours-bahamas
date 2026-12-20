import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { webcrypto } from 'node:crypto'
import { GOOGLE_FAILED_MESSAGE, GOOGLE_OFF_MESSAGE, GOOGLE_IDENTITY_SRC, credentialProblem, googleSignInIsOn, makeNonce } from '@/lib/google-sign-in'
import GoogleSignInButton from '@/components/GoogleSignInButton'
import { GOOGLE_SIGN_IN_CLIENT_ID } from '@/lib/region'

/**
 * Google sign-in (lib/google-sign-in, components/GoogleSignInButton). What each page shows with and without a client is
 * in google-sign-in-pages.spec.tsx.
 *
 * Every button first asks Supabase's public settings, because a provider that is off there answers with a bare JSON
 * page: {"code":400,"error_code":"validation_failed","msg":"Unsupported provider: provider is not enabled"}. The button
 * is Google's own and hands Supabase an ID token (signInWithIdToken) with a nonce: a redirect sign-in returns through
 * the project's supabase.co address, which Google's window names instead of the brand, and which no brand verification
 * can pass.
 */

const settings = (google: boolean | undefined, ok = true) =>
  vi.fn(async () => ({ ok, json: async () => ({ external: google === undefined ? {} : { google, email: true } }) }) as unknown as Response)

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://project.supabase.example/')
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'public-anon-key')
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe('googleSignInIsOn', () => {
  test('asks the project settings with the public key, and believes a plain "off"', async () => {
    const f = settings(false)
    expect(await googleSignInIsOn(f)).toBe(false)
    expect(f).toHaveBeenCalledWith('https://project.supabase.example/auth/v1/settings', expect.objectContaining({ headers: { apikey: 'public-anon-key' } }))
  })

  test('on when the settings say on', async () => {
    expect(await googleSignInIsOn(settings(true))).toBe(true)
  })

  test('goes ahead when it cannot tell: no answer, an error page, no providers listed, no settings to ask', async () => {
    expect(await googleSignInIsOn(vi.fn(async () => { throw new Error('offline') }) as unknown as typeof fetch)).toBe(true)
    expect(await googleSignInIsOn(settings(false, false))).toBe(true)
    expect(await googleSignInIsOn(settings(undefined))).toBe(true)
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', '')
    expect(await googleSignInIsOn(settings(false))).toBe(true)
  })
})

describe('the nonce that ties a token to the page', () => {
  test('Google gets the SHA-256 of what Supabase gets, in hex; each one fresh', async () => {
    if (!globalThis.crypto?.subtle) vi.stubGlobal('crypto', webcrypto)
    const a = await makeNonce()
    const b = await makeNonce()
    expect(a.raw).not.toBe(b.raw)
    expect(Buffer.from(a.raw, 'base64')).toHaveLength(32)
    const expected = Buffer.from(await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(a.raw))).toString('hex')
    expect(a.hashed).toBe(expected)
    expect(a.hashed).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('what the pages say', () => {
  test('Supabase refusing a switched-off provider reads as off; anything else as failed', () => {
    expect(credentialProblem('Unsupported provider: provider is not enabled')).toBe('off')
    expect(credentialProblem('Provider is not enabled')).toBe('off')
    expect(credentialProblem('Passed nonce and nonce in id_token should either both exist or not.')).toBe('failed')
    expect(credentialProblem(undefined)).toBe('failed')
  })

  test('two plain sentence pairs, with no em dash', () => {
    expect(GOOGLE_OFF_MESSAGE).toBe('Google sign-in is not available yet. Please try again later.')
    expect(GOOGLE_FAILED_MESSAGE).toBe('Google sign-in did not finish. Try again in a moment.')
    for (const m of [GOOGLE_OFF_MESSAGE, GOOGLE_FAILED_MESSAGE]) expect(m).not.toMatch(/[—–]/)
  })
})

describe('Google\'s own button, with this site\'s own client', () => {
  test('the client is a Google web client of this site\'s own, or none, when nothing is drawn; the script is Google\'s', () => {
    expect(GOOGLE_IDENTITY_SRC).toBe('https://accounts.google.com/gsi/client')
    if (GOOGLE_SIGN_IN_CLIENT_ID === null) {
      expect(renderToStaticMarkup(createElement(GoogleSignInButton, { returnPath: '/profile', onProblem: () => {} }))).toBe('')
      return
    }
    expect(GOOGLE_SIGN_IN_CLIENT_ID).toMatch(/^\d{6,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com$/)
    // A sister site's client would have Google's window name that site.
    expect(GOOGLE_SIGN_IN_CLIENT_ID).not.toMatch(/^285974148979-/)
  })

  test('the button hands Supabase the token with the raw nonce, gives Google the hashed one, and never redirects', () => {
    const src = readFileSync('components/GoogleSignInButton.tsx', 'utf8')
    expect(src).toContain('client_id: GOOGLE_SIGN_IN_CLIENT_ID')
    expect(src).toContain('nonce: nonce.hashed')
    expect(src).toContain("signInWithIdToken({ provider: 'google', token: credential, nonce: nonce.raw })")
    expect(src).toContain('await googleSignInIsOn()')
    expect(src).not.toMatch(/signInWithOAuth\(/)
  })

  const callers = [
    'app/login/page.tsx',
    'app/driver/login/page.tsx',
    'components/admin/AdminSignIn.tsx',
    'components/referrals/ReferralLogin.tsx',
    'components/referrals/ReferralApp.tsx',
  ]
  test.each(callers)('%s uses Google\'s button', (file) => {
    const src = readFileSync(file, 'utf8')
    expect(src).toContain('<GoogleSignInButton')
    expect(src).not.toMatch(/signInWithOAuth\(|startGoogleSignIn/)
  })

  test('no file anywhere signs in with Google by redirect, which would bring back Supabase\'s address', () => {
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
      const p = join(dir, n)
      return statSync(p).isDirectory() ? walk(p) : /\.(ts|tsx)$/.test(n) ? [p] : []
    })
    const offenders = ['app', 'components', 'lib'].flatMap(walk).filter((f) => /signInWithOAuth\(/.test(readFileSync(f, 'utf8')))
    expect(offenders).toEqual([])
  })

  test('the content policy allows Google\'s script, style, frame and calls', () => {
    const cfg = readFileSync('next.config.mjs', 'utf8')
    for (const d of ['script-src', 'style-src', 'frame-src', 'connect-src']) {
      expect(cfg.match(new RegExp(`"${d} [^"]*`))?.[0], d).toContain('https://accounts.google.com')
    }
  })
})
